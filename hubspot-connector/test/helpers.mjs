// Shared test helpers. Fake IDs and texts only, no real HubSpot data.

import { readConfig } from "../lib/config.mjs";
import { HubSpotError } from "../lib/hubspot.mjs";

export const TOKEN = "test-connector-token-0123456789-abcdefghij";
export const INBOX = "111222333";

/** A reply and a note that follow the format rules. */
export const DRAFT = "Guten Tag Herr Muster\n\nVielen Dank für Ihre Anfrage.\n\nFreundliche Grüsse\nCARIFY Team";
export const NOTE = "Fragt nach einem Angebot.\nKann raus.";

export function makeConfig(env = {}) {
  return readConfig({
    HUBSPOT_SERVICE_KEY: "test-service-key",
    CONNECTOR_TOKEN: TOKEN,
    ALLOWED_INBOX_IDS: INBOX,
    HUBSPOT_PORTAL_ID: "1234567",
    HUBSPOT_UI_DOMAIN: "app-eu1.hubspot.com",
    ...env,
  });
}

export function defaultThreads() {
  return {
    "1001": { id: "1001", inboxId: INBOX, status: "OPEN", archived: false, originalChannelId: "1002" },
    "1002": { id: "1002", inboxId: "999", status: "OPEN", archived: false },
    "1003": { id: "1003", inboxId: INBOX, status: "CLOSED", archived: true },
    "1004": { id: "1004", inboxId: Number(INBOX), status: "CLOSED", archived: false },
    "1005": { id: "1005", status: "OPEN", archived: false },
    "1006": { id: "1006", inboxId: INBOX, status: "OPEN", archived: false, originalChannelId: 1000 },
    "1007": {
      id: "1007",
      inboxId: INBOX,
      status: "OPEN",
      archived: false,
      originalChannelId: "1007",
      latestMessageReceivedTimestamp: "2020-01-01T10:00:00Z",
    },
  };
}

/** In-memory stand-in for createHubSpotClient(); records every call. */
export function fakeHubSpot({ threads = defaultThreads(), failGet, failPost, failAssign } = {}) {
  const calls = [];
  return {
    calls,
    async getThread(id) {
      calls.push({ op: "getThread", id });
      if (failGet) throw failGet;
      const thread = threads[id];
      if (!thread) throw new HubSpotError("not_found", 404, `Thread ${id} not found`);
      return thread;
    },
    async postComment(id, comment) {
      calls.push({ op: "postComment", id, comment });
      if (failPost) throw failPost;
      return { id: "comment-1", type: "COMMENT" };
    },
    async assignThread(id, actorId) {
      calls.push({ op: "assignThread", id, actorId });
      if (failAssign) throw failAssign;
      return { id, assignedTo: actorId };
    },
  };
}

export function deps(overrides = {}) {
  return { config: makeConfig(), hubspot: fakeHubSpot(), authFailDelayMs: 0, ...overrides };
}

function buildHeaders(base, extra) {
  const headers = new Headers();
  for (const [key, value] of Object.entries({ ...base, ...extra })) {
    if (value !== undefined && value !== null) headers.set(key, value);
  }
  return headers;
}

const BASE_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

/** Legacy-era request (no _meta, no Mcp-* headers unless given). */
export function legacyRequest(body, { token = TOKEN, headers = {}, method = "POST" } = {}) {
  return new Request("http://localhost/mcp", {
    method,
    headers: buildHeaders({ ...BASE_HEADERS, authorization: token ? `Bearer ${token}` : undefined }, headers),
    body: method === "GET" || method === "HEAD" ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

export const MODERN = "2026-07-28";

export function modernMeta(version = MODERN, extra = {}) {
  return {
    "io.modelcontextprotocol/protocolVersion": version,
    "io.modelcontextprotocol/clientInfo": { name: "test-client", version: "1.0.0" },
    "io.modelcontextprotocol/clientCapabilities": {},
    ...extra,
  };
}

/** Modern-era request with matching _meta and Mcp-* headers; `headers` can override or drop (undefined). */
export function modernRequest(method, params = {}, { id = 1, token = TOKEN, version = MODERN, headers = {}, meta } = {}) {
  const body = { jsonrpc: "2.0", id, method, params: { ...params, _meta: meta ?? modernMeta(version) } };
  const base = {
    ...BASE_HEADERS,
    authorization: token ? `Bearer ${token}` : undefined,
    "mcp-protocol-version": version,
    "mcp-method": method,
  };
  if (method === "tools/call") base["mcp-name"] = params.name;
  const merged = { ...base, ...headers };
  return new Request("http://localhost/mcp", {
    method: "POST",
    headers: buildHeaders(merged, {}),
    body: JSON.stringify(body),
  });
}

export async function readJson(response) {
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
