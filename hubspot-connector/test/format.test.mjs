import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_NOTE_LENGTH, checkFormat } from "../lib/format.mjs";
import { DRAFT, NOTE } from "./helpers.mjs";

const GERMAN = { customerMessageGerman: "Wann kann ich das Auto abholen?", draftGerman: "Guten Tag\n\nDanke." };

function mail(body, { greeting = "Guten Tag Herr Muster", signature = "Freundliche Grüsse\nCARIFY Team" } = {}) {
  return `${greeting}\n\n${body}\n\n${signature}`;
}

/** Every draft in the table must pass or fail with exactly one problem that matches the pattern. */
function assertDraft(reply, pattern, extra = {}) {
  const problems = checkFormat({ reply, note: NOTE, ...extra });
  if (pattern === null) return assert.deepEqual(problems, [], reply);
  assert.equal(problems.length, 1, `${reply}\n=> ${problems.join("\n")}`);
  assert.match(problems[0], pattern);
}

test("a draft and a note in the right format pass", () => {
  assert.deepEqual(checkFormat({ reply: DRAFT, note: NOTE }), []);
});

test("the last line is the team signature, on every channel and in the language of the reply", () => {
  assertDraft("Hoi Max, das klappt.\nCARIFY Team", null);
  assertDraft("Hi Max,\n\nYes, you can.\n\nBest regards,\nCARIFY\u00a0Team", null);
  assertDraft("Buenos días\n\nGracias.\n\nSaludos\nCARIFY Team", null, GERMAN);
  assertDraft("Salut Max\n\nMerci.\n\nÀ bientôt\nVotre équipe CARIFY", null, GERMAN);

  const signature = /last line must be the team signature/;
  assertDraft("Hoi Max, das klappt.", signature);
  assertDraft(mail("Danke.", { signature: "Freundliche Grüsse\nMax Muster" }), signature);
  assertDraft(mail("Danke.", { signature: "Freundliche Grüsse\nMax vom CARIFY Team" }), signature);
  assertDraft(mail("Danke.", { signature: "Freundliche Grüsse\nCARIFY Team\n\nPS: Bis bald" }), signature);

  // A French or Italian greeting asks for the signature in that language.
  for (const greeting of ["Bonjour Madame", "Mesdames, Messieurs,", "Buongiorno", "Egregi Signori,"]) {
    assertDraft(mail("Merci, grazie.", { greeting }), signature, GERMAN);
  }
  // So does a French or Italian closing, whatever the greeting.
  assertDraft("Salut Max,\n\nMerci.\n\nMeilleures salutations\nCARIFY Team", signature, GERMAN);
  assertDraft("Ciao Max,\n\nGrazie.\n\nCari saluti\nCARIFY Team", signature, GERMAN);
  // "Cordialmente" is Italian, Spanish and Portuguese, there the signature decides.
  assertDraft("Olá Max,\n\nObrigado.\n\nCordialmente\nCARIFY Team", null, GERMAN);
  assertDraft("Ciao Max,\n\nGrazie.\n\nCordialmente\nIl team CARIFY", null, GERMAN);
});

test("no name and no title between closing and signature", () => {
  const signature = "Freundliche Grüsse\nMax Muster\nHead of Examples\nCARIFY Team";
  assertDraft(mail("Danke.", { signature }), /Remove "Max Muster", "Head of Examples"/);
  assertDraft("Hi Max,\n\nThank you.\n\nBest,\nMax Muster\nCARIFY Team", /Remove "Max Muster"/);
  assertDraft("Hoi Erika, das klappt. Liebe Grüsse, Max\nCARIFY Team", /Remove "Max"/);
  assertDraft(mail("Danke.", { signature: "Freundliche Grüsse aus Zürich\nCARIFY Team" }), null);
  for (const wish of ["Einen guten Start ins 2027!", "Einen guten Start ins neue Jahr", "Happy New Year"]) {
    assertDraft(mail("Danke.", { signature: `Liebe Grüsse\n${wish}\nCARIFY Team` }), null);
  }

  // Greetings in the text itself are not a closing.
  assertDraft("Guten Tag\n\nDanke für die lieben Grüsse!\n\nAuch Ihnen alles Gute.\nCARIFY Team", null);
  assertDraft("Hi Max,\n\nThank you for your kind wishes!\n\nThe car is ready.\n\nBest,\nCARIFY Team", null);
  assertDraft(mail("Danke und liebe Grüsse\n\nDas Auto ist bereit."), null);
  assertDraft(mail("Danke.", { signature: "Einen guten Start ins neue Jahr und liebe Grüsse\nCARIFY Team" }), null);
});

