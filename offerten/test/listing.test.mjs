import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadLib } from "./load.mjs";

const L = loadLib("listing.js").CarifyListing;
// Objects from the vm context have other prototypes; compare plain copies.
const plain = (v) => JSON.parse(JSON.stringify(v));
const NBSP = String.fromCharCode(0xa0);
const NARROW = String.fromCharCode(0x202f);

// Invented listings only – never copy real ads, prices or dealer names into tests.
const TRUNCATED = { code: "textTruncated", field: "", level: "info", text: "Text sehr lang – nur der Anfang wurde gelesen." };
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
  const started = performance.now();
  const r = L.fromPayload(hostile);
  assert.ok(performance.now() - started < 500);
  assert.equal(r.vehicle.url, "");
  assert.ok(r.vehicle.title.length <= 120);
  assert.equal(r.vehicle.price, null);
  assert.equal(r.vehicle.km, null);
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

// Fake browser globals for running the bookmarklet code in a node vm.
function fakeBrowser({ scripts = [], body = "", title = "", href = "", popup = true, encoder = true, failQuery = false } = {}) {
  const env = {
    opened: [],
    alerts: [],
    document: {
      querySelectorAll(selector) {
        if (failQuery) throw new Error("blocked");
        return selector === 'script[type="application/ld+json"]' ? scripts.map((textContent) => ({ textContent })) : [];
      },
      body: { innerText: body },
      title,
    },
    location: { href },
    btoa,
  };
  env.window = {
    open(url, target) {
      env.opened.push([url, target]);
      return popup ? {} : null;
    },
  };
  env.alert = (message) => env.alerts.push(message);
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
    const started = performance.now();
    const r = L.parseText(input);
    const ms = performance.now() - started;
    assert.ok(ms < 200, `${input.slice(0, 20)}… took ${ms.toFixed(0)} ms`);
    assert.ok(Array.isArray(plain(r.found)));
  }
  const started = performance.now();
  assert.equal(L.decodePayload(fill("A")), null);
  assert.ok(performance.now() - started < 200);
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
  // a real amount elsewhere still counts
  assert.equal(L.parseText("Preis auf Anfrage\n45'000 km\nCHF 23'900.–").vehicle.price, 23900);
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
    const started = performance.now();
    L.parseText("Preis: CHF 41'900.– " + unit.repeat(Math.ceil(200000 / unit.length)));
    assert.ok(performance.now() - started < 200, unit);
  }
});

test("found lists priceVatExcl with every price so a stale flag is never kept", () => {
  const incl = L.parseText("CHF 41'900.–");
  assert.deepEqual(plain(incl.found), ["price", "priceVatExcl"]);
  assert.equal(incl.vehicle.priceVatExcl, false);
  assert.deepEqual(plain(L.parseText("Preis: CHF 38'760.– exkl. MwSt.").found), ["price", "priceVatExcl"]);
  assert.deepEqual(plain(L.parseText("Opel Astra Test").found), ["title", "make", "model"]);
});

test("title lines longer than 90 characters are not used as the title", () => {
  const long = "BMW X5 xDrive30d Muster mit einer sehr langen Beschreibung, die eher ein Satz als ein Titel ist";
  assert.ok(long.length > 90);
  assert.equal(L.parseText(`${long}\nCHF 40'000.–`).vehicle.title, "");
  assert.equal(L.parseText(`${long}\nBMW X5 Muster\nCHF 40'000.–`).vehicle.title, "BMW X5 Muster");
  const ninety = "BMW " + "x".repeat(86);
  assert.equal(L.parseText(ninety).vehicle.title, ninety);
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
