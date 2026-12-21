import { test } from "node:test";
import assert from "node:assert/strict";
import { HubSpotError } from "../lib/hubspot.mjs";
import { TOOLS, callTool } from "../lib/tools.mjs";
import { fakeHubSpot, makeConfig } from "./helpers.mjs";

function ctx({ env = {}, ...hubspotOptions } = {}) {
  return { config: makeConfig(env), hubspot: fakeHubSpot(hubspotOptions) };
}

const text = (result) => result.content.map((c) => c.text).join("\n");

test("tool definitions are valid MCP tools", () => {
  for (const tool of TOOLS) {
    assert.match(tool.name, /^[A-Za-z0-9_.-]{1,128}$/);
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.description.length > 50);
  }
});

test("post_reply_draft: reads the thread, then posts one comment", async () => {
  const c = ctx();
  const result = await callTool(
    "post_reply_draft",
    {
      threadId: "1001",
      draft: "Grüezi Herr Muster,\r\n\r\nbesten Dank für Ihre Anfrage.\n\nFreundliche Grüsse\nVinzenz",
      to: "max.muster@example.com",
      note: "Bitte Fleet-Angebot erwähnen.",
    },
    c,
  );
  assert.equal(result.isError, undefined);
  assert.deepEqual(
    c.hubspot.calls.map((call) => call.op),
    ["getThread", "postComment"],
  );
  const { comment } = c.hubspot.calls[1];
  assert.ok(comment.text.startsWith("Antwortentwurf von Claude"));
  assert.ok(comment.text.includes("An: max.muster@example.com"));
  assert.ok(comment.text.includes("Hinweis: Bitte Fleet-Angebot erwähnen."));
  assert.ok(comment.text.endsWith("Freundliche Grüsse\nVinzenz"));
  assert.equal(comment.senderActorId, null);
  assert.deepEqual(result.structuredContent, {
    posted: true,
    threadId: "1001",
    inboxId: "111222333",
    channel: "E-Mail",
    threadStatus: "OPEN",
    commentId: "comment-1",
    link: "https://app-eu1.hubspot.com/live-messages/1234567/inbox/1001",
  });
  assert.match(text(result), /internal comment on thread 1001/);
});

test("post_reply_draft: numeric thread ID and numeric inbox ID are fine; closed status is mentioned", async () => {
  const c = ctx();
  const result = await callTool("post_reply_draft", { threadId: 1004, draft: "x" }, c);
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.inboxId, "111222333");
  assert.match(text(result), /status is CLOSED/);
});

test("post_reply_draft: live chat and WhatsApp threads get drafts too, with the channel named", async () => {
  const chat = ctx();
  const chatResult = await callTool("post_reply_draft", { threadId: "1006", draft: "Hoi! Gerne helfen wir." }, chat);
  assert.equal(chatResult.isError, undefined);
  assert.equal(chatResult.structuredContent.channel, "Livechat");
  assert.equal(chat.hubspot.calls[1].comment.text.includes("Hoi! Gerne helfen wir."), true);
  assert.doesNotMatch(text(chatResult), /24 hours/);

  const wa = ctx();
  const waResult = await callTool("post_reply_draft", { threadId: "1007", draft: "Hoi!" }, wa);
  assert.equal(waResult.isError, undefined);
  assert.equal(waResult.structuredContent.channel, "WhatsApp");
  assert.match(text(waResult), /older than 24 hours/);
});

test("post_reply_draft: WhatsApp within 24 hours gets no template warning", async () => {
  const threads = {
    "1008": {
      id: "1008",
      inboxId: "111222333",
      status: "OPEN",
      archived: false,
      originalChannelId: "1007",
      latestMessageReceivedTimestamp: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    },
  };
  const result = await callTool("post_reply_draft", { threadId: "1008", draft: "Hoi!" }, ctx({ threads }));
  assert.equal(result.isError, undefined);
  assert.doesNotMatch(text(result), /24 hours/);
});

test("post_reply_draft: thread without channel info still works", async () => {
  const result = await callTool("post_reply_draft", { threadId: 1004, draft: "x" }, ctx());
  assert.equal(result.structuredContent.channel, null);
});

test("post_reply_draft: configured sender actor is passed on", async () => {
  const c = ctx({ env: { COMMENT_SENDER_ACTOR_ID: "A-12345678" } });
  await callTool("post_reply_draft", { threadId: "1001", draft: "x" }, c);
  assert.equal(c.hubspot.calls[1].comment.senderActorId, "A-12345678");
});

