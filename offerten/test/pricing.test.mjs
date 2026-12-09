import { test } from "node:test";
import assert from "node:assert/strict";
import { loadLib } from "./load.mjs";

// pricing.js alone: it must not depend on the other libs.
const pctx = loadLib("pricing.js");
const P = pctx.CarifyPricing;
// The model for the VAT helpers, loaded in the order of index.html.
const M = loadLib("format.js", "pricing.js", "defaults.js", "model.js").CarifyModel;
// Only the reference for the URL rule: pricing.js keeps its own copy of CarifyListing.safeUrl.
const L = loadLib("listing.js").CarifyListing;
// Objects from the vm context have other prototypes; compare plain copies.
const plain = (v) => JSON.parse(JSON.stringify(v));

// Invented cars and generic parameters only – never real CARIFY prices or calculations in tests.
const START = "2026-12-08";
const OPTS = { start: START, kmPerMonth: 1750, vatRate: 8.1 };
const usedCar = (extra) => ({ price: 50000, newPrice: 70000, firstReg: "2024-12", km: 30000, ps: 200, fuel: "petrol", ...extra });
const withParams = (patch) => ({ ...P.defaultParams(), ...patch });
const codes = (r) => plain(r.warnings).map((w) => w.code);
const row = (r, term) => r.rows.find((x) => x.term === term);
const sum = (obj) => Object.values(obj).reduce((s, n) => s + n, 0);

// Every number is finite and not -0 (checked on the raw result: JSON would hide NaN and -0).
function assertClean(value, path = "result") {
  if (typeof value === "number") {
    assert.ok(Number.isFinite(value), `${path} is ${value}`);
    assert.ok(!Object.is(value, -0), `${path} is -0`);
  } else if (Array.isArray(value)) value.forEach((v, i) => assertClean(v, `${path}[${i}]`));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) assertClean(v, `${path}.${k}`);
}

// A complete, valid import file with generic values.
function pkg() {
  return {
    schema: "carify-preisschaetzung/1",
    label: "Testkalkulation",
    exportedAt: "2026-12-01",
    paymentFeePct: 2.5,
    margins: [
      { term: 1, pct: 22 },
      { term: 6, pct: 18 },
      { term: 12, pct: 14 },
    ],
    cheapBonus: { belowChf: 30000, addPct: 2, basis: "newPrice" },
    depreciation: { base: -0.1, year1: -0.12, year2: -0.09, later: -0.06, kmFactor: -0.25, kmScale: 60000, evPerYear: -0.03 },
    interestPct: 4,
    maintenance: { monthly: 40, perKmRp: 2, perKmRpPer10k: 0.4 },
    taxes: { yearly: 280, perPs: 0.6 },
    oneTime: { registration: 120, handover: 300 },
    insurance: { yearly: 1000, pctOfNewPrice: 1.5 },
  };
}

test("estimate matches a fully hand-computed example", () => {
  // Generic parameters that keep the arithmetic simple: one year keeps exactly 90 % of the value,
  // km do not change the value.
  const params = withParams({
    depreciation: { base: 0, year1: Math.log(0.9), year2: 0, later: 0, kmFactor: 0, evPerYear: 0 },
    interestPct: 3.6,
    maintenance: { monthly: 50, perKmRp: 2, perKmRpPer10k: 0.5 },
  });
  const car = { price: 54050, newPrice: 60000, isNew: true, ps: 200, fuel: "petrol" };
  const r = P.estimate(car, { start: START, kmPerMonth: 1000, vatRate: 8.1, terms: [12] }, params);
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.warnings), []);
  const x = r.rows[0];
  // V0 = 54'050 / 1.081 = 50'000 net; after 12 months V1 = 50'000 × 0.9 = 45'000
  assert.equal(x.startNet, 50000);
  assert.equal(x.endNet, 45000);
  assert.equal(x.ratio, 0.9);
  // depreciation (50'000 − 45'000) / 12 = 416.67; interest (50'000 + 45'000) / 2 × 3.6 % / 12 = 142.50
  // maintenance 50 + 1'000 km × (2 + 0.5 × 60'000 / 10'000) Rp = 50 + 1'000 × 5 Rp = 100
  // taxes (300 + 0.5 × 200 PS) / 12 = 33.33; one-time (150 + 250) / 12 = 33.33
  assert.deepEqual(plain(x.parts), { depreciation: 416.67, interest: 142.5, maintenance: 100, taxes: 33.33, oneTime: 33.33, markup: 0, adjust: 0 });
  assert.equal(x.depreciationFull, 416.67);
  // sum 725.83 -> D excl. 726 (rounded up); D incl. 726 × 1.081 = 784.81 -> 785
  assert.equal(x.dExcl, 726);
  assert.equal(x.dIncl, 785);
  assert.equal(x.dInclProposed, 785);
  // whole francs for the waterfall: the largest remainders (.67 and .50) get the two missing francs
  assert.deepEqual(plain(x.partsChf), { depreciation: 417, interest: 143, maintenance: 100, taxes: 33, oneTime: 33, markup: 0, adjust: 0 });
  // insurance (1'200 + 2 % × 60'000) / 12 = 2'400 / 12 = 200
  assert.equal(r.insYear, 2400);
  assert.equal(x.insMonth, 200);
  // v = 0.081 / 1.081 = 0.074931; den = 1 − 0.02 − 0.074931 − 0.15 = 0.755069
  // P incl. exact = (785 × (1 − 0.074931) + 200) / 0.755069 = 926.1795 / 0.755069 = 1'226.62
  // P excl. = 1'226.62 / 1.081 = 1'134.70 -> 1'135; P incl. = 1'135 × 1.081 = 1'226.94 -> 1'227
  assert.equal(x.pExcl, 1135);
  assert.equal(x.pIncl, 1227);
  // fee 2 % × 1'227 = 24.54; VAT share (1'227 − 785) × 0.074931 = 33.12
  // net margin 1'227 − 785 − 200 − 24.54 − 33.12 = 184.34 = 15.02 % of 1'227 -> 15.0
  assert.equal(x.fee, 24.54);
  assert.equal(x.vatShare, 33.12);
  assert.equal(x.netMargin, 184.34);
  assert.equal(x.marginPct, 15);
  assert.equal(x.targetPct, 15);
  assert.equal(x.error, null);
});

test("estimate returns all documented fields", () => {
  const r = P.estimate(usedCar(), OPTS);
  const top = ["ok", "errors", "warnings", "vehicle", "priceGross", "vatRate", "a0", "ageYears", "k0", "newPriceUsed", "newPriceEstimated", "newPriceFactor", "kmPerMonth", "insYear", "dealerFactor", "dealerAdjustPct", "rows"];
  for (const key of top) assert.ok(key in r, key);
  const fields = ["term", "targetPct", "basePct", "bonusPct", "dExcl", "dIncl", "dInclProposed", "insMonth", "pExcl", "pIncl", "fee", "vatShare", "netMargin", "marginPct", "parts", "partsChf", "depreciationFull", "startNet", "endNet", "ratio", "error"];
  for (const key of fields) assert.ok(key in r.rows[0], key);
  const parts = ["depreciation", "interest", "maintenance", "taxes", "oneTime", "markup", "adjust"];
  assert.deepEqual(plain(Object.keys(r.rows[0].parts)), parts);
  assert.deepEqual(plain(Object.keys(r.rows[0].partsChf)), parts);
  assert.deepEqual(plain(r.rows.map((x) => x.term)), [1, 3, 6, 12, 18, 24, 36, 48]);
  assert.equal(r.kmPerMonth, 1750);
  assert.equal(r.priceGross, 50000);
  assert.equal(r.newPriceFactor, 1.4); // 70'000 / 50'000
  assert.equal(r.dealerFactor, 1);
  assert.equal(r.dealerAdjustPct, 0);
  assertClean(r);
});

test("targetMargin takes the entry with the largest term up to T, else the smallest term", () => {
  // given unsorted: normalizeParams sorts by term
  const params = withParams({
    margins: [
      { term: 48, pct: 10 },
      { term: 1, pct: 30 },
      { term: 3, pct: 25 },
      { term: 6, pct: 20 },
      { term: 12, pct: 15 },
    ],
  });
  const expected = { 1: 30, 2: 30, 3: 25, 5: 25, 6: 20, 9: 20, 12: 15, 30: 15, 47: 15, 48: 10, 60: 10 };
  for (const [term, pct] of Object.entries(expected)) {
    assert.deepEqual(plain(P.targetMargin(Number(term), { price: 50000 }, null, params)), { basePct: pct, bonusPct: 0, pct }, `T = ${term}`);
  }
  // a table that starts at 3 months: shorter terms use the first entry (not the largest pct)
  const late = withParams({ margins: [{ term: 3, pct: 18 }, { term: 12, pct: 22 }] });
  assert.equal(P.targetMargin(1, { price: 50000 }, null, late).pct, 18);
  // the estimate uses the same lookup
  const r = P.estimate(usedCar(), { ...OPTS, terms: [1, 2, 47, 60] }, params);
  assert.deepEqual(plain(r.rows.map((x) => [x.term, x.targetPct])), [[1, 30], [2, 30], [47, 15], [60, 10]]);
});

test("cheap bonus applies strictly below the threshold, for listing price and new price", () => {
  const byPrice = withParams({ cheapBonus: { belowChf: 40000, addPct: 5, basis: "price" } });
  const below = P.estimate(usedCar({ price: 39999, newPrice: 52000 }), OPTS, byPrice);
  const at = P.estimate(usedCar({ price: 40000, newPrice: 52000 }), OPTS, byPrice);
  assert.ok(below.rows.every((x) => x.bonusPct === 5 && x.basePct === 15 && x.targetPct === 20));
  assert.ok(at.rows.every((x) => x.bonusPct === 0 && x.targetPct === 15));
  assert.deepEqual(plain(below.warnings.find((w) => w.code === "cheapBonus")), {
    code: "cheapBonus",
    field: "price",
    level: "info",
    text: "Mindestmarge +5\u00a0%-Punkte (unter CHF\u00a040\u2019000).",
  });
  assert.ok(!codes(at).includes("cheapBonus"));
  assert.ok(row(below, 12).pIncl > row(at, 12).pIncl);
  assert.equal(P.targetMargin(12, { price: 39999 }, null, byPrice).bonusPct, 5);
  assert.equal(P.targetMargin(12, { price: 40000 }, null, byPrice).bonusPct, 0);

  const byNew = withParams({ cheapBonus: { belowChf: 40000, addPct: 2.5, basis: "newPrice" } });
  assert.equal(row(P.estimate(usedCar({ price: 30000, newPrice: 39999 }), OPTS, byNew), 12).bonusPct, 2.5);
  assert.equal(row(P.estimate(usedCar({ price: 30000, newPrice: 40000 }), OPTS, byNew), 12).bonusPct, 0);
  assert.equal(P.targetMargin(12, { price: 90000 }, 39999, byNew).pct, 17.5);
  assert.equal(P.targetMargin(12, { price: 90000 }, 40000, byNew).pct, 15);
  // targetMargin on its own: a price excl. VAT counts with 8.1 % (37'000 × 1.081 = 39'997, 37'010 × 1.081 = 40'007.81),
  // a given priceGross wins, and the new price of the vehicle serves when none is passed
  assert.equal(P.targetMargin(12, { price: 37000, priceVatExcl: true }, null, byPrice).bonusPct, 5);
  assert.equal(P.targetMargin(12, { price: 37010, priceVatExcl: true }, null, byPrice).bonusPct, 0);
  assert.equal(P.targetMargin(12, { price: 30000, priceGross: 41000 }, null, byPrice).bonusPct, 0);
  assert.equal(P.targetMargin(12, { price: 90000, newPrice: 39999 }, null, byNew).bonusPct, 2.5);
  // the bonus rests on an estimated new price: say so
  const guessed = P.estimate(usedCar({ price: 20000, newPrice: null }), OPTS, byNew);
  assert.ok(guessed.newPriceEstimated && guessed.newPriceUsed < 40000);
  assert.deepEqual(codes(guessed).slice(-2), ["cheapBonus", "cheapBonusEstimated"]);
  assert.equal(guessed.warnings.find((w) => w.code === "cheapBonus").text, "Mindestmarge +2.5\u00a0%-Punkte (unter CHF\u00a040\u2019000).");
  assert.ok(!codes(P.estimate(usedCar({ price: 30000, newPrice: 39999 }), OPTS, byNew)).includes("cheapBonusEstimated"));
});

