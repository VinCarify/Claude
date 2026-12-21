import { test } from "node:test";
import assert from "node:assert/strict";
import { buildComment, escapeHtml, normalizeLine, normalizeMultiline, toHtmlParagraphs } from "../lib/comment.mjs";

test("escapeHtml escapes markup characters", () => {
  assert.equal(escapeHtml(`<b>"Tom" & 'Jerry'</b>`), "&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;");
});

test("normalizeMultiline unifies line breaks, drops control characters and extra blank lines", () => {
  const input = "  Grüezi Herr Muster,\r\n\r\n\r\n\r\nDanke\u0007 für Ihre Anfrage.   \rFreundliche Grüsse\u0000  ";
  assert.equal(normalizeMultiline(input), "Grüezi Herr Muster,\n\nDanke für Ihre Anfrage.\nFreundliche Grüsse");
});

test("normalizeMultiline keeps tabs and single line breaks", () => {
  assert.equal(normalizeMultiline("a\tb\nc"), "a\tb\nc");
});

test("normalizeLine collapses whitespace and line breaks", () => {
  assert.equal(normalizeLine("  max.muster@example.com,\n  anna.muster@example.com \t"), "max.muster@example.com, anna.muster@example.com");
});

test("toHtmlParagraphs splits on blank lines and keeps single breaks as <br>", () => {
  assert.equal(toHtmlParagraphs("Zeile 1\nZeile 2\n\nAbsatz <2>"), "<p>Zeile 1<br>Zeile 2</p><p>Absatz &lt;2&gt;</p>");
});

test("buildComment: header first, draft last, optional meta lines", () => {
  const { text, richText } = buildComment({
    draft: "Grüezi Frau Muster,\n\nbesten Dank.\nVinzenz",
    to: "anna.muster@example.com",
    subject: "Ihr Flottenangebot",
    note: "Lead kam über eine Weiterleitung.",
  });
  assert.equal(
    text,
    [
      "Antwortentwurf von Claude: bitte prüfen, anpassen und senden.",
      "An: anna.muster@example.com\nBetreff: Ihr Flottenangebot",
      "Hinweis: Lead kam über eine Weiterleitung.",
      "Entwurf:\nGrüezi Frau Muster,\n\nbesten Dank.\nVinzenz",
    ].join("\n\n"),
  );
  assert.ok(richText.startsWith("<p><strong>Antwortentwurf von Claude</strong>: bitte prüfen, anpassen und senden.</p>"));
  assert.ok(richText.includes("<p><strong>An:</strong> anna.muster@example.com<br><strong>Betreff:</strong> Ihr Flottenangebot</p>"));
  assert.ok(richText.endsWith("<p><strong>Entwurf:</strong></p><p>Grüezi Frau Muster,</p><p>besten Dank.<br>Vinzenz</p>"));
});

test("buildComment without optional fields has no meta paragraph", () => {
  const { text, richText } = buildComment({ draft: "Hallo" });
  assert.equal(text, "Antwortentwurf von Claude: bitte prüfen, anpassen und senden.\n\nEntwurf:\nHallo");
  assert.ok(!richText.includes("An:"));
  assert.ok(!richText.includes("Hinweis:"));
});

test("buildComment escapes HTML in every field", () => {
  const { richText } = buildComment({
    draft: "<script>alert(1)</script>",
    to: '"x" <x@y.ch>',
    subject: "<b>",
    note: "a & b",
  });
  assert.ok(!richText.includes("<script>"));
  assert.ok(richText.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(richText.includes("&quot;x&quot; &lt;x@y.ch&gt;"));
  assert.ok(richText.includes("a &amp; b"));
});

test("no em dashes in the comment template", () => {
  const { text, richText } = buildComment({ draft: "x", to: "y", subject: "z", note: "n" });
  assert.ok(!/\u2014/.test(text + richText));
});
