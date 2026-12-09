// CARIFY Offerten & Verträge – Inserat-Import for the Preisschätzung: reads a car listing
// (AutoScout24, Autolina) from pasted page text, from the bookmarklet payload in the URL hash
// ("#preis=<base64url(JSON)>") or from the listing link itself (hints only).
// The portals block server-side fetching, so the data is always read in the user's own browser.
// Pure functions without DOM access or dependencies (see test/listing.test.mjs).
// All input is untrusted: values are typed and length-limited, hidden characters are removed from
// every returned string, and nothing here throws.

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

  // C0 and C1 controls (but not tab, the line breaks, vertical tab, form feed and NEL, which split lines
  // or become spaces), format, bidi and other invisible characters (Unicode Cf and
  // Default_Ignorable_Code_Point) and lone surrogates: the characters safeUrl rejects in links.
  const HIDDEN = /[\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu;

  // Hidden characters removed, special spaces → " ", typographic apostrophes → "'".
  function clean(s) {
    return s
      .replace(HIDDEN, "")
      .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\t\v\f\u0085]/g, " ")
      .replace(/[‘’‛′´`]/g, "'");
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

  // The listing link as it may go into offers and the dealer text: safeUrl, never a #fragment. On
  // AutoScout24 and Autolina (with or without www) the listing id is in the path, so the whole query goes.
  // Other hosts keep their query without tracking, referral and session parameters (utm_*, fbclid, gclid,
  // mc_*, ref, sid, session or token names) and without ";jsessionid=…" in the path. The bookmarklet keeps
  // a copy of TRACKING_PARAM (collectListing).
  const PORTAL_HOSTS = new Set(["autoscout24.ch", "www.autoscout24.ch", "autolina.ch", "www.autolina.ch"]);
  const TRACKING_PARAM =
    /^(?:utm_|mc_)|^(?:fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|yclid|igshid|twclid|ttclid|_ga|_gl|_hsenc|_hsmi|mkt_tok|ref|ref_?src|referrer|referer|sid|ssid)$|sess|token|_sid$/;

  function paramName(pair) {
    const name = pair.split("=")[0];
    try {
      return decodeURIComponent(name.replace(/\+/g, " ")).toLowerCase();
    } catch (err) {
      return name.toLowerCase();
    }
  }

  function cleanListingUrl(v) {
    const u = safeUrl(v);
    const m = u ? /^https:\/\/([a-z0-9.-]+)(:\d+)?([^?#]*)(?:\?([^#]*))?/i.exec(u) : null;
    if (!m) return "";
    const host = m[1].toLowerCase();
    const path = m[3].replace(/;jsessionid=[^/;]*/gi, "");
    const kept = PORTAL_HOSTS.has(host) || !m[4] ? [] : m[4].split("&").filter((pair) => pair && !TRACKING_PARAM.test(paramName(pair)));
    return "https://" + host + (m[2] || "") + path + (kept.length ? "?" + kept.join("&") : "");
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
    return { word: low.slice(start, i), next: low[i], end: i };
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

  // The first few amounts next to CHF/Fr. on a line, from index `from` on.
  function currencyAmounts(low, from) {
    const out = [];
    if (!low.includes("chf") && !low.includes("fr")) return out;
    for (let i = from; i < low.length && out.length < 6; ) {
      if (!isDigit(low, i)) {
        i += 1;
        continue;
      }
      const t = readNumber(low, i);
      if (nearCurrency(low, t)) out.push(t);
      i = t.end;
    }
    return out;
  }

  const KM_UNITS = new Set(["km", "kilometer", "kilometre", "kilometres", "kilomètres", "chilometri"]);

  // A km unit right after the number, not "km/h". A written-out unit followed by a number is the next
  // label of a table row: in "2022 Kilometer 48'500" the 2022 is no mileage.
  function isKm(low, t) {
    const unit = unitAfter(low, t.end);
    if (!KM_UNITS.has(unit.word) || unit.next === "/") return false;
    return unit.word === "km" || !/^[\s:]{0,2}\d/.test(low.slice(unit.end, unit.end + 3));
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
    ["Abarth"], ["Aiways"], ["Aixam"], ["Alfa Romeo", "alfa", "alfa-romeo"], ["Alpina", "bmw alpina", "bmw-alpina"], ["Alpine"],
    ["Aston Martin", "aston-martin"], ["Audi"], ["Bentley"], ["BMW"], ["Bugatti"], ["Buick"], ["BYD"], ["Cadillac"], ["Caterham"],
    ["Chery"], ["Chevrolet"], ["Chrysler"], ["Citroën", "citroen"], ["Cupra"], ["Dacia"], ["Daewoo"], ["Daihatsu"], ["Dodge"],
    ["Dongfeng"], ["Donkervoort"], ["DS", "ds automobiles"], ["Ferrari"], ["Fiat"], ["Fisker"], ["Ford"], ["Genesis"], ["GMC"],
    ["GWM"], ["Honda"], ["Hongqi"], ["Hummer"], ["Hyundai"], ["Infiniti"], ["Ineos"], ["Isuzu"], ["Iveco"], ["Jaecoo"], ["Jaguar"],
    ["Jeep"], ["KGM", "kgm mobility"], ["Kia"], ["Koenigsegg"], ["Lada"], ["Lamborghini"], ["Lancia"], ["Land Rover", "land-rover"],
    ["Leapmotor"], ["Lexus"], ["Ligier"], ["Lincoln"], ["Lotus"], ["Lucid"], ["Lynk & Co", "lynk&co", "lynk co", "lynk-co"],
    ["Maserati"], ["Maxus"], ["Mazda"], ["McLaren"], ["Mercedes-Benz", "mercedes benz", "mercedes", "merc"], ["MG"], ["Microcar"],
    ["Microlino"], ["Mini"], ["Mitsubishi"], ["Morgan"], ["NIO"], ["Nissan"], ["Omoda"], ["Opel"], ["ORA", "gwm ora"], ["Pagani"],
    ["Peugeot"], ["Piaggio"], ["Polestar"], ["Porsche"], ["Ram"], ["Renault"], ["Rolls-Royce", "rolls royce"], ["Rover"], ["Saab"],
    ["Seat"], ["Seres"], ["Skoda", "škoda"], ["Smart"], ["SsangYong", "ssang yong"], ["Subaru"], ["Suzuki"], ["Tesla"], ["Toyota"],
    ["VinFast"], ["Volkswagen", "vw"], ["Volvo"], ["Voyah"], ["XPENG", "xpeng motors"], ["Zeekr"],
  ];
  // Aliases that stay part of the model name: "Range Rover Sport" is a Land Rover, "Maybach" a Mercedes-Benz.
  const KEEP_ALIASES = [
    ["range rover", "Land Rover", "Range Rover"],
    ["mercedes-maybach", "Mercedes-Benz", "Maybach"],
    ["maybach", "Mercedes-Benz", "Maybach"],
  ];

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

  // Dealer titles over 90 characters often carry an equipment list: "… S-tronic (CH) - Matrix LED, ACC,
  // AHK" is cut before the first separator. Shorter titles stay as they are; the title is at most 120
  // characters in the end.
  const TITLE_SEPARATORS = [" - ", " – ", " — ", " | ", ", ", " · ", " • ", " * "];

  function shortTitle(line) {
    if (line.length <= 90) return line;
    let at = -1;
    for (const sep of TITLE_SEPARATORS) {
      const i = line.indexOf(sep, 12);
      if (i >= 0 && (at < 0 || i < at)) at = i;
    }
    return at >= 0 ? line.slice(0, at).replace(/[\s,;:·|*–—-]+$/, "") : line;
  }

  // Brand lines that are no car title: badges and programs ("Mercedes-Benz Certified", "BMW Premium
  // Selection", "Audi Approved :plus"), finance partners and dealer names ("Audi Zentrum Muster AG").
  const BADGE_WORDS = new Set(
    (
      "premium certified approved selection selekt selected promise junge sterne das weltauto plus used car cars occasion occasions " +
      "occasionen gebrauchtwagen financial services service finance bank leasing versicherung partner händler haendler dealer garage " +
      "center centre zentrum store schweiz suisse svizzera switzerland"
    ).split(" ")
  );
  const LEGAL_FORMS = new Set(["ag", "gmbh", "sa", "sàrl", "sarl", "sagl", "srl", "ltd", "kg"]);

  // A brand-led line that names a car: { make, model, title } or null. Lines over 160 characters,
  // breadcrumbs ("Startseite › BMW › X3"), sentences and lines with only the brand are no title.
  function titleLine(line, low) {
    if (line.length > 160 || !BRAND_RE.test(low) || /›|»| > /.test(line) || /[a-zäöüéèà]{3}\. [A-ZÄÖÜÉ]/.test(line)) return null;
    const brand = brandOf(shortTitle(line));
    if (!brand || !brand.model) return null;
    const words = brand.model.toLowerCase().split(/[^a-zà-ÿ0-9]+/).filter(Boolean);
    if (!words.length || words.every((w) => BADGE_WORDS.has(w)) || LEGAL_FORMS.has(words[words.length - 1])) return null;
    return brand;
  }

  const titleKey = (brand) => brand.title.toLowerCase().replace(/[^a-z0-9à-ÿ]+/g, "");

  // ---------------------------------------------------------------------------
  // Text parser
  // ---------------------------------------------------------------------------
  //
  // 1. Lines: line breaks and table cells (copied with tabs) give one line each, and so does each fact of a
  //    line of key facts ("06.2021 · 41'200 km · 150 PS").
  // 2. Labels: "Label value", "Label: value" or the label alone with the value on the next line. Labels
  //    win over unlabelled values. A row that looks like a label but holds something else (mileage per
  //    year, charging power, a search range, a price with leasing or a trade-in bonus) gives nothing and
  //    keeps its value line from the fallbacks.
  // 3. Main region: the listing's own title and price box anchor it. It ends at the first block that
  //    looks like another listing card (a brand-led title with a price right below it) or at a "similar
  //    listings" heading followed by one; everything below belongs to other cars.
  // 4. Fallbacks: unlabelled values inside the main region only, never from a line that belongs to a
  //    label or sits right under a warranty, charging, inspection, leasing or new-price heading. The
  //    listing's own price box comes first.

  // Labels (lower case) per vehicle field.
  const LABELS = {
    firstReg: [
      "erstzulassung", "erste zulassung", "1. zulassung", "1.zulassung", "1. inverkehrsetzung", "1.inverkehrsetzung",
      "inverkehrsetzung", "1. inverkehrssetzung", "1.inverkehrssetzung", "inverkehrssetzung", "jahrgang",
      "mise en circulation", "1re mise en circulation", "1ère mise en circulation", "1ere mise en circulation",
      "première mise en circulation", "premiere mise en circulation", "première immatriculation", "premiere immatriculation",
      "1re immatriculation", "1ère immatriculation", "1ere immatriculation", "immatricolazione", "prima immatricolazione",
      "anno di immatricolazione", "first registration",
    ],
    km: ["kilometer", "kilometerstand", "km-stand", "laufleistung", "kilométrage", "kilometrage", "chilometraggio", "mileage"],
    ps: ["leistung", "motorleistung", "puissance", "potenza", "power"],
    fuel: ["treibstoff", "kraftstoff", "treibstoffart", "antriebsart", "motorart", "carburant", "carburante", "fuel", "fuel type"],
    newPrice: [
      "neupreis", "katalogpreis", "neuwagenpreis", "listenpreis", "listenpreis neu", "prix neuf", "prix à neuf", "prix du neuf",
      "prix catalogue", "prix de catalogue", "prezzo nuovo", "prezzo a nuovo", "prezzo da nuovo", "prezzo di listino", "prezzo listino",
      "prezzo di catalogo", "prezzo catalogo", "new price", "list price",
    ],
    price: ["preis", "verkaufspreis", "barzahlungspreis", "barpreis", "angebotspreis", "prix", "prix de vente", "prezzo", "prezzo di vendita", "price"],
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
  const DATA_FIELDS = new Set(["firstReg", "km", "ps", "fuel", "gearbox", "isNew", "price", "newPrice"]);
  // The rows of the listing's data section ("Fahrzeugdaten"), without the price rows.
  const ROW_FIELDS = new Set(["firstReg", "km", "ps", "fuel", "gearbox", "isNew"]);
  const dataRow = (lab) => !!lab && !lab.skip && ROW_FIELDS.has(lab.field);

  // Skip words match as words, never inside another word: "statt" is not in "Ausstattung", "ultim" not in
  // "Multimedia". A word counts where it begins a word or, as the head or tail of a German compound, where
  // it ends one ("Garantieverlängerung", "Werksgarantie"). "^" marks a word that must begin a word ("range"
  // is not in "Orange"), "=" one that must stand alone ("bis" is not in "Kombis"). Returns a regex source.
  function words(list) {
    return list
      .split(",")
      .map((w) => w.trim())
      .map((w) => {
        if (w[0] === "=") return `(?:^|[^a-zà-ÿ])(?:${w.slice(1)})(?![a-zà-ÿ])`;
        if (w[0] === "^") return `(?:^|[^a-zà-ÿ])(?:${w.slice(1)})`;
        return `(?:^|[^a-zà-ÿ])(?:${w})|(?:${w})(?![a-zà-ÿ])`;
      })
      .join("|");
  }

  // "Preis auf Anfrage": there is no price, and no fallback may invent one. A price row is "on request" only
  // when that is all it says; "Preis für Winterräder auf Anfrage" is about something else.
  const ON_REQUEST = /anfrage|vereinbarung|demande|requête|richiesta|request/;
  const ON_REQUEST_LINE = /^(?:auf anfrage|nach vereinbarung|sur demande|sur requête|su richiesta|on request)[.!]?$/;
  // A price row that names financing or a condition before its amount is no price of the listing ("Preis mit
  // Leasing", "Preis inkl. Eintauschprämie", "Prix avec reprise", "Prezzo con permuta"): the unlabelled price
  // box wins.
  const PRICE_CONDITION = new RegExp(
    words(
      "leasing, finanz, financ, kredit, crédit, credit, abzahl, raten, anzahlung, acompte, anticipo, eintausch, prämie, praemie, " +
        "rabatt, flotte, aktion, bonus, reprise, remise, permuta, rottamaz, sconto, ^prime"
    )
  );
  // Search-filter rows ("Erstzulassung ab", "Kilometer bis", "Preis max.") name a range, not a value.
  const RANGE =
    /^(?:ab|bis|von|vom|min|minimum|mindestens|max|maximum|maximal|höchstens|unter|über|dès|à partir de|jusqu'?(?:à|au)?|da|fino(?: a| al)?|a partire da|from|to|up to|until|under|over)(?![a-zà-ÿ])/;
  // Mileage rows of a leasing calculator ("Kilometer pro Jahr", "Kilométrage annuel") are no odometer.
  const PER_YEAR =
    /pro jahr|\/ ?jahr|jährl|im jahr|p\. ?a\.|annuel|par an(?![a-zà-ÿ])|\/ ?an(?![a-zà-ÿ])|annu[oa](?![a-zà-ÿ])|all'anno|l'anno|per year|\/ ?year|yearly|per annum|leasing/;
  // Charging, battery, system and tax power are no engine power.
  const POWER_SKIP = /lade|charg|ricaric|batter|akku|kwh|wallbox|fiscal|kapazit|capacit|system/;
  // What may follow a price label: an amount, VAT or currency words, an inclusion or exclusion note or
  // something in brackets ("Preis (CHF)", "Preis exkl. 8.1 % MwSt", "Prix HT", "Preis inkl.
  // Überführung"). "Preis Sonderausstattung", "Prix des options", "Preis gesenkt" or "Preis pro Monat"
  // are no price labels.
  const PRICE_QUALIFIER =
    /^(?:\(|\d|\+|(?:inkl|incl|inklusive|inclusive|including|exkl|excl|exklusive|exclusive|excluding|zzgl|zuzüglich|zuzueglich|ohne|mit|plus|avec|sans|hors|y compris|compris|con|senza|escl|esclusa|incluso|inclusa|iva|tva|mwst|mehrwertsteuer|ust|vat|ht|ttc|brutto|netto|chf|s?fr|in chf|en chf|in fr)(?![a-zà-ÿ]))/;
  const VAT_RATE = /\d{1,2}(?:[.,]\d{1,2})? ?%/g;
  const DASH_ONLY = /^(?:[-–—/]+|k\.? ?a\.?|n\.? ?a\.?|keine angabe|non disponible|non disponibile)$/;
  // A unit in a power label: "Leistung (kW)" ⏎ "169", "Leistung (PS) 230", "Leistung in kW: 169".
  const PS_UNIT = /^(?:\(\s?(kw|ps|ch|cv|hp|bhp)\s?\)|in (kw|ps|ch|cv|hp)(?![a-zà-ÿ])|(kw|ps|ch|cv|hp|bhp)(?![a-zà-ÿ]))[\s:]*/;
  // The options of a skipped mileage select, one per line ("5'000 km", "10'000 km", …).
  const KM_VALUE_LINE = /^\d[\d' .,]{0,9} ?km$/;

  // Words in front of the first amount that make a line no price line (fallback only).
  const FROM_WORD = "|(?:^|[^a-zà-ÿ])(?:ab|dès|da|from) "; // "Leasing ab CHF 389.–"
  const LEAD_SKIP = new RegExp(
    words(
      "neupreis, neuwagenpreis, katalogpreis, listenpreis, prix (?:à |du )?neuf, prix (?:de )?catalogue, " +
        "prezzo (?:di |a |da )?(?:listino|nuovo), prezzo (?:di )?catalogo, new price, list price, leasing, monat, ^mtl, mensualit, " +
        "^mois, ^mese, rat[ae], anzahlung, restwert, acompte, ^apport, anticipo, résiduelle, residuo, option, sonderausstattung, " +
        "zubehör, accessoir, accessori, versicherung, assurance, assicura, garantie, garanzia, warranty, steuer, gebühr, frais, spese, " +
        "bonus, prämie, praemie, rabatt, remise, sconto, marktwert, günstiger, finanz, financ, kredit, crédit, credit, eintausch, " +
        "reprise, permuta, rottamaz, flotte"
    ) + FROM_WORD
  );
  // The same for the value line of a price label: "Preis" ⏎ "Leasing ab CHF 389.–/Mt." is no price.
  const LABEL_LEAD_SKIP = new RegExp(
    words(
      "leasing, monat, ^mtl, mensualit, rat[ae], anzahlung, restwert, acompte, anticipo, option, sonderausstattung, neupreis, " +
        "katalogpreis, listenpreis"
    ) + FROM_WORD
  );
  // Words right before an amount that make it an old price, a new price or a saving: "statt CHF 45'600",
  // "Sie sparen CHF 8'700", "(Neupreis CHF 58'900)".
  const OLD_BEFORE = new RegExp(
    "(?:^|[^a-zà-ÿ])(?:statt|anstatt|vorher|bisher|früher|ursprünglich|alt|uvp|neupreis|katalogpreis|listenpreis|au lieu de|avant|" +
      "ancien prix|prix neuf|invece di|prima|instead of|was|previously|sparen|ersparnis|économisez|risparmi)[\\s:]{0,3}(?:chf|s?fr\\.?)? ?$"
  );
  // Right after an amount: a rate ("CHF 489.–/Mt.") or a difference ("CHF 2'300 günstiger") is no price.
  const AFTER_SKIP = new RegExp(
    "^(?:[.,]?[-–—]{1,2})? ?(?:/ ?(?:mt|mte|mtl|mon|monat|mois|mese|month|mo|m)(?![a-zà-ÿ])|(?:pro|im|je|per|par|au|al|a) " +
      "(?:monat|mois|mese|month)|monatlich|mensuel|mensile|mtl|günstiger|billiger|unter|weniger|moins cher|de moins|in meno|cheaper|less|rabatt|ersparnis)"
  );
  const AMOUNT_LINE = /^(?:(?:chf|s?fr\.?) ?)?\d/;
  const AMOUNT_ONLY = /^(?:(?:chf|s?fr\.?) ?)?\d[\d'., ]{0,12}(?:[.,]?[-–—]{1,2})?(?: ?(?:chf|s?fr\.?))?$/;

  // A value line right under one of these headings belongs to it, not to the listing's car. For the price:
  // headings that make the amount below them something else (a new price, a leasing, financing, insurance or
  // trade-in value, an option or package, a saving, an old price, a fee). Badges ("Garantie", "Preis
  // gesenkt") and headings that are a badge, a button or a tab ("Leasing möglich", "Versicherung berechnen",
  // "Leasing") also stand right above the listing's own price box: there they do not count (headedOff).
  const PRICE_HEAD = new RegExp(
    words(
      "neupreis, katalogpreis, neuwagenpreis, listenpreis, prix (?:à |du )?neuf, prix (?:de )?catalogue, " +
        "prezzo (?:di |a |da )?(?:listino|nuovo), prezzo (?:di )?catalogo, new price, list price, leasing, finanz, financ, kredit, " +
        "crédit, credit, anzahlung, restwert, rat[ae], monat, mensualit, acompte, ^apport, anticipo, résiduelle, residuo, eintausch, " +
        "prämie, praemie, rabatt, bonus, remise, reprise, sconto, permuta, rottamaz, option, sonderausstattung, zubehör, accessoir, " +
        "accessori, paket, package, pacchetto, ^pack, verlängerung, extension, estensione, prolongation, versicherung, assurance, " +
        "assicura, ersparnis, sparen, économ, risparm, =(?:an)?statt, au lieu, invece, vorher, bisher, steuer, gebühr, frais, spese"
    )
  );
  // A bare financing word is a tab or a link ("Übersicht", "Leasing", "Finanzierung") rather than a heading.
  const TAB_WORD = /^(?:leasing|finanzierung|financement|finanziamento|financing|kredit|crédit|credito|credit)$/;
  const PRICE_BADGE = new RegExp(
    words("garantie, garanzia, warranty, service, gesenkt, reduziert, baissé, ridotto, marktwert, marché, mercato")
  );
  // A heading with one of these words is a badge or a button: "Leasing möglich", "Leasing berechnen".
  const BADGE_NOTE = new RegExp(
    words(
      "möglich, moeglich, possible, possibile, disponible, disponibile, available, verfügbar, berechnen, rechner, calculer, " +
        "calcola, calculate, anfragen, inklusive, inklusiv, inclus, incluso, included"
    )
  );
  const PREV_SKIP = {
    price: new RegExp(PRICE_HEAD.source + "|" + PRICE_BADGE.source),
    km: new RegExp(
      words(
        "garantie, garanzia, guarantee, warranty, reichweite, ^range, autonomie, autonomia, wltp, service, wartung, intervall, " +
          "inspektion, zahnriemen, courroie, distribution, cinghia, tagliando, révision, revisione, laufzeit, =bis"
      ) +
        "|" +
        PER_YEAR.source
    ),
    firstReg: new RegExp(
      words(
        "garantie, garanzia, guarantee, warranty, mfk, expertis, service, wartung, gültig, valable, ^valid, =bis, jusqu, ^fino, " +
          "prochaine, nächste, letzte, dernière, derniere, ^ultim, ^prossim, collaudo, revisione, tagliando, controllo, inspektion, " +
          "prüfung, abgas, batterie, akku, verfügbar, lieferbar, available, disponib, inseriert, aktualisiert, ^publi, modelljahr, " +
          "année modèle, anno modello, model year"
      )
    ),
    ps: POWER_SKIP,
  };
  // Lines that are no source for an unlabelled value at all.
  const KM_SKIP = new RegExp(
    "km/h|/100|[a-zà-ÿ] 100 ?km|kwh|" +
      words("reichweite, ^range, autonomie, autonomia, wltp, =bis, garantie, garanzia, guarantee, warranty, service, wartung, intervall") +
      "|" +
      PER_YEAR.source
  );
  // "5 Jahre / 150'000 km", "24 Monate oder 50'000 km": a warranty or service limit, no mileage.
  const DURATION_KM = /\d ?(?:jahre?n?|monate?n?|mte?|ans?|mois|anni|anno|mesi|years?|months?)(?![a-zà-ÿ]).{0,24}km/;
  // Warranty, inspection, availability or posting dates are not the first registration.
  const REG_SKIP = new RegExp(
    words(
      "garantie, garanzia, guarantee, warranty, mfk, expertise, service, wartung, gültig, valable, ^valid, =bis, jusqu, ^fino, " +
        "prochaine, nächste, verfügbar, lieferbar, available, disponib, inseriert, aktualisiert, ^publi"
    )
  );
  const KEY_FACT = /(?:^|[^\d./])\d{1,2}[./](?:19|20)\d{2}(?!\d)|\d ?(?:km|ps|ch|cv|kw)(?![a-zà-ÿ])/;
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
  // Condition shown as a badge or chip: a whole line. Registered cars (demo, day registration) are used.
  // The short words ("Neu", "Nuovo") only count right at the title and price box (see condition()).
  const CONDITION_SHORT = new Map([["neu", true], ["neuf", true], ["neuve", true], ["nuovo", true], ["nuova", true], ["new", true]]);
  const CONDITION_LINES = new Map([
    ...["neuwagen", "neufahrzeug", "neues fahrzeug", "véhicule neuf", "voiture neuve", "veicolo nuovo", "auto nuova", "new car", "brand new"].map((w) => [w, true]),
    ...[
      "occasion", "gebraucht", "gebrauchtwagen", "gebrauchtfahrzeug", "vorführwagen", "vorführfahrzeug", "vorführmodell",
      "tageszulassung", "véhicule d'occasion", "voiture d'occasion", "véhicule de démonstration", "démonstration", "usato", "usata",
      "veicolo usato", "auto usata", "used", "used car", "pre-owned",
    ].map((w) => [w, false]),
  ]);
  // Chips copied without a space: "OccasionAb MFK", "NeuwagenSofort verfügbar".
  const CONDITION_GLUED = /^(Neuwagen|Neufahrzeug|Gebrauchtwagen|Occasion|Vorführwagen|Vorführfahrzeug|Tageszulassung|Usato|Nuovo|Neuf|Neu)(?=[A-ZÄÖÜÉ])/;
  // Category in a breadcrumb right above the title: "Accueil › Occasions › Volkswagen › Tiguan". As a whole
  // line it is a menu or dealer link ("Occasionen"), no badge.
  const CATEGORY = new Map([
    ["occasion", false], ["occasions", false], ["occasionen", false], ["gebrauchtwagen", false], ["tageszulassungen", false],
    ["vorführwagen", false], ["voitures d'occasion", false], ["véhicules d'occasion", false], ["occasioni", false], ["usato", false],
    ["auto usate", false], ["used cars", false], ["neuwagen", true], ["voitures neuves", true], ["véhicules neufs", true],
    ["auto nuove", true], ["new cars", true],
  ]);
  // Headings of "similar listings" blocks (at the start of a short line without digits).
  const SIMILAR = [
    "ähnliche fahrzeuge", "ähnliche inserate", "ähnliche angebote", "ähnliche autos", "vergleichbare fahrzeuge", "vergleichbare angebote",
    "vergleichbare inserate", "weitere fahrzeuge", "weitere angebote", "weitere inserate", "weitere autos", "mehr fahrzeuge",
    "mehr angebote", "mehr inserate", "mehr von", "andere fahrzeuge", "andere angebote", "alle fahrzeuge", "fahrzeuge dieses händlers",
    "fahrzeuge des händlers", "das könnte dich", "das könnte dir", "das könnte sie", "das könnte ihnen", "zuletzt angesehen",
    "kürzlich angesehen", "zuletzt besucht", "empfehlungen", "empfohlene fahrzeuge", "passende fahrzeuge", "auch interessant",
    "annonces similaires", "véhicules similaires", "voitures similaires", "offres similaires", "autres véhicules", "autres annonces",
    "autres offres", "plus de véhicules", "plus d'annonces", "vous aimerez", "vous pourriez", "récemment consultés", "vus récemment",
    "nos recommandations", "annunci simili", "veicoli simili", "auto simili", "offerte simili", "altri veicoli", "altri annunci",
    "altre offerte", "altre auto", "potrebbe interessarti", "potrebbero interessarti", "ti potrebbe", "visti di recente",
    "visti recentemente", "consigliati", "similar listings", "similar vehicles", "similar cars", "similar offers", "more vehicles",
    "more listings", "more from", "other vehicles", "other listings", "recently viewed", "you may also like", "you might also like",
    "recommended",
  ];
  const SIMILAR_RE = new RegExp("^(?:" + SIMILAR.map(escapeRe).join("|") + ")(?![a-zà-ÿ])");
  // A link or button, not a heading: "Ähnliche Fahrzeuge suchen", "Alle Fahrzeuge anzeigen".
  const HEADING_VERB = /suchen|anzeigen|ansehen|zeigen|entdecken|vergleichen|voir|afficher|découvrir|rechercher|vedi|mostra|scopri|cerca|show|see|view|search|browse/;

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

  // Key facts written on one line ("06.2021 · 41'200 km · 150 PS · Benzin · Automat", "Erstzulassung: 03.2022 |
  // Kilometer: 48'500 km | …", "•"): at least two of these separators. Titles and breadcrumbs stay whole.
  const CHIP_SEPARATOR = / [·|•] /;

  // Lines without hidden characters; a tab separates two cells of a copied table row, and a line of key facts
  // gives one line per fact. orig: the number of the source line (cell) of each line, the same for the facts
  // of one line.
  function toLines(text) {
    const lines = [];
    const orig = [];
    let source = 0;
    for (const raw of text.split(/\r\n|[\r\n\t\u0085\u2028\u2029]/)) {
      const piece = clean(raw);
      const line = (piece.includes("  ") ? piece.replace(/ {2,}/g, " ") : piece).trim();
      if (!line) continue;
      source += 1;
      const parts = line.includes(" ") ? line.split(CHIP_SEPARATOR) : [];
      if (parts.length < 3 || BRAND_RE.test(line.slice(0, 40).toLowerCase()) || /›|»| > /.test(line)) {
        lines.push(line);
        orig.push(source);
        continue;
      }
      for (const part of parts) {
        const fact = part.trim();
        if (!fact) continue;
        lines.push(fact);
        orig.push(source);
      }
    }
    return { lines, orig };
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

  // The listing's price on a line, as a token { value, start, end, prevEnd, nextStart } (positions in
  // `low`), or null. Only amounts next to CHF/Fr. from index `from` on count. Old prices, new prices and
  // savings ("statt CHF 45'600") are skipped; a struck-through old price copied in front of the current
  // one ("CHF 43'900.– CHF 41'900.–") gives way to the lower amount; a rate ("CHF 489.–/Mt.") or a
  // difference ("CHF 2'300 günstiger") is no price. `lead` rules out the whole line by the words in
  // front of its first amount.
  function priceIn(low, min, from, lead) {
    const all = currencyAmounts(low, from);
    const amounts = all.filter((t) => t.value >= min);
    if (!amounts.length || (lead && lead.test(low.slice(from, amounts[0].start)))) return null;
    const current = amounts.filter((t) => !OLD_BEFORE.test(low.slice(Math.max(from, t.start - 30), t.start)));
    let pick = current[0];
    if (!pick) return null;
    const next = current[1];
    if (next && next.value < pick.value && next.value >= pick.value / 2 && /^[\s.,–—-]{0,4}(?:(?:chf|s?fr\.?) ?)?$/.test(low.slice(pick.end, next.start))) {
      pick = next;
    }
    if (AFTER_SKIP.test(low.slice(pick.end, pick.end + 24))) return null;
    const at = all.indexOf(pick);
    return {
      value: pick.value,
      start: pick.start,
      end: pick.end,
      hasPrev: at > 0,
      prevEnd: at > 0 ? all[at - 1].end : from,
      nextStart: at + 1 < all.length ? all[at + 1].start : low.length,
    };
  }

  // A new price, as it stands: "Neupreis CHF 58'900.–" (the amount is no old price here).
  function newPriceIn(low, from) {
    const t = currencyAmounts(low, from)[0];
    return t && !AFTER_SKIP.test(low.slice(t.end, t.end + 24)) ? t : null;
  }

  // Label analysis of one line, or null when it is no label:
  // { field, rest, restLow, from, take: "same" | "next" | "none", skip, onRequest, unit }.
  // take: where the value stands (rest of the line, next line, nowhere). skip: a row of this field that
  // holds no value of the listing's car (per-year mileage, charging power, a search range, a price with
  // financing or a condition); it still owns its value line, so no fallback reads it.
  function readLabel(line, low) {
    const m = LABEL_RE.exec(low);
    if (!m) return null;
    const field = LABEL_FIELD.get(m[0]);
    const after = line.slice(m[0].length);
    let rest = after.replace(/^[\s:*]+/, "");
    let restLow = rest.toLowerCase();
    // "Model Y" is a name, "Modell: Y" a label
    if ((field === "make" || field === "model") && rest && !/^ ?:/.test(after)) return null;
    const lab = { field, rest, restLow, from: line.length - rest.length, take: "same", skip: false, onRequest: false, unit: "" };
    if (field === "price") {
      // "Preis auf Anfrage", "Preis (CHF): auf Anfrage"
      if (ON_REQUEST_LINE.test(restLow.replace(/^\([^)\d]{0,30}\)[\s:]*|\s*\([^)\d]{0,30}\)$/g, ""))) {
        lab.onRequest = true;
        lab.take = "none";
        return lab;
      }
      // Before the amount: "Preis mit Leasing CHF 29'400.–", "Prezzo con leasing" ⏎ amount, "Preis für
      // Winterräder auf Anfrage" (no value of its own). After it ("CHF 27'900.–, Eintausch möglich") it is a note.
      const noVat = restLow.replace(VAT_RATE, "");
      const head = noVat.replace(/\d[\s\S]*$/, "");
      if (ON_REQUEST.test(head) || PRICE_CONDITION.test(head)) {
        lab.skip = true;
        lab.take = ON_REQUEST.test(head) ? "none" : head !== noVat ? "same" : rest.length <= 40 ? "next" : "none";
        return lab;
      }
      if (rest && !PRICE_QUALIFIER.test(restLow)) return null;
    }
    if (NUMERIC.has(field) && RANGE.test(restLow) && !(field === "ps" && /^m(?:in|ax)/.test(restLow))) lab.skip = true;
    if (field === "km" && PER_YEAR.test(restLow)) lab.skip = true;
    if (field === "ps") {
      if (POWER_SKIP.test(low)) lab.skip = true;
      const u = PS_UNIT.exec(restLow);
      if (u) {
        lab.unit = (u[1] || u[2] || u[3]) === "kw" ? "kw" : "ps";
        rest = rest.slice(u[0].length);
        restLow = restLow.slice(u[0].length);
        Object.assign(lab, { rest, restLow, from: line.length - rest.length });
      }
    }
    if (DASH_ONLY.test(restLow)) lab.take = "none";
    else if (!rest || /^\([^)\d]{0,30}\)$/.test(rest)) lab.take = "next";
    else if (NUMERIC.has(field)) {
      const money = field === "price" || field === "newPrice";
      if (!/\d/.test(money ? restLow.replace(VAT_RATE, "") : restLow) && rest.length <= (money ? 40 : 30)) lab.take = "next";
    }
    return lab;
  }

  // Value of the label on line i: { value, at, tok?, onRequest? } or null (no value line).
  function labelValue(ctx, i) {
    const lab = ctx.labels[i];
    if (lab.take === "none") return null;
    let at = i;
    let from = lab.from;
    if (lab.take === "next") {
      if (i + 1 >= ctx.n || ctx.labels[i + 1]) return null;
      at = i + 1;
      from = 0;
    }
    const low = ctx.lows[at];
    const text = at === i ? lab.rest : ctx.lines[at];
    if (lab.field === "price") {
      const tok = priceIn(low, 0, from, at === i ? null : LABEL_LEAD_SKIP);
      if (tok) return { value: fin(tok.value), at, tok };
      if (currencyAmounts(low, from).length) return { value: null, at }; // amounts, but none is the price
      // a bare amount, the label names the currency: "Preis (CHF)" ⏎ "33'900.-"
      const bare = low.slice(from).replace(VAT_RATE, " ");
      const t = findNumber(bare, () => true);
      if (t && !AFTER_SKIP.test(bare.slice(t.end, t.end + 24))) return { value: fin(t.value), at };
      // "Preis" ⏎ "auf Anfrage", but not a button "Finanzierung anfragen"
      return { value: null, at, onRequest: ON_REQUEST_LINE.test(bare.trim()) };
    }
    if (lab.field === "newPrice") {
      const tok = newPriceIn(low, from);
      return { value: tok ? fin(tok.value) : parseChf(text), at };
    }
    if (lab.field === "ps" && lab.unit && !/[a-zà-ÿ]/.test(text.toLowerCase())) {
      return { value: parsePower(`${text} ${lab.unit === "kw" ? "kW" : "PS"}`), at };
    }
    return { value: parseField(lab.field, text), at };
  }

  // The text split into lines, with a label analysis per line and, for every value line, the index of
  // the label it belongs to (owner, -1 for none).
  function prepare(text) {
    const { lines, orig } = toLines(text);
    const n = lines.length;
    const lows = lines.map((line) => line.toLowerCase());
    const labels = lines.map((line, i) => readLabel(line, lows[i]));
    const owner = new Array(n).fill(-1);
    for (let i = 0; i + 1 < n; i += 1) {
      const lab = labels[i];
      if (!lab || lab.take !== "next" || labels[i + 1]) continue;
      owner[i + 1] = i;
      if (lab.skip && lab.field === "km") {
        for (let j = i + 2; j < n && j < i + 14 && !labels[j] && KM_VALUE_LINE.test(lows[j]); j += 1) owner[j] = i;
      }
      // "Prezzo con leasing" ⏎ "Info" ⏎ amount: a price row with a condition also owns an amount one line further
      if (lab.skip && lab.field === "price" && !/\d/.test(lows[i + 1]) && i + 2 < n && !labels[i + 2] && AMOUNT_LINE.test(lows[i + 2])) {
        owner[i + 2] = i;
      }
    }
    return { lines, lows, labels, owner, orig, n, titles: new Array(n), end: n, onRequest: false, onRequestAt: -1, newFromLabel: false };
  }

  function titleAt(ctx, i) {
    if (ctx.titles[i] === undefined) ctx.titles[i] = ctx.labels[i] ? null : titleLine(ctx.lines[i], ctx.lows[i]);
    return ctx.titles[i];
  }

  function firstTitle(ctx, end) {
    for (let i = 0; i < end; i += 1) if (titleAt(ctx, i)) return i;
    return -1;
  }

  // An amount at the start of a line that can be a listing price ("CHF 41'900.–", "41'900.– CHF").
  const amountLine = (low) => AMOUNT_LINE.test(low) && priceIn(low, 1000, 0, LEAD_SKIP) !== null;

  // Can line i-1 be a heading of line i? Not when either is a fact of a line of key facts.
  const underHeading = (ctx, i) => i > 0 && ctx.orig[i - 1] !== ctx.orig[i] && !(i > 1 && ctx.orig[i - 2] === ctx.orig[i - 1]);

  // A heading right above line i that makes its amount something else than the listing's price
  // ("Leasingpreis", "Anzahlung", "Garantieverlängerung", "statt"); a badge, a button or a tab ("Garantie",
  // "Leasing möglich", "Leasing") is none.
  function headedOff(ctx, i) {
    if (!underHeading(ctx, i)) return false;
    const prev = ctx.lows[i - 1];
    return prev.length <= 50 && !/\d/.test(prev) && PRICE_HEAD.test(prev) && !BADGE_NOTE.test(prev) && !TAB_WORD.test(prev);
  }

  // Price box on line j: 0 no, 1 a price, 2 "Preis auf Anfrage".
  function priceBox(ctx, j) {
    const lab = ctx.labels[j];
    if (lab) {
      if (lab.field !== "price" || lab.skip) return 0;
      if (lab.onRequest) return 2;
      const v = labelValue(ctx, j);
      if (v && v.onRequest) return 2;
      return v && v.value !== null && v.value >= 1000 ? 1 : 0;
    }
    if (ctx.owner[j] >= 0) return 0;
    if (ON_REQUEST_LINE.test(ctx.lows[j])) return 2;
    return amountLine(ctx.lows[j]) && !headedOff(ctx, j) ? 1 : 0;
  }

  // The amount of the price box on line j, or null.
  function boxPrice(ctx, j) {
    if (ctx.labels[j]) {
      const v = labelValue(ctx, j);
      return v ? v.value : null;
    }
    const t = priceIn(ctx.lows[j], 1000, 0, LEAD_SKIP);
    return t ? t.value : null;
  }

  // The nearest brand-led title at most 4 source lines above (dir -1) or below (dir 1) line j, or -1.
  function titleNear(ctx, j, dir) {
    for (let k = j + dir, steps = 0; k >= 0 && k < ctx.n && steps < 12 && Math.abs(ctx.orig[k] - ctx.orig[j]) <= 4; k += dir, steps += 1) {
      if (titleAt(ctx, k)) return k;
    }
    return -1;
  }

  // After the price box c, up to the next card or "similar listings" heading (at most 60 lines): does a
  // labelled data row of the listing follow? { data, card } (card: the title line of that next card or -1).
  function dataAfter(ctx, c) {
    const t = c.title >= 0 ? titleAt(ctx, c.title) : null;
    const key = t ? titleKey(t) : "";
    const price = c.request ? null : boxPrice(ctx, c.box);
    const start = Math.max(c.box, c.title) + 1;
    for (let k = start; k < ctx.n && k < start + 60; k += 1) {
      if (dataRow(ctx.labels[k])) return { data: true, card: -1 };
      if (headingAt(ctx, k, key)) break;
      if (cardAt(ctx, k, key, price)) return { data: false, card: k };
    }
    return { data: false, card: -1 };
  }

  const MAX_BOXES = 16;

  // The listing's own price box and its title: { box, title, request, other }. A box is a price line, a
  // price row or "Preis auf Anfrage", with a brand-led title at most 4 lines above or below it; a lone "Auf
  // Anfrage" line only counts right under a title. The first box wins, unless it is one of a strip of cards
  // above the listing (a sponsored car, "Zuletzt angesehen"): then the next box of a similar price wins, the
  // first one that is followed by the listing's labelled data rows. Boxes under a "similar listings" heading
  // after such rows are other cars. make (from the portal's page title or link) narrows the boxes to those
  // whose title names it; when no box names it and the first one names another make, there is no box:
  // other is true.
  function anchor(ctx, make) {
    const none = { box: -1, title: -1, request: false, other: false };
    const boxes = [];
    let data = false; // a labelled data row seen: the boxes under a "similar listings" heading after it are other cars
    for (let j = 0; j < ctx.n && boxes.length < MAX_BOXES; j += 1) {
      if (dataRow(ctx.labels[j])) data = true;
      else if (data && headingAt(ctx, j, "")) break;
      const kind = priceBox(ctx, j);
      if (!kind) continue;
      let title = titleNear(ctx, j, -1);
      if (title < 0 && kind === 2 && !ctx.labels[j]) continue;
      if (title < 0) title = titleNear(ctx, j, 1);
      boxes.push({ box: j, title, request: kind === 2, other: false });
    }
    if (!boxes.length) return none;
    let pool = boxes;
    if (make) {
      const named = boxes.filter((b) => b.title >= 0 && titleAt(ctx, b.title).make === make);
      if (named.length) pool = named;
      else if (boxes[0].title >= 0) return { ...none, other: true };
    }
    let c = pool[0];
    for (let step = 0; step < MAX_BOXES; step += 1) {
      const after = dataAfter(ctx, c);
      if (after.data) return c;
      const d = after.card >= 0 ? pool.find((b) => b.box > after.card && b.box <= after.card + 3) : undefined;
      const cp = c.request ? null : boxPrice(ctx, c.box);
      const dp = d && !d.request ? boxPrice(ctx, d.box) : null;
      if (!d || cp === null || dp === null || dp < cp / 2) break;
      c = d;
    }
    return pool[0];
  }

  // A brand-led title with a short price line at most 3 lines below it and no price label or other title in
  // between: another car. Not when the amount is the listing's own price (name and price repeated in the
  // description) or below a quarter of it (an option, a package, a warranty extension).
  function cardAt(ctx, k, mainKey, mainPrice) {
    const t = titleAt(ctx, k);
    if (!t || titleKey(t) === mainKey || currencyAmounts(ctx.lows[k], 0).length) return false;
    for (let j = k + 1; j < ctx.n && j <= k + 3; j += 1) {
      const lab = ctx.labels[j];
      if (lab && (lab.field === "price" || lab.field === "newPrice")) return false;
      if (lab) continue;
      if (titleAt(ctx, j)) return false;
      const low = ctx.lows[j];
      const tok = low.length <= 40 && AMOUNT_LINE.test(low) ? priceIn(low, 1000, 0, LEAD_SKIP) : null;
      if (tok) return !(mainPrice > 0 && (tok.value === mainPrice || tok.value < mainPrice / 4));
    }
    return false;
  }

  // A "similar listings" heading with another car right below it. In-page navigation and links
  // ("Ähnliche Fahrzeuge" above the data, "Weitere Fahrzeuge (124)", "Ähnliche Fahrzeuge suchen") are
  // no heading: they have a count or a verb, or the data rows follow.
  function headingAt(ctx, k, mainKey) {
    const low = ctx.lows[k];
    if (low.length > 60 || /\d/.test(low) || !SIMILAR_RE.test(low) || HEADING_VERB.test(low)) return false;
    for (let j = k + 1; j < ctx.n && j <= k + 4; j += 1) {
      if (ctx.labels[j]) return false;
      const t = titleAt(ctx, j);
      if (amountLine(ctx.lows[j]) || (t && titleKey(t) !== mainKey)) return true;
    }
    return false;
  }

  // A labelled data row of the listing within count lines from line from, before a "similar listings" heading.
  function dataWithin(ctx, from, count, mainKey) {
    for (let k = from; k < ctx.n && k < from + count; k += 1) {
      if (dataRow(ctx.labels[k])) return true;
      if (headingAt(ctx, k, mainKey)) return false;
    }
    return false;
  }

  // End of the main region (exclusive). It is only cut after the main data: the price box, or at least
  // two key facts (labelled rows, dates, km or power values) when there is no price box. Before the
  // listing's first labelled data row (in the description) an option or the repeated price is no card (see
  // cardAt), and a card only cuts when no such row follows within 40 lines: else it is something in the
  // description above the data section ("BMW M Sportpaket" ⏎ "CHF 4'500.–"). After that row every card cuts.
  function regionEnd(ctx, main) {
    const mainTitle = main.title >= 0 ? titleAt(ctx, main.title) : null;
    const mainKey = mainTitle ? titleKey(mainTitle) : "";
    const mainPrice = main.box >= 0 && !main.request ? boxPrice(ctx, main.box) : null;
    let anchored = main.box >= 0;
    let facts = 0;
    let data = false;
    for (let k = Math.max(main.box, main.title) + 1; k < ctx.n; k += 1) {
      if (anchored && headingAt(ctx, k, mainKey)) return k;
      if (anchored && cardAt(ctx, k, mainKey, data ? null : mainPrice) && (data || !dataWithin(ctx, k + 1, 40, mainKey))) return k;
      const lab = ctx.labels[k];
      if (dataRow(lab)) data = true;
      if (!anchored && (lab ? DATA_FIELDS.has(lab.field) : KEY_FACT.test(ctx.lows[k])) && (facts += 1) >= 2) anchored = true;
    }
    return ctx.n;
  }

  // First VAT marker of a text: true = excl. VAT, false = incl. VAT, null = none.
  function vatMark(low) {
    const m = low === undefined ? null : VAT_MARK.exec(low);
    return m ? m[1] !== undefined : null;
  }

  // VAT flag of the chosen price: a marker in its own part of the line (after the amount, then in front
  // of it), then on its label line, then a note directly above or below that has no amount of its own.
  // An "exkl." that belongs to another amount of the same line does not count: between two amounts,
  // text after a separator ("(", "/", "|", ";", "·", ",") belongs to the second one.
  const VAT_SEPARATOR = /[(/|;·,]/;

  function vatFor(ctx, labelAt, at, tok) {
    const low = ctx.lows[at];
    let mark = null;
    if (tok) {
      let after = low.slice(tok.end, tok.nextStart);
      const sep = tok.nextStart < low.length ? VAT_SEPARATOR.exec(after) : null;
      if (sep) after = after.slice(0, sep.index);
      let before = low.slice(tok.prevEnd, tok.start);
      if (tok.hasPrev) before = before.slice(Math.max(...[..."(/|;·,"].map((c) => before.lastIndexOf(c))) + 1);
      mark = vatMark(after);
      if (mark === null) mark = vatMark(before);
    } else {
      mark = vatMark(low);
    }
    if (mark === null && labelAt >= 0 && labelAt !== at) mark = vatMark(ctx.lows[labelAt]);
    if (mark !== null) return mark;
    const note = (i) => i >= 0 && i < ctx.n && !currencyAmounts(ctx.lows[i], 0).length && !titleAt(ctx, i);
    const above = labelAt >= 0 && labelAt !== at ? -1 : at - 1;
    if (note(above)) {
      const m = vatMark(ctx.lows[above]);
      if (m !== null) return m;
    }
    return note(at + 1) && vatMark(ctx.lows[at + 1]) === true;
  }

  // Labelled values inside the main region; the first plausible value per field wins, implausible ones
  // are noted in `dropped` and the search goes on.
  function labelled(ctx, dropped) {
    const hits = {};
    const onRequest = (i) => {
      ctx.onRequest = true;
      if (ctx.onRequestAt < 0) ctx.onRequestAt = i;
    };
    for (let i = 0; i < ctx.end; i += 1) {
      const lab = ctx.labels[i];
      if (!lab || lab.skip) continue;
      if (lab.onRequest) {
        onRequest(i);
        continue;
      }
      if (hits[lab.field] !== undefined) continue;
      const v = labelValue(ctx, i);
      if (!v) continue;
      if (v.onRequest) onRequest(i);
      if (v.value === null) continue;
      if (!plausibleValue(lab.field, v.value)) {
        dropped.add(lab.field);
        continue;
      }
      hits[lab.field] = v.value;
      if (lab.field === "price") hits.priceVatExcl = vatFor(ctx, i, v.at, v.tok || null);
      if (lab.field === "isNew" && v.value === true) ctx.newFromLabel = true;
    }
    return hits;
  }

  // A line that may hold an unlabelled value: no label, no label's value line, and not right under a
  // heading that makes it something else ("Werksgarantie" ⏎ "5 Jahre / 150'000 km"). A fact of a line of key
  // facts ("… · MFK") is no heading.
  function usable(ctx, i, prevSkip) {
    if (ctx.labels[i] || ctx.owner[i] >= 0) return false;
    if (!underHeading(ctx, i)) return true;
    const prev = ctx.lows[i - 1];
    return prev.length > 50 || /\d/.test(prev) || !prevSkip.test(prev);
  }

  // A note between an old and a new price: "-7 %", "Preis gesenkt", "Aktionspreis", "Sie sparen …", "Jetzt".
  const DROP_NOTE = /^[^a-zà-ÿ]*$|preis|prix|prezzo|price|aktion|promo|gesenkt|reduziert|baiss|ridott|sparen|économ|risparm|jetzt|maintenant|adesso|now(?![a-z])/;
  // A badge that announces a price drop: the price box below it shows the old price first.
  const DROP_BADGE = new RegExp(words("gesenkt, reduziert, preissenkung, baissé, ridotto, reduced, price drop"));

  // The price on line i (before end): { tok, at } or null. A price drop copied as two lines, the old price
  // first: the second, lower amount is the price. Up to `gap` lines may stand between them: notes about the
  // drop without a price or VAT note ("-7 %", "Sie sparen CHF 2'000.–"; after "inkl. MwSt." comes the price
  // excl. VAT), under a price-drop badge any such lines.
  function priceAt(ctx, i, end, gap, dropped) {
    const { lows } = ctx;
    const tok = priceIn(lows[i], 1000, 0, LEAD_SKIP);
    if (!tok) return null;
    for (let j = i + 1; j < end && j <= i + gap && AMOUNT_ONLY.test(lows[i]); j += 1) {
      if (AMOUNT_LINE.test(lows[j]) && usable(ctx, j, PREV_SKIP.price)) {
        const next = priceIn(lows[j], 1000, 0, LEAD_SKIP);
        if (next && next.value < tok.value && next.value >= tok.value / 2) return { tok: next, at: j };
      }
      const note = !ctx.labels[j] && !titleAt(ctx, j) && vatMark(lows[j]) === null && !priceIn(lows[j], 1000, 0, LEAD_SKIP);
      if (!note || !(dropped || DROP_NOTE.test(lows[j]))) break;
    }
    return { tok, at: i };
  }

  // Unlabelled values inside the main region, only for fields no label provided. The price: the listing's
  // own unlabelled price box first, whatever badge stands above it ("Garantie", "Versicherung berechnen") and
  // whatever "auf Anfrage" row follows it; then the other lines, unless the price is on request.
  function fallbacks(ctx, hits, main) {
    const { lows, end } = ctx;
    if (hits.price === undefined) {
      const own = main.box >= 0 && main.box < end && !main.request && !ctx.labels[main.box] && ctx.owner[main.box] < 0 ? main.box : -1;
      const dropped = own > 0 && underHeading(ctx, own) && DROP_BADGE.test(lows[own - 1]);
      let found = own >= 0 && !(ctx.onRequestAt >= 0 && ctx.onRequestAt < own) ? priceAt(ctx, own, end, dropped ? 3 : 2, dropped) : null;
      for (let i = 0; i < end && !found && !ctx.onRequest; i += 1) {
        if (usable(ctx, i, PREV_SKIP.price)) found = priceAt(ctx, i, end, 1);
      }
      if (found) {
        // a price row with a VAT note but without a value of its own right above the box is its label ("Preis
        // exkl. MwSt." ⏎ a button ⏎ the amount)
        let label = -1;
        for (let k = found.at - 1; k >= 0 && k >= found.at - 2 && label < 0; k -= 1) {
          const lab = ctx.labels[k];
          if (lab && lab.field === "price" && !lab.skip && !lab.onRequest && lab.take === "next" && vatMark(lows[k]) !== null) label = k;
        }
        hits.price = found.tok.value;
        hits.priceVatExcl = vatFor(ctx, label, found.at, found.tok);
      }
    }
    if (hits.km === undefined) {
      for (let i = 0; i < end; i += 1) {
        const low = lows[i];
        if (!/km|kilom|chilom/.test(low) || KM_SKIP.test(low) || DURATION_KM.test(low) || !usable(ctx, i, PREV_SKIP.km)) continue;
        const t = findNumber(low, (n) => isKm(low, n));
        if (t) {
          hits.km = Math.round(t.value);
          break;
        }
      }
    }
    // A new car has no first registration of its own (A3.10); dates on its page belong to other things.
    if (hits.firstReg === undefined && !ctx.newFromLabel) {
      for (let i = 0; i < end; i += 1) {
        const low = lows[i];
        const m = REG_SKIP.test(low) || !usable(ctx, i, PREV_SKIP.firstReg) ? null : MONTH_YEAR.exec(low);
        const reg = m && monthOf(m[2], m[1]);
        if (reg) {
          hits.firstReg = reg;
          break;
        }
      }
    }
    if (hits.ps === undefined) {
      const scan = (hint, accept, factor) => {
        for (let i = 0; i < end; i += 1) {
          const low = lows[i];
          if (!hint.test(low) || POWER_SKIP.test(low) || !usable(ctx, i, PREV_SKIP.ps)) continue;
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
      for (let i = 0; i < end; i += 1) {
        const low = lows[i];
        if (low.length > 40 || ctx.labels[i] || ctx.owner[i] >= 0 || !FUEL_HINT.test(low) || !/^[a-zà-ÿ()/,+ -]+$/.test(low)) continue;
        if (!low.split(/[\s()/,+-]+/).every((w) => !w || FUEL_WORDS.has(w))) continue;
        const fuel = parseFuel(low);
        if (fuel) {
          hits.fuel = fuel;
          break;
        }
      }
    }
    if (hits.gearbox === undefined) {
      for (let i = 0; i < end; i += 1) {
        if (ctx.owner[i] < 0 && GEARBOX_LINES.has(lows[i])) {
          hits.gearbox = parseGearbox(lows[i]);
          break;
        }
      }
    }
  }

  // A car that may be new: no first registration over 6 months ago and at most 1'000 km (as far as known).
  function looksNew(hits) {
    if (hits.km !== undefined && hits.km > 1000) return false;
    if (hits.firstReg === undefined) return true;
    const now = new Date();
    const months = now.getFullYear() * 12 + now.getMonth() + 1 - (Number(hits.firstReg.slice(0, 4)) * 12 + Number(hits.firstReg.slice(5, 7)));
    return months <= 6;
  }

  // Registered cars that the portals also list under new cars ("Startseite › Neuwagen" for a day registration).
  const REGISTERED = /tageszulassung|vorführ|démonstration|demonstration|dimostra/;

  // Condition when no Zustand row gives it. A Zustand row whose value stands a line further down ("Zustand" ⏎
  // "Info" ⏎ "Occasion") still counts. Then the category of a breadcrumb right above the title, which only a
  // day-registration or demo badge overrides. Then badges and chips from 3 lines above the title to the
  // listing's first labelled data row (lines before that – the portal's menu – and the description below
  // never count). A "new" badge only counts for a car that may be new, the short words ("Neu", "Nuovo") only
  // right at the title and price box: on a used car they mark a new listing. Badges and links that
  // contradict each other (a dealer's links "Neuwagen", "Occasionen") give nothing.
  function condition(ctx, main, hits) {
    const top = main.title >= 0 ? main.title : main.box;
    if (hits.isNew !== undefined || top < 0) return;
    const row = ctx.labels.findIndex((lab, i) => i < ctx.end && lab !== null && lab.field === "isNew" && !lab.skip);
    for (let i = row + 1; row >= 0 && i < ctx.end && ctx.orig[i] <= ctx.orig[row] + 3 && !dataRow(ctx.labels[i]); i += 1) {
      const v = ctx.labels[i] ? undefined : CONDITION_LINES.get(ctx.lows[i].replace(/[.!:]+$/, ""));
      if (v !== undefined) {
        hits.isNew = v;
        return;
      }
    }
    // 3 source lines above the title (a line of key facts counts once)
    let from = top;
    while (from > 0 && ctx.orig[top] - ctx.orig[from - 1] <= 3) from -= 1;
    let crumb;
    for (let i = from; i < top && crumb === undefined; i += 1) {
      if (!/›|»| > /.test(ctx.lines[i])) continue;
      for (const part of ctx.lows[i].split(/[›»>]/)) if (crumb === undefined) crumb = CATEGORY.get(part.trim());
    }
    const near = ctx.orig[Math.max(main.title, main.box)] + 3;
    const fresh = looksNew(hits);
    const seen = new Set(); // condition values of badges and links
    let badge;
    let badgeWord = "";
    for (let i = from; i < ctx.end; i += 1) {
      if (i > top && dataRow(ctx.labels[i])) break;
      if (ctx.labels[i] || ctx.owner[i] >= 0) continue;
      const low = ctx.lows[i].replace(/[.!:]+$/, "");
      const glued = CONDITION_GLUED.exec(ctx.lines[i]);
      const word = CONDITION_LINES.has(low) || CONDITION_SHORT.has(low) || !glued ? low : glued[1].toLowerCase();
      let v = CONDITION_LINES.get(word);
      if (v === undefined && ctx.orig[i] <= near) v = CONDITION_SHORT.get(word);
      if (v === true && !fresh) v = undefined;
      if (v !== undefined) {
        if (badge === undefined) {
          badge = v;
          badgeWord = word;
        }
        seen.add(v);
      } else if (CATEGORY.has(low)) seen.add(CATEGORY.get(low));
    }
    if (crumb !== undefined) hits.isNew = crumb && !(badge === false && REGISTERED.test(badgeWord));
    else if (badge !== undefined && seen.size === 1) hits.isNew = badge;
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

  // Title: the main title (see anchor), else the first brand-led title of the main region; a line with
  // only the brand counts last.
  function titleFrom(ctx, main, hits) {
    const named = main.title >= 0 ? titleAt(ctx, main.title) : null;
    let bare = null;
    for (let i = 0; i < ctx.end && !named && !bare; i += 1) {
      if (ctx.lines[i].length > 90 || ctx.labels[i] || !BRAND_RE.test(ctx.lows[i])) continue;
      const brand = brandOf(ctx.lines[i]);
      if (brand && !brand.model) bare = brand;
    }
    const brand = named || bare;
    if (hits.make === undefined && brand) hits.make = brand.make;
    if (hits.model === undefined && named) hits.model = named.model;
    if (named) hits.title = named.title;
    else if (hits.make !== undefined) hits.title = cut(hits.model !== undefined ? `${hits.make} ${hits.model}` : hits.make, 120);
  }

  // Pasted text → { hits, warns, titleAnchored, other } (titleAnchored: the title stands at the price box;
  // other: every price box with a title is another make's than `make`, see anchor()).
  function extract(text, make) {
    const warns = [];
    let input = text;
    if (input.length > MAX_TEXT) {
      input = cut(input, MAX_TEXT);
      warns.push(warning("textTruncated"));
    }
    const ctx = prepare(input);
    const main = anchor(ctx, make);
    const anchored = main.title >= 0;
    ctx.end = regionEnd(ctx, main);
    if (main.title < 0 && !main.other) main.title = firstTitle(ctx, ctx.end);
    ctx.onRequest = main.request;
    const dropped = new Set();
    const hits = labelled(ctx, dropped);
    fallbacks(ctx, hits, main);
    condition(ctx, main, hits);
    plausible(hits, warns, dropped);
    titleFrom(ctx, main, hits);
    return { hits, warns, titleAnchored: anchored, other: main.other };
  }

  // VAT markers; the first one counts. Group 1 = excl. VAT, else incl. VAT, so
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
  // Warnings only for fields that stayed empty, each code once. Strings carry no hidden characters.
  function result(hits, warns, url) {
    const vehicle = emptyVehicle();
    const found = [];
    for (const field of FIELDS) {
      let v = field === "priceVatExcl" ? (found.includes("price") ? hits.priceVatExcl === true : undefined) : hits[field];
      if (typeof v === "string") v = v.replace(HIDDEN, "").trim();
      if (v === undefined || v === null || v === "") continue;
      vehicle[field] = v;
      found.push(field);
    }
    vehicle.url = cleanListingUrl(url);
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

  const VEHICLE_TYPE = /(?:^|[\s/:])(?:Car|Vehicle|BusOrCoach|Motorcycle|MotorizedBicycle)(?=$|\s)/;
  const PRODUCT_TYPE = /(?:^|[\s/:])(?:Product|IndividualProduct|ProductModel|SomeProducts)(?=$|\s)/;
  const OFFER_TYPE = /(?:^|[\s/:])(?:Offer|AggregateOffer)(?=$|\s)/;

  function ldType(o) {
    const t = o["@type"];
    if (typeof t === "string") return t.slice(0, 100);
    return Array.isArray(t) ? t.slice(0, 5).filter((x) => typeof x === "string").join(" ").slice(0, 200) : "";
  }

  // Plain objects from ld (arrays, "@graph", "mainEntity" and "itemOffered" flattened), at most 10, limited
  // depth: [{ o, type, offer }], offer = the Offer that offers this object (itemOffered) or null.
  function ldItems(ld) {
    const out = [];
    const visit = (node, depth, offer) => {
      if (out.length >= 10 || depth > 3) return;
      if (Array.isArray(node)) {
        for (const item of node.slice(0, 20)) visit(item, depth + 1, offer);
      } else if (isObj(node)) {
        const type = ldType(node);
        out.push({ o: node, type, offer });
        visit(node["@graph"], depth + 1, null);
        visit(node.mainEntity, depth + 1, null);
        visit(node.itemOffered, depth + 1, OFFER_TYPE.test(type) ? node : null);
      }
    };
    visit(ld, 0, null);
    return out;
  }

  // JSON-LD inside a script tag is not entity-decoded: "LYNK &amp; CO", "&#8211;", "&quot;".
  const ENTITY = /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|quot|apos|lt|gt|nbsp));/gi;
  const NAMED_ENTITIES = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };

  function decodeEntities(s) {
    if (!s.includes("&")) return s;
    return s.replace(ENTITY, (m, dec, hex, name) => {
      if (name) return NAMED_ENTITIES[name.toLowerCase()];
      const cp = dec ? Number(dec) : parseInt(hex, 16);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : "";
    });
  }

  // A JSON-LD string: entities decoded, then cleaned like any other text.
  const ldString = (v, max) => (typeof v === "string" ? shortText(decodeEntities(cut(v, max * 8 + 50)), max) : "");

  // Text of a JSON-LD value: a string, the name of an object, or the first of a list of either.
  function ldText(v, max) {
    const x = first(v);
    return ldString(isObj(x) ? x.name : x, max);
  }

  function ldMake(v) {
    const name = ldText(v, 60);
    if (!name) return "";
    const brand = brandOf(name);
    return brand ? brand.make : cut(name, 40).trim();
  }

  // schema.org URL or word: "https://schema.org/UsedCondition", "NewCondition", "Occasion", "used".
  function ldCondition(v) {
    const s = ldString(first(v), 100).toLowerCase();
    if (!s) return null;
    if (s.includes("newcondition")) return true;
    if (/usedcondition|refurbishedcondition|damagedcondition/.test(s)) return false;
    return parseCondition(s);
  }

  const chfOrNone = (cur) => cur === undefined || cur === null || cur === "" || (typeof cur === "string" && cur.trim().toUpperCase() === "CHF");

  // Price of an Offer or AggregateOffer (price, lowPrice when it equals highPrice, priceSpecification.price),
  // only in CHF or without currency: { price, vatExcl } (vatExcl from valueAddedTaxIncluded, or undefined).
  // A price of 0 means "on request".
  function offerPrice(offer) {
    if (!isObj(offer) || !chfOrNone(offer.priceCurrency)) return null;
    const vatOf = (o, fallback) => (typeof o.valueAddedTaxIncluded === "boolean" ? !o.valueAddedTaxIncluded : fallback);
    const specs = list(offer.priceSpecification).filter((s) => isObj(s) && chfOrNone(s.priceCurrency === undefined ? offer.priceCurrency : s.priceCurrency));
    let price = num(offer.price);
    if (price === null) {
      const low = num(offer.lowPrice);
      const high = num(offer.highPrice);
      if (low !== null && (high === null || high === low)) price = low;
    }
    if (price) {
      // the flag may sit on a priceSpecification of the same amount
      const spec = specs.find((s) => num(s.price) === null || num(s.price) === price);
      return { price, vatExcl: vatOf(offer, spec ? vatOf(spec, undefined) : undefined) };
    }
    for (const spec of specs) {
      const p = num(spec.price);
      if (p) return { price: p, vatExcl: vatOf(spec, vatOf(offer, undefined)) };
    }
    return null;
  }

  // mileageFromOdometer: a number, "48'500 km", or { value, unitCode KMT/KM or unitText "km" }.
  function ldKm(v) {
    let value = v;
    if (isObj(v)) {
      const unit = (ldString(v.unitCode, 20) || ldString(v.unitText, 20)).toUpperCase();
      if (unit && unit !== "KMT" && unit !== "KM") return null;
      value = v.value;
    }
    if (typeof value === "string") {
      const s = ldString(value, 40).toLowerCase();
      return /mi(?![a-zà-ÿ])|mile|meile/.test(s) ? null : parseKm(s);
    }
    const km = num(value);
    return km === null ? null : fin(Math.round(km));
  }

  // vehicleEngine(.enginePower): PS/HP/BHP/N12 as is, kW converted, a text such as "190 PS" parsed;
  // PS wins over kW, both over text.
  const PS_CODES = new Set(["BHP", "HP", "PS", "N12"]);
  const KW_CODES = new Set(["KWT", "KW"]);

  function ldPower(engine) {
    let kw = null;
    let text = null;
    for (const e of list(engine)) {
      if (!isObj(e)) continue;
      for (const p of list(e.enginePower)) {
        if (typeof p === "string") {
          if (text === null) text = parsePower(ldString(p, 60));
          continue;
        }
        if (!isObj(p)) continue;
        const unit = (ldString(p.unitCode, 20) || ldString(p.unitText, 20)).toUpperCase();
        const value = num(p.value);
        if (value !== null) {
          if (PS_CODES.has(unit)) return fin(Math.round(value));
          if (KW_CODES.has(unit) && kw === null) kw = fin(Math.round(value * KW_TO_PS));
        } else if (typeof p.value === "string" && text === null) {
          const s = ldString(p.value, 60);
          if (/[a-zà-ÿ]/i.test(s)) text = parsePower(s); // "140 kW"; a bare number without unit stays open
        }
      }
    }
    return kw !== null ? kw : text;
  }

  // fuelType: a string, an object or a list. Electric plus petrol or diesel in a list is a hybrid, as
  // parseFuel("Elektro/Benzin"); such a guess gives way to a hybrid or plug-in hybrid in the page text.
  function ldFuel(v) {
    const fuels = (Array.isArray(v) ? v.slice(0, 3) : [v]).map((x) => parseFuel(ldString(isObj(x) ? x.name : x, 100))).filter(Boolean);
    if (fuels.length < 2) return fuels.length ? { fuel: fuels[0], guess: false } : null;
    if (fuels.includes("phev")) return { fuel: "phev", guess: false };
    if (fuels.includes("electric") && (fuels.includes("petrol") || fuels.includes("diesel"))) return { fuel: "hybrid", guess: true };
    return { fuel: fuels.includes("hybrid") ? "hybrid" : fuels[0], guess: true };
  }

  // Fields of one JSON-LD object (and of the Offer that offers it) into ld; the first plausible value per
  // field wins.
  function readObject(item, ld, dropped) {
    const o = item.o;
    const set = (field, value) => {
      if (ld[field] !== undefined || value === null || value === undefined || value === "") return false;
      if (plausibleValue(field, value)) {
        ld[field] = value;
        return true;
      }
      dropped.add(field);
      return false;
    };
    const offers = list(o.offers).filter(isObj);
    if (item.offer) offers.push(item.offer);
    for (const offer of offers) {
      const p = offerPrice(offer);
      if (p && set("price", p.price) && p.vatExcl !== undefined) ld.priceVatExcl = p.vatExcl;
    }
    let isNew = ldCondition(o.itemCondition);
    for (const offer of offers) if (isNew === null) isNew = ldCondition(offer.itemCondition);
    set("isNew", isNew);
    set("name", ldString(o.name, 200));
    set("make", ldMake(o.brand) || ldMake(o.manufacturer));
    set("model", ldText(o.model, 80));
    set("km", ldKm(o.mileageFromOdometer));
    set("firstReg", parseMonthYear(ldText(o.dateVehicleFirstRegistered, 40)));
    const fuel = ldFuel(o.fuelType);
    if (fuel && set("fuel", fuel.fuel)) ld.fuelGuess = fuel.guess;
    set("gearbox", parseGearbox(ldText(o.vehicleTransmission, 100)));
    set("ps", ldPower(o.vehicleEngine));
  }

  const tokens = (s) => s.toLowerCase().split(/[^a-z0-9à-ÿ]+/).filter((t) => t.length > 1);
  const nameKey = (s) => s.toLowerCase().replace(/[^a-z0-9à-ÿ]+/g, "");

  // The listing's car from JSON-LD: a Car/Vehicle object (a Product only when there is none) that best
  // matches the page title and the link; standalone Offers and other cars (a sponsored Product, a
  // carousel) are not read. Objects without a name or with the same name fill its gaps.
  function readLd(root, pageTitle, hint, dropped) {
    const ld = {};
    const items = ldItems(root);
    let pool = items.filter((it) => VEHICLE_TYPE.test(it.type));
    if (!pool.length) pool = items.filter((it) => PRODUCT_TYPE.test(it.type));
    if (!pool.length) return ld;
    const ref = new Set(tokens(`${pageTitle} ${hint.make || ""} ${hint.model || ""}`));
    let main = pool[0];
    let best = -1;
    for (const it of pool) {
      const score = tokens(ldString(it.o.name, 200)).filter((t) => ref.has(t)).length;
      if (score > best) {
        best = score;
        main = it;
      }
    }
    readObject(main, ld, dropped);
    const key = nameKey(ldString(main.o.name, 200));
    for (const it of pool) {
      if (it === main) continue;
      const other = nameKey(ldString(it.o.name, 200));
      if (!other || (key && (other.startsWith(key) || key.startsWith(other)))) readObject(it, ld, dropped);
    }
    return ld;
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
      const url = cleanListingUrl(obj.url);
      const pageTitle = cleanTitle(obj.title);
      const pageBrand = pageTitle ? brandOf(shortTitle(pageTitle)) : null;
      const hint = hintsFromUrl(url);
      const dropped = new Set();
      const ld = readLd(obj.ld, pageTitle, hint, dropped);
      const warns = [];
      plausible(ld, warns, dropped);
      // On the portals the link and the page title name the listing's make, so a price box of another make
      // (a sponsored car or a "recently viewed" strip above the listing) is not the listing's. Without a box
      // of that make, the text's title and price are another car's: the page title counts, the price stays
      // empty. Elsewhere the page title may be a dealer's name.
      const portal = HINT_HOSTS.includes(hint.host);
      const listingMake = portal ? hint.make || (pageBrand && pageBrand.make) || "" : "";
      const fromText = typeof obj.text === "string" ? extract(obj.text, listingMake) : { hits: {}, warns: [], titleAnchored: false, other: false };
      const t = fromText.hits;
      if (fromText.other) for (const field of ["title", "make", "model", "price", "priceVatExcl"]) delete t[field];
      const nameBrand = ld.name ? brandOf(shortTitle(ld.name)) : null;
      const pick = (...values) => values.find((v) => v) || "";
      const make = pick(ld.make, nameBrand && nameBrand.make, t.make, pageBrand && pageBrand.make, hint.make);
      const model = pick(ld.model, nameBrand && nameBrand.model, t.model, pageBrand && pageBrand.model, hint.model);
      let title = "";
      if (nameBrand) title = nameBrand.title;
      else if (ld.name) title = make && !ld.name.toLowerCase().startsWith(make.toLowerCase()) ? `${make} ${ld.name}` : ld.name;
      else {
        // the text title only comes first when it stands at the price box; else it may be an equipment line
        const page = pageBrand && pageBrand.title;
        const text = fromText.titleAnchored ? [t.title, page] : [page, t.title];
        title = pick(...text, pageTitle, make && model ? `${make} ${model}` : make);
      }
      const hits = { title: cut(title, 120).trim(), make, model };
      for (const field of ["isNew", "firstReg", "km", "ps", "fuel", "gearbox", "price", "newPrice"]) {
        hits[field] = ld[field] !== undefined ? ld[field] : t[field];
      }
      // A JSON-LD fuel gives way to a more specific one in the text ("Elektro" vs. "Plug-in-Hybrid").
      const specific = { phev: 2, hybrid: 1 };
      if (ld.fuel !== undefined && t.fuel !== undefined && (specific[t.fuel] || 0) > (ld.fuelGuess ? 0 : specific[ld.fuel] || 0)) hits.fuel = t.fuel;
      // An "exkl. MwSt" in the text only counts for the price it belongs to; JSON-LD's own
      // valueAddedTaxIncluded counts for its price.
      if (ld.price !== undefined && ld.priceVatExcl !== undefined) hits.priceVatExcl = ld.priceVatExcl;
      else hits.priceVatExcl = t.price !== undefined && t.price === hits.price ? t.priceVatExcl : false;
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
  // so it must not use anything from this module (and comments inside it make the link longer). On a page
  // that is not on AutoScout24 or Autolina it asks first. It collects schema.org JSON-LD (vehicle keys only,
  // depth ≤ 4, ≤ 10 objects), the visible text, the page title and the URL, then opens the app with
  // "#preis=<base64url(JSON)>": all of it stays in the browser history with the link. So it leaves out
  // - text lines with an e-mail address (also "name (at) domain") or a phone number in Swiss (044 123 45 67,
  //   0800 123 456, 0800 12 34 56) or international (+41 44 123 45 67, 0041 …, +49 (0)89 …) format, seller
  //   and account lines ("Privatverkäufer …", "Angemeldet als …"; after the bare word also a name on the
  //   next line: "Privatverkäufer" ⏎ "Max Muster"), street addresses ("Musterweg 7, 9999 Testhausen", "Rue de
  //   l'Exemple 5", "Via Esempio 3") and postcode lines ("9999 Testhausen");
  // - a page title with an e-mail address or a phone number (a webmail page);
  // - the URL's #fragment; on the two portals the whole query, elsewhere tracking, session and token
  //   parameters (a copy of TRACKING_PARAM) and parameters that hold contact data.
  // The JSON-LD is left out when the hash would get longer than the app reads (200'000 characters). No
  // network requests and no injected scripts.
  function collectListing(app) {
    try {
      var portal = /(^|\.)(autoscout24|autolina)\.ch$/.test(String(location.hostname || "").toLowerCase());
      if (!portal && !confirm("Das ist kein Inserat von AutoScout24 oder Autolina. Trotzdem in der CARIFY-App öffnen?")) return;
      var types = /Car|Vehicle|Product|Offer|Motorcycle|MotorizedBicycle/;
      var topKeys = ("@type name brand manufacturer model offers price lowPrice highPrice priceCurrency priceSpecification " +
        "valueAddedTaxIncluded mileageFromOdometer dateVehicleFirstRegistered productionDate vehicleModelDate fuelType vehicleEngine " +
        "vehicleTransmission itemCondition").split(" ");
      var innerKeys = ("@type name price lowPrice highPrice priceCurrency priceSpecification valueAddedTaxIncluded itemCondition " +
        "value unitCode unitText enginePower").split(" ");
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
      // An object offered by an Offer ("itemOffered") gets that Offer as its "offers", so the price stays
      // with its car.
      var visit = function (node, depth, offer) {
        if (!node || typeof node !== "object" || depth > 4 || ld.length >= 10) return;
        if (Array.isArray(node)) {
          for (var i = 0; i < node.length && i < 50; i++) visit(node[i], depth + 1, offer);
          return;
        }
        var type = node["@type"];
        type = Array.isArray(type) ? type.join(" ") : String(type || "");
        if (types.test(type)) {
          var item = copy(node, topKeys, 0);
          if (offer && !item.offers) item.offers = offer;
          ld.push(item);
        }
        visit(node["@graph"], depth + 1, null);
        visit(node.mainEntity, depth + 1, null);
        visit(node.itemOffered, depth + 1, /Offer/.test(type) ? copy(node, innerKeys, 1) : null);
      };
      var scripts = document.querySelectorAll('script[type="application/ld+json"]');
      for (var i = 0; i < scripts.length; i++) {
        try {
          visit(JSON.parse(scripts[i].textContent), 0, null);
        } catch (e) {}
      }
      // contact and personal data stay on the page (see above)
      var contact = /@|[(\[{] ?(?:at|ät) ?[)\]}]|(?:\+|\b00)[1-9]\d{0,2}[\s.\/-]{0,3}(?:\(0\)[\s.\/-]{0,3})?\d(?:[\s.\/-]{0,2}\d){6,12}|\b0\d{2}[\s.\/-]{0,3}\d{3}[\s.\/-]{0,3}\d{2}[\s.\/-]{0,3}\d{2}(?!\d)|\b0[89]\d{2}[\s.\/-]{0,3}(?:\d{3}[\s.\/-]{0,3}\d{3}|\d{2}[\s.\/-]{0,3}\d{2}[\s.\/-]{0,3}\d{2})(?!\d)/i;
      var person = /^(?:privat(?:verkäufer|anbieter|person)(?:in)?|verkäufer(?:in)?|anbieter(?:in)?|ansprechpartner(?:in)?|kontaktperson|angemeldet(?: als)?|eingeloggt(?: als)?|mein konto|mein profil|hallo|willkommen|vendeur|vendeuse|particulier|personne de contact|interlocuteur|connectée?(?: en tant que| comme)?|mon compte|mon profil|bonjour|bienvenue|venditore|venditrice|privato|privata|persona di contatto|referente|conness[oa](?: come)?|accesso effettuato(?: come)?|il mio account|il mio profilo|ciao|benvenut[oa]|private seller|seller|contact person|logged in(?: as)?|signed in(?: as)?|my account|my profile|welcome)(?![a-zà-ÿ])/;
      var name = /^(?:[A-ZÄÖÜÉÈÀ][a-zäöüéèàâêîôûç'’.-]*\s+){1,3}[A-ZÄÖÜÉÈÀ][a-zäöüéèàâêîôûç'’-]+$/;
      var street = /(?:(?:^|[\s,])[a-zà-ÿ\xdf-]*(?:strasse|stra\xdfe|str\.|weg|gasse|platz|allee|quai)|(?:^|,\s*)(?:rue|route|avenue|av\.|chemin|ch\.|boulevard|bd|place|impasse|via|viale|piazza|piazzale|corso|vicolo|strada|largo) [^,\d]{1,40}?) ?\d{1,4}[a-z]?(?: ?[-–] ?\d{1,4}[a-z]?)?(?=$|\s*(?:,(?!\d)|[·|;\/])|\s+\d{4}\s)|^\d{1,4}[a-z]?,? (?:rue|route|avenue|chemin|boulevard|place|impasse|allée|quai) /;
      var place = /^(?:CH-? ?)?[1-9]\d{3} +(?!(?:Km|Kg|Ps|Kw|Nm|Chf|Fr)(?![a-zäöüéèà])|Kilo|Chilo|Jahr|Monat|Liter)[A-ZÄÖÜÉÈÀ][a-zäöüéèàâêîôûç'’.-]+(?:[ \/-]+(?:[A-Za-zÄÖÜÉÈÀäöüéèàâêîôûç'’.()-]+|\d{1,2})){0,3}$/;
      var lines = String((document.body && document.body.innerText) || "").split(/\r?\n/);
      var kept = [];
      var named = false;
      for (var j = 0; j < lines.length; j++) {
        var line = lines[j].trim();
        if (!line) continue;
        var low = line.toLowerCase();
        var who = person.exec(low);
        var skipName = named && name.test(line);
        named = !!who && !low.slice(who[0].length).replace(/^[\s:,–-]+/, "");
        if (who || skipName || line.length > 120 || contact.test(line) || street.test(low) || place.test(line)) continue;
        kept.push(line);
      }
      var tracking = /^(?:utm_|mc_)|^(?:fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|yclid|igshid|twclid|ttclid|_ga|_gl|_hsenc|_hsmi|mkt_tok|ref|ref_?src|referrer|referer|sid|ssid)$|sess|token|_sid$/;
      var decode = function (s) {
        try {
          return decodeURIComponent(s.replace(/\+/g, " "));
        } catch (e) {
          return s;
        }
      };
      var href = String(location.href).split("#")[0];
      if (portal) href = String(location.origin) + String(location.pathname);
      else {
        var q = href.indexOf("?");
        var pairs = q < 0 ? [] : href.slice(q + 1).split("&");
        var params = [];
        for (var p = 0; p < pairs.length; p++) {
          var eq = pairs[p].indexOf("=");
          var key = decode(eq < 0 ? pairs[p] : pairs[p].slice(0, eq)).toLowerCase();
          if (pairs[p] && !tracking.test(key) && !contact.test(decode(eq < 0 ? "" : pairs[p].slice(eq + 1)))) params.push(pairs[p]);
        }
        href = (q < 0 ? href : href.slice(0, q)).replace(/;jsessionid=[^\/;]*/gi, "") + (params.length ? "?" + params.join("&") : "");
      }
      var title = String(document.title || "");
      var payload = { v: 1, url: href.length <= 2000 ? href : "", title: contact.test(title) ? "" : title.slice(0, 200), ld: ld, text: kept.join("\n").slice(0, 12000) };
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
    cleanListingUrl,
    parseChf,
    parseKm,
    parseMonthYear,
    parsePower,
    parseFuel,
    parseGearbox,
    parseCondition,
  };
})();
