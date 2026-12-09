import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { loadLib } from "./load.mjs";

const L = loadLib("listing.js").CarifyListing;
// Objects from the vm context have other prototypes; compare plain copies.
const plain = (v) => JSON.parse(JSON.stringify(v));
const NBSP = String.fromCharCode(0xa0);
const NARROW = String.fromCharCode(0x202f);

// Milliseconds of the fastest of up to three runs of fn (another run only while over the limit): one run
// can be held up by garbage collection or by the other test files running at the same time, but input
// that takes the parser more than linear time is slow every time.
function fastest(fn, limit) {
  let best = Infinity;
  for (let i = 0; i < 3 && best >= limit; i += 1) {
    const started = performance.now();
    fn();
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

// Invented listings only – never copy real ads, prices or dealer names into tests.
const TRUNCATED ={ code: "textTruncated", field: "", level: "info", text: "Text sehr lang – nur der Anfang wurde gelesen." };
const EMPTY = { title: "", make: "", model: "", isNew: null, firstReg: "", km: null, ps: null, fuel: "", gearbox: "", price: null, priceVatExcl: false, newPrice: null, url: "" };
const vehicle = (fields) => ({ ...EMPTY, ...fields });

const GERMAN = [
  "AutoScout24",
  "Suchen",
  "Verkaufen",
  "Zurück zur Trefferliste",
  "SKODA Enyaq 85 Muster Edition",
  "CHF 41'900.–",
  "Leasing ab CHF 489.–/Mt.",
  "Neupreis CHF 58'900.–",
  "32'500 km",
  "03.2022",
  "Automat",
  "Elektro",
  "286 PS (210 kW)",
  "Fahrzeugdaten",
  "Fahrzeugzustand",
  "Occasion",
  "Erstzulassung",
  "03.2022",
  "Kilometer",
  "32'500 km",
  "Getriebe",
  "Automat",
  "Treibstoff",
  "Elektro",
  "Leistung",
  "286 PS (210 kW)",
  "Verbrauch",
  "16.9 kWh/100 km",
  "Reichweite 420 km",
  "Garantie bis 06.2027",
  "Ähnliche Fahrzeuge",
  "VW ID.4 Muster",
  "CHF 38'500.–",
  "12'000 km",
  "05.2023",
].join("\n");
const GERMAN_URL = "https://www.autoscout24.ch/de/d/skoda-enyaq-85-muster-edition-12345678";

test("German listing text with labels on their own lines gives the full vehicle", () => {
  const r = L.parseText(GERMAN, GERMAN_URL);
  assert.deepEqual(
    plain(r.vehicle),
    vehicle({
      title: "Skoda Enyaq 85 Muster Edition",
      make: "Skoda",
      model: "Enyaq 85 Muster Edition",
      isNew: false,
      firstReg: "2022-03",
      km: 32500,
      ps: 286,
      fuel: "electric",
      gearbox: "automatic",
      price: 41900,
      newPrice: 58900,
      url: GERMAN_URL,
    })
  );
  assert.deepEqual(plain(r.found), ["title", "make", "model", "isNew", "firstReg", "km", "ps", "fuel", "gearbox", "price", "priceVatExcl", "newPrice"]);
  assert.deepEqual(plain(r.warnings), []);
});

test("Windows line breaks, non-breaking spaces and typographic apostrophes are normalised", () => {
  const text = GERMAN.replace(/\n/g, "\r\n").replace("CHF 41'900.–", `CHF${NBSP}41’900.–`).replace("32'500 km", `32${NARROW}500${NBSP}km`);
  const r = L.parseText(text, GERMAN_URL);
  assert.equal(r.vehicle.price, 41900);
  assert.equal(r.vehicle.km, 32500);
});

test("the similar listings block is cut off once a price or label line was seen", () => {
  const r = L.parseText(["Opel Corsa Muster", "CHF 12'900.–", "Ähnliche Fahrzeuge", "Opel Astra Test", "CHF 15'500.–", "45'000 km", "06.2020"].join("\n"));
  assert.equal(r.vehicle.title, "Opel Corsa Muster");
  assert.equal(r.vehicle.price, 12900);
  assert.equal(r.vehicle.km, null);
  assert.equal(r.vehicle.firstReg, "");
  // a recommendation heading before any price or label line does not cut
  const early = L.parseText(["Weitere Fahrzeuge", "Opel Corsa Muster", "CHF 12'900.–", "45'000 km"].join("\n"));
  assert.equal(early.vehicle.km, 45000);
});

test("French listing text with same-line labels", () => {
  const text = [
    "Annonce",
    "PEUGEOT 308 SW Allure Test",
    "Fr. 18 450.-",
    "Kilométrage",
    "54 300 km",
    "1re mise en circulation",
    "09.2020",
    "Carburant Essence",
    "Puissance 150 ch",
    "Boîte de vitesses Manuelle",
    "État",
    "Occasion",
    "Annonces similaires",
    "Renault Clio Test",
    "Fr. 9 900.-",
  ].join("\n");
  assert.deepEqual(
    plain(L.parseText(text).vehicle),
    vehicle({
      title: "Peugeot 308 SW Allure Test", make: "Peugeot", model: "308 SW Allure Test", isNew: false, firstReg: "2020-09",
      km: 54300, ps: 150, fuel: "petrol", gearbox: "manual", price: 18450,
    })
  );
});

test("Italian listing text with kW power and automatic gearbox", () => {
  const text = [
    "FIAT Tipo Station Wagon Prova",
    "Prezzo CHF 15'900.–",
    "Chilometraggio 88'000 km",
    "Prima immatricolazione 04/2019",
    "Carburante Diesel",
    "Potenza 110 kW",
    "Cambio automatico",
    "Condizione Usato",
    "Annunci simili",
    "Fiat Panda Prova",
  ].join("\n");
  assert.deepEqual(
    plain(L.parseText(text).vehicle),
    // 110 kW × 1.35962 = 149.6 PS
    vehicle({
      title: "Fiat Tipo Station Wagon Prova", make: "Fiat", model: "Tipo Station Wagon Prova", isNew: false, firstReg: "2019-04",
      km: 88000, ps: 150, fuel: "diesel", gearbox: "automatic", price: 15900,
    })
  );
});

test("Label: value style with a new electric car and a price excluding VAT", () => {
  const text = [
    "Marke: Tesla",
    "Modell: Model Y Long Range",
    "Zustand: Neu",
    "Preis: CHF 44'990.– exkl. MwSt.",
    "Leistung: 378 kW",
    "Treibstoff: Elektro",
    "Getriebe: Automatik",
    "Reichweite: 533 km (WLTP)",
    "Verbrauch: 16.9 kWh/100 km",
    "15 km",
  ].join("\n");
  const r = L.parseText(text);
  assert.deepEqual(
    plain(r.vehicle),
    // 378 kW × 1.35962 = 513.9 PS; range and consumption lines are not the mileage
    vehicle({
      title: "Tesla Model Y Long Range", make: "Tesla", model: "Model Y Long Range", isNew: true, km: 15, ps: 514,
      fuel: "electric", gearbox: "automatic", price: 44990, priceVatExcl: true,
    })
  );
  assert.ok(r.found.includes("priceVatExcl"));
  assert.ok(!r.found.includes("firstReg"));
});

test("Label: value style with a year-only first registration and a manual gearbox", () => {
  const text = [
    "Marke: VW",
    "Modell: Golf Variant Test",
    "Erstzulassung: 2018",
    "Kilometerstand: 98'000 km",
    "Preis: Fr. 17'900.-",
    "Treibstoff: Diesel",
    "Getriebe: Schaltgetriebe",
    "Leistung: 150 PS",
  ].join("\n");
  assert.deepEqual(
    plain(L.parseText(text).vehicle),
    vehicle({ title: "Volkswagen Golf Variant Test", make: "Volkswagen", model: "Golf Variant Test", firstReg: "2018-07", km: 98000, ps: 150, fuel: "diesel", gearbox: "manual", price: 17900 })
  );
});

test("unlabelled text falls back to the first plausible values and skips warranty, range and equipment lines", () => {
  const text = [
    "BMW X3 xDrive30e Muster",
    "CHF 36'800.–",
    "Garantie bis 06.2027",
    "Reichweite 50 km",
    "45'200 km",
    "08.2021",
    "292 PS",
    "Elektrische Fensterheber",
    "Plug-in-Hybrid (Benzin/Elektro)",
    "Automat",
  ].join("\n");
  assert.deepEqual(
    plain(L.parseText(text).vehicle),
    vehicle({ title: "BMW X3 xDrive30e Muster", make: "BMW", model: "X3 xDrive30e Muster", firstReg: "2021-08", km: 45200, ps: 292, fuel: "phev", gearbox: "automatic", price: 36800 })
  );
  // charging power is not the engine power; kW only counts without a PS value
  assert.equal(L.parseText("Ladeleistung 11 kW\n150 kW").vehicle.ps, 204); // 150 × 1.35962 = 203.9
});

test("price lines for leasing, monthly rates or new prices are not the listing price", () => {
  assert.equal(L.parseText("Preis pro Monat CHF 489.–\nPreis CHF 21'900.–").vehicle.price, 21900);
  assert.equal(L.parseText("Leasing ab CHF 389.–/Mt.\nNeupreis CHF 30'000.–\nCHF 21'900.–").vehicle.price, 21900);
  const next = L.parseText("Preis\nCHF 38'760.–\nexkl. MwSt.");
  assert.equal(next.vehicle.price, 38760);
  assert.equal(next.vehicle.priceVatExcl, true);
  // a following line with its own amount does not mark the price as excl. VAT
  assert.equal(L.parseText("CHF 41'900.–\nLeasing ab CHF 489.– exkl. MwSt").vehicle.priceVatExcl, false);
});

test("a Tesla model line is not read as a model label", () => {
  const r = L.parseText("Tesla Model 3 Muster\nModel 3\nCHF 35'000.–");
  assert.equal(r.vehicle.model, "Model 3 Muster");
  assert.equal(r.vehicle.title, "Tesla Model 3 Muster");
});

test("brands are matched case-insensitively and aliases give the canonical name", () => {
  const title = (line) => L.parseText(line).vehicle.title;
  assert.equal(title("PORSCHE Taycan Muster"), "Porsche Taycan Muster");
  assert.equal(title("VW Golf Muster"), "Volkswagen Golf Muster");
  assert.equal(title("Mercedes C 200 Muster"), "Mercedes-Benz C 200 Muster");
  assert.equal(title("Škoda Octavia Muster"), "Skoda Octavia Muster");
  assert.equal(title("Citroen C4 Muster"), "Citroën C4 Muster");
  assert.equal(title("Alfa Giulia Muster"), "Alfa Romeo Giulia Muster");
  assert.equal(title("Range Rover Sport Muster"), "Land Rover Range Rover Sport Muster");
  assert.equal(title("LYNK & CO 01 Muster"), "Lynk & Co 01 Muster");
  assert.equal(title("Unbekannt X1"), "");
  const r = L.parseText("Range Rover Velar Muster");
  assert.equal(r.vehicle.make, "Land Rover");
  assert.equal(r.vehicle.model, "Range Rover Velar Muster");
});

test("parseText never throws and returns an empty result for non-strings", () => {
  for (const input of [null, undefined, 42, {}, [], ""]) {
    const r = L.parseText(input, "https://www.autolina.ch/vehicles/bmw-x5/42");
    assert.deepEqual(plain(r.found), []);
    assert.deepEqual(plain(r.warnings), []);
    assert.equal(r.vehicle.title, "");
  }
  assert.equal(L.parseText("CHF 20'000.–", "http://www.autolina.ch/x").vehicle.url, "");
  assert.equal(L.parseText("CHF 20'000.–", "javascript:alert(1)").vehicle.url, "");
  assert.equal(L.parseText("CHF 20'000.–", `https://example.com/${"a".repeat(2000)}`).vehicle.url, "");
  const long = L.parseText("Opel Astra Test\n".repeat(20000));
  assert.deepEqual(plain(long.warnings), [TRUNCATED]);
});

test("parseChf and parseKm read Swiss number formats", () => {
  assert.equal(L.parseChf("CHF 64'900.–"), 64900);
  assert.equal(L.parseChf("Fr. 64 900.-"), 64900);
  assert.equal(L.parseChf("64.900"), 64900);
  assert.equal(L.parseChf("CHF 64’900"), 64900);
  assert.equal(L.parseChf(`CHF${NBSP}64${NARROW}900`), 64900);
  assert.equal(L.parseChf("1'234'567"), 1234567);
  assert.equal(L.parseChf("64'900.– CHF"), 64900);
  assert.equal(L.parseChf("CHF 64'900.50"), 64900.5);
  assert.equal(L.parseChf(64900), 64900);
  assert.equal(L.parseChf("auf Anfrage"), null);
  assert.equal(L.parseChf(""), null);
  assert.equal(L.parseChf(null), null);
  assert.equal(L.parseChf(Number.NaN), null);
  assert.equal(L.parseKm("77'100 km"), 77100);
  assert.equal(L.parseKm("77 100 km"), 77100);
  assert.equal(L.parseKm("77100"), 77100);
  assert.equal(L.parseKm("ca. 15 km"), 15);
  assert.equal(L.parseKm("250 km/h"), null);
  assert.equal(L.parseKm("km"), null);
  assert.equal(L.parseKm(undefined), null);
});

test("parseMonthYear reads numeric, ISO, month-name and year-only dates", () => {
  const cases = {
    "07.2021": "2021-07",
    "7/2021": "2021-07",
    "7.2021": "2021-07",
    "2021-07": "2021-07",
    "2021-07-15": "2021-07",
    "15.07.2021": "2021-07",
    "Juli 2021": "2021-07",
    "juillet 2021": "2021-07",
    "luglio 2021": "2021-07",
    "July 2021": "2021-07",
    "März 2020": "2020-03",
    "2021": "2021-07",
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(L.parseMonthYear(input), expected, input);
  assert.equal(L.parseMonthYear("13.2021"), null);
  assert.equal(L.parseMonthYear("bald"), null);
  assert.equal(L.parseMonthYear(2021), null);
});

test("parsePower prefers PS and converts kW", () => {
  assert.equal(L.parsePower("476 PS (350 kW)"), 476);
  assert.equal(L.parsePower("350 kW (476 PS)"), 476);
  assert.equal(L.parsePower("350 kW"), 476); // 350 × 1.35962 = 475.9
  assert.equal(L.parsePower("150 ch"), 150);
  assert.equal(L.parsePower("150 CV"), 150);
  assert.equal(L.parsePower("300 hp"), 300);
  assert.equal(L.parsePower("476"), 476);
  assert.equal(L.parsePower("77 kWh"), null);
  assert.equal(L.parsePower("stark"), null);
});

test("parseFuel, parseGearbox and parseCondition map de/fr/it/en words", () => {
  const fuels = {
    Benzin: "petrol",
    Essence: "petrol",
    Benzina: "petrol",
    Diesel: "diesel",
    Elektro: "electric",
    Électrique: "electric",
    Elettrica: "electric",
    "Plug-in-Hybrid (Benzin/Elektro)": "phev",
    "Hybride rechargeable": "phev",
    "Mild-Hybrid": "hybrid",
    Vollhybrid: "hybrid",
    "Elektro/Benzin": "hybrid",
    "Erdgas (CNG)": "gas",
    Wasserstoff: "other",
  };
  for (const [input, expected] of Object.entries(fuels)) assert.equal(L.parseFuel(input), expected, input);
  assert.equal(L.parseFuel("Allrad"), null);
  for (const input of ["Automat", "Automatik", "automatique", "automatico", "automatic", "DSG", "S tronic", "Tiptronic", "PDK", "Steptronic"]) {
    assert.equal(L.parseGearbox(input), "automatic", input);
  }
  for (const input of ["Schaltgetriebe", "manuell", "Manuelle", "manuale", "manual", "Handschaltung"]) assert.equal(L.parseGearbox(input), "manual", input);
  assert.equal(L.parseGearbox("Allrad"), null);
  for (const input of ["Neu", "Neuwagen", "Neufahrzeug", "neuf", "nuovo", "new"]) assert.equal(L.parseCondition(input), true, input);
  for (const input of ["Occasion", "Gebraucht", "Vorführfahrzeug", "Tageszulassung", "occasion", "usato", "used"]) assert.equal(L.parseCondition(input), false, input);
  assert.equal(L.parseCondition("Neupreis"), null);
  assert.equal(L.parseCondition(null), null);
});

test("implausible values are dropped with a warning", () => {
  const text = ["Opel Astra Test", "Preis: CHF 500.–", "Kilometer: 5'000'000 km", "Leistung: 5 PS", "Erstzulassung: 01.1975", "Neupreis: CHF 3'000'000.–"].join("\n");
  const r = L.parseText(text);
  assert.deepEqual(plain(r.vehicle), vehicle({ title: "Opel Astra Test", make: "Opel", model: "Astra Test" }));
  assert.deepEqual(plain(r.found), ["title", "make", "model"]);
  assert.deepEqual(plain(r.warnings), [
    { code: "priceDropped", field: "price", level: "fix", text: "Preis unplausibel – bitte prüfen." },
    { code: "newPriceDropped", field: "newPrice", level: "fix", text: "Neupreis unplausibel – bitte prüfen." },
    { code: "kmDropped", field: "km", level: "fix", text: "Kilometerstand unplausibel – bitte prüfen." },
    { code: "psDropped", field: "ps", level: "fix", text: "Leistung unplausibel – bitte prüfen." },
    { code: "firstRegDropped", field: "firstReg", level: "fix", text: "Erstzulassung unplausibel – bitte prüfen." },
  ]);
});

test("encodePayload and decodePayload round-trip UTF-8 including emoji", () => {
  const obj = { v: 1, title: "Grüezi Zürich – Škoda Citroën 🚗✨", text: "Zeile 1\nZeile 2 € ’ «»", n: 64900, list: [1, "zwei", null, true], nested: { a: { b: "ä" } } };
  const encoded = L.encodePayload(obj);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(plain(L.decodePayload(encoded)), obj);
  assert.equal(L.encodePayload(obj), Buffer.from(JSON.stringify(obj), "utf8").toString("base64url"));
  const circular = {};
  circular.self = circular;
  assert.equal(L.encodePayload(circular), "");
  assert.equal(L.encodePayload(undefined), "");
});

test("decodePayload returns null for garbage and accepts standard base64 with padding", () => {
  for (const input of [42, null, "", "%%%", "not base64!", "x".repeat(300000), "abcde"]) assert.equal(L.decodePayload(input), null);
  assert.equal(L.decodePayload(Buffer.from("[1,2]").toString("base64url")), null);
  assert.equal(L.decodePayload(Buffer.from('"text"').toString("base64url")), null);
  assert.equal(L.decodePayload(Buffer.from("{nope").toString("base64url")), null);
  assert.equal(L.decodePayload(Buffer.from([0x7b, 0xff, 0xfe, 0x7d]).toString("base64url")), null); // invalid UTF-8
  assert.equal(L.decodePayload(Buffer.from([0x7b, 0xc0, 0xaf, 0x7d]).toString("base64url")), null); // overlong form
  const padded = Buffer.from(JSON.stringify({ v: 1, title: "??>Grüezi" }), "utf8").toString("base64");
  assert.ok(padded.includes("/") && padded.endsWith("="));
  assert.deepEqual(plain(L.decodePayload(padded)), { v: 1, title: "??>Grüezi" });
  assert.deepEqual(plain(L.decodePayload(padded.replace(/=+$/, ""))), { v: 1, title: "??>Grüezi" });
  const plus = Buffer.from(JSON.stringify({ v: 1, title: "Grüezi ~~~ >>>" }), "utf8").toString("base64");
  assert.ok(plus.includes("+"));
  assert.deepEqual(plain(L.decodePayload(plus)), { v: 1, title: "Grüezi ~~~ >>>" });
  assert.deepEqual(plain(L.decodePayload("#preis=" + L.encodePayload({ v: 1 }))), { v: 1 });
});

const AUDI_URL = "https://www.autoscout24.ch/de/d/audi-q4-e-tron-muster-87654321";

function audiPayload() {
  return {
    v: 1,
    url: AUDI_URL,
    title: "AUDI Q4 e-tron Muster kaufen - AutoScout24",
    ld: [
      { "@type": "Organization", name: "Garage Beispiel AG" },
      {
        "@type": "Car",
        name: "AUDI Q4 e-tron 45 Muster",
        brand: { "@type": "Brand", name: "AUDI" },
        model: "Q4 e-tron",
        offers: { "@type": "Offer", price: "47900", priceCurrency: "CHF" },
        mileageFromOdometer: { "@type": "QuantitativeValue", value: 21000, unitCode: "KMT" },
        vehicleEngine: [{ "@type": "EngineSpecification", enginePower: { value: 210, unitCode: "KWT" } }],
        vehicleTransmission: "Automatikgetriebe",
        itemCondition: "https://schema.org/UsedCondition",
        fuelType: "Elektro",
      },
    ],
    text: ["Erstzulassung", "05.2022", "Neupreis", "CHF 64'300.–", "Kilometer", "99'999 km", "CHF 39'000.–"].join("\n"),
  };
}

test("fromPayload reads JSON-LD first and lets the page text fill the gaps", () => {
  const r = L.fromPayload(audiPayload());
  assert.deepEqual(
    plain(r.vehicle),
    // 210 kW × 1.35962 = 285.5 PS; km and price come from JSON-LD, first registration and new price from the text
    vehicle({
      title: "Audi Q4 e-tron 45 Muster", make: "Audi", model: "Q4 e-tron", isNew: false, firstReg: "2022-05", km: 21000, ps: 286,
      fuel: "electric", gearbox: "automatic", price: 47900, newPrice: 64300, url: AUDI_URL,
    })
  );
  assert.deepEqual(plain(r.warnings), []);
});

test("fromPayload ignores other currencies and units and prefers PS over kW", () => {
  const r = L.fromPayload({
    v: 1,
    ld: [
      {
        "@type": ["Product", "Car"],
        name: "Kia Ceed Muster",
        offers: [{ price: 30000, priceCurrency: "EUR" }],
        mileageFromOdometer: { value: 20000, unitCode: "SMI" },
        vehicleEngine: { enginePower: [{ value: 110, unitCode: "KWT" }, { value: 150, unitCode: "BHP" }] },
        itemCondition: "NewCondition",
      },
    ],
    text: "CHF 31'500.–\n12'000 km",
  });
  assert.equal(r.vehicle.price, 31500);
  assert.equal(r.vehicle.km, 12000);
  assert.equal(r.vehicle.ps, 150);
  assert.equal(r.vehicle.isNew, true);
  assert.equal(r.vehicle.title, "Kia Ceed Muster");
});

test("fromPayload falls back to the page title and the link", () => {
  const page = L.fromPayload({ v: 1, title: "Renault Clio Test | autolina.ch", text: "" });
  assert.equal(page.vehicle.title, "Renault Clio Test");
  assert.equal(page.vehicle.make, "Renault");
  assert.equal(page.vehicle.model, "Clio Test");
  const link = L.fromPayload({ v: 1, url: "https://www.autolina.ch/vehicles/bmw-x5/42" });
  assert.deepEqual(plain(link.vehicle), vehicle({ title: "BMW X5", make: "BMW", model: "X5", url: "https://www.autolina.ch/vehicles/bmw-x5/42" }));
  const nameOnly = L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "Taycan Muster", brand: "Porsche" }] });
  assert.equal(nameOnly.vehicle.title, "Porsche Taycan Muster");
});

