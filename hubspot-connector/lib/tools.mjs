// The connector's two tools. Both write to HubSpot, neither can reach a customer:
//   post_reply_draft  posts a reply draft as an internal comment on an inbox thread
//   assign_thread     assigns a thread to a colleague (HubSpot notifies them)
//
// Every call first reads the thread and checks that its inbox is allowed
// (ALLOWED_INBOX_IDS). Tool problems come back as results with isError: true,
// so Claude can read the message and correct itself.

import {
  MAX_DRAFT_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_SUBJECT_LENGTH,
  MAX_TO_LENGTH,
  buildComment,
  normalizeLine,
  normalizeMultiline,
} from "./comment.mjs";
import { isInboxAllowed, threadLink } from "./config.mjs";
import { HubSpotError } from "./hubspot.mjs";

const THREAD_ID = /^[0-9]{1,20}$/;
const USER_ID = /^(?:A-)?([0-9]{1,20})$/;

// HubSpot's channel IDs (originalChannelId on a thread). Comments work the same on every channel.
const CHANNELS = Object.freeze({ "1000": "Livechat", "1002": "E-Mail", "1003": "Formular", "1007": "WhatsApp" });
// WhatsApp only allows free-text replies within 24 hours of the customer's last message.
const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

export function channelName(thread) {
  const id = thread?.originalChannelId;
  if (id === undefined || id === null) return null;
  return CHANNELS[String(id)] ?? `Kanal ${String(id).replace(/[^0-9A-Za-z_-]/g, "").slice(0, 20)}`;
}

/** True if the last customer message is known to be older than 24 hours. */
function whatsappWindowClosed(thread, now) {
  const received = Date.parse(thread?.latestMessageReceivedTimestamp ?? "");
  return Number.isFinite(received) && now - received > WHATSAPP_WINDOW_MS;
}

const THREAD_ID_SCHEMA = Object.freeze({
  type: "string",
  pattern: "^[0-9]{1,20}$",
  description:
    'HubSpot inbox thread ID: the field "threadId" in the HubSpot connector\'s search_conversations results ' +
    '(not "conversationId"), e.g. "20000000001".',
});

export const TOOLS = Object.freeze([
  Object.freeze({
    name: "post_reply_draft",
    title: "Antwortentwurf in HubSpot ablegen",
    description:
      "Posts a reply draft as an internal comment on a HubSpot inbox thread (email, form, live chat or WhatsApp), " +
      "so everyone working the inbox can review it, adjust it and send it from HubSpot. Comments are internal: the " +
      "contact never sees them, and this tool never sends a message. Use the threadId (not the conversationId) from the HubSpot connector's " +
      "search_conversations results. Post each draft once; only threads in the inboxes this connector is set up " +
      "for are accepted.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: THREAD_ID_SCHEMA,
        draft: {
          type: "string",
          minLength: 1,
          maxLength: MAX_DRAFT_LENGTH,
          description:
            "The complete reply exactly as it should be sent, in the language of the customer. Email and form " +
            "threads: greeting, body and signature. Live chat and WhatsApp: short and conversational, no subject, " +
            "no signature block. Plain text; a blank line separates paragraphs.",
        },
        to: {
          type: "string",
          maxLength: MAX_TO_LENGTH,
          description:
            "Recipient(s), only if the reply should not simply go to the sender of the thread, for example the " +
            "lead behind a forwarded email. Shown above the draft.",
        },
        subject: {
          type: "string",
          maxLength: MAX_SUBJECT_LENGTH,
          description: "Subject line, only if the reply needs a new or changed subject.",
        },
        note: {
          type: "string",
          maxLength: MAX_NOTE_LENGTH,
          description:
            "Short internal note for the colleague who reviews the draft (context, open points). Not part of the reply.",
        },
      },
      required: ["threadId", "draft"],
      additionalProperties: false,
    },
    annotations: Object.freeze({
      title: "Antwortentwurf in HubSpot ablegen",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    }),
  }),
  Object.freeze({
    name: "assign_thread",
    title: "HubSpot-Thread zuweisen",
    description:
      "Assigns a HubSpot inbox thread to a HubSpot user, who then gets HubSpot's usual assignment notification. " +
      "Use it after post_reply_draft when a specific colleague should review and send the draft. Needs the HubSpot " +
      "user ID (hs_internal_user_id of the USER object in the HubSpot connector), not the owner ID.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: THREAD_ID_SCHEMA,
        userId: {
          type: "string",
          pattern: "^(A-)?[0-9]{1,20}$",
          description: 'HubSpot user ID (hs_internal_user_id), e.g. "12345678". Not the owner ID.',
        },
      },
      required: ["threadId", "userId"],
      additionalProperties: false,
    },
    annotations: Object.freeze({
      title: "HubSpot-Thread zuweisen",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    }),
  }),
]);