test("post_reply_draft: other inbox, archived thread or unknown inbox are refused before writing", async () => {
  for (const [threadId, pattern] of [
    ["1002", /inbox 999, which this connector may not write to/],
    ["1003", /archived/],
    ["1005", /did not say which inbox/],
  ]) {
    const c = ctx();
    const result = await callTool("post_reply_draft", { threadId, draft: "x" }, c);
    assert.equal(result.isError, true, threadId);
    assert.match(text(result), pattern);
    assert.equal(c.hubspot.calls.filter((call) => call.op === "postComment").length, 0);
  }
});

test("post_reply_draft: ALLOWED_INBOX_IDS=* allows every inbox", async () => {
  const c = ctx({ env: { ALLOWED_INBOX_IDS: "*" } });
  const result = await callTool("post_reply_draft", { threadId: "1002", draft: "x" }, c);
  assert.equal(result.isError, undefined);
});

test("post_reply_draft: unknown thread hints at threadId vs conversationId", async () => {
  const result = await callTool("post_reply_draft", { threadId: "4242", draft: "x" }, ctx());
  assert.equal(result.isError, true);
  assert.match(text(result), /not "conversationId"/);
});

test("post_reply_draft: input problems never reach HubSpot", async () => {
  const cases = [
    [{ draft: "x" }, /threadId/],
    [{ threadId: "12a", draft: "x" }, /threadId/],
    [{ threadId: "1001" }, /draft/],
    [{ threadId: "1001", draft: "  \n\n " }, /draft is empty/],
    [{ threadId: "1001", draft: "x".repeat(20001) }, /too long/],
    [{ threadId: "1001", draft: "x", to: 5 }, /to must be text/],
    [{ threadId: "1001", draft: "x", subject: "s".repeat(301) }, /subject is too long/],
    [{ threadId: "1001", draft: "x", note: "n".repeat(2001) }, /note is too long/],
  ];
  for (const [args, pattern] of cases) {
    const c = ctx();
    const result = await callTool("post_reply_draft", args, c);
    assert.equal(result.isError, true, JSON.stringify(args).slice(0, 60));
    assert.match(text(result), pattern);
    assert.equal(c.hubspot.calls.length, 0);
  }
});

test("post_reply_draft: HubSpot errors become readable tool errors", async () => {
  const forbidden = await callTool(
    "post_reply_draft",
    { threadId: "1001", draft: "x" },
    ctx({ failPost: new HubSpotError("forbidden", 403, "missing scope conversations.write") }),
  );
  assert.equal(forbidden.isError, true);
  assert.match(text(forbidden), /conversations\.read and conversations\.write/);
  assert.match(text(forbidden), /missing scope/);

  const auth = await callTool(
    "post_reply_draft",
    { threadId: "1001", draft: "x" },
    ctx({ failGet: new HubSpotError("auth", 401) }),
  );
  assert.match(text(auth), /HUBSPOT_SERVICE_KEY/);

  const timeout = await callTool(
    "post_reply_draft",
    { threadId: "1001", draft: "x" },
    ctx({ failPost: new HubSpotError("timeout", null) }),
  );
  assert.match(text(timeout), /did not answer/);

  const crash = await callTool(
    "post_reply_draft",
    { threadId: "1001", draft: "x" },
    ctx({ failPost: new RangeError("boom") }),
  );
  assert.equal(crash.isError, true);
  assert.ok(!text(crash).includes("boom"));
});

test("assign_thread: assigns with an agent actor ID", async () => {
  for (const userId of ["12345678", "A-12345678", 12345678]) {
    const c = ctx();
    const result = await callTool("assign_thread", { threadId: "1001", userId }, c);
    assert.equal(result.isError, undefined, String(userId));
    assert.deepEqual(c.hubspot.calls[1], { op: "assignThread", id: "1001", actorId: "A-12345678" });
    assert.equal(result.structuredContent.assignedTo, "A-12345678");
  }
});

test("assign_thread: refuses bad IDs, other inboxes, and explains HubSpot 400", async () => {
  const bad = await callTool("assign_thread", { threadId: "1001", userId: "max.muster@example.com" }, ctx());
  assert.equal(bad.isError, true);

  const other = ctx();
  const otherResult = await callTool("assign_thread", { threadId: "1002", userId: "1" }, other);
  assert.equal(otherResult.isError, true);
  assert.equal(other.hubspot.calls.filter((call) => call.op === "assignThread").length, 0);

  const rejected = await callTool(
    "assign_thread",
    { threadId: "1001", userId: "987654321" },
    ctx({ failAssign: new HubSpotError("bad_request", 400, "Actor not found") }),
  );
  assert.equal(rejected.isError, true);
  assert.match(text(rejected), /not the owner ID/);
});

test("unknown tool names never reach a handler", async () => {
  const result = await callTool("send_email", {}, ctx());
  assert.equal(result.isError, true);
});
