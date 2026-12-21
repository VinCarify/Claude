import { test } from "node:test";
import assert from "node:assert/strict";
import { HubSpotError, createHubSpotClient } from "../lib/hubspot.mjs";

const KEY = "secret-service-key-value";

function fakeFetch(responder) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    return responder(url, init);
  };
  fn.calls = calls;
  return fn;
}

const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

test("getThread: GET with bearer key", async () => {
  const fetchImpl = fakeFetch(() => ok({ id: "1001", inboxId: "111222333" }));
  const client = createHubSpotClient({ apiBase: "https://api.hubapi.com", token: KEY, fetchImpl });
  const thread = await client.getThread("1001");
  assert.equal(thread.inboxId, "111222333");
  const [call] = fetchImpl.calls;
  assert.equal(call.url, "https://api.hubapi.com/conversations/v3/conversations/threads/1001");
  assert.equal(call.init.method, "GET");
  assert.equal(call.init.headers.authorization, `Bearer ${KEY}`);
  assert.equal(call.init.redirect, "error");
  assert.equal(call.init.body, undefined);
});

test("postComment: always type COMMENT, never MESSAGE", async () => {
  const fetchImpl = fakeFetch(() => ok({ id: "c1" }));
  const client = createHubSpotClient({ apiBase: "https://api.hubapi.com", token: KEY, fetchImpl });
  await client.postComment("1001", { text: "t", richText: "<p>t</p>" });
  const [call] = fetchImpl.calls;
  assert.equal(call.url, "https://api.hubapi.com/conversations/v3/conversations/threads/1001/messages");
  assert.equal(call.init.method, "POST");
  assert.deepEqual(call.body, { type: "COMMENT", text: "t", richText: "<p>t</p>" });
  assert.equal(call.init.headers["content-type"], "application/json");
});

test("postComment: optional sender actor", async () => {
  const fetchImpl = fakeFetch(() => ok({ id: "c1" }));
  const client = createHubSpotClient({ apiBase: "https://api.hubapi.com", token: KEY, fetchImpl });
  await client.postComment("1001", { text: "t", richText: "t", senderActorId: "A-12345678" });
  assert.equal(fetchImpl.calls[0].body.senderActorId, "A-12345678");
  await assert.rejects(client.postComment("1001", { text: "t", richText: "t", senderActorId: "12345678" }), TypeError);
});

test("assignThread: PUT assignee with agent actor", async () => {
  const fetchImpl = fakeFetch(() => new Response(null, { status: 204 }));
  const client = createHubSpotClient({ apiBase: "https://api.hubapi.com", token: KEY, fetchImpl });
  const result = await client.assignThread("1001", "A-12345678");
  assert.equal(result, null);
  const [call] = fetchImpl.calls;
  assert.equal(call.url, "https://api.hubapi.com/conversations/v3/conversations/threads/1001/assignee");
  assert.equal(call.init.method, "PUT");
  assert.deepEqual(call.body, { actorId: "A-12345678" });
});

test("invalid thread IDs never reach HubSpot", async () => {
  const fetchImpl = fakeFetch(() => ok({}));
  const client = createHubSpotClient({ apiBase: "https://api.hubapi.com", token: KEY, fetchImpl });
  for (const bad of ["../1", "1/messages", "", "12a", "1".repeat(21)]) {
    await assert.rejects(client.getThread(bad), TypeError);
  }
  assert.equal(fetchImpl.calls.length, 0);
});

test("HTTP errors map to kinds, keep HubSpot's message, never the key", async () => {
  const cases = [
    [400, "bad_request"],
    [401, "auth"],
    [403, "forbidden"],
    [404, "not_found"],
    [429, "rate_limited"],
    [502, "upstream"],
  ];
  for (const [status, kind] of cases) {
    const fetchImpl = fakeFetch(
      () => new Response(JSON.stringify({ status: "error", message: `msg ${status}\n  details` }), { status }),
    );
    const client = createHubSpotClient({ apiBase: "https://api.hubapi.com", token: KEY, fetchImpl });
    const err = await client.getThread("1001").catch((e) => e);
    assert.ok(err instanceof HubSpotError);
    assert.equal(err.kind, kind);
    assert.equal(err.status, status);
    assert.equal(err.detail, `msg ${status} details`);
    assert.ok(!JSON.stringify({ m: err.message, d: err.detail }).includes(KEY));
  }
});

test("non-JSON error bodies and network failures", async () => {
  const htmlFetch = fakeFetch(() => new Response("<html>oops</html>", { status: 500 }));
  const htmlErr = await createHubSpotClient({ apiBase: "https://api.hubapi.com", token: KEY, fetchImpl: htmlFetch })
    .getThread("1")
    .catch((e) => e);
  assert.equal(htmlErr.kind, "upstream");
  assert.equal(htmlErr.detail, "");

  const netFetch = async () => {
    throw new TypeError("fetch failed");
  };
  const netErr = await createHubSpotClient({ apiBase: "https://api.hubapi.com", token: KEY, fetchImpl: netFetch })
    .getThread("1")
    .catch((e) => e);
  assert.equal(netErr.kind, "network");
});

test("timeouts become kind timeout", async () => {
  // AbortSignal.timeout() does not keep the event loop alive; a ref'd timer stands in for the open request.
  const keepAlive = setTimeout(() => {}, 5000);
  const slowFetch = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    });
  try {
    const err = await createHubSpotClient({
      apiBase: "https://api.hubapi.com",
      token: KEY,
      fetchImpl: slowFetch,
      timeoutMs: 20,
    })
      .getThread("1")
      .catch((e) => e);
    assert.equal(err.kind, "timeout");
  } finally {
    clearTimeout(keepAlive);
  }
});
