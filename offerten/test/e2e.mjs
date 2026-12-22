#!/usr/bin/env node
// End-to-end test with Playwright (uses a globally installed playwright, no npm deps).
//
//   node test/e2e.mjs
//
// Env:
//   SCREENSHOT_DIR            where to write screenshots and PDFs (default: <os tmp>/offerten-screens)
//   PLAYWRIGHT_BROWSERS_PATH  defaults to /opt/pw-browsers
//   PLAYWRIGHT_MODULE         optional absolute path to the playwright package
//
// Uses only fake data (test/fixtures/settings.fake.json, test/fixtures/pricing.fake.json and the
// invented listings below). Never runs "playwright install".

import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { loadLib } from "./load.mjs";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "/opt/pw-browsers";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const screenshotDir = process.env.SCREENSHOT_DIR || path.join(os.tmpdir(), "offerten-screens");
const SETTINGS_FIXTURE = path.join(root, "test", "fixtures", "settings.fake.json");
const PRICING_FIXTURE = path.join(root, "test", "fixtures", "pricing.fake.json");

// Preisschätzung: invented listings only (no real listing ids, prices or dealers).
const Listing = loadLib("listing.js").CarifyListing;

// Listing text as copied from a portal page (Ctrl+A, Ctrl+C), with page noise, a leasing rate and a
// "similar vehicles" block that must not count.
const LISTING_TITLE = "Skoda Octavia Combi 2.0 TDI Muster Edition";
const LISTING_TEXT = [
  "Zurück zur Trefferliste",
  "Merken  Teilen",
  LISTING_TITLE,
  "CHF 28'900.–",
  "Leasing ab CHF 329.–/Mt.",
  "Neupreis CHF 46'800.–",
  "Fahrzeugzustand", "Occasion",
  "Erstzulassung", "03.2022",
  "Kilometer", "48'500 km",
  "Getriebe", "Automat",
  "Treibstoff", "Diesel",
  "Leistung", "150 PS (110 kW)",
  "Muster Garage AG, 9999 Testhausen",
  "Ähnliche Fahrzeuge",
  "VW Golf Variant Muster", "CHF 21'500.–", "12'000 km", "Benzin",
].join("\n");

// What the bookmarklet sends in #preis=… (JSON-LD of the page plus its visible text).
const HASH_LISTING = {
  v: 1,
  url: "https://www.autoscout24.ch/de/d/audi-a4-avant-muster-11111111",
  title: "AUDI A4 Avant Muster kaufen - AutoScout24",
  ld: [{
    "@type": "Car",
    name: "AUDI A4 Avant 40 TDI Muster",
    brand: { name: "AUDI" },
    offers: { price: "31900", priceCurrency: "CHF" },
    mileageFromOdometer: { value: 52000, unitCode: "KMT" },
    fuelType: "Diesel",
    vehicleTransmission: "Automatik",
  }],
  text: "Erstzulassung\n06.2021\nNeupreis\nCHF 61'200.–\nLeistung\n204 PS",
};
const HASH_PAYLOAD = Listing.encodePayload(HASH_LISTING);
const HASH_TITLE = "Audi A4 Avant 40 TDI Muster";

// On a phone: only the link is pasted, the name comes from it.
const MOBILE_LINK = "https://www.autoscout24.ch/de/d/toyota-yaris-cross-muster-23456789";
const MOBILE_HINT = Listing.hintsFromUrl(MOBILE_LINK);

// A second, shorter listing (another car): no km, PS or new price in the text.
const SECOND_LISTING = ["Peugeot 308 SW Muster Allure", "CHF 19'900.–", "Fahrzeugzustand", "Occasion", "Erstzulassung", "09.2020", "Treibstoff", "Benzin", "Getriebe", "Manuell"].join("\n");
const LINK_A = "https://www.autolina.ch/vehicles/peugeot-308-muster/22";
const LINK_B = "https://www.autolina.ch/vehicles/kia-ceed-muster/42";
const LINK_B_HINT = Listing.hintsFromUrl(LINK_B);

// Wave-2 hardening: a name with a bidi override (shown as «… CHF 9900») and a control character, a
// link with tracking parameters, a look-alike host, a listing without a fuel line.
const BIDI_NAME = "Seat Leon ST Muster \u202e0099 FHC\u0085";
const TRACKED_LINK = "https://www.autoscout24.ch/de/d/seat-leon-st-muster-10000003?utm_source=alert&utm_medium=email#galerie";
// The same link as the app keeps it (CarifyListing.cleanListingUrl): on the portals without query and #fragment.
const TRACKED_LINK_KEPT = "https://www.autoscout24.ch/de/d/seat-leon-st-muster-10000003";
const LOOKALIKE_HOST = "autoscout24-ch.angebot-pruefen.example";
const LOOKALIKE_LINK = `https://${LOOKALIKE_HOST}/de/d/mazda-cx-30-muster-10000004`;
const MAZDA_TEXT = ["Mazda CX-30 Muster", "CHF 26'400.–", "Erstzulassung", "05.2022", "Kilometer", "33'000 km", "Leistung", "186 PS", "Neupreis CHF 39'900.–"].join("\n");
// Characters nobody sees (control, format, bidi, invisible).
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

// --------------------------------------------------------------------------- playwright

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    /* fall through */
  }
  const candidates = [
    process.env.PLAYWRIGHT_MODULE,
    "/opt/node-tools/node_modules/playwright",
    "/opt/node22/lib/node_modules/playwright",
    process.env.NODE_PATH && path.join(process.env.NODE_PATH, "playwright"),
  ].filter(Boolean);
  const require = createRequire(import.meta.url);
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      return require(candidate);
    } catch {
      /* try next */
    }
  }
  throw new Error("playwright not found – install it globally or set PLAYWRIGHT_MODULE");
}

async function launch(chromium) {
  try {
    return await chromium.launch();
  } catch (err) {
    const fallback = "/opt/pw-browsers/chromium";
    if (!existsSync(fallback)) throw err;
    return chromium.launch({ executablePath: fallback });
  }
}

// --------------------------------------------------------------------------- dev server

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function startServer() {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(root, "scripts", "dev-server.mjs")], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`dev server did not start:\n${output}`)), 10_000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (output.includes("listening on")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`dev server exited (${code}):\n${output}`));
    });
  });
  return { url: `http://127.0.0.1:${port}/`, stop: () => child.kill("SIGTERM") };
}

// --------------------------------------------------------------------------- helpers

const problems = { console: [], csp: [] };

async function newPage(browser, options) {
  const context = await browser.newContext(options);
  await context.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.console.push(msg.text());
  });
  page.on("pageerror", (err) => problems.console.push(`pageerror: ${err.message}`));
  page.on("dialog", (dialog) => dialog.accept());
  return { context, page };
}

async function collectCsp(page) {
  problems.csp.push(...(await page.evaluate(() => window.__cspViolations || [])));
}

// Amounts use non-breaking spaces, and depending on the ICU version de-CH groups thousands with
// \u2019 or '. Compare normalised text.
const norm = (text) => text.replace(/[\u00a0\u202f]/g, " ").replace(/\u2019/g, "'");

async function previewText(page) {
  return norm(await page.evaluate(() => document.querySelector("#doc-root").innerText));
}

async function pageCount(page) {
  return page.locator("#doc-root .doc-page").count();
}

// Waits until the debounced preview has caught up with the last input.
async function settle(page) {
  await page.waitForTimeout(450);
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), fullPage: false });
}

async function assertNoHorizontalScroll(page, label) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(scrollWidth <= clientWidth, `${label}: horizontal scroll (${scrollWidth} > ${clientWidth})`);
}

function pdfInfo(buffer) {
  const text = buffer.toString("latin1");
  const pages = (text.match(/\/Type\s*\/Page[^s]/g) || []).length;
  const box = text.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
  return { pages, width: box ? Number(box[1]) : 0, height: box ? Number(box[2]) : 0 };
}

async function savePdf(page, name) {
  await page.emulateMedia({ media: "print" });
  // In print the pages must sit at x=0 with full A4 width, otherwise Chrome shrinks them to fit.
  const box = await page.locator("#doc-root .doc-page").first().boundingBox();
  assert.ok(Math.abs(box.x) < 1 && Math.abs(box.width - 793.7) < 1.5, `print layout at x=0, A4 wide (got x=${box.x}, w=${box.width})`);
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  await page.emulateMedia({ media: "screen" });
  await writeFile(path.join(screenshotDir, `${name}.pdf`), pdf);
  return pdfInfo(pdf);
}

// --------------------------------------------------------------------------- Preisschätzung helpers

// "CHF 1’239", "+55.50", "−12" (U+2212) → number; "–" or "" → NaN
function amount(text) {
  const cleaned = norm(text).replace(/\u2212/g, "-").replace(/CHF|'|\s|\+/g, "");
  return cleaned === "" ? NaN : Number(cleaned);
}

// 28900 → "28'900" (CH grouping as after norm())
const grouped = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "'");

function todayCh() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

// Today as the app stores it ("2026-12-09").
function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Clicks a button that opens the (hidden) file input and hands it the file.
async function pickFile(page, trigger, file) {
  const chooser = page.waitForEvent("filechooser");
  await trigger.click();
  await (await chooser).setFiles(file);
}

async function expectToast(page, text) {
  try {
    await page.waitForFunction((expected) => {
      const el = document.querySelector("#toast");
      return Boolean(el) && !el.hidden && el.textContent === expected;
    }, text, { timeout: 5000 });
  } catch {
    assert.fail(`toast «${text}» expected, got «${await page.locator("#toast").textContent()}»`);
  }
}

// The toast covers the bottom of the viewport for 3.2 s: hide it before a screenshot.
async function hideToast(page) {
  await page.evaluate(() => {
    document.querySelector("#toast").hidden = true;
  });
}

// The estimate table as numbers: customer price excl. VAT and dealer compensation incl. VAT per term.
async function estimateRows(view) {
  const rows = await view.locator(".est-table tbody tr").evaluateAll((trs) => trs.map((tr) => ({
    cells: [...tr.children].map((cell) => cell.textContent),
    selected: tr.classList.contains("is-selected"),
  })));
  return rows.map(({ cells: [term, price, dealer], selected }) => ({ term: parseInt(term, 10), price: amount(price), dealer: amount(dealer), selected }));
}

// The breakdown adds up (dealer parts = Händlervergütung exkl. MwSt, customer parts = Kundenpreis
// inkl. MwSt) and ends in the numbers of the selected table row.
async function checkBreakdown(view, label) {
  const lists = (await view.locator("#est-breakdown .est-bd-list").evaluateAll((dls) => dls.map((dl) =>
    [...dl.querySelectorAll(".est-bd-row")].map((row) => [row.querySelector("dt").textContent, row.querySelector("dd").textContent]))))
    .map((rows) => rows.map(([text, value]) => [norm(text), value]));
  assert.equal(lists.length, 2, `${label}: dealer and customer breakdown`);
  const sums = (rows, sumLabel) => {
    const i = rows.findIndex(([text]) => text === sumLabel);
    assert.ok(i > 0 && i + 1 < rows.length, `${label}: «${sumLabel}» after its parts`);
    return { parts: rows.slice(0, i).reduce((sum, [, value]) => sum + amount(value), 0), total: amount(rows[i][1]), converted: amount(rows[i + 1][1]) };
  };
  const dealer = sums(lists[0], "= Händlervergütung exkl. MwSt");
  const customer = sums(lists[1], "= Kundenpreis inkl. MwSt");
  assert.ok(Math.abs(dealer.parts - dealer.total) < 0.005, `${label}: dealer parts ${dealer.parts} = ${dealer.total}`);
  assert.ok(Math.abs(customer.parts - customer.total) < 0.005, `${label}: customer parts ${customer.parts} = ${customer.total}`);
  assert.equal(amount(lists[1][0][1]), dealer.converted, `${label}: the customer price starts from the dealer compensation incl. VAT`);
  const selected = (await estimateRows(view)).filter((row) => row.selected);
  assert.equal(selected.length, 1, `${label}: one selected row`);
  assert.equal(dealer.converted, selected[0].dealer, `${label}: Händlervergütung inkl. MwSt = table`);
  assert.equal(customer.converted, selected[0].price, `${label}: Kundenpreis exkl. MwSt = table`);
  return { term: selected[0].term, dExcl: dealer.total, dIncl: dealer.converted, pIncl: customer.total, pExcl: customer.converted, dealerRows: lists[0] };
}

// Price grid of a vehicle card in the offer editor: km columns, and per term the prices and the
// insurance surcharge as they stand in the inputs.
async function priceGridOf(card) {
  const heads = (await card.locator(".price-grid thead th").allTextContents()).map(norm);
  const rows = await card.locator(".price-grid tbody tr").evaluateAll((trs) => trs.map((tr) => ({
    term: Number(tr.querySelector("th").textContent),
    prices: [...tr.querySelectorAll("td:not(.col-ins):not(.col-plan) input")].map((input) => input.value),
    insurance: tr.querySelector(".col-ins input").value,
  })));
  return { kms: heads.slice(1, -2).map(amount), rows: rows.map((row) => ({ ...row, prices: row.prices.map(amount) })) };
}

// Header on phones: the buttons stay clear of the logo and inside the screen.
async function assertHeaderFits(page, label) {
  const { logoEnd, actionsStart, actionsEnd, width } = await page.evaluate(() => {
    const logo = document.querySelector(".app-logo");
    const items = [...document.querySelectorAll(".app-actions > *")].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
    return {
      logoEnd: logo.getBoundingClientRect().left + logo.scrollWidth,
      actionsStart: Math.min(...items.map((r) => r.left)),
      actionsEnd: Math.max(...items.map((r) => r.right)),
      width: document.documentElement.clientWidth,
    };
  });
  assert.ok(logoEnd <= actionsStart, `${label}: header buttons clear of the logo (${logoEnd} > ${actionsStart})`);
  assert.ok(actionsEnd <= width, `${label}: header inside the screen (${actionsEnd} > ${width})`);
}