test("one reply with one signature: no variants, no translation below", () => {
  assertDraft(`${mail("Ja.")}\n\n${mail("Nein.")}`, /one reply with one signature/);
  assertDraft(`Hola Max\n\nGracias.\n\nSaludos\nCARIFY Team\n\nAuf Deutsch:\n\n${mail("Danke.")}`, /one signature/);

  // The translation below a French reply: both problems are named, the signature and the German fields.
  const translated = `Bonjour\n\nMerci.\n\nVotre équipe CARIFY\n\nAuf Deutsch:\n\n${mail("Danke.")}`;
  const problems = checkFormat({ reply: translated, note: NOTE });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /one signature/);
  assert.match(problems[1], /customerMessageGerman and draftGerman/);

  // The subject has its own field.
  assertDraft(`Betreff: Ihre Anfrage\n\n${mail("Danke.")}`, /field subject/);
});

test("replies come from the team, not from one person", () => {
  const french = { greeting: "Bonjour Madame", signature: "Meilleures salutations\nVotre équipe CARIFY" };
  const italian = { greeting: "Buongiorno", signature: "Cordiali saluti\nIl team CARIFY" };

  for (const body of [
    "Das habe ich geprüft.",
    "Melden Sie sich bei mir.",
    "Meine Kollegin meldet sich.",
    "In meinen Augen passt der Kombi.",
    "I’ll check.",
    "Please let me know.",
    "My colleague will write to you.",
  ]) {
    assertDraft(mail(body), /write as the team/);
  }
  assertDraft(mail("Ich prüfe das. Melden Sie sich bei mir, ich helfe gerne."), /Replace "Ich", "mir", "ich"\./);
  for (const body of ["J'ai vérifié.", "N'hésitez pas à me contacter.", "Le garage m’a répondu."]) {
    assertDraft(mail(body, french), /write as the team/, GERMAN);
  }
  for (const body of ["Mi dispiace.", "Ne parlo con il mio collega.", "Ho verificato.", "Resto a Sua disposizione."]) {
    assertDraft(mail(body, italian), /write as the team/, GERMAN);
  }

  assertDraft(mail("Le inoltro la guida. Può confermarmi la data?", italian), /"inoltro", "confermarmi"/, GERMAN);
  // Needless German fields do not switch the check off.
  assertDraft(mail("Ich prüfe das."), /write as the team/, GERMAN);

  for (const body of [
    "Das ist in Zürich natürlich möglich.",
    "Meinen Sie den Volvo? Wir meinen Montag, 11. Januar.",
    "Die Antwort steht unter «Wie kündige ich mein Abo?».",
    'Sie finden das unter „Meine Buchungen".',
    "Hier geht es weiter: https://wa.me/000, https://example.com/de/my-page oder my.example.com",
  ]) {
    assertDraft(mail(body), null);
  }
  // Names, apps, streets, weekdays and decomposed letters ("même") are no first person.
  assertDraft(mail("Herr Mir und Frau Meiner holen das Auto ab, die My Example App hilft dabei."), null);
  assertDraft("Hi My,\n\nThank you.\n\nBest regards\nCARIFY Team", null);
  assertDraft(mail("Monsieur Ma a confirmé.", french), null, GERMAN);
  assertDraft(mail("Grazie.", { ...italian, greeting: "Buongiorno Mia e Luca," }), null, GERMAN);
  assertDraft(mail("Aujourd'hui, avenue Mon-Repos, ou ma 13.1. à 10h.", french), null, GERMAN);
  assertDraft(mail("C'est le même prix.", french).normalize("NFD"), null, GERMAN);
  assertDraft(mail("Ci dispiace, ma l'auto non è più disponibile. Il resto è a posto.", italian), null, GERMAN);
  // In a language without its own entry, "me" may mean something else ("with" in Albanian).
  assertDraft("Përshëndetje\n\nFaleminderit.\n\nGjithë të mirat, me respekt\nCARIFY Team", null, GERMAN);
});

test("no placeholders, no Markdown, no emojis, no dashes", () => {
  for (const placeholder of ["<Modell>", "[Datum]", "{{ name }}", "CHF XY", "CHF\u00a0…", "____", "xx.1.", "TBD"]) {
    assertDraft(mail(`Das wäre ${placeholder}.`), /placeholder/);
  }
  assertDraft(mail("Der <Modell> ist ab [Datum] frei."), /Fill in or leave out "<Modell>", "\[Datum\]"\./);
  for (const body of [
    "Der **Preis** gilt.",
    "# Preis",
    "Siehe [Preise](https://example.com/preise).",
    "An [das Team](mailto:team@example.com).",
  ]) {
    assertDraft(mail(body), /Markdown/);
  }
  assertDraft(mail("Der **Preis** gilt."), /Write "\*\*Preis\*\*" as plain text/);
  assertDraft(mail("Das passt \u{1F44D}"), /emojis/);
  for (const body of ["Das Auto \u2013 ein Kombi \u2013 ist frei.", "Das Auto\u2014ein Kombi."]) {
    assertDraft(mail(body), /dashes/);
  }
  for (const body of [
    "Offen von 8 \u2013 12 Uhr, Dauer 10\u201315 Tage, CHF 460.-",
    "Mail an <team@example.com>, Infos auf <https://example.com/de>",
    "- 1'000 km pro Monat\n- Versicherung inklusive",
    "CHF 460.-* pro Monat für Kund*innen (*mit Versicherung), Karte **** 1234 ✓",
  ]) {
    assertDraft(mail(body), null);
  }
});

