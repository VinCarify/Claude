// CARIFY Offerten & Verträge – Preisschätzung: pricing engine for one car from a listing.
// Per term it estimates the dealer compensation (the dealer's monthly costs incl. VAT), the
// insurance and the customer price that reaches the target net margin.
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
    paymentFeePct: 2.0, // payment fees in % of the customer price
    // Minimum net margin in % per term (months). The largest term <= the subscription term applies.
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
    // Residual value curve (natural log): year 1, year 2, later years, km (log scale), extra per year for electric cars.
    depreciation: { base: -0.15, year1: -0.15, year2: -0.08, later: -0.05, kmFactor: -0.3, kmScale: 50000, evPerYear: -0.04 },
    interestPct: 3.5, // % p.a. on the average vehicle value excl. VAT
    maintenance: { monthly: 30, perKmRp: 1.5, perKmRpPer10k: 0.5 }, // CHF/month + Rappen/km (+ Rappen/km per CHF 10'000 new price)
    taxes: { yearly: 300, perPs: 0.5 }, // vehicle tax + vignette, CHF/year (+ CHF per PS)
    oneTime: { registration: 150, handover: 250 }, // CHF once per subscription
    dealerMarkupPct: 0, // optional dealer markup in % of the costs
    insurance: { yearly: 1200, pctOfNewPrice: 2.0 }, // CHF/year + % of the new price (no VAT)
    depreciationCoveragePct: 100, // share of the value loss that the dealer compensation covers
    kmOptions: [500, 750, 1000, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4000, 5000],
    defaultKm: 1750,
    terms: [1, 3, 6, 12, 18, 24, 36, 48],
    roundTo: 1, // customer price excl. VAT is rounded up to a multiple of 1, 5 or 10 CHF
  });

  // Allowed ranges. A number outside is clamped, anything that is not a number keeps the default.
  const PCT = [0, 60];
  const MONEY = [0, 10000000];
  const COEF = [-3, 0];
  const RANGES = {
    paymentFeePct: PCT,
    cheapBonus: { belowChf: MONEY, addPct: PCT },
    depreciation: { base: COEF, year1: COEF, year2: COEF, later: COEF, kmFactor: COEF, kmScale: [1000, 1000000], evPerYear: COEF },
    interestPct: PCT,
    maintenance: { monthly: MONEY, perKmRp: MONEY, perKmRpPer10k: MONEY },
    taxes: { yearly: MONEY, perPs: MONEY },
    oneTime: { registration: MONEY, handover: MONEY },
    dealerMarkupPct: PCT,
    insurance: { yearly: MONEY, pctOfNewPrice: [0, 20] },
    depreciationCoveragePct: [0, 150],
  };
  const TERMS = [1, 120]; // months
  const KMS = [100, 20000]; // km per month
  const ROUND_TO = [1, 5, 10];
  const BASES = ["price", "newPrice"];
  const DEFAULT_VAT = 8.1;
  // Vehicle numbers above this are typos, not cars (and would overflow the maths).
  const MAX_INPUT = 1e9;
  // Below this denominator the customer price explodes (target margin + fees + VAT ~ 100 %).
  const MIN_DENOMINATOR = 0.05;

  // User-facing texts (Swiss German, du-form).
  const MSG = {
    noPrice: "Bitte den Listenpreis (Preis im Inserat) eingeben.",
    marginTooHigh: "Zielmarge zu hoch – so lässt sich kein Preis rechnen.",
    failed: "Da ist etwas schiefgelaufen – bitte prüf deine Angaben.",
    noPackage: "Das ist keine Kalkulations-Datei (carify-preisschaetzung/1).",
    importedLabel: "Importierte Kalkulation",
    noFirstReg: "Erstzulassung fehlt – gerechnet wie ein Neuwagen.",
    noKm: "Kilometerstand fehlt – gerechnet mit 0 km.",
    noPs: "Leistung (PS) fehlt – Steuer ohne PS-Anteil gerechnet.",
    newPriceEstimated: "Neupreis fehlt – aus Alter und Kilometern geschätzt.",
    electric: "Elektroauto: stärkerer Wertverlust eingerechnet.",
  };
  const cheapBonusText = (pct) => `Günstig-Zuschlag aktiv: +${pct} %-Punkte Marge.`;

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  // Own keys only: "__proto__" & co. and inherited junk never count as a value.
  const own = (obj, key) => (isObj(obj) && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const clamp = (n, range) => Math.min(range[1], Math.max(range[0], n));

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

  // 64900, "64900", "64'900", "64 900", "64’900", "CHF 64'900.–", "3.5" -> number; anything else -> null.
  function num(value) {
    let n = null;
    if (typeof value === "number") n = value;
    else if (typeof value === "string" && value.length <= 40) {
      let s = value
        .trim()
        .replace(/^(?:CHF|Fr\.?)\s*/i, "")
        .replace(/\s*(?:CHF|Fr\.?)$/i, "")
        .replace(/\.[-–—]$/, "")
        .replace(/[\s'’‘`´]/g, "");
      // "64,900" is grouping, "0,5" a decimal comma.
      s = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
      if (/^-?\d+(?:\.\d+)?$/.test(s)) n = Number(s);
    }
    return Number.isFinite(n) ? n + 0 : null;
  }

  // Amounts that must be > 0 (prices, power), else null.
  function positive(value) {
    const n = num(value);
    return n !== null && n > 0 && n <= MAX_INPUT ? n : null;
  }

  function clampNum(value, fallback, range) {
    const n = num(value);
    return n === null ? fallback : clamp(n, range);
  }

  // Whole numbers within the range, unique, sorted ascending.
  function intList(value, range) {
    const out = new Set();
    if (Array.isArray(value)) {
      for (const item of value) {
        const n = num(item);
        if (Number.isInteger(n) && n >= range[0] && n <= range[1]) out.add(n);
      }
    }
    return [...out].sort((a, b) => a - b);
  }

  function nearest(list, target) {
    let best = list[0];
    for (const x of list) if (Math.abs(x - target) < Math.abs(best - target)) best = x;
    return best;
  }

  // Labels are shown in the UI: trimmed, 1–80 characters, else "" (the caller picks a default).
  function cleanLabel(value) {
    if (typeof value !== "string") return "";
    const text = value.trim();
    return text.length <= 80 ? text : "";
  }

  // "2021-07" or "2021-07-15" -> { y, m }, else null.
  function monthOf(value) {
    const match = typeof value === "string" ? /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(value) : null;
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    if (y < 1900 || m < 1 || m > 12) return null;
    if (match[3] !== undefined && (Number(match[3]) < 1 || Number(match[3]) > daysIn(y, m))) return null;
    return { y, m };
  }

  // "2026-12-08" -> UTC timestamp of that day, else null. No overflow: "2026-02-31" is invalid.
  function dayOf(value) {
    const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    if (y < 1900 || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
    return Date.UTC(y, m - 1, d);
  }

  const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

  // The only place that reads the clock: an estimate without a start date starts today.
  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  // ---------------------------------------------------------------------------
  // Parameters
  // ---------------------------------------------------------------------------

  function defaultParams() {
    return clone(DEFAULT_PARAMS);
  }

  // Deep merge with the defaults: every field is checked on its own, unknown keys are dropped.
  // Never throws, whatever comes in (imported files are untrusted).
  function normalizeParams(input) {
    try {
      return readParams(input);
    } catch (err) {
      // Only exotic objects get here (throwing getters, proxies): start over from the defaults.
      return Object.assign(defaultParams(), { example: false });
    }
  }

  function readParams(input) {
    const d = DEFAULT_PARAMS;
    const scalar = (key) => clampNum(own(input, key), d[key], RANGES[key]);
    const group = (key) => {
      const src = own(input, key);
      const out = {};
      for (const field of Object.keys(RANGES[key])) out[field] = clampNum(own(src, field), d[key][field], RANGES[key][field]);
      return out;
    };
    const basis = own(own(input, "cheapBonus"), "basis");
    const listed = intList(own(input, "kmOptions"), KMS);
    const kmOptions = listed.length ? listed : clone(d.kmOptions);
    const wantedKm = num(own(input, "defaultKm"));
    const terms = intList(own(input, "terms"), TERMS);
    const roundTo = num(own(input, "roundTo"));
    return {
      schema: SCHEMA,
      label: cleanLabel(own(input, "label")) || d.label,
      example: own(input, "example") === true,
      paymentFeePct: scalar("paymentFeePct"),
      margins: marginList(own(input, "margins")),
      cheapBonus: { ...group("cheapBonus"), basis: BASES.includes(basis) ? basis : "price" },
      depreciation: group("depreciation"),
      interestPct: scalar("interestPct"),
      maintenance: group("maintenance"),
      taxes: group("taxes"),
      oneTime: group("oneTime"),
      dealerMarkupPct: scalar("dealerMarkupPct"),
      insurance: group("insurance"),
      depreciationCoveragePct: scalar("depreciationCoveragePct"),
      kmOptions,
      defaultKm: nearest(kmOptions, wantedKm === null ? d.defaultKm : wantedKm),
      terms: terms.length ? terms : clone(d.terms),
      roundTo: ROUND_TO.includes(roundTo) ? roundTo : 1,
    };
  }

  // [{ term, pct }]: one entry per term (the last one wins), sorted by term. No valid entry -> defaults.
  function marginList(value) {
    const byTerm = new Map();
    if (Array.isArray(value)) {
      for (const item of value) {
        const term = num(own(item, "term"));
        const pct = num(own(item, "pct"));
        if (!Number.isInteger(term) || term < TERMS[0] || term > TERMS[1] || pct === null) continue;
        byTerm.set(term, clamp(pct, PCT));
      }
    }
    if (byTerm.size === 0) return clone(DEFAULT_PARAMS.margins);
    return [...byTerm.keys()].sort((a, b) => a - b).map((term) => ({ term, pct: byTerm.get(term) }));
  }

  // Import file (object or JSON text). The schema decides; the values are normalized field by field.
  function parsePackage(input) {
    try {
      const data = typeof input === "string" ? (input.length <= 1000000 ? JSON.parse(input) : null) : input;
      const schema = own(data, "schema");
      if (typeof schema !== "string" || !schema.startsWith(SCHEMA_PREFIX)) return { ok: false, error: MSG.noPackage };
      const params = normalizeParams(data);
      params.example = false;
      params.label = cleanLabel(own(data, "label")) || MSG.importedLabel;
      return { ok: true, params };
    } catch (err) {
      return { ok: false, error: MSG.noPackage };
    }
  }

  // Export file: { schema, label, ...params } without the example flag.
  function toPackage(params) {
    const p = normalizeParams(params);
    const out = { schema: SCHEMA, label: p.label };
    for (const [key, value] of Object.entries(p)) if (!(key in out) && key !== "example") out[key] = value;
    return out;
  }

  // ---------------------------------------------------------------------------
  // Formulas
  // ---------------------------------------------------------------------------

  // Years from the middle of the first-registration month to the start, never negative; invalid -> 0.
  function ageYears(firstReg, startIso) {
    const reg = monthOf(firstReg);
    const start = dayOf(startIso);
    if (!reg || start === null) return 0;
    const days = (start - Date.UTC(reg.y, reg.m - 1, 15)) / 86400000;
    return Math.max(0, days / 365.25);
  }

  // Log of the residual value (share of the new price) at age a (years) and k km.
  function lnRV(a, k, ev, dep) {
    return (
      dep.base +
      dep.year1 * Math.min(a, 1) +
      dep.year2 * Math.min(Math.max(a - 1, 0), 1) +
      dep.later * Math.max(a - 2, 0) +
      dep.kmFactor * Math.log(1 + k / dep.kmScale) +
      (ev ? dep.evPerYear * a : 0)
    );
  }

  function lnResidual(a, k, ev, params) {
    const sane = (v) => Math.max(0, num(v) || 0);
    return lnRV(sane(a), sane(k), ev === true, normalizeParams(params).depreciation);
  }

  // Tier of the largest term <= T (below the first tier: the first one), plus the cheap bonus
  // when the basis value (listing price or new price) is strictly below the threshold.
  function marginFor(term, price, newPriceUsed, p) {
    let basePct = p.margins[0].pct;
    for (const m of p.margins) if (m.term <= term) basePct = m.pct;
    const value = p.cheapBonus.basis === "newPrice" ? newPriceUsed : price;
    const bonusPct = value > 0 && value < p.cheapBonus.belowChf ? p.cheapBonus.addPct : 0;
    return { basePct, bonusPct, pct: Math.round((basePct + bonusPct) * 1e6) / 1e6 };
  }

  function targetMargin(term, vehicle, newPriceUsed, params) {
    const car = readVehicle(vehicle);
    return marginFor(num(term), car.price, positive(newPriceUsed) ?? car.newPrice, normalizeParams(params));
  }

  // ---------------------------------------------------------------------------
  // Estimate
  // ---------------------------------------------------------------------------

  function readVehicle(raw) {
    const text = (key) => (typeof own(raw, key) === "string" ? own(raw, key).trim() : "");
    const firstReg = text("firstReg");
    const km = num(own(raw, "km"));
    return {
      isNew: own(raw, "isNew") === true,
      firstReg: monthOf(firstReg) ? firstReg : "",
      km: km !== null && km >= 0 && km <= MAX_INPUT ? km : null,
      ps: positive(own(raw, "ps")),
      fuel: text("fuel").toLowerCase(),
      price: positive(own(raw, "price")),
      newPrice: positive(own(raw, "newPrice")),
    };
  }

  function readOptions(raw, p) {
    const km = num(own(raw, "kmPerMonth"));
    const terms = intList(own(raw, "terms"), TERMS);
    const start = own(raw, "start");
    const vatRate = num(own(raw, "vatRate"));
    return {
      kmPerMonth: km !== null && km >= 0 && km <= KMS[1] ? km : p.defaultKm,
      terms: terms.length ? terms : p.terms.slice(),
      start: dayOf(start) === null ? todayIso() : start,
      vatRate: vatRate !== null && vatRate >= 0 && vatRate <= 100 ? vatRate : DEFAULT_VAT,
    };
  }

  // One row per term with the dealer compensation D, the insurance I and the customer price P.
  // Never throws: missing data gives errors/warnings, an unreachable margin an error on that row.
  function estimate(vehicle, options, params) {
    try {
      const p = normalizeParams(params);
      return calculate(readVehicle(vehicle), readOptions(options, p), p);
    } catch (err) {
      return { ok: false, errors: [MSG.failed], warnings: [], ageYears: 0, newPriceUsed: null, newPriceEstimated: false, kmPerMonth: null, rows: [] };
    }
  }

  function calculate(car, opt, p) {
    const ev = car.fuel === "electric";
    const age = car.isNew || !car.firstReg ? 0 : ageYears(car.firstReg, opt.start);
    const km0 = car.km || 0;
    const ln0 = lnRV(age, km0, ev, p.depreciation);
    const estimated = car.price !== null && car.newPrice === null;
    // Without a new price: the listing price is the residual value at today's age and km.
    const newPriceUsed = estimated ? round2(car.price / Math.exp(ln0)) : car.newPrice;

    const warnings = [];
    if (!car.isNew && !car.firstReg) warnings.push(MSG.noFirstReg);
    if (!car.isNew && car.km === null) warnings.push(MSG.noKm);
    if (car.ps === null && p.taxes.perPs > 0) warnings.push(MSG.noPs);
    if (estimated) warnings.push(MSG.newPriceEstimated);
    if (ev && p.depreciation.evPerYear < 0) warnings.push(MSG.electric);

    const result = { ok: false, errors: [], warnings, ageYears: age, newPriceUsed, newPriceEstimated: estimated, kmPerMonth: opt.kmPerMonth, rows: [] };
    if (car.price === null) {
      result.errors.push(MSG.noPrice);
      return result;
    }

    const vat = opt.vatRate / 100;
    const v = vat / (1 + vat); // VAT share of a gross amount
    const f = p.paymentFeePct / 100;
    const m = opt.kmPerMonth;
    const startNet = car.price / (1 + vat);
    // The same for every term.
    const insMonth = round2((p.insurance.yearly + (p.insurance.pctOfNewPrice / 100) * newPriceUsed) / 12);
    const maintenance = round2(p.maintenance.monthly + (m * (p.maintenance.perKmRp + (p.maintenance.perKmRpPer10k * newPriceUsed) / 10000)) / 100);
    const taxes = round2((p.taxes.yearly + p.taxes.perPs * (car.ps || 0)) / 12);

    result.rows = opt.terms.map((term) => {
      const ratio = Math.min(1, Math.exp(lnRV(age + term / 12, km0 + m * term, ev, p.depreciation) - ln0));
      const endNet = startNet * ratio;
      const lossPerMonth = (startNet - endNet) / term;
      // Parts are rounded to the cent first, so the breakdown always adds up to dNet.
      const parts = {
        depreciation: round2((lossPerMonth * p.depreciationCoveragePct) / 100),
        interest: round2((((startNet + endNet) / 2) * p.interestPct) / 100 / 12),
        maintenance,
        taxes,
        oneTime: round2((p.oneTime.registration + p.oneTime.handover) / term),
        markup: 0,
      };
      const costs = parts.depreciation + parts.interest + parts.maintenance + parts.taxes + parts.oneTime;
      parts.markup = round2((costs * p.dealerMarkupPct) / 100);
      const dNet = round2(costs + parts.markup);
      const dIncl = ceilChf(dNet * (1 + vat));
      const target = marginFor(term, car.price, newPriceUsed, p);
      const row = {
        term,
        targetPct: target.pct,
        basePct: target.basePct,
        bonusPct: target.bonusPct,
        dNet,
        dIncl,
        insMonth,
        pExcl: null,
        pIncl: null,
        netMargin: null,
        marginPct: null,
        parts,
        depreciationFull: round2(lossPerMonth),
        startNet: round2(startNet),
        endNet: round2(endNet),
        ratio: round4(ratio),
        error: null,
      };
      // Net margin NM = (P − D − I) − f·P − max(P − D, 0)·v, solved for P at NM = target·P.
      const denominator = 1 - f - v - target.pct / 100;
      if (denominator <= MIN_DENOMINATOR + 1e-9) {
        row.error = MSG.marginTooHigh;
        return row;
      }
      const pInclExact = (dIncl * (1 - v) + insMonth) / denominator;
      const pExcl = p.roundTo * Math.ceil(round2(pInclExact / (1 + vat) / p.roundTo) - 1e-9) + 0;
      const pIncl = ceilChf(pExcl * (1 + vat));
      const netMargin = pIncl - dIncl - insMonth - f * pIncl - Math.max(pIncl - dIncl, 0) * v;
      row.pExcl = pExcl;
      row.pIncl = pIncl;
      row.netMargin = round2(netMargin);
      row.marginPct = pIncl > 0 ? round1((netMargin / pIncl) * 100) : 0;
      return row;
    });

    const bonusPct = result.rows[0].bonusPct;
    if (bonusPct > 0) warnings.push(cheapBonusText(bonusPct));
    if (!result.rows.some((row) => row.error === null)) result.errors.push(MSG.marginTooHigh);
    result.ok = result.errors.length === 0;
    return result;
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
