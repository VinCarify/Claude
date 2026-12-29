import { test } from "node:test";
import assert from "node:assert/strict";
import { HubSpotError } from "../lib/hubspot.mjs";
import { TOOLS, callTool } from "../lib/tools.mjs";
import { DRAFT, NOTE, fakeHubSpot, makeConfig } from "./helpers.mjs";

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
      draft: DRAFT.replaceAll("\n", "\r\n"),
      to: "max.muster@example.com",
      note: NOTE,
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
  assert.ok(comment.text.includes(`Hinweis: ${NOTE}`));
  assert.ok(comment.text.endsWith(`Entwurf:\n${DRAFT}`));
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
  const result = await callTool("post_reply_draft", { threadId: 1004, draft: DRAFT, note: NOTE }, c);
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.inboxId, "111222333");
  assert.match(text(result), /status is CLOSED/);
});

test("post_reply_draft: live chat and WhatsApp threads get drafts too, with the channel named", async () => {
  const chat = ctx();
  const chatResult = await callTool("post_reply_draft", { threadId: "1006", draft: DRAFT, note: NOTE }, chat);
  assert.equal(chatResult.isError, undefined);
  assert.equal(chatResult.structuredContent.channel, "Livechat");
  assert.doesNotMatch(text(chatResult), /24 hours/);

  const wa = ctx();
  const waResult = await callTool("post_reply_draft", { threadId: "1007", draft: DRAFT, note: NOTE }, wa);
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
  const result = await callTool("post_reply_draft", { threadId: "1008", draft: DRAFT, note: NOTE }, ctx({ threads }));
  assert.equal(result.isError, undefined);
  assert.doesNotMatch(text(result), /24 hours/);
});

test("post_reply_draft: thread without channel info still works", async () => {
  const result = await callTool("post_reply_draft", { threadId: 1004, draft: DRAFT, note: NOTE }, ctx());
  assert.equal(result.structuredContent.channel, null);
});

test("post_reply_draft: configured sender actor is passed on", async () => {
  const c = ctx({ env: { COMMENT_SENDER_ACTOR_ID: "A-12345678" } });
  await callTool("post_reply_draft", { threadId: "1001", draft: DRAFT, note: NOTE }, c);
  assert.equal(c.hubspot.calls[1].comment.senderActorId, "A-12345678");
});

test("post_reply_draft: other inbox, archived thread or unknown inbox are refused before writing", async () => {
  for (const [threadId, pattern] of [
    ["1002", /inbox 999, which this connector may not write to/],
    ["1003", /archived/],
    ["1005", /did not say which inbox/],
  ]) {
    const c = ctx();
    const result = await callTool("post_reply_draft", { threadId, draft: DRAFT, note: NOTE }, c);
    assert.equal(result.isError, true, threadId);
    assert.match(text(result), pattern);
    assert.equal(c.hubspot.calls.filter((call) => call.op === "postComment").length, 0);
  }
});

test("post_reply_draft: ALLOWED_INBOX_IDS=* allows every inbox", async () => {
  const c = ctx({ env: { ALLOWED_INBOX_IDS: "*" } });
  const result = await callTool("post_reply_draft", { threadId: "1002", draft: DRAFT, note: NOTE }, c);
  assert.equal(result.isError, undefined);
});

test("post_reply_draft: unknown thread hints at threadId vs conversationId", async () => {
  const result = await callTool("post_reply_draft", { threadId: "4242", draft: DRAFT, note: NOTE }, ctx());
  assert.equal(result.isError, true);
  assert.match(text(result), /not "conversationId"/);
});

test("post_reply_draft: the conversation in German goes below the draft", async () => {
  const reply = "Bonjour\n\nOui, elle est libre.\n\nMeilleures salutations\nVotre équipe CARIFY";
  const german = { customerMessageGerman: "Ist das Auto frei?", draftGerman: "Ja, es ist frei." };
  const viaFields = ctx();
  const result = await callTool("post_reply_draft", { threadId: "1001", draft: reply, note: NOTE, ...german }, viaFields);
  assert.equal(result.isError, undefined, text(result));
  const { comment } = viaFields.hubspot.calls[1];
  assert.ok(comment.text.includes(`Entwurf:\n${reply}\n\n====`));
  assert.ok(comment.text.endsWith("Unsere Antwort auf Deutsch:\nJa, es ist frei."));

  // A caller with an older tool list writes the same block into the draft.
  const viaDraft = ctx();
  const draft = comment.text.slice(comment.text.indexOf("Bonjour"));
  await callTool("post_reply_draft", { threadId: "1001", draft, note: NOTE }, viaDraft);
  assert.deepEqual(viaDraft.hubspot.calls[1].comment, comment);
});

test("post_reply_draft: input problems never reach HubSpot", async () => {
  const valid = { threadId: "1001", draft: DRAFT, note: NOTE };
  const cases = [
    [{ threadId: undefined }, /threadId/],
    [{ threadId: "12a" }, /threadId/],
    [{ draft: undefined }, /draft must be/],
    [{ draft: "  \n\n " }, /draft must be/],
    [{ draft: 5 }, /draft must be text/],
    [{ draft: "x".repeat(20001) }, /draft is too long/],
    [{ to: 5 }, /to must be text/],
    [{ subject: "s".repeat(301) }, /subject is too long/],
    [{ customerMessageGerman: ["x"] }, /customerMessageGerman must be text/],
    [{ note: undefined }, /note: is missing/],
    [{ note: "n".repeat(501) }, /note: has 501 characters/],
    [{ draft: `${DRAFT}\n\nMax Muster` }, /^Nothing was posted.*\n- draft: the last line must be the team signature/],
    [{ draft: "Ich prüfe das.", note: "" }, /\n- draft: the last line.*\n- draft: write as the team.*\n- note: is missing/],
  ];
  for (const [change, pattern] of cases) {
    const c = ctx();
    const result = await callTool("post_reply_draft", { ...valid, ...change }, c);
    assert.equal(result.isError, true, JSON.stringify(change).slice(0, 60));
    assert.match(text(result), pattern);
    assert.equal(c.hubspot.calls.length, 0);
  }
});

test("post_reply_draft: HubSpot errors become readable tool errors", async () => {
  const forbidden = await callTool(
    "post_reply_draft",
    { threadId: "1001", draft: DRAFT, note: NOTE },
    ctx({ failPost: new HubSpotError("forbidden", 403, "missing scope conversations.write") }),
  );
  assert.equal(forbidden.isError, true);
  assert.match(text(forbidden), /conversations\.read and conversations\.write/);
  assert.match(text(forbidden), /missing scope/);

  const auth = await callTool(
    "post_reply_draft",
    { threadId: "1001", draft: DRAFT, note: NOTE },
    ctx({ failGet: new HubSpotError("auth", 401) }),
  );
  assert.match(text(auth), /HUBSPOT_SERVICE_KEY/);

  const timeout = await callTool(
    "post_reply_draft",
    { threadId: "1001", draft: DRAFT, note: NOTE },
    ctx({ failPost: new HubSpotError("timeout", null) }),
  );
  assert.match(text(timeout), /did not answer properly/);
  assert.match(text(timeout), /post it again only if it is missing/);

  const crash = await callTool(
    "post_reply_draft",
    { threadId: "1001", draft: DRAFT, note: NOTE },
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
