import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadLib } from "./load.mjs";

// Same order as index.html: the default settings carry the example values of pricing.js.
const ctx = loadLib("format.js", "pricing.js", "defaults.js", "model.js");
const M = ctx.CarifyModel;
const D = ctx.CarifyDefaults;
const P = ctx.CarifyPricing;
// Objects from the vm context have other prototypes; compare plain copies.
const plain = (v) => JSON.parse(JSON.stringify(v));
const NB = "\u00a0";

// Fake data only – never real customers or CARIFY prices in tests.
function settingsWithTeam() {
  return M.mergeSettings({
    schema: "carify-offerten/1",
    company: { name: "CARIFY", legalName: "Muster Abo AG", street: "Teststrasse 1", zip: "9999", city: "Testhausen" },
    team: [{ id: "t1", name: "Alex Beispiel", role: "Key Account Manager", phone: "+41 00 000 00 00", email: "alex@example.test" }],
    defaults: { extraKmRate: 0.5 },
  });
}

function offerFixture(settings) {
  const doc = M.newDocument("offer", settings, "2026-10-24");
  doc.customer.company = "Beispiel GmbH";
  doc.contact = { salutation: "Frau", firstName: "Maria", lastName: "Muster", email: "" };
  const v = doc.offer.vehicles[0];
  v.model = "TESTMARKE Kombi Line";
  v.year = "2026";
  v.fuel = "Benzin";
  v.gearbox = "Automatik";
  v.kms = [1000, 1750];
  v.rows = [
    { months: 12, prices: { 1000: 690, 1750: 760 }, insurance: 30 },
    { months: 3, prices: { 1000: 800, 1750: null }, insurance: null },
    { months: 24, prices: { 1000: null, 1750: null }, insurance: null },
  ];
  return doc;
}

// Calculation file for the Preisschätzung with invented values (schema carify-preisschaetzung/1).
const PRICING_FILE = new URL("./fixtures/pricing.fake.json", import.meta.url);
const pricingFixture = () => JSON.parse(readFileSync(PRICING_FILE, "utf8"));

test("mergeSettings rejects files without schema and keeps defaults for missing keys", () => {
  assert.throws(() => M.mergeSettings({ foo: 1 }), /schema/);
  assert.throws(() => M.mergeSettings([1, 2]), /schema/);
  const s = M.mergeSettings({ schema: "carify-offerten/1", company: { city: "Testhausen", hacker: "x" }, unknown: 1 });
  assert.equal(s.company.city, "Testhausen");
  assert.equal(s.company.hacker, undefined);
  assert.equal(s.unknown, undefined);
  assert.deepEqual(plain(s.defaults.terms), plain(D.settings().defaults.terms));
  assert.ok(s.texts.de.letterBody.includes("{{inhalt}}"));
});

test("mergeSettings ignores __proto__ and constructor keys", () => {
  const evil = JSON.parse('{"schema":"carify-offerten/1","__proto__":{"polluted":1},"company":{"__proto__":{"polluted":2}},"texts":{"__proto__":{"polluted":3},"de":{"constructor":{"x":1}}}}');
  const s = M.mergeSettings(evil);
  assert.equal(({}).polluted, undefined);
  assert.equal(s.polluted, undefined);
  assert.equal(s.company.polluted, undefined);
  assert.equal(s.texts.polluted, undefined);
  assert.equal(typeof s.texts.de.constructor, "function");
});

test("imports never change the built-in default texts", () => {
  M.mergeSettings({ schema: "carify-offerten/1", texts: { de: { footerClaim: "FIRMA" } } });
  const s = M.mergeSettings(null);
  s.texts.fr.coverButton = "EDITED";
  assert.equal(D.settings().texts.de.footerClaim, "");
  assert.notEqual(D.settings().texts.fr.coverButton, "EDITED");
  assert.equal(M.mergeSettings({ schema: "carify-offerten/1" }).texts.de.footerClaim, "");
});

test("mergeSettings keeps the shape when a file has null or wrong types", () => {
  const s = M.mergeSettings({ schema: "carify-offerten/1", company: null, defaults: { insurancePackages: null, terms: "3,6", vatRate: "8.1", extraKmRate: 0.6 } });
  assert.equal(typeof s.company, "object");
  assert.ok(Array.isArray(s.defaults.insurancePackages));
  assert.ok(Array.isArray(s.defaults.terms));
  assert.equal(s.defaults.vatRate, 8.1);
  assert.equal(s.defaults.extraKmRate, 0.6);
  const doc = M.normalizeDocument({ type: "contract", contact: null, contract: { number: 213044, noticePeriod: "14 Tage" } }, s);
  assert.equal(doc.contract.number, "213044");
  assert.equal(typeof doc.contact, "object");
  assert.doesNotThrow(() => M.validate(doc, s));
});

test("mergeSettings lets a settings file override and extend texts", () => {
  const s = M.mergeSettings({ schema: "carify-offerten/1", texts: { de: { footerClaim: "Hallo", extraKey: "x" } } });
  assert.equal(M.texts(s, "de").footerClaim, "Hallo");
  assert.equal(M.texts(s, "de").extraKey, "x");
  // French falls back to German only for keys French does not have
  assert.equal(M.texts(s, "fr").coverButton, D.settings().texts.fr.coverButton);
});

test("fill replaces known placeholders and blanks unknown ones", () => {
  assert.equal(M.fill("Hallo {{ name }}, {{x}}!", { name: "Welt" }), "Hallo Welt, !");
});

