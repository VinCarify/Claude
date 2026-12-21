// Reads and validates the connector configuration from environment variables.
//
// Required:
//   HUBSPOT_SERVICE_KEY   HubSpot service key with the scopes conversations.read + conversations.write
//   CONNECTOR_TOKEN       shared secret Claude sends as "Authorization: Bearer <token>" (min. 32 chars)
//   ALLOWED_INBOX_IDS     comma-separated HubSpot inbox IDs the connector may write to, or "*" for all
//
// Optional:
//   HUBSPOT_PORTAL_ID         HubSpot account ID, used to build links to the thread
//   HUBSPOT_UI_DOMAIN         HubSpot app domain for links (default app.hubspot.com, EU: app-eu1.hubspot.com)
//   HUBSPOT_API_BASE          HubSpot API base URL (default https://api.hubapi.com)
//   COMMENT_SENDER_ACTOR_ID   "A-<userId>" only if HubSpot asks for a comment author
//   ALLOWED_ORIGINS           comma-separated browser origins allowed to call the endpoint, or "*"
//
// readConfig() never throws. `missing` names only WHAT is wrong (never a value),
// so setup problems are fixable without leaking secrets.

export const MIN_TOKEN_LENGTH = 32;
export const DEFAULT_API_BASE = "https://api.hubapi.com";
export const DEFAULT_UI_DOMAIN = "app.hubspot.com";
export const DEFAULT_ALLOWED_ORIGINS = Object.freeze(["https://claude.ai", "https://claude.com"]);

const DIGITS = /^[0-9]{1,20}$/;
const UI_DOMAIN = /^app(-[a-z0-9]+)?\.hubspot\.com$/;
const ACTOR_ID = /^A-[0-9]{1,20}$/;

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function splitList(value) {
  return clean(value)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

/** Accepts https://*.hubapi.com, and plain http only for local test servers. */
export function isAllowedApiBase(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password || url.search || url.hash) return false;
  if (url.pathname !== "/" && url.pathname !== "") return false;
  if (url.protocol === "https:") return url.hostname === "api.hubapi.com" || url.hostname.endsWith(".hubapi.com");
  if (url.protocol === "http:") return url.hostname === "127.0.0.1" || url.hostname === "localhost";
  return false;
}

export function readConfig(env = process.env) {
  const missing = [];

  const hubspotKey = clean(env.HUBSPOT_SERVICE_KEY);
  if (!hubspotKey) missing.push("HUBSPOT_SERVICE_KEY");

  const connectorToken = clean(env.CONNECTOR_TOKEN);
  if (connectorToken.length < MIN_TOKEN_LENGTH) missing.push("CONNECTOR_TOKEN");

  let allowedInboxIds = null;
  const inboxRaw = clean(env.ALLOWED_INBOX_IDS);
  if (inboxRaw === "*") {
    allowedInboxIds = "*";
  } else {
    const ids = splitList(inboxRaw);
    if (ids.length > 0 && ids.every((id) => DIGITS.test(id))) {
      allowedInboxIds = new Set(ids);
    } else {
      missing.push("ALLOWED_INBOX_IDS");
    }
  }

  const portalRaw = clean(env.HUBSPOT_PORTAL_ID);
  let portalId = null;
  if (portalRaw) {
    if (DIGITS.test(portalRaw)) portalId = portalRaw;
    else missing.push("HUBSPOT_PORTAL_ID");
  }

  const uiRaw = clean(env.HUBSPOT_UI_DOMAIN).toLowerCase();
  let uiDomain = DEFAULT_UI_DOMAIN;
  if (uiRaw) {
    if (UI_DOMAIN.test(uiRaw)) uiDomain = uiRaw;
    else missing.push("HUBSPOT_UI_DOMAIN");
  }

  const apiRaw = clean(env.HUBSPOT_API_BASE);
  let apiBase = DEFAULT_API_BASE;
  if (apiRaw) {
    if (isAllowedApiBase(apiRaw)) apiBase = apiRaw.replace(/\/+$/, "");
    else missing.push("HUBSPOT_API_BASE");
  }

  const senderRaw = clean(env.COMMENT_SENDER_ACTOR_ID);
  let senderActorId = null;
  if (senderRaw) {
    if (ACTOR_ID.test(senderRaw)) senderActorId = senderRaw;
    else missing.push("COMMENT_SENDER_ACTOR_ID");
  }

  const originsRaw = clean(env.ALLOWED_ORIGINS);
  let allowedOrigins = new Set(DEFAULT_ALLOWED_ORIGINS);
  if (originsRaw === "*") allowedOrigins = "*";
  else if (originsRaw) allowedOrigins = new Set(splitList(originsRaw).map((o) => o.replace(/\/+$/, "").toLowerCase()));

  return {
    ok: missing.length === 0,
    missing,
    hubspotKey,
    connectorToken,
    allowedInboxIds,
    portalId,
    uiDomain,
    apiBase,
    senderActorId,
    allowedOrigins,
  };
}

/** True if the inbox ID (number or string) may be written to. */
export function isInboxAllowed(config, inboxId) {
  if (config.allowedInboxIds === "*") return true;
  if (inboxId === null || inboxId === undefined) return false;
  return config.allowedInboxIds instanceof Set && config.allowedInboxIds.has(String(inboxId));
}

/** Link to the thread in the HubSpot inbox, or null if the portal ID is not configured. */
export function threadLink(config, threadId) {
  if (!config.portalId) return null;
  return `https://${config.uiDomain}/live-messages/${config.portalId}/inbox/${threadId}`;
}
