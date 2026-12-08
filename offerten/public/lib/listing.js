// CARIFY Offerten & Verträge – Inserat-Import for the Preisschätzung: reads a car listing
// (AutoScout24, Autolina) from pasted page text, from the bookmarklet payload in the URL hash
// ("#preis=<base64url(JSON)>") or from the listing link itself (hints only).
// The portals block server-side fetching, so the data is always read in the user's own browser.
// Pure functions without DOM access or dependencies (see test/listing.test.mjs).
// All input is untrusted: values are typed and length-limited, and nothing here throws.

"use strict";

globalThis.CarifyListing = (function () {
  const PAYLOAD_VERSION = 1;
  const MAX_TEXT = 200000; // characters of pasted text or of an encoded payload
  const MAX_URL = 2000;
  const MAX_DEPTH = 12; // nesting levels kept from a decoded payload
  const KW_TO_PS = 1.35962;
  const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  const isObj = (v) => v !== null && typeof v === "object" && Object.prototype.toString.call(v) === "[object Object]";
  const list = (v) => (Array.isArray(v) ? v.slice(0, 5) : [v]);
  const first = (v) => (Array.isArray(v) ? v[0] : v);
  const pad2 = (n) => String(n).padStart(2, "0");
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const isLetter = (ch) => ch !== undefined && /[a-zà-ÿœ]/.test(ch);
  // Finite number or null; -0 becomes 0.
  const fin = (n) => (Number.isFinite(n) ? (n === 0 ? 0 : n) : null);

  function isDigit(s, i) {
    const c = s.charCodeAt(i);
    return c >= 48 && c <= 57;
  }

  // At most `max` characters, without a dangling half of an emoji (surrogate pair).
  function cut(s, max) {
    const out = s.slice(0, max);
    const last = out.charCodeAt(out.length - 1);
    return last >= 0xd800 && last <= 0xdbff ? out.slice(0, -1) : out;
  }

  // Special spaces → " ", typographic apostrophes → "'", invisible characters removed.
  function clean(s) {
    return s
      .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "")
      .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\t\v\f]/g, " ")
      .replace(/[\u2018\u2019\u201b\u2032\u00b4`]/g, "'");
  }

  // One trimmed line of at most `max` characters from untrusted data ("" for non-strings).
  function shortText(v, max) {
    if (typeof v !== "string") return "";
    return cut(clean(cut(v, max + 50)).replace(/\s+/g, " ").trim(), max).trim();
  }

  // "" or an https URL: at most 2000 characters; no whitespace, backslash, control character (C0, C1),
  // format, invisible or bidi character (Unicode Cf and Default_Ignorable_Code_Point) or lone surrogate;
  // the host is [a-z0-9.-] with an optional port, so there is no user info. The scheme is written in
  // lower case. pricing.js keeps an exact copy of this rule.
  const URL_UNSAFE = /[\s\\\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;

  function safeUrl(v) {
    if (typeof v !== "string") return "";
    const s = v.trim();
    if (s.length > MAX_URL || URL_UNSAFE.test(s)) return "";
    if (!/^https:\/\/[a-z0-9.-]{1,253}(?::\d{1,5})?(?:[/?#]|$)/i.test(s)) return "";
    return "https://" + s.slice(8);
  }

  // ---------------------------------------------------------------------------
  // Numbers (hand-written scanner: linear time on any input)
  // ---------------------------------------------------------------------------

  // Reads a number written the Swiss way, starting at the digit s[i]: "77'100", "64 900", "64.900",
  // "1'234.50", "6.5". Thousands marks (' . , or space) must be followed by exactly three digits;
  // "." or "," with one or two digits is a decimal part; ".–" and ".-" end the number.
  function readNumber(s, i) {
    let j = i;
    while (isDigit(s, j)) j += 1;
    let digits = s.slice(i, j);
    let sep = "";
    if (j - i <= 3) {
      while ("'., ".includes(s[j] || "x") && (!sep || s[j] === sep) && isDigit(s, j + 1) && isDigit(s, j + 2) && isDigit(s, j + 3) && !isDigit(s, j + 4)) {
        sep = s[j];
        digits += s.slice(j + 1, j + 4);
        j += 4;
      }
    }
    let value = Number(digits);
    const c = s[j];
    if ((c === "." || c === ",") && c !== sep && isDigit(s, j + 1) && !(isDigit(s, j + 2) && isDigit(s, j + 3))) {
      const k = isDigit(s, j + 2) ? j + 3 : j + 2;
      value = Number(digits + "." + s.slice(j + 1, k));
      j = k;
    }
    return { value, start: i, end: j };
  }

  // First number in s for which accept(token) is true.
  function findNumber(s, accept) {
    for (let i = 0; i < s.length; ) {
      if (!isDigit(s, i)) {
        i += 1;
        continue;
      }
      const t = readNumber(s, i);
      if (accept(t)) return t;
      i = t.end;
    }
    return null;
  }

  // Lower-case word right after a number, skipping one space: "476 PS" → "ps", "350kW" → "kw".
  function unitAfter(low, end) {
    const start = low[end] === " " ? end + 1 : end;
    let i = start;
    while (i < low.length && i - start < 12 && isLetter(low[i])) i += 1;
    return { word: low.slice(start, i), next: low[i] };
  }

  // Currency mark right before or after an amount: "CHF 41'900", "Fr. 64 900.-", "41'900.– CHF".
  const CURRENCY_BEFORE = /(?:^|[^a-z])(?:chf|s?fr\.?) ?$/;
  const CURRENCY_AFTER = /^(?:[.,]?[-–—]{1,2})? ?(?:chf|s?fr\.?)(?![a-z])/;

  function nearCurrency(low, t) {
    return CURRENCY_BEFORE.test(low.slice(Math.max(0, t.start - 8), t.start)) || CURRENCY_AFTER.test(low.slice(t.end, t.end + 10));
  }

  function currencyAmount(low, min) {
    if (!low.includes("chf") && !low.includes("fr")) return null; // quick exit for most lines
    return findNumber(low, (t) => t.value >= min && nearCurrency(low, t));
  }

  const KM_UNITS = new Set(["km", "kilometer", "kilometre", "kilometres", "kilomètres", "chilometri"]);

  function isKm(low, t) {
    const unit = unitAfter(low, t.end);
    return KM_UNITS.has(unit.word) && unit.next !== "/";
  }

  // Numbers or plain numeric strings ("47900", "47'900", "47900.00") from untrusted data.
  function num(v) {
    if (typeof v === "number") return fin(v);
    if (typeof v !== "string" || v.length > 40) return null;
    const s = clean(v).trim();
    if (!isDigit(s, 0)) return null;
    const t = readNumber(s, 0);
    return t.end === s.length ? fin(t.value) : null;
  }

  // ---------------------------------------------------------------------------
  // Value parsers (string → value | null), exported for the app's input fields
  // ---------------------------------------------------------------------------

  // A number typed into a field: a negative or non-finite number is no value (-0 counts as 0).
  // Strings ignore a minus sign anyway.
  const amount = (n) => (n >= 0 ? fin(n) : null);

  // "CHF 64'900.–", "Fr. 64 900.-", "64.900", "64'900 CHF" → 64900. Prefers an amount next to CHF/Fr.
  function parseChf(v) {
    if (typeof v === "number") return amount(v);
    if (typeof v !== "string") return null;
    const low = clean(v).toLowerCase();
    const t = currencyAmount(low, 0) || findNumber(low, () => true);
    return t ? fin(t.value) : null;
  }

  // "77'100 km" → 77100. Without a km unit the first number counts ("77100"); "250 km/h" → null.
  function parseKm(v) {
    if (typeof v === "number") return amount(v) === null ? null : fin(Math.round(v));
    if (typeof v !== "string") return null;
    const low = clean(v).toLowerCase();
    const t = findNumber(low, (n) => isKm(low, n)) || (low.includes("km") ? null : findNumber(low, () => true));
    return t ? fin(Math.round(t.value)) : null;
  }

  const MONTHS = new Map();
  [
    ["januar jänner janvier gennaio january jan janv gen", 1],
    ["februar février fevrier febbraio february feb febr fév févr", 2],
    ["märz maerz mars marzo march mär mar", 3],
    ["april avril aprile apr avr", 4],
    ["mai maggio may mag", 5],
    ["juni juin giugno june jun giu", 6],
    ["juli juillet luglio july jul juil lug", 7],
    ["august août aout agosto aug aoû ago", 8],
    ["september septembre settembre sep sept set", 9],
    ["oktober octobre ottobre october okt oct ott", 10],
    ["november novembre nov", 11],
    ["dezember décembre decembre dicembre december dez dec déc dic", 12],
  ].forEach(([names, month]) => names.split(" ").forEach((name) => MONTHS.set(name, month)));

  // Bounded quantifiers only, so every pattern runs in linear time.
  const ISO_MONTH = /(?:^|\D)((?:19|20)\d{2})-(\d{1,2})(?!\d)/;
  const DAY_MONTH_YEAR = /(?:^|[^\d./])\d{1,2}[./](\d{1,2})[./]((?:19|20)\d{2})(?!\d)/;
  const MONTH_YEAR = /(?:^|[^\d./])(\d{1,2})[./]((?:19|20)\d{2})(?!\d|[./]\d)/;
  const MONTH_NAME = /(?:^|[^a-zà-ÿ])([a-zà-ÿ]{3,10})\.? ?((?:19|20)\d{2})(?!\d)/g;
  const YEAR_ONLY = /(?:^|[^\d./'])((?:19|20)\d{2})(?![\d']|[./]\d)/;

  const monthOf = (year, month) => (+month >= 1 && +month <= 12 ? `${year}-${pad2(+month)}` : null);

  // "07.2021", "7/2021", "15.07.2021", "2021-07", "Juli 2021", "juillet 2021", "luglio 2021" → "2021-07";
  // a year alone ("2021") → "2021-07" (mid-year).
  function parseMonthYear(v) {
    if (typeof v !== "string") return null;
    const low = clean(v).toLowerCase();
    let m = ISO_MONTH.exec(low);
    if (m) return monthOf(m[1], m[2]);
    m = DAY_MONTH_YEAR.exec(low);
    if (m) return monthOf(m[2], m[1]);
    m = MONTH_YEAR.exec(low);
    if (m) return monthOf(m[2], m[1]);
    MONTH_NAME.lastIndex = 0;
    while ((m = MONTH_NAME.exec(low))) {
      const month = MONTHS.get(m[1]);
      if (month) return monthOf(m[2], month);
    }
    m = YEAR_ONLY.exec(low);
    return m ? `${m[1]}-07` : null;
  }

  const PS_UNITS = new Set(["ps", "ch", "cv", "hp", "bhp"]);

  // "476 PS (350 kW)" → 476, "350 kW" → 476, "150 ch" / "150 CV" / "300 hp" → PS; a bare number is PS.
  function parsePower(v) {
    if (typeof v === "number") return amount(v) === null ? null : fin(Math.round(v));
    if (typeof v !== "string") return null;
    const low = clean(v).toLowerCase();
    const ps = findNumber(low, (t) => PS_UNITS.has(unitAfter(low, t.end).word));
    if (ps) return fin(Math.round(ps.value));
    const kw = findNumber(low, (t) => unitAfter(low, t.end).word === "kw");
    if (kw) return fin(Math.round(kw.value * KW_TO_PS));
    if (/[a-zà-ÿ]/.test(low)) return null; // "77 kWh" is not a power
    const bare = findNumber(low, () => true);
    return bare ? fin(Math.round(bare.value)) : null;
  }

  // Treibstoff → "petrol" | "diesel" | "hybrid" | "phev" | "electric" | "gas" | "other" | null.
  function parseFuel(v) {
    if (typeof v !== "string") return null;
    const low = clean(v).toLowerCase();
    if (/plug-? ?in|\bphev\b|rechargeable|ricaricabile/.test(low)) return "phev";
    if (/hybri|ibrid|\bm?hev\b/.test(low)) return "hybrid";
    const electric = /elektr|électri|electri|elettric|\bbev\b|\bstrom\b/.test(low);
    if (electric && /benzin|essence|petrol|gasoline|diesel/.test(low)) return "hybrid"; // "Elektro/Benzin"
    if (electric) return "electric";
    if (low.includes("diesel")) return "diesel";
    if (/benzin|essence|petrol|gasoline|bleifrei|\bsuper\b/.test(low)) return "petrol";
    if (/erdgas|autogas|metano|\bcng\b|\blpg\b|\bgpl\b|\bgaz?\b/.test(low)) return "gas";
    if (/wasserstoff|hydrog|idrogeno|ethanol|\be85\b|\bandere\b|\bautre\b|\baltro\b|\bother\b/.test(low)) return "other";
    return null;
  }

  // Getriebe → "automatic" | "manual" | null ("Automatisiertes Schaltgetriebe" counts as automatic).
  function parseGearbox(v) {
    if (typeof v !== "string") return null;
    const low = clean(v).toLowerCase();
    if (/automat|tronic|\bdsg\b|\bpdk\b|cvt|\bdct\b|\bedc\b|powershift/.test(low)) return "automatic";
    if (/schalt|manuel|manual|mécanique|mecanique|meccanic/.test(low)) return "manual";
    return null;
  }

  const NEW_WORDS = new Set(["neu", "neuwagen", "neufahrzeug", "neuf", "neuve", "nuovo", "nuova", "new"]);

  // Zustand → true (new) | false (used, demo, day registration) | null.
  function parseCondition(v) {
    if (typeof v !== "string") return null;
    const low = clean(v).toLowerCase();
    if (/occasion|gebraucht|vorführ|tageszulassung|neuwertig|wie neu|\busat|\bused\b|démonstration|demonstration|dimostra|oldtimer/.test(low)) return false;
    return low.split(/[^a-zà-ÿ]+/).some((w) => NEW_WORDS.has(w)) ? true : null;
  }

  // ---------------------------------------------------------------------------
  // Brands
  // ---------------------------------------------------------------------------

  // Canonical name first, then lower-case aliases. Matched at the start of a line, any case.
  const BRANDS = [
    ["Abarth"], ["Aiways"], ["Alfa Romeo", "alfa", "alfa-romeo"], ["Alpine"], ["Aston Martin", "aston-martin"],
    ["Audi"], ["Bentley"], ["BMW"], ["Bugatti"], ["BYD"], ["Cadillac"], ["Chevrolet"], ["Chrysler"],
    ["Citroën", "citroen"], ["Cupra"], ["Dacia"], ["Daihatsu"], ["Dodge"], ["DS", "ds automobiles"],
    ["Ferrari"], ["Fiat"], ["Fisker"], ["Ford"], ["Genesis"], ["GWM"], ["Honda"], ["Hongqi"], ["Hyundai"],
    ["Infiniti"], ["Ineos"], ["Isuzu"], ["Iveco"], ["Jaguar"], ["Jeep"], ["KGM", "kgm mobility"], ["Kia"],
    ["Lamborghini"], ["Lancia"], ["Land Rover", "land-rover"], ["Leapmotor"], ["Lexus"], ["Lotus"], ["Lucid"],
    ["Lynk & Co", "lynk&co", "lynk co", "lynk-co"], ["Maserati"], ["Maxus"], ["Mazda"], ["McLaren"],
    ["Mercedes-Benz", "mercedes benz", "mercedes", "merc"], ["MG"], ["Microlino"], ["Mini"], ["Mitsubishi"],
    ["Morgan"], ["NIO"], ["Nissan"], ["Opel"], ["ORA", "gwm ora"], ["Peugeot"], ["Polestar"], ["Porsche"],
    ["Ram"], ["Renault"], ["Rolls-Royce", "rolls royce"], ["Saab"], ["Seat"], ["Seres"], ["Skoda", "škoda"],
    ["Smart"], ["SsangYong", "ssang yong"], ["Subaru"], ["Suzuki"], ["Tesla"], ["Toyota"],
    ["Volkswagen", "vw"], ["Volvo"], ["XPENG", "xpeng motors"], ["Zeekr"],
  ];
  // Aliases that stay part of the model name: "Range Rover Sport" is a Land Rover.
  const KEEP_ALIASES = [["range rover", "Land Rover", "Range Rover"]];

  const slug = (s) =>
    s
      .replace(/[àáâä]/g, "a")
      .replace(/[èéêë]/g, "e")
      .replace(/[ìíîï]/g, "i")
      .replace(/[òóôö]/g, "o")
      .replace(/[ùúûü]/g, "u")
      .replace(/š/g, "s")
      .replace(/ç/g, "c")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

  const BRAND_ALIAS = new Map(); // lower-case alias → { name, keep }
  for (const [name, ...aliases] of BRANDS) {
    for (const alias of [name.toLowerCase(), ...aliases]) BRAND_ALIAS.set(alias, { name, keep: "" });
  }
  for (const [alias, name, keep] of KEEP_ALIASES) BRAND_ALIAS.set(alias, { name, keep });
  const BRAND_RE = new RegExp(
    "^(?:" + [...BRAND_ALIAS.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join("|") + ")(?=$|[\\s\\d:,/(-])"
  );
  const BRAND_SLUGS = new Map([...BRAND_ALIAS].map(([alias, brand]) => [slug(alias), brand]));

  // "PORSCHE Taycan 4S" → { make: "Porsche", model: "Taycan 4S", title: "Porsche Taycan 4S" }.
  function brandOf(value) {
    const line = cut(value, 200); // keeps the regexes below cheap
    const m = BRAND_RE.exec(line.toLowerCase());
    if (!m || line.slice(0, m[0].length).toLowerCase() !== m[0]) return null;
    const brand = BRAND_ALIAS.get(m[0]);
    let rest = line.slice(m[0].length).replace(/^[\s:,/-]+/, "");
    const price = /\s(?:chf|s?fr\.) ?\d/i.exec(rest); // "BMW X5 · CHF 59'900" → "BMW X5"
    if (price) rest = rest.slice(0, price.index).replace(/[\s·|,–-]+$/, "");
    rest = (brand.keep ? `${brand.keep} ${rest}` : rest).trim();
    return {
      make: brand.name,
      model: cut(rest, 80).trim(),
      title: cut(`${brand.name} ${rest}`, 120).trim(),
    };
  }

  // ---------------------------------------------------------------------------
  // Text parser
  // ---------------------------------------------------------------------------

  // Labels (lower case) per vehicle field; value = rest of the line or the next line.
  const LABELS = {
    firstReg: [
      "erstzulassung", "1. inverkehrsetzung", "1.inverkehrsetzung", "inverkehrsetzung", "erste zulassung",
      "mise en circulation", "1re mise en circulation", "1ère mise en circulation", "première mise en circulation",
      "immatricolazione", "prima immatricolazione", "first registration",
    ],
    km: ["kilometer", "kilometerstand", "km-stand", "laufleistung", "kilométrage", "kilometrage", "chilometraggio", "mileage"],
    ps: ["leistung", "motorleistung", "puissance", "potenza", "power"],
    fuel: ["treibstoff", "kraftstoff", "treibstoffart", "antriebsart", "motorart", "carburant", "carburante", "fuel", "fuel type"],
    newPrice: ["neupreis", "katalogpreis", "neuwagenpreis", "listenpreis neu", "prix neuf", "prix catalogue", "prezzo nuovo", "new price"],
    price: ["preis", "verkaufspreis", "barzahlungspreis", "angebotspreis", "prix", "prezzo", "price"],
    isNew: ["zustand", "fahrzeugzustand", "fahrzeugart", "état", "etat", "condizione", "condition"],
    make: ["marke", "marque", "marca", "make"],
    model: ["modell", "modèle", "modello", "model"],
    gearbox: ["getriebe", "getriebeart", "schaltung", "boîte de vitesses", "boite de vitesses", "transmission", "cambio"],
  };
  const LABEL_FIELD = new Map();
  for (const [field, labels] of Object.entries(LABELS)) for (const label of labels) LABEL_FIELD.set(label, field);
  const LABEL_RE = new RegExp(
    "^(?:" + [...LABEL_FIELD.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join("|") + ")(?=$|[\\s:(*])"
  );
  const NUMERIC = new Set(["price", "newPrice", "km", "ps", "firstReg"]);

  function labelOf(low) {
    const m = LABEL_RE.exec(low);
    return m ? { field: LABEL_FIELD.get(m[0]), len: m[0].length } : null;
  }

  const PRICE_SKIP = /neupreis|katalog|leasing|monat|mtl|rate|\/mt/;
  // "Preis auf Anfrage": the label has no value, so the next line is not one either.
  const ON_REQUEST = /anfrage|vereinbarung|demande|requête|richiesta|request/;
  // VAT markers; the first one on a line counts. Group 1 = excl. VAT, else incl. VAT, so
  // "CHF 41'900 inkl. MwSt (CHF 38'760 exkl. MwSt)" stays incl. An excl. or incl. word only counts with a
  // VAT word a few characters later ("exkl. 8.1 % MwSt", "zzgl. gesetzl. MwSt", "exclusive of VAT"), so
  // "exkl. Überführung" or a trim name like "Exclusive" is no marker. The VAT word may also come first
  // ("MwSt. exkl.", "IVA esclusa", "TVA incluse"; not "MwSt. Exclusive"). Other excl. forms: "hors TVA",
  // "HT", "TVA non comprise" and the word "netto" (not "Nettopreis" or "Netto-Preis": often a discounted
  // price incl. VAT).
  const VAT_WORDS = "(?:mwst|mehrwertsteuer|ust|tva|vat|iva)";
  const VAT_WORD = VAT_WORDS + "(?![a-zà-ÿ])";
  // Between the two words: digits, signs and spaces, plus at most two filler words.
  const VAT_GAP = "[^a-zà-ÿ]{0,12}(?:(?:gesetzl[a-zà-ÿ]{0,6}|der|die|of|the|la|l)\\.?[^a-zà-ÿ]{1,6}){0,2}";
  const VAT_MARK = new RegExp(
    "(?:^|[^a-zà-ÿ])(?:(" +
      "(?:ex[kc]l[a-zà-ÿ]{0,6}|escl[a-zà-ÿ]{0,4}|zzgl|zuz(?:ü|ue)gl[a-zà-ÿ]{0,4}|ohne|plus|più|\\+)" + VAT_GAP + VAT_WORD +
      "|" + VAT_WORDS + "\\.? ?(?:ex[kc]l(?![a-zà-ÿ])|excluded|escl(?:us[ao])?(?![a-zà-ÿ]))|(?:tva|iva) non (?:compr|incl)" +
      "|hors[ -]?tva(?![a-zà-ÿ])|ht(?![a-zà-ÿ])|netto(?![a-zà-ÿ-])" +
      ")|(?:in[ck]l|compr)[a-zà-ÿ]{0,6}" + VAT_GAP + VAT_WORD +
      "|" + VAT_WORDS + "\\.? ?(?:inkl|incl|compr|inbegr)|ttc(?![a-zà-ÿ])|brutto)"
  );
  const FALLBACK_PRICE_SKIP = /neu|katalog|leasing|monat|mtl|\/mt|rate|(?:^|[^a-zà-ÿ])ab |sparen|statt|versicherung|garantie/;
  const FALLBACK_KM_SKIP = /km\/h|\/100|[a-zà-ÿ] 100 ?km|kwh|reichweite|range|autonomie|autonomia|wltp|bis|garantie|garanzia|guarantee|warranty|service|wartung|intervall/;
  // Warranty, inspection, availability or posting dates are not the first registration.
  const FALLBACK_REG_SKIP = new RegExp(
    "garantie|garanzia|guarantee|warranty|mfk|expertise|service|wartung|gültig|valable|valid|bis|jusqu|fino|" +
      "prochaine|nächste|verfügbar|lieferbar|available|disponib|inseriert|aktualisiert|publi"
  );
  const FALLBACK_POWER_SKIP = /lade|charg|ricaric|batter|akku|kwh|wallbox|fiscal|kapazit|capacit/;
  // Whole lines that are only a fuel or a gearbox ("Elektro", "Plug-in-Hybrid (Benzin/Elektro)", "Automat").
  const FUEL_HINT = /benzin|diesel|elektr|lectri|elettric|hybri|ibrid|plug|gas|essence|petrol|metano|gpl|cng|lpg|hydrog|idrog|wasserstoff|super|bleifrei/;
  const FUEL_WORDS = new Set(
    (
      "benzin diesel elektro elektrisch hybrid plug in mild voll vollhybrid erdgas cng lpg gas essence électrique electrique " +
      "hybride rechargeable benzina elettrica elettrico ibrido ibrida metano gpl petrol electric gasoline wasserstoff hydrogen " +
      "hydrogène idrogeno bleifrei super"
    ).split(" ")
  );
  const GEARBOX_LINES = new Set([
    "automat", "automatik", "automatikgetriebe", "automatisch", "automatique", "boîte automatique", "automatico",
    "cambio automatico", "automatic", "schaltgetriebe", "manuell", "manuelle", "boîte manuelle", "manuale",
    "cambio manuale", "manual", "handschaltung",
  ]);
  // Headings of "similar listings" blocks: everything from there on belongs to other cars.
  const SIMILAR = [
    "ähnliche fahrzeuge", "ähnliche inserate", "das könnte dich auch interessieren", "das könnte sie auch interessieren",
    "weitere fahrzeuge", "annonces similaires", "véhicules similaires", "annunci simili", "veicoli simili",
    "similar listings", "similar vehicles",
  ];

  // Plausible values (A2); others are dropped with the warning "<field>Dropped".
  const RANGES = { price: [1000, 2000000], newPrice: [1000, 2000000], km: [0, 1000000], ps: [20, 2000] };
  const CHECKED = ["price", "newPrice", "km", "ps", "firstReg"];

  function plausibleValue(field, v) {
    if (field === "firstReg") {
      const year = Number(v.slice(0, 4));
      return year >= 1990 && year <= new Date().getFullYear() + 1;
    }
    const range = CHECKED.includes(field) ? RANGES[field] : null;
    return !range || (Number.isFinite(v) && v >= range[0] && v <= range[1]);
  }

  // Warnings per code: [level, field, text]. "fix" = check or complete the field, "info" = hint.
  const WARNINGS = {
    priceDropped: ["fix", "price", "Preis unplausibel – bitte prüfen."],
    newPriceDropped: ["fix", "newPrice", "Neupreis unplausibel – bitte prüfen."],
    kmDropped: ["fix", "km", "Kilometerstand unplausibel – bitte prüfen."],
    psDropped: ["fix", "ps", "Leistung unplausibel – bitte prüfen."],
    firstRegDropped: ["fix", "firstReg", "Erstzulassung unplausibel – bitte prüfen."],
    textTruncated: ["info", "", "Text sehr lang – nur der Anfang wurde gelesen."],
  };

  function warning(code) {
    const [level, field, text] = WARNINGS[code];
    return { code, field, level, text };
  }

  const FIELDS = ["title", "make", "model", "isNew", "firstReg", "km", "ps", "fuel", "gearbox", "price", "priceVatExcl", "newPrice"];

  function toLines(text) {
    const lines = [];
    for (const raw of clean(text).split(/\r\n|[\r\n\u0085\u2028\u2029]/)) {
      const line = (raw.includes("  ") ? raw.replace(/ {2,}/g, " ") : raw).trim();
      if (line) lines.push(line);
    }
    return lines;
  }

  // Index of the first "similar listings" heading that follows a price or label line.
  function similarStart(lows, labels) {
    let anchor = false;
    for (let i = 0; i < lows.length; i += 1) {
      const low = lows[i];
      if (anchor && SIMILAR.some((p) => low.startsWith(p))) return i;
      if (!anchor && (labels[i] || currencyAmount(low, 0))) anchor = true;
    }
    return lows.length;
  }

  function parseField(field, value) {
    switch (field) {
      case "price":
      case "newPrice":
        return parseChf(value);
      case "km":
        return parseKm(value);
      case "ps":
        return parsePower(value);
      case "firstReg":
        return parseMonthYear(value);
      case "fuel":
        return parseFuel(value);
      case "gearbox":
        return parseGearbox(value);
      case "isNew":
        return parseCondition(value);
      case "make": {
        const brand = brandOf(value);
        return brand ? brand.make : shortText(value, 40) || null;
      }
      case "model":
        return shortText(value, 80) || null;
    }
    return null;
  }

  // First VAT marker of a line: true = excl. VAT, false = incl. VAT, null = none.
  function vatMark(low) {
    const m = low === undefined ? null : VAT_MARK.exec(low);
    return m ? m[1] !== undefined : null;
  }

  // Label line, then price line, then (when it has no amount of its own) the line after.
  function vatExcl(lows, labelAt, valueAt) {
    const mark = vatMark(lows[labelAt]) ?? vatMark(lows[valueAt]);
    if (mark !== null) return mark;
    const next = lows[valueAt + 1];
    return next !== undefined && !currencyAmount(next, 0) && vatMark(next) === true;
  }

  // "Label value", "Label: value" or the label alone with the value on the next line. The first
  // plausible value wins; implausible ones are noted in `dropped` and the search goes on.
  function labelled(lines, lows, labels, dropped) {
    const hits = {};
    for (let i = 0; i < lines.length; i += 1) {
      const label = labels[i];
      if (!label || hits[label.field] !== undefined) continue;
      const field = label.field;
      const after = lines[i].slice(label.len);
      const rest = after.replace(/^[\s:*]+/, "");
      // "Model Y" is a name, "Modell: Y" a label
      if ((field === "make" || field === "model") && rest && !/^ ?:/.test(after)) continue;
      // "Puissance fiscale" is a tax class, not the engine power
      if (field === "ps" && lows[i].includes("fiscal")) continue;
      let at = i;
      const qualifierOnly = /^\([^)\d]{0,30}\)$/.test(rest) || (NUMERIC.has(field) && rest.length <= 30 && !/\d/.test(rest));
      if (!rest || qualifierOnly) {
        if (ON_REQUEST.test(lows[i]) || i + 1 >= lines.length || labels[i + 1]) continue;
        at = i + 1;
      }
      if (field === "price" && (PRICE_SKIP.test(lows[i]) || PRICE_SKIP.test(lows[at]))) continue;
      const value = parseField(field, at === i ? rest : lines[at]);
      if (value === null) continue;
      if (!plausibleValue(field, value)) {
        dropped.add(field);
        continue;
      }
      hits[field] = value;
      if (field === "price") hits.priceVatExcl = vatExcl(lows, i, at);
    }
    return hits;
  }

  // Unlabelled values, only for fields no label provided.
  function fallbacks(lows, hits) {
    if (hits.price === undefined) {
      for (let i = 0; i < lows.length; i += 1) {
        if (FALLBACK_PRICE_SKIP.test(lows[i])) continue;
        const t = currencyAmount(lows[i], 1000);
        if (t) {
          hits.price = t.value;
          hits.priceVatExcl = vatExcl(lows, i, i);
          break;
        }
      }
    }
    if (hits.km === undefined) {
      for (const low of lows) {
        if (!/km|kilom|chilom/.test(low) || FALLBACK_KM_SKIP.test(low)) continue;
        const t = findNumber(low, (n) => isKm(low, n));
        if (t) {
          hits.km = Math.round(t.value);
          break;
        }
      }
    }
    if (hits.firstReg === undefined) {
      for (const low of lows) {
        const m = FALLBACK_REG_SKIP.test(low) ? null : MONTH_YEAR.exec(low);
        const reg = m && monthOf(m[2], m[1]);
        if (reg) {
          hits.firstReg = reg;
          break;
        }
      }
    }
    if (hits.ps === undefined) {
      const scan = (hint, accept, factor) => {
        for (const low of lows) {
          if (!hint.test(low) || FALLBACK_POWER_SKIP.test(low)) continue;
          const t = findNumber(low, (n) => accept(unitAfter(low, n.end).word));
          if (t) return Math.round(t.value * factor);
        }
        return undefined;
      };
      const ps = scan(/\d ?(?:ps|ch|cv|hp|bhp)(?![a-zà-ÿ])/, (unit) => PS_UNITS.has(unit), 1);
      hits.ps = ps !== undefined ? ps : scan(/\d ?kw(?![a-zà-ÿ])/, (unit) => unit === "kw", KW_TO_PS);
      if (hits.ps === undefined) delete hits.ps;
    }
    if (hits.fuel === undefined) {
      for (const low of lows) {
        if (low.length > 40 || !FUEL_HINT.test(low) || !/^[a-zà-ÿ()/,+ -]+$/.test(low)) continue;
        if (!low.split(/[\s()/,+-]+/).every((w) => !w || FUEL_WORDS.has(w))) continue;
        const fuel = parseFuel(low);
        if (fuel) {
          hits.fuel = fuel;
          break;
        }
      }
    }
    if (hits.gearbox === undefined) {
      const line = lows.find((low) => GEARBOX_LINES.has(low));
      if (line) hits.gearbox = parseGearbox(line);
    }
  }

  // Out-of-range values are dropped; a field that stays empty after a drop gets a warning
  // (the user fills it in by hand).
  function plausible(hits, warns, dropped) {
    for (const field of CHECKED) {
      if (hits[field] !== undefined && !plausibleValue(field, hits[field])) {
        delete hits[field];
        dropped.add(field);
      }
      if (hits[field] === undefined && dropped.has(field)) warns.push(warning(`${field}Dropped`));
    }
    if (hits.price === undefined) delete hits.priceVatExcl;
  }

  // Title: first line of at most 90 characters that starts with a known brand (lines with only the
  // brand count last).
  function titleFrom(lines, lows, hits) {
    let named = null;
    let bare = null;
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].length <= 90 ? BRAND_RE.exec(lows[i]) : null;
      if (!m || (bare && m[0].length === lows[i].length)) continue;
      const brand = brandOf(lines[i]);
      if (!brand) continue;
      if (brand.model) {
        named = brand;
        break;
      }
      if (!bare) bare = brand;
    }
    const brand = named || bare;
    if (hits.make === undefined && brand) hits.make = brand.make;
    if (hits.model === undefined && named) hits.model = named.model;
    if (named) hits.title = named.title;
    else if (hits.make !== undefined) hits.title = cut(hits.model !== undefined ? `${hits.make} ${hits.model}` : hits.make, 120);
  }

  function extract(text) {
    const warns = [];
    let input = text;
    if (input.length > MAX_TEXT) {
      input = cut(input, MAX_TEXT);
      warns.push(warning("textTruncated"));
    }
    const all = toLines(input);
    const allLows = all.map((line) => line.toLowerCase());
    const allLabels = allLows.map(labelOf);
    const end = similarStart(allLows, allLabels);
    const lines = all.slice(0, end);
    const lows = allLows.slice(0, end);
    const dropped = new Set();
    const hits = labelled(lines, lows, allLabels.slice(0, end), dropped);
    fallbacks(lows, hits);
    plausible(hits, warns, dropped);
    titleFrom(lines, lows, hits);
    return { hits, warns };
  }

  const emptyVehicle = () => ({
    title: "",
    make: "",
    model: "",
    isNew: null,
    firstReg: "",
    km: null,
    ps: null,
    fuel: "",
    gearbox: "",
    price: null,
    priceVatExcl: false,
    newPrice: null,
    url: "",
  });

  // found = fields with a value from the listing, in FIELDS order; priceVatExcl comes with every
  // price (true or false), so taking over all found fields never keeps a stale flag.
  // Warnings only for fields that stayed empty, each code once.
  function result(hits, warns, url) {
    const vehicle = emptyVehicle();
    const found = [];
    for (const field of FIELDS) {
      const v = field === "priceVatExcl" ? (found.includes("price") ? hits.priceVatExcl === true : undefined) : hits[field];
      if (v === undefined || v === null || v === "") continue;
      vehicle[field] = v;
      found.push(field);
    }
    vehicle.url = safeUrl(url);
    const warnings = [];
    for (const w of warns) {
      if ((!w.field || !found.includes(w.field)) && !warnings.some((x) => x.code === w.code)) warnings.push(w);
    }
    return { vehicle, found, warnings };
  }

  // Pasted listing text (Ctrl+A, Ctrl+C on the listing) → { vehicle, found, warnings }.
  function parseText(text, url) {
    try {
      if (typeof text !== "string") return result({}, [], url);
      const { hits, warns } = extract(text);
      return result(hits, warns, url);
    } catch (err) {
      return result({}, [], "");
    }
  }

  // ---------------------------------------------------------------------------
  // Bookmarklet payload: JSON-LD first, the page text fills the gaps
  // ---------------------------------------------------------------------------

  const VEHICLE_TYPES = /Car|Vehicle|Product|Motorcycle|MotorizedBicycle/;
  const OFFER_TYPE = /Offer/;

  function ldType(o) {
    const t = o["@type"];
    if (typeof t === "string") return t.slice(0, 100);
    return Array.isArray(t) ? t.slice(0, 5).filter((x) => typeof x === "string").join(" ").slice(0, 200) : "";
  }

  // Plain objects from ld (arrays, "@graph" and "itemOffered" flattened), at most 10, limited depth.
  function ldItems(ld) {
    const out = [];
    const visit = (node, depth) => {
      if (out.length >= 10 || depth > 3) return;
      if (Array.isArray(node)) {
        for (const item of node.slice(0, 20)) visit(item, depth + 1);
      } else if (isObj(node)) {
        out.push(node);
        visit(node["@graph"], depth + 1);
        visit(node.itemOffered, depth + 1);
      }
    };
    visit(ld, 0);
    return out;
  }

  // Text of a JSON-LD value: a string, the name of an object, or the first of a list of either.
  function ldText(v, max) {
    const x = first(v);
    return shortText(isObj(x) ? x.name : x, max);
  }

  function ldMake(v) {
    const name = ldText(v, 60);
    if (!name) return "";
    const brand = brandOf(name);
    return brand ? brand.make : cut(name, 40).trim();
  }

  function ldCondition(v) {
    const s = shortText(first(v), 100).toLowerCase();
    if (s.includes("newcondition")) return true;
    return /usedcondition|refurbishedcondition|damagedcondition/.test(s) ? false : null;
  }

  // offers.price (or offers[n].price, or the price of an Offer itself), only in CHF or without currency.
  function ldPrice(o, type) {
    const offers = list(o.offers);
    if (OFFER_TYPE.test(type)) offers.push(o);
    for (const offer of offers) {
      if (!isObj(offer)) continue;
      const cur = offer.priceCurrency;
      if (cur !== undefined && cur !== null && cur !== "" && !(typeof cur === "string" && cur.trim().toUpperCase() === "CHF")) continue;
      const price = num(offer.price);
      if (price !== null) return price;
    }
    return null;
  }

  function ldKm(v) {
    let value = v;
    if (isObj(v)) {
      const unit = (shortText(v.unitCode, 20) || shortText(v.unitText, 20)).toUpperCase();
      if (unit && unit !== "KMT" && unit !== "KM") return null;
      value = v.value;
    }
    const km = num(value);
    return km === null ? null : fin(Math.round(km));
  }

  // vehicleEngine(.enginePower): PS/HP/BHP as is, kW converted; PS wins over kW.
  function ldPower(engine) {
    let kw = null;
    for (const e of list(engine)) {
      if (!isObj(e)) continue;
      for (const p of list(e.enginePower)) {
        if (!isObj(p)) continue;
        const unit = (shortText(p.unitCode, 20) || shortText(p.unitText, 20)).toUpperCase();
        const value = num(p.value);
        if (value === null) continue;
        if (unit === "BHP" || unit === "HP" || unit === "PS") return fin(Math.round(value));
        if ((unit === "KWT" || unit === "KW") && kw === null) kw = fin(Math.round(value * KW_TO_PS));
      }
    }
    return kw;
  }

  // Fields of one JSON-LD object; the first plausible value per field wins.
  function readLd(o, ld, dropped) {
    const type = ldType(o);
    const vehicle = VEHICLE_TYPES.test(type);
    if (!vehicle && !OFFER_TYPE.test(type)) return;
    const set = (field, value) => {
      if (ld[field] !== undefined || value === null || value === undefined || value === "") return;
      if (plausibleValue(field, value)) ld[field] = value;
      else dropped.add(field);
    };
    set("price", ldPrice(o, type));
    const offer = list(o.offers).find(isObj);
    set("isNew", ldCondition(o.itemCondition) ?? (offer ? ldCondition(offer.itemCondition) : null));
    if (!vehicle) return;
    set("name", ldText(o.name, 200));
    set("make", ldMake(o.brand) || ldMake(o.manufacturer));
    set("model", ldText(o.model, 80));
    set("km", ldKm(o.mileageFromOdometer));
    set("firstReg", parseMonthYear(ldText(o.dateVehicleFirstRegistered, 40)));
    set("fuel", parseFuel(ldText(o.fuelType, 100)));
    set("gearbox", parseGearbox(ldText(o.vehicleTransmission, 100)));
    set("ps", ldPower(o.vehicleEngine));
  }

  // Page title without the portal's suffixes: "BMW X5 kaufen - AutoScout24" → "BMW X5".
  function cleanTitle(v) {
    const s = shortText(v, 200)
      .replace(/ ?[|·–-] ?(?:autoscout24|autolina)(?:\.ch)?/gi, " ")
      .replace(/autoscout24(?:\.ch)?|autolina(?:\.ch)?/gi, " ")
      .replace(/(?:^|\s)(?:zu verkaufen|kaufen|à vendre|in vendita)(?=$|[\s|·,–-])/gi, " ");
    return s
      .split(/ [|·] /)[0]
      .replace(/\s+/g, " ")
      .replace(/^[\s|·:,–-]+|[\s|·:,–-]+$/g, "")
      .trim();
  }

  // Bookmarklet payload { v, url, title, ld, text } → { vehicle, found, warnings };
  // null when unusable, { versionMismatch: true } for another payload version.
  function fromPayload(obj) {
    try {
      if (!isObj(obj)) return null;
      if (obj.v !== PAYLOAD_VERSION) return { versionMismatch: true };
      const url = safeUrl(obj.url);
      const ld = {};
      const dropped = new Set();
      for (const item of ldItems(obj.ld)) readLd(item, ld, dropped);
      const warns = [];
      plausible(ld, warns, dropped);
      const fromText = typeof obj.text === "string" ? extract(obj.text) : { hits: {}, warns: [] };
      const t = fromText.hits;
      const nameBrand = ld.name ? brandOf(ld.name) : null;
      const pageTitle = cleanTitle(obj.title);
      const pageBrand = pageTitle ? brandOf(pageTitle) : null;
      const hint = hintsFromUrl(url);
      const pick = (...values) => values.find((v) => v) || "";
      const make = pick(ld.make, nameBrand && nameBrand.make, t.make, pageBrand && pageBrand.make, hint.make);
      const model = pick(ld.model, nameBrand && nameBrand.model, t.model, pageBrand && pageBrand.model, hint.model);
      let title = "";
      if (nameBrand) title = nameBrand.title;
      else if (ld.name) title = make && !ld.name.toLowerCase().startsWith(make.toLowerCase()) ? `${make} ${ld.name}` : ld.name;
      else title = pick(t.title, pageBrand && pageBrand.title, pageTitle, make && model ? `${make} ${model}` : make);
      const hits = { title: cut(title, 120).trim(), make, model };
      for (const field of ["isNew", "firstReg", "km", "ps", "fuel", "gearbox", "price", "newPrice"]) {
        hits[field] = ld[field] !== undefined ? ld[field] : t[field];
      }
      // An "exkl. MwSt" in the text only counts for the price it belongs to.
      hits.priceVatExcl = t.price !== undefined && t.price === hits.price ? t.priceVatExcl : false;
      return result(hits, warns.concat(fromText.warns), url);
    } catch (err) {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Payload encoding: UTF-8 + base64url in plain JS (no host APIs in the Node tests)
  // ---------------------------------------------------------------------------

  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const B64_INDEX = [];
  for (let i = 0; i < 64; i += 1) B64_INDEX[B64.charCodeAt(i)] = i;
  B64_INDEX[43] = 62; // "+" of standard base64
  B64_INDEX[47] = 63; // "/"

  function utf8Encode(s) {
    const bytes = [];
    for (let i = 0; i < s.length; i += 1) {
      let c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
          i += 1;
        }
      }
      if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd; // lone surrogate
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return bytes;
  }

  // Strict UTF-8 (no overlong forms, no surrogates); null when invalid.
  function utf8Decode(bytes) {
    let out = "";
    const units = [];
    for (let i = 0; i < bytes.length; ) {
      const b = bytes[i];
      let need = 0;
      let cp = b;
      if (b >= 0xc2 && b <= 0xdf) {
        need = 1;
        cp = b & 0x1f;
      } else if (b >= 0xe0 && b <= 0xef) {
        need = 2;
        cp = b & 0x0f;
      } else if (b >= 0xf0 && b <= 0xf4) {
        need = 3;
        cp = b & 0x07;
      } else if (b >= 0x80) {
        return null;
      }
      for (let k = 1; k <= need; k += 1) {
        const next = bytes[i + k];
        if (next === undefined || (next & 0xc0) !== 0x80) return null;
        cp = (cp << 6) | (next & 0x3f);
      }
      if ((need === 2 && cp < 0x800) || (need === 3 && (cp < 0x10000 || cp > 0x10ffff)) || (cp >= 0xd800 && cp <= 0xdfff)) return null;
      i += need + 1;
      if (cp >= 0x10000) units.push(0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff));
      else units.push(cp);
      if (units.length >= 8192) {
        out += String.fromCharCode.apply(null, units);
        units.length = 0;
      }
    }
    return out + String.fromCharCode.apply(null, units);
  }

  function base64UrlEncode(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length; i += 3) {
      const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
      out.push(B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "") + (i + 2 < bytes.length ? B64[n & 63] : ""));
    }
    return out.join("");
  }

  // base64url or standard base64, with or without padding; null when invalid.
  function base64Decode(s) {
    let end = s.length;
    while (end > 0 && s[end - 1] === "=") end -= 1;
    const pad = s.length - end;
    if (pad > 2 || (pad > 0 && s.length % 4 !== 0) || end % 4 === 1) return null;
    const bytes = [];
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < end; i += 1) {
      const v = B64_INDEX[s.charCodeAt(i)];
      if (v === undefined) return null;
      buffer = (buffer << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 255);
        buffer &= (1 << bits) - 1;
      }
    }
    return bytes;
  }

  // Copy of parsed JSON: "__proto__" & co. are dropped and containers nested deeper than
  // MAX_DEPTH become null, so the result can be cloned, merged or stringified safely.
  function adopt(v, depth) {
    if (v === null || typeof v !== "object") return v;
    if (depth >= MAX_DEPTH) return null;
    if (Array.isArray(v)) return v.map((x) => adopt(x, depth + 1));
    const out = {};
    for (const key of Object.keys(v)) {
      if (!UNSAFE_KEYS.has(key)) out[key] = adopt(v[key], depth + 1);
    }
    return out;
  }

  // Object → base64url(UTF-8 JSON); "" when it cannot be serialised.
  function encodePayload(obj) {
    try {
      const json = JSON.stringify(obj);
      return typeof json === "string" ? base64UrlEncode(utf8Encode(json)) : "";
    } catch (err) {
      return "";
    }
  }

  // base64(url) string → plain object, or null (wrong type, too long, invalid base64/UTF-8/JSON).
  function decodePayload(str) {
    try {
      if (typeof str !== "string" || str.length > MAX_TEXT) return null;
      let s = str.trim();
      if (s.startsWith("#")) s = s.slice(1);
      if (s.startsWith("preis=")) s = s.slice(6);
      const bytes = s ? base64Decode(s) : null;
      const json = bytes ? utf8Decode(bytes) : null;
      if (!json) return null;
      const obj = adopt(JSON.parse(json), 0);
      return isObj(obj) ? obj : null;
    } catch (err) {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Bookmarklet
  // ---------------------------------------------------------------------------

  // Runs on the listing page in the user's browser and is serialised with Function.prototype.toString,
  // so it must not use anything from this module. It collects schema.org JSON-LD (vehicle keys only,
  // depth ≤ 4, ≤ 10 objects), the visible text, the page title and the URL, then opens the app with
  // "#preis=<base64url(JSON)>". The JSON-LD is left out when the hash would get longer than the app
  // reads (200'000 characters). No network requests and no injected scripts.
  function collectListing(app) {
    try {
      var types = /Car|Vehicle|Product|Offer|Motorcycle|MotorizedBicycle/;
      var topKeys = ("@type name brand manufacturer model offers price priceCurrency mileageFromOdometer dateVehicleFirstRegistered " +
        "productionDate vehicleModelDate fuelType vehicleEngine vehicleTransmission itemCondition").split(" ");
      var innerKeys = "@type name price priceCurrency itemCondition value unitCode unitText enginePower".split(" ");
      var ld = [];
      var copy = function (v, keys, depth) {
        if (typeof v === "string") return v.slice(0, 200);
        if (typeof v === "number" || typeof v === "boolean") return v;
        if (!v || typeof v !== "object" || depth > 4) return null;
        if (Array.isArray(v)) {
          return v.slice(0, 5).map(function (x) {
            return copy(x, innerKeys, depth + 1);
          });
        }
        var out = {};
        for (var i = 0; i < keys.length; i++) {
          if (Object.prototype.hasOwnProperty.call(v, keys[i])) out[keys[i]] = copy(v[keys[i]], innerKeys, depth + 1);
        }
        return out;
      };
      var visit = function (node, depth) {
        if (!node || typeof node !== "object" || depth > 4 || ld.length >= 10) return;
        if (Array.isArray(node)) {
          for (var i = 0; i < node.length && i < 50; i++) visit(node[i], depth + 1);
          return;
        }
        var type = node["@type"];
        if (types.test(Array.isArray(type) ? type.join(" ") : String(type || ""))) ld.push(copy(node, topKeys, 0));
        visit(node["@graph"], depth + 1);
        visit(node.itemOffered, depth + 1);
      };
      var scripts = document.querySelectorAll('script[type="application/ld+json"]');
      for (var i = 0; i < scripts.length; i++) {
        try {
          visit(JSON.parse(scripts[i].textContent), 0);
        } catch (e) {}
      }
      var lines = String((document.body && document.body.innerText) || "").split(/\r?\n/);
      var kept = [];
      for (var j = 0; j < lines.length; j++) {
        var line = lines[j].trim();
        if (line && line.length <= 120) kept.push(line);
      }
      var href = String(location.href);
      var payload = { v: 1, url: href.length <= 2000 ? href : "", title: String(document.title || "").slice(0, 200), ld: ld, text: kept.join("\n").slice(0, 12000) };
      var encode = function (data) {
        var json = JSON.stringify(data);
        var bin = "";
        if (typeof TextEncoder === "function") {
          var bytes = new TextEncoder().encode(json);
          for (var k = 0; k < bytes.length; k += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 8192));
        } else {
          bin = unescape(encodeURIComponent(json));
        }
        return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      };
      var b64 = encode(payload);
      if (b64.length > 190000) {
        payload.ld = [];
        b64 = encode(payload);
      }
      var target = app + "#preis=" + b64;
      var w = window.open(target, "_blank");
      if (!w) location.href = target;
    } catch (e) {
      alert("CARIFY: Inserat konnte nicht gelesen werden.");
    }
  }

  // "javascript:…" link for the bookmarks bar; "" unless the app runs on https.
  function bookmarklet(appUrl) {
    const app = safeUrl(appUrl).split("#")[0];
    if (!app) return "";
    return "javascript:" + encodeURIComponent("(" + collectListing.toString() + ")(" + JSON.stringify(app) + ")");
  }

  // ---------------------------------------------------------------------------
  // Link hints
  // ---------------------------------------------------------------------------

  const HINT_HOSTS = ["autoscout24.ch", "www.autoscout24.ch", "autolina.ch", "www.autolina.ch"];

  // Capitalised slug token; short tokens with a digit in upper case ("x5" → "X5").
  const capital = (t) => (t.length <= 3 && /\d/.test(t) ? t.toUpperCase() : t.charAt(0).toUpperCase() + t.slice(1));

  // "land-rover-defender-110" → { make: "Land Rover", model: "Defender 110" }; trailing listing ids dropped.
  function slugHint(segment) {
    const tokens = segment.split(/[-_]+/).filter(Boolean).slice(0, 12);
    for (let n = Math.min(3, tokens.length); n >= 1; n -= 1) {
      const brand = BRAND_SLUGS.get(tokens.slice(0, n).join("-"));
      if (!brand) continue;
      const rest = tokens.slice(n);
      while (rest.length && /^\d{5,}$/.test(rest[rest.length - 1])) rest.pop();
      const model = cut((brand.keep ? [brand.keep] : []).concat(rest.map(capital)).join(" "), 80).trim();
      return model ? { make: brand.name, model } : { make: brand.name };
    }
    return null;
  }

  // Decoded, lower-case path segment; spaces, control and invisible characters become "-".
  function decodeSegment(s) {
    let out = s;
    try {
      out = decodeURIComponent(s);
    } catch (err) {
      // keep the raw segment
    }
    return out.toLowerCase().replace(/[\s\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]+/gu, "-");
  }

  // Listing link → { host, make?, model? }. Make and model only for AutoScout24 / Autolina links;
  // invalid or non-https links → { host: "" }.
  function hintsFromUrl(url) {
    const u = safeUrl(url);
    const m = u ? /^https:\/\/([a-z0-9.-]+)(?::\d+)?([^?#]*)/i.exec(u) : null;
    if (!m) return { host: "" };
    const host = m[1].toLowerCase();
    if (!HINT_HOSTS.includes(host)) return { host };
    const segments = m[2].split("/").filter(Boolean).slice(-6);
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const hint = slugHint(decodeSegment(segments[i]));
      if (hint) return Object.assign({ host }, hint);
    }
    return { host };
  }

  return {
    PAYLOAD_VERSION,
    parseText,
    fromPayload,
    encodePayload,
    decodePayload,
    bookmarklet,
    hintsFromUrl,
    safeUrl,
    parseChf,
    parseKm,
    parseMonthYear,
    parsePower,
    parseFuel,
    parseGearbox,
    parseCondition,
  };
})();