test("richText: paragraphs, bullets, bold and list expansion", () => {
  const blocks = M.richText("A **fett** B\nzweite Zeile\n\n• eins\n- zwei\n\n{{inhalt}}", {}, { inhalt: ["X", "Y"] });
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, "p");
  assert.deepEqual(plain(blocks[0].lines[0]), [{ text: "A " }, { text: "fett", bold: true }, { text: " B" }]);
  assert.equal(blocks[0].lines.length, 2);
  assert.equal(blocks[1].type, "list");
  assert.equal(blocks[1].items.length, 2);
  assert.equal(blocks[2].type, "list");
  assert.deepEqual(plain(blocks[2].items), [[{ text: "X" }], [{ text: "Y" }]]);
});

test("salutation per language and gender", () => {
  const s = settingsWithTeam();
  const doc = M.newDocument("offer", s, "2026-10-24");
  const t = M.texts(s, "de");
  assert.equal(M.salutation(doc, t), "Sehr geehrte Damen und Herren");
  doc.contact = { salutation: "Herr", firstName: "", lastName: "Muster" };
  assert.equal(M.salutation(doc, t), "Sehr geehrter Herr Muster");
  doc.contact.salutation = "Frau";
  assert.equal(M.salutation(doc, M.texts(s, "fr")), "Bonjour Madame Muster,");
  assert.equal(M.salutation(doc, M.texts(s, "en")), "Dear Ms Muster");
});

test("offerView hides unpriced terms, sorts them and computes VAT", () => {
  const s = settingsWithTeam();
  const doc = offerFixture(s);
  doc.offer.vatMode = "both";
  const view = M.offerView(doc, s);
  const rows = view.vehicles[0].rows;
  assert.deepEqual(plain(rows.map((r) => r.months)), [3, 12]);
  assert.equal(rows[1].lines[0].priceIncl, 746); // 690 × 1.081 = 745.89, rounded up
  assert.deepEqual(plain(view.columns), ["vehicle", "term", "km", "priceExcl", "priceIncl"]);
  assert.equal(view.vehicles[0].sub, "2026 - Benzin - Automatik");
  assert.equal(view.vars.zum_fahrzeug, "zum gewünschten Fahrzeug");
  assert.equal(view.vars.gueltig_bis, "29.10.2026");
  assert.match(view.footnotes[0], /indikative Offerte ist 5 Tage gültig \(bis 29\.10\.2026\)/);
  doc.offer.hideEmptyRows = false;
  assert.deepEqual(plain(M.offerView(doc, s).vehicles[0].rows.map((r) => r.months)), [3, 12, 24]);
});

test("offerView: insurance column only when a value exists, plural wording", () => {
  const s = settingsWithTeam();
  const doc = offerFixture(s);
  doc.offer.insuranceDisplay = "column";
  assert.ok(M.offerView(doc, s).columns.includes("insurance"));
  doc.offer.vehicles[0].rows.forEach((r) => (r.insurance = null));
  assert.ok(!M.offerView(doc, s).columns.includes("insurance"));
  doc.offer.vehicles.push(M.newVehicle(s));
  doc.offer.vehicles[1].model = "Zweites Auto";
  assert.equal(M.offerView(doc, s).vars.zum_fahrzeug, "zu den gewünschten Fahrzeugen");
});

test("offerView drops non-https links", () => {
  const s = settingsWithTeam();
  const doc = offerFixture(s);
  doc.offer.vehicles[0].link = "javascript:alert(1)";
  assert.equal(M.offerView(doc, s).vehicles[0].link, "");
  doc.offer.vehicles[0].link = "https://example.test/auto";
  assert.equal(M.offerView(doc, s).vehicles[0].link, "https://example.test/auto");
});

test("contract from offer takes the chosen combinations", () => {
  const s = settingsWithTeam();
  const offer = offerFixture(s);
  const options = M.offerOptions(offer);
  assert.equal(options.length, 3);
  const pick = options.find((o) => o.months === 12 && o.km === 1750);
  const contract = M.contractFromOffer(offer, [pick.key], s, "2026-10-25");
  assert.equal(contract.type, "contract");
  assert.equal(contract.customer.company, "Beispiel GmbH");
  assert.equal(contract.contract.km, 1750);
  assert.equal(contract.contract.months, 12);
  assert.equal(contract.contract.insuranceSurcharge, 30);
  assert.equal(contract.contract.items.length, 1);
  assert.equal(contract.contract.items[0].rate, 760);
  assert.equal(contract.contract.items[0].model, "TESTMARKE Kombi Line - Benzin & Automatik");
  assert.equal(contract.contract.items[0].extraKmRate, 0.5);
  assert.equal(contract.contractMismatch, false);
  // the offer is untouched
  contract.customer.company = "x";
  assert.equal(offer.customer.company, "Beispiel GmbH");
  // picks with different terms are flagged
  const other = options.find((o) => o.months === 3);
  assert.equal(M.contractFromOffer(offer, [pick.key, other.key], s).contractMismatch, true);
});