test("the subject has no dashes and no placeholders, but may have a ticket number in brackets", () => {
  assertDraft(DRAFT, /^subject: do not use dashes/, { subject: "Ihre Anfrage \u2013 Kombi" });
  assertDraft(DRAFT, /^subject: no placeholders/, { subject: "Ihre Anfrage zum <Modell>" });
  assertDraft(DRAFT, null, { subject: "Re: [Ticket 4711] Ihre Anfrage zum Kombi" });
});

test("French and Italian replies need the conversation in German", () => {
  const french = "Bonjour Madame\n\nMerci.\n\nMeilleures salutations\nVotre équipe CARIFY";
  const italian = "Buongiorno\n\nGrazie.\n\nCordiali saluti\nIl team CARIFY";
  for (const reply of [french, italian, french.normalize("NFD")]) {
    assertDraft(reply, /customerMessageGerman and draftGerman/);
    assertDraft(reply, /customerMessageGerman and draftGerman/, { draftGerman: GERMAN.draftGerman });
    assertDraft(reply, null, GERMAN);
    assertDraft(reply, null, { germanBlock: "NUR INTERN, NICHT MITSENDEN" });
    // Next to the block, one field alone would be lost.
    const lost = { germanBlock: "NUR INTERN, NICHT MITSENDEN", draftGerman: GERMAN.draftGerman };
    assertDraft(reply, /customerMessageGerman and draftGerman/, lost);
  }
  // An informal greeting is recognized by the signature.
  assertDraft("Salut Max\n\nMerci.\n\nÀ bientôt\nVotre équipe CARIFY", /customerMessageGerman and draftGerman/);
  // Only one of the two is a mistake in every language.
  assertDraft(DRAFT, /customerMessageGerman and draftGerman/, { draftGerman: GERMAN.draftGerman });
  assertDraft(DRAFT, /customerMessageGerman and draftGerman/, { customerMessageGerman: "Danke." });
});

test("the note is short, names the topic and says whether the draft can be sent", () => {
  const problemsOf = (note) => checkFormat({ reply: DRAFT, note });
  for (const note of [
    "Fragt nach einem Kombi.\nKann raus. Danach klären: Max Muster (Preis?).\nSenden: bis 6.3., 14:20.",
    "Will aus dem Verteiler.\nErst klären: Max Muster (Adresse austragen).",
    "Möchte das Auto früher.\nKann raus. Danach: Termin eintragen.",
    "Möchte stornieren.\nErst klären: Max Muster (geht das?).\nErst klären: Erika Muster (Kosten?).",
  ]) {
    assert.deepEqual(problemsOf(note), [], note);
  }
  assert.match(problemsOf("")[0], /note: is missing/);
  assert.match(problemsOf("Kann raus.")[0], /line 1/);
  for (const status of ["", "\nKann raus, sobald es stimmt.", "\nErst klären.", "\nErst klären: Max Muster."]) {
    assert.match(problemsOf(`Fragt nach einem Kombi.${status}`)[0], /must start with "Kann raus\."/, status);
  }
  for (const status of ["\nKann raus.\nErst klären: Max Muster (Preis?).", "\nKann raus. Erst klären: Preis."]) {
    assert.match(problemsOf(`Fragt nach einem Kombi.${status}`)[0], /says both/, status);
  }
  assert.match(problemsOf("Möchte das Auto morgen abholen.\nKann raus.")[0], /the date instead of "morgen"/);
  assert.match(problemsOf("a\nb\nc\nKann raus.")[0], /4 lines/);
  assert.match(problemsOf(`${"a".repeat(MAX_NOTE_LENGTH)}\nKann raus.`)[0], /characters/);
  assert.match(problemsOf("Fragt nach einem Kombi \u2013 dringend.\nKann raus.")[0], /dashes/);
});

test("all problems are listed at once, each with the field it belongs to", () => {
  const problems = checkFormat({ reply: "Hallo <Vorname>\n\nIch prüfe das.\n\nGruss\nMax", note: "" });
  assert.deepEqual(
    problems.map((problem) => problem.split(":")[0]),
    ["draft", "draft", "draft", "note"],
  );
});
