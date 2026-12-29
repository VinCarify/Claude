#!/usr/bin/env node
// Compatibility check against the official MCP TypeScript clients, fully local:
// mock HubSpot (scripts/mock-hubspot.mjs) + the dev server + real SDK clients.
//
//   v2 client (@modelcontextprotocol/client), negotiation "legacy"  -> initialize handshake
//   v2 client, negotiation "auto"                                     -> server/discover, modern 2026-07-28
//   v2 client, pinned to 2026-07-28                                   -> modern only
//   v1 client (@modelcontextprotocol/sdk)                             -> 2025-era initialize
//
// The SDKs are not dependencies of the connector. Install them only for this check:
//   npm i --no-save --no-package-lock @modelcontextprotocol/client @modelcontextprotocol/sdk
// or point SDK_DIR at a folder whose node_modules contains them.

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEV_CONNECTOR_TOKEN, mockEnv, startDevServer } from "../scripts/dev-server.mjs";
import { startMockHubSpot } from "../scripts/mock-hubspot.mjs";
import { DRAFT, NOTE } from "./helpers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(process.env.SDK_DIR ? path.resolve(process.env.SDK_DIR) : root, "package.json"));

let v2;
let v1Client;
let v1Transport;
try {
  v2 = require("@modelcontextprotocol/client");
  v1Client = require("@modelcontextprotocol/sdk/client/index.js");
  v1Transport = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
} catch {
  console.error(
    "SDKs not found. Install them for this check only:\n" +
      "  npm i --no-save --no-package-lock @modelcontextprotocol/client @modelcontextprotocol/sdk",
  );
  process.exit(2);
}

const mock = await startMockHubSpot();
const dev = await startDevServer({ env: mockEnv(mock.url) });
const url = new URL(dev.mcpUrl);
const auth = (token) => ({ requestInit: { headers: { authorization: `Bearer ${token}` } } });

const scenarios = [
  {
    label: "v2 client, legacy handshake",
    make: () => new v2.Client({ name: "sdk-check", version: "1.0.0" }),
    transport: (token) => new v2.StreamableHTTPClientTransport(url, auth(token)),
    expectEra: "legacy",
  },
  {
    label: "v2 client, auto negotiation",
    make: () => new v2.Client({ name: "sdk-check", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } }),
    transport: (token) => new v2.StreamableHTTPClientTransport(url, auth(token)),
    expectEra: "modern",
  },
  {
    label: "v2 client, pinned 2026-07-28",
    make: () =>
      new v2.Client({ name: "sdk-check", version: "1.0.0" }, { versionNegotiation: { mode: { pin: "2026-07-28" } } }),
    transport: (token) => new v2.StreamableHTTPClientTransport(url, auth(token)),
    expectEra: "modern",
  },
  {
    label: "v1 client (2025 era)",
    make: () => new v1Client.Client({ name: "sdk-check", version: "1.0.0" }),
    transport: (token) => new v1Transport.StreamableHTTPClientTransport(url, auth(token)),
    expectEra: "legacy",
  },
];

let failures = 0;
for (const scenario of scenarios) {
  const client = scenario.make();
  const before = mock.requests.length;
  try {
    await client.connect(scenario.transport(DEV_CONNECTOR_TOKEN));
    const version = client.getNegotiatedProtocolVersion?.() ?? "(n/a)";
    const era = typeof client.getProtocolEra === "function" ? client.getProtocolEra() : "legacy";
    assert.equal(era, scenario.expectEra, "era");
    assert.equal(client.getServerVersion()?.name, "carify-hubspot-connector");

    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name),
      ["post_reply_draft", "assign_thread"],
    );

    const ok = await client.callTool({
      name: "post_reply_draft",
      arguments: { threadId: "1001", draft: DRAFT, note: NOTE, to: "max.muster@example.com" },
    });
    assert.notEqual(ok.isError, true, JSON.stringify(ok.content));
    assert.equal(ok.structuredContent.posted, true);
    const posted = mock.requests.slice(before).find((r) => r.method === "POST");
    assert.equal(posted.body.type, "COMMENT");
    assert.ok(posted.body.text.endsWith(DRAFT));

    const refused = await client.callTool({
      name: "post_reply_draft",
      arguments: { threadId: "1002", draft: DRAFT, note: NOTE },
    });
    assert.equal(refused.isError, true);

    const assigned = await client.callTool({ name: "assign_thread", arguments: { threadId: "1001", userId: "12345678" } });
    assert.notEqual(assigned.isError, true, JSON.stringify(assigned.content));
    assert.equal(mock.threads["1001"].assignedTo, "A-12345678");

    console.log(`ok   ${scenario.label}: era ${era}, protocol ${version}`);
  } catch (err) {
    failures += 1;
    console.log(`FAIL ${scenario.label}: ${err?.message ?? err}`);
  } finally {
    await client.close().catch(() => {});
  }
}

// A wrong token must not get through, whatever the client.
{
  const client = new v2.Client({ name: "sdk-check", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  try {
    await client.connect(new v2.StreamableHTTPClientTransport(url, auth("wrong-token")));
    failures += 1;
    console.log("FAIL wrong token was accepted");
  } catch {
    console.log("ok   wrong token is rejected");
  } finally {
    await client.close().catch(() => {});
  }
}

await dev.close();
await mock.close();
if (failures > 0) {
  console.log(`\n${failures} scenario(s) failed`);
  process.exit(1);
}
console.log("\nall SDK scenarios passed");