test("seeded grid: margin reached, VAT exactly like the offers, waterfall adds up, no NaN", () => {
  let seed = 20261208;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const fuels = ["petrol", "diesel", "hybrid", "phev", "electric", "gas", ""];
  let rows = 0;
  for (let i = 0; i < 60; i++) {
    const price = Math.round(5000 + rnd() * 145000);
    const car = {
      price,
      newPrice: rnd() < 0.5 ? Math.round(price * (1 + rnd())) : null,
      firstReg: rnd() < 0.85 ? `${2012 + Math.floor(rnd() * 15)}-${String(1 + Math.floor(rnd() * 12)).padStart(2, "0")}` : "",
      km: rnd() < 0.85 ? Math.round(rnd() * 200000) : null,
      ps: rnd() < 0.9 ? Math.round(60 + rnd() * 540) : null,
      fuel: pick(fuels),
      isNew: rnd() < 0.1,
      priceVatExcl: rnd() < 0.1,
    };
    const base = 5 + Math.floor(rnd() * 25);
    const params = withParams({
      margins: [
        { term: 1, pct: base + 10 },
        { term: 6, pct: base + 5 },
        { term: 12, pct: base + 2.5 },
        { term: 24, pct: base },
      ],
      cheapBonus: { belowChf: 40000, addPct: pick([0, 1.5, 3]), basis: pick(["price", "newPrice"]) },
      depreciationCoveragePct: pick([50, 100, 120]),
      dealerMarkupPct: pick([0, 2.5, 8]),
      paymentFeePct: pick([0, 1.5, 2.9]),
      roundTo: pick([1, 5, 10]),
    });
    for (const km of [500, 1750, 4000]) {
      const dealerFactor = rnd() < 0.2 ? 0.8 + rnd() * 0.6 : undefined;
      const r = P.estimate(car, { start: START, kmPerMonth: km, vatRate: 8.1, dealerFactor }, params);
      const at = `${JSON.stringify(car)} km ${km}`;
      assertClean(r, at);
      assert.equal(r.ok, true, at);
      assert.equal(new Set(codes(r)).size, r.warnings.length, `unique codes ${at}`);
      assert.ok(r.warnings.every((w) => ["fix", "info"].includes(w.level) && typeof w.text === "string" && typeof w.field === "string"));
      for (const x of r.rows) {
        rows += 1;
        const where = `${at} T ${x.term}`;
        assert.equal(x.error, null, where);
        assert.ok(x.marginPct >= x.targetPct - 0.01, `margin ${where}`);
        assert.ok((x.netMargin / x.pIncl) * 100 >= x.targetPct - 0.01, `net margin ${where}`);
        assert.equal(x.pIncl, M.vatIncl(x.pExcl, 8.1), `P incl. ${where}`);
        assert.equal(x.dIncl, M.vatIncl(x.dExcl, 8.1), `D incl. ${where}`);
        assert.ok(Number.isInteger(x.dExcl) && x.pExcl % params.roundTo === 0, where);
        assert.ok(Object.values(x.partsChf).every(Number.isInteger), where);
        assert.equal(sum(x.partsChf), x.dExcl, `waterfall ${where}`);
        assert.ok(x.ratio > 0 && x.ratio <= 1 && x.endNet <= x.startNet, where);
      }
    }
  }
  assert.ok(rows >= 300, `only ${rows} rows`);
});

test("rounding: P excl. 1'284 gives P incl. 1'388 and float noise never adds a franc", () => {
  assert.equal(M.vatIncl(1284, 8.1), 1388); // 1'284 × 1.081 = 1'388.004
  assert.equal(P.ceilChf(1284 * 1.081), 1388);
  assert.equal(P.ceilChf(1100.0000000000002), 1100);
  assert.equal(P.round2(1.005), 1.01);
  // No value loss, interest, insurance, fee or margin: D = maintenance 1'284 CHF/month,
  // D incl. 1'388, P incl. exact 1'388 -> P excl. 1'388 / 1.081 = 1'283.996 -> 1'284 -> P incl. 1'388
  const flat = withParams({
    paymentFeePct: 0,
    margins: [{ term: 1, pct: 0 }],
    depreciation: { base: 0, year1: 0, year2: 0, later: 0, kmFactor: 0, evPerYear: 0 },
    interestPct: 0,
    maintenance: { monthly: 1284, perKmRp: 0, perKmRpPer10k: 0 },
    taxes: { yearly: 0, perPs: 0 },
    oneTime: { registration: 0, handover: 0 },
    insurance: { yearly: 0, pctOfNewPrice: 0 },
  });
  const r = P.estimate({ price: 30000, isNew: true }, { ...OPTS, terms: [12] }, flat);
  const x = r.rows[0];
  assert.deepEqual([x.dExcl, x.dIncl, x.pExcl, x.pIncl, x.netMargin], [1284, 1388, 1284, 1388, 0]);
  // 300.04 + 1.20 / 12 + 10.32 / 12 is 301 exactly, in floating point 301.00000000000006
  assert.equal(Math.ceil(300.04 + 1.2 / 12 + 10.32 / 12), 302);
  const noisy = withParams({ ...flat, maintenance: { monthly: 300.04, perKmRp: 0, perKmRpPer10k: 0 }, taxes: { yearly: 1.2, perPs: 0 }, oneTime: { registration: 10.32, handover: 0 } });
  const n = P.estimate({ price: 30000, isNew: true }, { ...OPTS, terms: [12] }, noisy).rows[0];
  assert.equal(n.dExcl, 301);
  assert.equal(n.dIncl, 326); // 301 × 1.081 = 325.38
  assert.equal(sum(n.partsChf), 301);
});

test("a new car has age 0; electric cars lose more value than petrol ones", () => {
  const fresh = P.estimate({ price: 45000, newPrice: 46000, isNew: true, km: 10, ps: 150, fuel: "petrol" }, OPTS);
  assert.equal(fresh.a0, 0);
  assert.equal(fresh.ageYears, 0);
  assert.equal(fresh.k0, 10);
  assert.deepEqual(plain(fresh.warnings), []);
  const petrol = P.estimate(usedCar(), OPTS);
  const electric = P.estimate(usedCar({ fuel: "electric" }), OPTS);
  assert.deepEqual(plain(electric.warnings), [{ code: "electric", field: "fuel", level: "info", text: "Elektroauto: stärkerer Wertverlust eingerechnet." }]);
  assert.ok(!codes(petrol).includes("electric"));
  for (const term of [1, 12, 48]) {
    assert.ok(row(electric, term).ratio < row(petrol, term).ratio, `ratio T ${term}`);
    assert.ok(row(electric, term).depreciationFull > row(petrol, term).depreciationFull, `loss T ${term}`);
    assert.ok(row(electric, term).dExcl > row(petrol, term).dExcl, `D T ${term}`);
  }
  // the curve: base −0.15, year 1 −0.15, km −0.30 × ln(1 + 50'000 / 50'000), electric −0.04 per year
  assert.equal(P.lnResidual(0, 0, false), -0.15);
  assert.ok(Math.abs(P.lnResidual(1, 0, false) - -0.3) < 1e-12);
  assert.ok(Math.abs(P.lnResidual(1, 0, true) - -0.34) < 1e-12);
  assert.ok(Math.abs(P.lnResidual(0, 50000, false) - (-0.15 - 0.3 * Math.log(2))) < 1e-12);
});

test("evBase moves the estimated new price but not the depreciation ratio", () => {
  const shift = withParams({ depreciation: { evBase: -0.2 } });
  const ev = usedCar({ fuel: "electric", newPrice: null });
  const before = P.estimate(ev, OPTS);
  const after = P.estimate(ev, OPTS, shift);
  // lnRV is 0.2 lower for electric cars -> new price × e^0.2 = × 1.22 (rounded to 100)
  assert.ok(after.newPriceUsed > before.newPriceUsed);
  assert.ok(Math.abs(after.newPriceUsed / before.newPriceUsed - Math.exp(0.2)) < 0.01);
  for (const term of [1, 12, 48]) assert.equal(row(after, term).ratio, row(before, term).ratio);
  assert.ok(Math.abs(P.lnResidual(2, 30000, true, shift) - P.lnResidual(2, 30000, true) + 0.2) < 1e-12);
  // petrol cars are not affected
  const petrol = usedCar({ newPrice: null });
  assert.equal(P.estimate(petrol, OPTS, shift).newPriceUsed, P.estimate(petrol, OPTS).newPriceUsed);
});

test("depreciation coverage 50 % halves the depreciation part", () => {
  const full = P.estimate(usedCar(), OPTS);
  const half = P.estimate(usedCar(), OPTS, withParams({ depreciationCoveragePct: 50 }));
  for (const term of [1, 12, 48]) {
    const a = row(full, term);
    const b = row(half, term);
    assert.equal(b.depreciationFull, a.depreciationFull);
    assert.equal(a.parts.depreciation, a.depreciationFull);
    assert.ok(Math.abs(b.parts.depreciation - a.parts.depreciation / 2) <= 0.01, `T ${term}`);
    assert.ok(b.dExcl < a.dExcl);
  }
});

test("age and km are estimated from each other when one is missing", () => {
  const params = withParams({ kmPerYearTypical: 15000 });
  // used, no first registration, 81'000 km -> 81'000 / 15'000 = 5.4 years
  const byKm = P.estimate(usedCar({ firstReg: "", km: 81000 }), OPTS, params);
  assert.equal(byKm.a0, 5.4);
  assert.equal(byKm.ageYears, 5.4);
  assert.equal(byKm.k0, 81000);
  assert.deepEqual(plain(byKm.warnings), [{ code: "ageFromKm", field: "firstReg", level: "fix", text: "Erstzulassung fehlt – Alter aus den Kilometern geschätzt." }]);
  // used, no km, registered 11.2021: 15.11.2021 -> 08.12.2026 = 1'849 days = 5.06 years -> ~75'900 km
  const byAge = P.estimate(usedCar({ firstReg: "2021-11", km: null }), OPTS, params);
  assert.equal(byAge.a0, 5.06);
  assert.ok(Math.abs(byAge.k0 - 75000) < 1500);
  assert.equal(byAge.k0, Math.round((1849 / 365.25) * 15000));
  assert.deepEqual(plain(byAge.warnings), [{ code: "kmFromAge", field: "km", level: "fix", text: "Kilometerstand fehlt – aus dem Alter geschätzt." }]);
  // first registration after the start: flagged and not treated as new; age from the km
  const future = P.estimate(usedCar({ firstReg: "2027-03", km: 45000 }), OPTS, params);
  assert.deepEqual(codes(future), ["firstRegFuture", "ageFromKm"]);
  assert.equal(future.a0, 3);
  assert.equal(future.vehicle.firstReg, "2027-03");
  // new car with a first registration over half a year ago: the age counts
  const oldNew = P.estimate({ price: 40000, newPrice: 45000, isNew: true, firstReg: "2025-01", ps: 150 }, OPTS, params);
  assert.deepEqual(codes(oldNew), ["newButOld"]);
  assert.equal(oldNew.a0, 1.89); // 15.01.2025 -> 08.12.2026 = 692 days
  // new car registered within half a year: still age 0
  const recent = P.estimate({ price: 40000, newPrice: 45000, isNew: true, firstReg: "2026-09", ps: 150 }, OPTS, params);
  assert.equal(recent.a0, 0);
  assert.deepEqual(codes(recent), []);
  // new car with 5'000 km
  const driven = P.estimate({ price: 40000, newPrice: 45000, isNew: true, km: 5000, ps: 150 }, OPTS, params);
  assert.deepEqual(plain(driven.warnings), [{ code: "newButKm", field: "km", level: "fix", text: "Als neu markiert, aber über 1\u2019000\u00a0km – bitte Zustand prüfen." }]);
  assert.equal(driven.k0, 5000);
  assert.equal(driven.a0, 0);
  // neither first registration nor km
  const none = P.estimate(usedCar({ firstReg: "", km: null }), OPTS, params);
  assert.deepEqual(codes(none), ["ageKmMissing"]);
  assert.equal(none.warnings[0].text, "Erstzulassung und Kilometerstand fehlen – Schätzung unzuverlässig.");
  assert.equal(none.a0, 0);
  assert.equal(none.k0, 0);
  // a different typical mileage changes the estimate
  assert.equal(P.estimate(usedCar({ firstReg: "", km: 81000 }), OPTS, withParams({ kmPerYearTypical: 20000 })).a0, 4.05);
});

test("ageYears reads the usual first-registration formats and gives null for invalid input", () => {
  // 15.07.2021 -> 08.12.2026 = 1'972 days / 365.25 = 5.399 years
  const a = P.ageYears("2021-07", START);
  assert.ok(Math.abs(a - 1972 / 365.25) < 1e-12);
  for (const s of ["2021-07-31", "07.2021", "7.2021", "07/2021", "15.07.2021", " 2021-07 ", "2021", 2021]) assert.equal(P.ageYears(s, START), a, String(s));
  for (const bad of ["", "2021-13", "13.2021", "00.2021", "2021-02-30", "abc", null, undefined, 2021.5, {}, []]) assert.equal(P.ageYears(bad, START), null, String(bad));
  assert.equal(P.ageYears("2021-07", ""), null);
  assert.equal(P.ageYears("2021-07", "2026-02-31"), null);
  assert.equal(P.ageYears("2027-01", START), 0);
  const r = P.estimate(usedCar({ firstReg: "7/2021" }), OPTS);
  assert.equal(r.vehicle.firstReg, "2021-07");
  assert.equal(r.a0, 5.4);
});

