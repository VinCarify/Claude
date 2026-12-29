// Builds the internal HubSpot comment that carries a reply draft.
//
// The comment is German (the team's working language) and as short as possible: heading, note,
// draft. The draft comes last, so a colleague can select it in one go and paste it into the
// reply editor. Only the German version of a conversation in another language follows after it.

export const MAX_DRAFT_LENGTH = 20000;
export const MAX_TO_LENGTH = 500;
export const MAX_SUBJECT_LENGTH = 300;

// Callers find existing drafts in a thread by the words "Antwortentwurf von Claude".
const HEADER_TEXT = "Antwortentwurf von Claude: bitte prüfen";
const HEADER_HTML = "<strong>Antwortentwurf von Claude</strong>: bitte prüfen";

const INTERNAL_LABEL = "NUR INTERN, NICHT MITSENDEN";
const CUSTOMER_LABEL = "Kundennachricht auf Deutsch:";
const REPLY_LABEL = "Unsere Antwort auf Deutsch:";
const GERMAN_BLOCK = new RegExp(`^(?:={3,}\\n+)?${INTERNAL_LABEL}`, "m");

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Multi-line text: unifies line endings, drops control characters (keeps tab and
 * line break), removes trailing spaces per line, collapses 3+ line breaks to one
 * blank line and trims the whole text.
 */
export function normalizeMultiline(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/(?<![ \t])[ \t]+\n/g, "\n") // the lookbehind keeps long runs of spaces fast
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Single-line text: every run of whitespace or control characters becomes one space. */
export function normalizeLine(value) {
  return String(value ?? "")
    .replace(/[\s\u0000-\u001F\u007F]+/g, " ")
    .trim();
}

/** Plain text to HTML paragraphs: blank lines separate paragraphs, single breaks become <br>. */
export function toHtmlParagraphs(text) {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${paragraph.split("\n").map(escapeHtml).join("<br>")}</p>`)
    .join("");
}

/** The conversation in German, for replies in a language the team may not read. Goes below the draft. */
export function buildGermanBlock({ customerMessage, draft }) {
  return [
    `==============================\n${INTERNAL_LABEL}`,
    `${CUSTOMER_LABEL}\n${customerMessage}`,
    `${REPLY_LABEL}\n${draft}`,
  ].join("\n\n");
}

/** Splits off a German block that the caller wrote into the draft itself (the way before version 1.1.0). */
export function splitGermanBlock(draft) {
  const start = draft.search(GERMAN_BLOCK);
  if (start < 0) return { reply: draft, germanBlock: "" };
  return { reply: draft.slice(0, start).trim(), germanBlock: draft.slice(start).trim() };
}

function germanBlockHtml(germanBlock) {
  return [INTERNAL_LABEL, CUSTOMER_LABEL, REPLY_LABEL].reduce(
    (html, label) => html.replace(label, `<strong>${label}</strong>`),
    toHtmlParagraphs(germanBlock),
  );
}

/**
 * @param {{draft: string, to?: string, subject?: string, note?: string, germanBlock?: string}} input
 *   Already validated and normalized values (see tools.mjs).
 * @returns {{text: string, richText: string}}
 */
export function buildComment({ draft, to, subject, note, germanBlock }) {
  const metaText = [];
  const metaHtml = [];
  if (to) {
    metaText.push(`An: ${to}`);
    metaHtml.push(`<strong>An:</strong> ${escapeHtml(to)}`);
  }
  if (subject) {
    metaText.push(`Betreff: ${subject}`);
    metaHtml.push(`<strong>Betreff:</strong> ${escapeHtml(subject)}`);
  }

  const textParts = [HEADER_TEXT];
  if (metaText.length > 0) textParts.push(metaText.join("\n"));
  if (note) textParts.push(`Hinweis: ${note}`);
  textParts.push(`Entwurf:\n${draft}`);
  if (germanBlock) textParts.push(germanBlock);

  let richText = `<p>${HEADER_HTML}</p>`;
  if (metaHtml.length > 0) richText += `<p>${metaHtml.join("<br>")}</p>`;
  if (note) richText += `<p><strong>Hinweis:</strong> ${note.split("\n").map(escapeHtml).join("<br>")}</p>`;
  richText += `<p><strong>Entwurf:</strong></p>${toHtmlParagraphs(draft)}`;
  if (germanBlock) richText += germanBlockHtml(germanBlock);

  return { text: textParts.join("\n\n"), richText };
}