test("fromPayload rejects other versions and non-objects", () => {
  assert.deepEqual(plain(L.fromPayload({ v: 2, text: "CHF 20'000.–" })), { versionMismatch: true });
  assert.deepEqual(plain(L.fromPayload({ v: "1" })), { versionMismatch: true });
  for (const input of [null, undefined, "x", 5, [], [{ v: 1 }]]) assert.equal(L.fromPayload(input), null);
  assert.equal(L.PAYLOAD_VERSION, 1);
});

const hostileCar = () => ({
  "@type": "Car",
  name: "y".repeat(100000),
  offers: { price: "1e9; alert(1)" },
  mileageFromOdometer: { value: "12 km" },
  vehicleEngine: { enginePower: { value: { valueOf: 3 }, unitCode: "PS" } },
});

test("fromPayload handles hostile payloads", () => {
  let deep = [{ "@type": "Car", name: "Tief Unten" }];
  for (let i = 0; i < 5000; i += 1) deep = [deep];
  const hostile = {
    v: 1,
    url: "javascript:alert(1)",
    title: "x".repeat(1000000),
    ld: [deep, ...Array.from({ length: 1000 }, hostileCar)],
    text: "z".repeat(1000000),
  };
  let r = null;
  assert.ok(fastest(() => (r = L.fromPayload(hostile)), 500) < 500);
  assert.equal(r.vehicle.url, "");
  assert.ok(r.vehicle.title.length <= 120);
  assert.equal(r.vehicle.price, null);
  // changed with PARSE-14: a mileage given as text ("12 km") is read; it used to give null
  assert.equal(r.vehicle.km, 12);
  assert.equal(r.vehicle.ps, null);
  assert.deepEqual(plain(r.warnings), [TRUNCATED]);
  const proto = L.fromPayload(JSON.parse('{"v":1,"__proto__":{"polluted":1},"ld":[{"@type":"Car","__proto__":{"name":"x"},"name":"Opel Test"}]}'));
  assert.equal(proto.vehicle.title, "Opel Test");
  assert.equal({}.polluted, undefined);
  const throwing = {
    v: 1,
    get ld() {
      throw new Error("boom");
    },
  };
  assert.equal(L.fromPayload(throwing), null);
});

// Fake browser globals for running the bookmarklet code in a node vm. `answer` is what confirm() returns.
function fakeBrowser({ scripts = [], body = "", title = "", href = "", popup = true, encoder = true, failQuery = false, answer = true } = {}) {
  const u = URL.canParse(href) ? new URL(href) : null;
  const env = {
    opened: [],
    alerts: [],
    confirms: [],
    document: {
      querySelectorAll(selector) {
        if (failQuery) throw new Error("blocked");
        return selector === 'script[type="application/ld+json"]' ? scripts.map((textContent) => ({ textContent })) : [];
      },
      body: { innerText: body },
      title,
    },
    location: { href, hostname: u ? u.hostname : "", origin: u ? u.origin : "null", pathname: u ? u.pathname : "" },
    btoa,
  };
  env.window = {
    open(url, target) {
      env.opened.push([url, target]);
      return popup ? {} : null;
    },
  };
  env.alert = (message) => env.alerts.push(message);
  env.confirm = (message) => {
    env.confirms.push(message);
    return answer;
  };
  if (encoder) env.TextEncoder = TextEncoder;
  return env;
}

const runBookmarklet = (href, env) => vm.runInNewContext(decodeURIComponent(href.slice("javascript:".length)), env);

test("bookmarklet collects JSON-LD, text, title and URL and opens the app", () => {
  const app = "https://example.netlify.app/";
  const href = L.bookmarklet(app);
  assert.ok(href.startsWith("javascript:"));
  const src = decodeURIComponent(href.slice("javascript:".length));
  for (const banned of ["fetch", "XMLHttpRequest", "eval(", "createElement", "noopener"]) assert.ok(!src.includes(banned), banned);
  assert.ok(src.endsWith('("https://example.netlify.app/")'));

  const scripts = [
    JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "BreadcrumbList", itemListElement: [{ name: "Start" }] },
        {
          "@type": "Car",
          name: "Opel Muster Auto",
          sku: "geheim",
          brand: { "@type": "Brand", name: "Opel", logo: "https://example.com/logo.png" },
          offers: { "@type": "Offer", price: 12900, priceCurrency: "CHF", seller: { name: "Garage Muster" } },
          mileageFromOdometer: { "@type": "QuantitativeValue", value: 45000, unitCode: "KMT" },
          vehicleEngine: [{ "@type": "EngineSpecification", enginePower: { value: 96, unitCode: "KWT" } }],
          vehicleTransmission: "Schaltgetriebe",
        },
      ],
    }),
    "{ kaputt",
    JSON.stringify([{ "@type": ["Product", "Car"], name: "Zweites Objekt", description: "lang" }]),
  ];
  const page = {
    scripts,
    body: `  Opel Muster Auto  \n\n${"x".repeat(130)}\nCHF 12'900.–\nGrüezi Zürich`,
    title: "Opel Muster Auto | AutoScout24",
    href: "https://www.autoscout24.ch/de/d/opel-muster-auto-1234567",
  };
  const expected = {
    v: 1,
    url: page.href,
    title: page.title,
    ld: [
      {
        "@type": "Car",
        name: "Opel Muster Auto",
        brand: { "@type": "Brand", name: "Opel" },
        offers: { "@type": "Offer", price: 12900, priceCurrency: "CHF" },
        mileageFromOdometer: { "@type": "QuantitativeValue", value: 45000, unitCode: "KMT" },
        vehicleEngine: [{ "@type": "EngineSpecification", enginePower: { value: 96, unitCode: "KWT" } }],
        vehicleTransmission: "Schaltgetriebe",
      },
      { "@type": ["Product", "Car"], name: "Zweites Objekt" },
    ],
    text: "Opel Muster Auto\nCHF 12'900.–\nGrüezi Zürich",
  };

  const env = fakeBrowser(page);
  runBookmarklet(href, env);
  assert.deepEqual(env.alerts, []);
  assert.equal(env.opened.length, 1);
  const [target, name] = env.opened[0];
  assert.equal(name, "_blank");
  assert.ok(target.startsWith(app + "#preis="));
  const payload = L.decodePayload(target.slice((app + "#preis=").length));
  assert.deepEqual(plain(payload), expected);
  assert.equal(env.location.href, page.href);

  // the payload works end to end
  const r = L.fromPayload(payload);
  assert.equal(r.vehicle.price, 12900);
  assert.equal(r.vehicle.km, 45000);
  assert.equal(r.vehicle.ps, 131); // 96 kW × 1.35962 = 130.5
  assert.equal(r.vehicle.gearbox, "manual");

  // popup blocked: the listing tab navigates to the app instead
  const blocked = fakeBrowser({ ...page, popup: false });
  runBookmarklet(href, blocked);
  assert.equal(blocked.location.href, blocked.opened[0][0]);

  // without TextEncoder the fallback gives the same payload
  const old = fakeBrowser({ ...page, encoder: false });
  runBookmarklet(href, old);
  assert.deepEqual(plain(L.decodePayload(old.opened[0][0].split("#preis=")[1])), expected);

  // errors end in a short alert, nothing is opened
  const failing = fakeBrowser({ ...page, failQuery: true });
  runBookmarklet(href, failing);
  assert.deepEqual(failing.alerts, ["CARIFY: Inserat konnte nicht gelesen werden."]);
  assert.equal(failing.opened.length, 0);
});

test("bookmarklet needs an https app address", () => {
  for (const input of ["http://x", "http://example.netlify.app/", "javascript:alert(1)", "", null, 42]) assert.equal(L.bookmarklet(input), "");
  const src = decodeURIComponent(L.bookmarklet("https://example.netlify.app/#alt").slice("javascript:".length));
  assert.ok(src.endsWith('("https://example.netlify.app/")'));
});

test("hintsFromUrl reads make and model from Autolina and AutoScout24 links only", () => {
  assert.deepEqual(plain(L.hintsFromUrl("https://www.autolina.ch/vehicles/land-rover-defender-110/123")), { host: "www.autolina.ch", make: "Land Rover", model: "Defender 110" });
  assert.deepEqual(plain(L.hintsFromUrl("https://www.autolina.ch/vehicles/bmw-x5/42")), { host: "www.autolina.ch", make: "BMW", model: "X5" });
  assert.deepEqual(plain(L.hintsFromUrl("https://autolina.ch/vehicles/mercedes-benz-c-200/7?ref=x#top")), { host: "autolina.ch", make: "Mercedes-Benz", model: "C 200" });
  assert.deepEqual(plain(L.hintsFromUrl("https://www.autolina.ch/vehicles/range-rover-sport-p400e/77")), { host: "www.autolina.ch", make: "Land Rover", model: "Range Rover Sport P400e" });
  assert.deepEqual(plain(L.hintsFromUrl("https://www.autoscout24.ch/de/d/skoda-octavia-combi-muster-12345678")), { host: "www.autoscout24.ch", make: "Skoda", model: "Octavia Combi Muster" });
  assert.deepEqual(plain(L.hintsFromUrl("https://www.autoscout24.ch/de")), { host: "www.autoscout24.ch" });
  assert.deepEqual(plain(L.hintsFromUrl("https://example.com/vehicles/bmw-x5/42")), { host: "example.com" });
  for (const input of ["http://www.autolina.ch/vehicles/bmw-x5/42", "https://user@www.autolina.ch/vehicles/bmw-x5/42", "javascript:alert(1)", "", null, 42]) {
    assert.deepEqual(plain(L.hintsFromUrl(input)), { host: "" });
  }
});