test("new price: estimated and rounded when missing, capped for old cars, implausible ones ignored", () => {
  const est = P.estimate(usedCar({ newPrice: null }), OPTS);
  assert.equal(est.newPriceEstimated, true);
  assert.equal(est.newPriceUsed % 100, 0);
  // listing price / residual share at the car's age and km, to CHF 100
  const share = Math.exp(P.lnResidual(P.ageYears("2024-12", START), 30000, false));
  assert.equal(est.newPriceUsed, Math.round(50000 / share / 100) * 100);
  assert.deepEqual(plain(est.warnings), [{ code: "newPriceEstimated", field: "newPrice", level: "info", text: "Neupreis geschätzt." }]);

  // 1990 car: age and km are capped (8 years, 150'000 km), the factor at most 4
  const old = P.estimate(usedCar({ price: 12000, firstReg: "1990-05", km: null, newPrice: null }), OPTS);
  assert.ok(old.newPriceUsed <= 4 * 12000 && old.newPriceUsed > 12000);
  assert.ok(codes(old).includes("newPriceRough") && !codes(old).includes("newPriceEstimated"));
  assert.equal(old.warnings.find((w) => w.code === "newPriceRough").text, "Neupreis bitte eintragen – die Schätzung ist hier unsicher.");
  const capped = P.estimate(usedCar({ price: 12000, firstReg: "1990-05", newPrice: null }), OPTS, withParams({ newPriceEstimate: { maxFactor: 1.5 } }));
  assert.equal(capped.newPriceUsed, 18000);
  assert.equal(capped.newPriceFactor, 1.5);

  // a given new price must be at least 90 % of a used car's price ...
  const low = P.estimate(usedCar({ newPrice: 44999 }), OPTS);
  assert.equal(low.newPriceEstimated, true);
  assert.equal(low.newPriceUsed, est.newPriceUsed);
  assert.deepEqual(plain(low.warnings), [{ code: "newPriceImplausible", field: "newPrice", level: "fix", text: "Neupreis unplausibel – bitte prüfen. Gerechnet mit Schätzung." }]);
  assert.equal(P.estimate(usedCar({ newPrice: 45000 }), OPTS).newPriceUsed, 45000);
  assert.ok(codes(P.estimate(usedCar({ newPrice: 2500000 }), OPTS)).includes("newPriceImplausible"));
  // far out of range (typo with extra zeros) is flagged as well, not taken as missing
  const huge = P.estimate(usedCar({ newPrice: "5'000'000'000" }), OPTS);
  assert.equal(huge.vehicle.newPrice, 5e9);
  assert.deepEqual(codes(huge), ["newPriceImplausible"]);
  assert.equal(huge.newPriceUsed, est.newPriceUsed);
  // ... and 70 % for a new car
  const newCar = { price: 50000, isNew: true, ps: 150 };
  assert.equal(P.estimate({ ...newCar, newPrice: 35000 }, OPTS).newPriceUsed, 35000);
  assert.ok(codes(P.estimate({ ...newCar, newPrice: 34999 }, OPTS)).includes("newPriceImplausible"));
  // the new price drives insurance and maintenance
  assert.ok(row(P.estimate(usedCar({ newPrice: 90000 }), OPTS), 12).insMonth > row(P.estimate(usedCar(), OPTS), 12).insMonth);
});

test("VAT: invalid rates fall back to 8.1 %, listing prices excl. VAT are converted", () => {
  // missing, emptied (0 or ""), out of range (81 instead of 8.1) or junk: one text that fits every case
  const fallback = { code: "vatFallback", field: "", level: "fix", text: "MwSt-Satz fehlt oder ist unplausibel – mit 8.1\u00a0% gerechnet." };
  for (const vatRate of [undefined, 0, "", "0", NaN, -2, 30.01, 31, 81, "81", "abc", null]) {
    const r = P.estimate(usedCar(), { ...OPTS, vatRate });
    assert.equal(r.vatRate, 8.1, String(vatRate));
    assert.deepEqual(plain(r.warnings.find((w) => w.code === "vatFallback")), fallback, String(vatRate));
    assert.deepEqual(plain(r.rows), plain(P.estimate(usedCar(), OPTS).rows));
  }
  const other = P.estimate(usedCar(), { ...OPTS, vatRate: 7.7 });
  assert.equal(other.vatRate, 7.7);
  assert.ok(!codes(other).includes("vatFallback"));
  for (const x of other.rows) {
    assert.equal(x.pIncl, M.vatIncl(x.pExcl, 7.7));
    assert.equal(x.dIncl, M.vatIncl(x.dExcl, 7.7));
  }
  assert.equal(P.estimate(usedCar(), { ...OPTS, vatRate: "8.1" }).vatRate, 8.1);

  const excl = P.estimate(usedCar({ price: 40000, priceVatExcl: true }), OPTS);
  assert.equal(excl.priceGross, 43240); // 40'000 × 1.081
  assert.equal(row(excl, 12).startNet, 40000);
  assert.deepEqual(plain(excl.warnings), [{ code: "priceVatExcl", field: "price", level: "info", text: "Preis im Inserat exkl. MwSt – auf inkl. umgerechnet." }]);
  // the same as typing the gross price
  assert.deepEqual(plain(excl.rows), plain(P.estimate(usedCar({ price: 43240 }), OPTS).rows));
});

test("dealer wish: exact D on its term, the same factor on all other terms", () => {
  const before = P.estimate(usedCar(), OPTS);
  const proposed = row(before, 12).dIncl;
  const wish = Math.round(proposed * 1.1);
  const factor = wish / proposed;
  const after = P.estimate(usedCar(), { ...OPTS, dealerRequest: { term: 12, dIncl: wish } });
  const x12 = row(after, 12);
  assert.equal(x12.dIncl, wish);
  // D excl. follows the VAT rule of the offers: the whole franc that gives the wish (892 / 1.081 = 825.16 -> 825)
  assert.equal(wish, 892);
  assert.equal(x12.dExcl, 825);
  assert.equal(M.vatIncl(x12.dExcl, 8.1), wish);
  assert.equal(x12.dInclProposed, proposed);
  assert.equal(P.round2(sum(x12.partsChf)), x12.dExcl);
  assert.equal(P.round2(sum(x12.parts)), x12.dExcl);
  assert.ok(Math.abs(after.dealerFactor - factor) < 1e-6);
  assert.equal(after.dealerAdjustPct, Math.round((factor - 1) * 1000) / 10);
  assert.deepEqual(plain(after.warnings.find((w) => w.code === "dealerAdjusted")), {
    code: "dealerAdjusted",
    field: "",
    level: "info",
    text: `Händlervergütung angepasst: +${after.dealerAdjustPct}\u00a0% auf alle Laufzeiten.`,
  });
  for (const x of after.rows) {
    const b = row(before, x.term);
    assert.equal(x.dInclProposed, b.dIncl, `proposal T ${x.term}`);
    assert.ok(x.pIncl > b.pIncl && x.marginPct >= x.targetPct - 0.01, `P T ${x.term}`);
    if (x.term === 12) continue;
    // the costs without adjustment times the factor, rounded up to whole francs
    const costs = sum(b.parts);
    assert.ok(Math.abs(x.dExcl - Math.ceil(costs * factor)) <= 1, `D T ${x.term}`);
    assert.ok(Math.abs(x.parts.adjust - costs * (factor - 1)) < 0.05, `adjust T ${x.term}`);
    assert.equal(x.dIncl, M.vatIncl(x.dExcl, 8.1));
    assert.equal(sum(x.partsChf), x.dExcl);
  }
  // Swiss number strings work too
  assert.equal(row(P.estimate(usedCar(), { ...OPTS, dealerRequest: { term: "12", dIncl: `${wish}.–` } }), 12).dIncl, wish);

  // a dealer factor (from another km package) wins over the wish
  const forced = P.estimate(usedCar(), { ...OPTS, dealerRequest: { term: 12, dIncl: wish }, dealerFactor: 0.9 });
  assert.equal(forced.dealerFactor, 0.9);
  assert.equal(forced.dealerAdjustPct, -10);
  assert.equal(forced.warnings.find((w) => w.code === "dealerAdjusted").text, "Händlervergütung angepasst: \u221210\u00a0% auf alle Laufzeiten.");
  for (const x of forced.rows) {
    const b = row(before, x.term);
    assert.ok(Math.abs(x.dExcl - Math.ceil(sum(b.parts) * 0.9)) <= 1, `forced T ${x.term}`);
    assert.equal(x.dIncl, M.vatIncl(x.dExcl, 8.1));
    assert.ok(x.dIncl < b.dIncl);
  }

  // invalid wishes and factors are ignored
  // (a wish equal to the proposal is no adjustment either); no usable wish: no warning,
  // an amount that gives a factor outside 0.1–10 (also 0 or negative): a warning
  const silent = [{ term: 7, dIncl: wish }, { term: 12, dIncl: "abc" }, { term: 12 }, "12:900", null, { term: 12, dIncl: proposed }];
  const warned = [{ term: 12, dIncl: 0 }, { term: 12, dIncl: -50 }];
  for (const dealerRequest of silent.concat(warned)) {
    const r = P.estimate(usedCar(), { ...OPTS, dealerRequest });
    assert.equal(r.dealerFactor, 1, JSON.stringify(dealerRequest));
    assert.equal(r.dealerAdjustPct, 0);
    assert.ok(!codes(r).includes("dealerAdjusted"));
    assert.equal(codes(r).includes("dealerRequestIgnored"), warned.includes(dealerRequest), JSON.stringify(dealerRequest));
    assert.deepEqual(plain(r.rows), plain(before.rows));
  }
  // a dealer factor works from 0.1 to 10; others are ignored without a warning
  for (const dealerFactor of [0.05, 0.0999, 10.01, 20, -1, "x", NaN, Infinity, 1]) {
    const r = P.estimate(usedCar(), { ...OPTS, dealerFactor });
    assert.equal(r.dealerFactor, 1, String(dealerFactor));
    assert.deepEqual(plain(r.warnings), plain(before.warnings));
    assert.deepEqual(plain(r.rows), plain(before.rows));
  }
});

test("waterfall: adjusted rows keep the proposed cost parts, the adjustment is the difference", () => {
  const costs = (x) => {
    const { adjust, ...rest } = plain(x.partsChf);
    return rest;
  };
  const before = P.estimate(usedCar(), OPTS);
  const proposal = row(before, 12);
  // wish on 12 months: D excl. is the whole franc that gives the wish (911 / 1.081 = 842.74 -> 842,
  // 842 × 1.081 = 910.20 -> 911), so the adjustment is whole francs too
  assert.equal(proposal.dIncl, 811);
  const after = P.estimate(usedCar(), { ...OPTS, dealerRequest: { term: 12, dIncl: proposal.dIncl + 100 } });
  const x = row(after, 12);
  assert.deepEqual([x.dIncl, x.dExcl, x.partsChf.adjust], [911, 842, 842 - proposal.dExcl]);
  assert.deepEqual(costs(x), costs(proposal));
  assert.ok(Object.values(x.partsChf).every(Number.isInteger));
  assert.equal(sum(x.partsChf), x.dExcl);
  // cents only where no whole franc gives the wish, and only the adjustment carries them:
  // 921 (851 -> 920, 852 -> 922: the largest cent amount is 851.99 -> 921.0012 -> 921) and a wish with cents
  for (const [dIncl, dExcl] of [[921, 851.99], [911.5, 843.2]]) {
    const y = row(P.estimate(usedCar(), { ...OPTS, dealerRequest: { term: 12, dIncl } }), 12);
    assert.deepEqual([y.dIncl, y.dExcl], [dIncl, dExcl], String(dIncl));
    assert.deepEqual(costs(y), costs(proposal));
    assert.ok(Object.values(costs(y)).every(Number.isInteger));
    assert.equal(y.partsChf.adjust, P.round2(y.dExcl - proposal.dExcl));
    assert.equal(P.round2(sum(y.partsChf)), y.dExcl);
  }
  // the other terms get the factor: whole francs, adjustment = new D excl. − proposed D excl.
  for (const y of after.rows.filter((r) => r.term !== 12)) {
    const b = row(before, y.term);
    assert.deepEqual(costs(y), costs(b), `T ${y.term}`);
    assert.equal(y.partsChf.adjust, y.dExcl - b.dExcl);
    assert.ok(Number.isInteger(y.partsChf.adjust) && y.partsChf.adjust > 0);
    assert.equal(sum(y.partsChf), y.dExcl);
  }
  // a lower factor gives a negative adjustment
  for (const y of P.estimate(usedCar(), { ...OPTS, dealerFactor: 0.8 }).rows) {
    assert.deepEqual(costs(y), costs(row(before, y.term)));
    assert.ok(y.partsChf.adjust < 0 && y.parts.adjust < 0);
    assert.equal(sum(y.partsChf), y.dExcl);
  }
  // without an adjustment: no adjustment part
  assert.ok(before.rows.every((y) => y.partsChf.adjust === 0 && y.parts.adjust === 0));
  // a wish that rounds to CHF 0.00, or one beyond any amount, is not applied: a warning, no adjustment
  for (const dIncl of [0.004, "0.00", 1e308]) {
    const r = P.estimate(usedCar(), { ...OPTS, dealerRequest: { term: 12, dIncl } });
    assert.equal(r.dealerFactor, 1, String(dIncl));
    assert.ok(!codes(r).includes("dealerAdjusted"));
    assert.ok(codes(r).includes("dealerRequestIgnored"), String(dIncl));
    assert.deepEqual(plain(r.rows), plain(before.rows));
  }
});

