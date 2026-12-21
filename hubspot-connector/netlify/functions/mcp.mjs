// Netlify Function (v2): POST /mcp, the remote MCP server Claude connects to.
//
// Env vars: see lib/config.mjs and README.md. Secrets (HUBSPOT_SERVICE_KEY,
// CONNECTOR_TOKEN) belong only to the "Production" context in Netlify. The
// function also answers only in the production / local dev context, so deploy
// previews of pull requests (this repository is public) cannot act on HubSpot.
//
// No dependencies: global fetch + node:crypto only.

import { readConfig } from "../../lib/config.mjs";
import { createHubSpotClient } from "../../lib/hubspot.mjs";
import { ERRORS, handleMcpRequest } from "../../lib/mcp.mjs";

// Deploy contexts that may serve requests ("dev" = netlify dev). Unknown/absent
// context (local dev server, tests) is allowed.
const ALLOWED_CONTEXTS = new Set(["production", "dev"]);

function deployContext(context) {
  const value = context?.deploy?.context ?? process.env.CONTEXT;
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * @param {Request} req
 * @param {object} [context] Netlify context
 * @param {{env?: object, fetchImpl?: typeof fetch}} [overrides] for tests and the local dev server
 */
export default async function handler(req, context, overrides = {}) {
  const ctx = deployContext(context);
  if (ctx && !ALLOWED_CONTEXTS.has(ctx)) {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: ERRORS.INTERNAL_ERROR, message: `Connector disabled in deploy context ${ctx}.` },
      }),
      { status: 503, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } },
    );
  }

  const config = readConfig(overrides.env ?? process.env);
  const hubspot = config.ok
    ? createHubSpotClient({ apiBase: config.apiBase, token: config.hubspotKey, fetchImpl: overrides.fetchImpl })
    : null;
  return handleMcpRequest(req, { config, hubspot });
}

// Netlify code-based rate limiting: max 60 requests per minute per IP + domain (answers 429).
export const config = {
  path: "/mcp",
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: ["ip", "domain"],
  },
};
