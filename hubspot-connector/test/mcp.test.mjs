import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ERRORS,
  LEGACY_VERSIONS,
  SERVER_INFO,
  SUPPORTED_VERSIONS,
  decodeHeaderValue,
  handleMcpRequest,
} from "../lib/mcp.mjs";
import {
  DRAFT,
  MODERN,
  NOTE,
  TOKEN,
  deps,
  legacyRequest,
  makeConfig,
  modernMeta,
  modernRequest,
  readJson,
} from "./helpers.mjs";

// ---------------------------------------------------------------------------
// HTTP layer
// ---------------------------------------------------------------------------

test("OPTIONS answers 204, GET and DELETE answer 405", async () => {
  const options = await handleMcpRequest(legacyRequest(null, { method: "OPTIONS" }), deps());
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("allow"), "POST, OPTIONS");

  for (const method of ["GET", "DELETE", "PUT"]) {
    const res = await handleMcpRequest(legacyRequest(method === "GET" ? null : {}, { method }), deps());
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get("allow"), "POST, OPTIONS");
  }
});

test("Origin: absent or Claude is fine, others get 403", async () => {
  const init = { jsonrpc: "2.0", id: 1, method: "ping" };
  assert.equal((await handleMcpRequest(legacyRequest(init), deps())).status, 200);
  assert.equal(
    (await handleMcpRequest(legacyRequest(init, { headers: { origin: "https://claude.ai" } }), deps())).status,
    200,
  );
  const evil = await handleMcpRequest(legacyRequest(init, { headers: { origin: "https://evil.example" } }), deps());
  assert.equal(evil.status, 403);
  const body = await readJson(evil);
  assert.equal(body.error.code, ERRORS.INVALID_REQUEST);
  assert.equal("id" in body, false);
});

test("unconfigured connector answers 500 and names only the missing settings", async () => {
  const config = makeConfig({ HUBSPOT_SERVICE_KEY: "", CONNECTOR_TOKEN: "abc" });
  const res = await handleMcpRequest(legacyRequest({ jsonrpc: "2.0", id: 1, method: "ping" }), { config, hubspot: null });
  assert.equal(res.status, 500);
  const body = await readJson(res);
  assert.match(body.error.message, /HUBSPOT_SERVICE_KEY, CONNECTOR_TOKEN/);
  assert.ok(!body.error.message.includes("abc"));
});

test("token: missing or wrong is 401, accepted as Bearer, bare value or x-api-key", async () => {
  const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
  const missing = await handleMcpRequest(legacyRequest(ping, { token: null }), deps());
  assert.equal(missing.status, 401);
  assert.equal(missing.headers.get("www-authenticate"), null);
  assert.equal((await readJson(missing)).error.code, ERRORS.UNAUTHORIZED);

  assert.equal((await handleMcpRequest(legacyRequest(ping, { token: `${TOKEN}x` }), deps())).status, 401);
  assert.equal((await handleMcpRequest(legacyRequest(ping, { token: "" }), deps())).status, 401);

  assert.equal((await handleMcpRequest(legacyRequest(ping), deps())).status, 200);
  const bare = legacyRequest(ping, { token: null, headers: { authorization: TOKEN } });
  assert.equal((await handleMcpRequest(bare, deps())).status, 200);
  const apiKey = legacyRequest(ping, { token: null, headers: { "x-api-key": TOKEN } });
  assert.equal((await handleMcpRequest(apiKey, deps())).status, 200);
});

test("bad bodies: parse error, batch, invalid message, too large", async () => {
  const parse = await handleMcpRequest(legacyRequest("{not json"), deps());
  assert.equal(parse.status, 400);
  assert.equal((await readJson(parse)).error.code, ERRORS.PARSE_ERROR);

  const batch = await handleMcpRequest(legacyRequest([{ jsonrpc: "2.0", id: 1, method: "ping" }]), deps());
  assert.equal(batch.status, 400);
  assert.equal((await readJson(batch)).error.code, ERRORS.INVALID_REQUEST);

  const noVersion = await handleMcpRequest(legacyRequest({ id: 1, method: "ping" }), deps());
  assert.equal(noVersion.status, 400);

  const badId = await handleMcpRequest(legacyRequest({ jsonrpc: "2.0", id: { a: 1 }, method: "ping" }), deps());
  assert.equal(badId.status, 400);

  const huge = await handleMcpRequest(
    legacyRequest({ jsonrpc: "2.0", id: 1, method: "ping", params: { x: "y".repeat(600 * 1024) } }),
    deps(),
  );
  assert.equal(huge.status, 413);
});

test("notifications and client responses get 202 without body", async () => {
  const note = await handleMcpRequest(legacyRequest({ jsonrpc: "2.0", method: "notifications/initialized" }), deps());
  assert.equal(note.status, 202);
  assert.equal(await note.text(), "");
  const response = await handleMcpRequest(legacyRequest({ jsonrpc: "2.0", id: 5, result: {} }), deps());
  assert.equal(response.status, 202);
});

