// MCP over Streamable HTTP for the HubSpot connector. Dual-era and stateless:
//
//   Modern (2026-07-28): no handshake. Every request carries
//     _meta["io.modelcontextprotocol/protocolVersion"] and ["io.modelcontextprotocol/clientCapabilities"]
//     plus the headers MCP-Protocol-Version, Mcp-Method and (tools/call) Mcp-Name, which must match the body.
//   Legacy (2025-11-25, 2025-06-18, 2025-03-26): initialize handshake, served without a session ID.
//
// Every request gets one JSON response (no SSE streams). GET and DELETE answer 405,
// as the spec asks of servers without streams. Order of checks: HTTP method,
// Origin, configuration, connector token, then the JSON-RPC message.

import { checkToken, isOriginAllowed } from "./auth.mjs";
import { TOOLS, callTool, isKnownTool } from "./tools.mjs";

export const MODERN_VERSIONS = Object.freeze(["2026-07-28"]);
export const LEGACY_VERSIONS = Object.freeze(["2025-11-25", "2025-06-18", "2025-03-26"]);
export const SUPPORTED_VERSIONS = Object.freeze([...MODERN_VERSIONS, ...LEGACY_VERSIONS]);

export const SERVER_INFO = Object.freeze({
  name: "carify-hubspot-connector",
  title: "CARIFY HubSpot-Entwürfe",
  version: "1.1.0",
});

export const INSTRUCTIONS =
  "Puts reply drafts into HubSpot inbox threads (email, forms, live chat, WhatsApp) as internal comments, so the " +
  "team can review, adjust and send them from HubSpot. It never sends a message. If the skill " +
  "hubspot-lead-antworten is available, load it first: it says what to answer. Find the thread with the HubSpot " +
  'connector (search_conversations, field "threadId"), then call post_reply_draft with the complete reply. Replies ' +
  "are written in the name of the CARIFY Team, never of a person; the field descriptions hold the format. Use " +
  "assign_thread only when a specific colleague should handle the draft. Post each draft once.";

export const ERRORS = Object.freeze({
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  UNAUTHORIZED: -32001,
  HEADER_MISMATCH: -32020,
  UNSUPPORTED_PROTOCOL_VERSION: -32022,
});

const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";

const MAX_BODY_BYTES = 512 * 1024;
const AUTH_FAIL_DELAY_MS = 400;
const CACHE_TTL_MS = 10 * 60 * 1000;
const ALLOW = "POST, OPTIONS";

const BASE_HEADERS = Object.freeze({
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow, noarchive",
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

function json(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extraHeaders } });
}

function accepted() {
  return new Response(null, { status: 202, headers: { "cache-control": "no-store" } });
}

function rpcResult(id, result) {
  return json(200, { jsonrpc: "2.0", id, result });
}

/** JSON-RPC error. `id` is left out when the request's ID is unknown (allowed by MCP). */
function rpcError(id, code, message, { data, status = 200, headers } = {}) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  const body = { jsonrpc: "2.0" };
  if (typeof id === "string" || typeof id === "number") body.id = id;
  body.error = error;
  return json(status, body, headers);
}

/** Modern results carry resultType and the server's identity in _meta. */
function modernResult(result) {
  return {
    resultType: "complete",
    ...result,
    _meta: { ...(result._meta || {}), [META_SERVER_INFO]: SERVER_INFO },
  };
}

function toolList() {
  return TOOLS.map((tool) => ({ ...tool }));
}

function discoverResult() {
  return {
    supportedVersions: [...SUPPORTED_VERSIONS],
    capabilities: { tools: {} },
    instructions: INSTRUCTIONS,
    ttlMs: CACHE_TTL_MS,
    cacheScope: "private",
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidId(id) {
  return typeof id === "string" || (typeof id === "number" && Number.isFinite(id));
}

/** Decodes the "=?base64?…?=" sentinel used for non-ASCII header values. Returns null if malformed. */
export function decodeHeaderValue(value) {
  if (typeof value !== "string") return null;
  const match = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value);
  if (!match) return /^[\x20-\x7E\t]*$/.test(value) ? value : null;
  try {
    return Buffer.from(match[1], "base64").toString("utf8");
  } catch {
    return null;
  }
}

async function readBody(request) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return { tooLarge: true };
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) return { tooLarge: true };
  return { text };
}