test("parseText stays fast on adversarial input", () => {
  const size = 200000;
  const fill = (unit) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
  const inputs = [
    fill("1'"),
    fill("111 "),
    fill("9"),
    fill("a"),
    fill("Preis\n"),
    fill("Erstzulassung\n"),
    fill("Garantie bis 06.2027\n"),
    fill("CHF 1'1 Leistung 99 kWh ä07.2021 Porsche km/h 1.1.1.1 Ähnliche Fahrzeuge "),
    "Erstzulassung " + fill("äää 2021 "),
    "Leistung " + fill("1 kWh "),
    fill("ä".repeat(9) + " 1 "),
    fill("Elektro/"),
    fill(" .,'-"),
    fill("1\n"),
    "Marke: BMW x" + fill(" -") + " y CHF 1",
  ];
  for (const input of inputs) {
    let r = null;
    const ms = fastest(() => (r = L.parseText(input)), 200);
    assert.ok(ms < 200, `${input.slice(0, 20)}… took ${ms.toFixed(0)} ms`);
    assert.ok(Array.isArray(plain(r.found)));
  }
  let decoded;
  assert.ok(fastest(() => (decoded = L.decodePayload(fill("A"))), 200) < 200);
  assert.equal(decoded, null);
});

// Regression tests from the review.

test("numbers never come out as -0", () => {
  for (const fn of ["parseChf", "parseKm", "parsePower"]) {
    assert.ok(Object.is(L[fn](-0), 0), fn);
    assert.equal(L[fn](Infinity), null, fn);
  }
  // a negative number is no value at all (see below), so Math.round(-0.4) = -0 cannot come out
  assert.equal(L.parseKm(-0.4), null);
  assert.equal(L.parsePower(-0.2), null);
  assert.ok(Object.is(L.parseKm(0.4), 0));
  const r = L.fromPayload(JSON.parse('{"v":1,"ld":[{"@type":"Car","name":"Opel Test","mileageFromOdometer":{"value":-0,"unitCode":"KMT"}}]}'));
  assert.ok(Object.is(r.vehicle.km, 0));
});

test("parseChf, parseKm and parsePower give null for a negative or non-finite number", () => {
  for (const fn of ["parseChf", "parseKm", "parsePower"]) {
    for (const bad of [-1, -0.0001, -64900, -Number.MIN_VALUE, -Infinity, Infinity, NaN]) assert.equal(L[fn](bad), null, `${fn}(${bad})`);
    assert.equal(L[fn](0), 0, fn);
  }
  assert.equal(L.parseChf(64900.5), 64900.5);
  assert.equal(L.parseKm(77100.6), 77101);
  assert.equal(L.parsePower(476.4), 476);
  // strings ignore a minus sign, as before
  assert.equal(L.parseChf("-64'900"), 64900);
  assert.equal(L.parseKm("-77'100 km"), 77100);
  assert.equal(L.parsePower("-476 PS"), 476);
});

test("decodePayload drops __proto__ keys and limits the nesting depth", () => {
  const encode = (json) => Buffer.from(json, "utf8").toString("base64url");
  const proto = L.decodePayload(encode('{"v":1,"__proto__":{"polluted":1},"constructor":"x","ld":[{"prototype":{},"name":"Opel Test"}]}'));
  assert.deepEqual(Object.keys(proto), ["v", "ld"]);
  assert.deepEqual(Object.keys(proto.ld[0]), ["name"]);
  assert.equal(Object.assign({}, proto).polluted, undefined);
  // 60'000 levels would overflow the stack when cloned or stringified; deep parts become null
  const deep = L.decodePayload(encode('{"v":1,"a":' + "[".repeat(60000) + "]".repeat(60000) + "}"));
  const json = JSON.stringify(deep);
  assert.ok(json.length < 100, json);
  assert.ok(json.endsWith("[null]]]]]]]]]]]}"), json);
  // a real bookmarklet payload stays complete
  const payload = audiPayload();
  assert.deepEqual(plain(L.decodePayload(L.encodePayload(payload))), plain(payload));
});

test("a price on request does not take the next line as the price", () => {
  const r = L.parseText(["Opel Astra Test", "Preis auf Anfrage", "45'000 km", "03.2020"].join("\n"));
  assert.equal(r.vehicle.price, null);
  assert.equal(r.vehicle.km, 45000);
  assert.equal(L.parseText("Prix sur demande\n12'000 km").vehicle.price, null);
  // changed with PARSE-2: on a listing with the price on request, no other amount is taken as the price
  // (it was 23'900; such an amount is a new price, a leasing value or another car's price)
  assert.equal(L.parseText("Preis auf Anfrage\n45'000 km\nCHF 23'900.–").vehicle.price, null);
});

test("an implausible labelled value does not block a later plausible one", () => {
  const r = L.parseText(["Leistung", "2", "Opel Astra Test", "Leistung", "150 PS", "Preis: CHF 500.– Anzahlung", "Preis: CHF 18'900.–"].join("\n"));
  assert.equal(r.vehicle.ps, 150);
  assert.equal(r.vehicle.price, 18900);
  assert.deepEqual(plain(r.warnings), []);
  // the fiscal horsepower of French listings is not the engine power
  assert.equal(L.parseText("Puissance fiscale 25 CV\nPuissance 150 ch").vehicle.ps, 150);
  // nothing plausible at all: the field stays empty and gets one warning
  const none = L.parseText("Leistung: 5 PS\nLeistung: 3000 PS");
  assert.equal(none.vehicle.ps, null);
  assert.deepEqual(plain(none.warnings.map((w) => w.code)), ["psDropped"]);
});

test("the first VAT marker on the price line decides whether the price is excl. VAT", () => {
  const vat = (text) => L.parseText(text).vehicle.priceVatExcl;
  assert.equal(vat("Preis: CHF 41'900.– inkl. MwSt. (CHF 38'760.– exkl. MwSt.)"), false);
  assert.equal(vat("Preis: CHF 38'760.– exkl. MwSt., inkl. Garantie"), true);
  assert.equal(vat("Preis (exkl. MwSt)\nCHF 38'760.– inkl. Überführung"), true);
  assert.equal(vat("CHF 41'900.– TVA incluse"), false);
  assert.equal(vat("Preis: CHF 41'900.– inklusive MwSt. (exklusive Zubehör)"), false);
  assert.equal(vat("Price CHF 41'900 including VAT, excluding delivery"), false);
  assert.equal(vat("Prix CHF 38'760.– HT"), true);
  assert.equal(vat("Preis: CHF 41'900.–\nzzgl. MwSt."), true);
  assert.equal(vat("Preis: CHF 41'900.–\ninkl. MwSt."), false);
});

test("a price is only excl. VAT with a VAT word: not for 'exkl. Überführung' or a trim like 'Exclusive'", () => {
  const vat = (text) => {
    const r = L.parseText(text);
    assert.ok(r.vehicle.price > 0, `no price in ${JSON.stringify(text)}`);
    return r.vehicle.priceVatExcl;
  };
  const excl = [
    // de
    "Preis: CHF 38'760.– exkl. MwSt.",
    "Preis: CHF 38'760.– exkl. 8.1 % MwSt.",
    "Preis: CHF 38'760.– exklusive Mehrwertsteuer",
    "Preis: CHF 38'760.– zzgl. 8,1 % MwSt.",
    "Preis: CHF 38'760.– zzgl. gesetzl. MwSt.",
    "Preis: CHF 38'760.– zuzüglich der gesetzlichen Mehrwertsteuer",
    "Preis: CHF 38'760.– exkl. USt.",
    "Preis: CHF 38'760.– ohne MwSt.",
    "Preis: CHF 38'760.– plus MWST",
    "Preis: CHF 38'760.– + MwSt.",
    "Preis: CHF 38'760.– MWST exkl.",
    "Preis: CHF 38'760.– netto",
    "Preis\nCHF 38'760.–\nexklusive MwSt.",
    // fr
    "Prix: Fr. 38 760.- HT",
    "Prix: Fr. 38 760.- hors TVA",
    "Prix: Fr. 38 760.- excl. TVA",
    "Prix: Fr. 38 760.- TVA non comprise",
    // it
    "Prezzo CHF 38'760.– IVA esclusa",
    "Prezzo CHF 38'760.– escl. IVA",
    "Prezzo CHF 38'760.– + IVA",
    // en
    "Price CHF 38'760 excl. VAT",
    "Price CHF 38'760 excluding VAT",
    "Price CHF 38'760 exclusive of VAT",
    "Price CHF 38'760 plus VAT",
    "Price CHF 38'760 VAT excluded",
  ];
  const notExcl = [
    // de: other things excluded, trim names, a discount "netto" price, incl. markers first
    "Preis: CHF 41'900.– exkl. Überführung",
    "CHF 41'900.– exkl. Überführung",
    "Preis: CHF 41'900.– exkl. Überführung, inkl. MwSt.",
    "Preis: CHF 41'900.– inkl. 8.1 % MwSt., exkl. Zubehör",
    "Preis: CHF 41'900.– inkl. gesetzl. MwSt. (exkl. MwSt. CHF 38'760.–)",
    "Preis: CHF 41'900.– MwSt. inkl. (exkl. MwSt. CHF 38'760.–)",
    "Preis: CHF 41'900.– MwSt. Exclusive",
    "Mercedes-Benz C 200 Exclusive CHF 41'900.–",
    "Preis: CHF 41'900.– (Ausstattung Exclusive)",
    "Preis\nCHF 41'900.–\nExclusive",
    "Preis\nCHF 41'900.–\nExcellence",
    "Preis\nCHF 41'900.–\nExklusiv-Paket",
    "Nettopreis CHF 29'900.–",
    "CHF 29'900.– (Netto-Barzahlungspreis)",
    "Preis CHF 41'900.– ohne Anzahlung",
    "Preis CHF 41'900.– Plus-Paket",
    // fr
    "Prix: Fr. 41 900.- (excl. livraison)",
    "Prix: Fr. 41 900.- TTC (HT Fr. 38 760.-)",
    "Prix: Fr. 41 900.- y compris la TVA (hors TVA 38 760.-)",
    // it
    "Prezzo CHF 41'900.– (esclusa consegna)",
    "Prezzo CHF 41'900.– IVA compresa (IVA esclusa 38'760.–)",
    // en
    "Price CHF 41'900 Exclusive edition",
    "Price CHF 41'900 excluding delivery",
    "Price CHF 41'900 incl. VAT (excl. VAT CHF 38'760)",
  ];
  for (const text of excl) assert.equal(vat(text), true, JSON.stringify(text));
  for (const text of notExcl) assert.equal(vat(text), false, JSON.stringify(text));
  // the pasted text of a whole listing: a trim line right after the price does not count either
  const trim = L.parseText(GERMAN.replace("CHF 41'900.–\n", "CHF 41'900.–\nExclusive Line\n"));
  assert.equal(trim.vehicle.price, 41900);
  assert.equal(trim.vehicle.priceVatExcl, false);
  // long price lines full of near-markers stay fast
  for (const unit of ["exkl. ", "+ ", "zzgl der der ", "inkl. gesetzl. ", "mwst. ", "exkl der the of 8.1% "]) {
    const text = "Preis: CHF 41'900.– " + unit.repeat(Math.ceil(200000 / unit.length));
    assert.ok(fastest(() => L.parseText(text), 200) < 200, unit);
  }
});

test("found lists priceVatExcl with every price so a stale flag is never kept", () => {
  const incl = L.parseText("CHF 41'900.–");
  assert.deepEqual(plain(incl.found), ["price", "priceVatExcl"]);
  assert.equal(incl.vehicle.priceVatExcl, false);
  assert.deepEqual(plain(L.parseText("Preis: CHF 38'760.– exkl. MwSt.").found), ["price", "priceVatExcl"]);
  assert.deepEqual(plain(L.parseText("Opel Astra Test").found), ["title", "make", "model"]);
});

// Changed with PARSE-3: a title line over 90 characters used to be skipped (title ""), so a later brand
// line (an equipment item, a badge) became the title. Long dealer titles now count, cut before the
// equipment list; the brand line next to the price box wins.
test("long title lines count, cut before an equipment list; the line at the price box wins", () => {
  const long = "BMW X5 xDrive30d Muster mit einer sehr langen Beschreibung, die eher ein Satz als ein Titel ist";
  assert.ok(long.length > 90);
  assert.equal(L.parseText(`${long}\nCHF 40'000.–`).vehicle.title, "BMW X5 xDrive30d Muster mit einer sehr langen Beschreibung");
  assert.equal(L.parseText(`${long}\nBMW X5 Muster\nCHF 40'000.–`).vehicle.title, "BMW X5 Muster");
  const ninety = "BMW " + "x".repeat(86);
  assert.equal(L.parseText(ninety).vehicle.title, ninety);
  // without a separator a long title is only cut to 120 characters
  const plain120 = "BMW " + "y".repeat(140);
  assert.equal(L.parseText(`${plain120}\nCHF 40'000.–`).vehicle.title, plain120.slice(0, 120));
  // a line over 160 characters is a description, not a title
  assert.equal(L.parseText(`BMW X5 ${"z ".repeat(90)}\nCHF 40'000.–`).vehicle.title, "");
});

test("titles, models and link hints never end in half an emoji", () => {
  // the model is cut at 80 characters, right inside the emoji
  const r = L.parseText("BMW " + "x".repeat(79) + "🚗");
  assert.equal(r.vehicle.model, "x".repeat(79));
  const ld = L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "Opel " + "y".repeat(114) + "🚗" }] });
  assert.equal(ld.vehicle.title, "Opel " + "y".repeat(114));
  const hint = L.hintsFromUrl("https://www.autolina.ch/vehicles/bmw-" + "x".repeat(79) + "%F0%9F%9A%97/1");
  assert.equal(hint.model, "X" + "x".repeat(78));
});

test("fromPayload reads brand, model, fuel and gearbox given as objects or lists", () => {
  const r = L.fromPayload({
    v: 1,
    ld: [
      {
        "@type": "Car",
        name: "Q4 Muster",
        brand: [{ "@type": "Brand", name: "AUDI" }],
        model: { name: "Q4 e-tron" },
        fuelType: { name: "Elektro" },
        vehicleTransmission: [{ name: "Automatik" }],
        dateVehicleFirstRegistered: "2021-03-15",
        manufacturer: "Ignoriert AG",
      },
    ],
  });
  assert.deepEqual(
    plain(r.vehicle),
    vehicle({ title: "Audi Q4 Muster", make: "Audi", model: "Q4 e-tron", firstReg: "2021-03", fuel: "electric", gearbox: "automatic" })
  );
  assert.equal(L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "Ceed Muster", manufacturer: { name: "Kia" } }] }).vehicle.make, "Kia");
});

test("fromPayload reads an Offer with itemOffered and unitText, and keeps the excl. VAT flag of the same text price", () => {
  const r = L.fromPayload({
    v: 1,
    ld: [
      {
        "@type": "Offer",
        price: "38760",
        priceCurrency: "CHF",
        itemCondition: "https://schema.org/NewCondition",
        itemOffered: { "@type": "Car", name: "Mazda CX-5 Muster", mileageFromOdometer: { value: "15", unitText: "km" } },
      },
    ],
    text: "CHF 38'760.– exkl. MwSt.",
  });
  assert.equal(r.vehicle.price, 38760);
  assert.equal(r.vehicle.priceVatExcl, true);
  assert.equal(r.vehicle.isNew, true);
  assert.equal(r.vehicle.km, 15);
  assert.equal(r.vehicle.title, "Mazda CX-5 Muster");
  // a different text price does not lend its flag to the JSON-LD price
  const other = L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "Mazda Muster", offers: { price: 41900 } }], text: "CHF 38'760.– exkl. MwSt." });
  assert.equal(other.vehicle.price, 41900);
  assert.equal(other.vehicle.priceVatExcl, false);
});

test("an implausible JSON-LD value makes way for a later object or the page text", () => {
  const later = L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "Opel Test", offers: { price: 5 } }, { "@type": "Car", offers: { price: 21900 } }] });
  assert.equal(later.vehicle.price, 21900);
  assert.deepEqual(plain(later.warnings), []);
  const text = L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "Opel Test", mileageFromOdometer: { value: 5000000 } }], text: "21'000 km" });
  assert.equal(text.vehicle.km, 21000);
  assert.deepEqual(plain(text.warnings), []);
  const none = L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "Opel Test", offers: { price: 5 }, dateVehicleFirstRegistered: "2099-01" }] });
  assert.deepEqual(plain(none.warnings), [
    { code: "priceDropped", field: "price", level: "fix", text: "Preis unplausibel – bitte prüfen." },
    { code: "firstRegDropped", field: "firstReg", level: "fix", text: "Erstzulassung unplausibel – bitte prüfen." },
  ]);
});

