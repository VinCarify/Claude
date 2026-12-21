// Request checks before any MCP processing: the shared connector token and the
// browser Origin (MCP requires servers to validate it against DNS rebinding).

import { createHash, timingSafeEqual } from "node:crypto";

function sha256(value) {
  return createHash("sha256").update(String(value), "utf8").digest();
}

/**
 * Reads the token Claude sends. Claude's custom connector dialog stores it as a
 * request header; accepted: "Authorization: Bearer <token>" (also without the
 * "Bearer" prefix), "x-api-key: <token>" or "x-auth-token: <token>".
 * Never from the URL.
 */
export function extractToken(headers) {
  const authorization = headers.get("authorization");
  if (authorization) {
    const match = /^bearer\s+(.+)$/is.exec(authorization.trim());
    return (match ? match[1] : authorization).trim();
  }
  const apiKey = headers.get("x-api-key") ?? headers.get("x-auth-token");
  return apiKey ? apiKey.trim() : "";
}

/** Constant-time comparison of the supplied token with the configured one. */
export function checkToken(headers, expected) {
  if (typeof expected !== "string" || expected === "") return false;
  const supplied = extractToken(headers);
  // Always hash and compare (also for missing tokens) to keep timing uniform.
  const same = timingSafeEqual(sha256(supplied), sha256(expected));
  return same && supplied !== "";
}

/** No Origin header (server-to-server calls from Claude) is fine; a present one must be allowed. */
export function isOriginAllowed(headers, allowedOrigins) {
  const origin = headers.get("origin");
  if (origin === null || origin === "") return true;
  if (allowedOrigins === "*") return true;
  return allowedOrigins instanceof Set && allowedOrigins.has(origin.trim().replace(/\/+$/, "").toLowerCase());
}