test("contractView: one vehicle, several of one model, model groups", () => {
  const s = settingsWithTeam();
  const doc = M.newDocument("contract", s, "2026-10-24");
  Object.assign(doc.contract, { number: "0123456", start: "2026-11-01", km: 2500, months: 3, insurance: "OPTIMUM", packageType: "Flex" });
  Object.assign(doc.contract.items[0], { model: "Modell A", rate: 1230 });
  let view = M.contractView(doc, s);
  let text = JSON.stringify(plain(view.rateBlocks));
  assert.ok(text.includes(`CHF${NB}1’230 pro Monat`), text);
  assert.ok(text.includes(`CHF${NB}0.50 pro km`));
  assert.ok(!text.includes("je Fahrzeug"));
  assert.equal(view.grid[0].lines[0], "Modell A");
  assert.equal(view.grid[1].lines[0], "01.11.2026");
  assert.equal(view.grid[2].lines[0], "2’500");
  assert.equal(view.carify.address, "Teststrasse 1 | 9999 Testhausen | CH");

  doc.contract.items[0].qty = 2;
  doc.contract.insuranceSurcharge = 75;
  doc.contract.packageSurcharge = 29;
  doc.contract.startMonthOnly = true;
  view = M.contractView(doc, s);
  text = JSON.stringify(plain(view.rateBlocks));
  assert.ok(text.includes("je Fahrzeug"));
  assert.ok(text.includes("Versicherungs-Upgrade"));
  assert.ok(text.includes("Flex-Paket"));
  assert.equal(view.grid[0].lines[0], "2x Modell A");
  assert.equal(view.grid[1].lines[0], "November 2026");
  assert.equal(view.grid[2].lines[0], "je 2’500");
  assert.equal(view.grid[4].lines[0], "OPTIMUM (+75 CHF)");
  assert.equal(view.grid[5].lines[0], "Flex (+29 CHF)");

  doc.contract.items.push(Object.assign(M.newContractItem(s), { qty: 1, model: "Modell B", rate: 949, extraKmRate: 0.6 }));
  doc.contract.vatMode = "incl";
  doc.contract.items[1].start = "2027-02-01";
  doc.contract.items[1].plan = "Fix";
  view = M.contractView(doc, s);
  text = JSON.stringify(plain(view.rateBlocks));
  assert.equal(view.vehicleCount, 3);
  // several models: compact table, the text points to it
  assert.deepEqual(plain(view.table.columns.map((c) => c.key)), ["qty", "model", "start", "plan", "rate", "extraKm"]);
  assert.deepEqual(plain(view.table.rows[0]), ["2", "Modell A", "November 2026", "–", `CHF${NB}1’230`, `CHF${NB}0.50`]);
  assert.deepEqual(plain(view.table.rows[1]), ["1", "Modell B", "Februar 2027", "Fix", `CHF${NB}949`, `CHF${NB}0.60`]);
  assert.ok(text.includes("gemäss der Aufstellung oben"));
  assert.ok(text.includes("inkl. MwSt"));
  assert.ok(!view.grid.some((g) => g.label === "Fahrzeugmodell"));
});

test("contract VAT switch converts all amounts exactly and back", () => {
  const s = settingsWithTeam();
  const doc = M.newDocument("contract", s, "2026-10-24");
  Object.assign(doc.contract, { insuranceSurcharge: 30, packageSurcharge: 29, downPayment: 5000 });
  Object.assign(doc.contract.items[0], { model: "A", rate: 691, extraKmRate: 0.5 });
  M.setContractVat(doc, "incl", 8.1);
  assert.equal(doc.contract.vatMode, "incl");
  assert.equal(doc.contract.items[0].rate, 747); // 691 × 1.081 = 746.97, rounded up
  assert.equal(doc.contract.items[0].extraKmRate, 0.54); // per km stays exact
  assert.equal(doc.contract.insuranceSurcharge, 33);
  assert.equal(doc.contract.downPayment, 5405);
  M.setContractVat(doc, "incl", 8.1); // no double conversion
  assert.equal(doc.contract.items[0].rate, 747);
  M.setContractVat(doc, "excl", 8.1);
  assert.equal(doc.contract.items[0].rate, 691);
  assert.equal(doc.contract.insuranceSurcharge, 30);
  assert.equal(doc.contract.packageSurcharge, 29);
  assert.equal(doc.contract.downPayment, 5000);
  // every whole amount comes back unchanged, incl. amounts are always whole francs
  for (let n = 1; n <= 3000; n++) {
    const incl = M.vatIncl(n, 8.1);
    assert.ok(Number.isInteger(incl) && incl >= Math.round(n * 108.1) / 100, `incl ${n}`); // sub-cent fractions do not count
    assert.equal(M.vatExcl(incl, 8.1), n, `back ${n}`);
  }
});

test("vatExcl gives every whole incl. amount back: the largest whole franc, else the largest cent amount", () => {
  // All excl. amounts in cents that vatIncl turns into `incl`, by brute force around incl / (1 + rate).
  const sources = (incl, rate) => {
    const out = [];
    const lo = Math.floor(((incl - 1) / (1 + rate / 100)) * 100) - 3;
    const hi = Math.ceil((incl / (1 + rate / 100)) * 100) + 3;
    for (let c = lo; c <= hi; c++) if (M.vatIncl(c / 100, rate) === incl) out.push(c);
    return out;
  };
  for (const rate of [8.1, 7.7, 2.6]) {
    let covered = 0;
    let noWhole = 0;
    for (let x = 100; x <= 3000; x++) {
      const at = `${x} at ${rate} %`;
      const cents = sources(x, rate);
      if (!cents.length) continue; // no excl. amount gives x: nothing to come back to
      covered += 1;
      const wholes = cents.filter((c) => c % 100 === 0);
      if (!wholes.length) noWhole += 1;
      const excl = M.vatExcl(x, rate);
      assert.equal(M.vatIncl(excl, rate), x, at);
      assert.equal(excl, Math.max(...(wholes.length ? wholes : cents)) / 100, at);
    }
    assert.equal(covered, 2901, `${rate} %: some excl. amount gives every whole amount`);
    assert.ok(noWhole > 50, `${rate} %: vatIncl skips whole amounts (${noWhole})`);
  }
  // These came back one franc higher: the quotient rounded to the cent overshoots (605 x 1.081 = 654.005).
  for (const [incl, rate, excl] of [[654, 8.1, 604.99], [147, 8.1, 135.98], [1082, 8.1, 1000.92], [224, 7.7, 207.98], [826, 7.7, 766.94]]) {
    assert.equal(M.vatExcl(incl, rate), excl, `${incl} at ${rate} %`);
    assert.equal(M.vatIncl(excl, rate), incl, `${incl} at ${rate} %`);
  }
  // unchanged: whole francs where one fits, the exact quotient for amounts with cents, null for no number
  assert.equal(M.vatExcl(747, 8.1), 691);
  assert.equal(M.vatExcl(748, 8.1), 691.95);
  assert.equal(M.vatExcl(747.5, 8.1), 691.49);
  assert.equal(M.vatExcl(0, 8.1), 0);
  assert.equal(M.vatExcl(500, 0), 500);
  for (const junk of [null, undefined, "747", NaN, Infinity]) assert.equal(M.vatExcl(junk, 8.1), null);
});

