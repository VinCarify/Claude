// CARIFY Offerten & Verträge – Preisschätzung: pricing engine for one car from a listing.
// Per term it estimates the dealer compensation D (the dealer's monthly costs), the insurance I
// and the customer price P that reaches the target net margin.
// Pure functions without DOM access or dependencies, so the Node tests can cover them
// (see test/pricing.test.mjs).
//
// The repository is public: DEFAULT_PARAMS are generic example values, not CARIFY's figures.
// The real calculation is imported per browser from a private file (schema carify-preisschaetzung/1).

"use strict";

globalThis.CarifyPricing = (function () {
  const SCHEMA = "carify-preisschaetzung/1";
  const SCHEMA_PREFIX = "carify-preisschaetzung/";

  // Example values only ("Beispielwerte"). Deep-frozen: defaultParams() returns an editable copy.
  const DEFAULT_PARAMS = deepFreeze({
    schema: SCHEMA,
    label: "Beispielwerte",
    example: true,
    importedAt: "", // "YYYY-MM-DD", set by the app when a file is imported
    paymentFeePct: 2.0, // payment fees in % of the customer price
    // Minimum net margin in % per term (months): the entry with the largest term <= T applies.
    margins: [
      { term: 1, pct: 15 },
      { term: 3, pct: 15 },
      { term: 6, pct: 15 },
      { term: 12, pct: 15 },
      { term: 18, pct: 15 },
      { term: 24, pct: 15 },
      { term: 36, pct: 15 },
      { term: 48, pct: 15 },
    ],
    // Extra margin (%-points) for cheap cars. basis "price" = listing price, "newPrice" = new price.
    cheapBonus: { belowChf: 40000, addPct: 0, basis: "price" },
    // Residual value curve (natural log of the share of the new price): year 1, year 2, later years,
    // km (log scale), electric cars: a constant and an extra per year.
    depreciation: { base: -0.15, year1: -0.15, year2: -0.08, later: -0.05, kmFactor: -0.3, kmScale: 50000, evPerYear: -0.04, evBase: 0 },
    interestPct: 3.5, // % p.a. on the average vehicle value excl. VAT
    maintenance: { monthly: 30, perKmRp: 1.5, perKmRpPer10k: 0.5 }, // CHF/month + Rappen/km (+ Rappen/km per CHF 10'000 new price)
    taxes: { yearly: 300, perPs: 0.5 }, // vehicle tax + vignette, CHF/year (+ CHF per PS)
    oneTime: { registration: 150, handover: 250 }, // CHF once per subscription
    dealerMarkupPct: 0, // optional dealer markup in % of the costs
    insurance: { yearly: 1200, pctOfNewPrice: 2.0 }, // CHF/year + % of the new price (no VAT)
    depreciationCoveragePct: 100, // share of the value loss that D covers
    kmPerYearTypical: 15000, // estimates a missing age or km reading
    newPriceEstimate: { maxAge: 8, maxKm: 150000, maxFactor: 4 }, // caps for the new price estimate
    kmOptions: [500, 750, 1000, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4000, 5000],
    defaultKm: 1750,
    terms: [1, 3, 6, 12, 18, 24, 36, 48],
    roundTo: 1, // customer price excl. VAT is rounded up to a multiple of 1, 5 or 10 CHF
  });

  const PCT = [0, 60];
  const MONEY = [0, 10000000];
  const COEF = [-3, 0];
  const TERMS = [1, 120]; // months
  const KMS = [100, 20000]; // km per month
  // Dealer adjustment factor (dealer wish ÷ proposal). A wish is only applied within this range, so
  // result.dealerFactor can always be carried over to other km packages via options.dealerFactor.
  const FACTOR = [0.1, 10];
  const DEFAULT_VAT = 8.1;
  const MAX_PRICE = 1e9; // larger amounts are typos, not cars (and would break the maths)
  const MAX_KM = 1e7;
  const MAX_PS = 10000;
  // Below this denominator the customer price explodes (target margin + fees + VAT ~ 100 %).
  const MIN_DENOMINATOR = 0.05;
  const DAY_MS = 86400000;

  // Every parameter in file order: path, required in an import file, allowed range. The two per-km
  // tariffs are 0 or within their unit range (Rappen, not CHF: 0.015 would be CHF per km), in saved
  // settings and in import files alike, so every export can be imported again.
  const FIELDS = [
    { path: "paymentFeePct", req: true, range: PCT },
    { path: "margins", req: true, kind: "margins" },
    { path: "cheapBonus.belowChf", req: true, range: MONEY },
    { path: "cheapBonus.addPct", req: true, range: PCT },
    { path: "cheapBonus.basis", req: true, kind: "enum", values: ["price", "newPrice"] },
    { path: "depreciation.base", req: true, range: COEF },
    { path: "depreciation.year1", req: true, range: COEF },
    { path: "depreciation.year2", req: true, range: COEF },
    { path: "depreciation.later", req: true, range: COEF },
    { path: "depreciation.kmFactor", req: true, range: COEF },
    { path: "depreciation.kmScale", req: true, range: [1, 10000000] },
    { path: "depreciation.evPerYear", req: true, range: COEF },
    { path: "depreciation.evBase", req: false, range: [-1, 1] },
    { path: "interestPct", req: true, range: PCT },
    { path: "maintenance.monthly", req: true, range: MONEY },
    { path: "maintenance.perKmRp", req: true, range: [0, 30], unit: [0.2, 30], unitText: "in Rappen pro km" },
    { path: "maintenance.perKmRpPer10k", req: true, range: [0, 5], unit: [0.05, 5], unitText: "in Rappen pro km je CHF\u00a010\u2019000 Neupreis" },
    { path: "taxes.yearly", req: true, range: MONEY },
    { path: "taxes.perPs", req: true, range: MONEY },
    { path: "oneTime.registration", req: true, range: MONEY },
    { path: "oneTime.handover", req: true, range: MONEY },
    { path: "dealerMarkupPct", req: false, range: PCT },
    { path: "insurance.yearly", req: true, range: MONEY },
    { path: "insurance.pctOfNewPrice", req: true, range: PCT },
    { path: "depreciationCoveragePct", req: false, range: [0, 150] },
    { path: "kmPerYearTypical", req: false, range: [1000, 100000] },
    { path: "newPriceEstimate.maxAge", req: false, range: [1, 30] },
    { path: "newPriceEstimate.maxKm", req: false, range: [10000, 1000000] },
    { path: "newPriceEstimate.maxFactor", req: false, range: [1.2, 10] },
    { path: "kmOptions", req: false, kind: "ints", range: KMS },
    { path: "defaultKm", req: false, kind: "defaultKm" },
    { path: "terms", req: false, kind: "ints", range: TERMS },
    { path: "roundTo", req: false, kind: "enum", values: [1, 5, 10] },
  ];
  // Allowed in an import file besides the parameters (their values are not taken over).
  const META_KEYS = ["schema", "label", "example", "exportedAt", "importedAt"];
  const TOP_KEYS = new Set(META_KEYS.concat(FIELDS.map((f) => f.path.split(".")[0])));
  const GROUP_KEYS = new Map();
  for (const field of FIELDS) {
    const [group, leaf] = field.path.split(".");
    if (leaf) GROUP_KEYS.set(group, (GROUP_KEYS.get(group) || []).concat(leaf));
  }

  const FUELS = ["petrol", "diesel", "hybrid", "phev", "electric", "gas", "other"];
  const PRICE_KEYS = ["pExcl", "pIncl", "fee", "vatShare", "netMargin", "marginPct"];
  const COST_KEYS = ["depreciation", "interest", "maintenance", "taxes", "oneTime", "markup"];
  const PART_KEYS = COST_KEYS.concat("adjust");

  // User-facing texts (Swiss German, du-form).
  const MSG = {
    noPrice: "Preis im Inserat fehlt – bitte eintragen.",
    marginTooHigh: "Zielmarge zu hoch – so lässt sich kein Preis rechnen.",
    calcError: "Rechenfehler – bitte Eingaben prüfen.",
    failed: "Da ist etwas schiefgelaufen – bitte Eingaben prüfen.",
    notJson: "Datei nicht lesbar – das ist kein gültiges JSON.",
    notPackage: "Das ist keine Kalkulations-Datei (carify-preisschaetzung/1).",
    wrongVersion: "Andere Version der Kalkulations-Datei – erwartet wird carify-preisschaetzung/1.",
    importedLabel: "Importierte Kalkulation",
  };

  // Warnings per code: [level, field, text]. "fix" = check or complete the input, "info" = hint.
  // Numbers as in the app (see fmt()): thousands grouped with U+2019, the minus sign U+2212; a number
  // stays on one line with its unit (U+00A0), so "CHF" and "30’000" never part on a phone.
  const WARNINGS = {
    // No rate, 0 (an emptied setting), a negative rate or one above 30 %.
    vatFallback: ["fix", "", "MwSt-Satz fehlt oder ist unplausibel – mit 8.1\u00a0% gerechnet."],
    priceLow: ["fix", "price", "Preis im Inserat sehr tief – bitte prüfen."],
    priceVatExcl: ["info", "price", "Preis im Inserat exkl. MwSt – auf inkl. umgerechnet."],
    firstRegFuture: ["fix", "firstReg", "Erstzulassung liegt in der Zukunft – bitte prüfen."],
    ageFromKm: ["fix", "firstReg", "Erstzulassung fehlt – Alter aus den Kilometern geschätzt."],
    ageKmMissing: ["fix", "firstReg", "Erstzulassung und Kilometerstand fehlen – Schätzung unzuverlässig."],
    newButOld: ["fix", "firstReg", "Als neu markiert, aber Erstzulassung über 6 Monate alt – mit Alter gerechnet."],
    kmFromAge: ["fix", "km", "Kilometerstand fehlt – aus dem Alter geschätzt."],
    newButKm: ["fix", "km", "Als neu markiert, aber über 1\u2019000\u00a0km – bitte Zustand prüfen."],
    newPriceImplausible: ["fix", "newPrice", "Neupreis unplausibel – bitte prüfen. Gerechnet mit Schätzung."],
    newPriceRough: ["fix", "newPrice", "Neupreis bitte eintragen – die Schätzung ist hier unsicher."],
    newPriceEstimated: ["info", "newPrice", "Neupreis geschätzt."],
    psMissing: ["info", "ps", "Leistung fehlt – Steuer ohne PS-Anteil gerechnet."],
    electric: ["info", "fuel", "Elektroauto: stärkerer Wertverlust eingerechnet."],
    cheapBonus: ["info", "price", (v) => `Mindestmarge +${fmt(v.pct)}\u00a0%-Punkte (unter CHF\u00a0${fmt(v.below)}).`],
    cheapBonusEstimated: ["info", "newPrice", "Margen-Zuschlag beruht auf geschätztem Neupreis."],
    dealerAdjusted: ["info", "", (v) => `Händlervergütung angepasst: ${v.pct < 0 ? "\u2212" : "+"}${fmt(Math.abs(v.pct))}\u00a0% auf alle Laufzeiten.`],
    dealerRequestIgnored: ["fix", "", "Händler-Wunsch nicht übernommen – Betrag bitte prüfen."],
  };

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  // Own keys only: "__proto__" & co. and inherited junk never count as a value.
  const own = (obj, key) => (isObj(obj) && Object.hasOwn(obj, key) ? obj[key] : undefined);
  const getPath = (obj, path) => path.split(".").reduce((o, key) => own(o, key), obj);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const pad = (n) => String(n).padStart(2, "0");

  function setPath(obj, path, value) {
    const keys = path.split(".");
    const last = keys.pop();
    keys.reduce((o, key) => o[key], obj)[last] = value;
  }

  function deepFreeze(obj) {
    for (const value of Object.values(obj)) if (value && typeof value === "object") deepFreeze(value);
    return Object.freeze(obj);
  }

  // Same rounding as CarifyModel (round2, ceilChf, vatIncl), so prices match the documents.
  // "+ 0" only turns -0 into 0.
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100 + 0;
  const ceilChf = (n) => Math.ceil(round2(n) - 1e-9) + 0;
  const round1 = (n) => Math.round((n + Number.EPSILON) * 10) / 10 + 0;
  const round4 = (n) => Math.round((n + Number.EPSILON) * 10000) / 10000 + 0;
  const round6 = (n) => Math.round(n * 1e6) / 1e6 + 0;
  // Whole francs rounded up; float noise (1284.0000000002) does not add a franc.
  const ceilInt = (n) => Math.ceil(n - 1e-9) + 0;

  // Amount excl. VAT for an amount incl. VAT (the dealer wish), so that the pair follows the app's rule
  // incl. = ceilChf(excl·(1+vat)) (CarifyModel.vatIncl): the largest whole franc that gives exactly
  // `incl` (650 -> 601); if no whole franc does (vatIncl skips some amounts), the largest cent amount
  // that does; for an amount with cents, which vatIncl never gives, the exact quotient to the cent.
  // Only these candidates can qualify: one step higher overshoots by more than round2 absorbs, and the
  // floating-point floor is off by at most one step.
  function vatExclOf(incl, vat) {
    const exact = incl / (1 + vat);
    const whole = Math.floor(exact + 1e-9);
    for (const n of [whole + 1, whole]) if (ceilChf(n * (1 + vat)) === incl) return n + 0;
    const cents = Math.floor(exact * 100);
    for (const c of [cents + 1, cents, cents - 1]) if (ceilChf((c / 100) * (1 + vat)) === incl) return c / 100 + 0;
    return round2(exact);
  }

  // 40000 -> "40\u2019000", 2.5 -> "2.5", -3 -> "\u22123": thousands grouped with U+2019 (right single
  // quotation mark) like CarifyFormat.number, negative numbers with the minus sign U+2212 like the app's
  // texts, so lib texts and app numbers look the same side by side. What rounds to 0 has no sign.
  function fmt(n) {
    const r = round2(n);
    const [int, dec] = String(Math.abs(r)).split(".");
    return (r < 0 ? "\u2212" : "") + int.replace(/\B(?=(\d{3})+(?!\d))/g, "\u2019") + (dec ? `.${dec}` : "");
  }

  // A number allowed for a parameter: within its range; a per-km tariff is 0 or within its unit range.
  const fits = (field, n) =>
    n >= field.range[0] && n <= field.range[1] && (!field.unit || n === 0 || (n >= field.unit[0] && n <= field.unit[1]));

  const rangeText = (r) => (r[0] < 0 ? `${fmt(r[0])} bis ${fmt(r[1])}` : `${fmt(r[0])}–${fmt(r[1])}`);
  const orText = (list) => `${list.slice(0, -1).join(", ")} oder ${list[list.length - 1]}`;

  // A key name from an import file in an error text. Each run of hidden characters (HIDDEN) shows as one
  // U+FFFD, so nothing turns the text around and a stray invisible character in a known name (a
  // zero-width space after "paymentFeePct") stays visible. A long name is cut to 40 characters, the last
  // one U+2026 (counted in code points, so an emoji is never split); an empty name shows as U+00AB U+00BB.
  function shownName(name) {
    const chars = Array.from(String(name).replace(HIDDEN, "\ufffd"));
    if (!chars.length) return "\u00ab\u00bb";
    return chars.length > 40 ? `${chars.slice(0, 39).join("")}\u2026` : chars.join("");
  }

  // At most 10 names, then "(+n weitere)".
  function nameList(names) {
    const shown = names.slice(0, 10).map(shownName).join(", ");
    return names.length > 10 ? `${shown} (+${fmt(names.length - 10)} weitere)` : shown;
  }

  // 64900, "64900", "64'900", "64’900", "64 900", "CHF 64'900.–", "77'100 km", "3.5", "0,5" -> number;
  // anything else (and NaN, Infinity) -> null. trim() and \s also cover NBSP and thin spaces.
  function num(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value + 0 : null;
    if (typeof value !== "string" || value.length > 60) return null;
    let s = value
      .trim()
      .replace(/^(?:CHF|SFr\.?|Fr\.?)\s*/i, "")
      .replace(/\s*(?:CHF|Fr\.?|km|PS)$/i, "")
      .replace(/[.,][-–—]+$/, "")
      .replace(/[\s'’‘`´]/g, "");
    // "64,900" is grouping, "0,5" a decimal comma.
    s = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
    if (!/^-?\d+(?:\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n + 0 : null;
  }

  // Amounts that must be > 0 (prices, power), else null.
  function positive(value, max) {
    const n = num(value);
    return n !== null && n > 0 && n <= max ? n : null;
  }

  // Whole numbers within the range, unique, sorted ascending. A single value counts as a list of one.
  function intList(value, range) {
    const items = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
    const out = new Set();
    for (const item of items) {
      const n = num(item);
      if (Number.isInteger(n) && n >= range[0] && n <= range[1]) out.add(n);
    }
    return [...out].sort((a, b) => a - b);
  }

  function nearest(list, target) {
    let best = list[0];
    for (const x of list) if (Math.abs(x - target) < Math.abs(best - target)) best = x;
    return best;
  }

  // Labels are shown in the UI: one line, at most 80 characters, visible text only. Control characters
  // and whitespace collapse to one space; format, invisible and bidi characters (HIDDEN) are dropped,
  // except the joiners and variation selectors that belong to an emoji; a lone surrogate becomes
  // U+FFFD. The cut drops half a surrogate pair and a joiner left at the end, so the label is
  // well-formed text that stays the same through export and import.
  function cleanLabel(value) {
    if (typeof value !== "string") return "";
    let s = value
      .replace(/\p{Cs}/gu, "\ufffd")
      .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
      .replace(EMOJI_OR_HIDDEN, (match, emoji) => emoji || "")
      .replace(/\s+/g, " ")
      .trim();
    if (s.length > 80) s = s.slice(0, /[\ud800-\udbff]/.test(s[79]) ? 79 : 80).replace(/\u200d+$/, "");
    return s.trim();
  }

  // "" or an https link: at most 2000 characters; no whitespace, backslash, control character (C0, C1),
  // format, invisible or bidi character (Unicode Cf and Default_Ignorable_Code_Point) or lone surrogate;
  // the host is [a-z0-9.-] with an optional port, so there is no user info. The scheme is written in
  // lower case. The same rule as CarifyListing.safeUrl (copied: this file has no dependencies).
  const URL_UNSAFE = /[\s\\\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
  // The same class without whitespace and backslash: control, format, invisible and bidi characters and
  // lone surrogates. Text from an import file never reaches the UI with them (cleanLabel, shownName).
  const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]+/gu;
  // An emoji with its skin tone or variation selector, joined by U+200D to the next ones (family,
  // heart with U+FE0F, thumbs up with a skin tone): kept whole in a label (group 1), any other run of
  // HIDDEN characters is dropped.
  const EMOJI = /\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\ufe0e\ufe0f])?/u.source;
  const EMOJI_OR_HIDDEN = new RegExp(`(${EMOJI}(?:\\u200d${EMOJI})*)|${HIDDEN.source}`, "gu");

  function safeUrl(value) {
    if (typeof value !== "string") return "";
    const s = value.trim();
    if (s.length > 2000 || URL_UNSAFE.test(s)) return "";
    return /^https:\/\/[a-z0-9.-]{1,253}(?::\d{1,5})?(?:[/?#]|$)/i.test(s) ? "https://" + s.slice(8) : "";
  }

  const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

  // First registration -> { y, m } or null. "2021-07", "2021-07-15", "07.2021", "7.2021", "07/2021",
  // "15.07.2021" and a year alone ("2021" -> July, the middle of the year). Month 1–12, else null.
  function regOf(value) {
    const s = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
    let match = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(s);
    let y, m, d;
    if (match) [y, m, d] = [match[1], match[2], match[3]];
    else if ((match = /^(?:(\d{1,2})[./])?(\d{1,2})[./](\d{4})$/.exec(s))) [d, m, y] = [match[1], match[2], match[3]];
    else if ((match = /^(\d{4})$/.exec(s))) [y, m] = [match[1], "7"];
    else return null;
    y = Number(y);
    m = Number(m);
    if (y < 1900 || y > 2999 || m < 1 || m > 12) return null;
    if (d !== undefined && (Number(d) < 1 || Number(d) > daysIn(y, m))) return null;
    return { y, m };
  }

  // "2026-12-08" (optionally with a time) -> UTC timestamp of that day, else null. "2026-02-31" is invalid.
  function dayOf(value) {
    const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(value.trim()) : null;
    if (!match) return null;
    const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (y < 1900 || y > 2999 || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
    return Date.UTC(y, m - 1, d);
  }

  function isoOf(ms) {
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  const isoDay = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayOf(value) !== null ? value : "");

  // The only place that reads the clock: an estimate without a start date starts today.
  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  // Years from the middle of the registration month to the start (negative if it is later).
  const yearsBetween = (reg, startMs) => (startMs - Date.UTC(reg.y, reg.m - 1, 15)) / DAY_MS / 365.25;
  const isFuture = (reg, startMs) => Date.UTC(reg.y, reg.m - 1, 1) > startMs;

  function fuelOf(value) {
    const s = typeof value === "string" ? value.trim().toLowerCase().slice(0, 40) : "";
    if (!s || FUELS.includes(s)) return s;
    if (/plug|phev/.test(s)) return "phev";
    if (/hybrid/.test(s)) return "hybrid";
    if (/elektr|electr|élec|elettr|^b?ev$/.test(s)) return "electric";
    if (/diesel/.test(s)) return "diesel";
    if (/benzin|petrol|gasoline|essence/.test(s)) return "petrol";
    if (/gas|cng|lpg/.test(s)) return "gas";
    return "other";
  }

  // ---------------------------------------------------------------------------
  // Parameters
  // ---------------------------------------------------------------------------

  function defaultParams() {
    return clone(DEFAULT_PARAMS);
  }

  // Tolerant (saved settings): every field is checked on its own, an invalid or out-of-range value
  // falls back to the default of that field, unknown keys are dropped. Without an object the
  // defaults come back as they are (example: true). Never throws.
  function normalizeParams(input) {
    try {
      return readParams(input);
    } catch (err) {
      // Only exotic objects get here (throwing getters, proxies).
      return defaultParams();
    }
  }

  function readParams(input) {
    if (!isObj(input)) return defaultParams();
    const out = defaultParams();
    out.label = cleanLabel(own(input, "label")) || DEFAULT_PARAMS.label;
    out.example = own(input, "example") === true;
    out.importedAt = isoDay(own(input, "importedAt"));
    for (const field of FIELDS) {
      const value = getPath(input, field.path);
      if (value === undefined || field.kind === "defaultKm") continue;
      if (field.kind === "margins") {
        const list = marginList(value);
        if (list.length) out.margins = list;
      } else if (field.kind === "ints") {
        const list = intList(value, field.range);
        if (list.length) setPath(out, field.path, list);
      } else if (field.kind === "enum") {
        const v = typeof field.values[0] === "number" ? num(value) : value;
        if (field.values.includes(v)) setPath(out, field.path, v);
      } else {
        const n = num(value);
        if (n !== null && fits(field, n)) setPath(out, field.path, n);
      }
    }
    const wanted = num(own(input, "defaultKm"));
    out.defaultKm = nearest(out.kmOptions, wanted === null ? DEFAULT_PARAMS.defaultKm : wanted);
    return out;
  }

  // [{ term, pct }]: valid entries only, one per term (the last one wins), sorted by term.
  function marginList(value) {
    const byTerm = new Map();
    for (const item of Array.isArray(value) ? value : []) {
      const term = num(own(item, "term"));
      const pct = num(own(item, "pct"));
      if (!Number.isInteger(term) || term < TERMS[0] || term > TERMS[1]) continue;
      if (pct === null || pct < PCT[0] || pct > PCT[1]) continue;
      byTerm.set(term, pct);
    }
    return [...byTerm.keys()].sort((a, b) => a - b).map((term) => ({ term, pct: byTerm.get(term) }));
  }

  // Import file (JSON text or object), strict: unknown or missing fields and values out of range are
  // errors, nothing is clamped. -> { ok: true, params, count } or { ok: false, error }.
  function parsePackage(input) {
    try {
      return readPackage(input);
    } catch (err) {
      return { ok: false, error: MSG.notPackage };
    }
  }

  function readPackage(input) {
    const fail = (error) => ({ ok: false, error });
    let data = input;
    if (typeof input === "string") {
      if (input.length > 200000) return fail(MSG.notPackage);
      try {
        data = JSON.parse(input.replace(/^\ufeff/, ""));
      } catch (err) {
        return fail(MSG.notJson);
      }
    }
    if (!isObj(data)) return fail(MSG.notPackage);
    const schema = own(data, "schema");
    if (schema !== SCHEMA) return fail(typeof schema === "string" && schema.startsWith(SCHEMA_PREFIX) ? MSG.wrongVersion : MSG.notPackage);
    const unknown = unknownFields(data);
    if (unknown.length) return fail(`Unbekannte Felder: ${nameList(unknown)}`);
    const missing = missingFields(data);
    if (missing.length) return fail(`Fehlende Felder: ${nameList(missing)}`);
    const problems = invalidValues(data);
    if (problems.length) return fail(problems.slice(0, 3).join("; ") + (problems.length > 3 ? ` (+${fmt(problems.length - 3)} weitere)` : ""));
    const params = readParams(data);
    params.example = false;
    params.label = cleanLabel(own(data, "label")) || MSG.importedLabel;
    params.importedAt = "";
    let count = 0;
    for (const field of FIELDS) {
      const value = getPath(data, field.path);
      if (value !== undefined) count += field.kind === "margins" ? value.length : 1;
    }
    return { ok: true, params, count };
  }

  function unknownFields(data) {
    const out = [];
    for (const key of Object.keys(data)) {
      if (!TOP_KEYS.has(key)) {
        out.push(key);
        continue;
      }
      const value = own(data, key);
      if (GROUP_KEYS.has(key) && isObj(value)) {
        for (const sub of Object.keys(value)) if (!GROUP_KEYS.get(key).includes(sub)) out.push(`${key}.${sub}`);
      }
      if (key === "margins" && Array.isArray(value)) {
        value.forEach((entry, i) => {
          if (isObj(entry)) for (const sub of Object.keys(entry)) if (sub !== "term" && sub !== "pct") out.push(`margins[${i}].${sub}`);
        });
      }
    }
    return out;
  }

  function missingFields(data) {
    const out = [];
    for (const field of FIELDS) {
      if (!field.req) continue;
      const [group, leaf] = field.path.split(".");
      const value = own(data, group);
      // A group of the wrong type is reported as an invalid value, not as missing fields.
      if (value === undefined || (leaf && isObj(value) && !Object.hasOwn(value, leaf))) out.push(field.path);
    }
    const margins = own(data, "margins");
    if (Array.isArray(margins)) {
      margins.forEach((entry, i) => {
        if (isObj(entry)) for (const key of ["term", "pct"]) if (!Object.hasOwn(entry, key)) out.push(`margins[${i}].${key}`);
      });
    }
    return out;
  }

  function invalidValues(data) {
    const problems = [];
    const bad = (path, why) => problems.push(`Ungültiger Wert: ${path} (${why})`);
    const label = own(data, "label");
    if (label !== undefined && (typeof label !== "string" || label.trim().length > 80)) bad("label", "Text bis 80 Zeichen");
    for (const group of GROUP_KEYS.keys()) {
      const value = own(data, group);
      if (value !== undefined && !isObj(value)) bad(group, "erwartet ein Objekt");
    }
    for (const field of FIELDS) {
      const value = getPath(data, field.path);
      if (value === undefined) continue;
      if (field.kind === "margins") checkMargins(value, bad);
      else if (field.kind === "ints") checkInts(field.path, value, field.range, bad);
      else if (field.kind === "enum") {
        if (!field.values.includes(value)) bad(field.path, `erlaubt ${orText(field.values)}`);
      } else if (field.kind === "defaultKm") {
        const kms = own(data, "kmOptions") === undefined ? DEFAULT_PARAMS.kmOptions : own(data, "kmOptions");
        if (!Number.isInteger(value) || !Array.isArray(kms) || !kms.includes(value)) bad("defaultKm", "muss in kmOptions vorkommen");
      } else {
        const isNum = typeof value === "number" && Number.isFinite(value);
        if (isNum && fits(field, value)) continue;
        // A per-km tariff outside its unit range is most likely in CHF instead of Rappen.
        if (isNum && field.unit) problems.push(`Einheit prüfen: ${field.path} ${field.unitText} (${rangeText(field.unit)})`);
        else bad(field.path, `erlaubt ${field.unit ? `0 oder ${rangeText(field.unit)}` : rangeText(field.range)}`);
      }
    }
    return problems;
  }

  function checkMargins(value, bad) {
    if (!Array.isArray(value)) return bad("margins", "erwartet eine Liste [{term, pct}]");
    if (value.length === 0) return bad("margins", "mindestens ein Eintrag");
    const seen = new Set();
    value.forEach((entry, i) => {
      const at = `margins[${i}]`;
      if (!isObj(entry)) return bad(at, "erwartet {term, pct}");
      const term = own(entry, "term");
      const pct = own(entry, "pct");
      if (term !== undefined) {
        if (!Number.isInteger(term) || term < TERMS[0] || term > TERMS[1]) bad(`${at}.term`, `erlaubt ${rangeText(TERMS)}, ganze Zahl`);
        else if (seen.has(term)) bad(`${at}.term`, `Laufzeit ${term} doppelt`);
        else seen.add(term);
      }
      if (pct !== undefined && !(typeof pct === "number" && pct >= PCT[0] && pct <= PCT[1])) bad(`${at}.pct`, `erlaubt ${rangeText(PCT)}`);
    });
  }

  function checkInts(path, value, range, bad) {
    if (!Array.isArray(value)) return bad(path, "erwartet eine Liste");
    if (value.length === 0) return bad(path, "mindestens ein Eintrag");
    const seen = new Set();
    value.forEach((n, i) => {
      if (!Number.isInteger(n) || n < range[0] || n > range[1]) bad(`${path}[${i}]`, `erlaubt ${rangeText(range)}, ganze Zahl`);
      else if (seen.has(n)) bad(`${path}[${i}]`, "doppelt");
      else seen.add(n);
    });
  }

  // Export file: { schema, label, ...params } without "example" and "importedAt".
  function toPackage(params) {
    const p = normalizeParams(params);
    const out = { schema: SCHEMA, label: p.label };
    for (const key of Object.keys(p)) if (!Object.hasOwn(out, key) && key !== "example" && key !== "importedAt") out[key] = p[key];
    return out;
  }

  // ---------------------------------------------------------------------------
  // Formulas
  // ---------------------------------------------------------------------------

  // Age in years from the middle of the first-registration month to the start date, at least 0.
  // null when one of the dates is invalid.
  function ageYears(firstReg, startIso) {
    const reg = regOf(firstReg);
    const start = dayOf(startIso);
    return reg && start !== null ? Math.max(0, yearsBetween(reg, start)) + 0 : null;
  }

  // Log of the residual value (share of the new price) at age a (years) and k km.
  function lnRV(a, k, ev, dep) {
    return (
      dep.base +
      dep.year1 * Math.min(a, 1) +
      dep.year2 * Math.min(Math.max(a - 1, 0), 1) +
      dep.later * Math.max(a - 2, 0) +
      dep.kmFactor * Math.log(1 + k / dep.kmScale) +
      (ev ? dep.evBase + dep.evPerYear * a : 0)
    );
  }

  function lnResidual(a, k, ev, params) {
    const sane = (v) => {
      const n = num(v);
      return n !== null && n > 0 ? Math.min(n, MAX_KM) : 0;
    };
    return lnRV(sane(a), sane(k), ev === true || ev === "electric", normalizeParams(params).depreciation) + 0;
  }

  // Margin of the entry with the largest term <= T (none: the entry with the smallest term), plus the
  // cheap bonus when the basis value (listing price or new price) is strictly below the threshold.
  function marginFor(term, basisValue, p) {
    let entry = p.margins[0];
    for (const m of p.margins) if (m.term <= term) entry = m;
    const bonusPct = basisValue > 0 && basisValue < p.cheapBonus.belowChf ? p.cheapBonus.addPct : 0;
    return { basePct: entry.pct, bonusPct, pct: round6(entry.pct + bonusPct) };
  }

  // vehicle: { price, priceVatExcl?, priceGross?, newPrice? }; newPriceUsed wins over vehicle.newPrice.
  function targetMargin(term, vehicle, newPriceUsed, params) {
    const p = normalizeParams(params);
    try {
      const car = readVehicle(vehicle);
      const gross = positive(own(vehicle, "priceGross"), MAX_PRICE) ?? (car.price !== null && car.priceVatExcl ? car.price * (1 + DEFAULT_VAT / 100) : car.price);
      const newPrice = positive(newPriceUsed, MAX_PRICE) ?? car.newPrice;
      return marginFor(num(term), p.cheapBonus.basis === "newPrice" ? newPrice : gross, p);
    } catch (err) {
      return marginFor(num(term), null, p);
    }
  }

  // ---------------------------------------------------------------------------
  // Estimate
  // ---------------------------------------------------------------------------

  // The car's name as the offer and the dealer text show it: one line of visible text. Line breaks and
  // tabs become spaces; control, format, bidi and invisible characters and lone surrogates (HIDDEN) go,
  // so no override can make "0099 FHC" read "CHF 9900". At most 200 characters, never half an emoji at
  // the end. The app's fields follow the same rule.
  function visibleTitle(value) {
    if (typeof value !== "string") return "";
    const s = value.replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, " ").replace(HIDDEN, "").trim().slice(0, 200);
    return (/[\ud800-\udbff]$/.test(s) ? s.slice(0, -1) : s).trim();
  }

  function readVehicle(raw) {
    const reg = regOf(own(raw, "firstReg"));
    const km = num(own(raw, "km"));
    return {
      title: visibleTitle(own(raw, "title")),
      isNew: own(raw, "isNew") === true,
      firstReg: reg ? `${reg.y}-${pad(reg.m)}` : "",
      km: km !== null && km >= 0 && km <= MAX_KM ? km : null,
      ps: positive(own(raw, "ps"), MAX_PS),
      fuel: fuelOf(own(raw, "fuel")),
      price: positive(own(raw, "price"), MAX_PRICE),
      // No cap here: a new price outside 1'000–2'000'000 is flagged as implausible, not as missing.
      newPrice: positive(own(raw, "newPrice"), Infinity),
      priceVatExcl: own(raw, "priceVatExcl") === true,
      url: safeUrl(own(raw, "url")),
    };
  }

  function readOptions(raw, p) {
    const km = num(own(raw, "kmPerMonth"));
    const terms = intList(own(raw, "terms"), TERMS);
    const startMs = dayOf(own(raw, "start"));
    const start = startMs === null ? todayIso() : isoOf(startMs);
    const vat = num(own(raw, "vatRate"));
    const factor = num(own(raw, "dealerFactor"));
    const request = own(raw, "dealerRequest");
    return {
      kmPerMonth: km !== null && km >= 0 && km <= KMS[1] ? km : p.defaultKm,
      terms: terms.length ? terms : p.terms.slice(),
      start,
      startMs: dayOf(start),
      vatRate: vat !== null && vat > 0 && vat <= 30 ? vat : DEFAULT_VAT,
      vatFallback: !(vat !== null && vat > 0 && vat <= 30),
      dealerFactor: factor !== null && factor >= FACTOR[0] && factor <= FACTOR[1] ? factor : null,
      requestTerm: num(own(request, "term")),
      requestDIncl: num(own(request, "dIncl")),
    };
  }

  // One row per term with the dealer compensation D, the insurance I and the customer price P.
  // Never throws: missing data gives errors/warnings, an unreachable margin an error on that row.
  function estimate(vehicle, options, params) {
    try {
      const p = normalizeParams(params);
      return clean(calculate(readVehicle(vehicle), readOptions(options, p), p));
    } catch (err) {
      return {
        ok: false,
        errors: [MSG.failed],
        warnings: [],
        vehicle: readVehicle(null),
        start: "",
        vatRate: DEFAULT_VAT,
        priceGross: null,
        a0: null,
        ageYears: null,
        k0: null,
        newPriceUsed: null,
        newPriceEstimated: false,
        newPriceFactor: null,
        kmPerMonth: null,
        insYear: null,
        dealerFactor: 1,
        dealerAdjustPct: 0,
        rows: [],
      };
    }
  }

  function calculate(car, opt, p) {
    const warnings = [];
    const warn = (code, vars) => {
      if (warnings.some((w) => w.code === code)) return;
      const [level, field, text] = WARNINGS[code];
      warnings.push({ code, field, level, text: typeof text === "function" ? text(vars) : text });
    };
    const dep = p.depreciation;
    const ev = car.fuel === "electric";
    const vat = opt.vatRate / 100;
    if (opt.vatFallback) warn("vatFallback");
    const priceGross = car.price === null ? null : car.priceVatExcl ? car.price * (1 + vat) : car.price;
    if (priceGross !== null && priceGross < 1000) warn("priceLow");
    if (priceGross !== null && car.priceVatExcl) warn("priceVatExcl");

    // Age a0 and km k0 at the start; missing values are estimated from each other.
    const reg = regOf(car.firstReg);
    const regOk = reg !== null && !isFuture(reg, opt.startMs);
    const regAge = regOk ? Math.max(0, yearsBetween(reg, opt.startMs)) : 0;
    const kmKnown = car.km !== null && car.km > 0;
    let a0 = 0;
    let k0 = kmKnown ? car.km : 0;
    if (car.isNew) {
      if (regOk && regAge > 0.5) {
        a0 = regAge;
        warn("newButOld");
      }
      if (kmKnown && car.km > 1000) warn("newButKm");
    } else {
      if (regOk) a0 = regAge;
      else {
        if (reg !== null) warn("firstRegFuture");
        if (kmKnown) {
          a0 = car.km / p.kmPerYearTypical;
          warn("ageFromKm");
        } else warn("ageKmMissing");
      }
      if (!kmKnown && a0 > 0) {
        k0 = a0 * p.kmPerYearTypical;
        warn("kmFromAge");
      }
    }

    // New price (insurance, maintenance, cheap bonus): the given one if plausible, else estimated
    // from the listing price with a capped age, km and factor.
    let newPriceUsed = null;
    let newPriceEstimated = false;
    let newPriceFactor = null;
    if (priceGross !== null) {
      const given = car.newPrice;
      const minShare = car.isNew ? 0.7 : 0.9;
      if (given !== null && given >= 1000 && given <= 2000000 && given >= minShare * priceGross) {
        newPriceUsed = given;
        newPriceFactor = round2(given / priceGross);
      } else {
        const cap = p.newPriceEstimate;
        const raw = 1 / Math.exp(lnRV(Math.min(a0, cap.maxAge), Math.min(k0, cap.maxKm), ev, dep));
        const factor = Math.min(raw, cap.maxFactor);
        newPriceUsed = Math.round((priceGross * factor) / 100) * 100;
        newPriceEstimated = true;
        newPriceFactor = round2(factor);
        if (given !== null) warn("newPriceImplausible");
        else if (a0 > cap.maxAge || k0 > cap.maxKm || raw > cap.maxFactor || factor > 2.5) warn("newPriceRough");
        else warn("newPriceEstimated");
      }
    }
    if (car.ps === null && p.taxes.perPs > 0) warn("psMissing");
    if (ev && dep.evPerYear < 0) warn("electric");

    const result = {
      ok: false,
      errors: [],
      warnings,
      vehicle: car,
      start: opt.start,
      vatRate: opt.vatRate,
      priceGross: priceGross === null ? null : round2(priceGross),
      a0: round2(a0),
      ageYears: round2(a0),
      k0: Math.round(k0),
      newPriceUsed,
      newPriceEstimated,
      newPriceFactor,
      kmPerMonth: opt.kmPerMonth,
      insYear: null,
      dealerFactor: 1,
      dealerAdjustPct: 0,
      rows: [],
    };
    if (priceGross === null) {
      result.errors.push(MSG.noPrice);
      return result;
    }

    const v = vat / (1 + vat); // VAT share of a gross amount
    const f = p.paymentFeePct / 100;
    const m = opt.kmPerMonth;
    const startNet = priceGross / (1 + vat);
    const ln0 = lnRV(a0, k0, ev, dep);
    const insYear = p.insurance.yearly + (p.insurance.pctOfNewPrice / 100) * newPriceUsed;
    const insMonth = round2(insYear / 12);
    result.insYear = round2(insYear);
    // The same for every term.
    const maintenance = p.maintenance.monthly + (m * (p.maintenance.perKmRp + (p.maintenance.perKmRpPer10k * newPriceUsed) / 10000)) / 100;
    const taxes = (p.taxes.yearly + p.taxes.perPs * (car.ps || 0)) / 12;
    const bonusBasis = p.cheapBonus.basis === "newPrice" ? newPriceUsed : priceGross;

    // Costs per term without a dealer adjustment.
    const base = opt.terms.map((term) => {
      const ratio = Math.min(1, Math.exp(lnRV(a0 + term / 12, k0 + m * term, ev, dep) - ln0));
      const endNet = startNet * ratio;
      const depreciationFull = (startNet - endNet) / term;
      const parts = {
        depreciation: (depreciationFull * p.depreciationCoveragePct) / 100,
        interest: (((startNet + endNet) / 2) * p.interestPct) / 100 / 12,
        maintenance,
        taxes,
        oneTime: (p.oneTime.registration + p.oneTime.handover) / term,
        markup: 0,
        adjust: 0,
      };
      parts.markup = ((parts.depreciation + parts.interest + parts.maintenance + parts.taxes + parts.oneTime) * p.dealerMarkupPct) / 100;
      const dNet = sumParts(parts);
      const dExcl = ceilInt(dNet);
      // Waterfall in whole francs: the cost parts add up to the proposed D excl. VAT.
      const costChf = allocate(COST_KEYS.map((key) => parts[key]), dExcl);
      return { term, ratio, endNet, depreciationFull, parts, dNet, dExcl, costChf, dInclProposed: ceilChf(dExcl * (1 + vat)) };
    });

    // Dealer adjustment: a factor (other km packages) wins over a wish for one term (exact there).
    // A wish equal to the proposal changes nothing. A wish whose factor (as reported, round6) lies
    // outside 0.1–10 – also 0, a negative amount or more than CHF 10'000'000 – is not applied and
    // gets a warning instead, so every applied factor can be carried over to other km packages.
    let factor = 1;
    let requestTerm = null;
    let requestIgnored = false;
    const wish = opt.requestDIncl === null ? null : round2(opt.requestDIncl);
    if (opt.dealerFactor !== null) factor = opt.dealerFactor;
    else {
      const asked = base.find((b) => b.term === opt.requestTerm);
      if (asked && wish !== null && wish !== asked.dInclProposed) {
        const wanted = wish / asked.dInclProposed;
        if (wish > 0 && wish <= MONEY[1] && round6(wanted) >= FACTOR[0] && round6(wanted) <= FACTOR[1]) {
          requestTerm = asked.term;
          factor = wanted;
        } else requestIgnored = true;
      }
    }

    result.rows = base.map((b) => {
      const parts = b.parts;
      let dExcl;
      let dIncl;
      if (b.term === requestTerm) {
        dIncl = wish;
        dExcl = vatExclOf(wish, vat);
        parts.adjust = dExcl - b.dNet;
      } else {
        parts.adjust = b.dNet * (factor - 1);
        dExcl = ceilInt(sumParts(parts));
        dIncl = ceilChf(dExcl * (1 + vat));
      }
      // The waterfall keeps the proposed cost parts; the adjustment is the difference to dExcl
      // (whole francs; cents only on the term of a dealer wish that no whole franc excl. VAT gives).
      const partsChf = {};
      const partsOut = {};
      COST_KEYS.forEach((key, i) => {
        partsChf[key] = b.costChf[i];
      });
      partsChf.adjust = round2(dExcl - b.dExcl);
      PART_KEYS.forEach((key) => {
        partsOut[key] = round2(parts[key]);
      });
      const target = marginFor(b.term, bonusBasis, p);
      const row = {
        term: b.term,
        targetPct: target.pct,
        basePct: target.basePct,
        bonusPct: target.bonusPct,
        dExcl,
        dIncl,
        dInclProposed: b.dInclProposed,
        insMonth,
        pExcl: null,
        pIncl: null,
        fee: null,
        vatShare: null,
        netMargin: null,
        marginPct: null,
        parts: partsOut,
        partsChf,
        depreciationFull: round2(b.depreciationFull),
        startNet: round2(startNet),
        endNet: round2(b.endNet),
        ratio: round4(b.ratio),
        error: null,
      };
      // Net margin NM = (P − D − I) − f·P − max(P − D, 0)·v, solved for P at NM = target·P.
      const den = 1 - f - v - target.pct / 100;
      if (!(den > MIN_DENOMINATOR)) row.error = MSG.marginTooHigh;
      else {
        const pInclExact = (dIncl * (1 - v) + insMonth) / den;
        row.pExcl = p.roundTo * Math.ceil(round2(pInclExact / (1 + vat) / p.roundTo) - 1e-9) + 0;
        row.pIncl = ceilChf(row.pExcl * (1 + vat));
        row.fee = round2(f * row.pIncl);
        row.vatShare = round2(Math.max(row.pIncl - dIncl, 0) * v);
        row.netMargin = round2(row.pIncl - dIncl - insMonth - row.fee - row.vatShare);
        row.marginPct = row.pIncl > 0 ? round1((row.netMargin / row.pIncl) * 100) : null;
      }
      return settle(row);
    });

    if (p.cheapBonus.addPct > 0 && bonusBasis > 0 && bonusBasis < p.cheapBonus.belowChf) {
      warn("cheapBonus", { pct: p.cheapBonus.addPct, below: p.cheapBonus.belowChf });
      if (p.cheapBonus.basis === "newPrice" && newPriceEstimated) warn("cheapBonusEstimated");
    }
    if (factor !== 1) {
      result.dealerFactor = round6(factor);
      result.dealerAdjustPct = round1((factor - 1) * 100);
      warn("dealerAdjusted", { pct: result.dealerAdjustPct });
    }
    if (requestIgnored) warn("dealerRequestIgnored");
    result.ok = result.errors.length === 0 && result.rows.some((row) => !row.error);
    return result;
  }

  const sumParts = (parts) => PART_KEYS.reduce((sum, key) => sum + parts[key], 0);

  // Whole francs per part (all >= 0) that add up to exactly `total`, their sum rounded up:
  // largest remainder method. Each part with a remainder gets at most one extra franc.
  function allocate(values, total) {
    const units = values.map((x) => Math.floor(x + 1e-7));
    let rest = total - units.reduce((sum, n) => sum + n, 0);
    const order = values.map((x, i) => i).sort((a, b) => values[b] - units[b] - (values[a] - units[a]) || a - b);
    for (let j = 0; rest > 0 && j < order.length; j += 1, rest -= 1) units[order[j]] += 1;
    return units.map((n) => n + 0);
  }

  // A row with a non-finite number gets an error and no prices.
  function settle(row) {
    let broken = false;
    const walk = (obj) => {
      for (const key of Object.keys(obj)) {
        if (typeof obj[key] === "number" && !Number.isFinite(obj[key])) broken = true;
        else if (isObj(obj[key])) walk(obj[key]);
      }
    };
    walk(row);
    if (broken) {
      row.error = MSG.calcError;
      for (const key of PRICE_KEYS) row[key] = null;
    }
    return row;
  }

  // Output never holds NaN, Infinity or -0.
  function clean(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value + 0 : null;
    if (Array.isArray(value)) return value.map(clean);
    if (isObj(value)) {
      for (const key of Object.keys(value)) value[key] = clean(value[key]);
    }
    return value;
  }

  return {
    SCHEMA,
    DEFAULT_PARAMS,
    defaultParams,
    normalizeParams,
    parsePackage,
    toPackage,
    ageYears,
    lnResidual,
    targetMargin,
    estimate,
    round2,
    ceilChf,
  };
})();
