// Format rules for a reply draft and its note.
//
// A posted comment can neither be edited nor deleted, so post_reply_draft checks these rules
// before it writes anything. Checked is only what a machine can tell for sure; length, tone
// and "no promises" are part of the field descriptions in tools.mjs.

export const MAX_NOTE_LINES = 3;
export const MAX_NOTE_LENGTH = 500;

const anyOf = (flags, ...patterns) => new RegExp(patterns.map(({ source }) => source).join("|"), flags);
const anyWord = (...patterns) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${anyOf("u", ...patterns).source})(?!\\p{L})`, "gu");
// "Mir", "My", "Ma" and "Ho" are also names, so a capitalized word only counts at the start of a
// sentence and before a lowercase word. "ma 13.1." is a Tuesday.
const words = (list) => {
  const capitalized = list.replace(/(?<!\p{L})\p{Ll}/gu, (letter) => letter.toUpperCase());
  return new RegExp(`(?:${list})(?! \\d)|(?<![\\p{L}\\p{N}] )(?:${capitalized})(?= \\p{Ll})`, "u");
};

// Replies come from the team, never from a person. One entry per signature:
//   greeting, closing  recognize a reply in that language, whatever its signature. "Danke für die
//                      lieben Grüsse!" is no closing, so a closing has no full stop and no "!"
//   firstPerson        words for "I", "me" and "my"
//   needsGerman        the comment also needs the conversation in German
const LANGUAGES = Object.freeze([
  {
    signature: "CARIFY Team",
    closing: anyOf(
      "iu",
      /(?:grüssen?|grüßen?|gruss|gruß|regards|wishes|sincerely|cheers),?$/u,
      /^(?:all the best|best|bis bald|herzlich|lg),?$/u,
    ),
    firstPerson: anyWord(
      words("mir|my"),
      // "Herr Meiner" is a name. "Was meinen Sie?" and "Wir meinen Montag" are verbs.
      /[Ii]ch|mich|mein(?:e[mrs]?)?|(?<![\p{L}\p{N}] )Mein(?:e[mrs]?)?/u,
      /(?<![Ww]ir )meinen(?= (?!Sie|Ihr)\p{Lu})|I(?=['’ ])|me|mine|myself/u,
    ),
    needsGerman: false,
  },
  {
    signature: "Votre équipe CARIFY",
    greeting: /^(?:bonjour|bonsoir|madame|mesdames|messieurs|monsieur|ch(?:er|ère)s?)(?!\p{L})/iu,
    closing: /(?:\p{L} salutations|cordialement),?$|^(?:bien à vous|à bientôt),?$/iu,
    firstPerson: anyWord(words("je|ma|me|mes|moi|mon"), /[JjMm](?=['’]\p{Ll})/u),
    needsGerman: true,
  },
  {
    signature: "Il team CARIFY",
    greeting: /^(?:buon ?giorno|buona ?sera|gentil[ei]|egregi[ao]?|spettabile)(?!\p{L})/iu,
    closing: /(?:^|\p{L} )salut[io],?$|^a presto,?$/iu,
    // In Italian the person is mostly in the verb, so the most common verbs are listed too.
    firstPerson: anyWord(
      words("ho|io|mi|attendo|auguro|capisco|chiedo|confermo|faccio|porgo|posso|propongo|rimango|ringrazio"),
      words("rispondo|scrivo|spero|verifico|vorrei"),
      /(?:chiamar|confermar|contattar|dar|dir|far|indicar|inviar|mandar|risponder|scriver)mi/u,
      // "Mia" is a name, "l'inoltro" and "il resto" are nouns.
      /me|mi[ao]|mie|miei|[Ii]noltro(?= (?:il?|la|le) )|[Rr]esto(?= a (?:\p{L}+ )?disposizione)/u,
    ),
    needsGerman: true,
  },
]);
const isSignature = (line) => LANGUAGES.some(({ signature }) => signature === line);

// "Cordialmente" is Italian, Spanish and Portuguese, so it does not tell the language.
const CLOSING = anyOf("iu", ...LANGUAGES.map(({ closing }) => closing), /^cordialmente,?$/u);
// "Liebe Grüsse, Max" on one line.
const NAME_IN_CLOSING = new RegExp(
  "(?:[Gg]rüsse|[Gg]russ|[Rr]egards|[Ww]ishes|[Cc]ordialement|[Ss]alutations|[Ss]aluti),? " +
    "(\\p{Lu}[\\p{L}-]*(?: \\p{Lu}[\\p{L}-]*)*)$",
  "u",
);
// Below the closing, a sentence or a wish ("Bonne année") belongs to the reply. Anything else is a name.
const SENTENCE = /[\p{Ll}\p{N}] ?[.!?:]$|\b(?:20\d\d|Jahr|Weihnachten|Christmas|[Yy]ear|année|anno)\b/u;
const SUBJECT_LINE = /^(?:aw|betreff|objet|oggetto|re|subject) ?:/iu;
// Quoted text, links and addresses are not our own words.
const QUOTES_AND_LINKS = anyOf(
  "gu",
  /«[^«»\n]*»|‹[^‹›\n]*›|„[^„“”"\n]*[“”"]|“[^“”\n]*”|"[^"\n]*"/u,
  /(?<!\S)\S*(?:[/@]|\.\p{L}{2,})\S*/u,
);
// Bold, headings, code and links. "Karte **** 1234" is fine.
const MARKDOWN = /\*\*[^\s*][^*\n]*\*\*|^#{1,6} .*|^```|\[[^[\]\n]*\]\(/m;
const EMOJI = /\p{Emoji_Presentation}|\p{Emoji}\uFE0F/u;
const ANGLE_BRACKETS = /<(?!https?:)[^<>@\n]{1,60}>/u;
const PLACEHOLDER = anyOf(
  "gu",
  ANGLE_BRACKETS,
  /\[[^[\]\n]{1,60}\](?!\()|\{[^{}\n]{1,60}\}/u,
  // "M-XY 1234" is a number plate.
  /\b[Xx]{2,}\b|\bXY\b(?! ?\d)|\bTT\.MM\b|\bTBD\b|\bTODO\b|_{3,}/u,
  /\bCHF (?:…|\.{3}|\?|X\b)/u,
);
// An em dash anywhere, an en dash before a word. "8 – 12 Uhr" and "10–15 Tage" are fine.
const DASH = /\u2014|\S \u2013 \p{L}/u;
const NO_DASHES = 'do not use dashes, write a comma, a full stop or "bis" instead.';
const READY = /^Kann raus(?:\.|$)/u;
const NOT_READY = /^Erst klären: \S[^(]*\(\S/u;
const RELATIVE_DAY = /(?<!\p{L})(?:(?:vor)?gestern|[Hh]eute|(?:über)?morgen)(?!\p{L})/gu;

const quote = (text) => `"${text.length > 60 ? `${text.slice(0, 60)}…` : text}"`;
const quoteAll = (texts) => [...new Set(texts)].map(quote).join(", ");

/** One spelling for decomposed letters ("e" + accent) and non-breaking spaces. */
const plain = (text) => text.normalize("NFC").replace(/[\u00a0\u202f]/g, " ");

/** The lines that hold text, trimmed. */
const textLines = (text) =>
  text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

function languageOf(lines) {
  return (
    LANGUAGES.find(({ greeting }) => greeting?.test(lines[0])) ??
    LANGUAGES.find(({ closing }) => lines.some((line) => closing.test(line))) ??
    LANGUAGES.find(({ signature }) => signature === lines.at(-1)) ??
    LANGUAGES[0]
  );
}

/** Names and titles between the closing and the signature. */
function namesAfterClosing(lines) {
  const body = lines.slice(0, -1);
  const closing = body.findLastIndex((line) => CLOSING.test(line));
  const extra = closing < 0 ? [] : body.slice(closing + 1);
  if (extra.some((line) => SENTENCE.test(line))) return [];
  const name = NAME_IN_CLOSING.exec(body.at(-1) ?? "")?.[1];
  return name ? [name] : extra;
}

function draftProblems(text, lines, language, isOtherLanguage) {
  const problems = [];
  if (SUBJECT_LINE.test(lines[0])) problems.push("start with the greeting, the subject goes into the field subject.");
  if (isSignature(lines.at(-1)) && lines.slice(0, -1).some(isSignature)) {
    problems.push(
      "write one reply with one signature at the end. No variants, and translations go into customerMessageGerman " +
        "and draftGerman.",
    );
  } else if (lines.at(-1) !== language.signature) {
    problems.push(
      "the last line must be the team signature and nothing else, also on live chat and WhatsApp: " +
        '"CARIFY Team", in French "Votre équipe CARIFY", in Italian "Il team CARIFY".',
    );
  } else {
    const names = namesAfterClosing(lines);
    if (names.length > 0) {
      problems.push(`only the signature follows the closing, no name and no title. Remove ${quoteAll(names)}.`);
    }
  }
  const person = isOtherLanguage ? null : lines.join("\n").replace(QUOTES_AND_LINKS, "").match(language.firstPerson);
  if (person) {
    problems.push(
      `write as the team ("wir", "we", "nous", "noi"), not as one person. Replace ${quoteAll(person)}. Menu names ` +
        "and quotations may stay if they are in «».",
    );
  }
  const placeholders = text.match(PLACEHOLDER);
  if (placeholders) problems.push(`no placeholders. Fill in or leave out ${quoteAll(placeholders)}.`);
  const markdown = MARKDOWN.exec(text);
  if (markdown) problems.push(`no Markdown. Write ${quote(markdown[0])} as plain text, and links as a URL.`);
  if (EMOJI.test(text)) problems.push("no emojis.");
  if (DASH.test(text)) problems.push(NO_DASHES);
  return problems;
}

function noteProblems(note) {
  const lines = textLines(note);
  if (lines.length === 0) {
    return ['is missing. Line 1: what it is about. Line 2: "Kann raus." or "Erst klären: Person (Frage?)."'];
  }
  const problems = [];
  if (lines.length > MAX_NOTE_LINES) {
    problems.push(`has ${lines.length} lines, at most ${MAX_NOTE_LINES} are allowed.`);
  }
  if (note.length > MAX_NOTE_LENGTH) {
    problems.push(`has ${note.length} characters, at most ${MAX_NOTE_LENGTH} are allowed.`);
  }
  if (READY.test(lines[0]) || NOT_READY.test(lines[0])) {
    problems.push("line 1 must say in one sentence what the message is about.");
  }
  const isReady = lines.some((line) => READY.test(line));
  if (isReady && note.includes("Erst klären:")) {
    problems.push('says both "Kann raus." and "Erst klären:". Keep the one that applies.');
  } else if (!isReady && !lines.some((line) => NOT_READY.test(line))) {
    problems.push(
      'one line must start with "Kann raus." or "Erst klären: Person (Frage?).", so that the team knows what to do.',
    );
  }
  const days = note.replace(QUOTES_AND_LINKS, "").match(RELATIVE_DAY);
  if (days) problems.push(`write the date instead of ${quoteAll(days)}, the note is read later.`);
  if (DASH.test(note)) problems.push(NO_DASHES);
  return problems;
}

/**
 * Checks a draft against the format rules.
 * @param {object} input Normalized text (see comment.mjs).
 * @param {string} input.reply The reply without its German block.
 * @param {string} [input.subject]
 * @param {string} [input.note]
 * @param {string} [input.germanBlock] German block that was written into the draft itself.
 * @param {string} [input.customerMessageGerman]
 * @param {string} [input.draftGerman]
 * @returns {string[]} what to fix, empty if everything fits
 */
export function checkFormat({
  reply,
  subject = "",
  note = "",
  germanBlock = "",
  customerMessageGerman = "",
  draftGerman = "",
}) {
  const text = plain(reply);
  const lines = textLines(text);
  const language = languageOf(lines);
  const hasGerman = germanBlock !== "" || (customerMessageGerman !== "" && draftGerman !== "");
  // A German version below the default signature, and no German or English closing: the reply is in
  // a language without an entry above.
  const isOtherLanguage = hasGerman && !language.needsGerman && !lines.some((line) => language.closing.test(line));

  const problems = draftProblems(text, lines, language, isOtherLanguage).map((problem) => `draft: ${problem}`);
  if ((language.needsGerman && !hasGerman) || (customerMessageGerman === "") !== (draftGerman === "")) {
    problems.push(
      "customerMessageGerman and draftGerman: fill in both if the reply is in French, Italian or any other language " +
        "except German and English, so that the team can read the conversation in German. Otherwise leave both out.",
    );
  }
  // Square brackets are fine here: "Re: [Ticket 4711] ..." is a normal subject.
  if (ANGLE_BRACKETS.test(subject)) problems.push("subject: no placeholders. Fill in or leave out the angle brackets.");
  if (DASH.test(plain(subject))) problems.push(`subject: ${NO_DASHES}`);
  return [...problems, ...noteProblems(plain(note)).map((problem) => `note: ${problem}`)];
}