test("contract VAT switch: every whole amount typed incl. VAT comes back after excl. and incl. again", () => {
  const s = settingsWithTeam();
  const doc = M.newDocument("contract", s, "2026-10-24");
  const c = doc.contract;
  for (const rate of [8.1, 7.7]) {
    for (let x = 100; x <= 3000; x++) {
      const at = `${x} at ${rate} %`;
      c.vatMode = "incl";
      Object.assign(c, { insuranceSurcharge: x, packageSurcharge: x + 1, downPayment: x * 10 });
      Object.assign(c.items[0], { rate: x, extraKmRate: 0.54 });
      M.setContractVat(doc, "excl", rate);
      assert.equal(c.vatMode, "excl", at);
      M.setContractVat(doc, "incl", rate);
      assert.deepEqual([c.items[0].rate, c.insuranceSurcharge, c.packageSurcharge, c.downPayment], [x, x, x + 1, x * 10], at);
    }
  }
  c.vatMode = "incl";
  c.items[0].rate = 654;
  M.setContractVat(doc, "excl", 8.1);
  assert.equal(c.items[0].rate, 604.99); // 605 would come back as 655
});

test("vatExcl follows the same rule as the dealer wish of the Preisschätzung (excl. amount of D)", () => {
  // On the term of a dealer wish, CarifyPricing sets D incl. = wish and D excl. by the same rule.
  const car = { price: 30000, firstReg: "2022-01", km: 40000, ps: 150, fuel: "petrol" };
  let compared = 0;
  for (const rate of [8.1, 7.7]) {
    for (let wish = 100; wish <= 3000; wish += rate === 8.1 ? 1 : 7) {
      const options = { start: "2026-12-09", vatRate: rate, kmPerMonth: 1000, terms: [12], dealerRequest: { term: 12, dIncl: wish } };
      const row = P.estimate(car, options).rows[0];
      if (row.dIncl !== wish) continue; // a wish outside the allowed factor is not applied
      compared += 1;
      assert.equal(row.dExcl, M.vatExcl(wish, rate), `${wish} at ${rate} %`);
    }
  }
  assert.ok(compared > 3000, `${compared} wishes`);
});

test("insurance upgrade note sits under the model", () => {
  const s = settingsWithTeam();
  const doc = offerFixture(s);
  doc.offer.insuranceDisplay = "note";
  let v = M.offerView(doc, s).vehicles[0];
  assert.ok(v.insuranceNotes.length >= 1);
  assert.match(v.insuranceNotes[0], /^Versicherungs-Upgrade \+ \d+ CHF/);
  doc.offer.vehicles[0].rows.forEach((r) => (r.insurance = 40));
  v = M.offerView(doc, s).vehicles[0];
  assert.deepEqual(plain(v.insuranceNotes), [`Versicherungs-Upgrade +${NB}40${NB}CHF`]);
});

test("Fix/Flex and start per vehicle go from the offer into the contract", () => {
  const s = settingsWithTeam();
  const offer = offerFixture(s);
  const v = offer.offer.vehicles[0];
  v.start = "2027-03-01";
  v.rows.forEach((r) => (r.plan = r.months >= 12 ? "fix" : "Flex"));
  const norm = M.normalizeDocument(M.clone(offer), s);
  assert.equal(norm.offer.vehicles[0].rows.find((r) => r.months === 12).plan, "Fix");
  const view = M.offerView(norm, s);
  assert.ok(view.columns.includes("plan"));
  assert.equal(view.vehicles[0].start, "01.03.2027");
  const pick = M.offerOptions(norm).find((o) => o.months === 12);
  const contract = M.contractFromOffer(norm, [pick.key], s);
  assert.equal(contract.contract.items[0].plan, "Fix");
  assert.equal(contract.contract.start, "2027-03-01");
  assert.equal(contract.contract.items[0].start, "");
});

test("offer date follows today until it is set by hand", () => {
  const s = settingsWithTeam();
  const doc = M.newDocument("offer", s, "2026-11-01");
  assert.equal(doc.dateAuto, true);
  assert.equal(M.refreshDate(doc, "2026-11-25"), true);
  assert.equal(doc.date, "2026-11-25");
  doc.dateAuto = false;
  assert.equal(M.refreshDate(doc, "2026-12-01"), false);
  assert.equal(doc.date, "2026-11-25");
  assert.equal(M.newDocument("contract", s, "2026-11-01").dateAuto, false);
});

test("catalog is listed alphabetically", () => {
  const list = [{ model: "VW Golf" }, { model: "audi A4" }, { model: "Audi A10" }, { model: "BMW X1" }];
  assert.deepEqual(plain(M.sortedCatalog(list).map((x) => x.v.model)), ["audi A4", "Audi A10", "BMW X1", "VW Golf"]);
  assert.deepEqual(plain(M.sortedCatalog(list).map((x) => x.index)), [1, 2, 3, 0]);
});

test("VAT incl: surcharges are converted too, also when creating the contract", () => {
  const s = settingsWithTeam();
  const offer = offerFixture(s);
  offer.offer.vatMode = "incl";
  offer.offer.privateSurcharge = 30;
  const view = M.offerView(offer, s);
  const row12 = view.vehicles[0].rows.find((r) => r.months === 12);
  assert.equal(row12.insurance, 33);
  assert.ok(view.notes[0].includes(`CHF${NB}33`));
  const pick = M.offerOptions(offer).find((o) => o.months === 12 && o.km === 1000);
  const contract = M.contractFromOffer(offer, [pick.key], s);
  assert.equal(contract.contract.vatMode, "incl");
  assert.equal(contract.contract.items[0].rate, 746);
  assert.equal(contract.contract.insuranceSurcharge, 33);
  assert.equal(contract.contract.items[0].extraKmRate, 0.54);
  offer.offer.vatMode = "both";
  assert.match(M.offerView(offer, s).vars.mwst_hinweis, /8\.1% MwSt/);
});