// WCAG contrast ratio of two computed colours ("rgb(…)" or "rgba(…)", taken as opaque).
function contrastRatio(a, b) {
  const lum = (color) => {
    const [r, g, bl] = color.match(/[\d.]+/g).slice(0, 3).map((v) => {
      const c = Number(v) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Contrast of an element's text (pseudo "::placeholder": its placeholder) against the first opaque
// background behind it.
async function textContrast(locator, pseudo) {
  const { fg, bg } = await locator.evaluate((el, pseudoEl) => {
    let back = "rgb(255, 255, 255)";
    for (let e = el; e; e = e.parentElement) {
      const c = getComputedStyle(e).backgroundColor;
      const alpha = c.startsWith("rgba") ? Number(c.match(/[\d.]+/g)[3]) : 1;
      if (alpha >= 1) {
        back = c;
        break;
      }
    }
    return { fg: getComputedStyle(el, pseudoEl || null).color, bg: back };
  }, pseudo);
  return contrastRatio(fg, bg);
}

// Leaving the Preisschätzung empties it: no hidden labels or inputs stay behind, and the editor's
// page-wide labels stay unique.
async function assertEstimateLeft(page, label) {
  const view = page.locator("#estimate-view");
  assert.ok(await view.isHidden(), `${label}: Preisschätzung hidden`);
  assert.equal(await view.evaluate((el) => el.childElementCount), 0, `${label}: Preisschätzung emptied`);
  assert.equal(await page.getByLabel("Preis im Inserat").count(), 0, `${label}: no label «Preis im Inserat» left`);
  assert.ok(await page.locator("#workspace").isVisible(), `${label}: editor shown`);
  assert.equal(await page.locator("#estimate-button").getAttribute("aria-pressed"), "false", `${label}: header button released`);
  assert.equal(await page.evaluate(() => document.body.dataset.mode ?? ""), "", `${label}: page mode reset`);
  assert.equal(await page.getByLabel("Firma", { exact: true }).count(), 1, `${label}: editor labels stay unique`);
}

// --------------------------------------------------------------------------- scenarios

async function desktopFlow(browser, url) {
  const { context, page } = await newPage(browser, { viewport: { width: 1440, height: 1000 } });
  await page.goto(url);
  await page.waitForSelector("body[data-ready]");
  assert.ok(await page.locator("#setup-banner").isVisible(), "setup banner shown without settings");
  assert.equal(await pageCount(page), 4, "empty offer: cover, letter, why, prices");
  await shot(page, "01-start");

  // Import the (fake) settings file
  const chooser = page.waitForEvent("filechooser");
  await page.click("#banner-import");
  await (await chooser).setFiles(SETTINGS_FIXTURE);
  await page.waitForSelector("#setup-banner", { state: "hidden" });
  await settle(page);

  // Customer
  await page.getByLabel("Firma", { exact: true }).fill("Beispiel GmbH");
  await page.getByRole("radio", { name: "Frau" }).first().check();
  await page.getByLabel("Vorname", { exact: true }).fill("Maria");
  await page.getByLabel("Nachname", { exact: true }).fill("Muster");
  await page.getByLabel("Ansprechpartner/in").selectOption("t-kim");

  // Vehicle from the catalog replaces the empty starter vehicle
  await page.getByLabel("Fahrzeugkatalog").selectOption("cat-1");
  await page.locator("[data-key=catalog-add]").click();
  await settle(page);
  assert.equal(await page.locator(".card .card-title", { hasText: "TESTMARKE Kombi Sportline" }).count(), 1);

  // Second vehicle, prices pasted from a spreadsheet (2 rows × 2 columns, first cell empty)
  await page.getByRole("button", { name: "＋ Fahrzeug hinzufügen" }).click();
  const card = page.locator("#sec-vehicles .card").nth(1);
  await card.getByLabel("Modell").fill("TESTMARKE Kompakt Style");
  await card.locator(".price-grid tbody input").first().evaluate((input) => {
    const data = new DataTransfer();
    data.setData("text/plain", "\t590\r\n480\t550\r\n");
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await settle(page);
  const pasted = await page.locator("#sec-vehicles .card").nth(1).locator(".price-grid tbody tr").evaluateAll((rows) =>
    rows.map((tr) => [...tr.querySelectorAll("td:not(.col-ins) input")].map((i) => i.value)));
  assert.deepEqual(pasted, [["", "590"], ["480", "550"]], "paste keeps an empty first cell in place");

  let text = await previewText(page);
  for (const expected of [
    "Ihre Offerte",
    "Frau",
    "Maria Muster",
    "Sehr geehrte Frau Muster",
    "zu den gewünschten Fahrzeugen",
    "Kim Muster",
    "Key Account Managerin",
    "TESTMARKE Kombi Sportline",
    "2026 - Benzin - Automatik",
    "690 CHF",
    "810 CHF",
    "TESTMARKE Kompakt Style",
    "550 CHF",
    "Testpreis-Garantie",
    "Testkunden-Claim",
    "indikative Offerte ist 5 Tage gültig",
    "Alle Preise exkl. MwSt.",
  ]) {
    assert.ok(text.includes(norm(expected)), `offer preview contains «${expected}»`);
  }
  assert.equal(await page.locator("#doc-filename").textContent(), "Offerte Muster (Beispiel GmbH).pdf");
  assert.equal(await page.locator(".checklist.is-done").count(), 1, "checklist complete");
  await shot(page, "02-offer");

  // VAT both + insurance column
  await page.getByRole("radio", { name: "beides" }).check();
  await page.getByRole("radio", { name: "als Spalte" }).check();
  await settle(page);
  text = await previewText(page);
  assert.ok(text.includes("Preis inkl. MwSt."), "incl. VAT column");
  assert.ok(text.includes(norm("746 CHF")), "incl. VAT computed (690 × 1.081, rounded up)");
  assert.ok(text.includes("Insurance Upgrade"), "insurance column");

  // Optional options page
  await page.locator("#sec-pages summary").click();
  await page.getByLabel("Zusatzoptionen").check();
  await settle(page);
  assert.equal(await page.locator(".doc-page--options").count(), 1, "options page");
  assert.ok((await previewText(page)).includes("TESTOPTION"));

  // PDF: same number of A4 pages as the preview
  const offerPages = await pageCount(page);
  const offerPdf = await savePdf(page, "offer");
  assert.equal(offerPdf.pages, offerPages, `offer PDF pages (${offerPdf.pages}) = preview pages (${offerPages})`);
  assert.ok(Math.abs(offerPdf.width - 595.9) < 2 && Math.abs(offerPdf.height - 841.9) < 2, `A4 page size, got ${offerPdf.width}×${offerPdf.height}`);

  // French
  await page.getByRole("radio", { name: "Français" }).check();
  await settle(page);
  text = await previewText(page);
  assert.ok(text.includes("Votre offre") && text.includes("Bonjour Madame Muster,"), "French offer");
  await page.getByRole("radio", { name: "Deutsch" }).check();
  await settle(page);

  // E-mail text
  await page.click("#email-button");
  assert.equal(await page.inputValue("#email-subject"), "Ihre CARIFY Offerte – Beispiel GmbH");
  assert.match(await page.inputValue("#email-body"), /^Sehr geehrte Frau Muster/);
  await page.locator("#email-dialog .dialog-head button").click();

  // Contract from the offer
  await page.click("#contract-from-offer");
  await page.locator("#contract-options label", { hasText: /12 Monate · 1.750 km\/Monat · CHF.760/ }).first().locator("input").check();
  await page.click("#contract-create");
  await settle(page);
  assert.equal(await page.locator(".type-chip").textContent(), "Vertrag");
  assert.equal(await page.locator("#drafts-count").textContent(), "2", "drafts counter follows new documents");
  await page.getByLabel("Vertragsnummer").fill("0123456");
  await page.getByLabel("Geplanter Abobeginn").fill("2026-11-01");
  await page.getByLabel("Strasse, Nr.").fill("Musterweg 5");
  await page.getByLabel("PLZ").fill("8000");
  await page.getByLabel("Ort", { exact: true }).fill("Zürich");
  await page.getByLabel("Insurance-Package").fill("PLUS");
  await settle(page);
  text = await previewText(page);
  for (const expected of [
    "Auto-Abo Vertrag",
    "Vertrag Nr. 0123456",
    "Muster Abo AG",
    "Teststrasse 1 | 9999 Testhausen | CH",
    "Beispiel GmbH",
    "Musterweg 5 | 8000 Zürich | CH",
    "TESTMARKE Kombi Sportline - Benzin & Automatik",
    "01.11.2026",
    "1’750",
    "CHF 760 pro Monat",
    "CHF 0.50 pro km",
    "14 Tage",
    "Unterschriften",
  ]) {
    assert.ok(text.includes(norm(expected)), `contract preview contains «${expected}»`);
  }
  assert.equal(await pageCount(page), 1, "contract fits on one page");
  assert.equal(await page.locator(".checklist.is-done").count(), 1, "contract checklist complete");
  assert.equal(await page.locator("#doc-filename").textContent(), "CARIFY Vertrag - Beispiel GmbH.pdf");
  const contractPdf = await savePdf(page, "contract");
  assert.equal(contractPdf.pages, 1, "contract PDF has one page");
  await shot(page, "03-contract");

  // Package Type once (bug: «Fix / Flex» and «Package Type» were both printed). One model: only the
  // field. A second model with its own Fix: a table column, no extra line. Removed again: one line.
  const items = page.locator("#sec-items");
  const ownPackage = items.locator("select[aria-label='Package Type (falls abweichend)']");
  const packageCount = async () => ((await previewText(page)).match(/Package Type/g) || []).length;
  assert.equal(await ownPackage.count(), 0, "one model: no Package Type of its own");
  await page.getByLabel("Package Type", { exact: true }).fill("Flex");
  await settle(page);
  assert.equal(await packageCount(), 1, "one model: Package Type once");
  await items.getByRole("button", { name: "＋ Weiteres Modell" }).click();
  await items.getByLabel("Fahrzeugmodell").nth(1).fill("TESTMARKE Zweites Modell - Diesel & Automatik");
  await items.getByLabel("Aborate je Fahrzeug (CHF/Monat)").nth(1).fill("880");
  await ownPackage.nth(1).selectOption("Fix");
  await settle(page);
  text = await previewText(page);
  assert.equal(await packageCount(), 1, "models that differ: Package Type once, as a column");
  assert.ok(!text.includes("Fix / Flex"), "no «Fix / Flex» label");
  assert.deepEqual(await page.locator("#doc-root .contract-table td.ct-plan").allInnerTexts(), ["Flex", "Fix"]);
  assert.equal(await page.locator(".field-hint", { hasText: "Gilt für alle Modelle, ausser unten abweichend." }).count(), 1, "the field says it applies to all models");
  await items.getByRole("button", { name: "Entfernen" }).nth(1).click();
  await settle(page);
  assert.equal(await packageCount(), 1, "one model again: Package Type once");
  assert.equal(await page.locator("#doc-root .contract-table").count(), 0, "one model again: no table");
  assert.equal(await ownPackage.count(), 0, "one model again: no Package Type of its own");
  assert.equal(await pageCount(page), 1, "contract still on one page");

  // Takeover variant
  await page.getByRole("radio", { name: "Übernahme" }).check();
  await settle(page);
  text = await previewText(page);
  assert.ok(text.includes("Vertragsanpassung") && text.includes("Der Abo-Nehmer übernimmt diese bestehenden Abos:"), "takeover wording");
  assert.ok(text.includes("Änderungsdatum"), "takeover date label");

  // Drafts persist across reloads
  await page.reload();
  await page.waitForSelector("body[data-ready]");
  assert.equal(await page.locator(".type-chip").textContent(), "Vertragsanpassung (Übernahme)");
  await page.click("#drafts-button");
  assert.equal(await page.locator("#draft-list .draft").count(), 2, "two drafts");
  await page.locator("#draft-list .draft-open", { hasText: "Offerte · Beispiel GmbH" }).click();
  await settle(page);
  assert.equal(await page.locator(".type-chip").textContent(), "Offerte");
  await shot(page, "04-offer-reloaded");

  // Settings dialog: every tab renders
  await page.click("#settings-button");
  for (const tab of ["Firma", "Team", "Standards", "Texte", "Design", "Fahrzeugkatalog", "Daten & Import"]) {
    await page.locator("#settings-tabs button", { hasText: tab }).click();
    assert.ok((await page.locator("#settings-body").innerText()).length > 20, `settings tab ${tab}`);
  }
  await page.locator("#settings-tabs button", { hasText: "Texte" }).click();
  await shot(page, "05-settings");
  await page.locator("#settings-dialog .dialog-head button").click();

  await collectCsp(page);
  await context.close();
}

async function mobileFlow(browser, url) {
  const { context, page } = await newPage(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto(url);
  await page.waitForSelector("body[data-ready]");
  await assertNoHorizontalScroll(page, "mobile editor");
  await page.click("#new-button");
  const menu = await page.locator("#new-menu-list").boundingBox();
  assert.ok(menu.x >= 0 && menu.x + menu.width <= 390, `"Neu" menu inside the screen (x=${menu.x}, w=${menu.width})`);
  await page.click("#new-button");
  await page.getByLabel("Firma", { exact: true }).fill("Mobil AG");
  await settle(page);
  // The preview is paginated even while its tab is hidden
  assert.equal(await pageCount(page), 4);
  await shot(page, "06-mobile-edit");
  await page.click("#tab-preview");
  await page.waitForTimeout(200);
  await assertNoHorizontalScroll(page, "mobile preview");
  assert.ok(await page.locator("#doc-root .doc-page").first().isVisible());
  await shot(page, "07-mobile-preview");
  await collectCsp(page);
  await context.close();
}

// Italian documents with the fake settings (own texts in German only): offer and contract in Italian,
// no German template text on the pages, PDFs, e-mail text, and the Italian texts editable under
// Einstellungen → Texte and kept by the export. Own context: it adds drafts.
async function italianFlow(browser, url) {
  const seen = { console: problems.console.length, csp: problems.csp.length };
  const { context, page } = await newPage(browser, { viewport: { width: 1440, height: 1000 } });
  await page.goto(url);
  await page.waitForSelector("body[data-ready]");
  await pickFile(page, page.locator("#banner-import"), SETTINGS_FIXTURE);
  await page.waitForSelector("#setup-banner", { state: "hidden" });

  // German template words (whole words, case-sensitive) and the fixture's own German texts, none of
  // which may show up in an Italian document. Names, addresses, catalog and team data stay as entered.
  const GERMAN = ["Offerte", "Monate", "Monat", "inkl.", "exkl.", "MwSt", "Versicherung", "Versicherungs-Upgrade", "Vertrag",
    "Vertragsanpassung", "Anpassung", "Laufzeit", "Mindestlaufzeit", "Abobeginn", "Fahrzeug", "Fahrzeuge", "Preis", "Preise",
    "gültig", "Tage", "Sehr geehrte", "Freundliche Grüsse", "Kilometer", "Mehrkilometer", "Rückgabe", "Abo-Nehmer", "Aborate",
    "Unterschriften", "zwischen", "Anschrift", "Datum", "Ihre", "und", "für", "Testpreis-Garantie", "Testkunden-Claim", "TESTOPTION"];
  const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const germanIn = (text) => GERMAN.filter((word) => new RegExp(`(?<!\\p{L})${escape(word)}(?!\\p{L})`, "u").test(text));

  // 1. New offer → Sprache «Italiano»
  await page.click("#new-button");
  await page.click("[data-new=offer]");
  await settle(page);
  await page.getByLabel("Firma", { exact: true }).fill("Esempio SA");
  await page.getByRole("radio", { name: "Frau" }).first().check();
  await page.getByLabel("Vorname", { exact: true }).fill("Giulia");
  await page.getByLabel("Nachname", { exact: true }).fill("Rossi");
  await page.getByLabel("Ansprechpartner/in").selectOption("t-kim");
  const langs = await page.getByRole("radiogroup", { name: "Sprache" }).locator("label").allTextContents();
  assert.deepEqual(langs, ["Deutsch", "Français", "Italiano", "English"], "language switch order");
  await page.getByRole("radio", { name: "Italiano" }).check();
  await page.getByLabel("Fahrzeugkatalog").selectOption("cat-1");
  await page.locator("[data-key=catalog-add]").click();
  await settle(page);

  let text = await previewText(page);
  for (const expected of [
    "L’abbonamento auto per le aziende", // cover claim (the fake settings have no cover image)
    "La Sua offerta · Esempio SA",
    "all’offerta",
    "Signora",
    "Giulia Rossi",
    "Gentile signora Rossi,",
    "La ringraziamo per il Suo interesse nei confronti di CARIFY.",
    "per il veicolo desiderato",
    "Cordiali saluti",
    "Perché un’auto aziendale in abbonamento?",
    "Assistenza stradale 24h",
    "Veicolo sostitutivo",
    "Durata min.*",
    "Prezzo IVA esclusa",
    "690 CHF",
    "Questa offerta indicativa è valida per 5 giorni",
    "Tutti i prezzi IVA esclusa.",
    "* Durata minima in mesi, poi disdicibile di mese in mese",
    "** Chilometri al mese",
  ]) {
    assert.ok(text.includes(norm(expected)), `Italian offer contains «${expected}»`);
  }
  assert.deepEqual(germanIn(text), [], "no German text in the Italian offer");
  assert.equal(await page.locator("#doc-root").getAttribute("lang"), "it-CH");
  assert.equal(await page.locator(".why-chart .chart-item.is-hi .chart-label").textContent(), "Abbonamento auto", "subscription highlighted in the chart");
  const offerPages = await pageCount(page);
  assert.ok(offerPages >= 4, `Italian offer has its pages (${offerPages})`);
  assert.equal(await page.locator("#doc-root .doc-page[data-overflow]").count(), 0, "no Italian page overflows");
  assert.equal(await page.locator(".checklist.is-done").count(), 1, "Italian offer checklist complete");
  assert.equal(await page.locator("#doc-filename").textContent(), "Offerta Rossi (Esempio SA).pdf");
  const offerPdf = await savePdf(page, "offer-it");
  assert.equal(offerPdf.pages, offerPages, `Italian offer PDF pages (${offerPdf.pages}) = preview pages (${offerPages})`);
  await page.locator("#doc-root .doc-page--letter").scrollIntoViewIfNeeded();
  await hideToast(page);
  await shot(page, "11-italiano");

  // 2. E-mail text in Italian
  await page.click("#email-button");
  assert.equal(await page.inputValue("#email-subject"), "La Sua offerta CARIFY – Esempio SA");
  assert.match(await page.inputValue("#email-body"), /^Gentile signora Rossi,\n\nLa ringrazio per la piacevole conversazione\. Come concordato, Le invio in allegato la Sua offerta per il veicolo desiderato\./);
  assert.match(await page.inputValue("#email-body"), /Cordiali saluti\nKim Muster$/);
  await page.selectOption("#email-template", "followup");
  assert.equal(await page.inputValue("#email-subject"), `La Sua offerta CARIFY del ${todayCh()} – Esempio SA`);
  await page.locator("#email-dialog .dialog-head button").click();

  // 3. Contract from the offer: keeps the language
  await page.click("#contract-from-offer");
  await page.locator("#contract-options label", { hasText: /12 Monate · 1.750 km\/Monat · CHF.760/ }).first().locator("input").check();
  await page.click("#contract-create");
  await settle(page);
  assert.equal(await page.locator(".type-chip").textContent(), "Vertrag");
  assert.ok(await page.getByRole("radio", { name: "Italiano" }).isChecked(), "contract in the language of the offer");
  await page.getByLabel("Vertragsnummer").fill("0123456");
  await page.getByLabel("Geplanter Abobeginn").fill("2027-01-01");
  await page.getByLabel("Strasse, Nr.").fill("Via Esempio 5");
  await page.getByLabel("PLZ").fill("6900");
  await page.getByLabel("Ort", { exact: true }).fill("Lugano");
  await page.getByLabel("Insurance-Package").fill("PLUS");
  await settle(page);
  text = await previewText(page);
  for (const expected of [
    "Contratto d’abbonamento auto",
    "Contratto n. 0123456",
    "di seguito «CARIFY»",
    "Ditta / persona giuridica",
    "Via Esempio 5 | 6900 Lugano | CH",
    "di seguito «abbonato»",
    "CARIFY mette a disposizione dell’abbonato i seguenti veicoli:",
    "Inizio previsto dell’abbonamento",
    "01.01.2027",
    "Pacchetto km al mese",
    "1’750",
    "Canone mensile",
    "Il canone ammonta a CHF 760 al mese (IVA esclusa).",
    "I chilometri supplementari costano CHF 0.50 per km (IVA esclusa)",
    "con un preavviso di 14 giorni",
    "Firme",
    "Luogo, data",
    "Firma giuridicamente valida",
  ]) {
    assert.ok(text.includes(norm(expected)), `Italian contract contains «${expected}»`);
  }
  assert.deepEqual(germanIn(text), [], "no German text in the Italian contract");
  const titleLines = await page.locator(".contract-title").evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
  assert.equal(titleLines, 1, "Italian contract title on one line");
  assert.equal(await pageCount(page), 1, "Italian contract fits on one page");
  assert.equal(await page.locator(".checklist.is-done").count(), 1, "Italian contract checklist complete");
  assert.equal(await page.locator("#doc-filename").textContent(), "CARIFY Contratto - Esempio SA.pdf");
  const contractPdf = await savePdf(page, "contract-it");
  assert.equal(contractPdf.pages, 1, "Italian contract PDF has one page");

  // 4. Einstellungen → Texte → Italiano: shows and edits the Italian texts, German stays
  await page.click("#settings-button");
  await page.locator("#settings-tabs button", { hasText: "Texte" }).click();
  const dialog = page.locator("#settings-dialog");
  await dialog.getByRole("radio", { name: "Italiano" }).check();
  const contractTexts = dialog.locator("details.section", { has: page.locator("summary > span", { hasText: /^Vertrag$/ }) });
  await contractTexts.locator("summary").click();
  const title = contractTexts.getByLabel("Titel", { exact: true });
  assert.equal(await title.inputValue(), "Contratto d’abbonamento auto", "Texte tab shows the Italian text");
  await title.fill("Contratto d’abbonamento auto (prova)");
  await settle(page);
  assert.ok((await previewText(page)).includes(norm("Contratto d’abbonamento auto (prova)")), "edited Italian text in the Italian contract");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("carify.offerten.settings")).texts);
  assert.equal(stored.it.contractTitle, "Contratto d’abbonamento auto (prova)");
  assert.equal(stored.de.contractTitle, "Auto-Abo Vertrag", "German text unchanged");
  assert.equal(stored.de.footerClaim, "Testkunden-Claim", "own German texts kept");

  // 5. The export carries the Italian texts next to de/fr/en
  await page.locator("#settings-tabs button", { hasText: "Daten & Import" }).click();
  const download = page.waitForEvent("download");
  await page.locator("[data-key=set-export-settings]").click();
  const exported = JSON.parse(await readFile(await (await download).path(), "utf8"));
  assert.deepEqual(Object.keys(exported.texts), ["de", "fr", "it", "en"]);
  assert.equal(exported.texts.it.contractTitle, "Contratto d’abbonamento auto (prova)");
  assert.equal(exported.texts.de.footerClaim, "Testkunden-Claim");
  await page.locator("#settings-dialog .dialog-head button").click();

  await collectCsp(page);
  await context.close();
  assert.deepEqual(problems.csp.slice(seen.csp), [], "Italian: no CSP violations");
  assert.deepEqual(problems.console.slice(seen.console), [], "Italian: no console errors");
}

// Italian documents take the same pages and the same type size as German ones, although the texts
// are longer. Drafts built with the app's own model (fake data) are opened like stored drafts:
// - an offer with two vehicles and every section: the same pages (the fixture's option is German
//   only, so the Italian offer has no options page);
// - contracts that German fits at the first tighter level («is-compact»): three models with every
//   extra, five models without. Italian needed «is-dense» (smaller type) there: the column
//   «Canone mensile (IVA esclusa)» and the extra-km clause each took a third line;
// - «Fine della durata minima» with a month-only start («gennaio 2027», never «fino al gennaio»).
// Own context: it adds drafts.
async function italianLayoutFlow(browser, url) {
  const seen = { console: problems.console.length, csp: problems.csp.length };
  const { context, page } = await newPage(browser, { viewport: { width: 1440, height: 1000 } });
  await page.goto(url);
  await page.waitForSelector("body[data-ready]");
  await pickFile(page, page.locator("#banner-import"), SETTINGS_FIXTURE);
  await page.waitForSelector("#setup-banner", { state: "hidden" });

  await page.evaluate(() => {
    const M = globalThis.CarifyModel;
    const settings = M.mergeSettings(JSON.parse(localStorage.getItem("carify.offerten.settings")));
    const docs = JSON.parse(localStorage.getItem("carify.offerten.docs") || "[]");
    const draft = (type, id, lang) => {
      const doc = M.newDocument(type, settings, "2026-12-09");
      Object.assign(doc, { id: `layout-${id}-${lang}`, lang, ownerId: "t-kim" });
      Object.assign(doc.customer, { company: "Esempio SA", street: "Via Esempio 5", zip: "6900", city: "Lugano" });
      Object.assign(doc.contact, { salutation: "Frau", firstName: "Giulia", lastName: "Rossi" });
      docs.push(doc);
      return doc;
    };
    for (const lang of ["de", "it"]) {
      const offer = draft("offer", "offer", lang);
      Object.assign(offer.offer, { vatMode: "both", insuranceDisplay: "note", privateSurcharge: 50 });
      offer.offer.sections = { cover: true, letter: true, why: true, prices: true, options: true };
      offer.offer.vehicles = [[6, 12], [6, 12, 24]].map((terms, i) => {
        const v = M.newVehicle(settings, [1000, 1750, 2500], terms);
        Object.assign(v, { model: `MODELLO ${i + 1} Esempio`, year: "2026", fuel: "Benzina", gearbox: "Automatico", start: i ? "2027-01-01" : "" });
        v.rows.forEach((row, j) => {
          for (const km of v.kms) row.prices[km] = 700 + i * 300 + km / 25 - j * 40;
          row.insurance = 45 - j * 5;
          row.plan = j ? "Fix" : "Flex";
        });
        return v;
      });
      for (const [models, extras] of [[3, true], [5, false]]) {
        const c = draft("contract", `contract-${models}`, lang).contract;
        Object.assign(c, { kind: extras ? "adjustment" : "new", number: "0123456", km: 1750, months: 12, insurance: "PLUS", packageType: "Flex" });
        if (extras) Object.assign(c, { insuranceSurcharge: 75, packageSurcharge: 29, downPayment: 5000, vehicleIds: "TI 1234, TI 5678", startMonthOnly: true, signatory: "Kim Muster" });
        c.items = Array.from({ length: models }, (_, i) => Object.assign(M.newContractItem(settings), {
          qty: 1 + (i % 3),
          model: `MODELLO ${i + 1} Esempio Variante Lunga - Benzina & Automatico`,
          rate: 700 + i * 37,
          extraKmRate: 0.5 + (i % 3) / 10,
          start: `2027-0${1 + i}-01`,
          plan: i % 2 ? "Fix" : "Flex",
        }));
      }
    }
    localStorage.setItem("carify.offerten.docs", JSON.stringify(docs));
  });

  // Opens a stored draft like after a reload and reads its pages.
  const open = async (id) => {
    await page.evaluate((current) => localStorage.setItem("carify.offerten.current", JSON.stringify(current)), id);
    await page.reload();
    await page.waitForSelector("body[data-ready]");
    await page.waitForFunction(() => document.fonts.status === "loaded" && document.querySelector("#doc-root .doc-page"));
    await settle(page);
    return page.evaluate(() => {
      const pages = [...document.querySelectorAll("#doc-root .doc-page")];
      return {
        kinds: pages.map((p) => p.dataset.kind),
        density: pages[0].className.match(/is-(compact|dense)/)?.[0] || "normal",
        overflow: pages.filter((p) => p.dataset.overflow).length,
        text: document.querySelector("#doc-root").innerText,
      };
    });
  };
  const result = {};
  for (const id of ["offer", "contract-3", "contract-5"]) {
    for (const lang of ["de", "it"]) {
      result[`${id}-${lang}`] = await open(`layout-${id}-${lang}`);
      assert.equal(result[`${id}-${lang}`].overflow, 0, `${id} (${lang}): no page overflows`);
    }
  }
  const pages = (r) => r.kinds.filter((kind) => kind !== "options");
  assert.deepEqual(result["offer-de"].kinds, ["cover", "letter", "why", "prices", "options"]);
  assert.deepEqual(pages(result["offer-it"]), pages(result["offer-de"]), "Italian offer: the same pages as German");
  for (const id of ["contract-3", "contract-5"]) {
    const [de, it] = [result[`${id}-de`], result[`${id}-it`]];
    assert.deepEqual(de.kinds, ["contract"], `${id}: German contract on one page`);
    assert.deepEqual(it.kinds, de.kinds, `${id}: Italian contract on one page`);
    assert.equal(it.density, de.density, `${id}: Italian contract in the type size of German`);
  }
  const text = norm(result["contract-3-it"].text);
  for (const expected of ["Contratto n. 0123456 – modifica", "Fine della durata minima", "gennaio 2027", "marzo 2027", "Canone (IVA esclusa)", "un anticipo di CHF 5'000", "per km alla riconsegna (IVA esclusa) secondo la tabella."]) {
    assert.ok(text.includes(expected), `Italian adjustment contains «${expected}»`);
  }
  assert.doesNotMatch(text, /fino al (gennaio|febbraio|marzo)/, "no «fino al» in front of a month");

  // the Italian contract with three models, as a PDF and a screenshot
  await open("layout-contract-3-it");
  const pdf = await savePdf(page, "contract-it-models");
  assert.equal(pdf.pages, 1, "Italian contract with three models: PDF on one page");
  await hideToast(page);
  await shot(page, "12-italiano-contratto-modelli");

  await collectCsp(page);
  await context.close();
  assert.deepEqual(problems.csp.slice(seen.csp), [], "Italian layout: no CSP violations");
  assert.deepEqual(problems.console.slice(seen.console), [], "Italian layout: no console errors");
}

// Preisschätzung on the desktop: listing in → dealer compensation and customer price out → offer.
// Own context: the transfers add a draft, which would break desktopFlow's draft counts.
async function estimateFlow(browser, url) {
  const seen = { console: problems.console.length, csp: problems.csp.length };
  const { context, page } = await newPage(browser, { viewport: { width: 1440, height: 1000 } });
  await page.goto(url);
  await page.waitForSelector("body[data-ready]");
  await pickFile(page, page.locator("#banner-import"), SETTINGS_FIXTURE);
  await page.waitForSelector("#setup-banner", { state: "hidden" });
  assert.equal(await page.locator("#drafts-count").textContent(), "1");

  const estButton = page.locator("#estimate-button");
  const view = page.locator("#estimate-view");
  const field = (label) => view.getByLabel(label, { exact: true });
  const transferToggle = view.getByRole("button", { name: "In Offerte übernehmen…" });
  const copyButton = view.getByRole("button", { name: "Händler-Vorschlag kopieren" });
  const panel = view.locator("#est-transfer");
  const caption = async () => norm(await view.locator(".est-table caption").textContent());

  // 1. Open the page. With the example values nothing can be transferred or copied.
  assert.equal(await estButton.getAttribute("aria-pressed"), "false");
  assert.equal(await view.evaluate((el) => el.childElementCount), 0, "Preisschätzung empty while closed");
  await estButton.click();
  assert.ok(await view.isVisible(), "Preisschätzung shown");
  assert.ok(await page.locator("#workspace").isHidden(), "editor hidden behind it");
  assert.equal(await estButton.getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => document.body.dataset.mode), "estimate");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "est-title", "focus on the heading");
  assert.equal(norm(await view.locator("#est-back").textContent()), "← Zurück zu «Offerte (ohne Kunde)»");
  const banner = view.locator(".est-banner");
  assert.ok(await banner.isVisible(), "example banner");
  assert.ok((await banner.textContent()).startsWith("Beispielwerte – keine echten CARIFY-Zahlen."), "example banner text");
  assert.ok(await view.locator(".est-empty").isVisible(), "empty state without a price");
  assert.ok((await transferToggle.isDisabled()) && (await copyButton.isDisabled()), "no transfer or copy with example values");
  assert.equal(await transferToggle.getAttribute("title"), "Erst echte Werte importieren");

  // 2. Paste a listing (still example values): fields and read-back line, one row per default term.
  const pasteBox = view.getByLabel("Inserat einfügen");
  await pasteBox.fill(LISTING_TEXT);
  await view.getByRole("button", { name: "Übernehmen", exact: true }).click();
  assert.equal(norm(await view.locator("#est-paste-status").textContent()), "✓ Gefunden: Bezeichnung, Preis, Erstzulassung, km, PS, Treibstoff, Getriebe, Neupreis");
  assert.equal(await pasteBox.inputValue(), "", "pasted text is not kept");
  assert.equal(await field("Bezeichnung").inputValue(), LISTING_TITLE);
  assert.ok(await view.getByRole("radio", { name: "Occasion" }).isChecked());
  assert.equal(await field("Erstzulassung").inputValue(), "03.2022");
  assert.equal(norm(await field("Kilometerstand").inputValue()), "48'500");
  assert.equal(await field("Leistung (PS)").inputValue(), "150");
  assert.equal(await field("Treibstoff").inputValue(), "diesel");
  assert.equal(await field("Getriebe").inputValue(), "automatic");
  assert.equal(norm(await field("Preis im Inserat (CHF, inkl. MwSt)").inputValue()), "28'900", "listing price, not the leasing rate or a similar car");
  assert.equal(norm(await field("Neupreis / Katalogpreis (CHF)").inputValue()), "46'800");
  assert.match(norm(await view.locator(".est-readback").textContent()),
    /^Occasion · EZ 03\.2022 \(\d+\.\d J\.\) · 48'500 km · 150 PS · Diesel · Automatik · CHF 28'900 · Neupreis 46'800$/);
  const stored = await page.evaluate(() => localStorage.getItem("carify.offerten.estimate"));
  assert.ok(stored.includes(LISTING_TITLE) && !stored.includes("Leasing") && !stored.includes("Golf"), "the raw listing text is never stored");
  assert.equal(await caption(), "Pro Monat bei 1'750 km/Monat · BEISPIEL");
  assert.deepEqual((await estimateRows(view)).map((row) => row.term), [3, 6, 12, 24, 36], "one row per default term");
  assert.ok(await transferToggle.isDisabled(), "example values still block the transfer");
  assert.equal(await transferToggle.getAttribute("title"), "Erst echte Werte importieren");

  // 3. Import the (invented) calculation through the banner: the transfer opens up.
  await pickFile(page, view.getByRole("button", { name: "Werte importieren" }), PRICING_FIXTURE);
  await expectToast(page, "Kalkulation «Testwerte (erfunden)» übernommen (40 Werte) ✓");
  assert.equal(await view.locator(".est-banner").count(), 0, "banner gone after the import");
  // VIS-4: its button went with the banner – the focus moves to the heading of the result.
  assert.equal(await page.evaluate(() => document.activeElement?.id), "est-result-title", "focus on the result after the import");
  assert.equal(await caption(), "Pro Monat bei 1'750 km/Monat");
  assert.ok((await transferToggle.isEnabled()) && (await copyButton.isEnabled()), "transfer and copy enabled");
  assert.equal(norm(await field("Kilometerstand").inputValue()), "48'500", "inputs kept through the re-render");
  assert.equal(await view.locator(".est-checklist").count(), 0, "complete listing: nothing to check");
  const at1750 = await estimateRows(view);
  assert.deepEqual(at1750.map((row) => row.term), [3, 6, 12, 24, 36]);
  for (const row of at1750) assert.ok(row.dealer > 0 && row.price > row.dealer, `${row.term} Mte: customer price ${row.price} above dealer ${row.dealer}`);
  assert.match(norm(await view.locator(".est-ins").textContent()), /^Versicherung \(geschätzt\): ca\. CHF [\d']+ \/ Mt\. – im Kundenpreis enthalten\.$/);
  assert.ok(norm(await view.locator("#est-foot").textContent()).endsWith(`Werte: Testwerte (erfunden) · importiert ${todayCh()}.`), "foot names the calculation");

  // 4. The breakdown of the selected term adds up; another term switches it.
  assert.equal(await view.locator("#est-bd-title").textContent(), "Aufschlüsselung 12 Monate", "12 months selected by default");
  await checkBreakdown(view, "12 Mte");
  await view.getByRole("button", { name: "24 Mte" }).click();
  assert.equal(await view.locator("#est-bd-title").textContent(), "Aufschlüsselung 24 Monate");
  assert.equal(await view.locator("#est-row-24").getAttribute("aria-pressed"), "true");
  const proposal = await checkBreakdown(view, "24 Mte");

  // 5. Another km package: more km, higher prices. Back to 1'750.
  await view.locator("#est-km-2500").click();
  assert.equal(await caption(), "Pro Monat bei 2'500 km/Monat");
  const at2500 = await estimateRows(view);
  for (const row of at2500) assert.ok(row.price > at1750.find((r) => r.term === row.term).price, `${row.term} Mte: 2'500 km cost more than 1'750 km`);
  await view.locator("#est-km-1750").click();
  assert.deepEqual((await estimateRows(view)).map((row) => row.price), at1750.map((row) => row.price));
  const shownAt = { 1750: at1750, 2500: at2500 };

  // 6. Transfer into a new offer with a second km package: the grid holds the prices shown.
  await transferToggle.click();
  assert.ok(await panel.isVisible(), "transfer panel");
  assert.equal(await transferToggle.getAttribute("aria-expanded"), "true");
  assert.equal(await panel.locator("#est-tr-1750").getAttribute("aria-pressed"), "true", "km chosen above is preselected");
  assert.equal(await panel.locator("#est-tr-2500").getAttribute("aria-pressed"), "false");
  await panel.locator("#est-tr-2500").click();
  assert.equal(await panel.locator("#est-tr-2500").getAttribute("aria-pressed"), "true");
  await panel.getByRole("button", { name: "Neue Offerte" }).click();
  await expectToast(page, "Offerte erstellt – Kunde ergänzen, Preise prüfen.");
  await assertEstimateLeft(page, "after «Neue Offerte»");
  assert.equal(await page.locator(".type-chip").textContent(), "Offerte");
  const cards = page.locator("#sec-vehicles .card");
  assert.equal(await cards.count(), 1, "the car replaces the empty starter vehicle");
  assert.equal(await cards.first().locator(".card-title").textContent(), LISTING_TITLE);
  const grid = await priceGridOf(cards.first());
  assert.deepEqual(grid.kms, [1750, 2500], "km columns");
  assert.deepEqual(grid.rows.map((row) => row.term), [3, 6, 12, 24, 36], "one row per term");
  for (const row of grid.rows) {
    const expected = grid.kms.map((km) => shownAt[km].find((r) => r.term === row.term).price);
    assert.deepEqual(row.prices, expected, `${row.term} Mte: grid = customer prices shown`);
    assert.equal(row.insurance, "", `${row.term} Mte: insurance is in the price, no surcharge`);
  }
  await settle(page);
  assert.equal(await page.locator("#drafts-count").textContent(), "2", "new offer in the drafts");
  assert.equal(await pageCount(page), 4, "offer preview paginated");
  const text = await previewText(page);
  for (const expected of [LISTING_TITLE, "2022 - Diesel - Automatik", `${grouped(at1750[2].price)} CHF`, `${grouped(at2500[2].price)} CHF`]) {
    assert.ok(text.includes(expected), `offer preview contains «${expected}»`);
  }

  // 7. Back in the Preisschätzung the car is still there. The dealer asks for more on 24 months.
  await estButton.click();
  assert.equal(await field("Bezeichnung").inputValue(), LISTING_TITLE, "vehicle kept");
  assert.equal(await view.locator("#est-bd-title").textContent(), "Aufschlüsselung 24 Monate", "selected term kept");
  const dealerInput = view.getByLabel("Händler verlangt (CHF inkl. MwSt)");
  assert.equal(norm(await dealerInput.getAttribute("placeholder")), `Vorschlag ${grouped(proposal.dIncl)}`);
  // VIS-9: the proposal is in the hint too, not only in the faint placeholder.
  assert.ok(norm(await view.locator("#est-dealer-hint").textContent()).startsWith(`Leer = Vorschlag (CHF ${grouped(proposal.dIncl)}).`), "dealer hint names the proposal");
  const wish = proposal.dIncl + 60;
  await dealerInput.fill(String(wish));
  await dealerInput.press("Enter");
  assert.match(norm(await view.locator(".est-adjust").textContent()), /^Händlervergütung \+\d+(\.\d)? % angepasst ✕$/, "adjustment chip");
  // VIS-5: its ✕ is a button with a name that says what it does.
  assert.equal(await view.getByRole("button", { name: "Händler-Anpassung entfernen", exact: true }).count(), 1, "✕ named «Händler-Anpassung entfernen»");
  assert.ok(norm(await view.locator("#est-dealer-hint").textContent()).startsWith(`Leer = Vorschlag (CHF ${grouped(proposal.dIncl)}).`), "the proposal stays in the hint while the wish is in the field");
  const adjusted = await estimateRows(view);
  assert.equal(adjusted.find((row) => row.term === 24).dealer, wish, "dealer compensation of the chosen row = the wish");
  for (const row of adjusted) {
    const before = at1750.find((r) => r.term === row.term);
    assert.ok(row.dealer > before.dealer && row.price > before.price, `${row.term} Mte: the wish raises every term`);
  }
  const withWish = await checkBreakdown(view, "24 Mte with the dealer wish");
  assert.equal(withWish.dIncl, wish);
  assert.ok(withWish.dealerRows.some(([text]) => text.startsWith("Anpassung")), "adjustment line in the breakdown");
  await view.locator("#est-result").evaluate((el) => el.scrollTo(0, 0));
  await page.evaluate(() => window.scrollTo(0, 0));
  await hideToast(page);
  await shot(page, "08-estimate");
  await view.locator("#est-breakdown").screenshot({ path: path.join(screenshotDir, "09-estimate-breakdown.png") });

  // 8. Dealer proposal. The clipboard is blocked here, so the text is shown to select. It lists the
  //    dealer compensation only (no customer price, margin or insurance).
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("blocked"));
  });
  await copyButton.click();
  await expectToast(page, "Kopieren ging nicht – Text unten markieren.");
  const lines = norm(await view.locator("#est-copy-text").inputValue()).split("\n");
  assert.equal(lines[0], `${LISTING_TITLE}, EZ 03.2022, 48'500 km`);
  assert.equal(lines[1], "Vorschlag Händlervergütung pro Monat bei 1'750 km/Monat:");
  const listed = lines.slice(2).map((line) => {
    const m = line.match(/^(\d+) Monate: CHF ([\d'.]+) inkl\. MwSt \(([\d'.]+) exkl\.\)$/);
    assert.ok(m, `dealer proposal line «${line}»`);
    return { term: Number(m[1]), dealer: amount(m[2]) };
  });
  assert.deepEqual(listed, adjusted.map(({ term, dealer }) => ({ term, dealer })), "proposal = dealer compensation shown");
  assert.ok(!/Kundenpreis|Versicherung|Marge/.test(lines.join("\n")), "no customer price, insurance or margin for the dealer");

  // 9. Add the car (with the wish) to the open offer: the chosen km has the prices shown, the other
  //    km package carries the same dealer adjustment.
  await transferToggle.click();
  assert.equal(await panel.locator("#est-tr-2500").getAttribute("aria-pressed"), "true", "km packages of the last transfer kept");
  assert.ok((await panel.textContent()).includes("Offen: Offerte (ohne Kunde)"), "names the open offer");
  await panel.getByRole("button", { name: "Zur offenen Offerte hinzufügen" }).click();
  await expectToast(page, "Fahrzeug zur Offerte hinzugefügt – Preise prüfen.");
  await assertEstimateLeft(page, "after «Zur offenen Offerte hinzufügen»");
  assert.equal(await cards.count(), 2, "added next to the first car");
  const grid2 = await priceGridOf(cards.nth(1));
  assert.deepEqual(grid2.kms, [1750, 2500]);
  for (const row of grid2.rows) {
    assert.equal(row.prices[0], adjusted.find((r) => r.term === row.term).price, `${row.term} Mte: grid = price shown with the wish`);
    assert.ok(row.prices[1] > grid.rows.find((r) => r.term === row.term).prices[1], `${row.term} Mte @ 2'500 km: the wish applies to every km package`);
    assert.equal(row.insurance, "");
  }
  await settle(page);
  assert.equal(await page.locator("#drafts-count").textContent(), "2", "added to the open offer, no new draft");

  // 10. "← Zurück zu …" leaves the page the same way.
  await estButton.click();
  await view.locator("#est-back").click();
  await assertEstimateLeft(page, "back button");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "estimate-button", "focus back on the header button");

  // 11. Bookmarklet hand-over: #preis=… in a new tab opens the Preisschätzung, already filled.
  await collectCsp(page);
  await page.goto("about:blank");
  await page.goto(`${url}#preis=${HASH_PAYLOAD}`);
  await page.waitForSelector("body[data-ready]");
  await expectToast(page, "Inserat übernommen – kurz prüfen.");
  assert.ok(await view.isVisible(), "hash import opens the Preisschätzung");
  assert.equal(await page.evaluate(() => location.hash), "", "listing data removed from the address bar");
  assert.equal(await page.evaluate(() => localStorage.getItem("carify.offerten.bookmarklet")), "1");
  assert.equal(await field("Bezeichnung").inputValue(), HASH_TITLE);
  assert.equal(norm(await field("Preis im Inserat (CHF, inkl. MwSt)").inputValue()), "31'900");
  assert.equal(await field("Erstzulassung").inputValue(), "06.2021");
  assert.equal(norm(await field("Kilometerstand").inputValue()), "52'000");
  assert.equal(await field("Leistung (PS)").inputValue(), "204");
  assert.equal(await field("Treibstoff").inputValue(), "diesel");
  assert.equal(await field("Getriebe").inputValue(), "automatic");
  assert.equal(norm(await field("Neupreis / Katalogpreis (CHF)").inputValue()), "61'200");
  assert.equal(await field("Link zum Inserat").inputValue(), HASH_LISTING.url);
  assert.ok(norm(await view.locator("#est-paste-status").textContent()).startsWith("✓ Gefunden: Bezeichnung, Preis, Erstzulassung, km, PS, Treibstoff, Getriebe, Neupreis"));
  assert.equal(await view.locator(".est-adjust").count(), 0, "a new car starts without the old dealer wish");
  assert.equal(await view.locator("#est-bd-title").textContent(), "Aufschlüsselung 24 Monate", "subscription options kept");
  assert.equal(await caption(), "Pro Monat bei 1'750 km/Monat");
  // On http the guide has no draggable button and says why.
  const guide = view.locator(".est-bookmarklet-box");
  assert.equal(await guide.locator("summary").textContent(), "✓ Lesezeichen-Knopf eingerichtet · Anleitung");
  await guide.locator("summary").click();
  assert.equal(await guide.locator(".est-https-hint").textContent(), "Der Knopf funktioniert nur mit der Online-Version der App (https).");
  assert.equal(await guide.locator("a.est-bookmarklet").count(), 0);
  // Unreadable or outdated data changes nothing.
  await page.evaluate(() => {
    location.hash = "#preis=kaputt";
  });
  await expectToast(page, "Inserat-Daten konnten nicht gelesen werden.");
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `#preis=${Listing.encodePayload({ v: 2, title: "Muster" })}`);
  await expectToast(page, "Bitte Lesezeichen-Knopf neu einrichten.");
  assert.equal(await page.evaluate(() => location.hash), "");
  assert.equal(await field("Bezeichnung").inputValue(), HASH_TITLE, "vehicle unchanged");

  // 12. Settings: the calculation tab shows the imported file; a bad value is not stored.
  await page.click("#settings-button");
  await page.locator("#settings-tabs button", { hasText: "Preisschätzung" }).click();
  const status = norm(await page.locator("#settings-body .est-set-status").innerText());
  assert.ok(status.includes("Aktiv: Testwerte (erfunden)") && status.includes(`importiert am ${todayCh()}`), `pricing status «${status}»`);
  const interest = page.locator("#settings-body").getByLabel("Zins % p.a.");
  assert.equal(await interest.inputValue(), "4.2");
  await interest.fill("70");
  assert.ok(await interest.evaluate((input) => input.classList.contains("is-invalid")), "70 % interest is marked");
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("carify.offerten.settings")).pricing.interestPct), 4.2, "and not stored");
  await interest.press("Tab");
  assert.equal(await interest.inputValue(), "4.2", "stored value back after leaving the field");
  await page.locator("#settings-dialog .dialog-head button").click();
  await page.waitForTimeout(200);
  assert.equal(await field("Bezeichnung").inputValue(), HASH_TITLE, "Preisschätzung still open after the settings");

  // 13. Online (https) the guide offers the draggable button. A click only explains it: running the
  //     javascript: link here would break the CSP.
  await collectCsp(page);
  await context.route("https://offerten.test/**", async (route) => {
    const target = new URL(route.request().url());
    await route.fulfill({ response: await route.fetch({ url: new URL(target.pathname + target.search, url).href }) });
  });
  await page.goto("https://offerten.test/");
  await page.waitForSelector("body[data-ready]");
  await estButton.click();
  await guide.locator("summary").click();
  const knob = guide.locator("a.est-bookmarklet");
  assert.ok(await knob.isVisible(), "draggable bookmarklet button on https");
  const href = await knob.getAttribute("href");
  assert.ok(href.startsWith("javascript:") && decodeURIComponent(href).endsWith('("https://offerten.test/")'), "bookmarklet opens this app");
  await knob.click();
  await expectToast(page, "Nicht anklicken – in die Lesezeichenleiste ziehen.");
  await knob.press("Enter");
  await page.waitForTimeout(200);
  assert.equal(page.url(), "https://offerten.test/", "the page stays");
  // SEC-1: a real middle click ("open in new tab") is refused the same way: no new tab, no CSP
  // violation, the toast explains it. The button can still be dragged.
  await hideToast(page);
  const tabsBefore = context.pages().length;
  await knob.click({ button: "middle" });
  await expectToast(page, "Nicht anklicken – in die Lesezeichenleiste ziehen.");
  await page.waitForTimeout(300);
  assert.equal(context.pages().length, tabsBefore, "middle click: no new tab");
  assert.equal(page.url(), "https://offerten.test/", "middle click: the page stays");
  assert.equal(await knob.getAttribute("draggable"), "true", "the button stays draggable");
  // SEC-2: the guide says what the button sends.
  assert.ok(norm(await guide.textContent()).includes("Sendet nur die Seite, auf der du klickst – Telefonnummern und E-Mails lässt der Knopf weg."), "guide: what the button sends");
  assert.deepEqual(await page.evaluate(() => window.__cspViolations), [], "bookmarklet click: no CSP violation");

  await collectCsp(page);
  await context.close();
  assert.deepEqual(problems.csp.slice(seen.csp), [], "Preisschätzung: no CSP violations");
  assert.deepEqual(problems.console.slice(seen.console), [], "Preisschätzung: no console errors");
}

