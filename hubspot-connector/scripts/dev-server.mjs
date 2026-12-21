#!/usr/bin/env node
// Zero-dependency local dev server (Node 20+):
//   - mounts netlify/functions/mcp.mjs at its configured path (/mcp)
//   - serves ./public for everything else
//
// Usage:
//   node scripts/dev-server.mjs --mock-hubspot [--port 8890]
//     Fake HubSpot (scripts/mock-hubspot.mjs) and a local connector token, printed in the log.
//   node scripts/dev-server.mjs [--port 8890]
//     Uses the env vars from README.md (HUBSPOT_SERVICE_KEY, CONNECTOR_TOKEN, ALLOWED_INBOX_IDS, ...)
//     and talks to the real HubSpot account. Never commit real keys.
//
// Also importable: startDevServer({port, env}) is used by test/sdk-check.mjs.

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { MOCK_INBOX_ID, MOCK_SERVICE_KEY, startMockHubSpot } from "./mock-hubspot.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");

export const DEV_CONNECTOR_TOKEN = "lokaler-dev-token-nur-fuer-tests-0123456789"; // local only

const fnModule = await import(pathToFileURL(path.join(root, "netlify", "functions", "mcp.mjs")).href);
const fnPath = fnModule.config?.path ?? "/mcp";
const fnHandler = fnModule.default;

async function serveFunction(req, res, url, env) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
    else if (value !== undefined) headers.set(key, value);
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
  const request = new Request(url, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
  });
  let response;
  try {
    response = await fnHandler(request, {}, { env });
  } catch (err) {
    console.error("[dev] function crashed:", err);
    response = new Response(JSON.stringify({ error: "crash" }), { status: 500 });
  }
  const outHeaders = {};
  response.headers.forEach((value, key) => {
    outHeaders[key] = value;
  });
  res.writeHead(response.status, outHeaders);
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function serveStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { allow: "GET, HEAD" });
    return res.end();
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    pathname = "/";
  }
  if (pathname.endsWith("/")) pathname += "index.html";
  const filePath = path.normalize(path.join(publicDir, pathname));
  if (!filePath.startsWith(publicDir + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("not a file");
    const body = await readFile(filePath);
    const type = filePath.endsWith(".html") ? "text/html; charset=utf-8" : "text/plain; charset=utf-8";
    res.writeHead(200, { "content-type": type, "cache-control": "no-cache" });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

/**
 * @param {{port?: number, host?: string, env?: object}} options
 * @returns {Promise<{url: string, mcpUrl: string, close: () => Promise<void>}>}
 */
export async function startDevServer({ port = 0, host = "127.0.0.1", env = process.env } = {}) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    try {
      if (url.pathname === fnPath) await serveFunction(req, res, url, env);
      else await serveStatic(req, res, url);
    } catch (err) {
      console.error("[dev] request failed:", err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  await new Promise((resolve) => server.listen(port, host, resolve));
  const base = `http://${host}:${server.address().port}`;
  return {
    url: base,
    mcpUrl: `${base}${fnPath}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Env for a fully local setup against the mock HubSpot. */
export function mockEnv(mockUrl) {
  return {
    HUBSPOT_SERVICE_KEY: MOCK_SERVICE_KEY,
    HUBSPOT_API_BASE: mockUrl,
    CONNECTOR_TOKEN: DEV_CONNECTOR_TOKEN,
    ALLOWED_INBOX_IDS: MOCK_INBOX_ID,
    HUBSPOT_PORTAL_ID: "1234567",
    HUBSPOT_UI_DOMAIN: "app-eu1.hubspot.com",
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { values: args } = parseArgs({
    options: {
      port: { type: "string" },
      host: { type: "string" },
      "mock-hubspot": { type: "boolean" },
    },
    allowPositionals: false,
  });
  let env = process.env;
  if (args["mock-hubspot"]) {
    const mock = await startMockHubSpot();
    env = mockEnv(mock.url);
    console.log(`[dev] mock HubSpot on ${mock.url} (threads 1001 = allowed, 1002 = other inbox, 1003 = archived)`);
    console.log(`[dev] connector token: ${DEV_CONNECTOR_TOKEN}`);
  }
  const dev = await startDevServer({
    port: Number(args.port ?? process.env.PORT ?? 8890),
    host: args.host ?? process.env.HOST ?? "127.0.0.1",
    env,
  });
  console.log(`[dev] MCP endpoint: ${dev.mcpUrl}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => dev.close().then(() => process.exit(0)));
  }
}