test("dealer wish: D excl. and incl. follow the VAT rule of the offers (every whole-franc wish 100–3'000, several rates)", () => {
  // CarifyModel.vatIncl is the reference: incl. = ceilChf(excl. × (1 + rate)). On the wish term D incl. is
  // the wish and D excl. the largest whole franc that gives it, else (vatIncl skips some amounts:
  // 851 × 1.081 -> 920, 852 × 1.081 -> 922) the largest cent amount that gives it.
  let checked = 0;
  for (const vat of [8.1, 7.7, 3.8, 2.6, 0.5, 30]) {
    const opts = { ...OPTS, vatRate: vat, terms: [12] };
    const proposal = P.estimate(usedCar(), opts).rows[0];
    let wholes = 0;
    let cents = 0;
    for (let wish = 100; wish <= 3000; wish += 1) {
      const r = P.estimate(usedCar(), { ...opts, dealerRequest: { term: 12, dIncl: wish } });
      const x = r.rows[0];
      const at = `wish ${wish} at ${vat} %`;
      assert.equal(x.dIncl, wish, at);
      assert.equal(M.vatIncl(x.dExcl, vat), wish, at);
      assert.equal(P.ceilChf(x.dExcl * (1 + vat / 100)), wish, at);
      const guess = Math.floor(wish / (1 + vat / 100));
      const whole = [guess + 1, guess, guess - 1].filter((n) => M.vatIncl(n, vat) === wish);
      if (whole.length) {
        wholes += 1;
        assert.equal(x.dExcl, whole[0], at);
      } else {
        // no whole franc gives the wish: the largest cent amount that does
        cents += 1;
        assert.ok(!Number.isInteger(x.dExcl) && P.round2(x.dExcl) === x.dExcl, at);
        assert.ok(M.vatIncl((Math.round(x.dExcl * 100) + 1) / 100, vat) > wish, at);
      }
      // the waterfall still adds up to D excl.: the proposed cost parts plus the adjustment
      assert.equal(x.partsChf.adjust, P.round2(x.dExcl - proposal.dExcl), at);
      assert.equal(P.round2(sum(x.partsChf)), x.dExcl, at);
      assert.equal(r.dealerFactor === 1, wish === proposal.dIncl, at);
      checked += 1;
    }
    assert.ok(wholes > cents && cents > 0, `${vat} %: ${wholes} whole, ${cents} with cents`);
    // at 8.1 % vatIncl skips 217 of the 2'901 whole amounts; every other wish gets a whole franc
    if (vat === 8.1) assert.deepEqual([wholes, cents], [2684, 217]);
    // a wish with cents, which vatIncl never gives, keeps the exact quotient to the cent
    for (const wish of [100.5, 650.25, 911.5, 2999.99]) {
      const x = P.estimate(usedCar(), { ...opts, dealerRequest: { term: 12, dIncl: wish } }).rows[0];
      assert.deepEqual([x.dIncl, x.dExcl], [wish, P.round2(wish / (1 + vat / 100))], `wish ${wish} at ${vat} %`);
      assert.equal(P.round2(sum(x.partsChf)), x.dExcl);
    }
  }
  assert.equal(checked, 6 * 2901);
});

test("dealer factor 0.1–10: a wish outside is not applied, an applied factor carries over to other km packages", () => {
  const before = P.estimate(usedCar(), OPTS);
  const proposed = row(before, 12).dIncl;
  const ask = (dIncl, extra) => P.estimate(usedCar(), { ...OPTS, ...extra, dealerRequest: { term: 12, dIncl } });
  const ignored = { code: "dealerRequestIgnored", field: "", level: "fix", text: "Händler-Wunsch nicht übernommen – Betrag bitte prüfen." };
  // 10 × the proposal is the upper limit: applied, and the factor works for another km package
  const top = ask(proposed * 10);
  assert.equal(top.dealerFactor, 10);
  assert.equal(top.dealerAdjustPct, 900);
  assert.equal(row(top, 12).dIncl, proposed * 10);
  assert.equal(top.warnings.find((w) => w.code === "dealerAdjusted").text, "Händlervergütung angepasst: +900\u00a0% auf alle Laufzeiten.");
  assert.ok(!codes(top).includes("dealerRequestIgnored"));
  const other = P.estimate(usedCar(), { ...OPTS, kmPerMonth: 2500, dealerFactor: top.dealerFactor });
  assert.equal(other.dealerFactor, 10);
  assert.ok(codes(other).includes("dealerAdjusted"));
  // a tenth of the proposal is the lower limit, decided on the reported (rounded) factor:
  // 811 / 10 = 81.10 gives 0.09999999999999999 in floating point, reported as 0.1
  assert.equal(proposed, 811);
  assert.equal(81.1 / 811 < 0.1, true);
  const low = ask(81.1);
  assert.equal(low.dealerFactor, 0.1);
  assert.equal(low.dealerAdjustPct, -90);
  assert.equal(row(low, 12).dIncl, 81.1);
  assert.equal(P.estimate(usedCar(), { ...OPTS, kmPerMonth: 500, dealerFactor: low.dealerFactor }).dealerFactor, 0.1);
  // just outside: the wish is not applied, the proposal stays, and the dealer is asked again
  for (const dIncl of [proposed * 10 + 1, 81.09, 1, 9000, 10000000]) {
    const r = ask(dIncl);
    assert.equal(r.dealerFactor, 1, String(dIncl));
    assert.equal(r.dealerAdjustPct, 0);
    assert.deepEqual(plain(r.rows), plain(before.rows));
    assert.deepEqual(plain(r.warnings), [ignored]);
  }
  // inside the range the wish is applied as before
  for (const dIncl of [82, proposed * 2, proposed * 9.9]) {
    const r = ask(dIncl);
    assert.ok(r.dealerFactor >= 0.1 && r.dealerFactor <= 10 && r.dealerFactor !== 1, String(dIncl));
    assert.equal(row(r, 12).dIncl, P.round2(dIncl));
    assert.ok(!codes(r).includes("dealerRequestIgnored"));
    // every applied factor can be carried over
    assert.equal(P.estimate(usedCar(), { ...OPTS, kmPerMonth: 1000, dealerFactor: r.dealerFactor }).dealerFactor, r.dealerFactor);
  }
  // a valid dealer factor wins over any wish, also over one that would be ignored: no warning
  const forced = ask(1, { dealerFactor: 0.1 });
  assert.equal(forced.dealerFactor, 0.1);
  assert.ok(!codes(forced).includes("dealerRequestIgnored"));
  for (const dealerFactor of [0.1, 0.2, 3, 10]) {
    const r = P.estimate(usedCar(), { ...OPTS, dealerFactor });
    assert.equal(r.dealerFactor, dealerFactor);
    for (const x of r.rows) {
      assert.ok(Math.abs(x.dExcl - Math.ceil(sum(row(before, x.term).parts) * dealerFactor)) <= 1, `factor ${dealerFactor} T ${x.term}`);
      assert.equal(x.dIncl, M.vatIncl(x.dExcl, 8.1));
      assert.ok(x.marginPct >= x.targetPct - 0.01);
    }
  }
});

test("a row with a non-finite intermediate value reports a calculation error and no prices", () => {
  // Valid parameters cannot get here, so break Math.exp for one call: the vm context shares
  // Math with this file (test/load.mjs passes it in).
  assert.equal(pctx.Math, Math);
  const exp = Math.exp;
  let r;
  Math.exp = () => NaN;
  try {
    r = P.estimate(usedCar(), { ...OPTS, terms: [12, 24] });
  } finally {
    Math.exp = exp;
  }
  assertClean(r);
  assert.equal(r.ok, false);
  assert.deepEqual(plain(r.errors), []);
  assert.equal(r.rows.length, 2);
  for (const x of r.rows) {
    assert.equal(x.error, "Rechenfehler – bitte Eingaben prüfen.");
    for (const key of ["pExcl", "pIncl", "fee", "vatShare", "netMargin", "marginPct", "dExcl", "dIncl", "ratio", "endNet"]) assert.equal(x[key], null, key);
  }
  // the next call is fine again
  assert.equal(P.estimate(usedCar(), OPTS).ok, true);
});

test("the listing link is kept only as an https URL", () => {
  const url = (u) => P.estimate({ price: 30000, url: u }, OPTS).vehicle.url;
  assert.equal(url("https://www.example.ch/inserat/123?x=1#top"), "https://www.example.ch/inserat/123?x=1#top");
  assert.equal(url("  HTTPS://www.example.ch:8443/a  "), "https://www.example.ch:8443/a");
  const bad = ["javascript:alert(1)", "data:text/html,x", "http://www.example.ch/a", "https://user@www.example.ch/", "https://www.example.ch/a b", "https://www.example.ch/a\\b", "//www.example.ch/a", "https://", `https://www.example.ch/${"x".repeat(2000)}`, 42, null];
  for (const u of bad) assert.equal(url(u), "", String(u).slice(0, 40));
});

test("the listing link follows exactly the URL rule of CarifyListing.safeUrl", () => {
  const url = (u) => P.estimate({ price: 30000, url: u }, { ...OPTS, terms: [12] }).vehicle.url;
  // invisible, bidi and C1 control characters and lone surrogates (the old copy let them through)
  const sneaky = ["\u202e", "\u200b", "\u200e", "\u0085", "\u0080", "\u009f", "\u00ad", "\u061c", "\u180e", "\u2066", "\u2069", "\u2060", "\u034f", "\ufe0f", "\u3164", "\ufff9", "\ud83d", "\ude97", "\u{e0041}"];
  for (const ch of sneaky) {
    const u = `https://www.example.ch/inserat${ch}/123`;
    assert.equal(L.safeUrl(u), "", JSON.stringify(u));
    assert.equal(url(u), "", JSON.stringify(u));
  }
  // every character class at the edges of the rule, in the host, the path and at the end
  const chars = [0x00, 0x09, 0x1f, 0x20, 0x7f, 0x80, 0x85, 0x9f, 0xa0, 0xad, 0x34f, 0x600, 0x61c, 0x115f, 0x17b4, 0x180b, 0x180e, 0x2000, 0x200b, 0x200d, 0x200f, 0x2028, 0x202a, 0x202e, 0x2060, 0x2065, 0x2066, 0x206f, 0x3000, 0x3164, 0xfe00, 0xfeff, 0xffa0, 0xfff9, 0xfffc, 0xfffd, 0x1d173, 0xe0001, 0xe0100]
    .map((c) => String.fromCodePoint(c))
    .concat(["\ud800", "\udfff", "🚗", "\\", "@", ":", "/", "#", "?", "é", "ñ", "%E2%80%AE", "A", "-"]);
  const bases = ["https://www.example.ch/inserat/123?x=1#top", "HTTPS://example.ch:8443/a", "https://a.ch", "https://a.ch/fahrzeug/müller"];
  let kept = 0;
  let dropped = 0;
  const compare = (u) => {
    const expected = L.safeUrl(u);
    assert.equal(url(u), expected, JSON.stringify(u));
    if (!expected) dropped += 1;
    else {
      kept += 1;
      // accepted links are kept as they are (trimmed, scheme in lower case)
      assert.equal(expected, "https://" + u.trim().slice(8), JSON.stringify(u));
    }
  };
  for (const base of bases) for (const ch of chars) for (const at of [8, 12, base.length]) compare(base.slice(0, at) + ch + base.slice(at));
  // seeded random links built from the same characters
  let seed = 4021;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pool = chars.concat("abcxyz0129.-_~%=&".split(""));
  for (let i = 0; i < 600; i++) {
    let u = ["https://", "HTTPS://", " https://", "http://", "https:/"][Math.floor(rnd() * 5)];
    const n = 1 + Math.floor(rnd() * 24);
    for (let k = 0; k < n; k++) u += rnd() < 0.85 ? "abcdefgh0123.-/?#="[Math.floor(rnd() * 18)] : pool[Math.floor(rnd() * pool.length)];
    compare(u);
  }
  assert.ok(kept > 150 && dropped > 300, `kept ${kept}, dropped ${dropped}`);
  assert.equal(url("https://www.example.ch/inserat/123?x=1#top"), "https://www.example.ch/inserat/123?x=1#top");
});

