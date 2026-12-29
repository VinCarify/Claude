import { test } from "node:test";
import assert from "node:assert/strict";
import handler, { config as fnConfig } from "../netlify/functions/mcp.mjs";
import { DRAFT, INBOX, NOTE, TOKEN, legacyRequest, readJson } from "./helpers.mjs";

const env = {
  HUBSPOT_SERVICE_KEY: "test-service-key",
  CONNECTOR_TOKEN: TOKEN,
  ALLOWED_INBOX_IDS: INBOX,
};

test("function config: path /mcp with rate limiting", () => {
  assert.equal(fnConfig.path, "/mcp");
  assert.equal(fnConfig.rateLimit.windowLimit, 60);
  assert.deepEqual(fnConfig.rateLimit.aggregateBy, ["ip", "domain"]);
});

test("deploy previews and branch deploys are switched off", async () => {
  for (const context of ["deploy-preview", "branch-deploy"]) {
    const res = await handler(legacyRequest({ jsonrpc: "2.0", id: 1, method: "ping" }), { deploy: { context } }, { env });
    assert.equal(res.status, 503, context);
    assert.match((await readJson(res)).error.message, new RegExp(context));
  }
});

test("production context serves requests", async () => {
  const res = await handler(
    legacyRequest({ jsonrpc: "2.0", id: 1, method: "ping" }),
    { deploy: { context: "production" } },
    { env },
  );
  assert.equal(res.status, 200);
});

test("the HubSpot client is wired with the service key and API base", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, authorization: init.headers.authorization });
    if (url.endsWith("/messages")) return new Response(JSON.stringify({ id: "c9" }), { status: 200 });
    return new Response(JSON.stringify({ id: "1001", inboxId: INBOX, status: "OPEN" }), { status: 200 });
  };
  const res = await handler(
    legacyRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "post_reply_draft", arguments: { threadId: "1001", draft: DRAFT, note: NOTE } },
    }),
    {},
    { env: { ...env, HUBSPOT_API_BASE: "https://api-eu1.hubapi.com" }, fetchImpl },
  );
  const body = await readJson(res);
  assert.equal(body.result.structuredContent.commentId, "c9");
  assert.deepEqual(
    seen.map((s) => s.url),
    [
      "https://api-eu1.hubapi.com/conversations/v3/conversations/threads/1001",
      "https://api-eu1.hubapi.com/conversations/v3/conversations/threads/1001/messages",
    ],
  );
  assert.ok(seen.every((s) => s.authorization === "Bearer test-service-key"));
});

test("missing env vars: 500 naming them", async () => {
  const res = await handler(legacyRequest({ jsonrpc: "2.0", id: 1, method: "ping" }), {}, { env: {} });
  assert.equal(res.status, 500);
  assert.match((await readJson(res)).error.message, /HUBSPOT_SERVICE_KEY/);
});