test("contract from offer flags different insurance surcharges", () => {
  const s = settingsWithTeam();
  const offer = offerFixture(s);
  const options = M.offerOptions(offer);
  const a = options.find((o) => o.months === 12 && o.km === 1000); // insurance 30
  const b = options.find((o) => o.months === 3 && o.km === 1000); // no insurance, other term
  assert.equal(M.contractFromOffer(offer, [a.key, b.key], s).contractMismatch, true);
});

test("notice period is written per language", () => {
  const s = settingsWithTeam();
  const doc = M.newDocument("contract", s, "2026-10-24");
  Object.assign(doc.contract.items[0], { model: "A", rate: 500 });
  const rate = (lang) => {
    doc.lang = lang;
    return JSON.stringify(plain(M.contractView(doc, s).rateBlocks));
  };
  assert.ok(rate("de").includes("14 Tage"));
  assert.ok(rate("fr").includes("14 jours"));
  assert.ok(rate("en").includes("14 days"));
  doc.contract.noticePeriod = "2 Monate";
  assert.ok(rate("de").includes("2 Monate"));
});

test("package surcharge needs a package type", () => {
  const s = settingsWithTeam();
  const doc = M.newDocument("contract", s, "2026-10-24");
  doc.contract.packageSurcharge = 29;
  doc.contract.packageType = "";
  assert.ok(M.validate(doc, s).some((i) => i.field === "contract.packageType"));
});

test("contract kinds: adjustment and takeover", () => {
  const s = settingsWithTeam();
  const doc = M.newDocument("contract", s, "2026-10-24");
  Object.assign(doc.contract, { number: "0123456", start: "2027-03-31", km: 1000, months: "12 + Verlängerung" });
  Object.assign(doc.contract.items[0], { model: "Modell A", rate: 800 });
  let view = M.contractView(doc, s);
  assert.equal(view.subtitle, "Vertrag Nr. 0123456");
  assert.equal(view.intro, "CARIFY stellt dem Abo-Nehmer diese Fahrzeuge zur Verfügung:");

  doc.contract.kind = "adjustment";
  view = M.contractView(doc, s);
  assert.equal(view.subtitle, "Vertrag Nr. 0123456 – Anpassung");
  assert.equal(view.intro, "Die Anpassung betrifft diese Fahrzeuge:");
  assert.equal(view.grid[1].label, "Mindestlaufzeit bis");
  assert.equal(view.grid[3].lines[0], "12 + Verlängerung");
  assert.equal(M.fileName(Object.assign(doc, { customer: { ...doc.customer, company: "Beispiel GmbH" } }), s), "CARIFY Vertrag - Beispiel GmbH - Anpassung");

  doc.contract.kind = "takeover";
  doc.contract.number = "";
  doc.contract.vehicleIds = "12345, 67890";
  doc.contract.downPayment = 5000;
  view = M.contractView(doc, s);
  assert.equal(view.subtitle, "Vertragsanpassung");
  assert.equal(view.intro, "Der Abo-Nehmer übernimmt diese bestehenden Abos:");
  assert.equal(view.grid[1].label, "Änderungsdatum");
  assert.equal(view.grid[2].label, "Fahrzeug-ID");
  assert.equal(view.grid[2].lines[0], "12345, 67890");
  assert.ok(JSON.stringify(plain(view.rateBlocks)).includes("Anzahlung"));
  assert.ok(!M.validate(doc, s).some((i) => i.field === "contract.number"));
  assert.equal(M.fileName(doc, s), "CARIFY Vertragsanpassung - Beispiel GmbH");
});

test("fileName follows the existing naming and is file-system safe", () => {
  const s = settingsWithTeam();
  const offer = offerFixture(s);
  assert.equal(M.fileName(offer, s), "Offerte Muster (Beispiel GmbH)");
  offer.customer.company = "A/B AG";
  assert.equal(M.fileName(offer, s), "Offerte Muster (A B AG)");
  const contract = M.newDocument("contract", s, "2026-10-24");
  contract.customer.company = "Beispiel GmbH";
  assert.equal(M.fileName(contract, s), "CARIFY Vertrag - Beispiel GmbH");
  const empty = M.newDocument("offer", s, "2026-10-24");
  assert.equal(M.fileName(empty, s), "Offerte 24.10.2026");
  const adj = M.newDocument("contract", s, "2026-10-24");
  adj.contract.kind = "adjustment";
  assert.equal(M.fileName(adj, s), "CARIFY Vertrag - Anpassung 24.10.2026");
});

test("emailText fills salutation, vehicle wording and validity", () => {
  const s = settingsWithTeam();
  const mail = M.emailText(offerFixture(s), s);
  assert.equal(mail.subject, "Ihre CARIFY Offerte – Beispiel GmbH");
  assert.match(mail.body, /^Sehr geehrte Frau Muster/);
  assert.match(mail.body, /5 Tage gültig/);
  assert.match(mail.body, /Alex Beispiel$/);
  const follow = M.emailText(offerFixture(s), s, "followup");
  assert.equal(follow.subject, "Ihre CARIFY Offerte vom 24.10.2026 – Beispiel GmbH");
  assert.match(follow.body, /Offerte vom 24\.10\.2026/);
});