test("the car's name is one line of visible text: bidi, control and invisible characters go (SEC-3)", () => {
  const title = (t) => P.estimate(usedCar({ title: t }), { ...OPTS, terms: [12] }).vehicle.title;
  const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
  // a bidi override would show «… CHF 9900» in the offer and turn the dealer text around
  assert.equal(title("Audi A4 Muster \u{202e}0099 FHC"), "Audi A4 Muster 0099 FHC");
  // C0 and C1 controls, zero-width, format and invisible characters, isolates, BOM, lone surrogates
  assert.equal(title("Audi\u{0} A4\u{1b} Muster\u{7f}\u{9b}"), "Audi A4 Muster");
  assert.equal(title("\u{feff}Audi\u{200b} A4 \u{2066}Mus\u{ad}ter\u{2069}\u{200e}\u{e0041}\u{3164}"), "Audi A4 Muster");
  assert.equal(title("Audi A4 \u{d800}Muster\u{dfff}"), "Audi A4 Muster");
  // line breaks and tabs become spaces (NEL, line and paragraph separators too)
  assert.equal(title("Audi A4\nMuster\tQuattro\u{85}Kombi\u{2028}2.0\r\nTDI"), "Audi A4 Muster Quattro Kombi 2.0  TDI");
  // visible text stays as it is: letters, emoji, typographic characters
  assert.equal(title("Škoda Superb «L&K» 4×4 \u{1f697} – 2.0 TSI"), "Škoda Superb «L&K» 4×4 \u{1f697} – 2.0 TSI");
  // at most 200 characters, trimmed, never half an emoji at the end; nothing visible left gives ""
  assert.equal(title(`${"x".repeat(199)}\u{1f697}`), "x".repeat(199));
  assert.equal(title(` ${"\u{202e}".repeat(50)}${"y".repeat(250)} `), "y".repeat(200));
  assert.equal(title("\u{202e}\u{200b} \u{2066}"), "");
  for (const junk of [42, null, ["Audi"], { title: "Audi" }]) assert.equal(title(junk), "");
  // seeded random names: always visible text, at most 200 characters, trimmed, the same the next time
  let seed = 3203;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const parts = ["Audi ", "A4", " ", "\t", "\n", "\u{85}", "\u{0}", "\u{1b}", "\u{9b}", "\u{200b}", "\u{200d}", "\u{202e}", "\u{2066}", "\u{2069}", "\u{ad}",
    "\u{feff}", "\u{fe0f}", "\u{e0041}", "\u{d83d}", "\u{de97}", "\u{1f697}", "\u{2028}", "x".repeat(60)];
  for (let i = 0; i < 1500; i++) {
    let s = "";
    for (let k = Math.floor(rnd() * 12); k > 0; k--) s += parts[Math.floor(rnd() * parts.length)];
    const once = title(s);
    const at = `case ${i}: ${JSON.stringify(s)}`;
    assert.ok(!HIDDEN.test(once) && !/[\u{2028}\u{2029}]/u.test(once), at);
    assert.ok(once.length <= 200 && once === once.trim(), at);
    assert.equal(title(once), once, at);
  }
});

test("fuel names are normalized to the fuel codes; only electric cars get the steeper curve", () => {
  const fuel = (f) => P.estimate({ price: 30000, fuel: f }, OPTS).vehicle.fuel;
  const expected = {
    Benzin: "petrol",
    Essence: "petrol",
    Gasoline: "petrol",
    Diesel: "diesel",
    "Mild-Hybrid": "hybrid",
    "Vollhybrid (Benzin/Elektro)": "hybrid",
    "Plug-in-Hybrid": "phev",
    PHEV: "phev",
    Elektro: "electric",
    électrique: "electric",
    Elettrica: "electric",
    BEV: "electric",
    "Erdgas (CNG)": "gas",
    LPG: "gas",
    Wasserstoff: "other",
    electric: "electric",
    "  ": "",
  };
  for (const [input, code] of Object.entries(expected)) assert.equal(fuel(input), code, input);
  assert.equal(fuel(42), "");
  const ratio = (f) => row(P.estimate(usedCar({ fuel: f }), OPTS), 12).ratio;
  for (const f of ["Plug-in-Hybrid", "Hybrid", "Diesel", ""]) assert.equal(ratio(f), ratio("Benzin"), f);
  assert.ok(ratio("Elektro") < ratio("Benzin"));
});

test("Swiss number strings with any kind of space or a BOM are read", () => {
  const car = { price: "CHF\u00a064\u202f900.–", km: "77\u2009100 km", ps: "476\u2007PS", newPrice: "\ufeff116 700", firstReg: "07.2021" };
  const v = plain(P.estimate(car, OPTS).vehicle);
  assert.deepEqual([v.price, v.km, v.ps, v.newPrice], [64900, 77100, 476, 116700]);
  assert.equal(P.estimate({ price: 30000 }, { ...OPTS, kmPerMonth: "1\u00a0750", vatRate: "8,1" }).kmPerMonth, 1750);
  assert.equal(P.estimate({ price: 30000 }, { ...OPTS, vatRate: "8,1" }).vatRate, 8.1);
});

test("garbage input never throws and never gives NaN, Infinity or -0", () => {
  const messy = { title: " Testmarke Kombi ", firstReg: "07.2021", km: "77'100", price: "CHF 64'900.–", newPrice: "", ps: "476", fuel: "Elektro" };
  const r = P.estimate(messy, { start: START, kmPerMonth: "1'750", vatRate: undefined, terms: [0, 1.5, 200] }, withParams({ roundTo: 0, margins: [] }));
  assertClean(r);
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.vehicle), {
    title: "Testmarke Kombi",
    isNew: false,
    firstReg: "2021-07",
    km: 77100,
    ps: 476,
    fuel: "electric",
    price: 64900,
    newPrice: null,
    priceVatExcl: false,
    url: "",
  });
  assert.equal(r.kmPerMonth, 1750);
  assert.deepEqual(plain(r.rows.map((x) => x.term)), [1, 3, 6, 12, 18, 24, 36, 48]);
  assert.ok(r.rows.every((x) => x.targetPct === 15));
  // 5.4 years and 77'100 km on an electric car: new price factor above 2.5 -> rough estimate
  assert.deepEqual(codes(r), ["vatFallback", "newPriceRough", "electric"]);
  assert.equal(P.estimate({ price: "64’900", km: "77 100" }, OPTS).vehicle.km, 77100);
  assert.equal(P.estimate({ price: "Fr. 64 900.-" }, OPTS).vehicle.price, 64900);

  const throwing = new Proxy({}, {
    get() { throw new Error("boom"); },
    has() { throw new Error("boom"); },
    ownKeys() { throw new Error("boom"); },
    getOwnPropertyDescriptor() { throw new Error("boom"); },
  });
  const cases = [
    [null, undefined, undefined],
    [undefined, null, "garbage"],
    [{ price: "64'900", firstReg: "2021-13", km: -5 }, { start: "", kmPerMonth: -5000 }, 42],
    [{ price: 0, firstReg: "" }, {}, []],
    [{ price: NaN, km: Infinity, ps: -1 }, { vatRate: NaN, terms: "x" }, { margins: "x", depreciation: null, roundTo: 0 }],
    [{ price: 1e300, newPrice: 1e300 }, { kmPerMonth: 1e300 }, { insurance: { yearly: 1e300 } }],
    [{ price: 50000 }, { terms: [], start: "2026-02-31" }, { margins: [{ term: 0, pct: 99 }], terms: [0, 1.5, 200] }],
    [{ price: 800, isNew: "yes", firstReg: 2021.5 }, { dealerRequest: { term: 12, dIncl: 1e300 } }, { kmOptions: [], defaultKm: "x" }],
    ["car", "options", "params"],
    [[], [], []],
    [throwing, throwing, throwing],
  ];
  for (const [car, options, params] of cases) {
    let res;
    assert.doesNotThrow(() => {
      res = P.estimate(car, options, params);
    });
    assertClean(res);
    assert.ok(Array.isArray(res.errors) && Array.isArray(res.warnings) && Array.isArray(res.rows));
    assert.equal(res.ok, res.errors.length === 0 && res.rows.some((x) => !x.error));
  }
  assert.equal(P.estimate(throwing, OPTS).ok, false);

  // no price: an error and no rows
  const none = P.estimate(null, OPTS);
  assert.equal(none.ok, false);
  assert.deepEqual(plain(none.errors), ["Preis im Inserat fehlt – bitte eintragen."]);
  assert.deepEqual(plain(none.rows), []);
  assert.equal(P.estimate({ price: "64'900", firstReg: "2021-13", km: 50000 }, OPTS).vehicle.firstReg, "");
  // a very low price is computed but flagged
  const cheap = P.estimate(usedCar({ price: 800, newPrice: null }), OPTS);
  assert.equal(cheap.ok, true);
  assert.deepEqual(plain(cheap.warnings[0]), { code: "priceLow", field: "price", level: "fix", text: "Preis im Inserat sehr tief – bitte prüfen." });
  // an unreachable target margin: errors on the rows, no prices
  const greedy = P.estimate(usedCar(), OPTS, withParams({ margins: [{ term: 1, pct: 60 }], paymentFeePct: 60 }));
  assert.equal(greedy.ok, false);
  assert.deepEqual(plain(greedy.errors), []);
  assert.ok(greedy.rows.every((x) => x.error === "Zielmarge zu hoch – so lässt sich kein Preis rechnen." && x.pIncl === null && x.marginPct === null && x.dIncl > 0));
  // all other helpers stay calm too
  assert.equal(P.ageYears(throwing, START), null);
  assert.ok(Number.isFinite(P.lnResidual(NaN, "x", "y", throwing)));
  assert.equal(P.targetMargin("x", throwing, NaN, throwing).pct, 15);
  assert.equal(P.parsePackage(throwing).ok, false);
  assert.equal(P.normalizeParams(throwing).example, true);
});

test("parsePackage reads a valid file and fills optional fields with defaults", () => {
  const res = P.parsePackage(JSON.stringify(pkg()));
  assert.equal(res.ok, true);
  assert.equal(res.params.schema, "carify-preisschaetzung/1");
  assert.equal(res.params.example, false);
  assert.equal(res.params.label, "Testkalkulation");
  assert.equal(res.params.importedAt, "");
  // 1 fee + 3 margins + 3 cheap bonus + 7 curve + 1 interest + 3 maintenance + 2 taxes + 2 one-time + 2 insurance
  assert.equal(res.count, 24);
  assert.deepEqual(plain(res.params.margins), pkg().margins);
  assert.deepEqual(plain(res.params.depreciation), { ...pkg().depreciation, evBase: 0 });
  assert.equal(res.params.kmPerYearTypical, 15000);
  assert.equal(res.params.depreciationCoveragePct, 100);
  assert.deepEqual(plain(res.params.newPriceEstimate), { maxAge: 8, maxKm: 150000, maxFactor: 4 });
  // optional fields are read when present; an object works as well as JSON text; label falls back
  const data = { ...pkg(), depreciationCoveragePct: 80, kmOptions: [1000, 2000], defaultKm: 2000, terms: [12, 24], roundTo: 5, example: true };
  delete data.label;
  const res2 = P.parsePackage(data);
  assert.equal(res2.ok, true);
  assert.equal(res2.count, 29);
  assert.equal(res2.params.label, "Importierte Kalkulation");
  assert.equal(res2.params.example, false);
  assert.deepEqual(plain([res2.params.depreciationCoveragePct, res2.params.kmOptions, res2.params.defaultKm, res2.params.terms, res2.params.roundTo]), [80, [1000, 2000], 2000, [12, 24], 5]);
  assert.equal(P.parsePackage("\ufeff" + JSON.stringify(pkg())).ok, true);
  // the spec ranges: kmScale only has to be positive (from 1 km), the insurance share is a percentage (0–60)
  const wide = pkg();
  wide.depreciation.kmScale = 500;
  wide.insurance.pctOfNewPrice = 25;
  const res3 = P.parsePackage(wide);
  assert.equal(res3.ok, true);
  assert.deepEqual([res3.params.depreciation.kmScale, res3.params.insurance.pctOfNewPrice], [500, 25]);
});