// Preisschätzung on a phone (390px): icon in the header, one column, no sideways scrolling.
async function estimateMobileFlow(browser, url) {
  const seen = { console: problems.console.length, csp: problems.csp.length };
  const { context, page } = await newPage(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto(url);
  await page.waitForSelector("body[data-ready]");
  await pickFile(page, page.locator("#banner-import"), SETTINGS_FIXTURE);
  await page.waitForSelector("#setup-banner", { state: "hidden" });

  // Header: the Preisschätzung button is an icon, nothing sticks out.
  const estButton = page.locator("#estimate-button");
  assert.equal(await estButton.getAttribute("aria-label"), "Preisschätzung");
  const button = await estButton.boundingBox();
  assert.ok(button.width <= 44, `icon-only header button on phones (w=${button.width})`);
  await assertHeaderFits(page, "header at 390px");

  await estButton.click();
  const view = page.locator("#estimate-view");
  const field = (label) => view.getByLabel(label, { exact: true });
  assert.ok(await view.isVisible(), "Preisschätzung shown");
  assert.ok(await page.locator(".view-tabs").isHidden(), "edit/preview tabs hidden");
  await assertNoHorizontalScroll(page, "mobile Preisschätzung");
  assert.ok(await view.locator(".est-bookmarklet-box").isHidden(), "no bookmarklet guide on phones");
  assert.ok(await view.getByText("Am Handy: Link einfügen und Felder ausfüllen.").isVisible(), "phone hint");
  await pickFile(page, view.getByRole("button", { name: "Werte importieren" }), PRICING_FIXTURE);
  await expectToast(page, "Kalkulation «Testwerte (erfunden)» übernommen (40 Werte) ✓");

  // Paste the link (an http link is refused), then type the rest.
  const pasteBox = view.getByLabel("Inserat einfügen");
  await pasteBox.fill(MOBILE_LINK.replace("https:", "http:"));
  await view.getByRole("button", { name: "Übernehmen", exact: true }).click();
  assert.equal(norm(await view.locator("#est-paste-status").textContent()), "Bitte einen https-Link einfügen.");
  await pasteBox.evaluate((area, link) => {
    area.value = link;
    area.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }));
  }, MOBILE_LINK);
  await page.waitForFunction(() => document.querySelector("#est-paste-status").textContent.startsWith("✓ Link gespeichert."));
  assert.ok(await view.getByRole("button", { name: "Inserat öffnen ↗" }).isVisible(), "button to open the listing");
  assert.equal(await field("Bezeichnung").inputValue(), `${MOBILE_HINT.make} ${MOBILE_HINT.model}`, "name from the link");
  assert.equal(await field("Link zum Inserat").inputValue(), MOBILE_LINK);
  await field("Preis im Inserat (CHF, inkl. MwSt)").fill("24'500");
  await field("Erstzulassung").fill("09.2020");
  await field("Kilometerstand").fill("88'000 km");
  await field("Leistung (PS)").fill("110 kW");
  await field("Treibstoff").selectOption("electric");
  await settle(page);
  assert.equal(await view.locator("#est-notes-ps").textContent(), "= 150 PS", "kW read as PS");
  assert.match(norm(await field("Neupreis / Katalogpreis (CHF)").getAttribute("placeholder")), /^≈ [\d']+ \(geschätzt\)$/, "estimated new price as placeholder");
  // VIS-9: … and as visible hint text (a placeholder is faint).
  assert.match(norm(await view.locator("#est-f-newprice-hint").textContent()), /^Geschätzt: ≈ [\d']+\. Echten Neupreis eintragen/, "estimated new price in the hint");
  assert.match(norm(await view.locator(".est-readback").textContent()),
    /^Occasion · EZ 09\.2020 \(\d+\.\d J\.\) · 88'000 km · 150 PS · Elektro · CHF 24'500 · Neupreis ≈ [\d']+ \(geschätzt\)$/);
  const rows = await estimateRows(view);
  assert.deepEqual(rows.map((row) => row.term), [3, 6, 12, 24, 36]);
  for (const row of rows) assert.ok(row.dealer > 0 && row.price > row.dealer, `${row.term} Mte: prices`);
  await assertNoHorizontalScroll(page, "mobile Preisschätzung filled");

  // "Leeren" asks first, then starts over.
  const confirmDialog = page.waitForEvent("dialog");
  await view.getByRole("button", { name: "Leeren", exact: true }).click();
  assert.equal((await confirmDialog).message(), "Fahrzeug und Eingaben leeren?");
  assert.equal(await field("Bezeichnung").inputValue(), "");
  assert.equal(await field("Preis im Inserat (CHF, inkl. MwSt)").inputValue(), "");
  assert.ok(await view.locator(".est-empty").isVisible(), "empty state again");

  // Bookmarklet hand-over on a phone: the result is scrolled into view.
  await collectCsp(page);
  await page.goto("about:blank");
  await page.goto(`${url}#preis=${HASH_PAYLOAD}`);
  await page.waitForSelector("body[data-ready]");
  await expectToast(page, "Inserat übernommen – kurz prüfen.");
  assert.equal(await field("Bezeichnung").inputValue(), HASH_TITLE);
  const result = await page.evaluate(() => ({ y: window.scrollY, top: document.querySelector("#est-result").getBoundingClientRect().top }));
  assert.ok(result.y > 0 && result.top >= 0 && result.top < 120, `phones scroll to the result (${JSON.stringify(result)})`);
  await assertNoHorizontalScroll(page, "mobile Preisschätzung after the hash import");
  const table = await view.locator(".est-table-wrap").evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  assert.ok(table.scrollWidth <= table.clientWidth, `table fits the phone (${table.scrollWidth} > ${table.clientWidth})`);
  await hideToast(page);
  await shot(page, "10-estimate-mobile");

  // Back to the offer: tabs and the paginated preview return.
  await view.locator("#est-back").click();
  await assertEstimateLeft(page, "mobile back");
  assert.ok(await page.locator(".view-tabs").isVisible(), "edit/preview tabs back");
  await assertNoHorizontalScroll(page, "mobile editor after the Preisschätzung");
  await settle(page);
  assert.equal(await pageCount(page), 4, "preview paginated again");
  await page.click("#tab-preview");
  await page.waitForTimeout(200);
  assert.ok(await page.locator("#doc-root .doc-page").first().isVisible(), "preview shown");

  // Smaller phones (iPhone SE/mini 375px, many Android phones 360px, 320px): header and table still fit.
  await estButton.click();
  for (const width of [375, 360, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await page.waitForTimeout(100);
    await assertHeaderFits(page, `header at ${width}px`);
    await assertNoHorizontalScroll(page, `Preisschätzung at ${width}px`);
    const fit = await view.locator(".est-table-wrap").evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    assert.ok(fit.scrollWidth <= fit.clientWidth, `table fits at ${width}px (${fit.scrollWidth} > ${fit.clientWidth})`);
  }

  await collectCsp(page);
  await context.close();
  assert.deepEqual(problems.csp.slice(seen.csp), [], "mobile Preisschätzung: no CSP violations");
  assert.deepEqual(problems.console.slice(seen.console), [], "mobile Preisschätzung: no console errors");
}

// Regression checks from the review: typed values are read as a whole, a dealer wish belongs to its
// km package, invalid settings never leave a valid prefix stored, imports keep the calculation and
// report readably inside the dialog, another listing starts a new car. Own context (adds offers).
async function estimateFixesFlow(browser, url) {
  const seen = { console: problems.console.length, csp: problems.csp.length };
  const { context, page } = await newPage(browser, { viewport: { width: 1440, height: 1000 } });
  await page.goto(url);
  await page.waitForSelector("body[data-ready]");
  await pickFile(page, page.locator("#banner-import"), SETTINGS_FIXTURE);
  await page.waitForSelector("#setup-banner", { state: "hidden" });

  const view = page.locator("#estimate-view");
  const field = (label) => view.getByLabel(label, { exact: true });
  const body = page.locator("#settings-body");
  const transferToggle = view.getByRole("button", { name: "In Offerte übernehmen…" });
  const copyButton = view.getByRole("button", { name: "Händler-Vorschlag kopieren" });
  const panel = view.locator("#est-transfer");
  const dealer = view.getByLabel("Händler verlangt (CHF inkl. MwSt)");
  const stored = async () => {
    await page.waitForTimeout(350); // debounced save
    return page.evaluate(() => JSON.parse(localStorage.getItem("carify.offerten.estimate")));
  };
  const pricing = () => page.evaluate(() => JSON.parse(localStorage.getItem("carify.offerten.settings")).pricing);
  const checklist = async () => (await view.locator(".est-checklist li").allTextContents()).map(norm);
  const marked = (input) => input.evaluate((el) => el.getAttribute("aria-invalid") === "true" && el.classList.contains("est-invalid"));
  const paste = async (text) => {
    await view.getByLabel("Inserat einfügen").fill(text);
    await view.getByRole("button", { name: "Übernehmen", exact: true }).click();
  };
  // Typed into a field, then the field is left.
  const type = async (input, text) => {
    await input.fill(text);
    await input.press("Tab");
  };
  const openSettingsTab = async (tab) => {
    if (!(await page.locator("#settings-dialog").isVisible())) await page.click("#settings-button");
    await page.locator("#settings-tabs button", { hasText: tab }).click();
  };
  const closeSettings = async () => {
    await page.locator("#settings-dialog .dialog-head button").click();
    await page.waitForTimeout(200);
  };
  // The toast is on top of everything, also of an open dialog.
  const toastOnTop = () => page.evaluate(() => {
    const el = document.querySelector("#toast");
    const r = el.getBoundingClientRect();
    return !el.hidden && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  const jsonFile = (data) => ({ name: "datei.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });

  // Public example values: "Werte sind geprüft" asks first (UI-7); "Beispielwerte" is named once (UI-12).
  await openSettingsTab("Preisschätzung");
  assert.equal((await body.locator(".est-set-status").textContent()).split("Beispielwerte").length - 1, 1, "«Beispielwerte» once in the status");
  let question = "";
  page.removeAllListeners("dialog");
  page.once("dialog", (dialog) => {
    question = dialog.message();
    dialog.dismiss();
  });
  await page.locator("#est-set-checked").click();
  await page.waitForTimeout(100);
  page.on("dialog", (dialog) => dialog.accept());
  assert.equal(question, "Das sind noch die öffentlichen Beispielwerte – trotzdem als geprüft markieren?");
  assert.equal(await page.locator("#est-set-checked").isChecked(), false, "cancelled: still unchecked");
  assert.equal((await pricing()).example, true, "cancelled: still example values");
  await closeSettings();

  await page.locator("#estimate-button").click();
  assert.ok(norm(await view.locator(".est-banner p").textContent()).includes("(carify-preisschaetzung…json, intern abgelegt)"), "banner names the export files");
  // NEW-final-3: an import through the banner that fails leaves its reason in the banner (role=alert)
  // – once the toast is gone and while the result is rendered again – and in the settings tab, until
  // the next good import. The focus stays on «Werte importieren».
  const badCalc = JSON.parse(await readFile(PRICING_FIXTURE, "utf8"));
  badCalc.interestPct = 80;
  badCalc.depreciation.base = 1;
  const importError = "Ungültiger Wert: depreciation.base (erlaubt \u22123 bis 0); Ungültiger Wert: interestPct (erlaubt 0–60)";
  await pickFile(page, view.getByRole("button", { name: "Werte importieren" }), jsonFile(badCalc));
  await expectToast(page, importError);
  const bannerError = view.locator(".est-banner [role=alert]");
  assert.equal(await bannerError.textContent(), importError, "the reason stays in the banner");
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.key), "est-import", "focus still on «Werte importieren»");
  assert.equal(await view.getByRole("button", { name: "Werte importieren" }).getAttribute("aria-describedby"), "est-import-error", "the button names the reason");
  await hideToast(page);
  await bannerError.evaluate((el) => {
    el.dataset.seen = "1";
  });
  await view.locator("#est-km-2500").click();
  await view.locator("#est-km-1750").click();
  assert.equal(await bannerError.getAttribute("data-seen"), "1", "a new result keeps the line as it is (not read out again)");
  await openSettingsTab("Preisschätzung");
  assert.equal(await body.locator("#est-set-result").textContent(), importError, "the same line in the settings tab");
  await closeSettings();
  assert.equal(await bannerError.textContent(), importError, "still in the banner after the settings");
  await pickFile(page, view.getByRole("button", { name: "Werte importieren" }), PRICING_FIXTURE);
  await expectToast(page, "Kalkulation «Testwerte (erfunden)» übernommen (40 Werte) ✓");
  assert.equal(await view.locator("[role=alert]").count(), 0, "gone with the next good import");
  await paste(LISTING_TEXT);
  assert.equal(norm(await view.locator("#est-paste-status").textContent()), "✓ Gefunden: Bezeichnung, Preis, Erstzulassung, km, PS, Treibstoff, Getriebe, Neupreis");
  const proposalRows = await estimateRows(view);
  // UI-11: numbers in placeholders as everywhere in the app (’, not ').
  const kmHint = await field("Kilometerstand").getAttribute("placeholder");
  assert.ok(!kmHint.includes("'") && norm(kmHint) === "z. B. 41'200", `km placeholder «${kmHint}»`);

  // NUM-9: the customer breakdown in whole francs adds up exactly, and every line is within CHF 1 of
  // the engine's exact amount (insurance, fees, VAT share, margin).
  const { est: saved, settings: savedSettings } = await page.evaluate(() => ({
    est: JSON.parse(localStorage.getItem("carify.offerten.estimate")),
    settings: JSON.parse(localStorage.getItem("carify.offerten.settings")),
  }));
  const engine = loadLib("pricing.js").CarifyPricing;
  const exact = engine.estimate(saved.vehicle, { kmPerMonth: saved.kmPerMonth, terms: saved.terms, vatRate: savedSettings.defaults.vatRate }, savedSettings.pricing);
  for (const term of saved.terms) {
    await view.locator(`#est-row-${term}`).click();
    const { pIncl } = await checkBreakdown(view, `${term} Mte`);
    const lines = (await view.locator("#est-breakdown .est-bd-list").nth(1).locator(".est-bd-row").evaluateAll((rows) => rows.map((row) => [row.querySelector("dt").firstChild.textContent, row.querySelector("dd").textContent])))
      .map(([label, value]) => [norm(label).trim(), amount(value)]);
    const shown = Object.fromEntries(lines);
    const row = exact.rows.find((r) => r.term === term);
    assert.equal(pIncl, row.pIncl, `${term} Mte: customer price`);
    for (const [label, value] of [["+ Versicherung", row.insMonth], ["+ Zahlungsgebühren", row.fee], ["+ MwSt auf CARIFY-Anteil", row.vatShare], ["+ Marge", row.netMargin]]) {
      assert.ok(Math.abs(shown[label] - value) < 1, `${term} Mte: «${label}» ${shown[label]} within CHF 1 of ${value}`);
    }
  }
  await view.locator("#est-row-12").click();

  // NUM-2 / NUM-7: typed values are read as a whole. Unreadable text is marked, the value from before
  // the edit stays in use, "Bitte prüfen" names the field, and transfer and copy wait.
  const price = field("Preis im Inserat (CHF, inkl. MwSt)");
  await type(price, "64'900 exkl. MwSt");
  assert.ok(await marked(price), "«exkl. MwSt» in the price field is marked");
  assert.equal(norm(await view.locator("#est-notes-price").textContent()), "Bitte nur den Betrag eintragen – für exkl. MwSt das Häkchen setzen.");
  assert.equal((await stored()).vehicle.price, 28900, "not read as CHF 64'900 incl. VAT");
  assert.ok((await checklist()).includes("Preis im Inserat: Eingabe bitte prüfen."), "listed under «Bitte prüfen»");
  assert.ok((await transferToggle.isDisabled()) && (await copyButton.isDisabled()), "no transfer or copy while a field is unreadable");
  assert.equal(await transferToggle.getAttribute("title"), "Eingaben prüfen");
  // UI-1 in the view: an invalid final value brings back the value from before the edit, not a
  // valid prefix typed on the way ("31'500" on the way to "31'500x").
  await price.click();
  await page.keyboard.press("Control+A");
  await price.pressSequentially("31'500x", { delay: 15 });
  await price.press("Tab");
  assert.equal((await stored()).vehicle.price, 28900, "no valid prefix of an invalid entry is used");
  await type(price, "28'900");
  assert.equal(await marked(price), false, "readable again");
  assert.ok(await transferToggle.isEnabled(), "transfer possible again");
  const km = field("Kilometerstand");
  for (const typed of ["77k", "7'7100", "-48'500"]) {
    await type(km, typed);
    assert.ok(await marked(km), `km «${typed}» is marked`);
    assert.equal((await stored()).vehicle.km, 48500, `km «${typed}» is not read as a number`);
  }
  assert.equal(norm(await view.locator("#est-notes-km").textContent()), "Bitte nur die Kilometer eintragen, z. B. 48'500.");
  await type(km, "48'500 km");
  assert.equal(await marked(km), false);
  const ps = field("Leistung (PS)");
  await type(ps, "20000");
  assert.ok(await marked(ps), "20'000 PS is marked, not dropped silently");
  assert.equal((await stored()).vehicle.ps, 150);
  await type(ps, "110 kW");
  assert.equal(await view.locator("#est-notes-ps").textContent(), "= 150 PS");
  const reg = field("Erstzulassung");
  await type(reg, "13.2022");
  assert.ok(await marked(reg), "month 13 is marked");
  await type(reg, "3.2022");
  assert.equal((await stored()).vehicle.firstReg, "2022-03");
  assert.deepEqual(await checklist(), [], "nothing left to check");
  // A negative wish is not applied (no −100 read as CHF 100). While the field has the focus its
  // «Bitte prüfen» item waits (UI-13); it shows once the field is left.
  await dealer.fill("-100");
  await dealer.press("Enter");
  assert.ok(await marked(dealer), "negative wish marked");
  assert.equal(norm(await view.locator("#est-notes-dealer").textContent()), "Händler-Wunsch nicht übernommen – Betrag bitte prüfen.");
  assert.equal(await view.locator(".est-adjust").count(), 0, "no adjustment");
  assert.equal((await stored()).dealerRequest, null);
  assert.equal(await view.locator(".est-checklist").count(), 0, "no «Bitte prüfen» while typing the wish");
  await dealer.press("Tab");
  await page.waitForTimeout(100);
  assert.deepEqual(await checklist(), ["Händler-Wunsch nicht übernommen – Betrag bitte prüfen."]);
  assert.ok(await transferToggle.isDisabled());
  await dealer.fill("");
  await dealer.press("Enter");
  assert.equal(await marked(dealer), false);
  // UI-13: no wish (and no warning) for the partial amounts typed on the way to 1'200.
  await dealer.pressSequentially("1'2", { delay: 80 });
  await page.waitForTimeout(400);
  assert.equal(await view.locator(".est-adjust").count(), 0, "no wish applied while typing");
  assert.equal(await view.locator(".est-checklist").count(), 0, "no warning while typing");
  await dealer.pressSequentially("00", { delay: 80 });
  await page.waitForTimeout(1100);
  assert.equal(await view.locator(".est-adjust").count(), 1, "the wish applies after a short pause");
  await view.locator(".est-adjust").click();
  assert.deepEqual(await estimateRows(view), proposalRows, "back to the proposal");
  // UI-1 in "Andere km": "25000" passes the valid "2500" – the km from before stay in use.
  const otherKm = view.getByLabel("Andere km");
  await otherKm.pressSequentially("25000", { delay: 20 });
  await otherKm.press("Tab");
  await settle(page);
  assert.equal(norm(await view.locator(".est-table caption").textContent()), "Pro Monat bei 1'750 km/Monat", "no valid prefix of 25'000 km used");
  assert.ok(await otherKm.evaluate((input) => input.classList.contains("is-invalid")), "25'000 km marked");
  await otherKm.fill("");
  await otherKm.press("Tab");
  await settle(page);
  assert.deepEqual(await estimateRows(view), proposalRows, "1'750 km again");

  // NUM-1: a wish belongs to its km package. At other km its factor applies (not its amount), and
  // the offer has the same prices whichever km chip is selected when transferring.
  const proposal12 = Number(norm(await dealer.getAttribute("placeholder")).replace(/\D/g, ""));
  const wish = proposal12 + 50;
  await dealer.fill(String(wish));
  await dealer.press("Enter");
  const with1750 = await estimateRows(view);
  assert.equal(with1750.find((row) => row.term === 12).dealer, wish, "the wish at 1'750 km");
  await view.locator("#est-km-2500").click();
  const with2500 = await estimateRows(view);
  assert.ok(with2500.find((row) => row.term === 12).dealer > wish, "2'500 km: more than the CHF amount wished for 1'750 km");
  for (const row of with2500) assert.ok(row.price > with1750.find((r) => r.term === row.term).price, `${row.term} Mte: 2'500 km cost more than 1'750 km`);
  assert.match(norm(await view.locator(".est-adjust").textContent()), /^Händlervergütung \+[\d.]+ % angepasst · Wunsch bei 1'750 km ✕$/);
  assert.equal(await dealer.inputValue(), "", "the wish field shows wishes for this km only");
  assert.ok(norm(await view.locator("#est-dealer-hint").textContent()).includes("und 1'750 km"), "the hint names the wish's km");
  await transferToggle.click();
  await panel.locator("#est-tr-1750").click();
  await panel.getByRole("button", { name: "Neue Offerte" }).click();
  await expectToast(page, "Offerte erstellt – Kunde ergänzen, Preise prüfen.");
  const cards = page.locator("#sec-vehicles .card");
  const gridFrom2500 = await priceGridOf(cards.first());
  assert.deepEqual(gridFrom2500.kms, [1750, 2500]);
  for (const row of gridFrom2500.rows) {
    const expected = [with1750, with2500].map((rows) => rows.find((r) => r.term === row.term).price);
    assert.deepEqual(row.prices, expected, `${row.term} Mte: offer = prices shown at 1'750 and 2'500 km`);
  }
  await page.locator("#estimate-button").click();
  await view.locator("#est-km-1750").click();
  assert.deepEqual(await estimateRows(view), with1750, "1'750 km: the wish again");
  assert.equal(norm(await dealer.inputValue()), grouped(wish), "the wish field shows the wish at its km");
  // Deselecting the wish's term keeps the wish for the other terms.
  await view.locator("#est-term-12").click();
  assert.equal(await view.locator(".est-adjust").count(), 1, "wish kept without its term");
  for (const row of await estimateRows(view)) assert.ok(row.dealer > proposalRows.find((r) => r.term === row.term).dealer, `${row.term} Mte: still adjusted`);
  assert.equal((await stored()).dealerRequest.term, 12);
  await view.locator("#est-term-12").click();
  const prices = (rows) => rows.map(({ term, price, dealer: d }) => ({ term, price, dealer: d }));
  assert.deepEqual(prices(await estimateRows(view)), prices(with1750), "term back: the exact wish again");
  await transferToggle.click();
  await panel.locator("#est-tr-2500").click();
  await panel.getByRole("button", { name: "Neue Offerte" }).click();
  await expectToast(page, "Offerte erstellt – Kunde ergänzen, Preise prüfen.");
  assert.deepEqual(await priceGridOf(cards.first()), gridFrom2500, "the same offer when transferred from the 1'750 chip");
  // This offer is binding for now (for NUM-6 below).
  await page.getByLabel("Indikative Offerte").uncheck();
  await settle(page);

  // UI-4: another listing starts from an empty car; "fehlt" names what this listing did not have.
  await page.locator("#estimate-button").click();
  await paste(SECOND_LISTING);
  assert.equal(norm(await view.locator("#est-paste-status").textContent()), "✓ Neues Auto erkannt – gefunden: Bezeichnung, Preis, Erstzulassung, Treibstoff, Getriebe · fehlt: km, PS, Neupreis");
  for (const label of ["Kilometerstand", "Leistung (PS)", "Neupreis / Katalogpreis (CHF)"]) assert.equal(await field(label).inputValue(), "", `${label}: nothing kept from the previous car`);
  assert.equal(await view.locator(".est-adjust").count(), 0, "no dealer wish of the previous car");
  // NUM-8: km estimated from the age are shown as such, roughly; the dealer text leaves them out.
  const readback = norm(await view.locator(".est-readback").textContent());
  const estimatedKm = readback.match(/≈ ([\d']+) km \(geschätzt\)/);
  assert.ok(estimatedKm && amount(estimatedKm[1]) % 1000 === 0, `estimated km, rounded («${readback}»)`);
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("blocked"));
  });
  await copyButton.click();
  await expectToast(page, "Kopieren ging nicht – Text unten markieren.");
  assert.equal(norm(await view.locator("#est-copy-text").inputValue()).split("\n")[0], "Peugeot 308 SW Muster Allure, EZ 09.2020", "no estimated km for the dealer");
  // UI-5: the link of another listing while a car is filled in: asks, then starts over with the link.
  await type(field("Link zum Inserat"), LINK_A);
  const asked = page.waitForEvent("dialog");
  await paste(LINK_B);
  assert.equal((await asked).message(), "Neues Inserat – Felder vom vorherigen Auto leeren?");
  await page.waitForFunction(() => document.querySelector("#est-paste-status").textContent.startsWith("✓ Link gespeichert."));
  assert.ok(norm(await view.locator("#est-paste-status").textContent()).includes("am Computer per Kopieren & Einfügen oder Lesezeichen-Knopf, am Handy Felder unten ausfüllen."));
  assert.equal(await field("Bezeichnung").inputValue(), `${LINK_B_HINT.make} ${LINK_B_HINT.model}`, "name from the new link");
  assert.equal(await price.inputValue(), "", "fields of the previous car emptied");
  assert.equal(await field("Link zum Inserat").inputValue(), LINK_B);
  // UI-6: a link that is not accepted is not kept either.
  const link = field("Link zum Inserat");
  await type(link, LINK_B.replace("https:", "http:"));
  assert.ok(await marked(link));
  assert.equal(norm(await view.locator("#est-notes-url").textContent()), "Nur https-Links – direkt aus der Adresszeile kopieren.");
  assert.ok((await link.getAttribute("aria-describedby")).split(" ").includes("est-notes-url"), "the note is linked to the field");
  assert.equal((await stored()).vehicle.url, "", "no old link stays in use");
  assert.ok(await view.getByRole("button", { name: "Inserat öffnen", exact: true }).isDisabled());
  await type(link, LINK_B);
  assert.equal(await marked(link), false);
  await type(price, "21'900");
  await type(km, "35'000");
  // NUM-6 / NUM-5 / UI-9: added to the open (binding) offer: marked indicative, no model year
  // without a first registration, focus on the added car.
  await transferToggle.click();
  const indicative = panel.getByLabel("Offerte als «indikativ» markieren");
  assert.ok(await indicative.isChecked(), "indicative by default");
  await panel.getByRole("button", { name: "Zur offenen Offerte hinzufügen" }).click();
  await expectToast(page, "Fahrzeug zur Offerte hinzugefügt – Preise prüfen.");
  assert.ok(await page.getByLabel("Indikative Offerte").isChecked(), "the offer is indicative now");
  const added = cards.nth(1);
  assert.equal(await added.locator(".card-title").textContent(), `${LINK_B_HINT.make} ${LINK_B_HINT.model}`);
  assert.equal(await added.getByLabel("Jahrgang").inputValue(), "", "no year without a first registration");
  assert.equal(await page.evaluate(() => document.activeElement?.closest("#sec-vehicles .card")?.querySelector(".card-title")?.textContent), `${LINK_B_HINT.make} ${LINK_B_HINT.model}`, "focus on the added car");
  await settle(page);

  // Settings tab "Preisschätzung".
  await openSettingsTab("Preisschätzung");
  // UI-1: typed key by key, "65" passes the valid "6": the margin from before stays stored.
  const margin3 = body.getByLabel("3 Mte · Mindestmarge %", { exact: true });
  assert.equal(await margin3.inputValue(), "29");
  await margin3.click();
  await page.keyboard.press("Control+A");
  await margin3.pressSequentially("65", { delay: 40 });
  assert.equal((await pricing()).margins.find((m) => m.term === 3).pct, 29, "no valid prefix stored while the input is invalid");
  await margin3.press("Tab");
  assert.equal(await margin3.inputValue(), "29", "the old value is back");
  assert.equal((await pricing()).margins.find((m) => m.term === 3).pct, 29);
  // NEW-final-1: a final text that is no number – a typo or a unit («2O», «5 %», «80x», «1,5 Rp»,
  // «-0.15e») – passes a valid prefix on the way («2», «5» …): the value from before stays stored,
  // while typing and once the field is left, and the field shows it again.
  const profi = body.locator("summary", { hasText: "Profi: Wertverlust-Kurve" });
  for (const [label, keys, valueOf] of [
    ["3 Mte · Mindestmarge %", "2O", (p) => p.margins.find((m) => m.term === 3).pct],
    ["Zins % p.a.", "5 %", (p) => p.interestPct],
    ["Wertverlust-Abdeckung %", "80x", (p) => p.depreciationCoveragePct],
    ["Unterhalt Rp/km", "1,5 Rp", (p) => p.maintenance.perKmRp],
    ["2. Jahr (year2)", "-0.15e", (p) => p.depreciation.year2],
  ]) {
    const input = body.getByLabel(label, { exact: true });
    if (!(await input.isVisible())) await profi.click();
    const old = valueOf(await pricing());
    const shown = await input.inputValue();
    await input.click();
    await page.keyboard.press("Control+A");
    await input.pressSequentially(keys, { delay: 30 });
    assert.equal(valueOf(await pricing()), old, `«${keys}» in «${label}»: no valid prefix stored while typing`);
    assert.ok(await input.evaluate((el) => el.classList.contains("is-invalid")), `«${keys}» in «${label}» is marked`);
    await input.press("Tab");
    assert.equal(await input.inputValue(), shown, `«${label}»: the value from before is back`);
    assert.equal(valueOf(await pricing()), old, `«${label}»: and stays stored`);
  }
  const terms = body.getByLabel("Laufzeiten zur Auswahl (Monate, mit Komma)", { exact: true });
  await terms.click();
  await page.keyboard.press("End");
  await terms.pressSequentially(", 150", { delay: 20 });
  await terms.press("Tab");
  assert.deepEqual((await pricing()).terms, [1, 3, 6, 12, 18, 24, 36, 48], "15 (on the way to 150) not stored");
  assert.equal(await terms.inputValue(), "1, 3, 6, 12, 18, 24, 36, 48");
  // UI-3: import errors are readable inside the dialog (toast on top) and stay as a line.
  await pickFile(page, body.getByRole("button", { name: "Kalkulation importieren" }), jsonFile({ schema: "carify-preisschaetzung/1", foo: 1 }));
  await expectToast(page, "Unbekannte Felder: foo");
  assert.ok(await toastOnTop(), "the toast is not hidden behind the dialog's backdrop");
  assert.equal(await body.locator("#est-set-result").getAttribute("role"), "alert");
  assert.equal(await body.locator("#est-set-result").textContent(), "Unbekannte Felder: foo");
  // VIS-4: the tab is rebuilt; the focus goes to the line with the result (not to the page).
  assert.equal(await page.evaluate(() => document.activeElement?.id), "est-set-result", "focus on the import result (error)");
  await pickFile(page, body.getByRole("button", { name: "Kalkulation importieren" }), PRICING_FIXTURE);
  await expectToast(page, "Kalkulation «Testwerte (erfunden)» übernommen (40 Werte) ✓");
  assert.equal(await body.locator("#est-set-result").getAttribute("role"), "status");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "est-set-result", "focus on the import result (ok)");
  // UI-7: unticked after an import: the Preisschätzung says so (no "Beispielwerte" text).
  await page.locator("#est-set-checked").uncheck();
  assert.equal(await body.locator(".est-badge").textContent(), "ungeprüft");
  await closeSettings();
  assert.equal(await page.evaluate(() => document.querySelector("#toast").parentElement === document.body), true, "the toast is back in the page");
  await page.locator("#estimate-button").click();
  assert.equal(norm(await view.locator(".est-banner p").textContent()), "Kalkulation «Testwerte (erfunden)» ist als ungeprüft markiert – Übernahme gesperrt.");
  assert.ok(await transferToggle.isDisabled());
  // NEW-final-4: the table and the blocked buttons say the same (no «BEISPIEL», no «import first»).
  assert.match(norm(await view.locator(".est-table caption").textContent()), / · UNGEPRÜFT$/);
  for (const btn of [transferToggle, copyButton]) assert.equal(await btn.getAttribute("title"), "Kalkulation unter Einstellungen als geprüft markieren");
  await view.getByRole("button", { name: "Einstellungen öffnen" }).click();
  assert.equal(await page.locator("#settings-tabs [aria-selected=true]").textContent(), "Preisschätzung");
  await page.locator("#est-set-checked").check();
  // UI-2: a full settings import keeps the imported calculation (the file has none, or example values).
  await openSettingsTab("Daten & Import");
  await pickFile(page, body.getByRole("button", { name: "Einstellungen importieren" }), SETTINGS_FIXTURE);
  await expectToast(page, "Einstellungen importiert: Testdaten (fiktiv) · Kalkulation «Testwerte (erfunden)» behalten");
  let calc = await pricing();
  assert.ok(calc.label === "Testwerte (erfunden)" && calc.example === false && calc.importedAt !== "", "calculation kept");
  const settingsWithExample = { ...JSON.parse(await readFile(SETTINGS_FIXTURE, "utf8")), pricing: { label: "Beispielwerte", example: true } };
  await pickFile(page, body.getByRole("button", { name: "Einstellungen importieren" }), jsonFile(settingsWithExample));
  await expectToast(page, "Einstellungen importiert: Testdaten (fiktiv) · Kalkulation «Testwerte (erfunden)» behalten");
  calc = await pricing();
  assert.ok(calc.label === "Testwerte (erfunden)" && calc.example === false, "example values never replace a checked calculation");
  // NEW-final-2: a calculation of its own in a settings file is checked as strictly as a calculation
  // file. Incomplete or out of range: the current one stays (the toast and the settings tab say why),
  // nothing is filled up with example values. Complete: it replaces the current one, imported today.
  const settingsFile = JSON.parse(await readFile(SETTINGS_FIXTURE, "utf8"));
  const calcFile = JSON.parse(await readFile(PRICING_FIXTURE, "utf8"));
  const importSettingsWith = (pricingData) => pickFile(page, body.getByRole("button", { name: "Einstellungen importieren" }), jsonFile({ ...settingsFile, pricing: pricingData }));
  await importSettingsWith({ label: "Kollegen-Kalkulation", example: false });
  await expectToast(page, "Einstellungen importiert: Testdaten (fiktiv) · Kalkulation in der Datei ungültig (Fehlende Felder: paymentFeePct, margins, cheapBonus.belowChf, cheapBonus.addPct, cheapBonus.basis, depreciation.base, depreciation.year1, depreciation.year2, depreciation.later, depreciation.kmFactor (+12 weitere)) – «Testwerte (erfunden)» behalten");
  assert.deepEqual(await pricing(), calc, "incomplete: the calculation stays as it was");
  const outOfRange = "Kalkulation in der Datei ungültig (Ungültiger Wert: interestPct (erlaubt 0–60)) – «Testwerte (erfunden)» behalten";
  await importSettingsWith({ ...calcFile, label: "Kollegen-Kalkulation", interestPct: 80 });
  await expectToast(page, `Einstellungen importiert: Testdaten (fiktiv) · ${outOfRange}`);
  assert.deepEqual(await pricing(), calc, "out of range: not corrected either");
  await openSettingsTab("Preisschätzung");
  assert.equal(await body.locator("#est-set-result").textContent(), outOfRange, "the reason stays in the settings tab");
  await openSettingsTab("Daten & Import");
  await importSettingsWith({ ...calcFile, label: "Kollegen-Kalkulation", interestPct: 3.9, example: false, importedAt: "2025-01-02" });
  await expectToast(page, "Einstellungen importiert: Testdaten (fiktiv) · Kalkulation ersetzt durch «Kollegen-Kalkulation»");
  const taken = await pricing();
  assert.deepEqual([taken.label, taken.interestPct, taken.example, taken.importedAt], ["Kollegen-Kalkulation", 3.9, false, todayIso()], "complete: taken, imported today");
  await importSettingsWith({ ...calcFile, example: false });
  await expectToast(page, "Einstellungen importiert: Testdaten (fiktiv) · Kalkulation ersetzt durch «Testwerte (erfunden)»");
  // NUM-3: no VAT rate: the estimate falls back to 8.1 %, the offer would not → blocked.
  await openSettingsTab("Standards");
  await body.getByLabel("MwSt-Satz (%)").fill("");
  await body.getByLabel("MwSt-Satz (%)").press("Tab");
  await closeSettings();
  assert.ok(await transferToggle.isDisabled());
  assert.equal(await transferToggle.getAttribute("title"), "MwSt-Satz in den Einstellungen prüfen");
  await openSettingsTab("Standards");
  await body.getByLabel("MwSt-Satz (%)").fill("8.1");
  await closeSettings();
  assert.ok(await transferToggle.isEnabled());

  // UI-10: one month in the singular.
  await view.locator("#est-term-1").click();
  await view.getByRole("button", { name: "1 Mt.", exact: true }).click();
  assert.equal(await view.locator("#est-bd-title").textContent(), "Aufschlüsselung 1 Monat");
  await view.locator("#est-term-1").click();

  // UI-8: a car saved by another tab (e.g. the bookmarklet's) shows here, nothing is overwritten.
  await settle(page);
  const other = await context.newPage();
  await other.goto(url);
  await other.waitForSelector("body[data-ready]");
  await other.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("carify.offerten.estimate"));
    data.vehicle.title = "Opel Astra Muster";
    localStorage.setItem("carify.offerten.estimate", JSON.stringify(data));
  });
  await page.waitForFunction(() => document.querySelector("#est-f-title")?.value === "Opel Astra Muster");
  await view.locator("#est-km-2500").click();
  assert.equal((await stored()).vehicle.title, "Opel Astra Muster", "the other tab's car is kept");
  await other.close();

  await collectCsp(page);
  await context.close();
  assert.deepEqual(problems.csp.slice(seen.csp), [], "Preisschätzung fixes: no CSP violations");
  assert.deepEqual(problems.console.slice(seen.console), [], "Preisschätzung fixes: no console errors");
}

// Wave-2 regressions (logic): the skip link, focus after the import, hidden characters in the name,
// links (tracking parameters, other hosts), #preis= without a car, short first registrations, the
// link of the next car after a dealer wish, a damaged stored state, row errors under the table. Own
// context (adds an offer).
async function estimateHardeningFlow(browser, url) {
  const seen = { console: problems.console.length, csp: problems.csp.length };
  const { context, page } = await newPage(browser, { viewport: { width: 1440, height: 1000 } });
  // Keeps file choosers intercepted from the start: a key press (unlike a click) opens one at once,
  // before a listener added just then would be in place.
  page.on("filechooser", () => {});
  await page.goto(url);
  await page.waitForSelector("body[data-ready]");
  await pickFile(page, page.locator("#banner-import"), SETTINGS_FIXTURE);
  await page.waitForSelector("#setup-banner", { state: "hidden" });

  const view = page.locator("#estimate-view");
  const field = (label) => view.getByLabel(label, { exact: true });
  const dealer = view.getByLabel("Händler verlangt (CHF inkl. MwSt)");
  const stored = async () => {
    await page.waitForTimeout(350); // debounced save
    return page.evaluate(() => JSON.parse(localStorage.getItem("carify.offerten.estimate")));
  };
  const paste = async (text) => {
    await view.getByLabel("Inserat einfügen").fill(text);
    await view.getByRole("button", { name: "Übernehmen", exact: true }).click();
  };
  const type = async (input, text) => {
    await input.fill(text);
    await input.press("Tab");
  };
  const hashImport = async (data) => {
    await hideToast(page);
    await page.evaluate((hash) => {
      location.hash = hash;
    }, `#preis=${Listing.encodePayload(data)}`);
  };
  const setWish = async (plus) => {
    await settle(page); // the result (and the proposal in the placeholder) follows typing after a pause
    const proposal = Number(norm(await dealer.getAttribute("placeholder")).replace(/\D/g, ""));
    await dealer.fill(String(proposal + plus));
    await dealer.press("Enter");
    await page.waitForTimeout(100);
  };

  // VIS-11: while the Preisschätzung is open, the skip link leads to its heading (no #… in the URL).
  await page.locator("#estimate-button").click();
  const skip = page.locator(".skip-link");
  assert.equal(await skip.textContent(), "Zum Inhalt springen");
  await skip.focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "est-title", "skip link → heading of the Preisschätzung");
  assert.equal(await page.evaluate(() => location.hash), "", "skip link: no #… in the address");

  // NEW-ui-spec-1: the calculation imported with the keyboard – the banner and its button go, the
  // focus lands on the heading of the result (next stop: the first term of the table).
  await view.getByRole("button", { name: "Werte importieren" }).focus();
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await (await chooser).setFiles(PRICING_FIXTURE);
  await expectToast(page, "Kalkulation «Testwerte (erfunden)» übernommen (40 Werte) ✓");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "est-result-title", "keyboard import: focus on the result");

  // SEC-3: hidden characters (bidi override, controls) leave the name at once, typed or imported.
  const title = field("Bezeichnung");
  await title.fill("Audi A4 Muster \u202e0099 FHC\u200b");
  assert.equal(await title.inputValue(), "Audi A4 Muster 0099 FHC", "typed: hidden characters dropped in the field");
  assert.equal((await stored()).vehicle.title, "Audi A4 Muster 0099 FHC");
  // SEC-4: a link with tracking parameters and a #fragment is kept without them (cleanListingUrl).
  await hashImport({ v: 1, url: TRACKED_LINK, ld: [{ "@type": "Car", name: BIDI_NAME, offers: { price: "24900", priceCurrency: "CHF" } }], text: "Erstzulassung\n04.2022\nKilometer\n38'000 km\nVerkäufer: Muster Testmann" });
  await expectToast(page, "Inserat übernommen – kurz prüfen.");
  const imported = await title.inputValue();
  assert.ok(imported.includes("Seat Leon ST Muster") && !HIDDEN.test(imported), `imported name without hidden characters («${imported}»)`);
  assert.equal(await field("Link zum Inserat").inputValue(), TRACKED_LINK_KEPT, "link without query and #fragment");
  assert.equal(await view.locator("#est-notes-url").textContent(), "", "AutoScout24 link: no host note");
  await view.locator("#est-transfer-toggle").click();
  await view.getByRole("button", { name: "Neue Offerte" }).click();
  await expectToast(page, "Offerte erstellt – Kunde ergänzen, Preise prüfen.");
  await settle(page); // debounced save of the new offer
  assert.equal(await skip.getAttribute("href"), "#editor", "back in the editor: the skip link leads to the form again");
  assert.equal(await skip.textContent(), "Zum Formular springen");
  const offerCar = await page.evaluate(() => JSON.parse(localStorage.getItem("carify.offerten.docs"))[0].offer.vehicles[0]);
  assert.ok(offerCar.model.includes("Seat Leon ST Muster") && !HIDDEN.test(offerCar.model), `offer: name without hidden characters («${offerCar.model}»)`);
  assert.equal(offerCar.link, TRACKED_LINK_KEPT, "offer: the kept link");
  // SEC-2: the text that came with #preis= is read, never stored (neither in the estimate nor in the offer).
  const storage = await page.evaluate(() => Object.keys(localStorage).map((key) => localStorage.getItem(key)).join("\n"));
  assert.ok(!storage.includes("Testmann"), "the listing text of #preis= is never stored");
  await page.locator("#estimate-button").click();

  // SEC-8: a link to another host is kept, but marked under the field and named in the read-back line.
  await hashImport({ v: 1, url: LOOKALIKE_LINK, text: MAZDA_TEXT });
  await expectToast(page, "Inserat übernommen – kurz prüfen.");
  assert.equal(norm(await view.locator("#est-notes-url").textContent()), "Link führt nicht zu AutoScout24 oder Autolina – bitte prüfen.");
  assert.ok(norm(await view.locator(".est-readback").textContent()).endsWith(`· Link: ${LOOKALIKE_HOST}`), "host in the read-back line");
  await type(field("Link zum Inserat"), LINK_A);
  await settle(page); // the result follows typing after a short pause
  assert.equal(await view.locator("#est-notes-url").textContent(), "", "Autolina link: note gone");
  assert.ok(!norm(await view.locator(".est-readback").textContent()).includes("Link:"), "Autolina link: no host in the read-back line");
  // SEC-4, typed: once the field is left it shows the link as kept – without tracking and #fragment;
  // another site keeps its own query (e.g. the listing id) minus the tracking parameters.
  await type(field("Link zum Inserat"), `${LINK_A}?utm_source=newsletter&utm_medium=email#bilder`);
  assert.equal(await field("Link zum Inserat").inputValue(), LINK_A, "typed: the field shows the kept link");
  assert.equal((await stored()).vehicle.url, LINK_A);
  await type(field("Link zum Inserat"), `${LOOKALIKE_LINK}?id=77&utm_campaign=x&fbclid=abc#top`);
  assert.equal(await field("Link zum Inserat").inputValue(), `${LOOKALIKE_LINK}?id=77`, "other site: own query kept, tracking gone");
  assert.equal((await stored()).vehicle.url, `${LOOKALIKE_LINK}?id=77`);
  await type(field("Link zum Inserat"), LINK_A);

  // SEC-7: #preis= without a car (no price, no name) changes nothing – car and dealer wish stay.
  await setWish(40);
  assert.equal(await view.locator(".est-adjust").count(), 1);
  const before = await stored();
  await hashImport({ v: 1 });
  await expectToast(page, "Inserat-Daten konnten nicht gelesen werden.");
  await hashImport({ v: 1, url: "https://www.example.org/ratgeber/autokauf" });
  await expectToast(page, "Inserat-Daten konnten nicht gelesen werden.");
  // SEC-7 / NEW-security-1: a name only – the title of a page that is no listing, the name in a portal
  // link – without price, first registration, km or power changes nothing either, and says why.
  await hashImport({ v: 1, url: "https://mail.example.test/inbox?folder=INBOX", title: "Posteingang – Webmail", text: "Posteingang\nEntwürfe\nGesendet" });
  await expectToast(page, "Keine Fahrzeugdaten gefunden – ist das ein Inserat?");
  await hashImport({ v: 1, url: "https://www.autoscout24.ch/de/d/bmw-x3-muster-10000001" });
  await expectToast(page, "Keine Fahrzeugdaten gefunden – ist das ein Inserat?");
  assert.equal(await page.evaluate(() => location.hash), "");
  assert.deepEqual(await stored(), before, "estimate unchanged (car and dealer wish)");
  assert.equal(await view.locator(".est-adjust").count(), 1, "dealer wish still shown");

  // NEW-ui-spec-2: first registration as MM.JJ / M.JJ (up to next year → 20JJ, later → 19JJ).
  const reg = field("Erstzulassung");
  await type(reg, "06.24");
  assert.equal(await reg.inputValue(), "06.2024", "06.24 is read as 06.2024 – and shown so");
  assert.equal((await stored()).vehicle.firstReg, "2024-06");
  await type(reg, "3.99");
  assert.equal((await stored()).vehicle.firstReg, "1999-03", "3.99 → 1999");
  assert.equal(await reg.getAttribute("aria-invalid"), null);
  await type(reg, "05.2022");

  // NEW-numbers-1: a car typed without a link, with a dealer wish; then the link of another listing.
  // OK = next car: fields and wish go (and the status says so). Cancel = same car: all stays.
  await view.getByRole("button", { name: "Leeren", exact: true }).click();
  await type(title, "Musterwagen Kompakt 1.5 Muster");
  await type(field("Preis im Inserat (CHF, inkl. MwSt)"), "34'900");
  await type(field("Kilometerstand"), "28'400");
  await setWish(30);
  assert.equal((await stored()).vehicle.url, "");
  const asked = page.waitForEvent("dialog", { timeout: 5000 });
  await paste(LINK_B);
  assert.equal((await asked).message(), "Neues Inserat – Felder vom vorherigen Auto leeren?");
  await page.waitForFunction(() => document.querySelector("#est-paste-status").textContent.startsWith("✓ Link gespeichert."));
  let state = await stored();
  assert.equal(state.dealerRequest, null, "OK: the wish of the previous car is gone");
  assert.equal(state.vehicle.price, null, "OK: fields emptied");
  assert.equal(await view.locator(".est-adjust").count(), 0);
  assert.ok(norm(await view.locator("#est-paste-status").textContent()).includes("Händler-Wunsch vom vorherigen Auto entfernt."), "status names the removed wish");
  await type(field("Preis im Inserat (CHF, inkl. MwSt)"), "21'900");
  await setWish(30);
  page.removeAllListeners("dialog");
  page.once("dialog", (d) => d.dismiss());
  // (pasted with tracking parameters and a #fragment: kept without them, SEC-4)
  await paste(`${LINK_A}?utm_source=alert&utm_medium=email#bilder`);
  await page.waitForFunction(() => document.querySelector("#est-paste-status").textContent.startsWith("✓ Link gespeichert."));
  page.on("dialog", (d) => d.accept());
  state = await stored();
  assert.ok(state.dealerRequest && state.vehicle.price === 21900 && state.vehicle.url === LINK_A, "Cancel: same car – fields, wish and the new link (without tracking)");
  assert.equal(await view.locator(".est-adjust").count(), 1);

  // SEC-6: a damaged stored state (1000 km packages, 30 terms, 50 km/month) falls back to defaults.
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("carify.offerten.estimate"));
    data.transferKms = Array.from({ length: 1000 }, (_, i) => 100 + i);
    data.terms = Array.from({ length: 30 }, (_, i) => i + 1);
    data.kmPerMonth = 50;
    localStorage.setItem("carify.offerten.estimate", JSON.stringify(data));
  });
  await page.reload();
  await page.waitForSelector("body[data-ready]");
  await page.locator("#estimate-button").click();
  assert.deepEqual((await estimateRows(view)).map((row) => row.term), [3, 6, 12, 24, 36], "default terms instead of 30");
  assert.equal(norm(await view.locator(".est-table caption").textContent()), "Pro Monat bei 1'750 km/Monat", "default km instead of 50");
  await view.locator("#est-transfer-toggle").click();
  const pressed = await view.locator("#est-transfer .chip[aria-pressed=true]").allTextContents();
  assert.deepEqual(pressed.map(norm), ["1'750"], "one km package for the offer instead of 1000");
  await view.locator("#est-transfer-toggle").click();

  // VIS-12: number and unit stay together where a line may wrap.
  assert.ok((await view.locator("#est-paste-hint").textContent()).includes("(Mac:\u00a0⌘)"), "«(Mac: ⌘)» unbreakable");
  assert.match(await view.locator(".est-bd-context").textContent(), /\([+−]?\d+\u00a0%\)$/, "«(−11 %)» unbreakable");
  // NEW-vis-2: «→ ≈ 22’681» and «unter CHF 30’000» as well (this car costs less than CHF 30’000).
  assert.match(await view.locator(".est-bd-context").textContent(), / heute \u2192\u00a0\u2248\u00a0\d[\d\u2019]* nach /, "«→ ≈ 22’681» unbreakable");
  assert.ok((await view.locator(".est-infos li").allTextContents()).includes("Mindestmarge +2\u00a0%-Punkte (unter CHF\u00a030\u2019000)."), "«unter CHF 30’000» unbreakable");

  // VIS-10 / VIS-14: settings rows line up; a term without a price says why, under the table.
  await page.click("#settings-button");
  await page.locator("#settings-tabs button", { hasText: "Preisschätzung" }).click();
  const body = page.locator("#settings-body");
  // NEW-vis-1: after the reload (no import result yet) no tab shows a stray «null».
  const strayNull = () => body.evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let found = 0;
    while (walker.nextNode()) if (walker.currentNode.nodeValue.trim() === "null") found += 1;
    return found;
  });
  assert.equal(await strayNull(), 0, "Preisschätzung: no text «null»");
  for (const tab of ["Firma", "Team", "Standards", "Texte", "Design", "Fahrzeugkatalog", "Daten & Import"]) {
    await page.locator("#settings-tabs button", { hasText: tab }).click();
    assert.equal(await strayNull(), 0, `${tab}: no text «null»`);
  }
  await page.locator("#settings-tabs button", { hasText: "Preisschätzung" }).click();
  const rows = await body.locator(".est-set-row").evaluateAll((list) => list.map((row) => [...row.querySelectorAll("input")].map((input) => Math.round(input.getBoundingClientRect().top))));
  for (const tops of rows) assert.ok(tops.length < 2 || tops.every((top) => top === tops[0]), `settings row inputs in line (${tops})`);
  await body.getByLabel("Zuschlag günstige Autos: + %-Punkte").fill("60");
  await body.getByLabel("… für Autos unter CHF").fill("10000000");
  await page.locator("#settings-dialog .dialog-head button").click();
  await page.waitForTimeout(200);
  await view.locator("#est-term-1").click();
  const errorRows = await view.locator(".est-table tbody tr").evaluateAll((trs) => trs
    .map((tr) => ({ term: tr.querySelector("th").textContent, error: tr.querySelector(".est-na")?.title || "" }))
    .filter((row) => row.error && row.error !== "Keine Angabe"));
  assert.ok(errorRows.length > 0, "settings give rows without a price");
  const byError = new Map();
  for (const row of errorRows) byError.set(row.error, [...(byError.get(row.error) || []), row.term]);
  assert.deepEqual(await view.locator("#est-row-errors p").allTextContents(), [...byError].map(([error, terms]) => `${terms.join(", ")}: ${error}`), "the reason under the table");
  await view.locator(`#est-row-${parseInt(errorRows[0].term, 10)}`).click();
  assert.ok(await textContrast(view.locator(".est-table tr.is-selected .est-na").first()) >= 4.5, "«–» in the selected row readable");

  await collectCsp(page);
  await context.close();
  assert.deepEqual(problems.csp.slice(seen.csp), [], "Preisschätzung hardening: no CSP violations");
  assert.deepEqual(problems.console.slice(seen.console), [], "Preisschätzung hardening: no console errors");
}