test("validate lists what is missing", () => {
  const s = settingsWithTeam();
  const offer = M.newDocument("offer", s, "2026-10-24");
  const fields = M.validate(offer, s).map((i) => i.field);
  assert.ok(fields.includes("customer.company"));
  assert.ok(fields.includes("vehicles.0.model"));
  assert.ok(fields.includes("vehicles.0.prices"));
  assert.deepEqual(plain(M.validate(offerFixture(s), s)), []);

  const contract = M.newDocument("contract", s, "2026-10-24");
  const cf = M.validate(contract, s).map((i) => i.field);
  assert.ok(cf.includes("contract.number"));
  assert.ok(cf.includes("contract.start"));
  assert.ok(cf.includes("items.0.rate"));
  assert.ok(!cf.includes("items.0.extraKmRate"));
});

test("normalizeDocument repairs partial drafts", () => {
  const s = settingsWithTeam();
  const doc = M.normalizeDocument({ type: "offer", lang: "xx", offer: { vehicles: [{ model: "X", kms: ["1000"], rows: [{ months: "6", prices: { 1000: "1'234" } }] }] } }, s);
  assert.equal(doc.lang, "de");
  assert.equal(doc.offer.vehicles[0].rows[0].months, 6);
  assert.equal(doc.offer.vehicles[0].rows[0].prices[1000], 1234);
  assert.equal(doc.offer.sections.cover, true);
  assert.throws(() => M.normalizeDocument({ type: "nope" }, s));
});

test("design package only changes the branding and keeps team, catalog and texts", () => {
  const px = "data:image/png;base64,iVBORw0KGgo=";
  const base = settingsWithTeam();
  const pkg = { schema: "carify-offerten-design/1", branding: { coverLayout: "page", chartImage: px, badges: [{ type: "swiss", label: "Test", image: px }] }, team: [] };
  assert.equal(M.isDesignPackage(pkg), true);
  assert.equal(M.isDesignPackage({ schema: "carify-offerten/1" }), false);
  const next = M.mergeDesign(base, pkg);
  assert.equal(next.branding.coverLayout, "page");
  assert.equal(next.branding.chartImage, px);
  assert.equal(next.branding.badges[0].image, px);
  assert.deepEqual(plain(next.team), plain(base.team));
  assert.deepEqual(plain(next.texts), plain(base.texts));
  assert.equal(base.branding.coverLayout, "bottom");
  assert.throws(() => M.mergeDesign(base, { schema: "carify-offerten/1", branding: {} }), /Design-Paket/);
  assert.equal(M.mergeSettings({ schema: "carify-offerten/1", branding: { coverLayout: "x" } }).branding.coverLayout, "bottom");
  assert.equal(M.designPackage(next).schema, "carify-offerten-design/1");
});

// ---------------------------------------------------------------------------
// Preisschätzung: the calculation in the settings (invented values only)
// ---------------------------------------------------------------------------

test("pricing.fake.json is a complete calculation file with invented values", () => {
  const text = readFileSync(PRICING_FILE, "utf8");
  const parsed = P.parsePackage(JSON.parse(text));
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(parsed.count, 40); // every field is in the file: 32 values + 8 margin entries
  assert.equal(parsed.params.label, "Testwerte (erfunden)");
  assert.equal(parsed.params.example, false);
  assert.equal(P.parsePackage(text).ok, true); // as file text, too
  // Every amount and rate differs from the public example values (so tests can tell them apart);
  // only the schema, the lists, the rounding, the basis and the neutral EV offset 0 are the same.
  const leaves = (obj, at = "") =>
    Object.entries(obj).flatMap(([key, v]) =>
      v && typeof v === "object" && !Array.isArray(v) ? leaves(v, `${at}${key}.`) : [[`${at}${key}`, v]]);
  const example = new Map(leaves(plain(P.toPackage(P.defaultParams()))));
  const same = leaves(pricingFixture())
    .filter(([path, v]) => JSON.stringify(v) === JSON.stringify(example.get(path)))
    .map(([path]) => path);
  assert.deepEqual(same, ["schema", "cheapBonus.basis", "depreciation.evBase", "kmOptions", "defaultKm", "terms", "roundTo"]);
});

test("settings start with the example calculation, a fresh copy each time", () => {
  const s = D.settings();
  assert.deepEqual(plain(s.pricing), plain(P.defaultParams()));
  assert.equal(s.pricing.example, true);
  assert.equal(s.pricing.label, "Beispielwerte");
  s.pricing.margins[0].pct = 1;
  s.pricing.terms.push(99);
  assert.deepEqual(plain(D.settings().pricing), plain(P.DEFAULT_PARAMS));
  // older settings files (no calculation) and unusable ones get the example values, marked as such
  assert.deepEqual(plain(M.mergeSettings(null).pricing), plain(P.defaultParams()));
  for (const pricing of [undefined, null, {}, "teuer", 5, true, [], [{ term: 12, pct: 19 }]]) {
    const merged = M.mergeSettings({ schema: "carify-offerten/1", pricing });
    assert.deepEqual(plain(merged.pricing), plain(P.defaultParams()), JSON.stringify(pricing));
  }
});