test("safeUrl lower-cases the scheme and rejects invisible, bidi and control characters", () => {
  assert.equal(L.safeUrl("  HTTPS://www.autolina.ch/vehicles/bmw-x5/42  "), "https://www.autolina.ch/vehicles/bmw-x5/42");
  assert.equal(L.safeUrl("https://www.autolina.ch:443/x?a=1#b"), "https://www.autolina.ch:443/x?a=1#b");
  for (const bad of ["https://evil.example/\u202ehc.anilotua", "https://a.ch/\u200bx", "https://a.ch/x\u0085", "https://a.ch\\@b.ch/", "https://user:pw@a.ch/", "https://a.ch:80@b.ch/", "https:///x", "ftp://a.ch/"]) {
    assert.equal(L.safeUrl(bad), "", JSON.stringify(bad));
  }
  // every invisible or format character (Unicode Cf and Default_Ignorable_Code_Point) and lone surrogates
  for (const ch of ["\u061c", "\u180e", "\u2066", "\u034f", "\ufe0f", "\u3164", "\u115f", "\ufff9", "\u{e0041}", "\u{1d173}", "\ud83d", "\ude97"]) {
    assert.equal(L.safeUrl(`https://a.ch/x${ch}y`), "", JSON.stringify(ch));
  }
  // visible non-ASCII characters and emoji in the path are fine
  assert.equal(L.safeUrl("https://a.ch/fahrzeug/m\u00fcller-\ud83d\ude97"), "https://a.ch/fahrzeug/m\u00fcller-\ud83d\ude97");
  // an encoded invisible character in a link slug is a separator
  assert.deepEqual(plain(L.hintsFromUrl("https://www.autolina.ch/vehicles/bmw-x5%D8%9Cmuster%E2%80%8Cx/42")), { host: "www.autolina.ch", make: "BMW", model: "X5 Muster X" });
});

test("hintsFromUrl turns encoded control characters in a slug into separators", () => {
  assert.deepEqual(plain(L.hintsFromUrl("https://www.autolina.ch/vehicles/bmw-x5%0Amuster%00%E2%80%AEx/42")), { host: "www.autolina.ch", make: "BMW", model: "X5 Muster X" });
  assert.deepEqual(plain(L.hintsFromUrl("HTTPS://WWW.AUTOLINA.CH/vehicles/BMW-X5/1")), { host: "www.autolina.ch", make: "BMW", model: "X5" });
  assert.deepEqual(plain(L.hintsFromUrl("https://www.autolina.ch./vehicles/bmw-x5/1")), { host: "www.autolina.ch." });
  // a malformed escape keeps the raw segment and never throws
  assert.equal(L.hintsFromUrl("https://www.autolina.ch/vehicles/bmw-x5%E0%A4%A/1").make, "BMW");
});

test("bookmarklet keeps engine power lists and leaves out JSON-LD that would make the link too long", () => {
  const app = "https://example.netlify.app/";
  const href = L.bookmarklet(app);
  const page = { body: "Opel Muster Auto\nCHF 12'900.–\n45'000 km", title: "Opel Muster Auto", href: "https://www.autoscout24.ch/de/d/opel-muster-auto-1234567" };
  const engine = { "@type": "Car", name: "Opel Muster Auto", vehicleEngine: [{ enginePower: [{ value: 110, unitCode: "KWT" }, { value: 150, unitCode: "BHP" }] }] };
  const env = fakeBrowser({ ...page, scripts: [JSON.stringify(engine)] });
  runBookmarklet(href, env);
  const payload = L.decodePayload(env.opened[0][0].split("#preis=")[1]);
  assert.deepEqual(plain(payload.ld[0].vehicleEngine), [{ enginePower: [{ value: 110, unitCode: "KWT" }, { value: 150, unitCode: "BHP" }] }]);
  assert.equal(L.fromPayload(payload).vehicle.ps, 150);

  // ten bloated JSON-LD objects: the hash would exceed what the app reads, so only the text is sent
  const filler = (ch) => Array(5).fill(ch.repeat(200));
  const item = { name: filler("b"), value: filler("v"), unitCode: filler("u"), unitText: filler("t"), price: filler("p"), priceCurrency: filler("c"), itemCondition: filler("i") };
  const bloated = Array.from({ length: 10 }, () => ({ "@type": "Car", brand: Array(5).fill(item) }));
  const big = fakeBrowser({ ...page, scripts: [JSON.stringify(bloated)] });
  runBookmarklet(href, big);
  const target = big.opened[0][0];
  assert.ok(target.length < 200000, String(target.length));
  const slim = L.decodePayload(target.split("#preis=")[1]);
  assert.deepEqual(plain(slim.ld), []);
  assert.equal(L.fromPayload(slim).vehicle.price, 12900);
  assert.equal(L.fromPayload(slim).vehicle.km, 45000);
});

// ---------------------------------------------------------------------------
// Corpus: invented listing pages as copied from the portals (test/fixtures/listings)
// ---------------------------------------------------------------------------

const CORPUS_DIR = new URL("./fixtures/listings/", import.meta.url);
const CORPUS = JSON.parse(readFileSync(new URL("expected.json", CORPUS_DIR), "utf8"));
const CORPUS_IDS = Object.keys(CORPUS).filter((id) => !id.startsWith("_"));
const CORPUS_FIELDS = ["title", "make", "isNew", "firstReg", "km", "ps", "fuel", "gearbox", "price", "priceVatExcl", "newPrice"];
const corpusText = (id) => readFileSync(new URL(`${id}.txt`, CORPUS_DIR), "utf8");

test("corpus: every invented listing page gives the expected vehicle, field by field", () => {
  const files = readdirSync(CORPUS_DIR).filter((f) => f.endsWith(".txt")).map((f) => f.slice(0, -4)).sort();
  assert.deepEqual(files, [...CORPUS_IDS].sort(), "one expectation per text");
  assert.ok(CORPUS_IDS.length >= 33);
  for (const id of CORPUS_IDS) {
    const { url, expected } = CORPUS[id];
    const r = plain(L.parseText(corpusText(id), url));
    for (const field of CORPUS_FIELDS) assert.deepEqual(r.vehicle[field], expected[field], `${id}: ${field}`);
    assert.equal(r.vehicle.url, url, `${id}: url`);
    assert.deepEqual(r.warnings, [], `${id}: warnings`);
  }
});

test("corpus: through the bookmarklet the same vehicle comes out, without contact lines, query or fragment", () => {
  const href = L.bookmarklet("https://offerten.example/");
  for (const id of CORPUS_IDS) {
    const { url, expected } = CORPUS[id];
    const env = fakeBrowser({ body: corpusText(id), href: `${url}?utm_source=alert&uid=1#galerie` });
    runBookmarklet(href, env);
    assert.deepEqual(env.confirms, [], `${id}: no question on the portals`);
    const payload = L.decodePayload(env.opened[0][0].split("#preis=")[1]);
    assert.equal(payload.url, url, `${id}: link without query and fragment`);
    assert.ok(!/@|\d{3} \d{2} \d{2}|Tel\.|Tél\.|Telefon:/.test(payload.text), `${id}: no contact line`);
    // no street address, postcode line or private seller's name
    assert.ok(!/^\d{4} [A-Z]|strasse \d|^(?:Rue|Route|Via) .* \d|Privatverkäufer|Max Muster/m.test(payload.text), `${id}: no address or seller`);
    const r = plain(L.fromPayload(payload));
    for (const field of CORPUS_FIELDS) assert.deepEqual(r.vehicle[field], expected[field], `${id}: ${field}`);
  }
});

// ---------------------------------------------------------------------------
// Regression tests for the second review (invented texts; ’ as thousands mark, as on the portals)
// ---------------------------------------------------------------------------

const car = (lines, url) => plain(L.parseText(lines.join("\n"), url).vehicle);
const ldCar = (fields, extra = {}) => plain(L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "BMW X3 Muster", ...fields }], text: "", ...extra }).vehicle);
const payloadOf = (env) => L.decodePayload(env.opened[0][0].split("#preis=")[1]);

test("PARSE-1: other cars after the data are cut off, also under unknown headings or none", () => {
  const newCar = ["VOLVO EX30 Muster", "CHF 39’950.–", "Fahrzeugzustand", "Neu", "Erstzulassung", "–", "Kilometer", "10 km"];
  const card = ["VOLVO XC40 B4 Test", "CHF 29’800.–", "04.2022", "38’100 km", "136 PS", "Benzin", "Automat"];
  const headings = [
    "Weitere Angebote dieses Händlers", "Das könnte dir auch gefallen", "Zuletzt angesehen", "Mehr Fahrzeuge von Muster Auto AG",
    "Autres véhicules de ce garage", "Altri veicoli di questo rivenditore", "Potrebbe interessarti anche", "Recently viewed",
  ];
  for (const heading of headings) {
    const v = car([...newCar, heading, ...card]);
    assert.deepEqual([v.isNew, v.firstReg, v.km, v.ps, v.fuel, v.gearbox], [true, "", 10, null, "", ""], heading);
  }
  // a card right after the data, without any heading
  const used = ["BMW X3 xDrive 20d Muster", "CHF 41’900.–", "Fahrzeugzustand", "Occasion", "Erstzulassung", "03.2022", "Kilometer", "48’500 km"];
  const v = car([...used, "BMW X1 sDrive 18i Test", "CHF 29’900.–", "05.2021", "136 PS", "Benzin", "Automat"]);
  assert.deepEqual([v.firstReg, v.km, v.ps, v.fuel, v.gearbox], ["2022-03", 48500, null, "", ""]);
  // cards with the main car's own name (the dealer's identical cars) are cut at their heading
  const twin = car([...used, "Weitere Fahrzeuge dieses Händlers", "BMW X3 xDrive 20d Muster", "CHF 39’900.–", "136 PS", "Benzin"]);
  assert.deepEqual([twin.ps, twin.fuel], [null, ""]);
  // a new car's age never comes from an unlabelled date
  assert.equal(car(["VOLVO EX30 Muster", "CHF 39’950.–", "Zustand", "Neu", "Lieferung", "04.2022"]).firstReg, "");
});

test("PARSE-2: with the price on request no other amount becomes the price", () => {
  const head = ["PORSCHE 911 Carrera 4S Muster", "Preis auf Anfrage"];
  const np = car([...head, "Neupreis", "CHF 214’600.–"]);
  assert.deepEqual([np.price, np.newPrice], [null, 214600]);
  assert.equal(car([...head, "Anzahlung", "CHF 28’000.–"]).price, null);
  assert.equal(car([...head, "Monatliche Rate", "CHF 1’890.–"]).price, null);
  assert.equal(car([...head, "Erstzulassung", "05.2021", "Das könnte dir auch gefallen", "PORSCHE 911 Test", "CHF 139’900.–"]).price, null);
  assert.equal(car(["PORSCHE 911 Essai", "Prix sur demande", "Prix neuf", "CHF 214 600.–"]).price, null);
  assert.equal(car(["PORSCHE 911 Prova", "Prezzo su richiesta", "Prezzo nuovo", "CHF 214’600.–"]).price, null);
  assert.equal(car(["PORSCHE 911 Muster", "Preis", "auf Anfrage", "Neupreis", "CHF 214’600.–"]).price, null);
  assert.equal(car(["PORSCHE 911 Muster", "Auf Anfrage", "Neupreis", "CHF 214’600.–"]).price, null);
  // no price shown at all: a new-price, down-payment or residual-value line is no price either
  assert.equal(car(["PORSCHE 911 Muster", "Neupreis", "CHF 214’600.–"]).price, null);
  assert.equal(car(["PORSCHE 911 Muster", "Erstzulassung", "05.2021", "Anzahlung", "CHF 28’000.–", "Restwert", "CHF 61’000.–"]).price, null);
  assert.ok(!L.parseText([...head, "Neupreis", "CHF 214’600.–"].join("\n")).found.includes("price"));
  // a leasing row "auf Anfrage" says nothing about the price
  assert.equal(car(["PORSCHE 911 Muster", "CHF 139’900.–", "Leasing", "Auf Anfrage"]).price, 139900);
});

test("PARSE-3: the title is the brand line at the price box, never a badge, breadcrumb or equipment line", () => {
  const long = "AUDI A4 Avant 40 TDI quattro S line Muster Edition S-tronic (CH) - Matrix LED, ACC, AHK, Virtual Cockpit";
  const a = car([long, "CHF 32’800.–", "Audi virtual cockpit plus"]);
  const want = "Audi A4 Avant 40 TDI quattro S line Muster Edition S-tronic (CH)";
  assert.deepEqual([a.title, a.make, a.model], [want, "Audi", want.slice(5)]);
  assert.equal(car(["Mercedes-Benz Certified", "MERCEDES-BENZ A 200 Progressive Muster", "CHF 26’900.–"]).title, "Mercedes-Benz A 200 Progressive Muster");
  assert.equal(car(["BMW Premium Selection", "BMW 320d xDrive Touring Muster", "CHF 26’900.–"]).title, "BMW 320d xDrive Touring Muster");
  assert.equal(car(["Audi Approved :plus", "AUDI Q3 Muster", "CHF 26’900.–"]).title, "Audi Q3 Muster");
  assert.equal(car(["Startseite", "Auto", "BMW", "BMW X3", "BMW X3 xDrive 20d M Sport Muster", "CHF 41’900.–"]).title, "BMW X3 xDrive 20d M Sport Muster");
  assert.equal(car(["Startseite › Occasionen › BMW › X3", "BMW X3 xDrive 20d Muster", "CHF 41’900.–"]).title, "BMW X3 xDrive 20d Muster");
  assert.equal(car(["BMW Financial Services", "Audi Zentrum Muster AG", "AUDI Q3 Muster", "CHF 26’900.–"]).title, "Audi Q3 Muster");
  // price first (a phone layout): the title right below the price box
  assert.equal(car(["CHF 41’900.–", "BMW X3 xDrive 20d Muster", "03.2022"]).title, "BMW X3 xDrive 20d Muster");
  // bookmarklet: the text title at the price box wins; without one, the page title beats an equipment line
  const url = "https://www.autoscout24.ch/de/d/audi-a4-avant-40-tdi-quattro-muster-00000006";
  const p = L.fromPayload({ v: 1, url, title: `${long.slice(0, 80)} kaufen - AutoScout24`, text: [long, "CHF 32’800.–", "Audi virtual cockpit plus"].join("\n") });
  assert.equal(p.vehicle.title, want);
  const q = L.fromPayload({ v: 1, url, title: "AUDI A4 Avant 40 TDI Muster kaufen - AutoScout24", text: "Highlights\nAudi virtual cockpit plus\nErstzulassung\n03.2021" });
  assert.equal(q.vehicle.title, "Audi A4 Avant 40 TDI Muster");
  const longPage = L.fromPayload({ v: 1, url, title: `${long} kaufen - AutoScout24`, text: "" });
  assert.equal(longPage.vehicle.title, want);
});

test("PARSE-4: mileage per year of a leasing calculator is no odometer", () => {
  const rows = [
    ["MERCEDES-BENZ GLC Muster", "CHF 58’700.–", "Kilometer pro Jahr", "10’000 km", "Kilometer", "23’400 km"],
    ["MERCEDES-BENZ GLC Muster", "CHF 58’700.–", "Laufleistung pro Jahr", "15’000 km", "Kilometer", "23’400 km"],
    ["MERCEDES-BENZ GLC Muster", "CHF 58’700.–", "Kilometer/Jahr", "10’000 km", "Kilometer", "23’400 km"],
    ["MERCEDES-BENZ GLC Muster", "CHF 58’700.–", "km pro Jahr", "10’000 km", "Kilometer", "23’400 km"],
    ["PEUGEOT 3008 Essai", "CHF 23 400.–", "Kilométrage annuel", "10 000 km", "Kilométrage", "23 400 km"],
    ["PEUGEOT 3008 Essai", "CHF 23 400.–", "km par an", "10 000 km", "Kilométrage", "23 400 km"],
    ["FIAT 500X Prova", "CHF 18’900.–", "Chilometraggio annuo", "10’000 km", "Chilometraggio", "23’400 km"],
    ["FIAT 500X Prova", "CHF 18’900.–", "km all'anno", "10’000 km", "Chilometraggio", "23’400 km"],
    ["BMW X3 Muster", "CHF 41’900.–", "Mileage per year", "10’000 km", "Mileage", "23’400 km"],
    // the visible text lists every option of a select
    ["MERCEDES-BENZ GLC Muster", "CHF 58’700.–", "Kilometer pro Jahr", "5’000 km", "10’000 km", "15’000 km", "Kilometer", "23’400 km"],
  ];
  for (const lines of rows) assert.equal(car(lines).km, 23400, lines[2]);
  // without an odometer row nothing is taken from the calculator
  assert.equal(car(["MERCEDES-BENZ GLC Muster", "CHF 58’700.–", "Kilometer pro Jahr", "5’000 km", "10’000 km", "Laufzeit", "48 Monate"]).km, null);
  assert.equal(car(["MERCEDES-BENZ GLC Muster", "CHF 58’700.–", "Kilometer/Jahr", "10’000 km"]).km, null);
  assert.equal(car(["BMW X3 Muster", "CHF 41’900.–", "Leasing: 48 Monate, 10’000 km/Jahr"]).km, null);
  // search filters are no values either
  const filters = car(["BMW X3 Muster", "CHF 41’900.–", "Erstzulassung ab", "2015", "Kilometer bis", "50’000 km", "Preis bis", "CHF 50’000"]);
  assert.deepEqual([filters.price, filters.firstReg, filters.km], [41900, "", null]);
});