// ---------------------------------------------------------------------------
// Legacy era
// ---------------------------------------------------------------------------

test("legacy initialize negotiates a legacy version without a session", async () => {
  for (const [requested, expected] of [
    ["2025-11-25", "2025-11-25"],
    ["2025-06-18", "2025-06-18"],
    ["2025-03-26", "2025-03-26"],
    ["2024-11-05", "2025-11-25"],
    ["2026-07-28", "2025-11-25"],
  ]) {
    const res = await handleMcpRequest(
      legacyRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: requested, capabilities: {}, clientInfo: { name: "t", version: "1" } },
      }),
      deps(),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("mcp-session-id"), null);
    assert.match(res.headers.get("content-type"), /^application\/json/);
    const body = await readJson(res);
    assert.equal(body.id, 1);
    assert.equal(body.result.protocolVersion, expected, requested);
    assert.deepEqual(body.result.capabilities, { tools: { listChanged: false } });
    assert.equal(body.result.serverInfo.name, "carify-hubspot-connector");
    assert.equal(typeof body.result.instructions, "string");
  }
});

test("legacy tools/list, ping and unknown methods", async () => {
  const list = await readJson(
    await handleMcpRequest(
      legacyRequest({ jsonrpc: "2.0", id: "a", method: "tools/list" }, { headers: { "mcp-protocol-version": "2025-11-25" } }),
      deps(),
    ),
  );
  assert.equal(list.id, "a");
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ["post_reply_draft", "assign_thread"],
  );
  assert.equal("resultType" in list.result, false);
  for (const tool of list.result.tools) {
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.annotations.readOnlyHint, false);
    assert.equal(tool.annotations.destructiveHint, false);
  }

  const ping = await readJson(await handleMcpRequest(legacyRequest({ jsonrpc: "2.0", id: 2, method: "ping" }), deps()));
  assert.deepEqual(ping.result, {});

  const unknown = await handleMcpRequest(legacyRequest({ jsonrpc: "2.0", id: 3, method: "prompts/list" }), deps());
  assert.equal(unknown.status, 200);
  assert.equal((await readJson(unknown)).error.code, ERRORS.METHOD_NOT_FOUND);
});

test("legacy tools/call posts the comment", async () => {
  const d = deps();
  const res = await handleMcpRequest(
    legacyRequest(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "post_reply_draft", arguments: { threadId: "1001", draft: DRAFT, note: NOTE } },
      },
      { headers: { "mcp-protocol-version": "2025-06-18" } },
    ),
    d,
  );
  const body = await readJson(res);
  assert.equal(body.id, 7);
  assert.equal(body.result.isError, undefined);
  assert.equal(body.result.structuredContent.posted, true);
  assert.equal("resultType" in body.result, false);
  const post = d.hubspot.calls.find((c) => c.op === "postComment");
  assert.ok(post.comment.text.endsWith(`Entwurf:\n${DRAFT}`));
});

// ---------------------------------------------------------------------------
// Modern era (2026-07-28)
// ---------------------------------------------------------------------------

test("modern server/discover", async () => {
  const res = await handleMcpRequest(modernRequest("server/discover"), deps());
  assert.equal(res.status, 200);
  const { result } = await readJson(res);
  assert.equal(result.resultType, "complete");
  assert.deepEqual(result.supportedVersions, [...SUPPORTED_VERSIONS]);
  assert.ok(result.supportedVersions.includes(MODERN));
  assert.deepEqual(result.capabilities, { tools: {} });
  assert.equal(typeof result.ttlMs, "number");
  assert.equal(result.cacheScope, "private");
  assert.equal(result._meta["io.modelcontextprotocol/serverInfo"].name, "carify-hubspot-connector");
});

test("modern tools/list is cacheable and complete", async () => {
  const { result } = await readJson(await handleMcpRequest(modernRequest("tools/list"), deps()));
  assert.equal(result.resultType, "complete");
  assert.equal(result.tools.length, 2);
  assert.ok(result.ttlMs > 0);
  assert.equal(result.cacheScope, "private");
});

test("modern tools/call returns resultType and structured content", async () => {
  const d = deps();
  const res = await handleMcpRequest(
    modernRequest("tools/call", { name: "post_reply_draft", arguments: { threadId: "1001", draft: DRAFT, note: NOTE } }),
    d,
  );
  assert.equal(res.status, 200);
  const { result } = await readJson(res);
  assert.equal(result.resultType, "complete");
  assert.equal(result.structuredContent.threadId, "1001");
  assert.equal(result.structuredContent.link, "https://app-eu1.hubspot.com/live-messages/1234567/inbox/1001");
  assert.equal(result._meta["io.modelcontextprotocol/serverInfo"].version, SERVER_INFO.version);
});

