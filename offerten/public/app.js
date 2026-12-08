// CARIFY Offerten & Verträge – editor UI. Vanilla JS, no dependencies.
// All dynamic content is created with DOM APIs (textContent / createElement), never via innerHTML.
// Everything is stored in this browser (localStorage); nothing leaves the device.

"use strict";

(() => {
  const F = globalThis.CarifyFormat;
  const M = globalThis.CarifyModel;
  const R = globalThis.CarifyRender;
  const D = globalThis.CarifyDefaults;
  const P = globalThis.CarifyPricing;
  const L = globalThis.CarifyListing;
  const h = R.h;

  const KEYS = {
    settings: "carify.offerten.settings",
    docs: "carify.offerten.docs",
    current: "carify.offerten.current",
    me: "carify.offerten.me",
    // Preisschätzung: the normalised vehicle and the subscription options (never the pasted text)
    estimate: "carify.offerten.estimate",
    // "1" once a listing came in through the bookmarklet (plain string, not JSON)
    bookmarklet: "carify.offerten.bookmarklet",
  };

  const TYPE_LABEL = { offer: "Offerte", contract: "Vertrag" };
  const KIND_LABEL = { new: "Vertrag", adjustment: "Vertrag (Anpassung)", takeover: "Vertragsanpassung (Übernahme)" };
  const LANG_OPTIONS = [
    ["de", "Deutsch"],
    ["fr", "Français"],
    ["en", "English"],
  ];
  const FUELS = ["Benzin", "Diesel", "Elektro", "Hybrid", "Plug-in-Hybrid", "Mild-Hybrid-Benzin"];
  const GEARBOXES = ["Automatik", "Manuell"];

  const $ = (sel, root = document) => root.querySelector(sel);

  // ---------------------------------------------------------------------------
  // Storage
  // ---------------------------------------------------------------------------

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (err) {
        const full = err && (err.name === "QuotaExceededError" || err.code === 22);
        toast(full ? "Speicher voll – entferne grosse Bilder in den Einstellungen." : "Speichern im Browser nicht möglich.");
        return false;
      }
    },
  };

  const state = {
    settings: null,
    docs: [],
    doc: null,
    me: "",
    overflowPages: [],
  };

  function loadSettings() {
    try {
      return M.mergeSettings(store.get(KEYS.settings, null));
    } catch {
      return M.mergeSettings(null);
    }
  }

  function loadDocs(settings) {
    const raw = store.get(KEYS.docs, []);
    const docs = [];
    for (const item of Array.isArray(raw) ? raw : []) {
      try {
        docs.push(M.normalizeDocument(item, settings));
      } catch {
        /* skip broken drafts */
      }
    }
    return docs;
  }

  function saveSettings() {
    return store.set(KEYS.settings, state.settings);
  }

  function saveDocs() {
    const ok = store.set(KEYS.docs, state.docs);
    if (ok) setSaveState("Gespeichert");
    store.set(KEYS.current, state.doc?.id || "");
    $("#drafts-count").textContent = String(state.docs.length);
    return ok;
  }

  let saveTimer = 0;
  function scheduleSave() {
    setSaveState("Speichert …");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 350);
  }

  // Also runs when the tab is hidden or closed, so the last keystrokes are never lost.
  function flushSave() {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (state.doc) state.doc.updatedAt = new Date().toISOString();
    saveDocs();
  }

  function setSaveState(text) {
    $("#save-state").textContent = text;
  }

  // ---------------------------------------------------------------------------
  // Toast
  // ---------------------------------------------------------------------------

  let toastTimer = 0;
  function toast(text) {
    const el = $("#toast");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3200);
  }

  // ---------------------------------------------------------------------------
  // Documents
  // ---------------------------------------------------------------------------

  const today = () => F.toIsoDate(new Date());

  function defaultOwner() {
    const team = state.settings.team;
    return team.find((m) => m.id === state.me)?.id || team[0]?.id || "";
  }

  // Documents without a (still existing) CARIFY contact get the default one.
  function assignMissingOwners() {
    const owner = defaultOwner();
    if (!owner) return;
    let changed = false;
    for (const d of state.docs) {
      if (!state.settings.team.some((m) => m.id === d.ownerId)) {
        d.ownerId = owner;
        changed = true;
      }
    }
    if (changed) saveDocs();
  }

  function addDoc(doc) {
    state.docs.unshift(doc);
    openDoc(doc.id);
    scheduleSave();
  }

  function newDoc(type) {
    const doc = M.newDocument(type, state.settings, today());
    doc.ownerId = defaultOwner();
    addDoc(doc);
    toast(type === "offer" ? "Neue Offerte angelegt" : "Neuer Vertrag angelegt");
    focusFirstField();
  }

  function openDoc(id) {
    const doc = state.docs.find((d) => d.id === id);
    if (!doc) return;
    // Opening a document (drafts list, "＋ Neu", transfer) always shows the editor again.
    if (estimateOpen()) hideEstimate({ restoreScroll: false });
    state.doc = doc;
    if (M.refreshDate(doc, today())) scheduleSave();
    store.set(KEYS.current, id);
    renderEditor();
    schedulePreview(0);
  }

  function deleteDoc(id) {
    const idx = state.docs.findIndex((d) => d.id === id);
    if (idx < 0) return;
    state.docs.splice(idx, 1);
    if (state.doc?.id === id) {
      if (!state.docs.length) state.docs.push(Object.assign(M.newDocument("offer", state.settings, today()), { ownerId: defaultOwner() }));
      openDoc(state.docs[0].id);
    }
    saveDocs();
    renderDrafts();
  }

  function docTitle(doc) {
    const firm = doc.customer.company.trim();
    const label = doc.type === "offer" ? "Offerte" : KIND_LABEL[doc.contract.kind] || "Vertrag";
    return firm ? `${label} · ${firm}` : `${label} (ohne Kunde)`;
  }

  // Every change goes through here: mutate, save, re-render the preview, and – for changes that
  // add or remove inputs – rebuild the form.
  function update(mutate, opts) {
    mutate(state.doc);
    scheduleSave();
    schedulePreview();
    if (opts?.structural) renderEditor();
    else refreshChecklist();
  }

  function updateSettings(mutate, opts) {
    const before = JSON.stringify(state.settings);
    mutate(state.settings);
    if (!saveSettings()) {
      // Browser storage full (usually big images): keep what is stored, the toast says why.
      state.settings = JSON.parse(before);
      opts = { ...opts, settings: true };
    }
    schedulePreview();
    if (opts?.editor) renderEditor();
    if (opts?.settings) renderSettings();
    updateBanner();
  }

  // ---------------------------------------------------------------------------
  // Preview
  // ---------------------------------------------------------------------------

  let previewTimer = 0;
  let fontsReady = null;

  function schedulePreview(delay = 140) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, delay);
  }

  function loadFonts() {
    if (!fontsReady) {
      const faces = ["400 15px Inter", "italic 400 15px Inter", "500 15px Inter", "600 15px Inter", "700 15px Inter"];
      fontsReady = Promise.all(faces.map((f) => document.fonts.load(f).catch(() => null))).then(() => document.fonts.ready);
    }
    return fontsReady;
  }

  async function renderPreview() {
    if (!state.doc) return;
    // While the Preisschätzung is shown the workspace is hidden and pages cannot be measured;
    // hideEstimate() renders again.
    if (estimateOpen()) return;
    await loadFonts();
    if (estimateOpen()) return;
    const root = $("#doc-root");
    const stage = $("#preview-stage");
    const preview = $("#preview");
    // Pagination measures the pages, so they must be laid out even when the preview tab is hidden.
    const hidden = getComputedStyle(preview).display === "none";
    if (hidden) preview.style.cssText = "display:block;position:absolute;visibility:hidden;left:-10000px;top:0";
    try {
      state.overflowPages = R.render(root, state.doc, state.settings).overflowPages;
    } catch (err) {
      console.error(err);
      state.overflowPages = [];
      root.replaceChildren(h("p", { class: "hint", text: "Vorschau nicht möglich – bitte Eingaben prüfen." }));
    }
    if (hidden) preview.style.cssText = "";
    const pages = root.querySelectorAll(".doc-page").length;
    $("#page-count").textContent = pages === 1 ? "1 Seite A4" : `${pages} Seiten A4`;
    $("#doc-filename").textContent = `${M.fileName(state.doc, state.settings)}.pdf`;
    $("#contract-from-offer").hidden = state.doc.type !== "offer";
    fitPreview(stage);
    refreshChecklist();
  }

  function fitPreview(stage = $("#preview-stage")) {
    const scaler = $("#preview-scaler");
    const root = $("#doc-root");
    const pageWidth = 793.7; // 210mm at 96dpi
    const available = stage.clientWidth - parseFloat(getComputedStyle(stage).paddingLeft) - parseFloat(getComputedStyle(stage).paddingRight);
    const scale = Math.min(1, Math.max(0.2, available / pageWidth));
    scaler.style.transform = `scale(${scale})`;
    scaler.style.width = `${pageWidth}px`;
    scaler.style.height = `${root.offsetHeight * scale}px`;
    scaler.style.marginLeft = `${Math.max(0, (available - pageWidth * scale) / 2)}px`;
  }

  // ---------------------------------------------------------------------------
  // Form building blocks
  // ---------------------------------------------------------------------------

  let fieldCounter = 0;
  const nextId = () => `f${++fieldCounter}`;

  function field(label, control, opts) {
    const id = control.id || (control.id = nextId());
    const wrap = h("div", { class: "field", dataset: { field: opts?.field || "" } },
      h("label", { class: "field-label", for: id, text: label }),
      control,
      opts?.hint ? h("span", { class: "field-hint", id: opts.hintId || null, text: opts.hint }) : null);
    return wrap;
  }

  function textInput(value, onInput, attrs) {
    const input = h("input", { class: "input", type: "text", value: value ?? "", autocomplete: "off", ...attrs });
    input.addEventListener("input", () => onInput(input.value));
    return input;
  }

  function text(label, value, onInput, opts) {
    return field(label, textInput(value, onInput, opts?.attrs), opts);
  }

  // Number input that accepts Swiss formats; invalid input is highlighted and not stored.
  function numberInput(value, onValue, attrs) {
    const shown = F.isNum(value) ? String(value) : value ?? "";
    const input = h("input", { class: "input", type: "text", inputmode: "decimal", value: shown, autocomplete: "off", ...attrs });
    input.addEventListener("input", () => {
      const raw = input.value.trim();
      const n = F.parseNumber(raw);
      input.classList.toggle("is-invalid", raw !== "" && n === null);
      if (raw === "" || n !== null) onValue(raw === "" ? null : n);
    });
    return input;
  }

  function number(label, value, onValue, opts) {
    return field(label, numberInput(value, onValue, opts?.attrs), opts);
  }

  // Number or free text (e.g. "12 + Verlängerung")
  function numberOrText(label, value, onValue, opts) {
    const input = textInput(F.isNum(value) ? String(value) : value ?? "", (raw) => {
      const trimmed = raw.trim();
      const n = /^[\d\s’'.,]+$/.test(trimmed) ? F.parseNumber(trimmed) : null;
      onValue(trimmed === "" ? null : n ?? trimmed);
    }, opts?.attrs);
    return field(label, input, opts);
  }

  function dateField(label, value, onInput, opts) {
    const input = h("input", { class: "input", type: "date", value: value || "" });
    input.addEventListener("change", () => onInput(input.value));
    input.addEventListener("input", () => onInput(input.value));
    return field(label, input, opts);
  }

  function textarea(label, value, onInput, opts) {
    const area = h("textarea", { class: "input", rows: opts?.rows || 5 });
    area.value = value ?? "";
    area.addEventListener("input", () => onInput(area.value));
    return field(label, area, opts);
  }

  function select(label, options, value, onChange, opts) {
    const sel = h("select", { class: "input" }, options.map(([v, l]) => h("option", { value: v, text: l, selected: v === value })));
    sel.addEventListener("change", () => onChange(sel.value));
    return field(label, sel, opts);
  }

  function segmented(label, options, value, onChange, opts) {
    const name = nextId();
    const group = h("div", { class: "segmented", role: "radiogroup", "aria-label": label },
      options.map(([v, l]) => {
        const input = h("input", { type: "radio", name, value: v, checked: v === value });
        input.addEventListener("change", () => input.checked && onChange(v));
        return h("label", {}, input, h("span", { text: l }));
      }));
    return h("div", { class: "field", dataset: { field: opts?.field || "" } }, h("span", { class: "field-label", text: label }), group, opts?.hint ? h("span", { class: "field-hint", text: opts.hint }) : null);
  }

  function checkboxWithId(id, label, checked, onChange) {
    const box = checkbox(label, checked, onChange);
    box.querySelector("input").id = id;
    return box;
  }

  function checkbox(label, checked, onChange) {
    const input = h("input", { type: "checkbox", checked: !!checked });
    input.addEventListener("change", () => onChange(input.checked));
    return h("label", { class: "check" }, input, h("span", { text: label }));
  }

  function datalist(values) {
    const id = nextId();
    return { id, el: h("datalist", { id }, values.map((v) => h("option", { value: v }))) };
  }

  function withList(fieldEl, values) {
    const list = datalist(values);
    fieldEl.querySelector("input").setAttribute("list", list.id);
    fieldEl.append(list.el);
    return fieldEl;
  }

  function section(title, children, opts) {
    const details = h("details", { class: "section", open: opts?.open !== false, id: opts?.id || null },
      h("summary", {}, h("span", { text: title }), opts?.sub ? h("span", { class: "section-sub", text: opts.sub }) : null),
      h("div", { class: "section-body" }, children));
    return details;
  }

  function iconButton(label, symbol, onClick, cls) {
    const btn = h("button", { type: "button", class: `btn btn-ghost btn-sm btn-icon ${cls || ""}`, "aria-label": label, title: label, text: symbol });
    btn.addEventListener("click", onClick);
    return btn;
  }

  function button(label, onClick, cls, key) {
    const btn = h("button", { type: "button", class: `btn ${cls || ""}`, text: label, dataset: key ? { key } : null });
    btn.addEventListener("click", onClick);
    return btn;
  }

  // Rebuilding a form drops the focus: remember a stable selector for the focused element and
  // restore it afterwards (ids and radio names are deterministic, see fieldCounter).
  function focusKey(root) {
    const el = document.activeElement;
    if (!el || el === document.body || !root.contains(el)) return null;
    if (el.dataset.key) return `[data-key="${CSS.escape(el.dataset.key)}"]`;
    if (el.type === "radio" && el.name) return `input[name="${CSS.escape(el.name)}"][value="${CSS.escape(el.value)}"]`;
    if (el.id) return `#${CSS.escape(el.id)}`;
    return null;
  }

  function restoreFocus(root, key) {
    if (key) root.querySelector(key)?.focus({ preventScroll: true });
  }

  function move(list, index, delta) {
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const [item] = list.splice(index, 1);
    list.splice(target, 0, item);
  }

  // ---------------------------------------------------------------------------
  // Editor
  // ---------------------------------------------------------------------------

  function renderEditor() {
    const doc = state.doc;
    const editor = $("#editor");
    const scroll = editor.scrollTop;
    const openState = new Map([...editor.querySelectorAll("details.section[id]")].map((d) => [d.id, d.open]));
    const focus = focusKey(editor);
    fieldCounter = 0;
    const head = h("div", { class: "editor-head" },
      h("div", {},
        h("span", { class: "type-chip", text: doc.type === "offer" ? "Offerte" : KIND_LABEL[doc.contract.kind] }),
        h("h1", { class: "editor-title", id: "editor-title", text: doc.customer.company.trim() || "Neuer Kunde" })),
      button("Duplizieren", () => {
        addDoc(M.duplicateDocument(doc, today()));
        toast("Kopie erstellt");
      }, "btn-sm"));
    const sections = doc.type === "offer" ? offerSections(doc) : contractSections(doc);
    editor.replaceChildren(head, h("div", { id: "checklist" }), ...sections);
    for (const [id, open] of openState) {
      const el = editor.querySelector(`#${id}`);
      if (el) el.open = open;
    }
    editor.scrollTop = scroll;
    restoreFocus(editor, focus);
    refreshChecklist();
  }

  function refreshChecklist() {
    const issues = M.validate(state.doc, state.settings);
    for (const n of state.overflowPages) issues.push({ field: "", message: `Seite ${n}: Inhalt ist zu lang und wird abgeschnitten – Text kürzen.` });
    const box = $("#checklist");
    if (!box) return;
    $("#editor-title").textContent = state.doc.customer.company.trim() || "Neuer Kunde";
    const validity = $("#validity-hint");
    if (validity && state.doc.offer) validity.textContent = `bis ${F.date(F.addDays(state.doc.date, Number(state.doc.offer.validityDays) || 0))}`;
    for (const el of document.querySelectorAll(".field.is-missing")) el.classList.remove("is-missing");
    if (!issues.length) {
      box.replaceChildren(h("div", { class: "checklist is-done", text: "Alles erfasst – bereit für das PDF." }));
      return;
    }
    for (const issue of issues) if (issue.field) document.querySelector(`.field[data-field="${CSS.escape(issue.field)}"]`)?.classList.add("is-missing");
    box.replaceChildren(h("div", { class: "checklist" },
      h("strong", { text: `Noch offen (${issues.length})` }),
      h("ul", {}, issues.map((issue) => {
        if (!issue.field) return h("li", { text: issue.message });
        const btn = h("button", { type: "button", text: issue.message });
        btn.addEventListener("click", () => focusField(issue.field));
        return h("li", {}, btn);
      }))));
  }

  function focusField(name) {
    if (name.startsWith("settings") || name === "ownerId" && !state.settings.team.length) {
      openSettings(name === "ownerId" ? "team" : "company");
      return;
    }
    const el = document.querySelector(`.field[data-field="${CSS.escape(name)}"]`);
    if (!el) return;
    const details = el.closest("details");
    if (details) details.open = true;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.querySelector("input, select, textarea")?.focus({ preventScroll: true });
  }

  function focusFirstField() {
    setTimeout(() => $("#editor input")?.focus(), 50);
  }

  // With a placeholder whenever the document has no valid contact, so the select never shows
  // someone who is not stored (and picking the first person still fires "change").
  function teamOptions(doc) {
    const team = state.settings.team;
    if (!team.length) return [["", "– noch kein Team erfasst –"]];
    const options = team.map((m) => [m.id, m.role ? `${m.name} · ${m.role}` : m.name]);
    return team.some((m) => m.id === doc.ownerId) ? options : [["", "– bitte wählen –"], ...options];
  }

  function customerFields(doc, opts) {
    const c = doc.customer;
    const k = doc.contact;
    const items = [
      text("Firma", c.company, (v) => update((d) => (d.customer.company = v)), { field: "customer.company", attrs: { autocomplete: "organization" } }),
    ];
    if (opts.contactFirst) {
      items.push(
        segmented("Anrede", [["Herr", "Herr"], ["Frau", "Frau"], ["", "Keine"]], k.salutation, (v) => update((d) => (d.contact.salutation = v))),
        h("div", { class: "row" },
          text("Vorname", k.firstName, (v) => update((d) => (d.contact.firstName = v))),
          text("Nachname", k.lastName, (v) => update((d) => (d.contact.lastName = v)), { field: "contact.lastName" })));
    }
    items.push(
      text("Strasse, Nr.", c.street, (v) => update((d) => (d.customer.street = v)), { field: "customer.address", hint: opts.addressHint }),
      h("div", { class: "row row-zip" },
        text("PLZ", c.zip, (v) => update((d) => (d.customer.zip = v)), { attrs: { inputmode: "numeric" } }),
        text("Ort", c.city, (v) => update((d) => (d.customer.city = v)))),
      text("Land", c.country, (v) => update((d) => (d.customer.country = v)), { hint: "Kürzel wie im Vertrag, z. B. CH oder DE" }));
    if (!opts.contactFirst) {
      items.push(
        segmented("Kontaktperson: Anrede", [["Herr", "Herr"], ["Frau", "Frau"], ["", "Keine"]], k.salutation, (v) => update((d) => (d.contact.salutation = v)), { hint: "Nur für den E-Mail-Text, erscheint nicht im Vertrag." }),
        h("div", { class: "row" },
          text("Vorname", k.firstName, (v) => update((d) => (d.contact.firstName = v))),
          text("Nachname", k.lastName, (v) => update((d) => (d.contact.lastName = v)))));
    }
    items.push(text("E-Mail der Kontaktperson", k.email, (v) => update((d) => (d.contact.email = v)), { attrs: { type: "email", autocomplete: "email" }, hint: "Für «Im Mailprogramm öffnen»." }));
    return items;
  }

  // ---- Offer

  function offerSections(doc) {
    const o = doc.offer;
    return [
      section("Kunde", customerFields(doc, { contactFirst: true, addressHint: "Adresse ist optional, erscheint im Briefkopf." }), { id: "sec-customer" }),
      section("Offerte", [
        h("div", { class: "row" },
          h("div", { class: "field-stack" },
            dateField("Datum", doc.date, (v) => update((d) => {
              d.date = v;
              d.dateAuto = false;
              const auto = $("#date-auto");
              if (auto) auto.checked = false;
            }), { field: "date" }),
            checkboxWithId("date-auto", "Immer heutiges Datum", doc.dateAuto, (v) => update((d) => {
              d.dateAuto = v;
              if (v) d.date = today();
            }, { structural: true }))),
          number("Gültig (Tage)", o.validityDays, (v) => update((d) => (d.offer.validityDays = v ?? 0)), { hint: " ", hintId: "validity-hint" })),
        select("Ansprechpartner/in", teamOptions(doc), doc.ownerId, (v) => update((d) => (d.ownerId = v)), { field: "ownerId" }),
        segmented("Sprache", LANG_OPTIONS, doc.lang, (v) => update((d) => (d.lang = v), { structural: true })),
        segmented("Preise anzeigen", [["excl", "exkl. MwSt"], ["incl", "inkl. MwSt"], ["both", "beides"]], o.vatMode, (v) => update((d) => (d.offer.vatMode = v)), { hint: "Preise immer exkl. MwSt erfassen – inkl. rechnet die App." }),
        segmented("Versicherungs-Aufpreis", [["none", "nicht zeigen"], ["column", "als Spalte"], ["note", "beim Fahrzeug"]], o.insuranceDisplay, (v) => update((d) => (d.offer.insuranceDisplay = v))),
        number("Zuschlag Privatbuchung (CHF/Monat)", o.privateSurcharge, (v) => update((d) => (d.offer.privateSurcharge = v)), { hint: "Leer lassen, wenn nicht nötig." }),
        h("div", { class: "checks" },
          checkbox("Indikative Offerte", o.indicative, (v) => update((d) => (d.offer.indicative = v))),
          checkbox("Laufzeiten ohne Preis ausblenden", o.hideEmptyRows, (v) => update((d) => (d.offer.hideEmptyRows = v)))),
      ], { id: "sec-offer" }),
      section("Seiten", [
        h("div", { class: "checks" },
          checkbox("Deckblatt", o.sections.cover, (v) => update((d) => (d.offer.sections.cover = v))),
          checkbox("Begleitbrief", o.sections.letter, (v) => update((d) => (d.offer.sections.letter = v))),
          checkbox("Warum Auto-Abo?", o.sections.why, (v) => update((d) => (d.offer.sections.why = v))),
          checkbox("Preistabelle", o.sections.prices, (v) => update((d) => (d.offer.sections.prices = v))),
          (M.texts(state.settings, doc.lang).options || []).length
            ? checkbox("Zusatzoptionen", o.sections.options, (v) => update((d) => (d.offer.sections.options = v)))
            : null),
      ], { id: "sec-pages", open: false }),
      section("Fahrzeuge & Preise", vehicleEditor(doc), { id: "sec-vehicles", sub: `${o.vehicles.length} Fahrzeug${o.vehicles.length === 1 ? "" : "e"}` }),
    ];
  }

  function vehicleEditor(doc) {
    const o = doc.offer;
    const children = [];
    const catalog = state.settings.catalog;
    if (catalog.length) {
      // Choosing only selects; the button adds. Arrow keys on a closed select fire "change".
      const sel = h("select", { class: "input", id: "catalog-select" },
        h("option", { value: "", text: `Fahrzeug wählen (${catalog.length}) …` }),
        M.sortedCatalog(catalog).map(({ v }) => h("option", { value: v.id, text: [v.model, v.year, v.stand ? `Stand ${v.stand}` : ""].filter(Boolean).join(" · ") })));
      const add = button("Hinzufügen", () => {
        const item = catalog.find((v) => v.id === sel.value);
        if (!item) {
          toast("Zuerst ein Fahrzeug im Katalog wählen.");
          return;
        }
        const copy = M.normalizeVehicle(M.clone(item));
        copy.id = M.uid("veh");
        update((d) => {
          // replace the untouched starter vehicle instead of adding next to it
          const first = d.offer.vehicles[0];
          if (d.offer.vehicles.length === 1 && !first.model.trim() && !M.offerOptions(d).length) d.offer.vehicles = [copy];
          else d.offer.vehicles.push(copy);
        }, { structural: true });
        toast(`${item.model || "Fahrzeug"} übernommen – Preise kurz prüfen.`);
      }, "btn-sm", "catalog-add");
      children.push(h("div", { class: "field" },
        h("label", { class: "field-label", for: "catalog-select", text: "Fahrzeugkatalog" }),
        h("div", { class: "inline-row" }, sel, add)));
    }
    o.vehicles.forEach((v, i) => children.push(vehicleCard(v, i, o.vehicles.length, (fn, opts) => update((d) => fn(d.offer.vehicles[i], d), opts), {
      remove: () => update((d) => d.offer.vehicles.splice(i, 1), { structural: true }),
      up: () => update((d) => move(d.offer.vehicles, i, -1), { structural: true }),
      down: () => update((d) => move(d.offer.vehicles, i, 1), { structural: true }),
      duplicate: () => update((d) => {
        const copy = M.clone(d.offer.vehicles[i]);
        copy.id = M.uid("veh");
        d.offer.vehicles.splice(i + 1, 0, copy);
      }, { structural: true }),
      toCatalog: () => saveToCatalog(v),
    }, `vehicles.${i}`)));
    if (!o.vehicles.length) children.push(h("p", { class: "empty", text: "Noch kein Fahrzeug – füge eines hinzu." }));
    children.push(h("div", { class: "field", dataset: { field: "vehicles" } },
      button("＋ Fahrzeug hinzufügen", () => update((d) => d.offer.vehicles.push(M.newVehicle(state.settings, d.offer.vehicles.at(-1)?.kms, d.offer.vehicles.at(-1)?.rows.map((r) => r.months))), { structural: true }), "add-row btn-sm", "vehicle-add")));
    return children;
  }

  function saveToCatalog(vehicle) {
    if (!vehicle.model.trim()) {
      toast("Zuerst ein Modell erfassen.");
      return;
    }
    updateSettings((s) => {
      const copy = M.normalizeVehicle(M.clone(vehicle));
      copy.stand = F.date(today());
      copy.start = "";
      const idx = s.catalog.findIndex((c) => c.model.trim().toLowerCase() === vehicle.model.trim().toLowerCase() && c.year === vehicle.year);
      if (idx >= 0) {
        copy.id = s.catalog[idx].id;
        s.catalog[idx] = copy;
      } else {
        copy.id = M.uid("cat");
        s.catalog.push(copy);
      }
    }, { editor: true });
    toast("Im Fahrzeugkatalog gespeichert");
  }

  // Shared by the offer editor and the catalog in the settings.
  function vehicleCard(v, i, total, change, actions, fieldPrefix) {
    const d = state.settings.defaults;
    const kmOptions = [...new Set([...d.kmPackages, ...v.kms])].sort((a, b) => a - b);
    const termOptions = [...new Set([...d.terms, ...v.rows.map((r) => r.months)])].filter((n) => n > 0).sort((a, b) => a - b);

    const toggleKm = (km) => change((veh) => {
      if (veh.kms.includes(km)) {
        veh.kms = veh.kms.filter((k) => k !== km);
        veh.rows.forEach((r) => delete r.prices[km]);
      } else {
        veh.kms = [...veh.kms, km].sort((a, b) => a - b);
        veh.rows.forEach((r) => (r.prices[km] = null));
      }
    }, { structural: true });

    const toggleTerm = (months) => change((veh) => {
      if (veh.rows.some((r) => r.months === months)) veh.rows = veh.rows.filter((r) => r.months !== months);
      else {
        const prices = {};
        veh.kms.forEach((k) => (prices[k] = null));
        veh.rows = [...veh.rows, { months, prices, insurance: null }].sort((a, b) => a.months - b.months);
      }
    }, { structural: true });

    const addCustom = (placeholder, onAdd) => {
      const input = h("input", { class: "chip-add", type: "text", inputmode: "numeric", placeholder, "aria-label": placeholder });
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const n = F.parseNumber(input.value);
        if (n && n > 0) onAdd(Math.round(n));
      });
      input.addEventListener("change", () => {
        const n = F.parseNumber(input.value);
        if (n && n > 0) onAdd(Math.round(n));
      });
      return input;
    };

    const chip = (label, pressed, onClick, key) => {
      const btn = h("button", { type: "button", class: "chip", "aria-pressed": pressed ? "true" : "false", text: label, dataset: { key: `${fieldPrefix}.${key}` } });
      btn.addEventListener("click", onClick);
      return btn;
    };

    const tools = [
      actions.up && i > 0 ? iconButton("Nach oben", "↑", actions.up) : null,
      actions.down && i < total - 1 ? iconButton("Nach unten", "↓", actions.down) : null,
      actions.duplicate ? iconButton("Duplizieren", "⧉", actions.duplicate) : null,
      actions.toCatalog ? iconButton("Im Katalog speichern", "☆", actions.toCatalog) : null,
      actions.remove ? iconButton("Entfernen", "✕", () => {
        if (!v.model.trim() || confirm(`${v.model} entfernen?`)) actions.remove();
      }, "btn-danger") : null,
    ];

    return h("div", { class: "card" },
      h("div", { class: "card-head" }, h("span", { class: "card-title", text: v.model.trim() || `Fahrzeug ${i + 1}` }), h("div", { class: "card-tools" }, tools)),
      text("Modell", v.model, (val) => change((veh) => (veh.model = val)), { field: `${fieldPrefix}.model`, attrs: { placeholder: "z. B. MARKE Modell 1.5 TSI Sportline" } }),
      h("div", { class: "row row-3" },
        text("Jahrgang", v.year, (val) => change((veh) => (veh.year = val)), { attrs: { placeholder: "z. B. 2026" } }),
        withList(text("Treibstoff", v.fuel, (val) => change((veh) => (veh.fuel = val))), FUELS),
        withList(text("Getriebe", v.gearbox, (val) => change((veh) => (veh.gearbox = val))), GEARBOXES)),
      fieldPrefix.startsWith("vehicles.")
        ? dateField("Abobeginn (optional)", v.start, (val) => change((veh) => (veh.start = val)), { hint: "Wenn Fahrzeuge zu unterschiedlichen Zeitpunkten starten – erscheint beim Fahrzeug." })
        : null,
      text("Link zum Fahrzeug (optional)", v.link, (val) => change((veh) => (veh.link = val)), { field: `${fieldPrefix}.link`, attrs: { type: "url", placeholder: "https://…" }, hint: "Im PDF klickbar." }),
      h("div", { class: "field" },
        h("span", { class: "field-label", text: "KM-Pakete pro Monat" }),
        h("div", { class: "chips" }, kmOptions.map((km) => chip(F.number(km), v.kms.includes(km), () => toggleKm(km), `km.${km}`)), addCustom("+ km", (km) => !v.kms.includes(km) && toggleKm(km)))),
      h("div", { class: "field" },
        h("span", { class: "field-label", text: "Mindestlaufzeiten (Monate)" }),
        h("div", { class: "chips" }, termOptions.map((m) => chip(String(m), v.rows.some((r) => r.months === m), () => toggleTerm(m), `term.${m}`)), addCustom("+ Mte", (m) => !v.rows.some((r) => r.months === m) && toggleTerm(m)))),
      priceGrid(v, change, fieldPrefix));
  }

  function planSelect(value, onChange, label) {
    const sel = h("select", { class: "input input-plan", "aria-label": label },
      [["", "–"], ...M.PLANS.map((p) => [p, p])].map(([v, l]) => h("option", { value: v, text: l, selected: v === (value || "") })));
    sel.addEventListener("change", () => onChange(sel.value));
    return sel;
  }

  function priceGrid(v, change, fieldPrefix) {
    if (!v.kms.length || !v.rows.length) {
      return h("p", { class: "empty", text: "KM-Pakete und Laufzeiten wählen – dann erscheint die Preistabelle." });
    }
    const inputs = [];
    const table = h("table", { class: "price-grid" },
      h("caption", { class: "sr-only", text: "Preise in CHF pro Monat, exkl. MwSt" }),
      h("thead", {}, h("tr", {},
        h("th", { scope: "col", text: "Mte \\ km" }),
        v.kms.map((km) => h("th", { scope: "col", text: F.number(km) })),
        h("th", { scope: "col", class: "col-ins", text: "Vers. +", title: "Versicherungs-Aufpreis pro Monat (optional)" }),
        h("th", { scope: "col", class: "col-plan", text: "Fix/Flex", title: "Abo-Typ (optional) – erscheint als Spalte" }))),
      h("tbody", {}, v.rows.map((row, r) => h("tr", {},
        h("th", { scope: "row", text: String(row.months) }),
        v.kms.map((km, c) => {
          const input = numberInput(row.prices[km], (val) => change((veh) => (veh.rows[r].prices[km] = val)), { "aria-label": `${row.months} Monate, ${F.number(km)} km` });
          inputs.push({ input, r, c });
          return h("td", {}, input);
        }),
        h("td", { class: "col-ins" }, numberInput(row.insurance, (val) => change((veh) => (veh.rows[r].insurance = val)), { "aria-label": `${row.months} Monate, Versicherungs-Aufpreis` })),
        h("td", { class: "col-plan" }, planSelect(row.plan, (val) => change((veh) => (veh.rows[r].plan = val)), `${row.months} Monate, Fix oder Flex`))))));

    // Paste a block from Excel / Google Sheets: tabs = columns, new lines = rows.
    for (const { input, r, c } of inputs) {
      input.addEventListener("paste", (e) => {
        // Only line breaks are trimmed: an empty first or last cell is a real (unpriced) cell.
        const raw = (e.clipboardData?.getData("text") || "").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
        if (!/[\t\n]/.test(raw)) return;
        e.preventDefault();
        const grid = raw.split("\n").map((line) => line.split("\t"));
        change((veh) => {
          grid.forEach((cells, dr) => cells.forEach((cell, dc) => {
            const row = veh.rows[r + dr];
            const km = veh.kms[c + dc];
            if (row && km != null) row.prices[km] = F.parseNumber(cell.trim());
          }));
        }, { structural: true });
        toast("Preise eingefügt");
      });
    }
    return h("div", { class: "field", dataset: { field: `${fieldPrefix}.prices` } },
      h("span", { class: "field-label", text: "Preise CHF/Monat exkl. MwSt" }),
      h("div", { class: "grid-wrap" }, table),
      h("span", { class: "field-hint", text: "Tipp: Preise aus Excel oder Google Sheets markieren, kopieren und ins erste Feld einfügen." }));
  }

  // ---- Contract

  function contractSections(doc) {
    const c = doc.contract;
    const d = state.settings.defaults;
    const startLabel = { new: "Geplanter Abobeginn", adjustment: "Mindestlaufzeit bis", takeover: "Änderungsdatum" }[c.kind];
    return [
      section("Vertrag", [
        segmented("Art", [["new", "Neuer Vertrag"], ["adjustment", "Anpassung"], ["takeover", "Übernahme"]], c.kind, (v) => update((x) => (x.contract.kind = v), { structural: true }), {
          hint: { new: "Auto-Abo Vertrag mit neuer Vertragsnummer.", adjustment: "Bestehender Vertrag wird mit neuen Konditionen neu ausgestellt.", takeover: "Firma übernimmt bestehende Abos («Vertragsanpassung»)." }[c.kind],
        }),
        h("div", { class: "row" },
          c.kind !== "takeover" ? text("Vertragsnummer", c.number, (v) => update((x) => (x.contract.number = v)), { field: "contract.number", attrs: { inputmode: "numeric" } }) : text("Fahrzeug-ID(s)", c.vehicleIds, (v) => update((x) => (x.contract.vehicleIds = v)), { hint: "Mehrere mit Komma trennen." }),
          dateField("Datum", doc.date, (v) => update((x) => (x.date = v)), { field: "date", hint: "Steht bei der CARIFY-Unterschrift." })),
        segmented("Sprache", LANG_OPTIONS, doc.lang, (v) => update((x) => (x.lang = v), { structural: true })),
        h("div", { class: "row" },
          select("Ansprechpartner/in", teamOptions(doc), doc.ownerId, (v) => update((x) => (x.ownerId = v)), { hint: "Für den E-Mail-Text." }),
          text("Unterzeichnet für CARIFY (optional)", c.signatory, (v) => update((x) => (x.contract.signatory = v)))),
      ], { id: "sec-contract" }),
      section("Abo-Nehmer", customerFields(doc, { contactFirst: false }), { id: "sec-customer" }),
      section("Konditionen", [
        h("div", { class: "row" },
          dateField(startLabel, c.start, (v) => update((x) => (x.contract.start = v)), { field: "contract.start" }),
          h("div", { class: "field" }, h("span", { class: "field-label", text: "Anzeige" }), checkbox("Nur Monat und Jahr", c.startMonthOnly, (v) => update((x) => (x.contract.startMonthOnly = v))))),
        h("div", { class: "row" },
          withList(numberOrText("KM-Package pro Monat", c.km, (v) => update((x) => (x.contract.km = v)), { field: "contract.km" }), d.kmPackages.map(String)),
          withList(numberOrText("Mindestlaufzeit (Monate)", c.months, (v) => update((x) => (x.contract.months = v)), { field: "contract.months", hint: "Zahl oder Text, z. B. «12 + Verlängerung»" }), d.terms.map(String))),
        h("div", { class: "row" },
          withList(text("Insurance-Package", c.insurance, (v) => update((x) => (x.contract.insurance = v))), d.insurancePackages),
          number("Versicherungs-Upgrade (CHF/Monat)", c.insuranceSurcharge, (v) => update((x) => (x.contract.insuranceSurcharge = v)), { hint: "Nur wenn separat verrechnet." })),
        h("div", { class: "row" },
          withList(text("Package Type", c.packageType, (v) => update((x) => (x.contract.packageType = v)), { field: "contract.packageType" }), d.packageTypes),
          number("Package-Aufpreis (CHF/Monat)", c.packageSurcharge, (v) => update((x) => (x.contract.packageSurcharge = v)))),
        segmented("Preise", [["excl", "exkl. MwSt"], ["incl", "inkl. MwSt"]], c.vatMode, (v) => update((x) => M.setContractVat(x, v, Number(d.vatRate) || 0), { structural: true }), {
          hint: `Beim Umschalten rechnet die App alle Beträge um (× bzw. ÷ ${F.decimal(1 + (Number(d.vatRate) || 0) / 100)}).`,
        }),
        h("div", { class: "row" },
          numberOrText("Kündigungsfrist (Tage)", c.noticePeriod, (v) => update((x) => (x.contract.noticePeriod = v)), { hint: "Zahl = Tage, wird übersetzt" }),
          number("Anzahlung (CHF, optional)", c.downPayment, (v) => update((x) => (x.contract.downPayment = v)))),
        c.kind !== "takeover" ? text("Fahrzeug-ID(s) (optional)", c.vehicleIds, (v) => update((x) => (x.contract.vehicleIds = v))) : null,
      ], { id: "sec-terms" }),
      section("Fahrzeuge & Aborate", contractItems(doc), { id: "sec-items", sub: `${c.items.reduce((n, it) => n + (Number(it.qty) || 1), 0)} Fahrzeug(e)` }),
    ];
  }

  function contractItems(doc) {
    const c = doc.contract;
    const rows = c.items.map((it, i) => h("div", { class: "card" },
      h("div", { class: "card-head" },
        h("span", { class: "card-title", text: it.model.trim() || `Modell ${i + 1}` }),
        h("div", { class: "card-tools" }, c.items.length > 1 ? iconButton("Entfernen", "✕", () => update((x) => x.contract.items.splice(i, 1), { structural: true }), "btn-danger") : null)),
      h("div", { class: "item-row" },
        number("Anzahl", it.qty, (v) => update((x) => (x.contract.items[i].qty = Math.max(1, Math.round(v || 1))))),
        text("Fahrzeugmodell", it.model, (v) => update((x) => (x.contract.items[i].model = v)), { field: `items.${i}.model`, attrs: { placeholder: "MARKE Modell - Automatik & Benzin" } }),
        h("span")),
      h("div", { class: "row" },
        number("Aborate je Fahrzeug (CHF/Monat)", it.rate, (v) => update((x) => (x.contract.items[i].rate = v)), { field: `items.${i}.rate` }),
        number("Mehrkilometer (CHF/km)", it.extraKmRate, (v) => update((x) => (x.contract.items[i].extraKmRate = v)), { field: `items.${i}.extraKmRate`, attrs: { placeholder: "0.50" } })),
      h("div", { class: "row" },
        dateField("Abobeginn (falls abweichend)", it.start, (v) => update((x) => (x.contract.items[i].start = v)), { hint: "Leer = wie oben." }),
        field("Fix / Flex", planSelect(it.plan, (v) => update((x) => (x.contract.items[i].plan = v)), "Fix oder Flex")))));
    return [
      ...rows,
      h("p", { class: "field-hint", text: "Ein Eintrag pro Modell. Gleiche Modelle mit «Anzahl» zusammenfassen (erscheint als «2x …»)." }),
      button("＋ Weiteres Modell", () => update((x) => x.contract.items.push(M.newContractItem(state.settings)), { structural: true }), "add-row btn-sm"),
    ];
  }

  // ---------------------------------------------------------------------------
  // Drafts dialog
  // ---------------------------------------------------------------------------

  function renderDrafts() {
    const q = $("#drafts-search").value.trim().toLowerCase();
    const list = $("#draft-list");
    const docs = [...state.docs].sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));
    const filtered = docs.filter((d) => !q || [docTitle(d), d.contact.lastName, d.contact.firstName, d.contract?.number].join(" ").toLowerCase().includes(q));
    $("#drafts-count").textContent = String(state.docs.length);
    list.replaceChildren(...filtered.map((d) => {
      const open = h("button", { type: "button", class: "draft-open" },
        h("strong", { text: docTitle(d) }),
        h("span", { text: `${F.date(d.date)} · ${M.fileName(d, state.settings)}` }));
      open.addEventListener("click", () => {
        openDoc(d.id);
        $("#drafts-dialog").close();
      });
      return h("li", { class: `draft ${d.id === state.doc?.id ? "is-current" : ""}` },
        open,
        h("div", { class: "draft-tools" },
          iconButton("Duplizieren", "⧉", () => {
            addDoc(M.duplicateDocument(d, today()));
            renderDrafts();
            toast("Kopie erstellt");
          }),
          iconButton("Löschen", "✕", () => {
            if (confirm(`«${docTitle(d)}» löschen?`)) deleteDoc(d.id);
          }, "btn-danger")));
    }));
    if (!filtered.length) list.replaceChildren(h("li", { class: "empty", text: q ? "Nichts gefunden." : "Noch keine Entwürfe." }));
  }

  // ---------------------------------------------------------------------------
  // Contract from offer
  // ---------------------------------------------------------------------------

  function openContractDialog() {
    const offer = state.doc;
    const options = M.offerOptions(offer);
    const box = $("#contract-options");
    const create = $("#contract-create");
    create.disabled = true;
    if (!options.length) {
      box.replaceChildren(h("p", { class: "empty", text: "Die Offerte hat noch keine Preise." }));
    } else {
      const groups = new Map();
      for (const o of options) {
        if (!groups.has(o.vehicleId)) groups.set(o.vehicleId, []);
        groups.get(o.vehicleId).push(o);
      }
      box.replaceChildren(...[...groups.values()].map((opts) => h("div", { class: "option-group" },
        h("h3", { text: opts[0].model || "Fahrzeug" }),
        opts.map((o) => {
          const input = h("input", { type: "checkbox", value: o.key });
          input.addEventListener("change", () => {
            create.disabled = !box.querySelector("input:checked");
          });
          return h("label", { class: "check" }, input, h("span", { text: `${o.months} Monate · ${F.number(o.km)} km/Monat · ${F.chf(o.price)}${o.insurance != null ? ` (Vers. +${o.insurance})` : ""}` }));
        }))));
    }
    $("#contract-dialog").showModal();
  }

  function createContractFromDialog() {
    const keys = [...$("#contract-options").querySelectorAll("input:checked")].map((i) => i.value);
    const doc = M.contractFromOffer(state.doc, keys, state.settings, today());
    const mismatch = doc.contractMismatch;
    delete doc.contractMismatch;
    $("#contract-dialog").close();
    addDoc(doc);
    toast(mismatch ? "Vertrag erstellt – Laufzeit/KM unterscheiden sich, bitte prüfen." : "Vertrag erstellt – Vertragsnummer und Abobeginn ergänzen.");
  }

  // ---------------------------------------------------------------------------
  // E-mail
  // ---------------------------------------------------------------------------

  function openEmailDialog() {
    const isOffer = state.doc.type === "offer";
    $("#email-template-field").hidden = !isOffer;
    if (!isOffer) $("#email-template").value = "send";
    fillEmail();
    $("#email-dialog").showModal();
  }

  function fillEmail() {
    const mail = M.emailText(state.doc, state.settings, $("#email-template").value);
    $("#email-subject").value = mail.subject;
    $("#email-body").value = mail.body;
    updateMailto();
  }

  function updateMailto() {
    const to = state.doc.contact.email.trim();
    const href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent($("#email-subject").value)}&body=${encodeURIComponent($("#email-body").value)}`;
    $("#email-open").href = href;
  }

  async function copyEmail() {
    const textValue = `${$("#email-subject").value}\n\n${$("#email-body").value}`;
    try {
      await navigator.clipboard.writeText(textValue);
      toast("Text kopiert");
    } catch {
      $("#email-body").select();
      toast("Kopieren nicht erlaubt – Text ist markiert (Ctrl/Cmd + C).");
    }
  }

  // ---------------------------------------------------------------------------
  // Print / PDF
  // ---------------------------------------------------------------------------

  let titleBeforePrint = document.title;

  async function printDoc() {
    clearTimeout(previewTimer);
    await renderPreview();
    window.print();
  }

  function beforePrint() {
    titleBeforePrint = document.title;
    // Chrome and Edge use the document title as the default PDF file name.
    if (state.doc) document.title = M.fileName(state.doc, state.settings);
  }

  function afterPrint() {
    document.title = titleBeforePrint;
  }

  // ---------------------------------------------------------------------------
  // Import / export
  // ---------------------------------------------------------------------------

  function download(name, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  let fileHandler = null;
  function pickFile(handler) {
    fileHandler = handler;
    const input = $("#file-input");
    input.value = "";
    input.click();
  }

  async function onFilePicked() {
    const file = $("#file-input").files?.[0];
    if (!file || !fileHandler) return;
    try {
      const data = JSON.parse(await file.text());
      fileHandler(data);
    } catch (err) {
      toast(err instanceof SyntaxError ? "Die Datei ist kein gültiges JSON." : err.message || "Import fehlgeschlagen.");
    }
  }

  function importDesign(data) {
    const merged = M.mergeDesign(state.settings, data);
    if (!store.set(KEYS.settings, merged)) return;
    state.settings = merged;
    renderEditor();
    schedulePreview(0);
    if ($("#settings-dialog").open) renderSettings();
    toast("Design importiert – Team, Katalog und Texte bleiben unverändert.");
  }

  function exportDesign() {
    download(`carify-design-${today()}.json`, M.designPackage(state.settings));
    toast("Design exportiert – nur intern teilen, nicht ins Repo.");
  }

  function importSettings(data) {
    if (M.isPricingPackage(data)) {
      importPricing(data);
      return;
    }
    if (M.isDesignPackage(data)) {
      importDesign(data);
      return;
    }
    const merged = M.mergeSettings(data);
    const hadData = state.settings.company.street || state.settings.team.length;
    if (hadData && !confirm("Bestehende Einstellungen in diesem Browser ersetzen?")) return;
    // Store first: if the browser storage is full the old settings stay (the toast says why).
    if (!store.set(KEYS.settings, merged)) return;
    state.settings = merged;
    if (!state.settings.team.some((m) => m.id === state.me)) state.me = "";
    assignMissingOwners();
    renderEditor();
    schedulePreview(0);
    updateBanner();
    if ($("#settings-dialog").open) renderSettings();
    if (estimateOpen()) renderEstimate({ keepScroll: true });
    toast(`Einstellungen importiert${merged.label ? `: ${merged.label}` : ""}`);
  }

  // Calculation file of the Preisschätzung ("carify-preisschaetzung/1"): checked strictly, replaces
  // settings.pricing only (no confirm – team, texts and catalog stay).
  function importPricing(data) {
    const result = M.mergePricing(state.settings, data, today());
    if (!result.ok) {
      toast(result.error);
      return;
    }
    if (!store.set(KEYS.settings, result.settings)) return;
    state.settings = result.settings;
    if ($("#settings-dialog").open) renderSettings();
    if (estimateOpen()) renderEstimate({ keepScroll: true });
    toast(`Kalkulation «${result.settings.pricing.label}» übernommen (${result.count} Werte) ✓`);
  }

  function exportPricing() {
    download(`carify-preisschaetzung-${today()}.json`, M.pricingPackage(state.settings));
    toast(state.settings.pricing.example ? "Beispielwerte exportiert – nur als Vorlage, keine echten Zahlen." : "Kalkulation exportiert – nur intern teilen, nicht ins Repo.");
  }

  function exportSettings() {
    download(`carify-einstellungen-${today()}.json`, { ...state.settings, label: state.settings.label || "CARIFY" });
    toast("Einstellungen exportiert – nur intern teilen, nicht ins Repo.");
  }

  function exportDrafts() {
    download(`carify-entwuerfe-${today()}.json`, { schema: "carify-offerten-entwuerfe/1", docs: state.docs });
    toast("Backup exportiert – enthält Kundendaten, nur intern ablegen, nicht ins Repo.");
  }

  function importDrafts(data) {
    if (data?.schema !== "carify-offerten-entwuerfe/1" || !Array.isArray(data.docs)) throw new Error("Das ist kein Entwürfe-Backup.");
    let added = 0;
    const before = state.docs.length;
    for (const raw of data.docs) {
      try {
        const doc = M.normalizeDocument(raw, state.settings);
        if (state.docs.some((d) => d.id === doc.id)) continue;
        state.docs.push(doc);
        added += 1;
      } catch {
        /* skip */
      }
    }
    if (!saveDocs()) {
      state.docs.splice(before);
      return;
    }
    renderDrafts();
    toast(`${added} Entwürfe importiert`);
  }

  // ---------------------------------------------------------------------------
  // Settings dialog
  // ---------------------------------------------------------------------------

  const SETTINGS_TABS = [
    ["company", "Firma"],
    ["team", "Team"],
    ["defaults", "Standards"],
    ["texts", "Texte"],
    ["design", "Design"],
    ["catalog", "Fahrzeugkatalog"],
    ["pricing", "Preisschätzung"],
    ["data", "Daten & Import"],
  ];
  let settingsTab = "company";
  let textsLang = "de";

  function openSettings(tab) {
    if (tab) settingsTab = tab;
    renderSettings();
    if (!$("#settings-dialog").open) $("#settings-dialog").showModal();
  }

  function renderSettings() {
    const dialog = $("#settings-dialog");
    const focus = focusKey(dialog);
    const nav = $("#settings-tabs");
    nav.replaceChildren(...SETTINGS_TABS.map(([id, label]) => {
      const btn = h("button", { type: "button", role: "tab", "aria-selected": id === settingsTab ? "true" : "false", text: label, dataset: { key: `settings-tab-${id}` } });
      btn.addEventListener("click", () => {
        settingsTab = id;
        renderSettings();
      });
      return btn;
    }));
    const body = $("#settings-body");
    const scroll = body.scrollTop;
    const openState = new Map([...body.querySelectorAll("details.section[id]")].map((d) => [d.id, d.open]));
    fieldCounter = 1000;
    const builders = { company: settingsCompany, team: settingsTeam, defaults: settingsDefaults, texts: settingsTexts, design: settingsDesign, catalog: settingsCatalog, pricing: settingsPricing, data: settingsData };
    body.replaceChildren(...builders[settingsTab]());
    // Keep the sections that were open (the structure of a tab is stable, so the index is an id).
    body.querySelectorAll("details.section").forEach((d, i) => {
      d.id ||= `set-${settingsTab}-${textsLang}-${i}`;
      if (openState.has(d.id)) d.open = openState.get(d.id);
    });
    body.scrollTop = scroll;
    restoreFocus(dialog, focus);
  }

  const set = (mutate, opts) => updateSettings(mutate, opts);

  function settingsCompany() {
    const c = state.settings.company;
    return [
      h("p", { class: "lead", text: "Erscheint im Vertrag (Parteien und Fusszeile). Bleibt nur in diesem Browser gespeichert." }),
      h("div", { class: "row" },
        text("Name (kurz)", c.name, (v) => set((s) => (s.company.name = v))),
        text("Rechtlicher Name", c.legalName, (v) => set((s) => (s.company.legalName = v)), { hint: "z. B. «… AG»" })),
      text("Strasse, Nr.", c.street, (v) => set((s) => (s.company.street = v))),
      h("div", { class: "row row-zip" }, text("PLZ", c.zip, (v) => set((s) => (s.company.zip = v))), text("Ort", c.city, (v) => set((s) => (s.company.city = v)))),
      h("div", { class: "row" }, text("Land", c.country, (v) => set((s) => (s.company.country = v))), text("Website", c.web, (v) => set((s) => (s.company.web = v)))),
    ];
  }

  function settingsTeam() {
    const team = state.settings.team;
    const cards = team.map((m, i) => h("div", { class: "card" },
      h("div", { class: "card-head" },
        h("span", { class: "card-title", text: m.name || `Person ${i + 1}` }),
        h("div", { class: "card-tools" },
          checkbox("Das bin ich", state.me === m.id, (v) => {
            state.me = v ? m.id : "";
            store.set(KEYS.me, state.me);
            renderSettings();
          }),
          iconButton("Entfernen", "✕", () => confirm(`${m.name || "Person"} entfernen?`) && set((s) => s.team.splice(i, 1), { settings: true, editor: true }), "btn-danger"))),
      h("div", { class: "row" },
        text("Name", m.name, (v) => set((s) => (s.team[i].name = v))),
        text("Funktion", m.role, (v) => set((s) => (s.team[i].role = v)), { attrs: { placeholder: "Key Account Manager/in" } })),
      h("div", { class: "row" },
        text("Telefon", m.phone, (v) => set((s) => (s.team[i].phone = v)), { attrs: { type: "tel" } }),
        text("E-Mail", m.email, (v) => set((s) => (s.team[i].email = v)), { attrs: { type: "email" } }))));
    return [
      h("p", { class: "lead", text: "Wer Offerten verschickt. Name, Funktion und Kontakt stehen im Begleitbrief. «Das bin ich» gilt nur in diesem Browser." }),
      ...cards,
      button("＋ Person hinzufügen", () => {
        set((s) => s.team.push({ id: M.uid("team"), name: "", role: "", phone: "", email: "" }), { settings: true });
        assignMissingOwners();
        renderEditor();
      }, "add-row btn-sm", "team-add"),
    ];
  }

  const listToNumbers = (v) => v.split(/[,;\s]+/).map((x) => F.parseNumber(x)).filter((n) => n && n > 0);
  const listToStrings = (v) => v.split(",").map((x) => x.trim()).filter(Boolean);

  function settingsDefaults() {
    const d = state.settings.defaults;
    return [
      h("p", { class: "lead", text: "Startwerte für neue Dokumente. Bestehende Entwürfe ändern sich nicht." }),
      text("KM-Pakete (km/Monat, mit Komma)", d.kmPackages.join(", "), (v) => set((s) => (s.defaults.kmPackages = listToNumbers(v)))),
      text("Mindestlaufzeiten (Monate, mit Komma)", d.terms.join(", "), (v) => set((s) => (s.defaults.terms = listToNumbers(v)))),
      h("div", { class: "row" },
        number("MwSt-Satz (%)", d.vatRate, (v) => set((s) => (s.defaults.vatRate = v ?? 0))),
        number("Gültigkeit Offerte (Tage)", d.offerValidityDays, (v) => set((s) => (s.defaults.offerValidityDays = v ?? 0)))),
      h("div", { class: "row" },
        select("Preise in Offerten", [["excl", "exkl. MwSt"], ["incl", "inkl. MwSt"], ["both", "beides"]], d.vatMode, (v) => set((s) => (s.defaults.vatMode = v))),
        select("Versicherungs-Aufpreis", [["none", "nicht zeigen"], ["column", "als Spalte"], ["note", "beim Fahrzeug"]], d.insuranceDisplay, (v) => set((s) => (s.defaults.insuranceDisplay = v)))),
      checkbox("Offerten als «indikativ» bezeichnen", d.offerIndicative, (v) => set((s) => (s.defaults.offerIndicative = v))),
      h("div", { class: "row" },
        number("Mehrkilometer (CHF/km)", d.extraKmRate, (v) => set((s) => (s.defaults.extraKmRate = v))),
        numberOrText("Kündigungsfrist (Tage)", d.noticePeriod, (v) => set((s) => (s.defaults.noticePeriod = v)))),
      text("Insurance-Packages (mit Komma)", d.insurancePackages.join(", "), (v) => set((s) => (s.defaults.insurancePackages = listToStrings(v)))),
      text("Package Types (mit Komma)", d.packageTypes.join(", "), (v) => set((s) => (s.defaults.packageTypes = listToStrings(v)))),
    ];
  }

  // Labels for the text editor, grouped. Keys not listed here are still kept in the file.
  const TEXT_GROUPS = [
    ["Offerte – Deckblatt", [["coverIntro", "Einleitung", 7], ["coverButton", "Button"], ["coverClaim", "Claim (ohne Deckblatt-Bild)"]]],
    ["Offerte – Begleitbrief", [["letterTitle", "Titel"], ["letterBody", "Brieftext", 10], ["letterContactLabel", "Kontakt-Label"], ["salutationMr", "Anrede Herr"], ["salutationMrs", "Anrede Frau"], ["salutationNone", "Anrede ohne Person"], ["vehicleSingular", "«zum gewünschten Fahrzeug»"], ["vehiclePlural", "«zu den gewünschten Fahrzeugen»"]]],
    ["Offerte – Warum Auto-Abo", [["whyTitle", "Titel"], ["whyLead", "Text im orangen Kasten", 4]]],
    ["Offerte – Preistabelle", [["pricesTitle", "Titel (für Inhaltsliste)"], ["colVehicle", "Spalte Fahrzeug"], ["colTerm", "Spalte Laufzeit"], ["colKm", "Spalte KM"], ["colPrice", "Spalte Preis"], ["colPriceExcl", "Spalte Preis exkl."], ["colPriceIncl", "Spalte Preis inkl."], ["colInsurance", "Spalte Versicherung"], ["insuranceUpgradeNote", "Hinweis Versicherungs-Upgrade beim Fahrzeug"], ["insuranceUpgradeTerm", "… je Laufzeit (wenn unterschiedlich)"], ["privateSurchargeNote", "Hinweis Privatbuchung"], ["validityNote", "Gültigkeit & Reservation", 3], ["indicativeWord", "Wort «indikative»"], ["vatExcl", "Hinweis exkl. MwSt"], ["vatIncl", "Hinweis inkl. MwSt"], ["vatBoth", "Hinweis exkl. & inkl."], ["footnoteTerm", "Fussnote *"], ["footnoteKm", "Fussnote **"], ["bestPriceTitle", "Bestpreis-Band: Titel (leer = kein Band)"], ["bestPriceText", "Bestpreis-Band: Text", 3], ["footerClaim", "Fussband: Claim"]]],
    ["Vertrag", [["contractTitle", "Titel"], ["contractNumberLabel", "«Vertrag Nr.»"], ["contractAdjustmentSuffix", "Zusatz bei Anpassung"], ["contractTakeoverSubtitle", "Untertitel Übernahme"], ["contractBetween", "«zwischen»"], ["contractCarifyAlias", "Rolle CARIFY"], ["contractCustomerLabel", "Label Kunde", 2], ["contractCustomerNote", "Hinweis beim Kunden (z. B. ID-Kopie)"], ["contractCustomerAlias", "Rolle Kunde"], ["contractVehiclesIntro", "Einleitung (neu)"], ["contractVehiclesIntroAdjustment", "Einleitung (Anpassung)"], ["contractVehiclesIntroTakeover", "Einleitung (Übernahme)"], ["contractFieldModel", "Feld Fahrzeugmodell"], ["contractFieldStart", "Feld Abobeginn"], ["contractFieldStartAdjustment", "Feld Datum (Anpassung)"], ["contractFieldStartTakeover", "Feld Datum (Übernahme)"], ["contractFieldVehicleId", "Feld Fahrzeug-ID"], ["contractFieldKm", "Feld KM-Package"], ["contractFieldTerm", "Feld Mindestlaufzeit"], ["contractFieldInsurance", "Feld Insurance"], ["contractFieldPackage", "Feld Package Type"], ["contractReplacement", "Ersatzlösung", 2], ["contractRateTitle", "Titel Aborate"], ["contractRateText", "Text Aborate", 7], ["contractRateOne", "Satz: 1 Fahrzeug"], ["contractRateEach", "Satz: je Fahrzeug"], ["contractRateGroups", "Satz: mehrere Modelle"], ["contractRateFor", "Teil: Betrag für Modell"], ["contractSurchargeText", "Satz: Aufpreise"], ["contractSurchargeInsurance", "Teil: Versicherungs-Upgrade"], ["contractSurchargePackage", "Teil: Package-Aufpreis"], ["contractDownPaymentText", "Satz: Anzahlung", 2], ["contractExtraKmOne", "Satz: Mehrkilometer"], ["contractExtraKmGroups", "Satz: Mehrkilometer je Modell"], ["contractVatExcl", "«exkl. MwSt»"], ["contractVatIncl", "«inkl. MwSt»"], ["contractEach", "«je» vor KM"], ["listAnd", "« und »"], ["contractSignaturesTitle", "Titel Unterschriften"], ["contractSignCarifyRole", "Unterschrift CARIFY"], ["contractSignCustomer", "Kopf Kunde"], ["contractSignPlaceDate", "Zeile Ort, Datum"], ["contractSignName", "Zeile Name"], ["contractSignSignature", "Zeile Unterschrift"], ["contractSignSignatureNote", "Hinweis Zeichnungsberechtigung"], ["contractFootnote", "Fussnote", 2]]],
    ["E-Mail", [["emailSubjectOffer", "Betreff Offerte"], ["emailOffer", "Text Offerte", 8], ["emailSubjectFollowUp", "Betreff Nachfassen"], ["emailFollowUp", "Text Nachfassen", 8], ["emailSubjectContract", "Betreff Vertrag"], ["emailContract", "Text Vertrag", 8]]],
  ];

  function settingsTexts() {
    const lang = textsLang;
    const t = M.texts(state.settings, lang);
    const setText = (key, value) => set((s) => {
      s.texts[lang] = s.texts[lang] || {};
      s.texts[lang][key] = value;
    });
    const groups = TEXT_GROUPS.map(([title, keys]) => section(title, keys.map(([key, label, rows]) => (rows
      ? textarea(label, t[key], (v) => setText(key, v), { rows })
      : text(label, t[key], (v) => setText(key, v)))), { open: false }));
    const listEditor = (title, key, fields) => section(title, [
      ...(t[key] || []).map((item, i) => h("div", { class: "row" },
        ...fields.map(([f, label]) => text(label, item[f], (v) => set((s) => {
          s.texts[lang] = s.texts[lang] || {};
          const list = M.clone(M.texts(s, lang)[key] || []);
          list[i] = { ...list[i], [f]: v };
          s.texts[lang][key] = list;
        }))))),
      h("div", { class: "card-tools" },
        button("＋ Zeile", () => set((s) => {
          s.texts[lang] = s.texts[lang] || {};
          s.texts[lang][key] = [...M.clone(M.texts(s, lang)[key] || []), Object.fromEntries(fields.map(([f]) => [f, ""]))];
        }, { settings: true }), "btn-sm"),
        button("Letzte entfernen", () => set((s) => {
          s.texts[lang] = s.texts[lang] || {};
          s.texts[lang][key] = M.clone(M.texts(s, lang)[key] || []).slice(0, -1);
        }, { settings: true }), "btn-sm btn-ghost")),
    ], { open: false });
    const chart = t.whyChart || { items: [] };
    const setChart = (fn) => set((s) => {
      s.texts[lang] = s.texts[lang] || {};
      const c = M.clone(M.texts(s, lang).whyChart || { items: [] });
      fn(c);
      s.texts[lang].whyChart = c;
    });
    return [
      h("p", { class: "lead", text: "Platzhalter in {{…}} werden automatisch ersetzt, z. B. {{briefanrede}}, {{firma}}, {{zum_fahrzeug}}, {{gueltig_tage}}, {{gueltig_bis}}, {{ansprechpartner}}. **fett** wird fett. Leerzeile = neuer Absatz, «• » = Aufzählung, {{inhalt}} = Inhaltsliste der Offerte." }),
      segmented("Sprache", LANG_OPTIONS, lang, (v) => {
        textsLang = v;
        renderSettings();
      }),
      ...groups,
      listEditor("Offerte – Inklusivleistungen (Warum-Seite)", "included", [["title", "Titel"], ["text", "Text"]]),
      listEditor("Offerte – Vorteile (Warum-Seite)", "usps", [["title", "Titel"], ["text", "Text"]]),
      section("Offerte – Zusatzoptionen (optionale Seite)", [
        text("Titel der Seite", t.optionsTitle, (v) => setText("optionsTitle", v)),
        textarea("Einleitung", t.optionsIntro, (v) => setText("optionsIntro", v), { rows: 3 }),
        ...(t.options || []).map((opt, i) => {
          const setOpt = (f, v) => set((s) => {
            s.texts[lang] = s.texts[lang] || {};
            const list = M.clone(M.texts(s, lang).options || []);
            list[i] = { ...list[i], [f]: v };
            s.texts[lang].options = list;
          });
          return h("div", { class: "card" },
            h("div", { class: "row" }, text("Option", opt.title, (v) => setOpt("title", v)), text("Preiszeile", opt.price, (v) => setOpt("price", v))),
            textarea("Text", opt.text, (v) => setOpt("text", v), { rows: 3 }),
            textarea("Aufzählung (eine Zeile pro Punkt)", (opt.bullets || []).join("\n"), (v) => setOpt("bullets", v.split("\n").map((x) => x.trim()).filter(Boolean)), { rows: 3 }),
            button("Option entfernen", () => set((s) => {
              s.texts[lang] = s.texts[lang] || {};
              s.texts[lang].options = M.clone(M.texts(s, lang).options || []).filter((_, j) => j !== i);
            }, { settings: true }), "btn-sm btn-ghost btn-danger"));
        }),
        button("＋ Option", () => set((s) => {
          s.texts[lang] = s.texts[lang] || {};
          s.texts[lang].options = [...M.clone(M.texts(s, lang).options || []), { title: "", price: "", text: "", bullets: [] }];
        }, { settings: true }), "add-row btn-sm"),
      ], { open: false }),
      section("Offerte – Grafik Kosten vs. Bindung", [
        h("div", { class: "row" },
          text("Achse Y", chart.yAxis, (v) => setChart((c) => (c.yAxis = v))),
          text("Achse X", chart.xAxis, (v) => setChart((c) => (c.xAxis = v)))),
        ...(chart.items || []).map((it, i) => h("div", { class: "row" },
          text(`Punkt ${i + 1}`, it.label, (v) => setChart((c) => (c.items[i].label = v))),
          text("Dauer", it.range, (v) => setChart((c) => (c.items[i].range = v))))),
        h("p", { class: "field-hint", text: "Der Punkt mit «Abo» im Namen wird orange hervorgehoben." }),
      ], { open: false }),
    ];
  }

  // Images are downscaled in the browser and stored as data URLs.
  function readImage(file, maxWidth, keepAlpha) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) {
        reject(new Error("Bitte ein PNG, JPG, WebP oder SVG wählen."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Bild konnte nicht gelesen werden."));
      reader.onload = () => {
        const dataUrl = String(reader.result);
        if (file.type === "image/svg+xml") {
          resolve(dataUrl);
          return;
        }
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxWidth / img.naturalWidth);
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(img.naturalWidth * scale);
          canvas.height = Math.round(img.naturalHeight * scale);
          const g = canvas.getContext("2d");
          if (!keepAlpha) {
            // the pages are white, so a white background looks the same and JPEG stays small
            g.fillStyle = "#ffffff";
            g.fillRect(0, 0, canvas.width, canvas.height);
          }
          g.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(keepAlpha ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.86));
        };
        img.onerror = () => reject(new Error("Bild konnte nicht geladen werden."));
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  function imageField(label, hint, value, onChange, opts) {
    const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/svg+xml", hidden: true });
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        onChange(await readImage(file, opts?.maxWidth || 1600, opts?.alpha));
      } catch (err) {
        toast(err.message);
      }
    });
    const pick = button(value ? "Ersetzen" : "Bild wählen", () => input.click(), "btn-sm");
    const remove = value ? button("Entfernen", () => onChange(""), "btn-sm btn-ghost") : null;
    return h("div", { class: "field" },
      h("span", { class: "field-label", text: label }),
      h("div", { class: "image-field" },
        h("div", { class: "image-thumb" }, value ? h("img", { src: value, alt: "" }) : "kein Bild"),
        h("div", {}, h("div", { class: "image-actions" }, pick, remove, input), h("span", { class: "field-hint", text: hint }))));
  }

  function settingsDesign() {
    const b = state.settings.branding;
    const badgeTypes = [["swiss", "Swiss made"], ["seal", "Siegel"], ["rating", "Bewertung"]];
    return [
      h("p", { class: "lead", text: "Farben und Schrift sind fix im CARIFY-Design. Hier kommen Logo, Bilder und Vertrauenselemente dazu." }),
      imageField("Logo", "Schwarzes CARIFY-Logo, transparent (PNG oder SVG). Ohne Logo wird der Schriftzug gesetzt.", b.logo, (v) => set((s) => (s.branding.logo = v), { settings: true }), { maxWidth: 1200, alpha: true }),
      imageField("Bild Deckblatt", "z. B. die App-Screens aus Canva als PNG. Ohne Bild: orange Grafik.", b.coverImage, (v) => set((s) => (s.branding.coverImage = v), { settings: true }), { maxWidth: 1600, alpha: false }),
      select("Deckblatt-Layout", [["bottom", "Bild unten"], ["page", "Wie Canva-Vorlage (Bild als Ebene)"]], b.coverLayout, (v) => set((s) => (s.branding.coverLayout = v))),
      imageField("Grafik «Kosten vs. Bindung»", "Original-Grafik aus der Vorlage. Ohne Bild wird die Grafik gezeichnet.", b.chartImage, (v) => set((s) => (s.branding.chartImage = v), { settings: true }), { maxWidth: 1400, alpha: true }),
      imageField("Bild «Warum Auto-Abo»", "z. B. Auto mit Inklusivleistungen. Ohne Bild: Icons.", b.whyImage, (v) => set((s) => (s.branding.whyImage = v), { settings: true }), { maxWidth: 1400, alpha: false }),
      text("Referenzen im Fussband (mit Komma)", b.references.join(", "), (v) => set((s) => (s.branding.references = listToStrings(v))), { hint: "Nur wenn keine Referenz-Logos hochgeladen sind." }),
      h("div", { class: "field" },
        h("span", { class: "field-label", text: "Referenz-Logos (weiss, transparent)" }),
        h("div", { class: "image-actions" },
          ...b.referenceLogos.map((src, i) => h("span", { class: "image-thumb" }, h("img", { src, alt: "" }), iconButton("Entfernen", "✕", () => set((s) => s.branding.referenceLogos.splice(i, 1), { settings: true })))),
          imageField("", "", "", (v) => v && set((s) => s.branding.referenceLogos.push(v), { settings: true }), { maxWidth: 600, alpha: true }))),
      h("h3", { text: "Vertrauens-Badges" }),
      ...b.badges.map((badge, i) => h("div", { class: "row row-3" },
        select("Typ", badgeTypes, badge.type, (v) => set((s) => (s.branding.badges[i].type = v))),
        text("Text", badge.label, (v) => set((s) => (s.branding.badges[i].label = v))),
        imageField("Bild (optional)", "ersetzt die gezeichnete Variante", badge.image || "", (v) => set((s) => (s.branding.badges[i].image = v), { settings: true }), { maxWidth: 800, alpha: true }),
        h("div", { class: "item-row" }, text("Wert", badge.value || "", (v) => set((s) => (s.branding.badges[i].value = v)), { hint: "nur Bewertung" }), h("span"), iconButton("Entfernen", "✕", () => set((s) => s.branding.badges.splice(i, 1), { settings: true }), "btn-danger")))),
      button("＋ Badge", () => set((s) => s.branding.badges.push({ type: "swiss", label: "", value: "" }), { settings: true }), "add-row btn-sm"),
    ];
  }

  function settingsCatalog() {
    const catalog = state.settings.catalog;
    // Shown alphabetically; i is the position in the stored list.
    const cards = M.sortedCatalog(catalog).map(({ v, index: i }, pos) => vehicleCard(v, pos, catalog.length, (fn, opts) => set((s) => fn(s.catalog[i], s), opts?.structural ? { settings: true } : undefined), {
      remove: () => set((s) => s.catalog.splice(i, 1), { settings: true, editor: true }),
    }, `catalog.${i}`));
    return [
      h("p", { class: "lead", text: "Fahrzeuge mit Preisen für die schnelle Auswahl in Offerten. Tipp: In einer Offerte beim Fahrzeug auf ☆ klicken, um es hier zu speichern." }),
      ...(cards.length ? cards : [h("p", { class: "empty", text: "Noch keine Fahrzeuge im Katalog." })]),
      button("＋ Fahrzeug", () => set((s) => s.catalog.push(Object.assign(M.newVehicle(s), { id: M.uid("cat") })), { settings: true, editor: true }), "add-row btn-sm"),
    ];
  }

  // ---- Preisschätzung: the calculation (margins, dealer costs, insurance, value curve)

  const pathGet = (obj, path) => path.split(".").reduce((o, key) => (o == null ? undefined : o[key]), obj);

  function pathSet(obj, path, value) {
    const keys = path.split(".");
    const last = keys.pop();
    keys.reduce((o, key) => o[key], obj)[last] = value;
  }

  // One edit of the calculation. normalizeParams is tolerant and puts the public example value back
  // for anything invalid, so an edit is only kept if it comes back unchanged (check). Otherwise the
  // stored values stay and the field shows as invalid until it loses focus.
  function editPricing(mutate, check) {
    const draft = M.clone(state.settings.pricing);
    mutate(draft);
    const next = P.normalizeParams(draft);
    if (!check(next)) return false;
    set((s) => {
      s.pricing = next;
    });
    return true;
  }

  // Number input for a calculation value: invalid input is marked and not stored; when the field
  // loses focus it shows the stored value again (silently).
  function pricingInput(value, onValue, read, attrs) {
    const input = numberInput(value, (v) => {
      const ok = v !== null && onValue(v);
      input.classList.toggle("is-invalid", !ok);
    }, attrs);
    input.addEventListener("change", () => {
      if (!input.classList.contains("is-invalid")) return;
      const stored = read();
      input.value = stored == null ? "" : String(stored);
      input.classList.remove("is-invalid");
    });
    return input;
  }

  function pricingNumber(label, path, opts) {
    const read = () => pathGet(state.settings.pricing, path);
    const input = pricingInput(read(), (v) => editPricing((d) => pathSet(d, path, v), (n) => pathGet(n, path) === v), read, opts?.attrs);
    return field(label, input, opts);
  }

  // "1, 3, 6, 12" → [1, 3, 6, 12]; null when an entry is not a number.
  function numberList(raw) {
    const items = raw.split(/[,;\s]+/).filter(Boolean).map((x) => F.parseNumber(x));
    return items.length && items.every((n) => n !== null) ? items : null;
  }

  function pricingList(label, path, opts) {
    const read = () => pathGet(state.settings.pricing, path).join(", ");
    const input = textInput(read(), (raw) => {
      const list = numberList(raw);
      const wanted = JSON.stringify(list ? [...new Set(list)].sort((a, b) => a - b) : null);
      const ok = !!list && editPricing((d) => pathSet(d, path, list), (n) => JSON.stringify(pathGet(n, path)) === wanted);
      input.classList.toggle("is-invalid", !ok);
      if (ok) opts?.onSaved?.();
    }, opts?.attrs);
    input.addEventListener("change", () => {
      input.classList.remove("is-invalid");
      input.value = read();
    });
    return field(label, input, opts);
  }

  function settingsPricing() {
    const p = state.settings.pricing;
    const statusLabel = h("strong", { text: `Aktiv: ${p.label}` });
    let stateTag;
    if (p.example) stateTag = h("span", { class: "est-badge", text: "Beispielwerte" });
    else stateTag = h("span", { class: "est-set-date", text: p.importedAt ? `importiert am ${F.date(p.importedAt)}` : "von Hand als geprüft markiert" });

    const labelInput = textInput(p.label, (raw) => {
      const ok = raw.trim() !== "" && editPricing((d) => (d.label = raw), () => true);
      labelInput.classList.toggle("is-invalid", !ok);
      if (ok) statusLabel.textContent = `Aktiv: ${state.settings.pricing.label}`;
    }, { maxlength: "80" });
    labelInput.addEventListener("change", () => {
      labelInput.classList.remove("is-invalid");
      labelInput.value = state.settings.pricing.label;
    });

    const margins = p.margins.map((m) => {
      const read = () => state.settings.pricing.margins.find((x) => x.term === m.term)?.pct;
      const input = pricingInput(m.pct, (v) => editPricing((d) => {
        const entry = d.margins.find((x) => x.term === m.term);
        if (entry) entry.pct = v;
      }, (n) => n.margins.some((x) => x.term === m.term && x.pct === v)), read);
      return field(`${m.term} Mte · Mindestmarge %`, input);
    });

    const kmDefault = select("Standard-km", p.kmOptions.map((k) => [String(k), `${F.number(k)} km/Monat`]), String(p.defaultKm), (v) => {
      editPricing((d) => (d.defaultKm = Number(v)), (n) => n.defaultKm === Number(v));
    });
    const kmSelect = kmDefault.querySelector("select");
    // New km options can move the standard to the nearest option: refresh the choices only.
    const refreshKmSelect = () => {
      const now = state.settings.pricing;
      kmSelect.replaceChildren(...now.kmOptions.map((k) => h("option", { value: String(k), text: `${F.number(k)} km/Monat`, selected: k === now.defaultKm })));
    };

    return [
      h("p", { class: "lead", text: "Rechenwerte der Preisschätzung: Mindestmargen, Kosten des Händlers, Versicherung. Die echten Werte kommen als Datei (intern abgelegt) – nie öffentlich teilen." }),
      h("div", { class: "est-set-status" }, statusLabel, stateTag),
      h("div", { class: "image-actions" },
        button("Kalkulation importieren", () => pickFile(importSettings), "btn-primary btn-sm"),
        button("Kalkulation exportieren", exportPricing, "btn-sm")),
      checkboxWithId("est-set-checked", "Werte sind geprüft (keine Beispielwerte)", !p.example, (v) => set((s) => {
        s.pricing = P.normalizeParams({ ...s.pricing, example: !v });
      }, { settings: true })),
      field("Bezeichnung der Kalkulation", labelInput),
      section("Mindestmarge je Laufzeit", [
        h("div", { class: "est-set-grid" }, margins),
        h("div", { class: "row" },
          pricingNumber("Zuschlag günstige Autos: + %-Punkte", "cheapBonus.addPct"),
          pricingNumber("… für Autos unter CHF", "cheapBonus.belowChf")),
        segmented("Zuschlag gemessen am", [["price", "Preis im Inserat"], ["newPrice", "Neupreis"]], p.cheapBonus.basis, (v) => {
          editPricing((d) => (d.cheapBonus.basis = v), (n) => n.cheapBonus.basis === v);
        }),
        pricingNumber("Zahlungsgebühren % vom Kundenpreis", "paymentFeePct"),
      ]),
      section("Kosten Händler", [
        h("div", { class: "row" },
          pricingNumber("Wertverlust-Abdeckung %", "depreciationCoveragePct", { hint: "100 = ganzer Wertverlust" }),
          pricingNumber("Zins % p.a.", "interestPct", { hint: "auf den Ø Fahrzeugwert" })),
        h("div", { class: "row" },
          pricingNumber("Unterhalt CHF/Mt fix", "maintenance.monthly"),
          pricingNumber("Unterhalt Rp/km", "maintenance.perKmRp", { hint: "in Rappen pro km: 0 oder 0.2–30" })),
        h("div", { class: "row" },
          pricingNumber("+ Rp/km je CHF 10'000 Neupreis", "maintenance.perKmRpPer10k", { hint: "in Rappen: 0 oder 0.05–5" }),
          pricingNumber("Händler-Zuschlag %", "dealerMarkupPct", { hint: "auf alle Kosten, meist 0" })),
        h("div", { class: "row" },
          pricingNumber("Steuer & Vignette CHF/Jahr", "taxes.yearly"),
          pricingNumber("+ CHF/Jahr je PS", "taxes.perPs")),
        h("div", { class: "row" },
          pricingNumber("Einlösung CHF (einmalig)", "oneTime.registration"),
          pricingNumber("Übergabe & Aufbereitung CHF (einmalig)", "oneTime.handover")),
      ]),
      section("Versicherung", [
        h("div", { class: "row" },
          pricingNumber("Grundbetrag CHF/Jahr", "insurance.yearly"),
          pricingNumber("% vom Neupreis pro Jahr", "insurance.pctOfNewPrice")),
      ]),
      section("Profi: Wertverlust-Kurve & Schätzungen", [
        h("p", { class: "field-hint", text: "Log-Restwert nach Alter (Jahre) und km – aus Marktdaten kalibriert. Werte −3 bis 0 (Elektro-Basis −1 bis 1)." }),
        h("div", { class: "est-set-grid" },
          pricingNumber("Basis (base)", "depreciation.base"),
          pricingNumber("1. Jahr (year1)", "depreciation.year1"),
          pricingNumber("2. Jahr (year2)", "depreciation.year2"),
          pricingNumber("je weiteres Jahr (later)", "depreciation.later"),
          pricingNumber("km-Faktor (kmFactor)", "depreciation.kmFactor"),
          pricingNumber("km-Skala (kmScale)", "depreciation.kmScale"),
          pricingNumber("Elektro Basis (evBase)", "depreciation.evBase"),
          pricingNumber("Elektro je Jahr (evPerYear)", "depreciation.evPerYear")),
        h("p", { class: "field-hint", text: "Fehlt Alter oder km, rechnet die App mit «km pro Jahr typisch». Ohne Neupreis schätzt sie ihn aus dem Preis – höchstens bis zu diesen Grenzen." }),
        h("div", { class: "est-set-grid" },
          pricingNumber("km pro Jahr typisch", "kmPerYearTypical"),
          pricingNumber("Neupreis: max. Alter (Jahre)", "newPriceEstimate.maxAge"),
          pricingNumber("Neupreis: max. km", "newPriceEstimate.maxKm"),
          pricingNumber("Neupreis: max. Faktor", "newPriceEstimate.maxFactor")),
      ], { open: false }),
      section("Laufzeiten & km", [
        pricingList("Laufzeiten zur Auswahl (Monate, mit Komma)", "terms", { hint: "Ganze Zahlen 1–120." }),
        pricingList("km-Optionen (km/Monat, mit Komma)", "kmOptions", { hint: "Ganze Zahlen 100–20'000.", onSaved: refreshKmSelect }),
        kmDefault,
        segmented("Rundung Kundenpreis", [[1, "1 CHF"], [5, "5 CHF"], [10, "10 CHF"]], p.roundTo, (v) => {
          editPricing((d) => (d.roundTo = v), (n) => n.roundTo === v);
        }, { hint: "Kundenpreis exkl. MwSt wird auf ein Vielfaches davon aufgerundet." }),
      ]),
    ];
  }

  function settingsData() {
    return [
      h("p", { class: "lead", text: "Alles wird nur in diesem Browser gespeichert – es gibt keinen Server. Für Kolleg:innen die Einstellungen exportieren und intern (z. B. Google Drive) teilen. Nie öffentlich ablegen." }),
      h("h3", { text: "Einstellungen" }),
      h("div", { class: "image-actions" },
        button("Einstellungen importieren", () => pickFile(importSettings), "btn-primary btn-sm"),
        button("Einstellungen exportieren", exportSettings, "btn-sm")),
      h("h3", { text: "Design (Logo, Bilder, Badges)" }),
      h("p", { class: "field-hint", text: "Ein Design-Paket ersetzt nur Logo, Bilder und Badges. Team, Katalog und Texte bleiben." }),
      h("div", { class: "image-actions" },
        button("Design importieren", () => pickFile(importSettings), "btn-sm"),
        button("Design exportieren", exportDesign, "btn-sm")),
      h("h3", { text: "Entwürfe" }),
      h("div", { class: "image-actions" },
        button("Backup exportieren", exportDrafts, "btn-sm"),
        button("Backup importieren", () => pickFile(importDrafts), "btn-sm")),
      h("h3", { text: "Zurücksetzen" }),
      h("div", { class: "image-actions" },
        button("Einstellungen auf Standard zurücksetzen", () => {
          if (!confirm("Alle Einstellungen in diesem Browser löschen? Entwürfe bleiben.")) return;
          state.settings = M.mergeSettings(null);
          saveSettings();
          renderSettings();
          renderEditor();
          schedulePreview(0);
          updateBanner();
        }, "btn-sm btn-danger")),
    ];
  }

  // ---------------------------------------------------------------------------
  // Preisschätzung: listing in → dealer compensation (Händlervergütung) and customer price out
  // ---------------------------------------------------------------------------
  // A page of its own (#estimate-view), not a dialog. While it is shown the workspace is hidden.
  // Its state lives in `est` (localStorage KEYS.estimate) and never in a document: only the transfer
  // into an offer goes through update()/addDoc(). Inputs are uncontrolled: typing re-renders the
  // result column, placeholders and field notes, never the inputs themselves.

  const FUEL_OPTIONS = [["", "–"], ["petrol", "Benzin"], ["diesel", "Diesel"], ["hybrid", "Hybrid"], ["phev", "Plug-in-Hybrid"], ["electric", "Elektro"], ["gas", "Gas"], ["other", "Andere"]];
  const GEARBOX_OPTIONS = [["", "–"], ["automatic", "Automatik"], ["manual", "Manuell"]];
  // Fuel and gearbox as an offer writes them (free text there, see FUELS / GEARBOXES).
  const OFFER_FUEL = { petrol: "Benzin", diesel: "Diesel", electric: "Elektro", hybrid: "Hybrid", phev: "Plug-in-Hybrid", gas: "Erdgas" };
  const OFFER_GEARBOX = { automatic: "Automatik", manual: "Manuell" };
  const EST_FIELDS = ["title", "isNew", "firstReg", "km", "ps", "fuel", "gearbox", "price", "priceVatExcl", "newPrice", "url"];
  // Input ids per field: warnings name a field, the checklist focuses its input.
  const EST_INPUT = { title: "est-f-title", firstReg: "est-f-firstreg", km: "est-f-km", ps: "est-f-ps", fuel: "est-f-fuel", gearbox: "est-f-gearbox", price: "est-f-price", newPrice: "est-f-newprice", url: "est-f-url", dealer: "est-f-dealer" };
  const NOTE_FIELDS = ["firstReg", "km", "ps", "fuel", "price", "newPrice"];
  const FOUND_ORDER = [["title", "Bezeichnung"], ["price", "Preis"], ["firstReg", "Erstzulassung"], ["km", "km"], ["ps", "PS"], ["fuel", "Treibstoff"], ["gearbox", "Getriebe"], ["newPrice", "Neupreis"]];
  const EST_FOOT = "Richtwert: deckt Wertverlust, Zins, Unterhalt, Steuern und Einlösung des Händlers – kostendeckend, liegt bei jungen Autos oft über heutigen Abos. Kundenpreise erreichen genau die Mindestmarge – nicht tiefer offerieren. Händlervergütung vor dem Versand mit dem Händler klären.";
  const MINUS = "−";

  let est = null; // { v, vehicle, kmPerMonth, terms, selectedTerm, dealerRequest, transferKms }
  let lastEstimate = null; // last CarifyPricing.estimate result shown
  let estSaveTimer = 0;
  let estRenderTimer = 0;
  let estLiveTimer = 0;
  let estScrollY = 0; // window scroll of the document view, restored on the way back
  let estTransferOpen = false;
  const noPasteStatus = () => ({ text: "", warn: false, notes: [], link: "" });
  let estPaste = noPasteStatus(); // status under the paste box (this visit only)

  const isInt = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  const intSet = (list, min, max) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter((n) => isInt(n, min, max)))].sort((a, b) => a - b);
  const emptyEstVehicle = () => ({ title: "", isNew: false, firstReg: "", km: null, ps: null, fuel: "", gearbox: "", price: null, priceVatExcl: false, newPrice: null, url: "" });
  // "2021-07" → "07.2021"
  const monthYearText = (ym) => (/^\d{4}-\d{2}$/.test(ym || "") ? `${ym.slice(5, 7)}.${ym.slice(0, 4)}` : "");
  const signed = (n, text) => (n > 0 ? `+${text}` : n < 0 ? `${MINUS}${text}` : text);
  const round1 = (n) => Math.round(n * 10) / 10;

  function estimateOpen() {
    return !$("#estimate-view").hidden;
  }

  function defaultTerms() {
    const terms = intSet(state.settings.defaults.terms, 1, 120);
    return terms.length ? terms : [12];
  }

  // 12 months if offered, else the middle term.
  function middleTerm(terms) {
    return terms.includes(12) ? 12 : terms[Math.floor((terms.length - 1) / 2)];
  }

  // The stored state is untrusted (older versions, other tabs, hand edits): every field is checked.
  function loadEstimate() {
    const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
    const raw = store.get(KEYS.estimate, null);
    const src = isObj(raw) ? raw : {};
    const rv = isObj(src.vehicle) ? src.vehicle : {};
    const inRange = (v, min, max) => (F.isNum(v) && v >= min && v <= max ? v : null);
    const positive = (v, max) => (F.isNum(v) && v > 0 && v <= max ? v : null);
    const vehicle = {
      title: typeof rv.title === "string" ? rv.title.slice(0, 200) : "",
      isNew: rv.isNew === true,
      firstReg: typeof rv.firstReg === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(rv.firstReg) ? rv.firstReg : "",
      km: inRange(rv.km, 0, 1e7),
      ps: positive(rv.ps, 10000),
      fuel: FUEL_OPTIONS.some(([v]) => v && v === rv.fuel) ? rv.fuel : "",
      gearbox: GEARBOX_OPTIONS.some(([v]) => v && v === rv.gearbox) ? rv.gearbox : "",
      price: positive(rv.price, 1e9),
      priceVatExcl: rv.priceVatExcl === true,
      newPrice: positive(rv.newPrice, 1e9),
      url: L.safeUrl(rv.url),
    };
    const kmPerMonth = isInt(src.kmPerMonth, 1, 20000) ? src.kmPerMonth : state.settings.pricing.defaultKm;
    const stored = intSet(src.terms, 1, 120);
    const terms = stored.length ? stored : defaultTerms();
    const selectedTerm = terms.includes(src.selectedTerm) ? src.selectedTerm : middleTerm(terms);
    const dr = src.dealerRequest;
    const dealerRequest = isObj(dr) && terms.includes(dr.term) && F.isNum(dr.dIncl) ? { term: dr.term, dIncl: dr.dIncl } : null;
    const kms = intSet(src.transferKms, 1, 20000);
    return { v: 1, vehicle, kmPerMonth, terms, selectedTerm, dealerRequest, transferKms: kms.length ? kms : [kmPerMonth] };
  }

  function scheduleEstimateSave() {
    clearTimeout(estSaveTimer);
    estSaveTimer = setTimeout(flushEstimateSave, 300);
  }

  function flushEstimateSave() {
    if (!estSaveTimer) return;
    saveEstimateNow();
  }

  function saveEstimateNow() {
    clearTimeout(estSaveTimer);
    estSaveTimer = 0;
    store.set(KEYS.estimate, est);
  }

  function bookmarkletReady() {
    try {
      return localStorage.getItem(KEYS.bookmarklet) === "1";
    } catch {
      return false;
    }
  }

  function computeEstimate() {
    const s = state.settings;
    return P.estimate(est.vehicle, { kmPerMonth: est.kmPerMonth, terms: est.terms, vatRate: s.defaults.vatRate, dealerRequest: est.dealerRequest }, s.pricing);
  }

  // Something changed: save soon, show the new result (typing waits for a short pause).
  function estChanged(now) {
    scheduleEstimateSave();
    if (now) renderEstimateResult();
    else {
      clearTimeout(estRenderTimer);
      estRenderTimer = setTimeout(renderEstimateResult, 250);
    }
  }

  function openListing(url) {
    const safe = L.safeUrl(url);
    if (safe) window.open(safe, "_blank", "noopener");
  }

  // ---- show / hide

  // opts.keepState: `est` was just set (hash import); otherwise the stored state is read, so a
  // Preisschätzung that was never touched follows the current settings (terms, km).
  function showEstimate(opts) {
    if (!estimateOpen()) {
      if (!opts?.keepState || !est) est = loadEstimate();
      flushSave();
      estScrollY = window.scrollY;
      $("#workspace").hidden = true;
      $(".view-tabs").hidden = true;
      $("#estimate-view").hidden = false;
      document.body.dataset.mode = "estimate";
      $("#estimate-button").setAttribute("aria-pressed", "true");
    }
    renderEstimate();
    window.scrollTo(0, 0);
    $("#est-title")?.focus({ preventScroll: true });
  }

  function hideEstimate(opts) {
    if (!estimateOpen()) return;
    flushEstimateSave();
    clearTimeout(estRenderTimer);
    clearTimeout(estLiveTimer);
    const view = $("#estimate-view");
    // Empty, not just hidden: no hidden labels or inputs stay in the page.
    view.replaceChildren();
    view.hidden = true;
    $("#workspace").hidden = false;
    $(".view-tabs").hidden = false;
    delete document.body.dataset.mode;
    $("#estimate-button").setAttribute("aria-pressed", "false");
    estTransferOpen = false;
    estPaste = noPasteStatus();
    window.scrollTo(0, opts?.restoreScroll === false ? 0 : estScrollY);
    // The preview was hidden: paginate and scale it again.
    schedulePreview(0);
  }

  function renderEstimate(opts) {
    const view = $("#estimate-view");
    const scroll = window.scrollY;
    // A rebuild (settings changed, calculation imported) keeps the focus and text not yet taken over.
    const active = document.activeElement;
    const focusId = active && view.contains(active) && active.id ? active.id : "";
    const pending = $("#est-paste")?.value || "";
    fieldCounter = 5000;
    view.replaceChildren(
      estHead(),
      h("div", { class: "est-layout" },
        h("div", { class: "est-inputs" }, estListingCard(), estVehicleCard(), estAboCard()),
        estResultColumn()));
    if (pending) $("#est-paste").value = pending;
    renderPasteStatus();
    renderEstimateResult();
    renderTransferPanel();
    if (opts?.keepScroll) window.scrollTo(0, scroll);
    if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  }

  function estHead() {
    const back = h("button", { type: "button", class: "btn btn-sm est-back", id: "est-back", title: "Zurück zum Dokument" },
      h("span", { class: "est-back-text", text: `← Zurück zu «${docTitle(state.doc)}»` }));
    back.addEventListener("click", () => {
      hideEstimate();
      $("#estimate-button").focus();
    });
    return h("div", { class: "est-head" },
      h("div", { class: "est-head-text" },
        h("h1", { class: "est-title", id: "est-title", tabindex: "-1", text: "Preisschätzung" }),
        h("p", { class: "est-lead", text: "Inserat rein – Händlervergütung und Kundenpreis raus." })),
      h("div", { class: "est-head-actions" }, back, button("Leeren", clearEstimate, "btn-ghost btn-sm", "est-clear")));
  }

  function clearEstimate() {
    const v = est.vehicle;
    const filled = EST_FIELDS.some((f) => v[f] !== "" && v[f] !== null && v[f] !== false) || est.dealerRequest || $("#est-paste")?.value.trim();
    if (filled && !confirm("Fahrzeug und Eingaben leeren?")) return;
    est.vehicle = emptyEstVehicle();
    est.dealerRequest = null;
    estPaste = noPasteStatus();
    estTransferOpen = false;
    const area = $("#est-paste");
    if (area) area.value = "";
    saveEstimateNow();
    renderEstimate({ keepScroll: true });
    $("#est-paste")?.focus();
  }

  // ---- form helpers (own ids, no data-field: refreshChecklist searches the whole page)

  function estTextInput(id, value, onInput, attrs) {
    const input = h("input", { class: "input", type: "text", id, value: value ?? "", autocomplete: "off", ...attrs });
    input.addEventListener("input", () => onInput(input.value, input));
    // Enter: no need to wait for the typing pause. (Not on blur: a re-render while the mouse is
    // pressed on another control could move it away under the pointer.)
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && estRenderTimer) renderEstimateResult();
    });
    return input;
  }

  function estSelect(id, options, value, onChange) {
    const sel = h("select", { class: "input", id }, options.map(([v, l]) => h("option", { value: v, text: l, selected: v === value })));
    sel.addEventListener("change", () => onChange(sel.value));
    return sel;
  }

  // label + control + hint + notes (filled from the estimate's warnings for that field)
  function estField(label, control, noteKey, opts) {
    const inputId = opts?.inputId || control.id;
    // Look inside the new control only: while a card is rebuilt the old one is still in the page.
    const input = control.id === inputId ? control : control.querySelector(`#${CSS.escape(inputId)}`) || control;
    const hintId = opts?.hint ? `${inputId}-hint` : null;
    const describedBy = [hintId, noteKey ? `est-notes-${noteKey}` : null].filter(Boolean).join(" ");
    if (describedBy) input.setAttribute("aria-describedby", describedBy);
    const labelEl = h("label", { class: "field-label", for: inputId, text: label });
    // The required mark sits next to the label, not in it: the label text stays exactly the field name.
    const head = opts?.required ? h("div", { class: "est-label-row" }, labelEl, h("span", { class: "est-req", "aria-hidden": "true", text: "*" })) : labelEl;
    return h("div", { class: "field", id: noteKey ? `est-wrap-${noteKey}` : null },
      head,
      control,
      opts?.extra || null,
      opts?.hint ? h("span", { class: "field-hint", id: hintId, text: opts.hint }) : null,
      noteKey ? h("div", { class: "est-notes", id: `est-notes-${noteKey}` }) : null);
  }

  // Red mark for unreadable input; aria-invalid also covers a "Bitte prüfen" warning (est-invalid).
  function markUnreadable(input, bad) {
    input.classList.toggle("is-invalid", bad);
    if (bad || input.classList.contains("est-invalid")) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  // A number field that keeps the last valid value: unreadable input is marked and not stored.
  function estNumberField(id, value, parse, onValue, attrs) {
    return estTextInput(id, value, (raw, input) => {
      const t = raw.trim();
      const n = t ? parse(t) : null;
      const bad = t !== "" && n === null;
      markUnreadable(input, bad);
      if (!bad) onValue(n);
    }, attrs);
  }

  // A field that only reads complete input (date, link): no mark while typing, checked on leaving.
  function estLaterField(id, value, parse, onValue, attrs) {
    const input = estTextInput(id, value, (raw) => {
      const t = raw.trim();
      const v = t ? parse(t) : "";
      if (!t || v) {
        markUnreadable(input, false);
        onValue(v || "");
      }
    }, attrs);
    input.addEventListener("change", () => {
      const t = input.value.trim();
      markUnreadable(input, t !== "" && !parse(t));
    });
    return input;
  }

  // ---- card 1: the listing

  function estListingCard() {
    const area = h("textarea", { class: "input est-paste", id: "est-paste", rows: "3", placeholder: "Link oder ganzen Text vom Inserat hier einfügen", spellcheck: "false", "aria-describedby": "est-paste-hint est-paste-status" });
    // The pasted text is only in the field after the event: read it in the next tick.
    area.addEventListener("paste", () => setTimeout(() => takeListing(area.value), 0));
    return h("section", { class: "card est-card", "aria-labelledby": "est-c1" },
      h("div", { class: "card-head" }, h("h2", { class: "card-title", id: "est-c1", text: "1 · Inserat" })),
      h("div", { class: "field" },
        h("label", { class: "field-label", for: "est-paste", text: "Inserat einfügen" }),
        area,
        h("span", { class: "field-hint", id: "est-paste-hint" },
          "Auf dem Inserat Ctrl+A, Ctrl+C – hier Ctrl+V (Mac: ⌘).",
          h("span", { class: "est-mobile-only", text: " Am Handy: Link einfügen und Felder ausfüllen." }))),
      h("div", { class: "est-paste-row" }, button("Übernehmen", () => takeListing(area.value), "btn-sm", "est-take")),
      h("div", { class: "est-paste-status", id: "est-paste-status", role: "status" }),
      estBookmarkletBox());
  }

  function estBookmarkletBox() {
    const href = L.bookmarklet(location.origin + location.pathname);
    let knob;
    if (href) {
      knob = h("a", { class: "btn btn-primary est-bookmarklet", href, draggable: "true", title: "In die Lesezeichenleiste ziehen" }, "CARIFY Preis");
      // A javascript: link must never run here (CSP): it is only there to be dragged.
      knob.addEventListener("click", (e) => {
        e.preventDefault();
        toast("Nicht anklicken – in die Lesezeichenleiste ziehen.");
      });
    } else {
      knob = h("span", { class: "est-https-hint", text: "Der Knopf funktioniert nur mit der Online-Version der App (https)." });
    }
    return h("details", { class: "est-bookmarklet-box" },
      h("summary", { text: bookmarkletReady() ? "✓ Lesezeichen-Knopf eingerichtet · Anleitung" : "Schneller: Lesezeichen-Knopf (einmal einrichten)" }),
      h("ol", { class: "est-steps" },
        h("li", { text: "Lesezeichenleiste einblenden (Edge/Safari: Favoritenleiste): Ctrl+Shift+B (Mac: ⌘+Shift+B)." }),
        h("li", {}, h("span", { text: "Diesen Knopf mit der Maus in die Leiste ziehen:" }), h("span", { class: "est-knob" }, knob)),
        h("li", { text: "Auf einem Inserat von AutoScout24 oder Autolina auf «CARIFY Preis» klicken – die Schätzung öffnet sich in einem neuen Tab, schon ausgefüllt." })),
      h("p", { class: "est-fine", text: "Safari: Darstellung → Favoritenleiste einblenden, dann ziehen. Handy & Tablet: geht dort nicht – Text kopieren oder Felder ausfüllen." }));
  }

  // "✓ Gefunden: Preis, Erstzulassung … · fehlt: Neupreis"
  function foundSummary(taken) {
    const names = FOUND_ORDER.filter(([f]) => taken.includes(f)).map(([, label]) => label);
    if (!names.length) return "";
    const v = est.vehicle;
    const needed = v.isNew ? ["price", "ps", "newPrice"] : ["price", "firstReg", "km", "ps", "newPrice"];
    const missing = FOUND_ORDER.filter(([f]) => needed.includes(f) && (v[f] === null || v[f] === "")).map(([, label]) => label);
    return `✓ Gefunden: ${names.join(", ")}${missing.length ? ` · fehlt: ${missing.join(", ")}` : ""}`;
  }

  // Pasted or typed: a single link (stored, hints for the name) or the listing text (parsed; only
  // the fields found replace the vehicle's values). The raw text is never stored.
  function takeListing(raw) {
    const value = String(raw ?? "").trim();
    const area = $("#est-paste");
    if (!value) {
      estPaste = { ...noPasteStatus(), text: "Zuerst den Link oder den ganzen Text vom Inserat einfügen.", warn: true };
      renderPasteStatus();
      return;
    }
    if (/^https?:\/\/\S+$/i.test(value)) {
      const url = /^https:/i.test(value) ? L.safeUrl(value) : "";
      if (!url) {
        estPaste = { ...noPasteStatus(), text: /^https:/i.test(value) ? "Link nicht lesbar – bitte direkt aus der Adresszeile kopieren." : "Bitte einen https-Link einfügen.", warn: true };
        renderPasteStatus();
        return;
      }
      est.vehicle.url = url;
      const hint = L.hintsFromUrl(url);
      if (!est.vehicle.title.trim() && hint.make) est.vehicle.title = [hint.make, hint.model].filter(Boolean).join(" ");
      estPaste = { ...noPasteStatus(), text: "✓ Link gespeichert. AutoScout24 und Autolina sperren automatische Abrufe – darum holst du die Daten direkt im Browser: per Kopieren & Einfügen oder mit dem Lesezeichen-Knopf.", link: url };
    } else {
      const result = L.parseText(value, est.vehicle.url);
      const taken = result.found.filter((f) => EST_FIELDS.includes(f));
      for (const f of taken) est.vehicle[f] = result.vehicle[f];
      // A new listing: an earlier dealer wish belongs to another car.
      if (taken.length) est.dealerRequest = null;
      const summary = foundSummary(taken);
      estPaste = { ...noPasteStatus(), text: summary || "Keine Fahrzeugdaten gefunden – bitte Felder ausfüllen.", warn: !summary, notes: result.warnings.map((w) => w.text) };
    }
    if (area) area.value = "";
    saveEstimateNow();
    rebuildVehicleCard();
    renderEstimateResult();
    renderPasteStatus();
  }

  function renderPasteStatus() {
    const box = $("#est-paste-status");
    if (!box) return;
    box.classList.toggle("est-warn", estPaste.warn);
    let open = null;
    if (estPaste.link) {
      open = button("Inserat öffnen ↗", () => openListing(estPaste.link), "btn-sm btn-ghost est-open-listing");
    }
    // The status region stays in the page (also when empty), so screen readers announce changes.
    const items = [estPaste.text ? h("p", { text: estPaste.text }) : null, ...estPaste.notes.map((t) => h("p", { class: "est-paste-note", text: t })), open];
    box.replaceChildren(...items.filter(Boolean));
  }

  // ---- card 2: the vehicle

  function rebuildVehicleCard() {
    const card = $("#est-vehicle-card");
    if (card) card.replaceWith(estVehicleCard());
  }

  function estVehicleCard() {
    const v = est.vehicle;
    const put = (key, value, now) => {
      est.vehicle[key] = value;
      estChanged(now);
    };
    const title = estTextInput(EST_INPUT.title, v.title, (raw) => put("title", raw.slice(0, 200)), { maxlength: "200", placeholder: "z. B. Marke Typ 2.0 Ausstattung" });
    const condition = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Zustand" },
      [["used", "Occasion"], ["new", "Neu"]].map(([value, label]) => {
        const input = h("input", { type: "radio", name: "est-condition", id: `est-condition-${value}`, value, checked: (value === "new") === v.isNew });
        input.addEventListener("change", () => input.checked && put("isNew", value === "new", true));
        return h("label", {}, input, h("span", { text: label }));
      }));
    const firstReg = estLaterField(EST_INPUT.firstReg, monthYearText(v.firstReg), L.parseMonthYear, (value) => put("firstReg", value), { placeholder: "MM.JJJJ" });
    const km = estNumberField(EST_INPUT.km, v.km === null ? "" : F.number(v.km), L.parseKm, (n) => put("km", n), { inputmode: "numeric", placeholder: "z. B. 41'200" });
    const ps = estNumberField(EST_INPUT.ps, v.ps === null ? "" : String(v.ps), (t) => {
      const n = L.parsePower(t);
      return n > 0 ? n : null;
    }, (n) => put("ps", n), { placeholder: "z. B. 190 oder 140 kW" });
    const fuel = estSelect(EST_INPUT.fuel, FUEL_OPTIONS, v.fuel, (value) => put("fuel", value, true));
    const gearbox = estSelect(EST_INPUT.gearbox, GEARBOX_OPTIONS, v.gearbox, (value) => put("gearbox", value, true));
    const chf = (t) => {
      const n = L.parseChf(t);
      return n > 0 ? n : null;
    };
    const price = estNumberField(EST_INPUT.price, v.price === null ? "" : F.number(v.price), chf, (n) => put("price", n), { inputmode: "decimal", placeholder: "z. B. 34'900", "aria-required": "true" });
    const vatExcl = checkboxWithId("est-f-vatexcl", "Preis ist exkl. MwSt", v.priceVatExcl, (checked) => put("priceVatExcl", checked, true));
    const newPrice = estNumberField(EST_INPUT.newPrice, v.newPrice === null ? "" : F.number(v.newPrice), chf, (n) => put("newPrice", n), { inputmode: "decimal" });
    const url = estLaterField(EST_INPUT.url, v.url, L.safeUrl, (value) => {
      est.vehicle.url = value;
      scheduleEstimateSave();
      $("#est-open-link").disabled = !value;
    }, { type: "url", inputmode: "url", placeholder: "https://…" });
    const open = h("button", { type: "button", class: "btn btn-sm btn-icon est-open", id: "est-open-link", "aria-label": "Inserat öffnen", title: "Inserat öffnen", text: "↗", disabled: !v.url });
    open.addEventListener("click", () => openListing(est.vehicle.url));

    return h("section", { class: "card est-card", id: "est-vehicle-card", "aria-labelledby": "est-c2" },
      h("div", { class: "card-head" }, h("h2", { class: "card-title", id: "est-c2", text: "2 · Fahrzeug" })),
      estField("Bezeichnung", title, null, { hint: "So erscheint das Auto in der Offerte." }),
      h("div", { class: "row" },
        h("div", { class: "field" }, h("span", { class: "field-label", text: "Zustand" }), condition),
        estField("Erstzulassung", firstReg, "firstReg")),
      h("div", { class: "row" },
        estField("Kilometerstand", km, "km"),
        estField("Leistung (PS)", ps, "ps")),
      h("div", { class: "row" },
        estField("Treibstoff", fuel, "fuel"),
        estField("Getriebe", gearbox, null)),
      estField("Preis im Inserat (CHF, inkl. MwSt)", price, "price", { required: true, extra: vatExcl }),
      estField("Neupreis / Katalogpreis (CHF)", newPrice, "newPrice", { hint: "Echten Neupreis eintragen – macht Versicherung und Unterhalt genauer." }),
      estField("Link zum Inserat", h("div", { class: "inline-row" }, url, open), null, { inputId: EST_INPUT.url }));
  }

  // Warnings of the estimate at their fields: fix → marked input + note, info → hint.
  function renderFieldNotes(res) {
    const result = res || lastEstimate;
    if (!result) return;
    const hasPrice = result.vehicle.price !== null;
    for (const key of NOTE_FIELDS) {
      const box = document.getElementById(`est-notes-${key}`);
      const input = document.getElementById(EST_INPUT[key]);
      if (!box || !input) continue;
      const notes = hasPrice ? result.warnings.filter((w) => w.field === key) : [];
      const fix = notes.some((w) => w.level === "fix");
      const items = notes.map((w) => h("span", { class: w.level === "fix" ? "est-field-note" : "field-hint", text: w.text }));
      // "140 kW" → show what was read.
      if (key === "ps" && /kw/i.test(input.value) && est.vehicle.ps) items.unshift(h("span", { class: "field-hint", text: `= ${F.number(est.vehicle.ps)} PS` }));
      box.replaceChildren(...items);
      input.classList.toggle("est-invalid", fix);
      if (fix || input.classList.contains("is-invalid")) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
    // New car: the first registration only counts when it is old (then it has a warning).
    const reg = document.getElementById("est-wrap-firstReg");
    if (reg) reg.hidden = est.vehicle.isNew && !(hasPrice && result.warnings.some((w) => w.field === "firstReg" && w.level === "fix"));
    const newPrice = document.getElementById(EST_INPUT.newPrice);
    if (newPrice) newPrice.placeholder = result.newPriceEstimated && F.isNum(result.newPriceUsed) ? `≈ ${F.number(result.newPriceUsed)} (geschätzt)` : "z. B. 52'300";
  }

  // ---- card 3: subscription options
  // Chips change in place (aria-pressed), the card is never rebuilt while it is used. A value typed
  // in "Andere km" stays in that field (highlighted); it becomes a chip the next time the page is built.

  // fromChip: a chip was clicked (immediate result); else typed in "Andere km" (after a pause).
  function setKm(km, fromChip) {
    if (est.kmPerMonth !== km) {
      est.kmPerMonth = km;
      // The transfer starts with the km chosen here.
      est.transferKms = [km];
      estChanged(fromChip);
      if (estTransferOpen) renderTransferPanel();
    }
    let chipShown = false;
    for (const chip of document.querySelectorAll("#est-abo-card [data-km]")) {
      const on = Number(chip.dataset.km) === km;
      chip.setAttribute("aria-pressed", String(on));
      chipShown ||= on;
    }
    const other = $("#est-km-other");
    if (!other) return;
    if (fromChip) {
      other.value = "";
      other.classList.remove("is-invalid");
    }
    other.classList.toggle("est-active", !fromChip && !chipShown);
  }

  function toggleTerm(term) {
    const on = est.terms.includes(term);
    if (on && est.terms.length === 1) {
      toast("Mindestens eine Laufzeit wählen.");
      return;
    }
    est.terms = on ? est.terms.filter((t) => t !== term) : [...est.terms, term].sort((a, b) => a - b);
    if (!est.terms.includes(est.selectedTerm)) est.selectedTerm = middleTerm(est.terms);
    // A wish for a term that is no longer shown would be ignored silently.
    if (est.dealerRequest && !est.terms.includes(est.dealerRequest.term)) est.dealerRequest = null;
    $(`#est-term-${term}`)?.setAttribute("aria-pressed", String(!on));
    estChanged(true);
  }

  function estAboCard() {
    const s = state.settings;
    const kmOptions = intSet([...(s.defaults.kmPackages || []), s.pricing.defaultKm, est.kmPerMonth], 1, 20000);
    const termOptions = intSet([...s.pricing.terms, ...(s.defaults.terms || []), ...est.terms], 1, 120);
    const chip = (id, label, pressed, onClick, data) => {
      const btn = h("button", { type: "button", class: "chip", id, "aria-pressed": pressed ? "true" : "false", text: label, dataset: data });
      btn.addEventListener("click", onClick);
      return btn;
    };
    const valid = (n) => n !== null && n >= 100 && n <= 20000;
    let kmBefore = est.kmPerMonth;
    const other = numberInput(null, (n) => {
      if (valid(n)) setKm(Math.round(n), false);
      // Field emptied again: back to the km chosen before typing.
      else if (n === null) setKm(kmBefore, false);
    }, { class: "chip-add est-km-other", id: "est-km-other", placeholder: "Andere km", "aria-label": "Andere km", inputmode: "numeric" });
    other.addEventListener("focus", () => {
      if (!other.value.trim()) kmBefore = est.kmPerMonth;
    });
    other.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && estRenderTimer) renderEstimateResult();
    });
    other.addEventListener("change", () => {
      const raw = other.value.trim();
      other.classList.toggle("is-invalid", raw !== "" && !valid(F.parseNumber(raw)));
    });
    return h("section", { class: "card est-card", id: "est-abo-card", "aria-labelledby": "est-c3" },
      h("div", { class: "card-head" }, h("h2", { class: "card-title", id: "est-c3", text: "3 · Abo" })),
      h("div", { class: "field" },
        h("span", { class: "field-label", id: "est-km-label", text: "km pro Monat" }),
        h("div", { class: "chips", role: "group", "aria-labelledby": "est-km-label" },
          kmOptions.map((km) => chip(`est-km-${km}`, F.number(km), km === est.kmPerMonth, () => setKm(km, true), { km: String(km) })),
          other)),
      h("div", { class: "field" },
        h("span", { class: "field-label", id: "est-terms-label", text: "Laufzeiten (Monate)" }),
        h("div", { class: "chips", role: "group", "aria-labelledby": "est-terms-label" },
          termOptions.map((term) => chip(`est-term-${term}`, String(term), est.terms.includes(term), () => toggleTerm(term))))));
  }

  // ---- result column

  function estResultColumn() {
    const dealer = estTextInput(EST_INPUT.dealer, "", onDealerInput, { inputmode: "decimal", "aria-describedby": "est-dealer-hint est-notes-dealer" });
    const transfer = h("button", { type: "button", class: "btn btn-primary", id: "est-transfer-toggle", "aria-expanded": "false", "aria-controls": "est-transfer", text: "In Offerte übernehmen…" });
    transfer.addEventListener("click", () => {
      estTransferOpen = !estTransferOpen;
      renderTransferPanel();
    });
    const copy = h("button", { type: "button", class: "btn", id: "est-copy-button", text: "Händler-Vorschlag kopieren" });
    copy.addEventListener("click", copyDealerProposal);
    return h("section", { class: "est-result", id: "est-result", "aria-labelledby": "est-result-title" },
      h("h2", { class: "est-result-title", id: "est-result-title", text: "Schätzung" }),
      h("p", { class: "sr-only", id: "est-live", "aria-live": "polite" }),
      h("div", { class: "est-res-main", id: "est-res-main" }),
      h("details", { class: "est-breakdown", id: "est-breakdown", open: true },
        h("summary", {}, h("span", { id: "est-bd-title", text: "Aufschlüsselung" }), h("span", { class: "est-bd-sub", text: "CHF pro Monat" })),
        h("div", { class: "est-bd-body", id: "est-bd-body" }),
        h("div", { class: "field est-dealer", id: "est-wrap-dealer" },
          h("label", { class: "field-label", for: EST_INPUT.dealer, text: "Händler verlangt (CHF inkl. MwSt)" }),
          dealer,
          h("span", { class: "field-hint", id: "est-dealer-hint" }),
          h("div", { class: "est-notes", id: "est-notes-dealer" }))),
      h("p", { class: "est-foot", id: "est-foot" }),
      h("div", { class: "est-actions" }, transfer, copy),
      h("div", { class: "est-transfer", id: "est-transfer", hidden: true }),
      h("div", { class: "est-copy", id: "est-copy", hidden: true }));
  }

  // "Händler verlangt": a wish for the selected term (empty = the proposal). The engine scales all
  // terms by the same factor; a wish it cannot use comes back as the warning dealerRequestIgnored.
  function onDealerInput(raw, input) {
    const t = raw.trim();
    const term = est.selectedTerm;
    if (!t) {
      markUnreadable(input, false);
      if (est.dealerRequest?.term === term) {
        est.dealerRequest = null;
        estChanged();
      }
      return;
    }
    const n = L.parseChf(t);
    markUnreadable(input, n === null);
    if (n === null) return;
    est.dealerRequest = { term, dIncl: n };
    estChanged();
  }

  function removeDealerAdjustment() {
    est.dealerRequest = null;
    const input = document.getElementById(EST_INPUT.dealer);
    if (input) {
      input.value = "";
      input.classList.remove("is-invalid");
    }
    estChanged(true);
    input?.focus({ preventScroll: true });
  }

  function selectTerm(term) {
    if (est.selectedTerm !== term) {
      est.selectedTerm = term;
      estChanged(true);
    }
    document.getElementById(`est-row-${term}`)?.focus({ preventScroll: true });
  }

  function readbackText(res) {
    const v = res.vehicle;
    const parts = [];
    const age = (a) => F.number(round1(a), "de", 1);
    const regFuture = res.warnings.some((w) => w.code === "firstRegFuture");
    // Labels and units stay with their number when the line wraps (non-breaking spaces).
    if (v.firstReg && !regFuture && (!v.isNew || res.a0 > 0)) parts.push(`EZ\u00a0${monthYearText(v.firstReg)} (${age(res.a0)}\u00a0J.)`);
    else if (v.firstReg && !v.isNew) parts.push(`EZ\u00a0${monthYearText(v.firstReg)}`);
    if (!v.isNew && (!v.firstReg || regFuture) && res.a0 > 0) parts.push(`Alter ≈\u00a0${age(res.a0)}\u00a0J. (geschätzt)`);
    if (v.km !== null) parts.push(`${F.number(v.km)}\u00a0km`);
    else if (!v.isNew && res.k0 > 0) parts.push(`≈\u00a0${F.number(res.k0)}\u00a0km (geschätzt)`);
    if (v.ps) parts.push(`${F.number(v.ps)}\u00a0PS`);
    if (v.fuel) parts.push(FUEL_OPTIONS.find(([key]) => key === v.fuel)[1]);
    if (est.vehicle.gearbox) parts.push(GEARBOX_OPTIONS.find(([key]) => key === est.vehicle.gearbox)[1]);
    if (v.price !== null) parts.push(`${F.chf(v.price)}${v.priceVatExcl ? " exkl. MwSt" : ""}`);
    if (F.isNum(res.newPriceUsed)) parts.push(res.newPriceEstimated ? `Neupreis\u00a0≈\u00a0${F.number(res.newPriceUsed)} (geschätzt)` : `Neupreis\u00a0${F.number(res.newPriceUsed)}`);
    else if (v.newPrice !== null) parts.push(`Neupreis\u00a0${F.number(v.newPrice)}`);
    // The dot ends a line instead of starting the next one.
    return parts.length ? [v.isNew ? "Neu" : "Occasion", ...parts].join("\u00a0· ") : "";
  }

  // What a click on a "Bitte prüfen" item does.
  function warningAction(w) {
    if (w.code === "dealerRequestIgnored") return () => focusEstInput(EST_INPUT.dealer);
    if (w.code === "vatFallback") return () => openSettings("defaults");
    return EST_INPUT[w.field] ? () => focusEstInput(EST_INPUT[w.field]) : null;
  }

  function focusEstInput(id) {
    const input = document.getElementById(id);
    if (!input) return;
    const details = input.closest("details");
    if (details) details.open = true;
    input.scrollIntoView({ behavior: "smooth", block: "center" });
    input.focus({ preventScroll: true });
  }

  function estChecklist(fixes) {
    return h("div", { class: "checklist est-checklist" },
      h("strong", { text: `Bitte prüfen (${fixes.length})` }),
      h("ul", {}, fixes.map((w) => {
        const action = warningAction(w);
        if (!action) return h("li", { text: w.text });
        const btn = h("button", { type: "button", text: w.text });
        btn.addEventListener("click", action);
        return h("li", {}, btn);
      })));
  }

  function estTable(res) {
    const example = state.settings.pricing.example;
    const na = (row) => h("td", { class: "est-num est-na", title: row.error || "Keine Angabe", text: "–" });
    return h("div", { class: "est-table-wrap" },
      h("table", { class: "est-table" },
        h("caption", { text: `Pro Monat bei ${F.number(res.kmPerMonth)} km/Monat${example ? " · BEISPIEL" : ""}` }),
        h("thead", {},
          h("tr", { class: "est-group-row" },
            h("td", {}),
            h("th", { scope: "col", class: "est-num", text: "Für die Offerte" }),
            h("th", { scope: "col", class: "est-num", text: "Für den Händler" })),
          h("tr", {},
            h("th", { scope: "col", text: "Laufzeit" }),
            h("th", { scope: "col", class: "est-num est-col-price", text: "Kundenpreis exkl. MwSt" }),
            h("th", { scope: "col", class: "est-num", title: "Dealer Compensation – deckt Wertverlust, Zins, Unterhalt, Steuern, Einlösung", text: "Händler\u00advergütung inkl. MwSt" }))), // soft hyphen: fits narrow phones
        h("tbody", {}, res.rows.map((row) => {
          const selected = row.term === est.selectedTerm;
          const btn = h("button", { type: "button", class: "est-term", id: `est-row-${row.term}`, "aria-pressed": selected ? "true" : "false", text: `${row.term} Mte` });
          btn.addEventListener("click", () => selectTerm(row.term));
          return h("tr", { class: selected ? "is-selected" : null },
            h("th", { scope: "row" }, btn),
            row.error || !F.isNum(row.pExcl) ? na(row) : h("td", { class: "est-num est-col-price", text: F.chf(row.pExcl) }),
            F.isNum(row.dIncl) ? h("td", { class: "est-num", text: F.chf(row.dIncl) }) : na(row));
        }))));
  }

  function renderEstimateResult() {
    clearTimeout(estRenderTimer);
    estRenderTimer = 0;
    const main = $("#est-res-main");
    if (!main) return;
    const res = computeEstimate();
    lastEstimate = res;
    const p = state.settings.pricing;
    const hasPrice = res.vehicle.price !== null;
    const active = document.activeElement;
    const refocus = active && main.contains(active) && active.id ? active.id : "";

    const parts = [];
    if (p.example) {
      const importBtn = button("Werte importieren", () => pickFile(importSettings), "btn-primary btn-sm", "est-import");
      parts.push(h("div", { class: "est-banner", role: "note" },
        h("p", { text: "Beispielwerte – keine echten CARIFY-Zahlen. Importiere zuerst die Datei «carify-preisschaetzung.json» (intern abgelegt)." }),
        importBtn));
    }
    const readback = readbackText(res);
    if (readback) parts.push(h("p", { class: "est-readback", text: readback }));
    if (!hasPrice) {
      parts.push(h("p", { class: "empty est-empty", text: "Füg ein Inserat ein oder gib den Preis ein – dann siehst du hier Kundenpreis und Händlervergütung pro Laufzeit." }));
    } else {
      const fixes = res.warnings.filter((w) => w.level === "fix");
      if (fixes.length) parts.push(estChecklist(fixes));
      if (res.errors.length) parts.push(h("p", { class: "est-error", text: res.errors.join(" ") }));
      if (res.dealerAdjustPct !== 0) {
        const chip = h("button", { type: "button", class: "chip est-adjust", title: "Anpassung entfernen – wieder der Vorschlag", text: `Händlervergütung ${signed(res.dealerAdjustPct, F.decimal(Math.abs(res.dealerAdjustPct)))} % angepasst ✕` });
        chip.addEventListener("click", removeDealerAdjustment);
        parts.push(h("div", { class: "est-adjust-row" }, chip));
      }
      if (res.rows.length) {
        parts.push(estTable(res));
        parts.push(h("p", { class: "est-ins", text: `Versicherung (geschätzt): ca. ${F.chf(Math.round(res.rows[0].insMonth))} / Mt. – im Kundenpreis enthalten.` }));
      }
    }
    main.replaceChildren(...parts);
    if (refocus) document.getElementById(refocus)?.focus({ preventScroll: true });

    const row = hasPrice ? res.rows.find((r) => r.term === est.selectedTerm) || res.rows[0] : null;
    renderBreakdown(res, row);
    renderFieldNotes(res);

    const foot = $("#est-foot");
    foot.hidden = !row;
    foot.textContent = `${EST_FOOT} Werte: ${p.label}${p.importedAt ? ` · importiert ${F.date(p.importedAt)}` : ""}.`;

    let blocked = "";
    if (p.example) blocked = "Erst echte Werte importieren";
    else if (!hasPrice) blocked = "Zuerst den Preis im Inserat eintragen";
    else if (!res.ok) blocked = "Keine gültigen Preise – bitte Eingaben prüfen";
    for (const btn of [$("#est-transfer-toggle"), $("#est-copy-button")]) {
      btn.disabled = Boolean(blocked);
      if (blocked) btn.title = blocked;
      else btn.removeAttribute("title");
    }
    if (blocked && estTransferOpen) {
      estTransferOpen = false;
      renderTransferPanel();
    }
    if (blocked) $("#est-copy").hidden = true;

    clearTimeout(estLiveTimer);
    estLiveTimer = setTimeout(() => {
      const live = $("#est-live");
      if (!live) return;
      live.textContent = row && F.isNum(row.pExcl) ? `${row.term} Mte: Kundenpreis ${F.chf(row.pExcl)} exkl. MwSt, Händlervergütung ${F.chf(row.dIncl)} inkl. MwSt.` : "";
    }, 600);
  }

  function renderBreakdown(res, row) {
    const box = $("#est-breakdown");
    if (!box) return;
    box.hidden = !row;
    if (!row) return;
    const p = state.settings.pricing;
    const c = row.partsChf;
    $("#est-bd-title").textContent = `Aufschlüsselung ${row.term} Monate`;
    const line = (label, detail, amount, cls) => h("div", { class: `est-bd-row ${cls || ""}` },
      h("dt", {}, label, detail ? h("span", { class: "est-bd-detail", text: ` ${detail}` }) : null),
      h("dd", { text: amount }));
    const amount = (n) => (F.isNum(n) ? F.number(n) : "–");
    const change = row.startNet > 0 ? Math.round((row.endNet / row.startNet - 1) * 100) : 0;
    const body = [
      h("p", { class: "est-bd-context", text: `Fahrzeugwert netto: ${F.chf(Math.round(row.startNet))} heute → ≈ ${F.number(Math.round(row.endNet))} nach ${row.term} Mt. (${signed(change, String(Math.abs(change)))} %)` }),
      h("h3", { class: "est-bd-head", text: "Händlervergütung" }),
      h("dl", { class: "est-bd-list" },
        line("Wertverlust", p.depreciationCoveragePct !== 100 ? `(${F.decimal(p.depreciationCoveragePct)} % gedeckt)` : "", amount(c.depreciation)),
        line("Zins", `${F.decimal(p.interestPct)} % auf Ø Fahrzeugwert`, amount(c.interest)),
        line("Service & Verschleiss", "", amount(c.maintenance)),
        line("Steuern & Vignette", "", amount(c.taxes)),
        line("Einlösung & Übergabe", `einmalig ${F.chf(p.oneTime.registration + p.oneTime.handover)}, verteilt`, amount(c.oneTime)),
        c.markup ? line("Händler-Zuschlag", `${F.decimal(p.dealerMarkupPct)} %`, amount(c.markup)) : null,
        c.adjust ? line("Anpassung", "Händler-Wunsch", signed(c.adjust, F.number(Math.abs(c.adjust)))) : null,
        line("= Händlervergütung exkl. MwSt", "", F.isNum(row.dExcl) ? F.chf(row.dExcl) : "–", "est-bd-sum"),
        line("→ inkl. MwSt", `${F.decimal(res.vatRate)} %`, F.isNum(row.dIncl) ? F.chf(row.dIncl) : "–", "est-bd-total")),
    ];
    if (row.error || !F.isNum(row.pIncl)) {
      body.push(h("p", { class: "est-error", text: row.error || "Kein Kundenpreis – bitte Eingaben prüfen." }));
    } else {
      // Whole francs as shown; the rounding remainder goes to the margin so the sum is exact.
      const ins = Math.round(row.insMonth);
      const fee = Math.round(row.fee);
      const vat = Math.round(row.vatShare);
      const margin = P.round2(row.pIncl - row.dIncl - ins - fee - vat);
      const pct = F.isNum(row.marginPct) ? `${F.decimal(row.marginPct)} %, Ziel ${F.decimal(row.targetPct)} %` : `Ziel ${F.decimal(row.targetPct)} %`;
      body.push(
        h("h3", { class: "est-bd-head", text: "Kundenpreis" }),
        h("dl", { class: "est-bd-list" },
          line("Händlervergütung inkl. MwSt", "", amount(row.dIncl)),
          line("+ Versicherung", "", amount(ins)),
          line("+ Zahlungsgebühren", `${F.decimal(p.paymentFeePct)} %`, amount(fee)),
          line("+ MwSt auf CARIFY-Anteil", "", amount(vat)),
          line("+ Marge", `(${pct})`, amount(margin)),
          line("= Kundenpreis inkl. MwSt", "", F.chf(row.pIncl), "est-bd-sum"),
          line("→ exkl. MwSt", "für die Offerte", F.chf(row.pExcl), "est-bd-total")));
    }
    const infos = res.warnings.filter((w) => w.level === "info" && w.code !== "dealerAdjusted");
    if (infos.length) body.push(h("ul", { class: "est-infos" }, infos.map((w) => h("li", { text: w.text }))));
    $("#est-bd-body").replaceChildren(...body);

    // The wish field shows the wish of this term; other terms show the proposal as placeholder.
    const input = document.getElementById(EST_INPUT.dealer);
    const wish = est.dealerRequest;
    if (input && document.activeElement !== input) {
      input.value = wish && wish.term === row.term ? String(wish.dIncl) : "";
      input.classList.remove("is-invalid");
    }
    if (input) input.placeholder = `Vorschlag ${F.number(row.dInclProposed)}`;
    const hint = $("#est-dealer-hint");
    if (hint) {
      hint.textContent = wish && wish.term !== row.term && res.dealerAdjustPct !== 0
        ? `Wunsch ${F.chf(wish.dIncl)} bei ${wish.term} Mte – gilt anteilig für alle Laufzeiten.`
        : `Leer = Vorschlag. Ein Betrag für ${row.term} Mte passt alle Laufzeiten anteilig an.`;
    }
    const ignored = res.warnings.find((w) => w.code === "dealerRequestIgnored");
    $("#est-notes-dealer")?.replaceChildren(...(ignored ? [h("span", { class: "est-field-note", text: ignored.text })] : []));
    if (input) {
      input.classList.toggle("est-invalid", Boolean(ignored));
      if (ignored || input.classList.contains("is-invalid")) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
  }

  // ---- transfer into an offer

  function transferKmOptions() {
    return intSet([...(state.settings.defaults.kmPackages || []), est.kmPerMonth, ...est.transferKms], 1, 20000);
  }

  function renderTransferPanel() {
    const box = $("#est-transfer");
    if (!box) return;
    $("#est-transfer-toggle")?.setAttribute("aria-expanded", String(estTransferOpen));
    box.hidden = !estTransferOpen;
    if (!estTransferOpen) {
      box.replaceChildren();
      return;
    }
    if (!est.transferKms.length) est.transferKms = [est.kmPerMonth];
    const chips = transferKmOptions().map((km) => {
      const on = est.transferKms.includes(km);
      const btn = h("button", { type: "button", class: "chip", id: `est-tr-${km}`, "aria-pressed": on ? "true" : "false", text: F.number(km) });
      btn.addEventListener("click", () => {
        if (on && est.transferKms.length === 1) {
          toast("Mindestens ein KM-Paket wählen.");
          return;
        }
        est.transferKms = on ? est.transferKms.filter((k) => k !== km) : [...est.transferKms, km].sort((a, b) => a - b);
        scheduleEstimateSave();
        renderTransferPanel();
        document.getElementById(`est-tr-${km}`)?.focus({ preventScroll: true });
      });
      return btn;
    });
    const isOffer = state.doc?.type === "offer";
    const items = [
      h("div", { class: "field" },
        h("span", { class: "field-label", id: "est-tr-label", text: "KM-Pakete in der Offerte" }),
        h("div", { class: "chips", role: "group", "aria-labelledby": "est-tr-label" }, chips)),
      h("p", { class: "field-hint", text: "Laufzeiten wie oben gewählt. Preise exkl. MwSt, pro KM-Paket neu gerechnet. Versicherung ist im Preis enthalten – kein Aufpreis." }),
      h("div", { class: "est-transfer-actions" },
        isOffer ? button("Zur offenen Offerte hinzufügen", () => transferEstimate("open"), "btn-sm", "est-to-open") : null,
        button("Neue Offerte", () => transferEstimate("new"), "btn-primary btn-sm", "est-to-new")),
      isOffer ? h("p", { class: "field-hint", text: `Offen: ${docTitle(state.doc)}` }) : null,
    ];
    box.replaceChildren(...items.filter(Boolean));
  }

  // The vehicle for the offer: one price per term and km package (CHF/month excl. VAT), insurance
  // included in the price (no surcharge). The km chosen above uses the estimate shown (incl. an exact
  // dealer wish); other packages are computed again with the same dealer factor.
  function offerVehicleFromEstimate() {
    const s = state.settings;
    const main = computeEstimate();
    if (s.pricing.example || !main.ok) return null;
    const terms = main.rows.map((r) => r.term);
    const kms = intSet(est.transferKms.length ? est.transferKms : [est.kmPerMonth], 1, 20000);
    const factor = main.dealerFactor !== 1 ? main.dealerFactor : undefined;
    const results = new Map(kms.map((km) => [km, km === est.kmPerMonth ? main
      : P.estimate(est.vehicle, { kmPerMonth: km, terms, vatRate: s.defaults.vatRate, dealerFactor: factor }, s.pricing)]));
    const car = main.vehicle;
    const v = M.newVehicle(s, kms, terms);
    v.model = car.title.trim();
    v.year = !car.isNew && /^\d{4}-/.test(car.firstReg) ? car.firstReg.slice(0, 4) : today().slice(0, 4);
    v.fuel = OFFER_FUEL[car.fuel] || "";
    v.gearbox = OFFER_GEARBOX[est.vehicle.gearbox] || "";
    v.link = car.url;
    for (const row of v.rows) {
      for (const km of kms) {
        const r = results.get(km).rows.find((x) => x.term === row.months);
        row.prices[km] = r && !r.error && F.isNum(r.pExcl) ? r.pExcl : null;
      }
      row.insurance = null;
      row.plan = "";
    }
    return v;
  }

  function transferEstimate(mode) {
    const v = offerVehicleFromEstimate();
    if (!v) return;
    flushEstimateSave();
    if (mode === "open" && state.doc?.type === "offer") {
      update((d) => {
        // Replace the untouched starter vehicle instead of adding next to it.
        const first = d.offer.vehicles[0];
        if (d.offer.vehicles.length === 1 && !first.model.trim() && !M.offerOptions(d).length) d.offer.vehicles = [v];
        else d.offer.vehicles.push(v);
      }, { structural: true });
      hideEstimate({ restoreScroll: false });
      setView("edit");
      const sec = $("#sec-vehicles");
      if (sec) {
        sec.open = true;
        [...sec.querySelectorAll(".card")].pop()?.scrollIntoView({ block: "nearest" });
      }
      toast("Fahrzeug zur Offerte hinzugefügt – Preise prüfen.");
      return;
    }
    const doc = M.newDocument("offer", state.settings, today());
    doc.ownerId = defaultOwner();
    doc.offer.vehicles = [v];
    doc.offer.indicative = true;
    addDoc(doc);
    hideEstimate({ restoreScroll: false });
    setView("edit");
    toast("Offerte erstellt – Kunde ergänzen, Preise prüfen.");
    focusFirstField();
  }

  // ---- dealer proposal (no customer price, margin or insurance)

  function dealerProposalText(res) {
    const v = res.vehicle;
    const head = [v.title.trim() || "Fahrzeug"];
    if (v.isNew) head.push("Neu");
    else if (v.firstReg) head.push(`EZ ${monthYearText(v.firstReg)}`);
    if (v.km !== null) head.push(`${F.number(v.km)} km`);
    const lines = [
      `${head.join(", ")}${v.url ? ` – ${v.url}` : ""}`,
      `Vorschlag Händlervergütung pro Monat bei ${F.number(res.kmPerMonth)} km/Monat:`,
    ];
    for (const row of res.rows) {
      if (F.isNum(row.dIncl) && F.isNum(row.dExcl)) lines.push(`${row.term} Monate: CHF ${F.number(row.dIncl)} inkl. MwSt (${F.number(row.dExcl)} exkl.)`);
    }
    return lines.join("\n");
  }

  async function copyDealerProposal() {
    const res = computeEstimate();
    if (state.settings.pricing.example || !res.ok) return;
    const text = dealerProposalText(res);
    const box = $("#est-copy");
    try {
      await navigator.clipboard.writeText(text);
      box.hidden = true;
      box.replaceChildren();
      toast("Händler-Vorschlag kopiert");
    } catch {
      const area = h("textarea", { class: "input est-copy-text", id: "est-copy-text", rows: String(Math.min(10, text.split("\n").length + 1)), readonly: true });
      area.value = text;
      box.replaceChildren(h("label", { class: "field-label", for: "est-copy-text", text: "Händler-Vorschlag zum Kopieren" }), area);
      box.hidden = false;
      area.focus();
      area.select();
      toast("Kopieren ging nicht – Text unten markieren.");
    }
  }

  // ---- bookmarklet: #preis=<base64url JSON> (untrusted, checked by CarifyListing)

  function handleHash() {
    const hash = location.hash;
    if (!hash.startsWith("#preis=")) return;
    // Remove it at once: the data must not stay in the address bar or the history.
    history.replaceState(null, "", location.pathname + location.search);
    let result = null;
    try {
      const payload = hash.length <= 200000 ? L.decodePayload(hash) : null;
      result = payload ? L.fromPayload(payload) : null;
    } catch {
      result = null;
    }
    if (!result) {
      toast("Inserat-Daten konnten nicht gelesen werden.");
      return;
    }
    if (result.versionMismatch) {
      toast("Bitte Lesezeichen-Knopf neu einrichten.");
      return;
    }
    // A new car: replace the vehicle, keep the subscription options.
    if (!estimateOpen()) est = loadEstimate();
    const vehicle = emptyEstVehicle();
    const taken = result.found.filter((f) => EST_FIELDS.includes(f));
    for (const f of taken) vehicle[f] = result.vehicle[f];
    vehicle.url = result.vehicle.url || "";
    est.vehicle = vehicle;
    est.dealerRequest = null;
    saveEstimateNow();
    try {
      localStorage.setItem(KEYS.bookmarklet, "1");
    } catch {
      /* private mode: the guide just keeps its first title */
    }
    showEstimate({ keepState: true });
    const summary = foundSummary(taken);
    estPaste = { ...noPasteStatus(), text: summary || "Keine Fahrzeugdaten gefunden – bitte Felder ausfüllen.", warn: !summary, notes: result.warnings.map((w) => w.text), link: vehicle.url };
    renderPasteStatus();
    toast("Inserat übernommen – kurz prüfen.");
    if (window.matchMedia("(max-width: 960px)").matches) $("#est-result")?.scrollIntoView({ block: "start" });
  }

  // ---------------------------------------------------------------------------
  // Shell
  // ---------------------------------------------------------------------------

  function updateBanner() {
    const s = state.settings;
    $("#setup-banner").hidden = Boolean(s.company.street || s.team.length);
  }

  function setView(view) {
    $("#workspace").dataset.view = view;
    $("#tab-edit").setAttribute("aria-selected", String(view === "edit"));
    $("#tab-preview").setAttribute("aria-selected", String(view === "preview"));
    if (view === "preview") requestAnimationFrame(() => fitPreview());
  }

  function toggleMenu(open) {
    const list = $("#new-menu-list");
    const show = open ?? list.hidden;
    list.hidden = !show;
    $("#new-button").setAttribute("aria-expanded", String(show));
    if (show) list.querySelector("button")?.focus();
  }

  function bind() {
    $("#new-button").addEventListener("click", () => toggleMenu());
    for (const btn of document.querySelectorAll("[data-new]")) {
      btn.addEventListener("click", () => {
        toggleMenu(false);
        newDoc(btn.dataset.new);
      });
    }
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#new-menu")) toggleMenu(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$("#new-menu-list").hidden) {
        toggleMenu(false);
        $("#new-button").focus();
      }
    });

    $("#drafts-button").addEventListener("click", () => {
      $("#drafts-search").value = "";
      renderDrafts();
      $("#drafts-dialog").showModal();
    });
    $("#drafts-search").addEventListener("input", renderDrafts);
    $("#drafts-export").addEventListener("click", exportDrafts);
    $("#drafts-import").addEventListener("click", () => pickFile(importDrafts));

    $("#estimate-button").addEventListener("click", () => (estimateOpen() ? hideEstimate() : showEstimate()));
    window.addEventListener("hashchange", handleHash);

    $("#settings-button").addEventListener("click", () => openSettings());
    $("#settings-dialog").addEventListener("close", () => {
      renderEditor();
      // Settings (km packages, terms, VAT, calculation) may have changed behind the dialog.
      if (estimateOpen()) renderEstimate({ keepScroll: true });
    });
    $("#banner-import").addEventListener("click", () => pickFile(importSettings));
    $("#banner-settings").addEventListener("click", () => openSettings("company"));
    $("#file-input").addEventListener("change", onFilePicked);

    $("#print-button").addEventListener("click", printDoc);
    $("#email-button").addEventListener("click", openEmailDialog);
    $("#email-template").addEventListener("change", fillEmail);
    $("#email-subject").addEventListener("input", updateMailto);
    $("#email-body").addEventListener("input", updateMailto);
    $("#email-copy").addEventListener("click", copyEmail);
    $("#contract-from-offer").addEventListener("click", openContractDialog);
    $("#contract-create").addEventListener("click", createContractFromDialog);

    $("#tab-edit").addEventListener("click", () => setView("edit"));
    $("#tab-preview").addEventListener("click", () => setView("preview"));

    window.addEventListener("pagehide", () => {
      flushSave();
      flushEstimateSave();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        flushSave();
        flushEstimateSave();
      }
    });
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    let resizeTimer = 0;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => fitPreview(), 80);
    });
    // Another tab changed the data: reload so nothing gets overwritten silently.
    window.addEventListener("storage", (e) => {
      if (e.key === KEYS.settings) {
        state.settings = loadSettings();
        renderEditor();
        schedulePreview(0);
        updateBanner();
        if ($("#settings-dialog").open) renderSettings();
        if (estimateOpen()) renderEstimate({ keepScroll: true });
      } else if (e.key === KEYS.docs) {
        const current = state.doc?.id;
        state.docs = loadDocs(state.settings);
        state.doc = state.docs.find((d) => d.id === current) || state.docs[0] || null;
        $("#drafts-count").textContent = String(state.docs.length);
        if ($("#drafts-dialog").open) renderDrafts();
        if (state.doc) {
          renderEditor();
          schedulePreview(0);
        }
        // The back button names the open document.
        const back = $("#est-back .est-back-text");
        if (back && state.doc) back.textContent = `← Zurück zu «${docTitle(state.doc)}»`;
        if (estTransferOpen) renderTransferPanel();
      }
    });
  }

  function init() {
    state.settings = loadSettings();
    state.docs = loadDocs(state.settings);
    state.me = store.get(KEYS.me, "");
    if (!state.docs.length) {
      const doc = M.newDocument("offer", state.settings, today());
      doc.ownerId = defaultOwner();
      state.docs.push(doc);
      store.set(KEYS.docs, state.docs);
    }
    const current = store.get(KEYS.current, "");
    state.doc = state.docs.find((d) => d.id === current) || state.docs[0];
    if (M.refreshDate(state.doc, today())) store.set(KEYS.docs, state.docs);
    bind();
    setView("edit");
    updateBanner();
    $("#drafts-count").textContent = String(state.docs.length);
    renderEditor();
    renderPreview().then(() => {
      // A listing from the bookmarklet (#preis=…) opens the Preisschätzung, after the first
      // preview was paginated with the workspace visible.
      try {
        handleHash();
      } catch (err) {
        console.error(err);
        toast("Inserat-Daten konnten nicht gelesen werden.");
      }
      document.body.dataset.ready = "1";
    });
  }

  init();
})();