test("PARSE-5: new-price and option rows in any language are never the price", () => {
  for (const label of ["Prezzo di listino", "Prezzo a nuovo", "Prezzo catalogo", "Prezzo nuovo"]) {
    const v = car(["FIAT 500X Prova", "CHF 18’900.–", label, "CHF 32’400.–"]);
    assert.deepEqual([v.price, v.newPrice], [18900, 32400], label);
  }
  for (const label of ["Prix à neuf", "Prix neuf", "Prix catalogue", "Prix de catalogue", "Prix du neuf"]) {
    const v = car(["PEUGEOT 3008 Essai", "CHF 24 900.–", label, "CHF 41 300.–"]);
    assert.deepEqual([v.price, v.newPrice], [24900, 41300], label);
  }
  for (const label of ["Neupreis", "Katalogpreis", "Neupreis inkl. Optionen", "Listenpreis", "New price", "List price"]) {
    const v = car(["AUDI A6 Muster", "CHF 39’800.–", label, "CHF 92’350.–"]);
    assert.deepEqual([v.price, v.newPrice], [39800, 92350], label);
  }
  for (const label of ["Prix des options", "Preis Sonderausstattung", "Optionen", "Preis gesenkt", "Preis unter Marktwert", "Preis bis"]) {
    assert.equal(car(["AUDI A6 Muster", "CHF 39’800.–", label, "CHF 6’200.–"]).price, 39800, label);
  }
  // a VAT note or an inclusion note on a price label is fine
  assert.equal(car(["AUDI A6 Muster", "Preis inkl. MwSt.", "CHF 39’800.–"]).price, 39800);
  assert.equal(car(["AUDI A6 Muster", "Preis inkl. Überführung", "CHF 39’800.–"]).price, 39800);
  // an option price is no price either when the main price is missing
  assert.equal(car(["AUDI A6 Muster", "Preis Sonderausstattung", "CHF 21’700.–"]).price, null);
  assert.equal(car(["PEUGEOT 3008 Essai", "Prix des options CHF 6 200.–"]).price, null);
});

test("PARSE-6: a dealer link, an in-page navigation or a search link before the data does not cut it off", () => {
  const data = ["Fahrzeugzustand", "Occasion", "Erstzulassung", "03.2022", "Kilometer", "48’500 km"];
  const between = [
    ["Muster Garage AG", "Weitere Fahrzeuge (124)"],
    ["Übersicht", "Ausstattung", "Ähnliche Fahrzeuge"],
    ["Ähnliche Fahrzeuge suchen"],
    ["Muster Garage AG", "Mehr von diesem Händler"],
    ["Alle Fahrzeuge des Händlers anzeigen"],
  ];
  for (const lines of between) {
    const v = car(["BMW X3 Muster", "CHF 41’900.–", ...lines, ...data]);
    assert.deepEqual([v.isNew, v.firstReg, v.km], [false, "2022-03", 48500], lines.join(" / "));
  }
  const fr = car(["PEUGEOT 3008 Essai", "CHF 24 900.–", "Aperçu", "Équipements", "Véhicules similaires", "État", "Occasion", "Kilométrage", "54 300 km"]);
  assert.deepEqual([fr.isNew, fr.km], [false, 54300]);
  // a leasing teaser is no price box
  const lease = car(["BMW X3 Muster", "Leasing ab CHF 499.–/Mt.", "Weitere Fahrzeuge des Händlers", "CHF 41’900.–", "Erstzulassung", "03.2022"]);
  assert.deepEqual([lease.price, lease.firstReg], [41900, "2022-03"]);
});

test("PARSE-7: a condition badge or chip near the title gives the condition", () => {
  assert.equal(car(["KIA Sportage Muster", "Neuwagen", "CHF 46’950.–", "0 km"]).isNew, true);
  assert.equal(car(["Neuwagen", "Sofort verfügbar", "KIA Sportage Muster", "CHF 46’950.–"]).isNew, true);
  assert.equal(car(["1 / 18", "Neu", "VOLVO EX30 Muster", "CHF 39’950.–"]).isNew, true);
  assert.equal(car(["1 / 15", "Nuovo", "TOYOTA Yaris Cross Prova", "CHF 33’490.–"]).isNew, true);
  for (const badge of ["Occasion", "Gebrauchtwagen", "Vorführwagen", "Vorführfahrzeug", "Tageszulassung", "Usato", "OccasionAb MFK"]) {
    assert.equal(car(["KIA Sportage Muster", badge, "CHF 26’950.–"]).isNew, false, badge);
  }
  assert.equal(car(["KIA Sportage Muster", "CHF 46’950.–", "NeuwagenSofort verfügbar"]).isNew, true);
  assert.equal(car(["Accueil › Occasions › Volkswagen › Tiguan", "VW Tiguan Essai", "Prix CHF 26'500.-"]).isNew, false);
  // the portal's menu ("Occasionen", "Neuwagen") above the title is no badge, and a label wins
  assert.equal(car(["autolina", "Occasionen", "Neuwagen", "Händler", "Login", "Startseite", "SKODA Octavia Muster", "CHF 31'900.-"]).isNew, null);
  assert.equal(car(["KIA Sportage Muster", "Neuwagen", "CHF 46’950.–", "Zustand", "Tageszulassung"]).isNew, false);
  // a short "Neu" further down is something else (new tyres)
  assert.equal(car(["KIA Sportage Muster", "CHF 26’950.–", "Erstzulassung", "03.2021", "Kilometer", "41’000 km", "Reifen", "Neu"]).isNew, null);
});

test("PARSE-8: after a price drop the current price counts", () => {
  assert.equal(car(["BMW X3 Muster", "CHF 43’900.– CHF 41’900.–inkl. MwSt."]).price, 41900);
  assert.equal(car(["SKODA Kodiaq Muster", "Preis gesenkt", "CHF 29’900.–", "CHF 27’900.–"]).price, 27900);
  assert.equal(car(["SKODA Kodiaq Muster", "CHF 29’900.–", "CHF 27’900.–", "Leasing ab CHF 319.–/Mt."]).price, 27900);
  const statt = car(["CUPRA Formentor Muster", "CHF 36’900.- statt CHF 45’600.-", "Neupreis inkl. Optionen", "CHF 45’600.-"]);
  assert.deepEqual([statt.price, statt.newPrice], [36900, 45600]);
  assert.equal(car(["CUPRA Formentor Muster", "CHF 36’900.- inkl. 12 Monate Garantie"]).price, 36900);
  assert.equal(car(["PEUGEOT 3008 Essai", "CHF 24 900.– au lieu de CHF 27 900.–"]).price, 24900);
  assert.equal(car(["CUPRA Formentor Muster", "Preis", "CHF 36’900.- statt CHF 45’600.-"]).price, 36900);
  assert.equal(car(["CUPRA Formentor Muster", "Preis: CHF 36’900.– inkl. 12 Monate Garantie, Neuwagen"]).price, 36900);
  assert.equal(car(["CUPRA Formentor Muster", "statt CHF 45’600.– nur CHF 36’900.–"]).price, 36900);
  // a saving or a monthly amount is no price
  assert.equal(car(["CUPRA Formentor Muster", "Sie sparen CHF 8’700.-", "CHF 36’900.-"]).price, 36900);
  assert.equal(car(["CUPRA Formentor Muster", "CHF 1’290.–/Mt.", "CHF 36’900.-"]).price, 36900);
  // a second, higher or much lower amount is no price drop
  assert.equal(car(["SKODA Kodiaq Muster", "CHF 27’900.–", "CHF 31’500.–"]).price, 27900);
  assert.equal(car(["SKODA Kodiaq Muster", "CHF 27’900.–", "CHF 1’900.–"]).price, 27900);
});

test("PARSE-9: table rows copied with tabs give one label/value pair per cell pair", () => {
  const v = car([
    "SKODA Octavia Muster", "CHF 31’900.-",
    "1. Inverkehrsetzung\t03.2022\tKilometer\t48’500 km",
    "Treibstoff\tDiesel\tGetriebe\tAutomatik (DSG)",
    "Leistung\t150 PS / 110 kW\tNeupreis\tCHF 52’300.-",
    "Zustand\tOccasion\tFahrzeug-Nr.\tMU-00002",
  ]);
  assert.deepEqual([v.firstReg, v.km, v.fuel, v.gearbox, v.ps, v.newPrice, v.isNew], ["2022-03", 48500, "diesel", "automatic", 150, 52300, false]);
  const back = car(["SKODA Octavia Muster", "CHF 31’900.-", "Kilometer\t48’500 km\t1. Inverkehrsetzung\t03.2022"]);
  assert.deepEqual([back.firstReg, back.km], ["2022-03", 48500]);
  // a year followed by the next label is no mileage, also when the cells were joined with spaces
  assert.equal(car(["SKODA Octavia Muster", "CHF 31’900.-", "Baujahr 2022 Kilometer 48’500"]).km, null);
});

test("PARSE-10: first registration labels in all languages; inspection, warranty and service dates never count", () => {
  const reg = (lines) => car(lines).firstReg;
  assert.equal(reg(["PEUGEOT 3008 Essai", "CHF 24 900.–", "Dernière expertise", "04.2024", "Première immatriculation", "07.2020"]), "2020-07");
  assert.equal(reg(["PEUGEOT 3008 Essai", "CHF 24 900.–", "Garantie", "jusqu'au", "07.2027", "1re immatriculation", "07.2020"]), "2020-07");
  assert.equal(reg(["PEUGEOT 3008 Essai", "CHF 24 900.–", "1ère immatriculation: 07/2020"]), "2020-07");
  assert.equal(reg(["PEUGEOT 3008 Essai", "CHF 24 900.–", "Mise en circulation", "07.2020"]), "2020-07");
  assert.equal(reg(["BMW X3 Muster", "CHF 41’900.–", "Garantie bis", "03.2027", "1. Inverkehrssetzung", "03.2022"]), "2022-03");
  assert.equal(reg(["BMW X3 Muster", "CHF 41’900.–", "1. Zulassung", "03.2022"]), "2022-03");
  assert.equal(reg(["FIAT 500X Prova", "CHF 18’900.–", "Collaudo", "05.2024", "Immatricolazione", "04.2022"]), "2022-04");
  assert.equal(reg(["OPEL Astra Muster", "CHF 12’900.–", "Jahrgang", "2019"]), "2019-07");
  for (const label of ["Letzte MFK", "Nächste MFK", "Dernière expertise", "Expertisée", "Garantie bis", "Service", "Collaudo", "Batteriegarantie bis", "Modelljahr"]) {
    assert.equal(reg(["BMW X3 Muster", "CHF 41’900.–", label, "02.2025"]), "", label);
  }
});

test("PARSE-11: charging power is no engine power", () => {
  const ps = (lines) => car(lines).ps;
  assert.equal(ps(["RENAULT Megane E-Tech Essai", "CHF 27 400.–", "Puissance de charge (DC)", "130 kW", "Puissance", "220 ch"]), 220);
  assert.equal(ps(["RENAULT Megane E-Tech Essai", "CHF 27 400.–", "Puissance de charge (AC)", "22 kW", "Puissance", "220 ch"]), 220);
  assert.equal(ps(["FIAT 600e Prova", "CHF 29’900.–", "Potenza di ricarica DC", "100 kW", "Potenza", "156 CV"]), 156);
  assert.equal(ps(["VW ID.4 Muster", "CHF 33’900.–", "Leistung (Laden DC)", "150 kW", "Leistung", "204 PS"]), 204);
  assert.equal(ps(["VW ID.4 Muster", "CHF 33’900.–", "Charging power", "150 kW"]), null);
  assert.equal(ps(["RENAULT Megane E-Tech Essai", "CHF 27 400.–", "Puissance de charge (DC)", "130 kW"]), null);
  assert.equal(ps(["RENAULT Megane E-Tech Essai", "CHF 27 400.–", "Puissance fiscale", "7 CV"]), null);
});

test("PARSE-12: a VAT note right above or below the price counts, one that belongs to another amount does not", () => {
  const vat = (lines) => {
    const v = car(lines);
    return [v.price, v.priceVatExcl];
  };
  assert.deepEqual(vat(["VW Caddy Muster", "Preis exkl. 8.1% MwSt", "CHF 21’900.–"]), [21900, true]);
  assert.deepEqual(vat(["VW Caddy Muster", "Preis (exkl. 8.1 % MwSt.)", "CHF 21’900.–"]), [21900, true]);
  assert.deepEqual(vat(["VW Caddy Muster", "exkl. MwSt.", "CHF 21’900.–"]), [21900, true]);
  assert.deepEqual(vat(["VW Caddy Muster", "Nettopreis exkl. MwSt.", "CHF 21’900.–"]), [21900, true]);
  assert.deepEqual(vat(["VW Caddy Muster", "CHF 21’900.–", "exkl. MwSt."]), [21900, true]);
  assert.deepEqual(vat(["FORD Transit Essai", "Prix HT (TVA 8,1 % en sus)", "CHF 32 900.–"]), [32900, true]);
  assert.deepEqual(vat(["FORD Transit Essai", "CHF 32 900.– HT", "CHF 35 565.– TTC"]), [32900, true]);
  assert.deepEqual(vat(["BMW X3 Muster", "CHF 41’900.– (CHF 38’760.– exkl. MwSt.)"]), [41900, false]);
  assert.deepEqual(vat(["BMW X3 Muster", "CHF 41’900.– / exkl. MwSt. CHF 38’760.–"]), [41900, false]);
  assert.deepEqual(vat(["BMW X3 Muster", "Preis: CHF 41’900.– (CHF 38’760.– exkl. MwSt.)"]), [41900, false]);
  assert.deepEqual(vat(["BMW X3 Muster", "CHF 38’760.– exkl. MwSt. / CHF 41’900.– inkl. MwSt."]), [38760, true]);
  // a title above the price is no VAT note, a line with its own amount below neither
  assert.deepEqual(vat(["VW Caddy Cargo Netto Muster", "CHF 21’900.–", "Leasing ab CHF 309.–/Mt. exkl. MwSt."]), [21900, false]);
});

test("PARSE-13: HTML entities in JSON-LD strings are decoded", () => {
  const a = ldCar({ name: "LYNK &amp; CO 01 Muster", brand: { "@type": "Brand", name: "Lynk &amp; Co" }, offers: { price: 39900, priceCurrency: "CHF" } });
  assert.deepEqual([a.title, a.make, a.model], ["Lynk & Co 01 Muster", "Lynk & Co", "01 Muster"]);
  const named = ldCar({ name: "BMW X3 xDrive 20d &#8211; &quot;Muster&quot; &#x26; &lt;Test&gt;&nbsp;&#39;Edition&#39; &apos;S&apos;" });
  assert.equal(named.title, "BMW X3 xDrive 20d – \"Muster\" & <Test> 'Edition' 'S'");
  // invalid code points and hidden characters are dropped; an unknown or overlong entity stays text
  assert.equal(ldCar({ name: "Opel Astra &#0;&#xD800;&#8238;Muster &#99999999; &copy;" }).title, "Opel Astra Muster &#99999999; &copy;");
  assert.equal(ldCar({ name: "Astra Muster", brand: "Opel &amp; Co" }).make, "Opel");
});