test("mergeSettings keeps valid calculation values and puts the example value back for junk", () => {
  const ex = P.defaultParams();
  const p = M.mergeSettings({
    schema: "carify-offerten/1",
    pricing: {
      schema: "carify-preisschaetzung/9",
      label: "  Testwerte\n(erfunden)  ",
      example: false,
      importedAt: "2026-11-30",
      paymentFeePct: 2.7,
      interestPct: "viel",
      margins: [{ term: 12, pct: 19 }, { term: 1, pct: 31 }, { term: "x", pct: 5 }, { term: 24, pct: 99 }, null, { term: 12, pct: 18 }],
      cheapBonus: { belowChf: 30000, addPct: 2, basis: "newPrice" },
      depreciation: { base: -0.2, year1: 5, kmScale: -1, evPerYear: null },
      maintenance: "teuer",
      taxes: { yearly: 333, perPs: -1 },
      kmOptions: [1750, "abc", 500, 500, 99999],
      terms: "1, 3",
      defaultKm: 600,
      roundTo: 7,
      unknown: 1,
    },
  }).pricing;
  assert.deepEqual(Object.keys(p), Object.keys(ex)); // exactly the shape of the example values
  assert.equal(p.schema, "carify-preisschaetzung/1");
  assert.equal(p.label, "Testwerte (erfunden)"); // one clean line
  assert.equal(p.example, false);
  assert.equal(p.importedAt, "2026-11-30");
  assert.equal(p.paymentFeePct, 2.7);
  assert.equal(p.interestPct, ex.interestPct);
  // invalid entries dropped, one per term (the last one wins), sorted by term
  assert.deepEqual(plain(p.margins), [{ term: 1, pct: 31 }, { term: 12, pct: 18 }]);
  assert.deepEqual(plain(p.cheapBonus), { belowChf: 30000, addPct: 2, basis: "newPrice" });
  assert.deepEqual(plain(p.depreciation), { ...plain(ex.depreciation), base: -0.2 });
  assert.deepEqual(plain(p.maintenance), plain(ex.maintenance));
  assert.deepEqual(plain(p.taxes), { yearly: 333, perPs: ex.taxes.perPs });
  assert.deepEqual(plain(p.kmOptions), [500, 1750]);
  assert.equal(p.defaultKm, 500); // the km option nearest to 600
  assert.deepEqual(plain(p.terms), plain(ex.terms));
  assert.equal(p.roundTo, 1);
  // a damaged flag or date never makes example values look checked or imported
  const t = M.mergeSettings({ schema: "carify-offerten/1", pricing: { example: "false", importedAt: "2026-02-31", label: " " } }).pricing;
  assert.equal(t.example, true);
  assert.equal(t.importedAt, "");
  assert.equal(t.label, "Beispielwerte");
});

test("mergeSettings ignores __proto__ and constructor keys in the calculation", () => {
  const evil = JSON.parse(
    '{"schema":"carify-offerten/1","pricing":{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"prototype":{"polluted":3},' +
      '"cheapBonus":{"__proto__":{"polluted":4},"addPct":2},"margins":[{"term":6,"pct":20,"__proto__":{"polluted":5}}],"label":"Testwerte"}}',
  );
  const p = M.mergeSettings(evil).pricing;
  assert.equal(({}).polluted, undefined);
  assert.equal(D.settings().polluted, undefined); // an object made inside the vm
  assert.equal(p.polluted, undefined);
  assert.equal(p.cheapBonus.polluted, undefined);
  assert.equal(Object.hasOwn(p, "constructor"), false);
  assert.equal(Object.hasOwn(p, "prototype"), false);
  assert.equal(p.cheapBonus.addPct, 2);
  assert.equal(p.label, "Testwerte");
  assert.deepEqual(plain(p.margins), [{ term: 6, pct: 20 }]);
});

test("isPricingPackage recognises calculation files only", () => {
  assert.equal(M.isPricingPackage(pricingFixture()), true);
  assert.equal(M.isPricingPackage({ schema: "carify-preisschaetzung/1" }), true);
  // another version is still routed to the calculation import, which explains the problem
  assert.equal(M.isPricingPackage({ schema: "carify-preisschaetzung/2" }), true);
  const others = [
    { schema: "carify-offerten/1", pricing: pricingFixture() }, // full settings file
    { schema: "carify-offerten-design/1", branding: {} }, // design package
    { schema: "carify-offerten-entwuerfe/1", docs: [] }, // drafts backup
    { schema: "x-carify-preisschaetzung/1" },
    { schema: "carify-preisschaetzung" },
    { schema: 1 },
    { ...pricingFixture(), schema: undefined },
    {},
    [pricingFixture()],
    Object.assign([], { schema: "carify-preisschaetzung/1" }),
    null,
    undefined,
    "carify-preisschaetzung/1",
    JSON.stringify(pricingFixture()),
    42,
  ];
  for (const data of others) assert.equal(M.isPricingPackage(data), false, String(JSON.stringify(data)).slice(0, 80));
  // the settings and design imports do not take calculation files
  assert.equal(M.isDesignPackage(pricingFixture()), false);
  assert.throws(() => M.mergeSettings(pricingFixture()), /schema/);
  assert.throws(() => M.mergeDesign(settingsWithTeam(), pricingFixture()), /Design-Paket/);
});

test("mergePricing replaces only the calculation, in a copy, and stamps the import date", () => {
  const s = settingsWithTeam();
  const before = JSON.stringify(s);
  const pkg = pricingFixture();
  const res = M.mergePricing(s, pkg, "2026-12-08");
  assert.equal(res.ok, true);
  assert.equal(res.error, "");
  assert.equal(res.count, 40);
  assert.equal(res.count, P.parsePackage(pricingFixture()).count);
  assert.notEqual(res.settings, s);
  const p = res.settings.pricing;
  assert.equal(p.example, false);
  assert.equal(p.label, "Testwerte (erfunden)");
  assert.equal(p.importedAt, "2026-12-08");
  assert.equal(p.paymentFeePct, 2.7);
  assert.deepEqual(plain(p.margins), pricingFixture().margins);
  assert.deepEqual(plain(p.insurance), { yearly: 1111, pctOfNewPrice: 1.11 });
  // what gets stored comes back unchanged on the next load
  assert.deepEqual(plain(M.mergeSettings(plain(res.settings)).pricing), plain(p));
  // everything else stays; the settings and the file are untouched
  assert.deepEqual(plain({ ...res.settings, pricing: null }), plain({ ...s, pricing: null }));
  assert.equal(JSON.stringify(s), before);
  assert.deepEqual(pkg, pricingFixture());
  // a deep copy: editing the result changes neither
  res.settings.team[0].name = "Geändert";
  p.margins[0].pct = 1;
  assert.equal(s.team[0].name, "Alex Beispiel");
  assert.equal(s.pricing.margins[0].pct, P.DEFAULT_PARAMS.margins[0].pct);
  assert.equal(pkg.margins[0].pct, 31);
  // a file without a label gets a neutral one
  const { label, ...unnamed } = pricingFixture();
  assert.equal(label, "Testwerte (erfunden)");
  assert.equal(M.mergePricing(s, unnamed, "2026-12-08").settings.pricing.label, "Importierte Kalkulation");
});

