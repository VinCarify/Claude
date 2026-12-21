import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowedApiBase, isInboxAllowed, readConfig, threadLink } from "../lib/config.mjs";
import { TOKEN, makeConfig } from "./helpers.mjs";

test("complete configuration is ok", () => {
  const config = makeConfig();
  assert.equal(config.ok, true);
  assert.deepEqual(config.missing, []);
  assert.equal(config.apiBase, "https://api.hubapi.com");
  assert.equal(config.uiDomain, "app-eu1.hubspot.com");
  assert.equal(config.senderActorId, null);
});

test("missing secrets are named, never their values", () => {
  const config = readConfig({ CONNECTOR_TOKEN: "short" });
  assert.equal(config.ok, false);
  assert.deepEqual(config.missing, ["HUBSPOT_SERVICE_KEY", "CONNECTOR_TOKEN", "ALLOWED_INBOX_IDS"]);
});

test("connector token needs at least 32 characters", () => {
  assert.ok(makeConfig({ CONNECTOR_TOKEN: "x".repeat(31) }).missing.includes("CONNECTOR_TOKEN"));
  assert.equal(makeConfig({ CONNECTOR_TOKEN: "x".repeat(32) }).ok, true);
});

test("ALLOWED_INBOX_IDS: list of digits or *", () => {
  const list = makeConfig({ ALLOWED_INBOX_IDS: " 111222333, 444555666 " });
  assert.equal(list.ok, true);
  assert.equal(isInboxAllowed(list, 111222333), true);
  assert.equal(isInboxAllowed(list, "444555666"), true);
  assert.equal(isInboxAllowed(list, "999"), false);
  assert.equal(isInboxAllowed(list, null), false);

  const all = makeConfig({ ALLOWED_INBOX_IDS: "*" });
  assert.equal(isInboxAllowed(all, "999"), true);

  assert.ok(makeConfig({ ALLOWED_INBOX_IDS: "111222333, abc" }).missing.includes("ALLOWED_INBOX_IDS"));
  assert.ok(makeConfig({ ALLOWED_INBOX_IDS: " " }).missing.includes("ALLOWED_INBOX_IDS"));
});

test("optional values are validated", () => {
  const bad = makeConfig({
    HUBSPOT_PORTAL_ID: "abc",
    HUBSPOT_UI_DOMAIN: "evil.example",
    HUBSPOT_API_BASE: "https://evil.example",
    COMMENT_SENDER_ACTOR_ID: "12345678",
  });
  assert.deepEqual(bad.missing, ["HUBSPOT_PORTAL_ID", "HUBSPOT_UI_DOMAIN", "HUBSPOT_API_BASE", "COMMENT_SENDER_ACTOR_ID"]);
  assert.equal(makeConfig({ COMMENT_SENDER_ACTOR_ID: "A-12345678" }).senderActorId, "A-12345678");
});

test("API base: only HubSpot over https, plain http only on localhost", () => {
  assert.equal(isAllowedApiBase("https://api.hubapi.com"), true);
  assert.equal(isAllowedApiBase("https://api-eu1.hubapi.com/"), true);
  assert.equal(isAllowedApiBase("http://api.hubapi.com"), false);
  assert.equal(isAllowedApiBase("https://hubapi.com.evil.example"), false);
  assert.equal(isAllowedApiBase("https://api.hubapi.com/conversations"), false);
  assert.equal(isAllowedApiBase("https://user:pw@api.hubapi.com"), false);
  assert.equal(isAllowedApiBase("http://127.0.0.1:4010"), true);
  assert.equal(isAllowedApiBase("not a url"), false);
});

test("thread link needs the portal ID", () => {
  assert.equal(threadLink(makeConfig(), "1001"), "https://app-eu1.hubspot.com/live-messages/1234567/inbox/1001");
  assert.equal(threadLink(makeConfig({ HUBSPOT_PORTAL_ID: "" }), "1001"), null);
});

test("allowed origins default to Claude's web apps", () => {
  const config = makeConfig();
  assert.ok(config.allowedOrigins.has("https://claude.ai"));
  assert.equal(makeConfig({ ALLOWED_ORIGINS: "*" }).allowedOrigins, "*");
  assert.ok(makeConfig({ ALLOWED_ORIGINS: "https://example.com/" }).allowedOrigins.has("https://example.com"));
  assert.equal(TOKEN.length >= 32, true);
});