test("PARSE-14: JSON-LD prices, mileage, power, condition and VAT in other shapes", () => {
  assert.equal(ldCar({ offers: { "@type": "AggregateOffer", lowPrice: 41900, highPrice: 41900, priceCurrency: "CHF" } }).price, 41900);
  assert.equal(ldCar({ offers: { "@type": "AggregateOffer", lowPrice: "41900", priceCurrency: "CHF" } }).price, 41900);
  assert.equal(ldCar({ offers: { "@type": "AggregateOffer", lowPrice: 39900, highPrice: 44900, priceCurrency: "CHF" } }).price, null);
  assert.equal(ldCar({ offers: { "@type": "Offer", priceSpecification: { price: 41900, priceCurrency: "CHF" } } }).price, 41900);
  const specs = [{ price: 38500, priceCurrency: "EUR" }, { price: 41900, priceCurrency: "CHF" }];
  assert.equal(ldCar({ offers: { "@type": "Offer", priceSpecification: specs } }).price, 41900);
  // price 0 means "on request": no price and no warning
  const zero = L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "BMW X3 Muster", offers: { price: 0, priceCurrency: "CHF" } }], text: "" });
  assert.deepEqual([zero.vehicle.price, plain(zero.warnings)], [null, []]);
  assert.equal(ldCar({ mileageFromOdometer: "48’500 km" }).km, 48500);
  assert.equal(ldCar({ mileageFromOdometer: { value: "48500 km", unitCode: "KMT" } }).km, 48500);
  assert.equal(ldCar({ mileageFromOdometer: { value: "30'000 mi" } }).km, null);
  assert.equal(ldCar({ vehicleEngine: { enginePower: { value: 190, unitCode: "N12" } } }).ps, 190);
  assert.equal(ldCar({ vehicleEngine: { enginePower: "190 PS" } }).ps, 190);
  assert.equal(ldCar({ vehicleEngine: { enginePower: { value: "140 kW" } } }).ps, 190); // 140 × 1.35962 = 190.3
  assert.equal(ldCar({ vehicleEngine: { enginePower: { value: "190" } } }).ps, null); // no unit: unknown
  for (const [cond, isNew] of [["Occasion", false], ["used", false], ["UsedCondition", false], ["https://schema.org/NewCondition", true], ["Neuwagen", true]]) {
    assert.equal(ldCar({ itemCondition: cond }).isNew, isNew, cond);
  }
  // valueAddedTaxIncluded false marks the JSON-LD price as excl. VAT, also on a priceSpecification
  const excl = ldCar({ offers: { price: 38760, priceCurrency: "CHF", valueAddedTaxIncluded: false } });
  assert.deepEqual([excl.price, excl.priceVatExcl], [38760, true]);
  const spec = ldCar({ offers: { price: 38760, priceCurrency: "CHF", priceSpecification: { price: 38760, valueAddedTaxIncluded: false } } });
  assert.deepEqual([spec.price, spec.priceVatExcl], [38760, true]);
  const incl = ldCar({ offers: { price: 41900, priceCurrency: "CHF", valueAddedTaxIncluded: true } }, { text: "CHF 41’900.– exkl. MwSt." });
  assert.deepEqual([incl.price, incl.priceVatExcl], [41900, false]);
  // the bookmarklet keeps these keys
  const offers = { "@type": "AggregateOffer", lowPrice: 38760, highPrice: 38760, priceCurrency: "CHF", priceSpecification: { price: 38760, valueAddedTaxIncluded: false } };
  const env = fakeBrowser({ href: "https://www.autoscout24.ch/de/d/bmw-x3-muster-00000001", scripts: [JSON.stringify({ "@type": "Car", name: "BMW X3 Muster", offers })] });
  runBookmarklet(L.bookmarklet("https://offerten.example/"), env);
  const payload = payloadOf(env);
  assert.deepEqual(plain(payload.ld[0].offers), offers);
  assert.deepEqual([L.fromPayload(payload).vehicle.price, L.fromPayload(payload).vehicle.priceVatExcl], [38760, true]);
});

test("PARSE-15: a unit in the label applies to a bare value", () => {
  const ps = (lines) => car(["HYUNDAI Tucson Muster", "CHF 33’900.–", ...lines]).ps;
  assert.equal(ps(["Leistung (kW)", "169"]), 230); // 169 × 1.35962 = 229.8
  assert.equal(ps(["Leistung (kW) 169"]), 230);
  assert.equal(ps(["Leistung (PS)", "230"]), 230);
  assert.equal(ps(["Leistung (PS) 230"]), 230);
  assert.equal(ps(["Leistung in kW: 169"]), 230);
  assert.equal(ps(["Leistung kW", "169"]), 230);
  assert.equal(ps(["Puissance (ch)", "230"]), 230);
  // a unit in the value wins
  assert.equal(ps(["Leistung (kW)", "230 PS"]), 230);
  const v = car(["HYUNDAI Tucson Muster", "Preis (CHF)", "33’900.-", "Kilometerstand (km)", "18’700"]);
  assert.deepEqual([v.price, v.km], [33900, 18700]);
});

test("PARSE-16: JSON-LD of the listing's car wins over other products and standalone offers", () => {
  const main = { "@type": "Car", name: "BMW X3 xDrive 20d Muster", brand: { name: "BMW" }, offers: { price: 41900, priceCurrency: "CHF" }, mileageFromOdometer: { value: 48500, unitCode: "KMT" } };
  const p = (ld, extra = {}) => plain(L.fromPayload({ v: 1, ld, text: "", ...extra }).vehicle);
  const product = { "@type": "Product", name: "AUDI Q5 40 TDI Test", brand: { name: "Audi" }, offers: { price: 44500, priceCurrency: "CHF" }, mileageFromOdometer: { value: 29800, unitCode: "KMT" } };
  const a = p([product, main]);
  assert.deepEqual([a.title, a.price, a.km], ["BMW X3 xDrive 20d Muster", 41900, 48500]);
  assert.equal(p([{ "@type": "Offer", name: "Leasing ab", price: 1290, priceCurrency: "CHF" }, main]).price, 41900);
  // a standalone offer gives no price at all
  assert.equal(p([{ "@type": "Offer", price: 1290, priceCurrency: "CHF" }, { "@type": "Car", name: "BMW X3 Muster" }]).price, null);
  // of several cars, the one that matches the page title and the link
  const other = { "@type": "Car", name: "BMW X1 sDrive 18i Test", offers: { price: 29900, priceCurrency: "CHF" }, mileageFromOdometer: { value: 61000, unitCode: "KMT" } };
  const b = p([other, main], { title: "BMW X3 xDrive 20d Muster kaufen - AutoScout24", url: "https://www.autoscout24.ch/de/d/bmw-x3-xdrive-20d-muster-00000001" });
  assert.deepEqual([b.title, b.price, b.km], ["BMW X3 xDrive 20d Muster", 41900, 48500]);
  // fields never mix between cars: a gap stays a gap (the text may fill it)
  const c = p([{ ...main, mileageFromOdometer: undefined }, other]);
  assert.deepEqual([c.title, c.km], ["BMW X3 xDrive 20d Muster", null]);
  // a Product counts when there is no car object
  assert.equal(p([product]).price, 44500);
  // JSON-LD under mainEntity, and an Offer's price for the car it offers, also through the bookmarklet
  const href = L.bookmarklet("https://offerten.example/");
  const scripts = [
    JSON.stringify({ "@type": "WebPage", mainEntity: { "@type": "Car", name: "BMW X3 Muster", mileageFromOdometer: { value: 48500, unitCode: "KMT" } } }),
    JSON.stringify({ "@type": "Offer", price: 41900, priceCurrency: "CHF", itemCondition: "https://schema.org/UsedCondition", itemOffered: { "@type": "Car", name: "BMW X3 Muster" } }),
  ];
  const env = fakeBrowser({ href: "https://www.autoscout24.ch/de/d/bmw-x3-muster-00000001", scripts });
  runBookmarklet(href, env);
  const r = plain(L.fromPayload(payloadOf(env)).vehicle);
  assert.deepEqual([r.title, r.price, r.km, r.isNew], ["BMW X3 Muster", 41900, 48500, false]);
});

// Changed with PARSE-17 (final check): a JSON-LD list of electric and petrol or diesel is a hybrid, as
// parseFuel("Elektro/Benzin"); it used to be "phev". The plug-in hybrid comes from a more specific text.
test("PARSE-17: a JSON-LD fuel list is a hybrid; a vaguer JSON-LD fuel gives way to the plug-in hybrid in the text", () => {
  const fuel = (fuelType, text = "") => L.fromPayload({ v: 1, ld: [{ "@type": "Car", name: "MERCEDES-BENZ GLC 300 e Muster", fuelType }], text }).vehicle.fuel;
  assert.equal(fuel(["Elektro", "Benzin"]), "hybrid");
  assert.equal(fuel(["Benzin", "Elektro"]), "hybrid");
  assert.equal(fuel(["Diesel", { name: "Elektro" }]), "hybrid");
  assert.equal(fuel(["Benzin", "Elektro"]), L.parseFuel("Elektro/Benzin"));
  assert.equal(fuel(["Benzin", "Elektro"], "Treibstoff\nPlug-in-Hybrid (Benzin/Elektro)"), "phev");
  assert.equal(fuel(["Benzin", "Elektro"], "Treibstoff\nElektro"), "hybrid");
  assert.equal(fuel(["Elektro", "Benzin"], "Treibstoff\nVollhybrid (Benzin/Elektro)"), "hybrid");
  assert.equal(fuel("Elektro", "Treibstoff\nPlug-in-Hybrid Benzin/Elektro"), "phev");
  assert.equal(fuel(["Elektro", "Benzin"], "Treibstoff\nPlug-in-Hybrid Benzin/Elektro"), "phev");
  assert.equal(fuel("Benzin", "Treibstoff\nMild-Hybrid Benzin/Elektro"), "hybrid");
  // an explicit JSON-LD fuel stays when the text is not more specific
  assert.equal(fuel("Plug-in-Hybrid", "Treibstoff\nHybrid"), "phev");
  assert.equal(fuel("Elektro", "Treibstoff\nElektro"), "electric");
  assert.equal(fuel("Diesel", "Treibstoff\nBenzin"), "diesel");
});

test("PARSE-18: ALPINA and other makes of the Swiss portals are known", () => {
  const a = car(["ALPINA B3 Touring Allrad Muster", "CHF 79’900.–"]);
  assert.deepEqual([a.title, a.make, a.model], ["Alpina B3 Touring Allrad Muster", "Alpina", "B3 Touring Allrad Muster"]);
  assert.equal(car(["BMW ALPINA B5 Muster"]).make, "Alpina");
  const makes = [
    ["LADA Niva Muster", "Lada"], ["GMC Sierra Muster", "GMC"], ["Lincoln Navigator Muster", "Lincoln"], ["Caterham Seven Muster", "Caterham"],
    ["Aixam City Muster", "Aixam"], ["Omoda 5 Muster", "Omoda"], ["VinFast VF 8 Muster", "VinFast"], ["Mercedes-Maybach S 580 Muster", "Mercedes-Benz"],
  ];
  for (const [line, make] of makes) assert.equal(car([line]).make, make, line);
  assert.equal(car(["Mercedes-Maybach S 580 Muster"]).title, "Mercedes-Benz Maybach S 580 Muster");
  assert.deepEqual(plain(L.hintsFromUrl("https://www.autoscout24.ch/de/d/alpina-b3-touring-muster-00000001")), { host: "www.autoscout24.ch", make: "Alpina", model: "B3 Touring Muster" });
});

test("NEW-parser-1: a warranty mileage or a charging power on the line below its heading is no vehicle value", () => {
  const base = ["CUPRA Born Muster", "CHF 42’900.–", "Fahrzeugzustand", "Neu", "Erstzulassung", "–", "Kilometer", "–", "Leistung", "231 PS", "Treibstoff", "Elektro"];
  const rows = [
    ["Werksgarantie", "5 Jahre / 150’000 km"], ["Batteriegarantie", "8 Jahre / 160’000 km"], ["Garantie", "5 Jahre / 100’000 km"],
    ["Restgarantie", "24 Monate oder 50’000 km"], ["Service-Intervall", "30’000 km"], ["Garantie", "8 ans / 160 000 km"],
  ];
  for (const lines of rows) assert.equal(car([...base, ...lines]).km, null, lines[0]);
  assert.equal(car(base.filter((l, i) => i !== 6 && i !== 7).concat(["Garantie", "5 Jahre / 100’000 km"])).km, null);
  assert.equal(car(["CUPRA Born Muster", "CHF 32’900.–", "Erstzulassung", "05.2023", "Kilometer", "auf Anfrage", "Restgarantie", "24 Monate oder 50’000 km"]).km, null);
  assert.equal(car(["VW ID.4 Muster", "CHF 33’900.–", "Erstzulassung", "05.2022", "Kilometer", "38’000 km", "Ladeleistung DC", "135 kW", "Treibstoff", "Elektro"]).ps, null);
  assert.equal(car(["VW ID.4 Muster", "CHF 33’900.–", "Max. Ladeleistung (DC)", "135 kW", "Systemleistung", "306 PS"]).ps, null);
  // unlabelled key facts still count
  const facts = car(["VW ID.4 Muster", "CHF 33’900.–", "05.2022", "38’000 km", "204 PS", "Elektro", "Automat"]);
  assert.deepEqual([facts.firstReg, facts.km, facts.ps, facts.fuel, facts.gearbox], ["2022-05", 38000, 204, "electric", "automatic"]);
});

test("SEC-3: bidi, control and invisible characters never reach a returned string", () => {
  const hidden = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
  const t = L.parseText("Audi A4 Muster \u202e0099 FHC\u0000\u001b\u007f\u0085\nCHF 21'500.–").vehicle;
  assert.deepEqual([t.title, t.model], ["Audi A4 Muster 0099 FHC", "A4 Muster 0099 FHC"]);
  const labels = L.parseText("Marke: Opel\u200f\nModell: Astra \u2066Muster\u2069 \u061c\u2060Edition").vehicle;
  assert.deepEqual([labels.title, labels.make, labels.model], ["Opel Astra Muster Edition", "Opel", "Astra Muster Edition"]);
  const ld = L.fromPayload({
    v: 1,
    ld: [{ "@type": "Car", name: "Seat Leon ST Muster \u202e0099 FHC\u0000\u0085 &#8238;&#x2066;Edition", brand: "Seat\u200f", model: "Leon\u2067 ST" }],
    text: "",
  }).vehicle;
  assert.deepEqual([ld.title, ld.make, ld.model], ["Seat Leon ST Muster 0099 FHC Edition", "Seat", "Leon ST"]);
  const page = L.fromPayload({ v: 1, title: "Opel Astra \u2067Muster\u2069\u0000 kaufen - AutoScout24", text: "" }).vehicle;
  assert.equal(page.title, "Opel Astra Muster");
  for (const s of [t.title, t.make, t.model, labels.title, labels.make, labels.model, ld.title, ld.make, ld.model, page.title, page.make, page.model]) {
    assert.ok(!hidden.test(s), JSON.stringify(s));
  }
});

test("SEC-4: cleanListingUrl drops the fragment, the portals' whole query and tracking parameters elsewhere", () => {
  const c = L.cleanListingUrl;
  assert.equal(c("https://www.autoscout24.ch/de/d/seat-leon-st-muster-00000003?utm_source=alert&utm_medium=email&uid=1234567#galerie"), "https://www.autoscout24.ch/de/d/seat-leon-st-muster-00000003");
  assert.equal(c("HTTPS://AUTOLINA.CH/vehicles/bmw-x5/42?ref=x#top"), "https://autolina.ch/vehicles/bmw-x5/42");
  assert.equal(c("https://www.autolina.ch:443/de/vehicles/skoda-octavia/0000014?a=1"), "https://www.autolina.ch:443/de/vehicles/skoda-octavia/0000014");
  const tracked = "https://garage.example/auto?id=42&utm_campaign=x&fbclid=abc&gclid=1&mc_cid=2&mc_eid=3&ref=news&sid=9&sessionid=s1&PHPSESSID=p&token=t&access_token=a&msclkid=m#bilder";
  assert.equal(c(tracked), "https://garage.example/auto?id=42");
  assert.equal(c("https://garage.example/auto;jsessionid=ABC123?modell=x5&utm%5Fsource=y"), "https://garage.example/auto?modell=x5");
  assert.equal(c("https://garage.example/fahrzeug/42?utm_source=a&&"), "https://garage.example/fahrzeug/42");
  assert.equal(c("https://m.autoscout24.ch/de/d/x-1?lang=de&utm_source=a"), "https://m.autoscout24.ch/de/d/x-1?lang=de");
  assert.equal(c("https://www.autolina.ch"), "https://www.autolina.ch");
  for (const bad of ["http://www.autolina.ch/x", "javascript:alert(1)", "https://a.ch/\u202ex", "https://user@a.ch/x", "", null, 42]) assert.equal(c(bad), "", JSON.stringify(bad));
  // parseText and fromPayload return the cleaned link
  const url = "https://www.autoscout24.ch/de/d/opel-astra-muster-00000001?utm_source=alert#galerie";
  assert.equal(L.parseText("CHF 20'000.–", url).vehicle.url, "https://www.autoscout24.ch/de/d/opel-astra-muster-00000001");
  assert.equal(L.fromPayload({ v: 1, url, text: "" }).vehicle.url, "https://www.autoscout24.ch/de/d/opel-astra-muster-00000001");
});