test("mergePricing sets importedAt only from a real date", () => {
  const s = settingsWithTeam();
  assert.equal(M.mergePricing(s, pricingFixture(), "2027-01-31").settings.pricing.importedAt, "2027-01-31");
  for (const day of [undefined, null, "", "08.12.2026", "2026-02-31", "2026-12-8", "2026-12-08T10:00", 20261208]) {
    const res = M.mergePricing(s, pricingFixture(), day);
    assert.equal(res.ok, true);
    assert.equal(res.settings.pricing.importedAt, "", String(day));
  }
});

test("mergePricing refuses broken calculation files with the reason and keeps the settings", () => {
  const s = M.mergePricing(settingsWithTeam(), pricingFixture(), "2026-12-01").settings;
  const before = JSON.stringify(s);
  const file = pricingFixture();
  const { taxes, ...noTaxes } = file;
  assert.ok(taxes);
  const cases = [
    [{ ...file, depreciation: { ...file.depreciation, bar: 1 }, foo: 2 }, /^Unbekannte Felder: depreciation\.bar, foo$/],
    [noTaxes, /^Fehlende Felder: taxes\.yearly, taxes\.perPs$/],
    [{ ...file, interestPct: 99 }, /^Ungültiger Wert: interestPct \(/],
    [{ ...file, margins: [{ term: 12, pct: 61 }] }, /^Ungültiger Wert: margins\[0\]\.pct \(/],
    [{ ...file, maintenance: { ...file.maintenance, perKmRp: 0.022 } }, /^Einheit prüfen: maintenance\.perKmRp /],
    [{ ...file, schema: "carify-preisschaetzung/2" }, /^Andere Version/],
    [{ ...file, schema: "carify-offerten/1" }, /keine Kalkulations-Datei/],
    [null, /keine Kalkulations-Datei/],
  ];
  for (const [pkg, message] of cases) {
    const res = M.mergePricing(s, pkg, "2026-12-08");
    assert.equal(res.ok, false);
    assert.equal(res.settings, s); // the same object, nothing to save
    assert.equal(res.count, 0);
    assert.equal(res.error, P.parsePackage(pkg).error); // exactly the message of the strict check
    assert.match(res.error, message);
  }
  assert.equal(JSON.stringify(s), before);
  assert.equal(s.pricing.importedAt, "2026-12-01");
});

test("pricingPackage exports the calculation so that it imports again unchanged", () => {
  const s = M.mergePricing(settingsWithTeam(), pricingFixture(), "2026-12-08").settings;
  const pkg = M.pricingPackage(s);
  assert.equal(M.isPricingPackage(pkg), true);
  assert.equal(Object.hasOwn(pkg, "example"), false);
  assert.equal(Object.hasOwn(pkg, "importedAt"), false);
  // the export of the imported fixture is the fixture again: nothing added, nothing lost
  assert.deepEqual(plain(pkg), pricingFixture());
  const parsed = P.parsePackage(JSON.stringify(pkg));
  assert.equal(parsed.ok, true, parsed.error);
  assert.deepEqual(plain({ ...parsed.params, importedAt: "2026-12-08" }), plain(s.pricing));
  const again = M.mergePricing(s, pkg, "2027-01-15");
  assert.equal(again.ok, true);
  assert.deepEqual(plain({ ...again.settings.pricing, importedAt: "2026-12-08" }), plain(s.pricing));
  // the example values export as a valid file, too; imported they count as checked
  const ex = P.parsePackage(M.pricingPackage(M.mergeSettings(null)));
  assert.equal(ex.ok, true, ex.error);
  assert.equal(ex.params.label, "Beispielwerte");
  assert.equal(ex.params.example, false);
});

test("a full settings export and import keeps the calculation", () => {
  // like «Einstellungen exportieren» → file → «Einstellungen importieren»
  const roundTrip = (s) => M.mergeSettings(JSON.parse(JSON.stringify({ ...s, label: s.label || "CARIFY" })));
  const imported = M.mergePricing(settingsWithTeam(), pricingFixture(), "2026-12-08").settings;
  const back = roundTrip(imported);
  assert.deepEqual(plain(back.pricing), plain(imported.pricing));
  assert.equal(back.pricing.example, false);
  assert.equal(back.pricing.label, "Testwerte (erfunden)");
  assert.equal(back.pricing.importedAt, "2026-12-08");
  assert.deepEqual(plain(back.team), plain(imported.team));
  // example values edited by hand but not marked as checked stay example values
  const edited = M.mergeSettings(null);
  edited.pricing.label = "Entwurf Testteam";
  edited.pricing.interestPct = 4.2;
  const back2 = roundTrip(edited);
  assert.equal(back2.pricing.example, true);
  assert.equal(back2.pricing.label, "Entwurf Testteam");
  assert.equal(back2.pricing.interestPct, 4.2);
  assert.equal(back2.pricing.importedAt, "");
  // a design package import keeps the calculation; the design package does not carry it
  const px = "data:image/png;base64,iVBORw0KGgo=";
  const withDesign = M.mergeDesign(imported, { schema: "carify-offerten-design/1", branding: { chartImage: px } });
  assert.equal(withDesign.branding.chartImage, px);
  assert.deepEqual(plain(withDesign.pricing), plain(imported.pricing));
  assert.equal(Object.hasOwn(M.designPackage(imported), "pricing"), false);
});
