// The connector's two tools. Both write to HubSpot, neither can reach a customer:
//   post_reply_draft  posts a reply draft as an internal comment on an inbox thread
//   assign_thread     assigns a thread to a colleague (HubSpot notifies them)
//
// Every call first reads the thread and checks that its inbox is allowed
// (ALLOWED_INBOX_IDS). A draft must also follow the format rules (format.mjs).
// Tool problems come back as results with isError: true, so Claude can read the
// message and correct itself.

import {
  MAX_DRAFT_LENGTH,
  MAX_SUBJECT_LENGTH,
  MAX_TO_LENGTH,
  buildComment,
  buildGermanBlock,
  normalizeLine,
  normalizeMultiline,
  splitGermanBlock,
} from "./comment.mjs";
import { isInboxAllowed, threadLink } from "./config.mjs";
import { MAX_NOTE_LENGTH, checkFormat } from "./format.mjs";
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
      "so everyone working the inbox can review it, copy it and send it from HubSpot. Comments are internal: the " +
      "contact never sees them, and this tool never sends a message. Use the threadId (not the conversationId) from " +
      "the HubSpot connector's search_conversations results. Only threads in the inboxes this connector is set up " +
      "for are accepted. The format is checked first: if something does not fit, nothing is posted and the result " +
      "says what to fix. Post each draft once, because a comment can neither be edited nor deleted.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: THREAD_ID_SCHEMA,
        draft: {
          type: "string",
          minLength: 1,
          maxLength: MAX_DRAFT_LENGTH,
          description:
            "The complete reply, ready to copy and send, in the customer's language (Swiss German is answered in " +
            "standard German). On every channel, also live chat and WhatsApp: greeting, answer, closing and, as the " +
            'last line, the team signature: "CARIFY Team" (German, English and all other languages), "Votre équipe ' +
            'CARIFY" (French) or "Il team CARIFY" (Italian). Write as the team (wir, we, nous, noi), never as one person ' +
            '("ich", "mir", "I", "let me know"), and never sign with a person\'s name or title. Menu names and ' +
            "quotations go in «». Answer only what was asked, in about 120 words, on live chat and WhatsApp in one to " +
            "three sentences. Promise nothing that nobody has confirmed (dates, availability, prices, discounts, " +
            'refunds), unless the note holds the draft back with "Erst klären". No placeholders or variants. Plain ' +
            "text with a blank line between paragraphs, no Markdown, emojis or dashes. German: Swiss spelling (ss), " +
            "amounts as CHF 2'500.",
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
          description:
            "Subject line in the language of the reply, only if the reply needs a new or changed subject. " +
            "No placeholders or dashes.",
        },
        note: {
          type: "string",
          maxLength: MAX_NOTE_LENGTH,
          description:
            "Internal note in German for the colleague who sends the reply, not part of the reply. At most three " +
            'short lines. Line 1: what it is about, in one sentence. Line 2: "Kann raus." or "Kann raus. Danach ' +
            'klären: Person (Frage?).", or, only if the reply must not go out yet, "Erst klären: Person (Frage?)." ' +
            'Line 3, only if there is something to watch when sending: "Senden: ..." (deadline, CC, end of the ' +
            'WhatsApp window). Write names and dates out, never "heute" or "morgen", the note is read later. No dashes.',
        },
        customerMessageGerman: {
          type: "string",
          maxLength: MAX_DRAFT_LENGTH,
          description:
            "Required if the reply is in French, Italian or any other language except German and English, otherwise " +
            "leave it out: everything the customer wrote since our last reply, translated into German in full. Goes " +
            "together with draftGerman; the connector shows both below the draft, marked as internal. Never put " +
            "translations into draft.",
        },
        draftGerman: {
          type: "string",
          maxLength: MAX_DRAFT_LENGTH,
          description: "Together with customerMessageGerman: our reply, translated into German in full.",
        },
      },
      required: ["threadId", "draft", "note"],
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

function readOptionalText(args, key) {
  if (args[key] === undefined || args[key] === null) return { value: "" };
  if (typeof args[key] !== "string") return { error: `${key} must be text.` };
  const value = normalizeMultiline(args[key]);
  if (value.length > MAX_DRAFT_LENGTH) return { error: `${key} is too long (max. ${MAX_DRAFT_LENGTH} characters).` };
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
  const draft = readOptionalText(args, "draft");
  const note = readOptionalText(args, "note");
  const customerMessageGerman = readOptionalText(args, "customerMessageGerman");
  const draftGerman = readOptionalText(args, "draftGerman");
  const to = readOptionalLine(args, "to", MAX_TO_LENGTH);
  const subject = readOptionalLine(args, "subject", MAX_SUBJECT_LENGTH);
  for (const { error } of [threadId, draft, note, customerMessageGerman, draftGerman, to, subject]) {
    if (error) return errorResult(error);
  }

  const { reply, germanBlock } = splitGermanBlock(draft.value);
  if (reply === "") return errorResult("draft must be the reply text.");
  const problems = checkFormat({
    reply,
    subject: subject.value,
    note: note.value,
    germanBlock,
    customerMessageGerman: customerMessageGerman.value,
    draftGerman: draftGerman.value,
  });
  if (problems.length > 0) {
    return errorResult(["Nothing was posted. Fix this and call the tool again:", ...problems].join("\n- "));
  }

  const target = await loadWritableThread(ctx, threadId.value);
  if (target.error) return errorResult(target.error);

  const comment = buildComment({
    draft: reply,
    to: to.value,
    subject: subject.value,
    note: note.value,
    germanBlock:
      customerMessageGerman.value && draftGerman.value
        ? buildGermanBlock({ customerMessage: customerMessageGerman.value, draft: draftGerman.value })
        : germanBlock,
  });
  let message;
  try {
    message = await ctx.hubspot.postComment(threadId.value, { ...comment, senderActorId: ctx.config.senderActorId });
  } catch (err) {
    // The comment may exist although no answer came back, and a second one cannot be deleted.
    if (["timeout", "network", "upstream"].includes(err?.kind)) {
      return errorResult(
        "HubSpot did not answer properly, and the comment may be in the thread anyway. Wait a minute, look for this " +
          'draft in the thread ("Antwortentwurf von Claude") and post it again only if it is missing.',
      );
    }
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