// Changed with SEC-2 (final check): "Privatverkäufer M. Muster" used to be kept; a seller's name stays on the
// page now, like phone numbers and e-mail addresses.
test("SEC-2: the bookmarklet leaves lines with an e-mail address or a phone number on the page", () => {
  const kept = [
    "Kia Ceed Muster", "CHF 18’000.–", "Erstzulassung", "03.2021", "Kilometer", "41’000 km",
    "Mo–Fr 07:30–12:00, 13:30–18:30", "Leasing ab CHF 189.–/Mt., 48 Monate, 10’000 km/Jahr", "Garantie +12 Monate", "+20 PS dank Software",
    "Fahrzeug-Nr. 1234-56", "Stammnummer 123.456.789", "Datum 01.07.2021",
  ];
  const dropped = [
    "Tel. +41 00 000 00 01", "Mobile 000 000 00 02", "Natel: 000/000.00.03", "0041 00 000 00 04", "+49 (0)00 0000000", "0800 000 000",
    "0000000005", "E-Mail: m.muster@example.invalid", "Kontakt: muster@example.invalid", "Privatverkäufer M. Muster",
  ];
  const body = [...kept.slice(0, 6), ...dropped, ...kept.slice(6)].join("\n");
  const env = fakeBrowser({ body, href: "https://www.autoscout24.ch/de/d/kia-ceed-muster-00000001?utm_source=alert#galerie" });
  runBookmarklet(L.bookmarklet("https://offerten.example/"), env);
  const payload = payloadOf(env);
  assert.deepEqual(payload.text.split("\n"), kept);
  assert.equal(payload.url, "https://www.autoscout24.ch/de/d/kia-ceed-muster-00000001");
  assert.deepEqual(env.confirms, []);
  const r = L.fromPayload(payload).vehicle;
  assert.deepEqual([r.price, r.firstReg, r.km], [18000, "2021-03", 41000]);
});

test("NEW-security-1: on a page that is not on AutoScout24 or Autolina the bookmarklet asks first", () => {
  const href = L.bookmarklet("https://offerten.example/");
  const page = { body: "Posteingang\nVon: Muster Kundin\nBudget max. CHF 9’000 pro Monat", title: "Posteingang – Webmail", href: "https://mail.example.test/inbox?folder=1#msg-4" };
  const cancel = fakeBrowser({ ...page, answer: false });
  runBookmarklet(href, cancel);
  assert.deepEqual(cancel.confirms, ["Das ist kein Inserat von AutoScout24 oder Autolina. Trotzdem in der CARIFY-App öffnen?"]);
  assert.deepEqual([cancel.opened, cancel.alerts, cancel.location.href], [[], [], page.href]);
  const ok = fakeBrowser({ ...page, answer: true });
  runBookmarklet(href, ok);
  assert.equal(ok.confirms.length, 1);
  assert.equal(payloadOf(ok).url, "https://mail.example.test/inbox?folder=1", "no fragment");
  // the portals and their subdomains never ask
  for (const url of ["https://www.autoscout24.ch/de/d/x-1", "https://autoscout24.ch/de/d/x-1", "https://m.autoscout24.ch/x", "https://www.autolina.ch/vehicles/x/1", "https://AUTOLINA.CH/x"]) {
    const env = fakeBrowser({ ...page, href: url, answer: false });
    runBookmarklet(href, env);
    assert.deepEqual([env.confirms.length, env.opened.length], [0, 1], url);
  }
  // look-alike hosts ask
  for (const url of ["https://autoscout24.ch.example.test/x", "https://notautolina.ch/x", "https://autoscout24.com/x", "https://autolina.ch.evil.test/x"]) {
    const env = fakeBrowser({ ...page, href: url, answer: false });
    runBookmarklet(href, env);
    assert.deepEqual([env.confirms.length, env.opened.length], [1, 0], url);
  }
  // still no network, no eval, no new elements
  const src = decodeURIComponent(href.slice("javascript:".length));
  for (const banned of ["fetch", "XMLHttpRequest", "eval(", "Function(", "createElement", "noopener", "innerHTML"]) assert.ok(!src.includes(banned), banned);
});

test("the new parser steps stay fast on adversarial input", () => {
  const size = 200000;
  const fill = (unit) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
  const inputs = [
    fill("BMW X1 Test\nCHF 29'900.–\n"),
    fill("BMW X1 Test\tCHF 29'900.–\t"),
    fill("\t"),
    fill("Preis auf Anfrage\n"),
    fill("Kilometer pro Jahr\n10'000 km\n"),
    fill("Weitere Angebote\n"),
    fill("CHF 29'900.– CHF 27'900.– statt "),
    fill("Neuwagen\n"),
    fill("exkl. MwSt.\nCHF 1'000\n"),
    fill("Leistung (kW)\n"),
    "BMW X3 Muster\nCHF 41'900.– " + fill("( / , exkl. "),
    fill("Mercedes-Benz Certified\n"),
    "Startseite › " + fill("Occasionen › "),
    fill("&amp;"),
    fill("CHF 41'900.–\n"),
    fill("Werksgarantie\n5 Jahre / 150'000 km\n"),
  ];
  for (const input of inputs) {
    let r = null;
    const ms = fastest(() => (r = L.parseText(input)), 200);
    assert.ok(ms < 200, `${JSON.stringify(input.slice(0, 20))}… took ${ms.toFixed(0)} ms`);
    assert.ok(Array.isArray(plain(r.found)));
  }
  const hostile = () => {
    const ld = Array.from({ length: 10 }, () => ({ "@type": "Car", name: "&amp;".repeat(50000), brand: "&#8238;".repeat(50000), fuelType: ["&lt;".repeat(50000)] }));
    L.fromPayload({ v: 1, ld, title: "&amp;".repeat(100000), text: fill("&#38;"), url: `https://a.ch/x?${"utm_a=1&".repeat(200)}` });
  };
  assert.ok(fastest(hostile, 500) < 500);
  assert.equal(L.cleanListingUrl(`https://a.ch/x?${"a=1&".repeat(400)}`).length < 2000, true);
});

// ---------------------------------------------------------------------------
// Regression tests for the final check (invented texts; the full pages are in the corpus)
// ---------------------------------------------------------------------------

const OCTAVIA = "SKODA Octavia Combi 2.0 TDI Muster";
const OCTAVIA_DATA = ["Erstzulassung", "03.2022", "Kilometer", "48’500 km"];
const X3_DATA = ["Fahrzeugdaten", "Fahrzeugzustand", "Occasion", "Erstzulassung", "03.2022", "Kilometer", "48’500 km"];

test("NEW-final-parser-1 / PARSE-5: a price row with financing or a condition is no listing price, the price box wins", () => {
  const price = (lines) => car(lines).price;
  for (const rows of [
    ["Preis inkl. Eintauschprämie: CHF 25’900.–"],
    ["Preis (inkl. Eintauschprämie)", "CHF 25’900.–"],
    ["Preis inkl. Flottenrabatt", "CHF 26’400.–"],
    ["Preis mit Flottenrabatt CHF 25’400.–"],
    ["Preis mit Leasing CHF 29’400.–"],
    ["Preis bei Finanzierung CHF 29’400.–"],
    ["Preis inkl. Aktionsbonus", "CHF 26’900.–"],
  ]) {
    assert.equal(price([OCTAVIA, "CHF 27’900.–", ...rows, ...OCTAVIA_DATA]), 27900, rows[0]);
  }
  // the conditional row above the price box, de/fr/it
  assert.equal(price([OCTAVIA, "Preis mit Leasing", "CHF 29’400.–", "Barpreis", "CHF 27’900.–", ...OCTAVIA_DATA]), 27900);
  assert.equal(price(["SKODA Octavia Essai", "Prix avec leasing", "CHF 29 400.–", "Prix comptant", "CHF 27 900.–"]), 27900);
  assert.equal(price(["FIAT Tipo Prova", "Prezzo con leasing", "CHF 15’900.–", "Prezzo in contanti", "CHF 14’900.–"]), 14900);
  assert.equal(price(["FIAT Tipo Prova", "Prezzo con leasing", "Info", "CHF 15’900.–", "Prezzo in contanti", "CHF 14’900.–"]), 14900);
  assert.equal(price(["PEUGEOT 308 SW Essai", "CHF 19 900.–", "Prix avec reprise", "CHF 17 900.–"]), 19900);
  assert.equal(price(["FIAT Tipo Prova", "CHF 14’900.–", "Prezzo con permuta", "CHF 13’900.–"]), 14900);
  // alone such a row gives no price; a note after the amount is fine
  assert.equal(price([OCTAVIA, "Preis inkl. Eintauschprämie: CHF 25’900.–"]), null);
  assert.equal(price([OCTAVIA, "Preis: CHF 27’900.– (Eintausch möglich)"]), 27900);
  assert.equal(L.parseText(corpusText("as24-de-17-eintauschpraemie-description")).vehicle.price, 27900);
  assert.equal(L.parseText(corpusText("as24-it-04-prezzo-con-leasing")).vehicle.price, 14900);
});

test("NEW-final-parser-2: a badge, tab or button above the price box and 'auf Anfrage' rows about extras keep the price", () => {
  const above = [
    ["Garantie"], ["Service-Paket inklusive"], ["Versicherung berechnen"], ["Leasing möglich"], ["Leasing"], ["Preis gesenkt"],
    ["Übersicht", "Fahrzeugdaten", "Ausstattung"], ["Top-Angebot", "Unter Marktwert"], ["Transparente Preise"],
  ];
  for (const lines of above) {
    assert.equal(car(["BMW X3 xDrive 20d Muster", ...lines, "CHF 41’900.–", "inkl. MwSt.", ...X3_DATA]).price, 41900, lines.join(" / "));
  }
  assert.equal(car(["PEUGEOT 3008 Essai", "Garantie", "CHF 24 900.–", "Kilométrage", "54 300 km"]).price, 24900);
  assert.equal(car(["FIAT 500X Prova", "Garanzia", "CHF 18’900.–", "Chilometraggio", "61’200 km"]).price, 18900);
  const rows = [
    "Preis für Winterräder auf Anfrage", "Preis inkl. Lieferung nach Vereinbarung", "Preis Leasingrate auf Anfrage", "Price for winter tyres on request",
  ];
  for (const row of rows) assert.equal(car(["BMW X3 xDrive 20d Muster", "CHF 41’900.–", "Fahrzeugbeschreibung", row, ...X3_DATA]).price, 41900, row);
  assert.equal(car(["PEUGEOT 3008 Essai", "CHF 24 900.–", "Description", "Prix des options sur demande", "Kilométrage", "54 300 km"]).price, 24900);
  assert.equal(car(["FIAT 500X Prova", "CHF 18’900.–", "Descrizione", "Prezzo per la consegna su richiesta", "Chilometraggio", "61’200 km"]).price, 18900);
  assert.equal(L.parseText(corpusText("as24-de-18-garantie-badge-winterraeder")).vehicle.price, 38900);
  // the listing's own price on request still gives none
  for (const row of ["Preis auf Anfrage", "Preis: auf Anfrage", "Preis (CHF): auf Anfrage", "Prix sur demande", "Prezzo su richiesta", "Price on request"]) {
    assert.equal(car(["PORSCHE 911 Carrera 4S Muster", row, "Neupreis", "CHF 214’600.–"]).price, null, row);
  }
  // a heading that names the amount below it as something else still skips it
  assert.equal(car(["HYUNDAI Tucson Muster", "Leasingpreis", "CHF 36’900.–", "Barzahlung", "CHF 34’900.–"]).price, 34900);
  assert.equal(car(["MERCEDES-BENZ C 220 d Muster", "Garantieverlängerung", "CHF 2’500.–"]).price, null);
  assert.equal(car(["SKODA Kodiaq Muster", "Versicherung", "CHF 1’200.–"]).price, null);
  // a price drop with a note between the old and the new price; after a VAT note comes no price drop
  assert.equal(car(["SKODA Kodiaq Muster", "CHF 29’900.–", "-7 %", "CHF 27’900.–"]).price, 27900);
  assert.equal(car(["SKODA Kodiaq Muster", "Preis gesenkt", "CHF 29’900.–", "Sie sparen CHF 2’000.–", "CHF 27’900.–"]).price, 27900);
  const vat = car(["BMW X3 Muster", "CHF 41’900.–", "inkl. MwSt.", "CHF 38’760.–", "exkl. MwSt."]);
  assert.deepEqual([vat.price, vat.priceVatExcl], [41900, false]);
  // a button is no price on request; the VAT note of the price row above the box still counts
  const caddy = car(["VW Caddy Cargo Muster", "Preis exkl. 8.1% MwSt", "Finanzierung anfragen", "CHF 21’900.–"]);
  assert.deepEqual([caddy.price, caddy.priceVatExcl], [21900, true]);
});

test("NEW-final-parser-2: skip words match whole words or the ends of compounds, not the inside of other words", () => {
  const head = ["BMW X3 Muster", "CHF 41’900.–"];
  assert.equal(car([...head, "Farbe", "Orange", "48’500 km"]).km, 48500); // not "range"
  assert.equal(car([...head, "Kombis ab Werk", "48’500 km"]).km, 48500); // not "bis"
  assert.equal(car([...head, "Multimedia", "03.2022"]).firstReg, "2022-03"); // not "ultim"
  assert.equal(car([...head, "Republik", "03.2022"]).firstReg, "2022-03"); // not "publi"
  assert.equal(car(["BMW X3 Muster", "Ausstattung", "CHF 41’900.–"]).price, 41900); // not "statt"
  // German compounds still count
  assert.equal(car([...head, "Werksgarantie bis", "03.2027"]).firstReg, "");
  assert.equal(car([...head, "Batteriegarantie", "8 Jahre / 160’000 km"]).km, null);
  assert.equal(car([...head, "Serviceintervall", "30’000 km"]).km, null);
  assert.equal(car(["BMW X3 Muster", "Leasingrate", "CHF 1’290.–"]).price, null);
});

test("NEW-final-parser-3: option prices, a warranty extension or the name and price repeated in the description do not cut off the data", () => {
  const data = ["Fahrzeugdaten", "Fahrzeugzustand", "Occasion", "Erstzulassung", "05.2021", "Kilometer", "61’000 km", "Leistung", "204 PS (150 kW)", "Treibstoff", "Diesel"];
  const pick = (v) => [v.price, v.isNew, v.firstReg, v.km, v.ps, v.fuel];
  const want = [39800, false, "2021-05", 61000, 204, "diesel"];
  const audi = ["AUDI A6 Avant 40 TDI quattro Sport Muster", "CHF 39’800.–", "inkl. MwSt."];
  assert.deepEqual(pick(car([...audi, "Sonderausstattung", "Audi Matrix LED-Scheinwerfer", "CHF 1’450.–", "Audi virtual cockpit plus", "CHF 650.–", ...data])), want);
  assert.deepEqual(pick(car([...audi, "Fahrzeugbeschreibung", "AUDI A6 Avant 40 TDI", "CHF 39’800.– inkl. MwSt.", ...data])), want);
  // an option over a quarter of the price: the data rows follow within 40 lines
  assert.deepEqual(pick(car([...audi, "Fahrzeugbeschreibung", "Audi Sport-Paket plus", "CHF 12’500.–", ...data])), want);
  const merc = car(["MERCEDES-BENZ C 220 d Muster", "CHF 36’900.–", "Fahrzeugbeschreibung", "Mercedes-Benz Garantieverlängerung 24 Monate", "CHF 2’500.–", ...data]);
  assert.deepEqual([merc.price, merc.firstReg, merc.km], [36900, "2021-05", 61000]);
  // the corpus page with the name and price repeated in its description keeps the Zustand row below
  const text = corpusText("as24-de-01-used-diesel").replace("Fahrzeugbeschreibung", "Fahrzeugbeschreibung\nBMW X3 xDrive 20d\nCHF 41’900.– inkl. MwSt.");
  assert.equal(L.parseText(text).vehicle.isNew, false);
  // another car without data rows below it still ends the listing, so do cards after the data
  const cut = car(["BMW X3 Muster", "CHF 41’900.–", "03.2022", "48’500 km", "BMW X1 sDrive 18i Test", "CHF 29’900.–", "05.2021", "136 PS", "Benzin"]);
  assert.deepEqual([cut.firstReg, cut.km, cut.ps, cut.fuel], ["2022-03", 48500, null, ""]);
  const after = car(["BMW X3 Muster", "CHF 41’900.–", ...X3_DATA, "BMW X1 sDrive 18i Test", "CHF 9’900.–", "05.2015", "136 PS", "Benzin"]);
  assert.deepEqual([after.ps, after.fuel], [null, ""]);
});