test("modern ping and unknown method (404)", async () => {
  const ping = await readJson(await handleMcpRequest(modernRequest("ping"), deps()));
  assert.equal(ping.result.resultType, "complete");

  const res = await handleMcpRequest(modernRequest("resources/list"), deps());
  assert.equal(res.status, 404);
  assert.equal((await readJson(res)).error.code, ERRORS.METHOD_NOT_FOUND);
});

test("modern: unsupported version is 400 with the supported list", async () => {
  const res = await handleMcpRequest(modernRequest("tools/list", {}, { version: "2099-01-01" }), deps());
  assert.equal(res.status, 400);
  const body = await readJson(res);
  assert.equal(body.id, 1);
  assert.equal(body.error.code, ERRORS.UNSUPPORTED_PROTOCOL_VERSION);
  assert.deepEqual(body.error.data, { supported: [...SUPPORTED_VERSIONS], requested: "2099-01-01" });
});

test("modern: header validation (HeaderMismatch -32020)", async () => {
  const cases = [
    ["missing MCP-Protocol-Version", modernRequest("tools/list", {}, { headers: { "mcp-protocol-version": undefined } })],
    ["version mismatch", modernRequest("tools/list", {}, { headers: { "mcp-protocol-version": "2025-11-25" } })],
    ["missing Mcp-Method", modernRequest("tools/list", {}, { headers: { "mcp-method": undefined } })],
    ["Mcp-Method mismatch", modernRequest("tools/list", {}, { headers: { "mcp-method": "tools/call" } })],
    [
      "missing Mcp-Name",
      modernRequest("tools/call", { name: "post_reply_draft", arguments: {} }, { headers: { "mcp-name": undefined } }),
    ],
    [
      "Mcp-Name mismatch",
      modernRequest("tools/call", { name: "post_reply_draft", arguments: {} }, { headers: { "mcp-name": "assign_thread" } }),
    ],
  ];
  for (const [label, request] of cases) {
    const d = deps();
    const res = await handleMcpRequest(request, d);
    assert.equal(res.status, 400, label);
    assert.equal((await readJson(res)).error.code, ERRORS.HEADER_MISMATCH, label);
    assert.equal(d.hubspot.calls.length, 0, label);
  }
});

test("modern: Mcp-Name may be base64 encoded", async () => {
  const encoded = `=?base64?${Buffer.from("post_reply_draft").toString("base64")}?=`;
  const res = await handleMcpRequest(
    modernRequest(
      "tools/call",
      { name: "post_reply_draft", arguments: { threadId: "1001", draft: DRAFT, note: NOTE } },
      { headers: { "mcp-name": encoded } },
    ),
    deps(),
  );
  assert.equal(res.status, 200);
  assert.equal(decodeHeaderValue("=?base64?SGVsbG8sIOS4lueVjA==?="), "Hello, 世界");
  assert.equal(decodeHeaderValue("plain-name"), "plain-name");
  assert.equal(decodeHeaderValue("bad\u0001"), null);
});

test("modern: missing required _meta fields are -32602 with 400", async () => {
  const noCaps = modernRequest("tools/list", {}, { meta: { "io.modelcontextprotocol/protocolVersion": MODERN } });
  const res = await handleMcpRequest(noCaps, deps());
  assert.equal(res.status, 400);
  assert.equal((await readJson(res)).error.code, ERRORS.INVALID_PARAMS);

  // Modern header but no _meta at all.
  const bare = new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
      "mcp-protocol-version": MODERN,
      "mcp-method": "tools/list",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
  });
  const bareRes = await handleMcpRequest(bare, deps());
  assert.equal(bareRes.status, 400);
  assert.equal((await readJson(bareRes)).error.code, ERRORS.INVALID_PARAMS);
});

test("modern _meta wins over a legacy header: mismatch, not legacy", async () => {
  const request = modernRequest("tools/list", {}, { headers: { "mcp-protocol-version": LEGACY_VERSIONS[0] } });
  const res = await handleMcpRequest(request, deps());
  assert.equal(res.status, 400);
});

test("modern: unknown tool and bad arguments are -32602 errors", async () => {
  const unknown = await handleMcpRequest(modernRequest("tools/call", { name: "send_email", arguments: {} }), deps());
  assert.equal((await readJson(unknown)).error.code, ERRORS.INVALID_PARAMS);
  const badArgs = await handleMcpRequest(
    modernRequest("tools/call", { name: "post_reply_draft", arguments: ["x"] }),
    deps(),
  );
  assert.equal((await readJson(badArgs)).error.code, ERRORS.INVALID_PARAMS);
  assert.ok(modernMeta()["io.modelcontextprotocol/clientCapabilities"]);
});