// Wave-2 layout checks: actions visible without scrolling on laptop screens, focus never under the
// sticky header, Windows contrast themes, readable accents and placeholders, the header with a
// two-digit drafts count, big prices on a 320px phone, and #preis= leaving the address bar before
// slow web fonts are loaded.
async function estimateLayoutFlow(browser, url) {
  const seen = { console: problems.console.length, csp: problems.csp.length };
  const setup = async (page) => {
    await page.goto(url);
    await page.waitForSelector("body[data-ready]");
    await pickFile(page, page.locator("#banner-import"), SETTINGS_FIXTURE);
    await page.waitForSelector("#setup-banner", { state: "hidden" });
    await page.locator("#estimate-button").click();
    const view = page.locator("#estimate-view");
    await pickFile(page, view.getByRole("button", { name: "Werte importieren" }), PRICING_FIXTURE);
    await expectToast(page, "Kalkulation «Testwerte (erfunden)» übernommen (40 Werte) ✓");
    await view.getByLabel("Inserat einfügen").fill(LISTING_TEXT);
    await view.getByRole("button", { name: "Übernehmen", exact: true }).click();
    await hideToast(page);
    return view;
  };

  {
    const { context, page } = await newPage(browser, { viewport: { width: 1366, height: 768 } });
    const view = await setup(page);

    // VIS-2: «In Offerte übernehmen…» and «Händler-Vorschlag kopieren» right under the table: visible
    // without scrolling (window and result column) at 1366×768 and 1920×1080.
    for (const [width, height] of [[1366, 768], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      await view.locator("#est-result").evaluate((el) => el.scrollTo(0, 0));
      const shown = await page.evaluate(() => {
        const column = document.querySelector("#est-result").getBoundingClientRect();
        return ["#est-transfer-toggle", "#est-copy-button"].map((sel) => {
          const r = document.querySelector(sel).getBoundingClientRect();
          return `${sel} ${r.top >= Math.max(0, column.top) && r.bottom <= Math.min(innerHeight, column.bottom) ? "visible" : `hidden (${Math.round(r.top)}–${Math.round(r.bottom)})`}`;
        });
      });
      assert.deepEqual(shown, ["#est-transfer-toggle visible", "#est-copy-button visible"], `actions without scrolling at ${width}×${height}`);
    }
    // The transfer panel opens below the actions. NEW-vis-4: on a laptop screen the result column
    // brings it into view – «Neue Offerte» and the toggle visible – and the page does not move.
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await view.locator("#est-result").evaluate((el) => el.scrollTo(0, 0));
    await view.locator("#est-transfer-toggle").click();
    const inView = await page.evaluate(() => {
      const column = document.querySelector("#est-result").getBoundingClientRect();
      const shown = (el) => {
        const r = el.getBoundingClientRect();
        return r.top >= Math.max(0, column.top) && r.bottom <= Math.min(innerHeight, column.bottom);
      };
      const newOffer = [...document.querySelectorAll("#est-transfer button")].find((b) => b.textContent === "Neue Offerte");
      return { toggle: shown(document.querySelector("#est-transfer-toggle")), newOffer: shown(newOffer), pageScroll: window.scrollY };
    });
    assert.deepEqual(inView, { toggle: true, newOffer: true, pageScroll: 0 }, "transfer panel in view at 1366×768");
    const below = await page.evaluate(() => document.querySelector("#est-transfer").getBoundingClientRect().top >= document.querySelector("#est-copy-button").getBoundingClientRect().bottom);
    assert.ok(below, "transfer panel below the actions");

    // VIS-7 / VIS-8 (light): white on the accent and accent text on its soft tone at least 4.5:1.
    await page.setViewportSize({ width: 1366, height: 768 });
    await view.locator("#est-km-1750").click(); // the pointer leaves the transfer button (no hover state)
    const pairs = [
      ["selected term", view.locator("#est-row-12")],
      ["«In Offerte übernehmen…»", view.locator("#est-transfer-toggle")],
      ["pressed km chip", view.locator("#est-km-1750")],
      ["pressed term chip", view.locator("#est-term-12")],
      ["transfer: pressed km", view.locator("#est-tr-1750")],
      ["transfer: hint", view.locator("#est-transfer .field-hint").first()],
      ["transfer: «Neue Offerte»", view.getByRole("button", { name: "Neue Offerte" })],
      ["header button pressed", page.locator("#estimate-button .btn-label")],
    ];
    const dealer = view.getByLabel("Händler verlangt (CHF inkl. MwSt)");
    for (const [label, locator] of pairs) {
      const ratio = await textContrast(locator);
      assert.ok(ratio >= 4.5, `${label}: contrast ${ratio.toFixed(2)} ≥ 4.5`);
    }
    const proposal = Number(norm(await dealer.getAttribute("placeholder")).replace(/\D/g, ""));
    await dealer.fill(String(proposal + 70));
    await dealer.press("Enter");
    assert.ok(await textContrast(view.locator(".est-adjust")) >= 4.5, "adjustment chip readable");
    await view.locator("#est-transfer-toggle").click();

    // VIS-6: Windows contrast themes – pressed and selected states keep a visible mark.
    await page.emulateMedia({ forcedColors: "active" });
    const forced = await page.evaluate(() => {
      const look = (sel) => {
        const c = getComputedStyle(document.querySelector(sel));
        return `${c.backgroundColor} ${c.borderTopColor} ${c.color}`;
      };
      return {
        km: [look("#est-km-1750"), look("#est-km-1000")],
        term: [look("#est-term-12"), look("#est-term-18")],
        pill: [look("#est-row-12"), look("#est-row-6")],
        zustand: [look("#est-condition-used + span"), look("#est-condition-new + span")],
        header: [look("#estimate-button"), look("#drafts-button")],
        row: getComputedStyle(document.querySelector(".est-table tr.is-selected")).outlineStyle,
      };
    });
    for (const key of ["km", "term", "pill", "zustand", "header"]) assert.notEqual(forced[key][0], forced[key][1], `forced colours: ${key} selected ≠ not selected`);
    assert.equal(forced.row, "solid", "forced colours: the selected row is outlined");
    // NEW-vis-3: their focus ring (by keyboard) is a system colour as well – not the brand colour, which
    // has 2.9:1 on a light Canvas: a pressed km chip and term chip, the selected pill, the Zustand.
    for (const [from, target] of [["#est-km-1000", "#est-km-1750"], ["#est-term-6", "#est-term-12"], ["#est-row-6", "#est-row-12"], ["#est-f-title", "#est-condition-used"]]) {
      await view.locator(from).focus();
      await page.keyboard.press("Tab");
      const ring = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        const mark = el.matches("input") ? el.nextElementSibling : el; // a radio's ring is on its label text
        return { focused: document.activeElement === el, color: getComputedStyle(mark).outlineColor, style: getComputedStyle(mark).outlineStyle, canvas: getComputedStyle(document.body).backgroundColor };
      }, target);
      assert.ok(ring.focused && ring.style === "solid", `forced colours: ${target} focused by keyboard`);
      assert.ok(contrastRatio(ring.color, ring.canvas) >= 3, `forced colours: focus ring of ${target} ${ring.color} on ${ring.canvas}`);
    }
    await page.emulateMedia({ forcedColors: "none" });

    // VIS-3: Shift+Tab back to the header – no focused control ends up under the sticky header.
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await view.locator("#est-copy-button").focus();
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press("Shift+Tab");
      const focused = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        if (el.closest(".app-header")) return { header: true };
        return { name: el.id || el.textContent.trim().slice(0, 30), top: el.getBoundingClientRect().top, below: document.querySelector(".app-header").getBoundingClientRect().bottom };
      });
      if (focused?.header) break;
      if (focused) assert.ok(focused.top >= focused.below, `Shift+Tab: «${focused.name}» under the header (${focused.top} < ${focused.below})`);
    }

    // VIS-1: the labelled header button never reaches the logo – 521 to 620px with a two-digit
    // drafts count, in the editor and in the Preisschätzung.
    await page.evaluate(() => {
      const docs = JSON.parse(localStorage.getItem("carify.offerten.docs"));
      while (docs.length < 12) docs.push({ ...JSON.parse(JSON.stringify(docs[0])), id: `muster-entwurf-${docs.length}` });
      localStorage.setItem("carify.offerten.docs", JSON.stringify(docs));
    });
    await page.reload();
    await page.waitForSelector("body[data-ready]");
    assert.equal(await page.locator("#drafts-count").textContent(), "12");
    for (const where of ["editor", "Preisschätzung"]) {
      if (where === "Preisschätzung") await page.locator("#estimate-button").click();
      for (let width = 521; width <= 620; width += 1) {
        await page.setViewportSize({ width, height: 700 });
        await assertHeaderFits(page, `header (${where}, 12 drafts) at ${width}px`);
      }
    }
    await collectCsp(page);
    await context.close();
  }

  // VIS-9: placeholders in dark mode at least 4.5:1 (some carry values).
  {
    const { context, page } = await newPage(browser, { viewport: { width: 1280, height: 900 }, colorScheme: "dark" });
    const view = await setup(page);
    for (const sel of ["#est-paste", "#est-f-dealer", "#est-km-other", "#est-f-url"]) {
      const ratio = await textContrast(view.locator(sel), "::placeholder");
      assert.ok(ratio >= 4.5, `dark placeholder ${sel}: ${ratio.toFixed(2)} ≥ 4.5`);
    }
    await collectCsp(page);
    await context.close();
  }

  // VIS-13: a 320px phone, a car with five-digit monthly prices: the table still fits.
  {
    const { context, page } = await newPage(browser, { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
    const view = await setup(page);
    await view.getByLabel("Preis im Inserat (CHF, inkl. MwSt)").fill("1'234'567");
    await view.getByLabel("Neupreis / Katalogpreis (CHF)").fill("1'500'000");
    await view.getByLabel("Neupreis / Katalogpreis (CHF)").press("Enter");
    const rows = await estimateRows(view);
    assert.ok(rows.some((row) => row.price >= 10000), "five-digit monthly prices");
    const fit = await view.locator(".est-table-wrap").evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
    assert.ok(fit.scrollWidth <= fit.clientWidth, `table fits at 320px with big prices (${fit.scrollWidth} > ${fit.clientWidth})`);
    await assertNoHorizontalScroll(page, "320px with big prices");
    // NEW-vis-5: a «Bitte prüfen» item that wraps keeps its bullet on its first line.
    await view.getByLabel("Inserat einfügen").fill(["Opel Muster Astra Sports Tourer", "CHF 18'300.–", "Treibstoff", "Benzin"].join("\n"));
    await view.getByRole("button", { name: "Übernehmen", exact: true }).click();
    const bullets = await view.locator(".est-checklist li").evaluateAll((items) => items.filter((li) => li.querySelector("button")).map((li) => {
      const button = li.querySelector("button");
      const probe = document.createElement("span"); // empty: sits on the line that has the bullet
      li.insertBefore(probe, button);
      const offset = probe.getBoundingClientRect().top - button.getBoundingClientRect().top;
      probe.remove();
      return { wrapped: button.getBoundingClientRect().height > 2 * parseFloat(getComputedStyle(button).fontSize), offset: Math.round(offset) };
    }));
    assert.ok(bullets.some((item) => item.wrapped), `an item wraps at 320px (${JSON.stringify(bullets)})`);
    assert.ok(bullets.every((item) => Math.abs(item.offset) < 6), `bullets on the first line (${JSON.stringify(bullets)})`);
    // SEC-9: an import error names a long key cut to 40 characters – on a 320px phone the toast wraps
    // it instead of letting it run past the screen.
    await page.click("#settings-button");
    await page.locator("#settings-tabs button", { hasText: "Preisschätzung" }).click();
    const longKey = { name: "datei.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ schema: "carify-preisschaetzung/1", ["k".repeat(5000)]: 1 })) };
    await pickFile(page, page.locator("#settings-body").getByRole("button", { name: "Kalkulation importieren" }), longKey);
    await expectToast(page, `Unbekannte Felder: ${"k".repeat(39)}…`);
    const toastFit = await page.locator("#toast").evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, right: Math.round(el.getBoundingClientRect().right) }));
    assert.ok(toastFit.scrollWidth <= toastFit.clientWidth && toastFit.right <= 320, `the toast wraps a long name at 320px (${JSON.stringify(toastFit)})`);
    await collectCsp(page);
    await context.close();
  }

  // SEC-5: #preis= leaves the address bar before anything waits for the web fonts, and slow fonts
  // (here 4 s) do not hold up the import.
  {
    const { context, page } = await newPage(browser, { viewport: { width: 1280, height: 900 } });
    await context.route("**/fonts/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      await route.continue().catch(() => {});
    });
    await context.addInitScript(() => {
      if (location.protocol !== "http:") return;
      window.__hashAtStart = null;
      document.addEventListener("DOMContentLoaded", () => {
        window.__hashAtStart = location.hash;
      });
    });
    const started = Date.now();
    await page.goto(`${url}#preis=${HASH_PAYLOAD}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("body[data-ready]", { timeout: 3500 });
    const readyAfter = Date.now() - started;
    assert.equal(await page.evaluate(() => window.__hashAtStart), "", "hash gone when the page is parsed (before ready)");
    assert.ok(readyAfter < 3500, `ready before the fonts (${readyAfter} ms)`);
    await expectToast(page, "Inserat übernommen – kurz prüfen.");
    assert.equal(await page.locator("#est-f-title").inputValue(), HASH_TITLE, "the listing is imported");
    assert.equal(await page.evaluate(() => location.hash), "");
    await page.evaluate(() => document.fonts.ready.then(() => true)); // let the delayed fonts arrive before closing
    await collectCsp(page);
    await context.close();
  }

  assert.deepEqual(problems.csp.slice(seen.csp), [], "Preisschätzung layout: no CSP violations");
  assert.deepEqual(problems.console.slice(seen.console), [], "Preisschätzung layout: no console errors");
}

// SEC-10: calculation, settings, design and drafts files stay out of git in every folder and the
// usual spellings – the test fixtures do not. Skipped without git (e.g. an exported copy).
function gitignoreCheck() {
  const git = (args, cwd) => spawnSync("git", args, { cwd, encoding: "utf8" });
  if (git(["rev-parse", "--is-inside-work-tree"], root).stdout?.trim() !== "true") {
    console.log("gitignore check skipped (no git work tree)");
    return;
  }
  const top = git(["rev-parse", "--show-toplevel"], root).stdout.trim();
  const app = path.relative(top, root); // this app's folder in the repository ("" at the top)
  const ignored = (file) => git(["check-ignore", "--no-index", "-q", file], top).status === 0;
  const inApp = (file) => path.posix.join(app.split(path.sep).join("/"), file);
  const privateFiles = [
    "carify-preisschaetzung.json", "andere-app/daten/carify-preisschaetzung.json", inApp("carify-preisschaetzung-2026-12-08.json"),
    inApp("Carify-Preisschaetzung.json"), "CARIFY-PREISSCHAETZUNG.JSON", "carify-preisschätzung.json", inApp("Carify-Preisschätzung (1).json"),
    "carify-einstellungen.json", "Carify-Einstellungen.json", "carify-design.json", "carify-entwuerfe.json", "carify-entwürfe.json", "firma.local.json",
  ];
  for (const file of privateFiles) assert.ok(ignored(file), `.gitignore: «${file}» is ignored`);
  for (const file of ["test/fixtures/pricing.fake.json", "test/fixtures/settings.fake.json", "public/lib/pricing.js"].map(inApp)) {
    assert.ok(!ignored(file), `.gitignore: «${file}» is not ignored`);
  }
}

// --------------------------------------------------------------------------- main

await mkdir(screenshotDir, { recursive: true });
gitignoreCheck();
const { chromium } = await loadPlaywright();
const server = await startServer();
const browser = await launch(chromium);
try {
  await desktopFlow(browser, server.url);
  await mobileFlow(browser, server.url);
  await italianFlow(browser, server.url);
  await italianLayoutFlow(browser, server.url);
  await estimateFlow(browser, server.url);
  await estimateMobileFlow(browser, server.url);
  await estimateFixesFlow(browser, server.url);
  await estimateHardeningFlow(browser, server.url);
  await estimateLayoutFlow(browser, server.url);
  assert.deepEqual(problems.csp, [], "no CSP violations");
  assert.deepEqual(problems.console, [], "no console errors");
  console.log(`e2e ok – screenshots and PDFs in ${screenshotDir}`);
} finally {
  await browser.close();
  server.stop();
}