test("NEW-final-parser-4: the breadcrumb comes first; 'Neu' and other badges only count when they fit the car", () => {
  // a new listing on a used car: the breadcrumb says Occasionen, no Zustand row
  assert.equal(L.parseText(corpusText("autolina-de-05-new-listing-badge")).vehicle.isNew, false);
  const used = ["BMW X3 xDrive 20d Muster", "CHF 41’900.–", ...X3_DATA.filter((l, i) => i !== 1 && i !== 2)];
  for (const badge of ["Neu", "NEU", "Neuwagen"]) assert.equal(car(["Zurück zur Trefferliste", badge, ...used]).isNew, null, badge);
  // dealer links and a description line are no badges
  assert.equal(car([...used.slice(0, 2), "Muster Garage AG", "Neuwagen", "Occasionen", "Werkstatt", ...used.slice(2)]).isNew, null);
  assert.equal(car([...used, "Wie ein", "Neuwagen"]).isNew, null);
  assert.equal(car(["SKODA Elroq 85 Muster", "CHF 47’290.–", "0 km", "Muster Garage AG", "Occasion", "Neuwagen", "Service"]).isNew, null);
  // a badge that fits the car still counts
  assert.equal(car(["1 / 18", "Neu", "VOLVO EX30 Muster", "CHF 39’950.–", "10 km"]).isNew, true);
  assert.equal(car(["KIA Sportage Muster", "Occasion", "CHF 26’950.–", ...OCTAVIA_DATA]).isNew, false);
  // the breadcrumb over badges, except a day registration or demo car filed under new cars
  assert.equal(car(["Startseite › Occasionen › BMW › X3", "Neuwagen", "BMW X3 Muster", "CHF 41’900.–"]).isNew, false);
  assert.equal(car(["Startseite › Neuwagen › Cupra › Formentor", "CUPRA Formentor Muster", "Tageszulassung", "CHF 36’900.–"]).isNew, false);
  assert.equal(car(["Startseite › Neuwagen › Cupra › Formentor", "CUPRA Formentor Muster", "CHF 36’900.–", "Occasion"]).isNew, true);
  // a Zustand row whose value stands a line further down
  assert.equal(car(["BMW X3 Muster", "CHF 41’900.–", "Fahrzeugzustand", "Info", "Occasion", "Erstzulassung", "03.2022"]).isNew, false);
});

test("NEW-final-parser-5: key facts on one line are read like chips on separate lines", () => {
  const facts = (line, title = ["BMW X3 xDrive 20d Muster", "CHF 41’900.–"]) => {
    const v = car([...title, line]);
    return [v.firstReg, v.km, v.ps, v.fuel, v.gearbox];
  };
  const want = ["2022-03", 48500, 190, "diesel", "automatic"];
  assert.deepEqual(facts("03.2022 · 48’500 km · 190 PS · Diesel · Automat"), want);
  assert.deepEqual(facts("03.2022 | 48’500 km | 190 PS | Diesel | Automat"), want);
  assert.deepEqual(facts("03.2022 • 48’500 km • 190 PS • Diesel • Automat"), want);
  assert.deepEqual(facts("Erstzulassung: 03.2022 | Kilometer: 48’500 km | Leistung: 190 PS | Treibstoff: Diesel | Getriebe: Automat"), want);
  assert.deepEqual(facts("Kilometer 48’500 km · Erstzulassung 03.2022 · Leistung 190 PS · Diesel · Automat"), want);
  assert.deepEqual(facts("09.2020 · 61 000 km · 130 ch · Essence · Manuelle", ["PEUGEOT 308 SW Essai", "CHF 19 900.–"]), ["2020-09", 61000, 130, "petrol", "manual"]);
  assert.deepEqual(facts("05.2021 | 44’000 km | 130 CV | Diesel | Manuale", ["FIAT Tipo Prova", "CHF 14’900.–"]), ["2021-05", 44000, 130, "diesel", "manual"]);
  // a warranty, MFK, service or leasing chip on the same line only rules out itself
  for (const chip of ["Garantie", "Ab MFK", "Service gepflegt", "Leasing möglich"]) {
    assert.deepEqual(facts(`03.2022 · 48’500 km · 190 PS · Diesel · Automat · ${chip}`), want, chip);
    assert.deepEqual(facts(`${chip} · 03.2022 · 48’500 km · 190 PS · Diesel · Automat`), want, chip);
  }
  // an EV from such a line is priced as an EV
  const ev = L.parseText(corpusText("as24-de-15-ev-keyfacts-pipe")).vehicle;
  assert.deepEqual([ev.fuel, ev.gearbox, ev.firstReg, ev.km, ev.ps], ["electric", "automatic", "2022-04", 61000, 514]);
  const golf = L.parseText(corpusText("as24-de-13-price-first-dot-keyfacts")).vehicle;
  assert.deepEqual([golf.fuel, golf.gearbox, golf.title], ["petrol", "automatic", "Volkswagen Golf 1.5 eTSI Life Muster DSG"]);
  // titles and breadcrumbs stay whole; one separator splits nothing
  assert.equal(car(["BMW X3 xDrive 20d · M Sport · Muster", "CHF 41’900.–"]).title, "BMW X3 xDrive 20d · M Sport · Muster");
  assert.equal(car(["Startseite › Occasionen › BMW · X3 · Muster", "BMW X3 Muster", "CHF 41’900.–"]).isNew, false);
  assert.equal(car(["BMW X3 Muster", "CHF 41’900.– | CHF 38’760.– exkl. MwSt."]).price, 41900);
});

test("NEW-final-parser-6: a car card above the listing gives way to the listing's own price box", () => {
  const volvo = ["VOLVO XC40 B4 Muster", "CHF 38’900.–", ...X3_DATA];
  const pick = (v) => [v.title, v.price, v.firstReg, v.km];
  const want = ["Volvo XC40 B4 Muster", 38900, "2022-03", 48500];
  assert.deepEqual(pick(car(["Gesponsert", "AUDI Q3 35 TFSI Test", "CHF 33’500.–", "Zurück zur Trefferliste", ...volvo])), want);
  assert.deepEqual(pick(car(["Zuletzt angesehen", "BMW X1 sDrive 18i Test", "CHF 29’900.–", "AUDI Q3 35 TFSI Test", "CHF 33’500.–", ...volvo])), want);
  // bookmarklet: on the portal, the page title and the link name the make of the listing's own price box
  const url = "https://www.autoscout24.ch/de/d/volvo-xc40-b4-muster-00000201";
  const title = "VOLVO XC40 B4 Muster kaufen - AutoScout24";
  const chips = ["VOLVO XC40 B4 Muster", "CHF 38’900.–", "03.2022", "48’500 km", "197 PS", "Benzin"];
  const p = L.fromPayload({ v: 1, url, title, text: ["Gesponsert", "AUDI Q3 35 TFSI Test", "CHF 33’500.–", ...chips].join("\n") }).vehicle;
  assert.deepEqual(pick(p), want);
  // no price box of that make: the page title, no price (the app asks for it), the listing's data rows
  const q = L.fromPayload({ v: 1, url, title, text: ["AUDI Q3 35 TFSI Test", "CHF 33’500.–", "XC40 B4 Muster", "CHF 38’900.–", ...X3_DATA].join("\n") }).vehicle;
  assert.deepEqual([q.title, q.make, q.price, q.firstReg, q.km], ["Volvo XC40 B4 Muster", "Volvo", null, "2022-03", 48500]);
  // elsewhere the page title may name a dealer: no make check
  const dealer = L.fromPayload({ v: 1, url: "https://garage.example/fahrzeug/42", title: "Audi Zentrum Muster AG – VW Golf 1.5 TSI Muster", text: "VW Golf 1.5 TSI Muster\nCHF 23’900.–\nAudi Garantie Plus\nCHF 1’900.–" }).vehicle;
  assert.deepEqual([dealer.title, dealer.price], ["Volkswagen Golf 1.5 TSI Muster", 23900]);
  // an option price in the description is no card of a strip
  assert.equal(car(["BMW X3 xDrive 20d Muster", "CHF 41’900.–", "BMW Individual Lackierung", "CHF 12’000.–", ...X3_DATA]).price, 41900);
});

// Fake browser for the bookmarklet with lines of body text.
const bookmarkletPayload = (lines, extra = {}) => {
  const env = fakeBrowser({ body: lines.join("\n"), href: "https://www.autoscout24.ch/de/d/kia-ceed-muster-00000001", ...extra });
  runBookmarklet(L.bookmarklet("https://offerten.example/"), env);
  return payloadOf(env);
};

test("SEC-2 / NEW-security-1: the bookmarklet also leaves out obfuscated e-mails, toll-free numbers, seller and account lines and addresses", () => {
  const kept = [
    "Kia Ceed 1.5 T-GDi Muster", "CHF 18’000.–", "Erstzulassung", "03.2021", "Kilometer", "41’000 km", "Leistung", "160 PS",
    "03.2021 · 41’000 km · 160 PS · Benzin · Automat", "Hubraum 1’482 cm³", "Leergewicht 1’350 kg", "1000 km", "Bremsweg 35 m",
    "Verbrauch Landstrasse 5,9 l/100 km", "Händler", "Muster Garage AG", "Fahrzeugbeschreibung", "Telefonnummer anzeigen",
    "DACIA Spring 45 Extreme Muster", "PEUGEOT 2008 1.2 PureTech Muster", "2008 1.2 PureTech Allure", "Updates via App 2",
  ];
  const dropped = [
    "0800 00 00 00", "Kontakt: info (at) muster.example", "info[at]muster.example", "verkauf (ät) muster.example",
    "Privatverkäufer Max Muster", "Verkäufer: Max Muster", "Angemeldet als: Erika Beispiel", "Angemeldet als Erika Beispiel",
    "Eingeloggt als Erika Beispiel", "Mein Konto", "Hallo Erika", "Ansprechpartner: Max Muster", "Vendeur privé", "Connecté en tant que Erika Beispiel",
    "Mon compte", "Venditore privato", "Il mio account", "Private seller", "Logged in as Erika Beispiel", "My account",
    "Musterweg 7, 9999 Testhausen", "Musterstrasse 12", "Musterstra\u00dfe 12", "Bahnhofstr. 12a", "Rue de l'Exemple 5", "5, rue de l'Exemple", "Via Esempio 3",
    "9999 Testhausen", "CH-9999 Testhausen", "9999 St. Muster", "Muster Garage AG, Musterstrasse 12, 9999 Testhausen",
  ];
  const payload = bookmarkletPayload([...kept.slice(0, 8), ...dropped, ...kept.slice(8)]);
  assert.deepEqual(payload.text.split("\n"), kept);
  // a bare seller or account word takes the name on the next line along
  const named = bookmarkletPayload(["Kia Ceed Muster", "Privatverkäufer", "Max Muster", "Angemeldet als", "", "Erika Beispiel", "Verkäufer", "Fahrzeugdaten", "CHF 18’000.–"]);
  assert.deepEqual(named.text.split("\n"), ["Kia Ceed Muster", "Fahrzeugdaten", "CHF 18’000.–"]);
  // every vehicle value of the corpus still comes through (see the corpus test)
  const r = L.fromPayload(payload).vehicle;
  assert.deepEqual([r.price, r.firstReg, r.km, r.ps, r.fuel, r.gearbox], [18000, "2021-03", 41000, 160, "petrol", "automatic"]);
});

test("NEW-final-security-1: the bookmarklet sends a page title with contact data empty and drops tracking, session and token parameters", () => {
  const href = L.bookmarklet("https://offerten.example/");
  const page = (url, title) => {
    const env = fakeBrowser({ body: "Posteingang\nKia Ceed Muster", title, href: url, answer: true });
    runBookmarklet(href, env);
    return payloadOf(env);
  };
  const mail = page("https://mail.example.test/inbox?session=abc123&token=zz9&folder=INBOX#msg-17", "Posteingang (3) - kundin@muster-logistik.example - Webmail");
  assert.deepEqual([mail.url, mail.title], ["https://mail.example.test/inbox?folder=INBOX", ""]);
  assert.equal(L.fromPayload(mail).vehicle.title, "Kia Ceed Muster");
  assert.equal(page("https://garage.example/x", "Kontakt 044 000 00 00 – Muster Garage").title, "");
  assert.equal(page("https://garage.example/x", "Kia Ceed Muster – Muster Garage").title, "Kia Ceed Muster – Muster Garage");
  // the same parameters as cleanListingUrl, on the page itself: before the link reaches the browser history
  const names = [
    "utm_source", "utm_medium", "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "msclkid", "yclid", "igshid", "twclid", "ttclid",
    "_ga", "_gl", "_hsenc", "_hsmi", "mkt_tok", "ref", "ref_src", "refsrc", "referrer", "referer", "sid", "ssid", "sessionid",
    "PHPSESSID", "session", "token", "access_token", "x_sid", "mc_cid", "mc_eid", "utm%5Fsource", "id", "modell", "page", "lang",
  ];
  const url = `https://garage.example/auto;jsessionid=ABC123?${names.map((n, i) => `${n}=${i}`).join("&")}`;
  const sent = page(url, "Kia Ceed Muster").url;
  assert.equal(sent, L.cleanListingUrl(url));
  assert.equal(sent, "https://garage.example/auto?id=34&modell=35&page=36&lang=37");
  // a parameter that holds an e-mail address or a phone number goes too
  assert.equal(page("https://garage.example/kontakt?fahrzeug=42&email=kundin%40muster.example&tel=0790000000", "Kontakt").url, "https://garage.example/kontakt?fahrzeug=42");
  // on the portals the whole query goes, as before
  assert.equal(page("https://www.autoscout24.ch/de/d/kia-ceed-muster-00000001?id=1&utm_source=x#top", "Kia Ceed Muster").url, "https://www.autoscout24.ch/de/d/kia-ceed-muster-00000001");
});

test("the final check's parser steps stay fast on adversarial input", () => {
  const size = 200000;
  const fill = (unit) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
  const inputs = [
    fill("06.2021 · 41'200 km · "),
    fill("06.2021 · 41'200 km · 150 PS · Benzin\n"),
    fill("a · "),
    fill("Preis mit Leasing\n"),
    fill("Preis inkl. Eintauschprämie: CHF 25'900.–\n"),
    fill("BMW X1 Test\nCHF 29'900.–\nErstzulassung\n05.2021\n"),
    fill("Gesponsert\nAUDI Q3 Test\nCHF 33'500.–\n"),
    fill("Occasionen\nNeuwagen\n"),
    "BMW X1 Test\nCHF 29'900.–\nZustand\n" + fill("Route\n"),
    fill("Werkstatt Ausstattung Multimedia Orange "),
    "AUDI A6 Muster\nCHF 39'800.–\n" + fill("Audi Matrix LED\nCHF 1'450.–\n"),
    fill("Preis für Winterräder auf Anfrage\n"),
    fill("CHF 29'900.–\n-7 %\nCHF 27'900.–\n"),
    fill("Leasingpreis\nCHF 36'900.–\n"),
  ];
  for (const input of inputs) {
    let r = null;
    const ms = fastest(() => (r = L.parseText(input)), 200);
    assert.ok(ms < 200, `${JSON.stringify(input.slice(0, 20))}… took ${ms.toFixed(0)} ms`);
    assert.ok(Array.isArray(plain(r.found)));
  }
  const text = fill("BMW X1 Test\nCHF 29'900.–\nErstzulassung\n05.2021\n");
  assert.ok(fastest(() => L.fromPayload({ v: 1, url: "https://www.autoscout24.ch/de/d/audi-q3-muster-1", title: "AUDI Q3 Muster", text }), 500) < 500);
  // the bookmarklet's line filters on a long page
  const body = fill("Privatverkäufer Max Muster\nMusterweg 7, 9999 Testhausen\n0800 00 00 00\nKia Ceed Muster\n");
  assert.ok(fastest(() => bookmarkletPayload([body]), 500) < 500);
});