test("parsePackage is strict: unknown, missing and out-of-range fields are errors", () => {
  const check = (mutate, error) => {
    const data = pkg();
    mutate(data);
    assert.deepEqual(plain(P.parsePackage(JSON.stringify(data))), { ok: false, error });
  };
  check((d) => Object.assign(d, { foo: 1, depreciation: { ...d.depreciation, bar: 2 } }), "Unbekannte Felder: depreciation.bar, foo"); // file order
  check((d) => (d.margins[0].note = "x"), "Unbekannte Felder: margins[0].note");
  check((d) => {
    delete d.paymentFeePct;
    delete d.taxes.perPs;
  }, "Fehlende Felder: paymentFeePct, taxes.perPs");
  check((d) => delete d.oneTime, "Fehlende Felder: oneTime.registration, oneTime.handover");
  check((d) => delete d.margins[1].pct, "Fehlende Felder: margins[1].pct");
  check((d) => d.margins.push({ term: 24, pct: 75 }), "Ungültiger Wert: margins[3].pct (erlaubt 0–60)");
  check((d) => (d.maintenance.perKmRp = 0.0102), "Einheit prüfen: maintenance.perKmRp in Rappen pro km (0.2–30)");
  check((d) => (d.maintenance.perKmRpPer10k = 0.004), "Einheit prüfen: maintenance.perKmRpPer10k in Rappen pro km je CHF\u00a010\u2019000 Neupreis (0.05–5)");
  check((d) => (d.margins = [[1, 20]]), "Ungültiger Wert: margins[0] (erwartet {term, pct})");
  check((d) => d.margins.push({ term: 12, pct: 10 }), "Ungültiger Wert: margins[3].term (Laufzeit 12 doppelt)");
  check((d) => (d.margins = []), "Ungültiger Wert: margins (mindestens ein Eintrag)");
  check((d) => (d.margins = { 12: 15 }), "Ungültiger Wert: margins (erwartet eine Liste [{term, pct}])");
  check((d) => (d.margins[0].term = 1.5), "Ungültiger Wert: margins[0].term (erlaubt 1–120, ganze Zahl)");
  check((d) => (d.schema = "carify-offerten/1"), "Das ist keine Kalkulations-Datei (carify-preisschaetzung/1).");
  check((d) => delete d.schema, "Das ist keine Kalkulations-Datei (carify-preisschaetzung/1).");
  check((d) => (d.schema = "carify-preisschaetzung/2"), "Andere Version der Kalkulations-Datei – erwartet wird carify-preisschaetzung/1.");
  check((d) => (d.cheapBonus.basis = "list"), "Ungültiger Wert: cheapBonus.basis (erlaubt price oder newPrice)");
  check((d) => (d.depreciation.kmScale = 0), "Ungültiger Wert: depreciation.kmScale (erlaubt 1–10\u2019000\u2019000)");
  check((d) => (d.depreciation.base = 0.5), "Ungültiger Wert: depreciation.base (erlaubt \u22123 bis 0)");
  check((d) => (d.depreciation.evBase = 1.5), "Ungültiger Wert: depreciation.evBase (erlaubt \u22121 bis 1)");
  check((d) => (d.paymentFeePct = "2.5"), "Ungültiger Wert: paymentFeePct (erlaubt 0–60)");
  check((d) => (d.insurance.pctOfNewPrice = 61), "Ungültiger Wert: insurance.pctOfNewPrice (erlaubt 0–60)");
  check((d) => (d.newPriceEstimate = { maxFactor: 12 }), "Ungültiger Wert: newPriceEstimate.maxFactor (erlaubt 1.2–10)");
  check((d) => (d.roundTo = 2), "Ungültiger Wert: roundTo (erlaubt 1, 5 oder 10)");
  check((d) => (d.terms = [12, 12]), "Ungültiger Wert: terms[1] (doppelt)");
  check((d) => Object.assign(d, { kmOptions: [1000, 2000], defaultKm: 1500 }), "Ungültiger Wert: defaultKm (muss in kmOptions vorkommen)");
  check((d) => (d.insurance = 5), "Ungültiger Wert: insurance (erwartet ein Objekt)");
  check((d) => (d.label = "x".repeat(81)), "Ungültiger Wert: label (Text bis 80 Zeichen)");
  check((d) => Object.assign(d, { paymentFeePct: -1, interestPct: 61 }), "Ungültiger Wert: paymentFeePct (erlaubt 0–60); Ungültiger Wert: interestPct (erlaubt 0–60)");
  assert.deepEqual(plain(P.parsePackage("{ not json")), { ok: false, error: "Datei nicht lesbar – das ist kein gültiges JSON." });
  for (const junk of [null, undefined, 42, "[1,2]", "null", [pkg()]]) assert.equal(P.parsePackage(junk).ok, false);
});

test("import errors show key names without hidden characters, each at most 40 characters long", () => {
  const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
  const error = (extra) => P.parsePackage(JSON.stringify(Object.assign(pkg(), extra))).error;
  // the review file: a 100'000-character key, a bidi override and markup (the app sets it as text)
  const review = error({ ["k".repeat(100000)]: 1, "\u{202e}evil": 1, "<img src=x onerror=alert(1)>": 1 });
  assert.equal(review, `Unbekannte Felder: ${"k".repeat(39)}\u{2026}, \u{fffd}evil, <img src=x onerror=alert(1)>`);
  // each run of control, format, invisible or bidi characters shows as one U+FFFD, so a stray one in a
  // known name stays visible and nothing turns the rest of the text around
  const hidden = ["\u{0}", "\u{1b}", "\u{7f}", "\u{85}", "\u{9b}", "\u{ad}", "\u{61c}", "\u{180e}", "\u{200b}", "\u{200d}", "\u{200e}", "\u{200f}",
    "\u{202a}", "\u{202e}", "\u{2060}", "\u{2066}", "\u{2069}", "\u{3164}", "\u{fe0f}", "\u{feff}", "\u{e0041}", "\u{d800}", "\u{dfff}"];
  for (const ch of hidden) {
    assert.ok(HIDDEN.test(ch), JSON.stringify(ch));
    assert.equal(error({ [`paymentFeePct${ch}${ch}`]: 1 }), "Unbekannte Felder: paymentFeePct\u{fffd}", JSON.stringify(ch));
    assert.equal(error({ [`a${ch}b`]: 1, [`${ch}`]: 2 }), "Unbekannte Felder: a\u{fffd}b, \u{fffd}", JSON.stringify(ch));
  }
  // 40 characters stay whole, longer names keep 39 and "…"; counted in code points, so no emoji is split
  assert.equal(error({ ["x".repeat(40)]: 1 }), `Unbekannte Felder: ${"x".repeat(40)}`);
  assert.equal(error({ ["x".repeat(41)]: 1 }), `Unbekannte Felder: ${"x".repeat(39)}\u{2026}`);
  assert.equal(error({ ["\u{1f697}".repeat(45)]: 1 }), `Unbekannte Felder: ${"\u{1f697}".repeat(39)}\u{2026}`);
  // nested names are cut as a whole, so the group stays readable; an empty name shows as «»
  assert.equal(error({ depreciation: { ...pkg().depreciation, ["\u{2067}x".repeat(30)]: 1 } }), `Unbekannte Felder: depreciation.${"\u{fffd}x".repeat(13)}\u{2026}`);
  const margins = pkg().margins;
  margins[0][`${"n".repeat(50)}\u{202e}`] = 1;
  assert.equal(error({ margins }), `Unbekannte Felder: margins[0].${"n".repeat(28)}\u{2026}`);
  assert.equal(error({ "": 1 }), "Unbekannte Felder: \u{ab}\u{bb}");
  // still at most 10 names, then the count of the others
  const many = {};
  for (let i = 0; i < 12; i++) many[`${"\u{202e}".repeat(i + 1)}${"z".repeat(1000)}${i}`] = i;
  const capped = error(many);
  assert.ok(capped.endsWith(`, \u{fffd}${"z".repeat(38)}\u{2026} (+2 weitere)`), capped);
  assert.equal(capped.split(", ").length, 10);
  assert.ok(!HIDDEN.test(capped) && capped.length <= "Unbekannte Felder: ".length + 10 * 40 + 9 * 2 + " (+2 weitere)".length, capped);
});

test("texts group thousands with U+2019 like the app, never with a straight apostrophe", () => {
  const straight = /\d['`\u00b4\u2018]\d/;
  const warnings = new Map();
  const collect = (r) => r.warnings.forEach((w) => warnings.set(w.code, w.text));
  const byPrice = withParams({ cheapBonus: { belowChf: 40000, addPct: 2, basis: "price" } });
  const byNew = withParams({ cheapBonus: { belowChf: 40000, addPct: 2, basis: "newPrice" } });
  // every warning code: a cheap electric car with a future first registration, no VAT rate and a wish
  // far below the proposal; cars without km, first registration or new price; a driven new car; wishes
  collect(P.estimate({ price: 800, priceVatExcl: true, firstReg: "2030-01", km: 30000, fuel: "electric", newPrice: 100 }, { ...OPTS, vatRate: 0, dealerRequest: { term: 12, dIncl: 1 } }, byPrice));
  collect(P.estimate({ price: 30000 }, OPTS));
  collect(P.estimate({ price: 30000, firstReg: "2010-01", ps: 100 }, OPTS));
  collect(P.estimate({ price: 40000, newPrice: 45000, isNew: true, firstReg: "2025-01", km: 5000, ps: 150 }, OPTS));
  collect(P.estimate(usedCar({ price: 20000, newPrice: null }), OPTS, byNew));
  collect(P.estimate(usedCar(), { ...OPTS, dealerRequest: { term: 12, dIncl: 8110 } }));
  assert.equal(warnings.size, 18, [...warnings.keys()].join(", "));
  for (const [code, text] of warnings) assert.ok(!straight.test(text), `${code}: ${text}`);
  assert.equal(warnings.get("cheapBonus"), "Mindestmarge +2\u00a0%-Punkte (unter CHF\u00a040\u2019000).");
  assert.equal(warnings.get("newButKm"), "Als neu markiert, aber über 1\u2019000\u00a0km – bitte Zustand prüfen.");
  assert.equal(warnings.get("dealerAdjusted"), "Händlervergütung angepasst: +900\u00a0% auf alle Laufzeiten.");
  // import errors: every numeric field out of range, list fields and the count of further names
  const errors = [];
  const imp = (mutate) => {
    const data = pkg();
    mutate(data);
    const res = P.parsePackage(JSON.stringify(data));
    assert.equal(res.ok, false);
    errors.push(res.error);
    return res.error;
  };
  for (const [group, value] of Object.entries(pkg())) {
    if (typeof value === "number") imp((d) => (d[group] = 1e12));
    else if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const leaf of Object.keys(value)) if (typeof value[leaf] === "number") imp((d) => (d[group][leaf] = 1e12));
    }
  }
  assert.equal(imp((d) => (d.kmPerYearTypical = 5)), "Ungültiger Wert: kmPerYearTypical (erlaubt 1\u2019000–100\u2019000)");
  assert.equal(imp((d) => (d.newPriceEstimate = { maxKm: 5 })), "Ungültiger Wert: newPriceEstimate.maxKm (erlaubt 10\u2019000–1\u2019000\u2019000)");
  assert.equal(imp((d) => (d.kmOptions = [50])), "Ungültiger Wert: kmOptions[0] (erlaubt 100–20\u2019000, ganze Zahl)");
  assert.equal(imp((d) => (d.cheapBonus.belowChf = -1)), "Ungültiger Wert: cheapBonus.belowChf (erlaubt 0–10\u2019000\u2019000)");
  assert.equal(imp((d) => (d.depreciation.base = 0.5)), "Ungültiger Wert: depreciation.base (erlaubt \u22123 bis 0)");
  const many = imp((d) => {
    for (let i = 0; i < 1234; i++) d[`x${i}`] = 1;
  });
  assert.ok(many.endsWith(", x9 (+1\u2019224 weitere)"), many);
  assert.ok(errors.length > 25);
  for (const error of errors) assert.ok(!straight.test(error), error);
  // UI-11: negative numbers with the minus sign U+2212 like the app's texts, never a hyphen («-3 bis 0»).
  // NEW-vis-2: a number keeps its unit on the line (U+00A0): «CHF 40’000», «2 %-Punkte», «8.1 %», «1’000 km».
  collect(P.estimate(usedCar(), { ...OPTS, dealerFactor: 0.9 }));
  assert.equal(warnings.get("dealerAdjusted"), "Händlervergütung angepasst: \u221210\u00a0% auf alle Laufzeiten.");
  for (const text of [...warnings.values(), ...errors]) {
    assert.ok(!/(?:^|[^\w.])-\d/.test(text), `hyphen as minus: ${text}`);
    assert.ok(!/CHF \d|\d (?:%|km\b)/.test(text), `number and unit may part: ${text}`);
  }
  const ranges = errors.filter((error) => error.includes(" bis "));
  assert.ok(ranges.length >= 6 && ranges.every((error) => /erlaubt \u2212\d+ bis \d+\)/.test(error)), ranges.join("\n"));
});