const TOOL_NAMES = new Set(TOOLS.map((tool) => tool.name));

export function isKnownTool(name) {
  return TOOL_NAMES.has(name);
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

function errorResult(message) {
  return { content: [{ type: "text", text: message }], isError: true };
}

function okResult(summary, data) {
  return {
    content: [{ type: "text", text: `${summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

/** Message for Claude when HubSpot refuses or fails. Names the cause, never a secret. */
export function describeHubSpotError(err, threadId) {
  if (!(err instanceof HubSpotError)) return "Unexpected error while talking to HubSpot. Nothing was changed.";
  switch (err.kind) {
    case "not_found":
      return (
        `HubSpot has no thread with ID ${threadId}. Use the field "threadId" from search_conversations, ` +
        `not "conversationId".`
      );
    case "auth":
      return "HubSpot rejected the connector's service key (401). Ask an admin to check HUBSPOT_SERVICE_KEY in Netlify.";
    case "forbidden":
      return (
        "HubSpot refused the request (403). The service key needs the scopes conversations.read and " +
        `conversations.write.${err.detail ? ` HubSpot says: ${err.detail}` : ""}`
      );
    case "rate_limited":
      return "HubSpot's rate limit was reached. Wait a minute and try again.";
    case "timeout":
    case "network":
    case "upstream":
      return "HubSpot did not answer properly. Try again in a moment. Nothing was confirmed as changed.";
    default:
      return `HubSpot rejected the request (${err.status ?? "error"}).${err.detail ? ` HubSpot says: ${err.detail}` : ""}`;
  }
}

// ---------------------------------------------------------------------------
// Input checks
// ---------------------------------------------------------------------------

function readThreadId(args) {
  const raw = typeof args.threadId === "number" ? String(args.threadId) : args.threadId;
  if (typeof raw !== "string" || !THREAD_ID.test(raw.trim())) {
    return { error: 'threadId must be the numeric thread ID as a string, e.g. "20000000001".' };
  }
  return { value: raw.trim() };
}

function readOptionalLine(args, key, max) {
  if (args[key] === undefined || args[key] === null) return { value: "" };
  if (typeof args[key] !== "string") return { error: `${key} must be text.` };
  const value = normalizeLine(args[key]);
  if (value.length > max) return { error: `${key} is too long (max. ${max} characters).` };
  return { value };
}

/** Reads the thread and checks it may be written to. Returns {thread, inboxId} or {error}. */
async function loadWritableThread(ctx, threadId) {
  let thread;
  try {
    thread = await ctx.hubspot.getThread(threadId);
  } catch (err) {
    return { error: describeHubSpotError(err, threadId) };
  }
  if (!thread || typeof thread !== "object") {
    return { error: "HubSpot returned no thread data. Nothing was changed." };
  }
  if (thread.archived === true) {
    return { error: `Thread ${threadId} is archived (in the trash). Nothing was changed.` };
  }
  const inboxId = thread.inboxId === undefined || thread.inboxId === null ? null : String(thread.inboxId);
  if (!isInboxAllowed(ctx.config, inboxId)) {
    return {
      error:
        inboxId === null
          ? `HubSpot did not say which inbox thread ${threadId} belongs to, so the connector did not write to it.`
          : `Thread ${threadId} is in inbox ${inboxId}, which this connector may not write to. Nothing was changed.`,
    };
  }
  return { thread, inboxId };
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

async function postReplyDraft(args, ctx) {
  const threadId = readThreadId(args);
  if (threadId.error) return errorResult(threadId.error);

  if (typeof args.draft !== "string") return errorResult("draft must be the reply text.");
  const draft = normalizeMultiline(args.draft);
  if (draft === "") return errorResult("draft is empty.");
  if (draft.length > MAX_DRAFT_LENGTH) return errorResult(`draft is too long (max. ${MAX_DRAFT_LENGTH} characters).`);

  const to = readOptionalLine(args, "to", MAX_TO_LENGTH);
  if (to.error) return errorResult(to.error);
  const subject = readOptionalLine(args, "subject", MAX_SUBJECT_LENGTH);
  if (subject.error) return errorResult(subject.error);

  let note = "";
  if (args.note !== undefined && args.note !== null) {
    if (typeof args.note !== "string") return errorResult("note must be text.");
    note = normalizeMultiline(args.note);
    if (note.length > MAX_NOTE_LENGTH) return errorResult(`note is too long (max. ${MAX_NOTE_LENGTH} characters).`);
  }

  const target = await loadWritableThread(ctx, threadId.value);
  if (target.error) return errorResult(target.error);

  const comment = buildComment({ draft, to: to.value, subject: subject.value, note });
  let message;
  try {
    message = await ctx.hubspot.postComment(threadId.value, { ...comment, senderActorId: ctx.config.senderActorId });
  } catch (err) {
    return errorResult(describeHubSpotError(err, threadId.value));
  }

  const link = threadLink(ctx.config, threadId.value);
  const status = typeof target.thread.status === "string" ? target.thread.status : null;
  const channel = channelName(target.thread);
  const data = {
    posted: true,
    threadId: threadId.value,
    inboxId: target.inboxId,
    channel,
    threadStatus: status,
    commentId: message && typeof message.id === "string" ? message.id : null,
    link,
  };
  let summary = `Draft posted as an internal comment on thread ${threadId.value} (inbox ${target.inboxId}). The contact does not see it; a colleague sends the reply from HubSpot.`;
  if (status && status !== "OPEN") summary += ` Note: the thread status is ${status}.`;
  if (channel === "WhatsApp" && whatsappWindowClosed(target.thread, Date.now())) {
    summary +=
      " Note: the customer's last WhatsApp message is older than 24 hours, so HubSpot only allows a WhatsApp " +
      "template, not free text.";
  }
  if (link) summary += ` Open: ${link}`;
  return okResult(summary, data);
}

async function assignThread(args, ctx) {
  const threadId = readThreadId(args);
  if (threadId.error) return errorResult(threadId.error);

  const rawUser = typeof args.userId === "number" ? String(args.userId) : args.userId;
  const match = typeof rawUser === "string" ? USER_ID.exec(rawUser.trim()) : null;
  if (!match) return errorResult('userId must be the HubSpot user ID (hs_internal_user_id), e.g. "12345678".');
  const actorId = `A-${match[1]}`;

  const target = await loadWritableThread(ctx, threadId.value);
  if (target.error) return errorResult(target.error);

  try {
    await ctx.hubspot.assignThread(threadId.value, actorId);
  } catch (err) {
    if (err instanceof HubSpotError && err.kind === "bad_request") {
      return errorResult(
        `HubSpot did not accept user ${match[1]} as assignee (${err.status}). Check that it is the user ID ` +
          `(hs_internal_user_id), not the owner ID, and that the user has access to the inbox.` +
          (err.detail ? ` HubSpot says: ${err.detail}` : ""),
      );
    }
    return errorResult(describeHubSpotError(err, threadId.value));
  }

  const link = threadLink(ctx.config, threadId.value);
  const data = { assigned: true, threadId: threadId.value, inboxId: target.inboxId, assignedTo: actorId, link };
  let summary = `Thread ${threadId.value} is now assigned to user ${match[1]}; HubSpot notifies them.`;
  if (link) summary += ` Open: ${link}`;
  return okResult(summary, data);
}

const HANDLERS = { post_reply_draft: postReplyDraft, assign_thread: assignThread };

/**
 * Runs a known tool. Never throws: unexpected failures become an error result.
 * @param {string} name
 * @param {object} args
 * @param {{config: object, hubspot: object}} ctx
 */
export async function callTool(name, args, ctx) {
  const handler = HANDLERS[name];
  if (!handler) return errorResult(`Unknown tool ${name}.`);
  try {
    return await handler(args && typeof args === "object" && !Array.isArray(args) ? args : {}, ctx);
  } catch (err) {
    console.error("tool_failed", name, err?.name || "Error");
    return errorResult("Unexpected error in the connector. Nothing was confirmed as changed.");
  }
}