async function runToolCall(id, params, deps) {
  const name = params.name;
  if (typeof name !== "string" || !isKnownTool(name)) {
    return rpcError(id, ERRORS.INVALID_PARAMS, `Unknown tool: ${String(name)}`);
  }
  const args = params.arguments === undefined ? {} : params.arguments;
  if (!isObject(args)) return rpcError(id, ERRORS.INVALID_PARAMS, "Tool arguments must be a JSON object.");
  return callTool(name, args, { config: deps.config, hubspot: deps.hubspot });
}

// ---------------------------------------------------------------------------
// Modern era (2026-07-28)
// ---------------------------------------------------------------------------

async function handleModern(message, params, meta, request, deps) {
  const id = message.id;
  const headerVersion = request.headers.get("mcp-protocol-version");
  const metaVersion = meta ? meta[META_VERSION] : undefined;

  if (headerVersion === null) {
    return rpcError(id, ERRORS.HEADER_MISMATCH, "Missing MCP-Protocol-Version header.", { status: 400 });
  }
  if (typeof metaVersion !== "string" || metaVersion === "") {
    return rpcError(id, ERRORS.INVALID_PARAMS, `Missing _meta["${META_VERSION}"].`, { status: 400 });
  }
  if (headerVersion !== metaVersion) {
    return rpcError(
      id,
      ERRORS.HEADER_MISMATCH,
      `Header mismatch: MCP-Protocol-Version '${headerVersion}' does not match body value '${metaVersion}'.`,
      { status: 400 },
    );
  }
  if (!MODERN_VERSIONS.includes(metaVersion)) {
    return rpcError(id, ERRORS.UNSUPPORTED_PROTOCOL_VERSION, "Unsupported protocol version", {
      status: 400,
      data: { supported: [...SUPPORTED_VERSIONS], requested: metaVersion },
    });
  }
  if (!isObject(meta[META_CAPABILITIES])) {
    return rpcError(id, ERRORS.INVALID_PARAMS, `Missing _meta["${META_CAPABILITIES}"].`, { status: 400 });
  }

  const methodHeader = request.headers.get("mcp-method");
  if (methodHeader === null) {
    return rpcError(id, ERRORS.HEADER_MISMATCH, "Missing Mcp-Method header.", { status: 400 });
  }
  if (methodHeader !== message.method) {
    return rpcError(
      id,
      ERRORS.HEADER_MISMATCH,
      `Header mismatch: Mcp-Method '${methodHeader}' does not match body value '${message.method}'.`,
      { status: 400 },
    );
  }
  if (message.method === "tools/call") {
    const nameHeader = request.headers.get("mcp-name");
    if (nameHeader === null) {
      return rpcError(id, ERRORS.HEADER_MISMATCH, "Missing Mcp-Name header.", { status: 400 });
    }
    const decoded = decodeHeaderValue(nameHeader);
    if (decoded === null) {
      return rpcError(id, ERRORS.HEADER_MISMATCH, "Malformed Mcp-Name header.", { status: 400 });
    }
    if (decoded !== params.name) {
      return rpcError(id, ERRORS.HEADER_MISMATCH, "Header mismatch: Mcp-Name does not match params.name.", {
        status: 400,
      });
    }
  }

  switch (message.method) {
    case "server/discover":
      return rpcResult(id, modernResult(discoverResult()));
    case "tools/list":
      return rpcResult(id, modernResult({ tools: toolList(), ttlMs: CACHE_TTL_MS, cacheScope: "private" }));
    case "tools/call": {
      const outcome = await runToolCall(id, params, deps);
      return outcome instanceof Response ? outcome : rpcResult(id, modernResult(outcome));
    }
    case "ping":
      return rpcResult(id, modernResult({}));
    default:
      return rpcError(id, ERRORS.METHOD_NOT_FOUND, `Method not found: ${message.method}`, { status: 404 });
  }
}

// ---------------------------------------------------------------------------
// Legacy era (initialize handshake, served without sessions)
// ---------------------------------------------------------------------------