test("toPackage and parsePackage round-trip; the export leaves out example and importedAt", () => {
  const params = P.parsePackage(pkg()).params;
  params.importedAt = "2026-12-08"; // the app sets this on import
  assert.equal(P.normalizeParams(params).importedAt, "2026-12-08");
  const file = P.toPackage(params);
  assert.deepEqual(plain(Object.keys(file).slice(0, 2)), ["schema", "label"]);
  assert.equal("example" in file, false);
  assert.equal("importedAt" in file, false);
  const back = P.parsePackage(JSON.stringify(file));
  assert.equal(back.ok, true);
  assert.deepEqual(plain(back.params), { ...plain(params), importedAt: "" });
  assert.deepEqual(plain(P.toPackage(back.params)), plain(file));
  // the example values export and import as well (then no longer as example)
  const example = P.parsePackage(JSON.stringify(P.toPackage(P.DEFAULT_PARAMS)));
  assert.equal(example.ok, true);
  assert.deepEqual(plain(example.params), { ...plain(P.DEFAULT_PARAMS), example: false });
});

test("settings import: the calculation in a settings file is checked strictly, as the app saves it", () => {
  // NEW-final-2: the app checks a settings file's own calculation like «Kalkulation importieren»
  // (CarifyModel.mergePricing, the schema added when it is missing). What the app saves and exports
  // (with example and importedAt) passes unchanged and is stamped with the day of the import.
  const saved = plain(P.normalizeParams({ ...pkg(), example: false, importedAt: "2026-12-01" }));
  const taken = M.mergePricing({}, { schema: P.SCHEMA, ...saved }, "2026-12-09");
  assert.equal(taken.ok, true);
  assert.deepEqual(plain(taken.settings.pricing), { ...saved, importedAt: "2026-12-09" });
  // a hand-written one with a label only is not filled up with example values
  const partial = M.mergePricing({}, { schema: P.SCHEMA, label: "Kollegen-Kalkulation", example: false }, "2026-12-09");
  assert.equal(partial.ok, false);
  assert.match(partial.error, /^Fehlende Felder: paymentFeePct, margins, cheapBonus\.belowChf, /);
  // out of range is refused, not corrected; a schema of another version still counts
  assert.equal(M.mergePricing({}, { ...saved, interestPct: 80 }, "2026-12-09").error, "Ungültiger Wert: interestPct (erlaubt 0–60)");
  assert.equal(M.mergePricing({}, { ...saved, schema: "carify-preisschaetzung/2" }, "2026-12-09").error, "Andere Version der Kalkulations-Datei – erwartet wird carify-preisschaetzung/1.");
});

test("per-km tariffs are 0 or within the unit range, in saved settings and import files alike", () => {
  // 0 (no per-km costs) imports, and saved settings with 0 export and import again
  const zero = pkg();
  zero.maintenance.perKmRp = 0;
  zero.maintenance.perKmRpPer10k = 0;
  const res = P.parsePackage(JSON.stringify(zero));
  assert.equal(res.ok, true);
  assert.deepEqual(plain(res.params.maintenance), { monthly: 40, perKmRp: 0, perKmRpPer10k: 0 });
  const saved = P.normalizeParams({ ...P.defaultParams(), maintenance: { monthly: 30, perKmRp: "0", perKmRpPer10k: 0 } });
  assert.deepEqual(plain(saved.maintenance), { monthly: 30, perKmRp: 0, perKmRpPer10k: 0 });
  const again = P.parsePackage(JSON.stringify(P.toPackage(saved)));
  assert.equal(again.ok, true);
  assert.deepEqual(plain(again.params.maintenance), plain(saved.maintenance));
  // with 0 Rappen per km the maintenance is the monthly amount alone
  const r = P.estimate(usedCar(), OPTS, saved);
  assert.ok(r.rows.every((x) => x.parts.maintenance === 30));
  // between 0 and the lower bound (likely CHF instead of Rappen) or out of range: a unit error
  const unit = (path, value) => {
    const data = pkg();
    data.maintenance[path] = value;
    return P.parsePackage(JSON.stringify(data)).error;
  };
  for (const value of [0.1, 0.0102, 1e-9, -1, 31]) assert.equal(unit("perKmRp", value), "Einheit prüfen: maintenance.perKmRp in Rappen pro km (0.2–30)", String(value));
  for (const value of [0.04, 1e-9, -0.5, 5.5]) assert.equal(unit("perKmRpPer10k", value), "Einheit prüfen: maintenance.perKmRpPer10k in Rappen pro km je CHF\u00a010\u2019000 Neupreis (0.05–5)", String(value));
  assert.equal(unit("perKmRp", "1.5"), "Ungültiger Wert: maintenance.perKmRp (erlaubt 0 oder 0.2–30)");
  for (const value of [0.2, 30]) assert.equal(unit("perKmRp", value), undefined);
  for (const value of [0.05, 5]) assert.equal(unit("perKmRpPer10k", value), undefined);
  // saved settings follow the same rule: such a value falls back to the example value
  const gap = P.normalizeParams({ maintenance: { monthly: 30, perKmRp: 0.1, perKmRpPer10k: 0.04 } });
  assert.deepEqual(plain(gap.maintenance), { monthly: 30, perKmRp: 1.5, perKmRpPer10k: 0.5 });
  assert.deepEqual(plain(P.normalizeParams({ maintenance: { perKmRp: 0.2, perKmRpPer10k: 0.05 } }).maintenance), { monthly: 30, perKmRp: 0.2, perKmRpPer10k: 0.05 });
});

test("labels are cut at 80 characters without a trailing space or half an emoji", () => {
  const label = (s) => P.normalizeParams({ label: s }).label;
  // the cut would end on the space after 79 characters
  assert.equal(label(`${"a".repeat(79)} bcd`), "a".repeat(79));
  // an emoji across the cut is dropped whole; a lone surrogate becomes U+FFFD
  assert.equal(label(`${"a".repeat(79)}🚗 und mehr`), "a".repeat(79));
  assert.equal(label("Kalkulation \ud83d 2026"), "Kalkulation \ufffd 2026");
  // control characters (also C1) and any whitespace collapse to one space
  assert.equal(label("  Kalkulation\u0085\t\u00a0Winter\n2026  "), "Kalkulation Winter 2026");
  for (const s of [`${"a".repeat(79)} bcd`, `${"🚗".repeat(50)}`, `x${"\u200b ".repeat(60)}`]) {
    const once = label(s);
    assert.ok(once.length <= 80 && once === once.trim(), JSON.stringify(s));
    assert.equal(label(once), once);
    // export and import keep it
    assert.equal(P.parsePackage(JSON.stringify(P.toPackage({ ...P.defaultParams(), label: s }))).params.label, once);
  }
});

test("labels keep visible text only: bidi, invisible and format characters go, emoji stay whole", () => {
  const label = (s) => P.normalizeParams({ label: s }).label;
  // the review files: a bidi override would turn the rest of the toast and the footnote around
  assert.equal(P.parsePackage({ ...pkg(), label: "Testwerte \u{202e}(erfunden) Q4" }).params.label, "Testwerte (erfunden) Q4");
  assert.equal(label("<img src=x onerror=alert(1)> \u{202e}0099 FHC"), "<img src=x onerror=alert(1)> 0099 FHC");
  // isolates, marks, zero-width characters, soft hyphen, BOM, tags and a variation selector without an emoji
  assert.equal(label("\u{2067}Kalk\u{ad}ulation\u{2069} \u{200e}Q4\u{200b} 2026\u{feff}\u{e0041}\u{fe0f}"), "Kalkulation Q4 2026");
  assert.equal(label("Winter\u{2060}\u{2066}2026\u{2069}"), "Winter2026");
  // emoji keep their joiners, skin tones and variation selectors; a joiner between other characters goes
  const emoji = ["\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}", "\u{2764}\u{fe0f}", "\u{1f44d}\u{1f3fd}", "\u{1f469}\u{1f3fd}\u{200d}\u{1f4bb}", "\u{1f3f3}\u{fe0f}\u{200d}\u{1f308}"];
  for (const e of emoji) assert.equal(label(`Team ${e} 2026`), `Team ${e} 2026`, JSON.stringify(e));
  assert.equal(label("a\u{200d}b \u{1f697}\u{200d} x \u{200d}\u{1f697}"), "ab \u{1f697} x \u{1f697}");
  // nothing visible left: the default label (settings) or the import label (file)
  assert.equal(label("\u{202e}\u{200b} \u{2066}"), "Beispielwerte");
  assert.equal(P.parsePackage({ ...pkg(), label: "\u{200b}\u{200b}" }).params.label, "Importierte Kalkulation");
  // a joiner left at the cut goes too, so the label is the same on the next round
  const cut = label(`${"x".repeat(77)}${emoji[0]}`);
  assert.equal(cut, `${"x".repeat(77)}\u{1f468}`);
  assert.equal(label(cut), cut);
});

test("property: labels are visible text, at most 80 characters, and stay the same (seeded, 3000 cases)", () => {
  let seed = 20261209;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const parts = ["a", "Kalkulation ", " ", "\t", "\u{a0}", "\u{85}", "\u{0}", "\u{200b}", "\u{200d}", "\u{200e}", "\u{202e}", "\u{2066}", "\u{2069}", "\u{ad}",
    "\u{feff}", "\u{fe0f}", "\u{fe0e}", "\u{e0041}", "\u{1f468}", "\u{1f3fd}", "\u{2764}", "\u{d83d}", "\u{de97}", "\u{1f697}", "\u{301}", "x".repeat(30)];
  const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
  const EP = /\p{Extended_Pictographic}/u;
  const SELECTOR = /[\u{fe0e}\u{fe0f}]/u;
  for (let i = 0; i < 3000; i++) {
    let s = "";
    for (let k = Math.floor(rnd() * 40); k > 0; k--) s += pick(parts);
    const at = `case ${i}: ${JSON.stringify(s)}`;
    const once = P.normalizeParams({ label: s }).label;
    assert.equal(P.normalizeParams({ label: once }).label, once, at);
    assert.ok(once.length <= 80 && once === once.trim() && !/\s\s/.test(once), at);
    // hidden characters only within an emoji: U+200D joins two, U+FE0E/U+FE0F follows one directly
    const chars = Array.from(once);
    chars.forEach((ch, j) => {
      if (!HIDDEN.test(ch)) return;
      const [prev = "", next = ""] = [chars[j - 1], chars[j + 1]];
      if (ch === "\u{200d}") assert.ok((EP.test(prev) || /\p{Emoji_Modifier}/u.test(prev) || SELECTOR.test(prev)) && EP.test(next), at);
      else assert.ok(SELECTOR.test(ch) && EP.test(prev), at);
    });
    // export and import keep it
    assert.equal(P.parsePackage(JSON.stringify(P.toPackage({ ...P.defaultParams(), label: s }))).params.label, once, at);
  }
});