async function handleLegacy(message, params, deps) {
  const id = message.id;
  switch (message.method) {
    case "initialize": {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : null;
      const protocolVersion = LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0];
      return rpcResult(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: toolList() });
    case "tools/call": {
      const outcome = await runToolCall(id, params, deps);
      return outcome instanceof Response ? outcome : rpcResult(id, outcome);
    }
    case "server/discover":
      return rpcResult(id, discoverResult());
    default:
      return rpcError(id, ERRORS.METHOD_NOT_FOUND, `Method not found: ${message.method}`);
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * @param {Request} request
 * @param {{config: ReturnType<import("./config.mjs").readConfig>, hubspot: object|null, authFailDelayMs?: number}} deps
 * @returns {Promise<Response>}
 */
export async function handleMcpRequest(request, deps) {
  const { config } = deps;
  const httpMethod = request.method.toUpperCase();

  if (httpMethod === "OPTIONS") {
    return new Response(null, { status: 204, headers: { allow: ALLOW, "cache-control": "no-store" } });
  }
  if (httpMethod !== "POST") {
    return rpcError(undefined, ERRORS.INVALID_REQUEST, "Method not allowed: this MCP endpoint accepts POST only.", {
      status: 405,
      headers: { allow: ALLOW },
    });
  }
  if (!isOriginAllowed(request.headers, config?.allowedOrigins ?? new Set())) {
    return rpcError(undefined, ERRORS.INVALID_REQUEST, "Origin not allowed.", { status: 403 });
  }
  if (!config?.ok || !deps.hubspot) {
    const missing = config?.missing?.length ? config.missing.join(", ") : "configuration";
    return rpcError(undefined, ERRORS.INTERNAL_ERROR, `Connector not configured: missing or invalid ${missing}.`, {
      status: 500,
    });
  }
  if (!checkToken(request.headers, config.connectorToken)) {
    await sleep(deps.authFailDelayMs ?? AUTH_FAIL_DELAY_MS);
    return rpcError(undefined, ERRORS.UNAUTHORIZED, "Unauthorized: missing or wrong connector token.", { status: 401 });
  }

  const body = await readBody(request);
  if (body.tooLarge) {
    return rpcError(undefined, ERRORS.INVALID_REQUEST, "Request body too large.", { status: 413 });
  }

  let message;
  try {
    message = JSON.parse(body.text);
  } catch {
    return rpcError(undefined, ERRORS.PARSE_ERROR, "Parse error: the body is not valid JSON.", { status: 400 });
  }
  if (Array.isArray(message)) {
    return rpcError(undefined, ERRORS.INVALID_REQUEST, "Batch requests are not supported.", { status: 400 });
  }
  if (!isObject(message) || message.jsonrpc !== "2.0") {
    return rpcError(undefined, ERRORS.INVALID_REQUEST, "Invalid JSON-RPC message.", { status: 400 });
  }
  if (typeof message.method !== "string") {
    // A JSON-RPC response from the client: this server never sends requests, so just accept it.
    if ("result" in message || "error" in message) return accepted();
    return rpcError(undefined, ERRORS.INVALID_REQUEST, "Invalid JSON-RPC message: method missing.", { status: 400 });
  }
  if (!("id" in message)) return accepted(); // notification, e.g. notifications/initialized
  if (!isValidId(message.id)) {
    return rpcError(undefined, ERRORS.INVALID_REQUEST, "Invalid JSON-RPC request ID.", { status: 400 });
  }

  const params = isObject(message.params) ? message.params : {};
  const meta = isObject(params._meta) ? params._meta : null;
  const headerVersion = request.headers.get("mcp-protocol-version");
  const modern =
    message.method !== "initialize" &&
    ((meta !== null && meta[META_VERSION] !== undefined) ||
      (headerVersion !== null && !LEGACY_VERSIONS.includes(headerVersion)));

  try {
    return modern
      ? await handleModern(message, params, meta, request, deps)
      : await handleLegacy(message, params, deps);
  } catch (err) {
    console.error("mcp_failed", message.method, err?.name || "Error");
    return rpcError(message.id, ERRORS.INTERNAL_ERROR, "Internal error.");
  }
}