test("property: any saved settings export with toPackage and import again unchanged (seeded, 600 cases)", () => {
  let seed = 81226;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const JUNK = [null, "", "abc", true, [], {}, NaN, Infinity, -Infinity, 1e300, -1e300, 5e-324, -0, "1e3", "12abc"];
  // a value for a numeric field: anywhere in or around the range, a bound, a Swiss string or junk
  const swiss = (n) => {
    const [i, d] = String(Math.abs(n)).split(".");
    return `${n < 0 ? "-" : ""}${i.replace(/\B(?=(\d{3})+(?!\d))/g, "'")}${d ? `${pick([".", ","])}${d}` : ""}`;
  };
  const number = (lo, hi) => {
    const span = hi - lo;
    const raw = pick([
      () => lo + rnd() * span,
      () => Math.round((lo + rnd() * span) * 100) / 100,
      () => lo,
      () => hi,
      () => 0,
      () => lo + rnd() * span * 0.02, // close to the lower bound (unit gaps)
      () => lo - 0.001 - rnd() * span,
      () => hi + 0.001 + rnd() * span,
    ])();
    const r = rnd();
    if (r < 0.1) return pick(JUNK);
    if (r < 0.25) return swiss(raw);
    if (r < 0.3) return ` ${raw} `;
    return raw;
  };
  const RANGES = {
    paymentFeePct: [0, 60],
    "cheapBonus.belowChf": [0, 1e7],
    "cheapBonus.addPct": [0, 60],
    "depreciation.base": [-3, 0],
    "depreciation.year1": [-3, 0],
    "depreciation.year2": [-3, 0],
    "depreciation.later": [-3, 0],
    "depreciation.kmFactor": [-3, 0],
    "depreciation.kmScale": [1, 1e7],
    "depreciation.evPerYear": [-3, 0],
    "depreciation.evBase": [-1, 1],
    interestPct: [0, 60],
    "maintenance.monthly": [0, 1e7],
    "maintenance.perKmRp": [0, 30],
    "maintenance.perKmRpPer10k": [0, 5],
    "taxes.yearly": [0, 1e7],
    "taxes.perPs": [0, 1e7],
    "oneTime.registration": [0, 1e7],
    "oneTime.handover": [0, 1e7],
    dealerMarkupPct: [0, 60],
    "insurance.yearly": [0, 1e7],
    "insurance.pctOfNewPrice": [0, 60],
    depreciationCoveragePct: [0, 150],
    kmPerYearTypical: [1000, 100000],
    "newPriceEstimate.maxAge": [1, 30],
    "newPriceEstimate.maxKm": [10000, 1e6],
    "newPriceEstimate.maxFactor": [1.2, 10],
  };
  const text = () => {
    const parts = ["Kalkulation", " ", "  ", "\t", "\n", "\u0085", "\u0000", "\u00a0", "Winter", "2026", "ä", "🚗", "\ud83d", "\ude97", "\u200b", "«", "x".repeat(int(1, 90))];
    let s = "";
    for (let k = int(0, 12); k > 0; k--) s += pick(parts);
    return s;
  };
  const list = (make, max) => Array.from({ length: int(0, max) }, make);
  const randomParams = () => {
    const input = {};
    for (const [path, [lo, hi]] of Object.entries(RANGES)) {
      if (rnd() < 0.15) continue; // missing
      const [group, leaf] = path.split(".");
      if (!leaf) input[path] = number(lo, hi);
      else {
        if (!Object.hasOwn(input, group)) input[group] = rnd() < 0.05 ? pick(["x", 42, null, []]) : {};
        if (input[group] && typeof input[group] === "object" && !Array.isArray(input[group])) input[group][leaf] = number(lo, hi);
      }
    }
    if (rnd() < 0.9) {
      input.margins = rnd() < 0.1 ? pick(JUNK) : list(() => (rnd() < 0.1 ? pick(JUNK) : { term: rnd() < 0.2 ? pick([0, 121, 1.5, "12", "x"]) : int(1, 120), pct: number(0, 60) }), 12);
    }
    if (rnd() < 0.8) input.kmOptions = rnd() < 0.1 ? pick(JUNK) : list(() => (rnd() < 0.15 ? pick([50, 25000, 750.5, "1'500", "x"]) : int(100, 20000)), 14);
    if (rnd() < 0.8) input.terms = rnd() < 0.1 ? pick([12, "24", ...JUNK]) : list(() => (rnd() < 0.15 ? pick([0, 121, 2.5, "36", null]) : int(1, 120)), 10);
    if (rnd() < 0.8) input.defaultKm = rnd() < 0.2 ? pick(JUNK) : pick([int(0, 30000), swiss(int(100, 20000))]);
    if (rnd() < 0.8) input.roundTo = pick([1, 5, 10, "5", "10", 2, 0, 10.5, null, "x"]);
    if (rnd() < 0.8) {
      if (!Object.hasOwn(input, "cheapBonus") || !input.cheapBonus || typeof input.cheapBonus !== "object" || Array.isArray(input.cheapBonus)) input.cheapBonus = {};
      input.cheapBonus.basis = pick(["price", "newPrice", "list", "", null, 1]);
    }
    if (rnd() < 0.8) input.label = rnd() < 0.1 ? pick([42, null, {}]) : text();
    if (rnd() < 0.5) input.example = pick([true, false, "true", 1]);
    if (rnd() < 0.5) input.importedAt = pick(["2026-12-08", "2024-02-29", "2026-02-29", "", "x", 20261208]);
    if (rnd() < 0.3) input.schema = pick(["carify-preisschaetzung/1", "carify-preisschaetzung/2", "x"]);
    if (rnd() < 0.2) input.extra = { a: 1 };
    if (rnd() < 0.1) {
      // own keys as JSON.parse creates them (Object.assign would set the prototype instead)
      for (const [key, value] of [["__proto__", { polluted: 1 }], ["constructor", { prototype: { polluted: 2 } }]]) {
        Object.defineProperty(input, key, { value, enumerable: true, writable: true, configurable: true });
      }
    }
    return input;
  };
  const strip = (params) => {
    const { example, importedAt, ...rest } = plain(params);
    return rest;
  };
  for (let i = 0; i < 600; i++) {
    const input = randomParams();
    const at = `case ${i}`;
    const saved = P.normalizeParams(input);
    assertClean(saved, at);
    // normalized settings stay as they are (the settings tab normalizes after every edit)
    assert.deepEqual(plain(P.normalizeParams(saved)), plain(saved), at);
    const file = P.toPackage(saved);
    // through a file as the app writes it: pretty-printed UTF-8, sometimes with a BOM
    const json = (rnd() < 0.2 ? "\ufeff" : "") + JSON.stringify(file, null, rnd() < 0.5 ? 2 : 0);
    const back = P.parsePackage(Buffer.from(json, "utf8").toString("utf8"));
    assert.equal(back.ok, true, `${at}: ${back.error}`);
    assert.equal(back.count, 32 + saved.margins.length, at);
    assert.equal(back.params.example, false, at);
    assert.equal(back.params.importedAt, "", at);
    assert.deepEqual(strip(back.params), strip(saved), at);
    assert.deepEqual(plain(P.toPackage(back.params)), plain(file), at);
  }
  assert.equal({}.polluted, undefined);
});

test("normalizeParams is tolerant: invalid fields fall back to their default, unknown keys are dropped", () => {
  const d = plain(P.DEFAULT_PARAMS);
  const n = P.normalizeParams({
    label: ` ${"x".repeat(200)}`,
    example: "true",
    importedAt: "2026-13-01",
    paymentFeePct: 75,
    interestPct: "4.5",
    margins: [{ term: 12, pct: 18 }, { term: 0, pct: 10 }, { term: 6, pct: 99 }, "x", [3, 20], { term: 3, pct: 20 }, { term: 12, pct: 19 }],
    cheapBonus: { belowChf: -5, addPct: 2, basis: "listing" },
    depreciation: { base: 0.2, year1: -0.2, kmScale: 0, evBase: -1.5, evPerYear: "abc" },
    maintenance: { perKmRp: 31, perKmRpPer10k: 4 },
    insurance: { pctOfNewPrice: 61 },
    depreciationCoveragePct: 151,
    kmPerYearTypical: 500,
    newPriceEstimate: { maxAge: 31, maxKm: 200000, maxFactor: 1.1 },
    kmOptions: [1000, 99, 1000, "2'000", 30000, 1.5],
    defaultKm: 1600,
    terms: [12, 0, 121, 6, 6],
    roundTo: 0,
    extra: { a: 1 },
  });
  assert.equal(n.schema, "carify-preisschaetzung/1");
  assert.equal(n.label, "x".repeat(80));
  assert.equal(n.example, false);
  assert.equal(n.importedAt, "");
  assert.equal(n.paymentFeePct, d.paymentFeePct);
  assert.equal(n.interestPct, 4.5);
  assert.deepEqual(plain(n.margins), [{ term: 3, pct: 20 }, { term: 12, pct: 19 }]);
  assert.deepEqual(plain(n.cheapBonus), { ...d.cheapBonus, addPct: 2 });
  assert.deepEqual(plain(n.depreciation), { ...d.depreciation, year1: -0.2 });
  assert.deepEqual(plain(n.maintenance), { ...d.maintenance, perKmRpPer10k: 4 });
  assert.equal(n.insurance.pctOfNewPrice, d.insurance.pctOfNewPrice);
  assert.equal(n.depreciationCoveragePct, 100);
  assert.equal(n.kmPerYearTypical, 15000);
  assert.deepEqual(plain(n.newPriceEstimate), { maxAge: 8, maxKm: 200000, maxFactor: 4 });
  assert.deepEqual(plain(n.kmOptions), [1000, 2000]);
  assert.equal(n.defaultKm, 2000); // nearest option to 1'600
  assert.deepEqual(plain(n.terms), [6, 12]);
  assert.equal(n.roundTo, 1);
  assert.equal("extra" in n, false);
  // nothing usable: the example defaults, also flagged as example
  for (const junk of [null, undefined, 42, "x", [1, 2]]) assert.deepEqual(plain(P.normalizeParams(junk)), d);
  assert.equal(P.normalizeParams({}).example, false);
  assert.equal(P.normalizeParams(P.DEFAULT_PARAMS).example, true);
  assert.deepEqual(plain(P.normalizeParams(P.DEFAULT_PARAMS)), d);
  assert.equal(P.normalizeParams({ importedAt: "2026-12-08", defaultKm: 2000 }).importedAt, "2026-12-08");
  assert.equal(P.normalizeParams({ defaultKm: 2000 }).defaultKm, 2000);
  assert.equal(P.normalizeParams({ margins: [] }).margins.length, 8);
});

test("normalizeParams and parsePackage ignore __proto__, constructor and prototype keys", () => {
  const evil = '{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"prototype":{"polluted":4},"depreciation":{"__proto__":{"polluted":3},"base":-0.2},"margins":[{"__proto__":{"pct":1},"term":3,"pct":12}]}';
  const n = P.normalizeParams(JSON.parse(evil));
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf(n).polluted, undefined); // Object.prototype inside the vm
  assert.equal(n.polluted, undefined);
  assert.equal(n.depreciation.polluted, undefined);
  assert.equal(Object.hasOwn(n, "constructor") || Object.hasOwn(n, "prototype") || Object.hasOwn(n, "__proto__"), false);
  assert.equal(n.depreciation.base, -0.2);
  assert.deepEqual(plain(n.margins), [{ term: 3, pct: 12 }]);
  const file = JSON.stringify(pkg()).replace(/^\{/, '{"__proto__":{"polluted":5},');
  assert.deepEqual(plain(P.parsePackage(file)), { ok: false, error: "Unbekannte Felder: __proto__" });
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf(P.defaultParams()).polluted, undefined);
});

test("DEFAULT_PARAMS are frozen public example values; defaultParams() is a fresh copy", () => {
  const d = P.DEFAULT_PARAMS;
  assert.equal(P.SCHEMA, "carify-preisschaetzung/1");
  assert.deepEqual(plain(d), {
    schema: "carify-preisschaetzung/1",
    label: "Beispielwerte",
    example: true,
    importedAt: "",
    paymentFeePct: 2,
    margins: [1, 3, 6, 12, 18, 24, 36, 48].map((term) => ({ term, pct: 15 })),
    cheapBonus: { belowChf: 40000, addPct: 0, basis: "price" },
    depreciation: { base: -0.15, year1: -0.15, year2: -0.08, later: -0.05, kmFactor: -0.3, kmScale: 50000, evPerYear: -0.04, evBase: 0 },
    interestPct: 3.5,
    maintenance: { monthly: 30, perKmRp: 1.5, perKmRpPer10k: 0.5 },
    taxes: { yearly: 300, perPs: 0.5 },
    oneTime: { registration: 150, handover: 250 },
    dealerMarkupPct: 0,
    insurance: { yearly: 1200, pctOfNewPrice: 2 },
    depreciationCoveragePct: 100,
    kmPerYearTypical: 15000,
    newPriceEstimate: { maxAge: 8, maxKm: 150000, maxFactor: 4 },
    kmOptions: [500, 750, 1000, 1250, 1500, 1750, 2000, 2500, 3000, 3500, 4000, 5000],
    defaultKm: 1750,
    terms: [1, 3, 6, 12, 18, 24, 36, 48],
    roundTo: 1,
  });
  for (const part of [d, d.margins, d.margins[0], d.cheapBonus, d.depreciation, d.newPriceEstimate, d.kmOptions, d.terms]) assert.ok(Object.isFrozen(part));
  assert.throws(() => {
    d.paymentFeePct = 9;
  });
  assert.throws(() => {
    d.margins[0].pct = 9;
  });
  const copy = P.defaultParams();
  assert.ok(!Object.isFrozen(copy) && !Object.isFrozen(copy.margins[0]));
  copy.margins[0].pct = 99;
  copy.depreciation.base = -1;
  assert.equal(P.defaultParams().margins[0].pct, 15);
  assert.equal(P.DEFAULT_PARAMS.depreciation.base, -0.15);
  assert.notEqual(P.defaultParams(), P.defaultParams());
});
