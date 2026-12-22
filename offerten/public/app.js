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
    ["it", "Italiano"],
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
    // An open modal dialog covers the page and makes it inert: the toast goes into the dialog, so
    // it stays readable and is announced. It moves back to the page when the dialog closes.
    const host = [...document.querySelectorAll("dialog[open]")].pop() || document.body;
    if (el.parentElement !== host) host.append(el);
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

  function planSelect(value, onChange, label, emptyLabel = "–") {
    const sel = h("select", { class: "input input-plan", "aria-label": label },
      [["", emptyLabel], ...M.PLANS.map((p) => [p, p])].map(([v, l]) => h("option", { value: v, text: l, selected: v === (value || "") })));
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
          const input = numberInput(row.prices[km], (val) => change((veh) => (veh.rows[r].prices[km] = val)), { "aria-label": `${monthsText(row.months)}, ${F.number(km)} km` });
          inputs.push({ input, r, c });
          return h("td", {}, input);
        }),
        h("td", { class: "col-ins" }, numberInput(row.insurance, (val) => change((veh) => (veh.rows[r].insurance = val)), { "aria-label": `${monthsText(row.months)}, Versicherungs-Aufpreis` })),
        h("td", { class: "col-plan" }, planSelect(row.plan, (val) => change((veh) => (veh.rows[r].plan = val)), `${monthsText(row.months)}, Fix oder Flex`))))));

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
          withList(text("Package Type", c.packageType, (v) => update((x) => (x.contract.packageType = v)), {
            field: "contract.packageType",
            // Where a model has its own value, it wins over this field: say so here.
            hint: c.items.length > 1
              ? "Gilt für alle Modelle, ausser unten abweichend."
              : c.items[0]?.plan ? `Unten beim Modell steht «${c.items[0].plan}» – das gilt im Vertrag.` : null,
          }), d.packageTypes),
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
        // Package Type has one field under «Konditionen»; a model's own Fix/Flex only where models
        // differ (or an older draft still has one), so the contract never shows it twice.
        c.items.length > 1 || it.plan
          ? field("Package Type (falls abweichend)", planSelect(it.plan, (v) => update((x) => (x.contract.items[i].plan = v)), "Package Type (falls abweichend)", "wie oben"), { field: `items.${i}.plan` })
          : h("span"))));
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
          return h("label", { class: "check" }, input, h("span", { text: `${monthsText(o.months)} · ${F.number(o.km)} km/Monat · ${F.chf(o.price)}${o.insurance != null ? ` (Vers. +${o.insurance})` : ""}` }));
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
  let fileError = null;
  // opts.onError(text): also told when the file cannot be read (besides the toast).
  function pickFile(handler, opts) {
    fileHandler = handler;
    fileError = opts?.onError || null;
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
      const text = err instanceof SyntaxError ? "Die Datei ist kein gültiges JSON." : err.message || "Import fehlgeschlagen.";
      fileError?.(text);
      toast(text);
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
    // The calculation comes in its own file: it stays unless the settings file brings one, and an
    // example calculation never replaces a checked one. A calculation of its own (not marked as
    // example values) is checked as strictly as «Kalkulation importieren» – nothing missing or out of
    // range is filled in with example values: if it is not valid, the current one stays.
    const current = state.settings.pricing;
    const filePricing = data?.pricing;
    let keepPricing = filePricing == null || (merged.pricing.example && !current.example);
    let note = null; // how the file's own calculation went, as after «Kalkulation importieren»
    if (filePricing != null && filePricing.example !== true) {
      // Inside a settings file the calculation may leave out its schema; a wrong one still counts.
      const isObject = typeof filePricing === "object" && !Array.isArray(filePricing);
      const checked = M.mergePricing({}, isObject ? { schema: P.SCHEMA, ...filePricing } : null, today());
      keepPricing = !checked.ok;
      if (checked.ok) {
        merged.pricing = checked.settings.pricing;
        note = { ok: true, text: `Kalkulation «${merged.pricing.label}» übernommen (${checked.count} Werte) ✓` };
      } else {
        note = { ok: false, text: `Kalkulation in der Datei ungültig (${checked.error.replace(/\.$/, "")}) – «${current.label}» behalten` };
      }
    }
    if (keepPricing) merged.pricing = M.clone(current);
    // Store first: if the browser storage is full the old settings stay (the toast says why).
    if (!store.set(KEYS.settings, merged)) return;
    state.settings = merged;
    // The toast goes after a few seconds; this stays in the settings tab (and a failure in the banner
    // of the Preisschätzung) until the next calculation import.
    if (note) pricingImportNote = note;
    if (!state.settings.team.some((m) => m.id === state.me)) state.me = "";
    assignMissingOwners();
    renderEditor();
    schedulePreview(0);
    updateBanner();
    if ($("#settings-dialog").open) renderSettings();
    if (estimateOpen()) renderEstimate({ keepScroll: true });
    let calc = keepPricing ? `Kalkulation «${current.label}» behalten` : `Kalkulation ersetzt durch «${merged.pricing.label}»`;
    if (note && !note.ok) calc = note.text;
    toast(`Einstellungen importiert${merged.label ? `: ${merged.label}` : ""} · ${calc}`);
  }

  // Result of the last calculation import, shown in the settings tab until the next one – a failed
  // one also in the banner «Beispielwerte» of the Preisschätzung.
  let pricingImportNote = null; // { ok, text }

  function notePricingImport(ok, text) {
    pricingImportNote = { ok, text };
    if (estimateOpen()) renderEstimateBanner();
    showPricingImportNote();
  }

  // The settings tab "Preisschätzung" is rebuilt with the result line; the focus goes there, so a
  // keyboard or screen reader user hears how the import went and continues from it.
  function showPricingImportNote() {
    if (!$("#settings-dialog").open || settingsTab !== "pricing") return;
    renderSettings();
    $("#est-set-result")?.focus();
  }

  // Calculation file of the Preisschätzung ("carify-preisschaetzung/1"): checked strictly, replaces
  // settings.pricing only (no confirm – team, texts and catalog stay).
  function importPricing(data) {
    const result = M.mergePricing(state.settings, data, today());
    if (!result.ok) {
      notePricingImport(false, result.error);
      toast(result.error);
      return;
    }
    if (!store.set(KEYS.settings, result.settings)) return;
    state.settings = result.settings;
    const text = `Kalkulation «${result.settings.pricing.label}» übernommen (${result.count} Werte) ✓`;
    pricingImportNote = { ok: true, text };
    if ($("#settings-dialog").open) {
      if (settingsTab === "pricing") showPricingImportNote();
      else renderSettings();
    }
    // Imported through the banner of the Preisschätzung: the banner goes, the focus moves to the
    // heading of the result (renderEstimate).
    if (estimateOpen()) renderEstimate({ keepScroll: true });
    toast(text);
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
    // A builder leaves out a part with null (e.g. no import result yet): replaceChildren would
    // print it as the text «null».
    body.replaceChildren(...builders[settingsTab]().filter(Boolean));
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

  // Number input for a calculation value: invalid input is marked and not stored. The value from
  // before this edit (taken when the field gets the focus) stays stored while the input is invalid –
  // never a valid prefix typed on the way ("65" passes "6", "2O" passes "2") – and comes back when
  // the field is left.
  function pricingInput(value, onValue, read, attrs) {
    let before = read();
    const restore = () => {
      if (before != null && read() !== before) onValue(before);
    };
    const input = numberInput(value, (v) => {
      const ok = v !== null && onValue(v);
      input.classList.toggle("is-invalid", !ok);
      if (!ok) restore();
    }, attrs);
    // Text that is no number at all ("2O", "5 %", "1,5 Rp") never reaches the callback above.
    input.addEventListener("input", () => {
      const raw = input.value.trim();
      if (raw !== "" && F.parseNumber(raw) === null) restore();
    });
    input.addEventListener("focus", () => {
      before = read();
    });
    input.addEventListener("change", () => {
      if (!input.classList.contains("is-invalid")) return;
      input.value = before == null ? "" : String(before);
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
    const read = () => pathGet(state.settings.pricing, path).slice();
    const save = (list) => {
      const wanted = JSON.stringify([...new Set(list)].sort((a, b) => a - b));
      return editPricing((d) => pathSet(d, path, list), (n) => JSON.stringify(pathGet(n, path)) === wanted);
    };
    // As pricingInput: while the list is invalid, the list from before this edit stays stored.
    let before = read();
    const input = textInput(read().join(", "), (raw) => {
      const list = numberList(raw);
      const ok = !!list && save(list);
      input.classList.toggle("is-invalid", !ok);
      if (!ok && JSON.stringify(read()) !== JSON.stringify(before)) save(before);
      opts?.onSaved?.();
    }, opts?.attrs);
    input.addEventListener("focus", () => {
      before = read();
    });
    input.addEventListener("change", () => {
      input.classList.remove("is-invalid");
      input.value = read().join(", ");
    });
    return field(label, input, opts);
  }

  // Unchanged public example values (the label does not count).
  function isExampleCalculation(params) {
    const values = (p) => {
      const pkg = P.toPackage(p);
      delete pkg.label;
      return JSON.stringify(pkg);
    };
    return values(params) === values(P.DEFAULT_PARAMS);
  }

  // "Aktiv: Testwerte (erfunden)" – the example calculation is named by its badge only.
  function pricingStatusText(p) {
    return p.example && p.label === P.DEFAULT_PARAMS.label ? "Aktiv:" : `Aktiv: ${p.label}`;
  }

  function settingsPricing() {
    const p = state.settings.pricing;
    const statusLabel = h("strong", { text: pricingStatusText(p) });
    let stateTag;
    // Unticked after an import: not example values, but not marked as checked either.
    if (p.example) stateTag = h("span", { class: "est-badge", text: p.importedAt ? "ungeprüft" : "Beispielwerte" });
    else stateTag = h("span", { class: "est-set-date", text: p.importedAt ? `importiert am ${F.date(p.importedAt)}` : "von Hand als geprüft markiert" });

    // As pricingInput: an empty label is not stored, the label from before this edit stays.
    let labelBefore = p.label;
    const setLabel = (label) => editPricing((d) => (d.label = label), () => true);
    const labelInput = textInput(p.label, (raw) => {
      const ok = raw.trim() !== "" && setLabel(raw);
      labelInput.classList.toggle("is-invalid", !ok);
      if (!ok && state.settings.pricing.label !== labelBefore) setLabel(labelBefore);
      statusLabel.textContent = pricingStatusText(state.settings.pricing);
    }, { maxlength: "80" });
    labelInput.addEventListener("focus", () => {
      labelBefore = state.settings.pricing.label;
    });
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
      return field(`${mteText(m.term)} · Mindestmarge %`, input);
    });

    const checked = checkboxWithId("est-set-checked", "Werte sind geprüft (keine Beispielwerte)", !p.example, (v) => {
      // One click must not turn the public example values into "checked" ones by mistake.
      if (v && isExampleCalculation(state.settings.pricing) && !confirm("Das sind noch die öffentlichen Beispielwerte – trotzdem als geprüft markieren?")) {
        checked.querySelector("input").checked = false;
        return;
      }
      set((s) => {
        s.pricing = P.normalizeParams({ ...s.pricing, example: !v });
      }, { settings: true });
    });
    const note = pricingImportNote;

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
        button("Kalkulation importieren", () => pickFile(importSettings, { onError: (text) => notePricingImport(false, text) }), "btn-primary btn-sm", "est-set-import"),
        button("Kalkulation exportieren", exportPricing, "btn-sm", "est-set-export")),
      // The toast disappears after a few seconds: the result of the last import stays readable here
      // (and takes the focus after an import, see showPricingImportNote).
      note ? h("p", { class: `est-set-result${note.ok ? "" : " est-set-error"}`, id: "est-set-result", tabindex: "-1", role: note.ok ? "status" : "alert", text: note.text }) : null,
      checked,
      field("Bezeichnung der Kalkulation", labelInput),
      section("Mindestmarge je Laufzeit", [
        h("div", { class: "est-set-grid" }, margins),
        h("div", { class: "row est-set-row" },
          pricingNumber("Zuschlag günstige Autos: + %-Punkte", "cheapBonus.addPct"),
          pricingNumber("… für Autos unter CHF", "cheapBonus.belowChf")),
        segmented("Zuschlag gemessen am", [["price", "Preis im Inserat"], ["newPrice", "Neupreis"]], p.cheapBonus.basis, (v) => {
          editPricing((d) => (d.cheapBonus.basis = v), (n) => n.cheapBonus.basis === v);
        }),
        pricingNumber("Zahlungsgebühren % vom Kundenpreis", "paymentFeePct"),
      ]),
      section("Kosten Händler", [
        h("div", { class: "row est-set-row" },
          pricingNumber("Wertverlust-Abdeckung %", "depreciationCoveragePct", { hint: "100 = ganzer Wertverlust" }),
          pricingNumber("Zins % p.a.", "interestPct", { hint: "auf den Ø Fahrzeugwert" })),
        h("div", { class: "row est-set-row" },
          pricingNumber("Unterhalt CHF/Mt fix", "maintenance.monthly"),
          pricingNumber("Unterhalt Rp/km", "maintenance.perKmRp", { hint: "in Rappen pro km: 0 oder 0.2–30" })),
        h("div", { class: "row est-set-row" },
          pricingNumber(`+ Rp/km je CHF ${F.number(10000)} Neupreis`, "maintenance.perKmRpPer10k", { hint: "in Rappen: 0 oder 0.05–5" }),
          pricingNumber("Händler-Zuschlag %", "dealerMarkupPct", { hint: "auf alle Kosten, meist 0" })),
        h("div", { class: "row est-set-row" },
          pricingNumber("Steuer & Vignette CHF/Jahr", "taxes.yearly"),
          pricingNumber("+ CHF/Jahr je PS", "taxes.perPs")),
        h("div", { class: "row est-set-row" },
          pricingNumber("Einlösung CHF (einmalig)", "oneTime.registration"),
          pricingNumber("Übergabe & Aufbereitung CHF (einmalig)", "oneTime.handover")),
      ]),
      section("Versicherung", [
        h("div", { class: "row est-set-row" },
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
        pricingList("km-Optionen (km/Monat, mit Komma)", "kmOptions", { hint: `Ganze Zahlen 100–${F.number(20000)}.`, onSaved: refreshKmSelect }),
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
      // Keys: an import rebuilds the tab, the focus stays on the button that was used.
      h("div", { class: "image-actions" },
        button("Einstellungen importieren", () => pickFile(importSettings), "btn-primary btn-sm", "set-import-settings"),
        button("Einstellungen exportieren", exportSettings, "btn-sm", "set-export-settings")),
      h("h3", { text: "Design (Logo, Bilder, Badges)" }),
      h("p", { class: "field-hint", text: "Ein Design-Paket ersetzt nur Logo, Bilder und Badges. Team, Katalog und Texte bleiben." }),
      h("div", { class: "image-actions" },
        button("Design importieren", () => pickFile(importSettings), "btn-sm", "set-import-design"),
        button("Design exportieren", exportDesign, "btn-sm", "set-export-design")),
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
  const NOTE_FIELDS = ["firstReg", "km", "ps", "fuel", "price", "newPrice", "url"];
  // Names in "Bitte prüfen" when a typed value cannot be read.
  const EST_LABEL = { firstReg: "Erstzulassung", km: "Kilometerstand", ps: "Leistung (PS)", price: "Preis im Inserat", newPrice: "Neupreis", url: "Link zum Inserat" };
  const FOUND_ORDER = [["title", "Bezeichnung"], ["price", "Preis"], ["firstReg", "Erstzulassung"], ["km", "km"], ["ps", "PS"], ["fuel", "Treibstoff"], ["gearbox", "Getriebe"], ["newPrice", "Neupreis"]];
  const EST_FOOT = "Richtwert: deckt Wertverlust, Zins, Unterhalt, Steuern und Einlösung des Händlers – kostendeckend, liegt bei jungen Autos oft über heutigen Abos. Kundenpreise erreichen genau die Mindestmarge – nicht tiefer offerieren. Händlervergütung vor dem Versand mit dem Händler klären.";
  const DEALER_UNREADABLE = "Händler-Wunsch nicht übernommen – Betrag bitte prüfen.";
  const HASH_UNREADABLE = "Inserat-Daten konnten nicht gelesen werden.";
  const HASH_NO_CAR = "Keine Fahrzeugdaten gefunden – ist das ein Inserat?";
  const KNOB_CLICKED = "Nicht anklicken – in die Lesezeichenleiste ziehen.";
  const FOREIGN_LINK = "Link führt nicht zu AutoScout24 oder Autolina – bitte prüfen.";
  // Hosts of the listings the app is made for (any other https link is kept, with a note).
  const PORTAL_HOSTS = ["autoscout24.ch", "www.autoscout24.ch", "autolina.ch", "www.autolina.ch"];
  const MAX_TERMS = 12; // terms shown at once (and kept in the stored state)
  const MAX_TRANSFER_KMS = 12; // km packages in one offer
  const MINUS = "−";
  const KW_TO_PS = 1.35962; // as CarifyListing
  const TYPE_PAUSE = 800; // ms without typing before an unreadable value is marked (or a wish applied)

  let est = null; // { v, vehicle, kmPerMonth, terms, selectedTerm, dealerRequest: {term, dIncl, km}, transferKms }
  let lastEstimate = null; // last CarifyPricing.estimate result shown
  let estSaveTimer = 0;
  let estRenderTimer = 0;
  let estLiveTimer = 0;
  let estScrollY = 0; // window scroll of the document view, restored on the way back
  let estTransferOpen = false;
  let estTransferIndicative = true; // "Offerte als «indikativ» markieren" in the transfer panel
  const noPasteStatus = () => ({ text: "", warn: false, notes: [], link: "" });
  let estPaste = noPasteStatus(); // status under the paste box (this visit only)
  // Fields whose typed text cannot be read (key → note under the field). The value from before the
  // edit stays in use, so transfer and copy wait until the field is fixed.
  const estUnreadable = new Map();
  let estDealerCtx = ""; // "term|km" the unreadable wish was typed for
  let estDealerHidden = false; // a "Bitte prüfen" item of the wish was held back while typing
  // Rebuilds of the vehicle card / the whole view: a field's pending check (typing pause) is void
  // once its input was replaced.
  let estVehicleGen = 0;
  let estViewGen = 0;

  const isInt = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  const intSet = (list, min, max) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter((n) => isInt(n, min, max)))].sort((a, b) => a - b);
  // A stored list as the app writes it – 1 to `most` different whole numbers in [min, max] – sorted;
  // anything else is null (the caller falls back to its default).
  const intList = (list, min, max, most) => (Array.isArray(list) && list.length >= 1 && list.length <= most && list.every((n) => isInt(n, min, max)) && new Set(list).size === list.length
    ? [...list].sort((a, b) => a - b)
    : null);
  const emptyEstVehicle = () => ({ title: "", isNew: false, firstReg: "", km: null, ps: null, fuel: "", gearbox: "", price: null, priceVatExcl: false, newPrice: null, url: "" });
  // "2021-07" → "07.2021"
  const monthYearText = (ym) => (/^\d{4}-\d{2}$/.test(ym || "") ? `${ym.slice(5, 7)}.${ym.slice(0, 4)}` : "");
  const signed = (n, text) => (n > 0 ? `+${text}` : n < 0 ? `${MINUS}${text}` : text);
  const round1 = (n) => Math.round(n * 10) / 10;
  // "12.5 %": number and sign stay on one line.
  const pctText = (n) => `${F.decimal(n)}\u00a0%`;

  // Characters nobody sees that still change what is shown – control and format characters, bidi
  // overrides, invisible ones, lone surrogates: the class CarifyListing.safeUrl refuses in links.
  const HIDDEN_CHARS = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu;

  // The name of the car as it goes into an offer and the dealer text: hidden characters removed,
  // line breaks and tabs as spaces, at most `max` characters (no half of an emoji at the end).
  function visibleText(raw, max) {
    const text = String(raw ?? "").replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, " ").replace(HIDDEN_CHARS, "").slice(0, max);
    return /[\ud800-\udbff]$/.test(text) ? text.slice(0, -1) : text;
  }

  // The listing link as the app keeps it (CarifyListing.cleanListingUrl): https only, without the
  // #fragment and the tracking parameters of the page it was copied from; on AutoScout24 and Autolina
  // without any query. "" = no usable link.
  function listingUrl(raw) {
    return L.cleanListingUrl(raw);
  }

  // Host of a link that leads somewhere else than AutoScout24 or Autolina ("" for those and for none).
  function foreignHost(url) {
    const host = url ? L.hintsFromUrl(url).host : "";
    return host && !PORTAL_HOSTS.includes(host) ? host : "";
  }

  // ---- typed values: read as a whole. The listing scanners take the first number of any text
  // ("-100" → 100, "77k" → 77), which suits pasted pages but not a form field.

  // [CHF|Fr.] 34'900 | 34’900 | 34 900 | 34.900 [.–|.-|.00] [CHF|Fr.] [unit]
  const TYPED_NUMBER = /^(?:(chf|fr\.?) ?)?(\d{1,3}(?:([' .])\d{3}(?:\3\d{3})*)?|\d+)(?:[.,](?:0{1,2}|[-–—]{1,2}))?(?: ?(chf|fr\.?))?(?: ?([a-z]+))?$/;

  // Whole number with an optional unit from `units` (CHF only when money) → { n, unit } or null.
  function typedNumber(raw, units, money) {
    // \s also covers non-breaking and thin spaces (as in "34’900" copied from the page).
    const t = String(raw ?? "").toLowerCase().replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'").replace(/\s+/g, " ").trim();
    if (!t || t.length > 40) return null;
    const m = TYPED_NUMBER.exec(t);
    if (!m || ((m[1] || m[4]) && !money) || (m[5] && !units.includes(m[5]))) return null;
    const n = F.parseNumber(m[2].replace(/[' .]/g, ""));
    return n === null ? null : { n, unit: m[5] || "" };
  }

  // Readers per field: { value } or { error: note under the field }.
  const TYPED = {
    price: (t) => typedChf(t, `Bitte nur den Betrag eintragen, z. B. ${F.number(34900)}.`),
    newPrice: (t) => typedChf(t, `Bitte nur den Betrag eintragen, z. B. ${F.number(52300)}.`),
    km(t) {
      const r = typedNumber(t, ["km"], false);
      if (!r) return { error: `Bitte nur die Kilometer eintragen, z. B. ${F.number(48500)}.` };
      return r.n <= 1e7 ? { value: r.n } : { error: `Mehr als ${F.number(1e7)} km? Bitte prüfen.` };
    },
    ps(t) {
      const r = typedNumber(t, ["ps", "kw"], false);
      const ps = r && (r.unit === "kw" ? Math.round(r.n * KW_TO_PS) : r.n);
      if (!r || ps <= 0) return { error: "Bitte PS oder kW eintragen, z. B. 150 oder 110 kW." };
      return ps <= 10000 ? { value: ps } : { error: `Mehr als ${F.number(10000)} PS? Bitte prüfen.` };
    },
    firstReg(t) {
      const value = typedMonthYear(t);
      return value ? { value } : { error: "Bitte als MM.JJJJ eintragen, z. B. 03.2022." };
    },
    url(t) {
      const value = listingUrl(t);
      return value ? { value } : { error: "Nur https-Links – direkt aus der Adresszeile kopieren." };
    },
  };

  function typedChf(t, hint) {
    const r = typedNumber(t, [], true);
    if (!r) {
      // "64'900 exkl. MwSt": the box below the price says that.
      if (/mwst|mehrwert|exkl|excl|zzgl|netto/i.test(t)) return { error: "Bitte nur den Betrag eintragen – für exkl. MwSt das Häkchen setzen." };
      return { error: hint };
    }
    if (r.n <= 0) return { error: "Bitte einen Betrag über 0 eintragen." };
    return r.n <= 1e9 ? { value: r.n } : { error: `Mehr als CHF ${F.number(1e9)}? Bitte prüfen.` };
  }

  // "03.2022", "3.2022", "03/2022", "2022-03" → "2022-03"; "03.22", "3.22" → "2022-03" (two digits
  // up to next year's are 20xx, later ones 19xx); a year alone → July (as the listing import).
  function typedMonthYear(raw) {
    const t = String(raw ?? "").trim();
    const month = (y, m) => (+y >= 1900 && +y <= 2099 ? `${y}-${String(+m).padStart(2, "0")}` : null);
    let m = /^(0?[1-9]|1[0-2])[./](\d{4})$/.exec(t);
    if (m) return month(m[2], m[1]);
    m = /^(0?[1-9]|1[0-2])[./](\d{2})$/.exec(t);
    if (m) {
      const yy = Number(m[2]);
      return month((yy <= (new Date().getFullYear() % 100) + 1 ? 2000 : 1900) + yy, m[1]);
    }
    m = /^(\d{4})-(0?[1-9]|1[0-2])$/.exec(t);
    if (m) return month(m[1], m[2]);
    m = /^(\d{4})$/.exec(t);
    return m ? month(m[1], 7) : null;
  }

  // "1 Monat" / "12 Monate"; short "1 Mt." / "12 Mte" (function declarations: also used by the editor).
  function monthsText(n) {
    return n === 1 ? "1 Monat" : `${n} Monate`;
  }

  function mteText(n) {
    return n === 1 ? "1 Mt." : `${n} Mte`;
  }

  function estimateOpen() {
    return !$("#estimate-view").hidden;
  }

  function defaultTerms() {
    const terms = intSet(state.settings.defaults.terms, 1, 120).slice(0, MAX_TERMS);
    return terms.length ? terms : [12];
  }

  // 12 months if offered, else the middle term.
  function middleTerm(terms) {
    return terms.includes(12) ? 12 : terms[Math.floor((terms.length - 1) / 2)];
  }

  // The stored state is untrusted (older versions, other tabs, hand edits): every field is checked,
  // texts are cut to their length, and a list or number the app would never write gives the default.
  function loadEstimate() {
    const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
    const raw = store.get(KEYS.estimate, null);
    const src = isObj(raw) ? raw : {};
    const rv = isObj(src.vehicle) ? src.vehicle : {};
    const inRange = (v, min, max) => (F.isNum(v) && v >= min && v <= max ? v : null);
    const positive = (v, max) => (F.isNum(v) && v > 0 && v <= max ? v : null);
    const vehicle = {
      title: typeof rv.title === "string" ? visibleText(rv.title, 200) : "",
      isNew: rv.isNew === true,
      firstReg: typeof rv.firstReg === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(rv.firstReg) ? rv.firstReg : "",
      km: inRange(rv.km, 0, 1e7),
      ps: positive(rv.ps, 10000),
      fuel: FUEL_OPTIONS.some(([v]) => v && v === rv.fuel) ? rv.fuel : "",
      gearbox: GEARBOX_OPTIONS.some(([v]) => v && v === rv.gearbox) ? rv.gearbox : "",
      price: positive(rv.price, 1e9),
      priceVatExcl: rv.priceVatExcl === true,
      newPrice: positive(rv.newPrice, 1e9),
      url: listingUrl(rv.url),
    };
    // km 100–20'000 as "Andere km" takes them; at most 12 terms and 12 km packages for the offer.
    const kmPerMonth = isInt(src.kmPerMonth, 100, 20000) ? src.kmPerMonth : state.settings.pricing.defaultKm;
    const terms = intList(src.terms, 1, 120, MAX_TERMS) || defaultTerms();
    const selectedTerm = terms.includes(src.selectedTerm) ? src.selectedTerm : middleTerm(terms);
    // The wish keeps its km package (older states have none: then it was made at the current km).
    // Its term may be deselected: the wish still counts for the other terms.
    const dr = src.dealerRequest;
    // Whole francs, as the field takes them (older versions also stored cents).
    const dealerRequest = isObj(dr) && isInt(dr.term, 1, 120) && F.isNum(dr.dIncl) && Math.round(dr.dIncl) > 0 && dr.dIncl <= 1e9
      ? { term: dr.term, dIncl: Math.round(dr.dIncl), km: isInt(dr.km, 100, 20000) ? dr.km : kmPerMonth }
      : null;
    const transferKms = intList(src.transferKms, 100, 20000, MAX_TRANSFER_KMS) || [kmPerMonth];
    return { v: 1, vehicle, kmPerMonth, terms, selectedTerm, dealerRequest, transferKms };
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

  // A dealer wish is a dealer compensation for one term at one km package. The engine applies it
  // exactly at that km (when its term is shown); every other km package – and the view while the
  // wish's term is deselected – gets the factor of the estimate at the wish's km. So one wish gives
  // the same prices in the view and in the offer, whichever km chip is selected.
  function wishFactor() {
    const wish = est.dealerRequest;
    if (!wish) return { factor: 1, ignored: null };
    const s = state.settings;
    const terms = intSet([...est.terms, wish.term], 1, 120);
    const at = P.estimate(est.vehicle, { kmPerMonth: wish.km, terms, vatRate: s.defaults.vatRate, dealerRequest: { term: wish.term, dIncl: wish.dIncl } }, s.pricing);
    return { factor: at.dealerFactor, ignored: at.warnings.find((w) => w.code === "dealerRequestIgnored") || null };
  }

  function estimateAt(km, factor) {
    const s = state.settings;
    const wish = est.dealerRequest;
    const opts = { kmPerMonth: km, terms: est.terms, vatRate: s.defaults.vatRate };
    if (wish && wish.km === km && est.terms.includes(wish.term)) {
      return P.estimate(est.vehicle, { ...opts, dealerRequest: { term: wish.term, dIncl: wish.dIncl } }, s.pricing);
    }
    const f = factor || wishFactor();
    if (f.factor !== 1) opts.dealerFactor = f.factor;
    const res = P.estimate(est.vehicle, opts, s.pricing);
    if (f.ignored && !res.warnings.some((w) => w.code === f.ignored.code)) res.warnings.push(f.ignored);
    return res;
  }

  function computeEstimate() {
    return estimateAt(est.kmPerMonth);
  }

  // Something changed: save soon, show the new result (typing waits for a short pause; "soon" =
  // now, unless a press on a button is under way – see estRenderSoon).
  function estChanged(now) {
    scheduleEstimateSave();
    if (now === "soon") estRenderSoon();
    else if (now) renderEstimateResult();
    else {
      clearTimeout(estRenderTimer);
      estRenderTimer = setTimeout(renderEstimateResult, 250);
    }
  }

  // Leaving a field re-renders the result (marks, "Bitte prüfen", the wish). When that happens
  // because a button is being pressed, the page must not move before the click lands: the render
  // waits for the click (or half a second).
  let estPointerDown = false;
  let estDeferred = null;
  function estRenderSoon() {
    if (!estPointerDown) {
      renderEstimateResult();
      return;
    }
    if (estDeferred) return;
    const flush = () => {
      if (!estDeferred) return;
      clearTimeout(estDeferred.timer);
      document.removeEventListener("click", estDeferred.onClick, true);
      estDeferred = null;
      renderEstimateResult();
    };
    estDeferred = { onClick: () => setTimeout(flush, 0), timer: setTimeout(flush, 500) };
    document.addEventListener("click", estDeferred.onClick, true);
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
      setSkipLink("#est-title", "Zum Inhalt springen");
    }
    renderEstimate();
    window.scrollTo(0, 0);
    $("#est-title")?.focus({ preventScroll: true });
  }

  // The skip link leads to what is shown: the form of the document or the Preisschätzung.
  function setSkipLink(target, label) {
    const link = $(".skip-link");
    link.setAttribute("href", target);
    link.textContent = label;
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
    setSkipLink("#editor", "Zum Formular springen");
    estTransferOpen = false;
    estTransferIndicative = true;
    estPaste = noPasteStatus();
    estUnreadable.clear();
    estVehicleGen += 1;
    estViewGen += 1;
    window.scrollTo(0, opts?.restoreScroll === false ? 0 : estScrollY);
    // The preview was hidden: paginate and scale it again.
    schedulePreview(0);
  }

  function renderEstimate(opts) {
    const view = $("#estimate-view");
    const scroll = window.scrollY;
    // A rebuild (settings changed, calculation imported) keeps the focus and text not yet taken over.
    // A control that is gone afterwards (the example banner after the import) hands the focus to the
    // heading of the result, so keyboard and screen reader users stay where they were working.
    const hadFocus = view.contains(document.activeElement);
    const focus = focusKey(view);
    const pending = $("#est-paste")?.value || "";
    fieldCounter = 5000;
    // The new inputs show the values in use, so nothing is unreadable any more.
    estUnreadable.clear();
    estVehicleGen += 1;
    estViewGen += 1;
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
    if (hadFocus) {
      restoreFocus(view, focus);
      if (!view.contains(document.activeElement)) $("#est-result-title")?.focus();
    }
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

  // A field's text cannot be read (note) or can again (null): marks the field and blocks or frees
  // transfer and copy at once; "Bitte prüfen" follows with the next render.
  function setUnreadable(key, note) {
    const had = estUnreadable.has(key);
    if (note) estUnreadable.set(key, note);
    else estUnreadable.delete(key);
    if (!had && !note) return;
    if (key === "dealer") renderDealerNotes();
    else renderFieldNotes();
    renderActions();
  }

  // A typed value (price, km, PS, first registration, link), read as a whole by TYPED[key]. A
  // readable value counts at once. An unreadable one is marked when the field is left, on Enter or
  // after a pause; then the value from before the edit counts again – never a valid prefix typed on
  // the way ("71O" passes "71") – or, for the link, none. The field keeps the text to fix it.
  // display(value): the text the field shows once it is left with a readable value ("06.24" →
  // "06.2024", a link without its tracking part), so it says how it was read.
  function estValueField(key, shown, attrs, onApply, display) {
    const input = h("input", { class: "input", type: "text", id: EST_INPUT[key], value: shown, autocomplete: "off", ...attrs });
    const empty = key === "firstReg" || key === "url" ? "" : null;
    const gen = estVehicleGen;
    let before = est.vehicle[key];
    let timer = 0;
    const apply = (value) => {
      est.vehicle[key] = value;
      onApply?.(value);
    };
    const read = () => {
      const t = input.value.trim();
      return t ? TYPED[key](t) : { value: empty };
    };
    // explicit: Enter or leaving the field – a readable value becomes the one to come back to.
    const commit = (explicit) => {
      clearTimeout(timer);
      timer = 0;
      if (gen !== estVehicleGen) return; // replaced meanwhile (paste, "Leeren", other tab)
      const r = read();
      if (r.error) {
        apply(key === "url" ? "" : before);
        setUnreadable(key, r.error);
        estChanged("soon");
      } else if (explicit) {
        before = r.value;
        const text = display && r.value ? display(r.value) : null;
        if (text && text !== input.value.trim()) input.value = text;
      }
    };
    input.addEventListener("focus", () => {
      if (!estUnreadable.has(key)) before = est.vehicle[key];
    });
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const r = read();
      if (r.error) {
        timer = setTimeout(() => commit(false), TYPE_PAUSE);
        return;
      }
      setUnreadable(key, null);
      apply(r.value);
      estChanged();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      commit(true);
      if (estRenderTimer) renderEstimateResult();
    });
    input.addEventListener("change", () => commit(true));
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
          "Auf dem Inserat Ctrl+A, Ctrl+C – hier Ctrl+V (Mac:\u00a0⌘).",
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
      // A javascript: link must never run here (CSP): it is only there to be dragged. No way of
      // opening it does anything but explain that – click (also with Ctrl, Shift, ⌘), middle click
      // ("open in new tab") and Enter. Dragging stays as it is; so does the context menu, where some
      // browsers offer "Bookmark link".
      const refuse = (e) => {
        e.preventDefault();
        toast(KNOB_CLICKED);
      };
      knob.addEventListener("click", refuse);
      knob.addEventListener("auxclick", (e) => {
        if (e.button === 1) refuse(e);
      });
      knob.addEventListener("keydown", (e) => {
        if (e.key === "Enter") refuse(e);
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
      h("p", { class: "est-fine", text: "Sendet nur die Seite, auf der du klickst – Telefonnummern und E-Mails lässt der Knopf weg." }),
      h("p", { class: "est-fine", text: "Safari: Darstellung → Favoritenleiste einblenden, dann ziehen. Handy & Tablet: geht dort nicht – Text kopieren oder Felder ausfüllen." }));
  }

  // "✓ Gefunden: Preis, Erstzulassung … · fehlt: Neupreis" – "fehlt" names what this listing did
  // not have (not what is still empty: a value kept from before may belong to another car).
  function foundSummary(taken, isNew, newCar) {
    const names = FOUND_ORDER.filter(([f]) => taken.includes(f)).map(([, label]) => label);
    if (!names.length) return "";
    const needed = isNew ? ["price", "km", "ps", "fuel", "newPrice"] : ["price", "firstReg", "km", "ps", "fuel", "newPrice"];
    const missing = FOUND_ORDER.filter(([f]) => needed.includes(f) && !taken.includes(f)).map(([, label]) => label);
    return `${newCar ? "✓ Neues Auto erkannt – gefunden" : "✓ Gefunden"}: ${names.join(", ")}${missing.length ? ` · fehlt: ${missing.join(", ")}` : ""}`;
  }

  // Data about the car in the fields (the link alone is none).
  function vehicleHasData(v) {
    return EST_FIELDS.some((f) => f !== "url" && f !== "isNew" && f !== "priceVatExcl" && v[f] !== "" && v[f] !== null);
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
      const url = /^https:/i.test(value) ? listingUrl(value) : "";
      if (!url) {
        estPaste = { ...noPasteStatus(), text: /^https:/i.test(value) ? "Link nicht lesbar – bitte direkt aus der Adresszeile kopieren." : "Bitte einen https-Link einfügen.", warn: true };
        renderPasteStatus();
        return;
      }
      // Another link while the fields hold a car – one with a link of its own, or one with a dealer
      // wish: most likely the next car, so ask. OK starts it from empty fields (without the wish, which
      // belongs to the other car); Cancel adds the link to the car in the fields, wish included.
      const cur = est.vehicle;
      let onlyLink = false;
      let wishRemoved = false;
      if (url !== cur.url && vehicleHasData(cur) && (cur.url || est.dealerRequest)) {
        if (confirm("Neues Inserat – Felder vom vorherigen Auto leeren?")) {
          wishRemoved = Boolean(est.dealerRequest);
          est.vehicle = emptyEstVehicle();
          est.dealerRequest = null;
        } else {
          onlyLink = true;
        }
      }
      est.vehicle.url = url;
      const hint = L.hintsFromUrl(url);
      if (!onlyLink && !est.vehicle.title.trim() && hint.make) est.vehicle.title = visibleText([hint.make, hint.model].filter(Boolean).join(" "), 200);
      estPaste = {
        ...noPasteStatus(),
        text: "✓ Link gespeichert. AutoScout24 und Autolina sperren automatische Abrufe – darum holst du die Daten direkt im Browser: am Computer per Kopieren & Einfügen oder Lesezeichen-Knopf, am Handy Felder unten ausfüllen.",
        notes: wishRemoved ? ["Händler-Wunsch vom vorherigen Auto entfernt."] : [],
        link: url,
      };
    } else {
      const result = L.parseText(value, est.vehicle.url);
      const taken = result.found.filter((f) => EST_FIELDS.includes(f));
      // Another car (its price, first registration or km differ from the ones filled in): start
      // from an empty vehicle, so nothing of the previous car stays – not its link either.
      const cur = est.vehicle;
      const newCar = ["price", "firstReg", "km"].some((f) => taken.includes(f) && cur[f] !== null && cur[f] !== "" && result.vehicle[f] !== cur[f]);
      if (newCar) est.vehicle = emptyEstVehicle();
      for (const f of taken) est.vehicle[f] = result.vehicle[f];
      if (taken.includes("title")) est.vehicle.title = visibleText(est.vehicle.title, 200).trim();
      est.vehicle.url = listingUrl(est.vehicle.url);
      // A new listing: an earlier dealer wish belongs to another car.
      if (taken.length) est.dealerRequest = null;
      const summary = foundSummary(taken, est.vehicle.isNew, newCar);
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

  // The new inputs show the values in use: what could not be read there is gone.
  function rebuildVehicleCard() {
    const card = $("#est-vehicle-card");
    for (const key of [...estUnreadable.keys()]) if (key !== "dealer") estUnreadable.delete(key);
    estVehicleGen += 1;
    if (card) card.replaceWith(estVehicleCard());
  }

  function estVehicleCard() {
    const v = est.vehicle;
    const put = (key, value, now) => {
      est.vehicle[key] = value;
      estChanged(now);
    };
    // Hidden characters (e.g. a bidi override copied with a listing title) leave the field at once:
    // what it shows is exactly what goes into the offer.
    const title = estTextInput(EST_INPUT.title, v.title, (raw, input) => {
      const clean = visibleText(raw, 200);
      if (clean !== raw) {
        const caret = visibleText(raw.slice(0, input.selectionStart ?? raw.length), 200).length;
        input.value = clean;
        input.setSelectionRange(caret, caret);
      }
      put("title", clean);
    }, { maxlength: "200", placeholder: "z. B. Marke Typ 2.0 Ausstattung" });
    const condition = h("div", { class: "segmented", role: "radiogroup", "aria-label": "Zustand" },
      [["used", "Occasion"], ["new", "Neu"]].map(([value, label]) => {
        const input = h("input", { type: "radio", name: "est-condition", id: `est-condition-${value}`, value, checked: (value === "new") === v.isNew });
        input.addEventListener("change", () => input.checked && put("isNew", value === "new", true));
        return h("label", {}, input, h("span", { text: label }));
      }));
    const firstReg = estValueField("firstReg", monthYearText(v.firstReg), { placeholder: "MM.JJJJ" }, null, monthYearText);
    const km = estValueField("km", v.km === null ? "" : F.number(v.km), { inputmode: "numeric", placeholder: `z. B. ${F.number(41200)}` });
    const ps = estValueField("ps", v.ps === null ? "" : String(v.ps), { placeholder: "z. B. 190 oder 140 kW" });
    const fuel = estSelect(EST_INPUT.fuel, FUEL_OPTIONS, v.fuel, (value) => put("fuel", value, true));
    const gearbox = estSelect(EST_INPUT.gearbox, GEARBOX_OPTIONS, v.gearbox, (value) => put("gearbox", value, true));
    const price = estValueField("price", v.price === null ? "" : F.number(v.price), { inputmode: "decimal", placeholder: `z. B. ${F.number(34900)}`, "aria-required": "true" });
    const vatExcl = checkboxWithId("est-f-vatexcl", "Preis ist exkl. MwSt", v.priceVatExcl, (checked) => put("priceVatExcl", checked, true));
    const newPrice = estValueField("newPrice", v.newPrice === null ? "" : F.number(v.newPrice), { inputmode: "decimal" });
    // A link that is not accepted is not kept either: the ↗ button never opens an old one.
    const url = estValueField("url", v.url, { type: "url", inputmode: "url", placeholder: "https://…" }, (value) => {
      const btn = document.getElementById("est-open-link");
      if (btn) btn.disabled = !value;
    }, (value) => value);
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
      estField("Link zum Inserat", h("div", { class: "inline-row" }, url, open), "url", { inputId: EST_INPUT.url }));
  }

  // Warnings of the estimate at their fields: fix → marked input + note, info → hint. Text that
  // cannot be read is marked the same way, with its own note (the warnings belong to the old value).
  function renderFieldNotes(res) {
    const result = res || lastEstimate;
    const hasPrice = Boolean(result) && result.vehicle.price !== null;
    for (const key of NOTE_FIELDS) {
      const box = document.getElementById(`est-notes-${key}`);
      const input = document.getElementById(EST_INPUT[key]);
      if (!box || !input) continue;
      const unreadable = estUnreadable.get(key);
      const notes = hasPrice && !unreadable ? result.warnings.filter((w) => w.field === key) : [];
      const fix = Boolean(unreadable) || notes.some((w) => w.level === "fix");
      const items = notes.map((w) => h("span", { class: w.level === "fix" ? "est-field-note" : "field-hint", text: w.text }));
      if (unreadable) items.push(h("span", { class: "est-field-note", text: unreadable }));
      // "140 kW" → show what was read.
      else if (key === "ps" && /kw/i.test(input.value) && est.vehicle.ps) items.unshift(h("span", { class: "field-hint", text: `= ${F.number(est.vehicle.ps)} PS` }));
      // A link to another site (a crafted #preis= link, the button used on another page) is kept –
      // but it goes into the offer, so say that it is not a listing of the two portals.
      else if (key === "url" && foreignHost(est.vehicle.url)) items.push(h("span", { class: "field-hint", text: FOREIGN_LINK }));
      box.replaceChildren(...items);
      input.classList.toggle("est-invalid", fix);
      if (fix) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
    }
    // New car: the first registration only counts when it is old (then it has a warning) – or when
    // its text cannot be read (it holds up the transfer, so it must stay visible).
    const reg = document.getElementById("est-wrap-firstReg");
    if (reg) reg.hidden = est.vehicle.isNew && !estUnreadable.has("firstReg") && !(hasPrice && result.warnings.some((w) => w.field === "firstReg" && w.level === "fix"));
    // An estimated new price is shown in the field's hint too: a placeholder alone is easy to miss.
    const newPrice = document.getElementById(EST_INPUT.newPrice);
    const estimated = result?.newPriceEstimated && F.isNum(result.newPriceUsed) ? F.number(result.newPriceUsed) : "";
    if (newPrice) newPrice.placeholder = estimated ? `≈ ${estimated} (geschätzt)` : `z. B. ${F.number(52300)}`;
    const newPriceHint = document.getElementById(`${EST_INPUT.newPrice}-hint`);
    if (newPriceHint) newPriceHint.textContent = `${estimated ? `Geschätzt: ≈\u00a0${estimated}. ` : ""}Echten Neupreis eintragen – macht Versicherung und Unterhalt genauer.`;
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
    if (!on && est.terms.length >= MAX_TERMS) {
      toast(`Höchstens ${MAX_TERMS} Laufzeiten.`);
      return;
    }
    est.terms = on ? est.terms.filter((t) => t !== term) : [...est.terms, term].sort((a, b) => a - b);
    if (!est.terms.includes(est.selectedTerm)) est.selectedTerm = middleTerm(est.terms);
    // A wish whose term is deselected stays: its factor still applies to the other terms.
    $(`#est-term-${term}`)?.setAttribute("aria-pressed", String(!on));
    estChanged(true);
  }

  function estAboCard() {
    const s = state.settings;
    // km as "Andere km" and the stored state take them (100–20'000).
    const kmOptions = intSet([...(s.defaults.kmPackages || []), s.pricing.defaultKm, est.kmPerMonth], 100, 20000);
    const termOptions = intSet([...s.pricing.terms, ...(s.defaults.terms || []), ...est.terms], 1, 120);
    const chip = (id, label, pressed, onClick, data) => {
      const btn = h("button", { type: "button", class: "chip", id, "aria-pressed": pressed ? "true" : "false", text: label, dataset: data });
      btn.addEventListener("click", onClick);
      return btn;
    };
    // 100–20'000 km. kmChip: the km chosen before anything was typed here (back to it when the
    // field is emptied). kmFocus: the km in use when the field got the focus – it counts while the
    // input is invalid, never a valid prefix typed on the way ("25000" passes "2500").
    let kmChip = est.kmPerMonth;
    let kmFocus = est.kmPerMonth;
    const other = h("input", { class: "chip-add est-km-other", type: "text", id: "est-km-other", placeholder: "Andere km", "aria-label": "Andere km", inputmode: "numeric", autocomplete: "off" });
    const readOther = () => {
      const raw = other.value.trim();
      if (!raw) return { empty: true };
      const r = typedNumber(raw, ["km"], false);
      return r && r.n >= 100 && r.n <= 20000 ? { km: r.n } : { bad: true };
    };
    other.addEventListener("input", () => {
      const r = readOther();
      if (!r.bad) other.classList.remove("is-invalid");
      setKm(r.km || (r.empty ? kmChip : kmFocus), false);
    });
    other.addEventListener("focus", () => {
      kmFocus = est.kmPerMonth;
      if (!other.value.trim()) kmChip = est.kmPerMonth;
    });
    other.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && estRenderTimer) renderEstimateResult();
    });
    other.addEventListener("change", () => {
      other.classList.toggle("is-invalid", Boolean(readOther().bad));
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
    const dealer = dealerInput();
    const transfer = h("button", { type: "button", class: "btn btn-primary", id: "est-transfer-toggle", "aria-expanded": "false", "aria-controls": "est-transfer", text: "In Offerte übernehmen…" });
    transfer.addEventListener("click", () => {
      estTransferOpen = !estTransferOpen;
      renderTransferPanel();
      // On a laptop screen the panel would open below the visible part of the result column: bring
      // it into view, scrolling only as far as needed.
      if (estTransferOpen) $("#est-transfer")?.scrollIntoView({ block: "nearest" });
    });
    const copy = h("button", { type: "button", class: "btn", id: "est-copy-button", text: "Händler-Vorschlag kopieren" });
    copy.addEventListener("click", copyDealerProposal);
    // The actions sit right under the table and the insurance line – on a laptop screen they are
    // visible without scrolling – with the transfer panel (and the copy fallback) opening below
    // them; the breakdown with the dealer's wish follows.
    return h("section", { class: "est-result", id: "est-result", "aria-labelledby": "est-result-title" },
      h("h2", { class: "est-result-title", id: "est-result-title", tabindex: "-1", text: "Schätzung" }),
      h("p", { class: "sr-only", id: "est-live", "aria-live": "polite" }),
      h("div", { id: "est-res-banner", hidden: true }),
      h("div", { class: "est-res-main", id: "est-res-main" }),
      h("div", { class: "est-actions" }, transfer, copy),
      h("div", { class: "est-transfer", id: "est-transfer", hidden: true }),
      h("div", { class: "est-copy", id: "est-copy", hidden: true }),
      h("details", { class: "est-breakdown", id: "est-breakdown", open: true },
        h("summary", {}, h("span", { id: "est-bd-title", text: "Aufschlüsselung" }), h("span", { class: "est-bd-sub", text: "CHF pro Monat" })),
        h("div", { class: "est-bd-body", id: "est-bd-body" }),
        h("div", { class: "field est-dealer", id: "est-wrap-dealer" },
          h("label", { class: "field-label", for: EST_INPUT.dealer, text: "Händler verlangt (CHF inkl. MwSt)" }),
          dealer,
          h("span", { class: "field-hint", id: "est-dealer-hint" }),
          h("div", { class: "est-notes", id: "est-notes-dealer" }))),
      h("p", { class: "est-foot", id: "est-foot" }));
  }

  // "Händler verlangt": a wish for the selected term at the selected km (empty = the proposal). The
  // engine scales all terms by the same factor; a wish it cannot use comes back as the warning
  // dealerRequestIgnored. The wish applies on Enter, when the field is left or after a pause – not
  // for every partial amount typed on the way ("1'2" is no wish of CHF 12).
  function dealerInput() {
    const input = h("input", { class: "input", type: "text", id: EST_INPUT.dealer, autocomplete: "off", inputmode: "decimal", "aria-describedby": "est-dealer-hint est-notes-dealer" });
    const gen = estViewGen;
    let before = est.dealerRequest;
    let timer = 0;
    const commit = (explicit) => {
      clearTimeout(timer);
      timer = 0;
      if (gen !== estViewGen) return; // replaced meanwhile
      const t = input.value.trim();
      const term = est.selectedTerm;
      const km = est.kmPerMonth;
      const wish = est.dealerRequest;
      const r = t ? typedChf(t, DEALER_UNREADABLE) : null;
      if (!t) {
        setUnreadable("dealer", null);
        // Empty: no wish for this term and km (a wish made elsewhere stays).
        if (wish && wish.term === term && wish.km === km) est.dealerRequest = null;
      } else if (r.error) {
        // The wish from before this edit counts again, and transfer and copy wait for a readable one.
        est.dealerRequest = before;
        estDealerCtx = `${term}|${km}`;
        setUnreadable("dealer", DEALER_UNREADABLE);
      } else {
        setUnreadable("dealer", null);
        est.dealerRequest = { term, dIncl: r.value, km };
      }
      if (explicit && !r?.error) before = est.dealerRequest;
      estChanged("soon");
    };
    input.addEventListener("focus", () => {
      if (!estUnreadable.has("dealer")) before = est.dealerRequest;
    });
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const t = input.value.trim();
      // Readable again: the mark goes at once; the amount itself waits for the pause.
      if (!t || !typedChf(t, DEALER_UNREADABLE).error) setUnreadable("dealer", null);
      timer = setTimeout(() => commit(false), TYPE_PAUSE);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") commit(true);
    });
    input.addEventListener("change", () => commit(true));
    // A "Bitte prüfen" item held back while typing shows up once the field is left.
    input.addEventListener("blur", () => {
      if (estDealerHidden) estRenderSoon();
    });
    return input;
  }

  // Note under "Händler verlangt": its text cannot be read, or the engine did not use the wish.
  function renderDealerNotes(res) {
    const result = res || lastEstimate;
    const input = document.getElementById(EST_INPUT.dealer);
    const box = $("#est-notes-dealer");
    if (!input || !box) return;
    const note = estUnreadable.get("dealer") || (result?.warnings.find((w) => w.code === "dealerRequestIgnored")?.text ?? "");
    box.replaceChildren(...(note ? [h("span", { class: "est-field-note", text: note })] : []));
    input.classList.toggle("est-invalid", Boolean(note));
    if (note) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  function removeDealerAdjustment() {
    est.dealerRequest = null;
    estUnreadable.delete("dealer");
    const input = document.getElementById(EST_INPUT.dealer);
    if (input) input.value = "";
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
    // Used car without km (empty or 0): the engine estimates them from the age – show those, roughly.
    if (kmEstimated(res)) parts.push(`≈\u00a0${F.number(Math.max(1000, Math.round(res.k0 / 1000) * 1000))}\u00a0km (geschätzt)`);
    else if (v.km !== null) parts.push(`${F.number(v.km)}\u00a0km`);
    if (v.ps) parts.push(`${F.number(v.ps)}\u00a0PS`);
    if (v.fuel) parts.push(FUEL_OPTIONS.find(([key]) => key === v.fuel)[1]);
    if (est.vehicle.gearbox) parts.push(GEARBOX_OPTIONS.find(([key]) => key === est.vehicle.gearbox)[1]);
    if (v.price !== null) parts.push(`${F.chf(v.price)}${v.priceVatExcl ? " exkl. MwSt" : ""}`);
    if (F.isNum(res.newPriceUsed)) parts.push(res.newPriceEstimated ? `Neupreis\u00a0≈\u00a0${F.number(res.newPriceUsed)} (geschätzt)` : `Neupreis\u00a0${F.number(res.newPriceUsed)}`);
    else if (v.newPrice !== null) parts.push(`Neupreis\u00a0${F.number(v.newPrice)}`);
    // Where a link to another site leads (it goes into the offer).
    const host = foreignHost(est.vehicle.url);
    if (host) parts.push(`Link:\u00a0${host}`);
    // The dot ends a line instead of starting the next one.
    return parts.length ? [v.isNew ? "Neu" : "Occasion", ...parts].join("\u00a0· ") : "";
  }

  // Used car with km empty or 0: the engine estimated them from the age.
  function kmEstimated(res) {
    return !res.vehicle.isNew && !(res.vehicle.km > 0) && res.k0 > 0;
  }

  // What a click on a "Bitte prüfen" item does.
  function warningAction(w) {
    if (w.code === "dealerRequestIgnored") return () => focusEstInput(EST_INPUT.dealer);
    if (w.code === "vatFallback") return () => openSettings("defaults");
    return EST_INPUT[w.field] ? () => focusEstInput(EST_INPUT[w.field]) : null;
  }

  // "Bitte prüfen": text that cannot be read first, then the estimate's fix warnings (without a
  // price only the unreadable fields). While the wish is typed, its items wait (no flicker).
  function estFixes(res) {
    const dealerTyping = document.activeElement?.id === EST_INPUT.dealer;
    const items = [...estUnreadable.keys()].map((key) => ({
      code: `unreadable-${key}`,
      field: key,
      level: "fix",
      text: key === "dealer" ? DEALER_UNREADABLE : `${EST_LABEL[key]}: Eingabe bitte prüfen.`,
    }));
    if (res.vehicle.price !== null) items.push(...res.warnings.filter((w) => w.level === "fix"));
    const unique = items.filter((w, i) => items.findIndex((x) => x.text === w.text) === i);
    const shown = unique.filter((w) => !(dealerTyping && (w.code === "dealerRequestIgnored" || w.code === "unreadable-dealer")));
    estDealerHidden = shown.length !== unique.length;
    return shown;
  }

  // Why transfer and copy are not possible ("" = they are).
  function estBlocked(res) {
    const p = state.settings.pricing;
    // Example values – or an imported calculation unticked under "Werte sind geprüft".
    if (p.example) return p.importedAt ? "Kalkulation unter Einstellungen als geprüft markieren" : "Erst echte Werte importieren";
    if (estUnreadable.size) return "Eingaben prüfen";
    if (!res || res.vehicle.price === null) return "Zuerst den Preis im Inserat eintragen";
    // The engine fell back to 8.1 %, the offer would use the stored rate: they would not match.
    if (res.warnings.some((w) => w.code === "vatFallback")) return "MwSt-Satz in den Einstellungen prüfen";
    if (!res.ok) return "Keine gültigen Preise – bitte Eingaben prüfen";
    return "";
  }

  function renderActions(res) {
    const transfer = $("#est-transfer-toggle");
    const copy = $("#est-copy-button");
    if (!transfer || !copy) return;
    const blocked = estBlocked(res || lastEstimate);
    for (const btn of [transfer, copy]) {
      btn.disabled = Boolean(blocked);
      if (blocked) btn.title = blocked;
      else btn.removeAttribute("title");
    }
    if (blocked && estTransferOpen) {
      estTransferOpen = false;
      renderTransferPanel();
    }
    if (blocked) $("#est-copy").hidden = true;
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

  // Why a row has no price, in words under the table (a tooltip alone reaches no keyboard or touch
  // user): "1 Mt., 3 Mte: Zielmarge zu hoch – …", one line per reason.
  function estRowErrors(res) {
    const byText = new Map();
    for (const row of res.rows) if (row.error) byText.set(row.error, [...(byText.get(row.error) || []), mteText(row.term)]);
    if (!byText.size) return null;
    return h("div", { class: "est-row-errors", id: "est-row-errors" },
      [...byText].map(([text, terms]) => h("p", { text: `${terms.join(", ")}: ${text}` })));
  }

  function estTable(res) {
    const p = state.settings.pricing;
    // Example values, or an imported calculation unticked under "Werte sind geprüft".
    const mark = p.example ? (p.importedAt ? " · UNGEPRÜFT" : " · BEISPIEL") : "";
    const na = (row) => h("td", { class: "est-num est-na", title: row.error || "Keine Angabe", text: "–" });
    return h("div", { class: "est-table-wrap" },
      h("table", { class: "est-table" },
        h("caption", { text: `Pro Monat bei ${F.number(res.kmPerMonth)} km/Monat${mark}` }),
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
          const btn = h("button", { type: "button", class: "est-term", id: `est-row-${row.term}`, "aria-pressed": selected ? "true" : "false", text: mteText(row.term) });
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

    // An unreadable wish belongs to the term and km it was typed for.
    if (estUnreadable.has("dealer") && estDealerCtx !== `${est.selectedTerm}|${est.kmPerMonth}`) {
      estUnreadable.delete("dealer");
      const dealer = document.getElementById(EST_INPUT.dealer);
      if (dealer && document.activeElement !== dealer) dealer.value = "";
    }

    renderEstimateBanner();
    const parts = [];
    const readback = readbackText(res);
    if (readback) parts.push(h("p", { class: "est-readback", text: readback }));
    const fixes = estFixes(res);
    if (fixes.length) parts.push(estChecklist(fixes));
    if (!hasPrice) {
      parts.push(h("p", { class: "empty est-empty", text: "Füg ein Inserat ein oder gib den Preis ein – dann siehst du hier Kundenpreis und Händlervergütung pro Laufzeit." }));
    } else {
      if (res.errors.length) parts.push(h("p", { class: "est-error", text: res.errors.join(" ") }));
      if (res.dealerAdjustPct !== 0) {
        // A wish made at another km package: say where it comes from.
        const wish = est.dealerRequest;
        const elsewhere = wish && wish.km !== est.kmPerMonth ? ` · Wunsch bei ${F.number(wish.km)} km` : "";
        // The chip says what is adjusted; its ✕ is the button that removes it (with its own name for
        // screen readers). A click anywhere on the chip does the same for mouse and touch.
        const remove = h("button", { type: "button", class: "est-adjust-remove", id: "est-adjust-remove", "aria-label": "Händler-Anpassung entfernen", title: "Anpassung entfernen – wieder der Vorschlag", text: "✕" });
        const chip = h("span", { class: "chip est-adjust" }, `Händlervergütung ${signed(res.dealerAdjustPct, pctText(Math.abs(res.dealerAdjustPct)))} angepasst${elsewhere}`, " ", remove);
        chip.addEventListener("click", removeDealerAdjustment);
        parts.push(h("div", { class: "est-adjust-row" }, chip));
      }
      if (res.rows.length) {
        parts.push(estTable(res));
        const rowErrors = estRowErrors(res);
        if (rowErrors) parts.push(rowErrors);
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

    renderActions(res);

    clearTimeout(estLiveTimer);
    estLiveTimer = setTimeout(() => {
      const live = $("#est-live");
      if (!live) return;
      live.textContent = row && F.isNum(row.pExcl) ? `${mteText(row.term)}: Kundenpreis ${F.chf(row.pExcl)} exkl. MwSt, Händlervergütung ${F.chf(row.dIncl)} inkl. MwSt.` : "";
    }, 600);
  }

  // The banner over the result: example values (with the import) or an unticked calculation. It is
  // built again only when what it says changes, not with every result: a failed import's line is read
  // out once and stays until the next good import (the toast goes after a few seconds).
  function renderEstimateBanner() {
    const box = $("#est-res-banner");
    if (!box) return;
    const p = state.settings.pricing;
    const failed = p.example && !p.importedAt && pricingImportNote?.ok === false ? pricingImportNote.text : "";
    const key = JSON.stringify([p.example, p.importedAt, p.label, failed]);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    const focus = focusKey(box);
    let banner = null;
    if (p.example && p.importedAt) {
      // Imported, then unticked under "Werte sind geprüft": no example values, but not cleared either.
      banner = h("div", { class: "est-banner", role: "note" },
        h("div", { class: "est-banner-text" }, h("p", { text: `Kalkulation «${p.label}» ist als ungeprüft markiert – Übernahme gesperrt.` })),
        button("Einstellungen öffnen", () => openSettings("pricing"), "btn-primary btn-sm", "est-open-settings"));
    } else if (p.example) {
      const importBtn = button("Werte importieren", () => pickFile(importSettings, { onError: (text) => notePricingImport(false, text) }), "btn-primary btn-sm", "est-import");
      if (failed) importBtn.setAttribute("aria-describedby", "est-import-error");
      banner = h("div", { class: "est-banner", role: "note" },
        h("div", { class: "est-banner-text" },
          h("p", { text: "Beispielwerte – keine echten CARIFY-Zahlen. Importiere zuerst die Kalkulations-Datei (carify-preisschaetzung…json, intern abgelegt)." }),
          failed ? h("p", { class: "est-set-result est-set-error", id: "est-import-error", role: "alert", text: failed }) : null),
        importBtn);
    }
    box.replaceChildren(...(banner ? [banner] : []));
    box.hidden = !banner;
    // Failed again: the focus stays on «Werte importieren» (try another file).
    restoreFocus(box, focus);
  }

  function renderBreakdown(res, row) {
    const box = $("#est-breakdown");
    if (!box) return;
    box.hidden = !row;
    if (!row) return;
    const p = state.settings.pricing;
    const c = row.partsChf;
    $("#est-bd-title").textContent = `Aufschlüsselung ${monthsText(row.term)}`;
    const line = (label, detail, amount, cls) => h("div", { class: `est-bd-row ${cls || ""}` },
      h("dt", {}, label, detail ? h("span", { class: "est-bd-detail", text: ` ${detail}` }) : null),
      h("dd", { text: amount }));
    const amount = (n) => (F.isNum(n) ? F.number(n) : "–");
    const change = row.startNet > 0 ? Math.round((row.endNet / row.startNet - 1) * 100) : 0;
    const body = [
      h("p", { class: "est-bd-context", text: `Fahrzeugwert netto: ${F.chf(Math.round(row.startNet))} heute →\u00a0≈\u00a0${F.number(Math.round(row.endNet))} nach ${mteText(row.term)} (${signed(change, pctText(Math.abs(change)))})` }),
      h("h3", { class: "est-bd-head", text: "Händlervergütung" }),
      h("dl", { class: "est-bd-list" },
        line("Wertverlust", p.depreciationCoveragePct !== 100 ? `(${pctText(p.depreciationCoveragePct)} gedeckt)` : "", amount(c.depreciation)),
        line("Zins", `${pctText(p.interestPct)} auf Ø Fahrzeugwert`, amount(c.interest)),
        line("Service & Verschleiss", "", amount(c.maintenance)),
        line("Steuern & Vignette", "", amount(c.taxes)),
        line("Einlösung & Übergabe", `einmalig ${F.chf(p.oneTime.registration + p.oneTime.handover)}, verteilt`, amount(c.oneTime)),
        c.markup ? line("Händler-Zuschlag", pctText(p.dealerMarkupPct), amount(c.markup)) : null,
        c.adjust ? line("Anpassung", "Händler-Wunsch", signed(c.adjust, F.number(Math.abs(c.adjust)))) : null,
        line("= Händlervergütung exkl. MwSt", "", F.isNum(row.dExcl) ? F.chf(row.dExcl) : "–", "est-bd-sum"),
        line("→ inkl. MwSt", pctText(res.vatRate), F.isNum(row.dIncl) ? F.chf(row.dIncl) : "–", "est-bd-total")),
    ];
    if (row.error || !F.isNum(row.pIncl)) {
      body.push(h("p", { class: "est-error", text: row.error || "Kein Kundenpreis – bitte Eingaben prüfen." }));
    } else {
      // Whole francs that add up to exactly pIncl − dIncl, each within CHF 1 of its exact value.
      const [ins, fee, vat, margin] = splitChf([row.insMonth, row.fee, row.vatShare, row.netMargin], row.pIncl - row.dIncl);
      const pct = F.isNum(row.marginPct) ? `${pctText(row.marginPct)}, Ziel ${pctText(row.targetPct)}` : `Ziel ${pctText(row.targetPct)}`;
      body.push(
        h("h3", { class: "est-bd-head", text: "Kundenpreis" }),
        h("dl", { class: "est-bd-list" },
          line("Händlervergütung inkl. MwSt", "", amount(row.dIncl)),
          line("+ Versicherung", "", amount(ins)),
          line("+ Zahlungsgebühren", pctText(p.paymentFeePct), amount(fee)),
          line("+ MwSt auf CARIFY-Anteil", "", amount(vat)),
          line("+ Marge", `(${pct})`, amount(margin)),
          line("= Kundenpreis inkl. MwSt", "", F.chf(row.pIncl), "est-bd-sum"),
          line("→ exkl. MwSt", "für die Offerte", F.chf(row.pExcl), "est-bd-total")));
    }
    const infos = res.warnings.filter((w) => w.level === "info" && w.code !== "dealerAdjusted");
    if (infos.length) body.push(h("ul", { class: "est-infos" }, infos.map((w) => h("li", { text: w.text }))));
    $("#est-bd-body").replaceChildren(...body);

    // The wish field shows the wish made for this term and km; elsewhere the proposal is the
    // placeholder and the hint names the wish. Text that cannot be read stays to be fixed.
    const input = document.getElementById(EST_INPUT.dealer);
    const wish = est.dealerRequest;
    const wishHere = wish && wish.term === row.term && wish.km === est.kmPerMonth;
    if (input && document.activeElement !== input && !estUnreadable.has("dealer")) {
      input.value = wishHere ? F.number(wish.dIncl) : "";
    }
    if (input) input.placeholder = `Vorschlag ${F.number(row.dInclProposed)}`;
    // The hint names the proposal too: a placeholder is faint and gone once something is typed.
    const hint = $("#est-dealer-hint");
    if (hint) {
      const otherKm = wish && wish.km !== est.kmPerMonth;
      hint.textContent = wish && !wishHere && res.dealerAdjustPct !== 0
        ? `Wunsch ${F.chf(wish.dIncl)} bei ${mteText(wish.term)}${otherKm ? ` und ${F.number(wish.km)} km` : ""} – gilt anteilig für alle Laufzeiten${otherKm ? " und KM-Pakete" : ""}. Vorschlag für ${mteText(row.term)}: ${F.chf(row.dInclProposed)}.`
        : `Leer = Vorschlag (${F.chf(row.dInclProposed)}). Ein Betrag für ${mteText(row.term)} passt alle Laufzeiten anteilig an.`;
    }
    renderDealerNotes(res);
  }

  // Whole francs for amounts that add up to `total` (largest remainder): together exactly the total,
  // each within CHF 1 of its exact value. Cents in the total (a wish with cents) go to the last one.
  function splitChf(values, total) {
    const whole = Math.round(total);
    const cents = P.round2(total - whole);
    const out = values.map((v) => Math.floor(v + 1e-9));
    let rest = whole - out.reduce((sum, n) => sum + n, 0);
    const order = values.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
    for (let k = 0; rest > 0; k = (k + 1) % order.length, rest -= 1) out[order[k]] += 1;
    for (let k = order.length - 1; rest < 0; k = (k + order.length - 1) % order.length, rest += 1) out[order[k]] -= 1;
    out[out.length - 1] = P.round2(out[out.length - 1] + cents);
    return out;
  }

  // ---- transfer into an offer

  function transferKmOptions() {
    return intSet([...(state.settings.defaults.kmPackages || []), est.kmPerMonth, ...est.transferKms], 100, 20000);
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
        if (!on && est.transferKms.length >= MAX_TRANSFER_KMS) {
          toast(`Höchstens ${MAX_TRANSFER_KMS} KM-Pakete pro Offerte.`);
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
      // Estimated prices: for a new offer and for the open one (unticked, the open offer stays as it is).
      checkboxWithId("est-tr-indicative", "Offerte als «indikativ» markieren", estTransferIndicative, (v) => {
        estTransferIndicative = v;
      }),
      h("div", { class: "est-transfer-actions" },
        isOffer ? button("Zur offenen Offerte hinzufügen", () => transferEstimate("open"), "btn-sm", "est-to-open") : null,
        button("Neue Offerte", () => transferEstimate("new"), "btn-primary btn-sm", "est-to-new")),
      isOffer ? h("p", { class: "field-hint", text: `Offen: ${docTitle(state.doc)}` }) : null,
    ];
    box.replaceChildren(...items.filter(Boolean));
  }

  // The vehicle for the offer: one price per term and km package (CHF/month excl. VAT), insurance
  // included in the price (no surcharge). Every km package is computed as the view shows it
  // (estimateAt): the dealer wish exactly at its own km, its factor at all others – the same prices
  // whichever km chip is selected right now.
  function offerVehicleFromEstimate() {
    const s = state.settings;
    const main = computeEstimate();
    if (estBlocked(main)) return null;
    const terms = main.rows.map((r) => r.term);
    const kms = intSet(est.transferKms.length ? est.transferKms : [est.kmPerMonth], 1, 20000);
    const factor = wishFactor();
    const results = new Map(kms.map((km) => [km, km === est.kmPerMonth ? main : estimateAt(km, factor)]));
    const car = main.vehicle;
    const v = M.newVehicle(s, kms, terms);
    v.model = visibleText(car.title, 200).trim();
    // Model year: a new car is this year's; a used one has the year of its first registration – if
    // that is known and not in the future. An estimated age gives no year.
    const regOk = /^\d{4}-\d{2}$/.test(car.firstReg) && !main.warnings.some((w) => w.code === "firstRegFuture");
    v.year = car.isNew ? today().slice(0, 4) : regOk ? car.firstReg.slice(0, 4) : "";
    v.fuel = OFFER_FUEL[car.fuel] || "";
    v.gearbox = OFFER_GEARBOX[est.vehicle.gearbox] || "";
    v.link = listingUrl(car.url);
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
    if (!v) {
      // Blocked meanwhile (e.g. a field just marked as unreadable): show why.
      renderEstimateResult();
      return;
    }
    flushEstimateSave();
    const indicative = estTransferIndicative;
    if (mode === "open" && state.doc?.type === "offer") {
      let index = 0;
      update((d) => {
        // Replace the untouched starter vehicle instead of adding next to it.
        const first = d.offer.vehicles[0];
        if (d.offer.vehicles.length === 1 && !first.model.trim() && !M.offerOptions(d).length) d.offer.vehicles = [v];
        else d.offer.vehicles.push(v);
        index = d.offer.vehicles.length - 1;
        if (indicative) d.offer.indicative = true;
      }, { structural: true });
      hideEstimate({ restoreScroll: false });
      setView("edit");
      // Keyboard and screen reader users continue at the car that was added.
      const sec = $("#sec-vehicles");
      if (sec) {
        sec.open = true;
        const card = sec.querySelectorAll(".card")[index];
        card?.querySelector("input, select, textarea")?.focus({ preventScroll: true });
        card?.scrollIntoView({ block: "nearest" });
      }
      toast("Fahrzeug zur Offerte hinzugefügt – Preise prüfen.");
      return;
    }
    const doc = M.newDocument("offer", state.settings, today());
    doc.ownerId = defaultOwner();
    doc.offer.vehicles = [v];
    doc.offer.indicative = indicative;
    addDoc(doc);
    hideEstimate({ restoreScroll: false });
    setView("edit");
    toast("Offerte erstellt – Kunde ergänzen, Preise prüfen.");
    focusFirstField();
  }

  // ---- dealer proposal (no customer price, margin or insurance)

  function dealerProposalText(res) {
    const v = res.vehicle;
    const head = [visibleText(v.title, 200).trim() || "Fahrzeug"];
    if (v.isNew) head.push("Neu");
    else if (v.firstReg) head.push(`EZ ${monthYearText(v.firstReg)}`);
    // Only a real km value (an estimate from the age is no information for the dealer).
    if (v.km > 0) head.push(`${F.number(v.km)} km`);
    const link = listingUrl(v.url);
    const lines = [
      `${head.join(", ")}${link ? ` – ${link}` : ""}`,
      `Vorschlag Händlervergütung pro Monat bei ${F.number(res.kmPerMonth)} km/Monat:`,
    ];
    for (const row of res.rows) {
      if (F.isNum(row.dIncl) && F.isNum(row.dExcl)) lines.push(`${monthsText(row.term)}: CHF ${F.number(row.dIncl)} inkl. MwSt (${F.number(row.dExcl)} exkl.)`);
    }
    return lines.join("\n");
  }

  async function copyDealerProposal() {
    const res = computeEstimate();
    if (estBlocked(res)) {
      renderEstimateResult();
      return;
    }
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

  // hash: "#preis=…" from the address bar (init reads it before anything else, see there).
  function handleHash(hash) {
    if (typeof hash !== "string" || !hash.startsWith("#preis=")) return;
    // Out of the address bar at once. (The browser's history keeps the address it opened: the
    // bookmarklet leaves out contact lines – e-mail, phone, street address, seller or account name –
    // and a page title with contact data, see README and collectListing.)
    if (location.hash.startsWith("#preis=")) history.replaceState(null, "", location.pathname + location.search);
    let result = null;
    try {
      const payload = hash.length <= 200000 ? L.decodePayload(hash) : null;
      result = payload ? L.fromPayload(payload) : null;
    } catch {
      result = null;
    }
    if (!result) {
      toast(HASH_UNREADABLE);
      return;
    }
    if (result.versionMismatch) {
      toast("Bitte Lesezeichen-Knopf neu einrichten.");
      return;
    }
    const taken = result.found.filter((f) => EST_FIELDS.includes(f));
    const vehicle = emptyEstVehicle();
    for (const f of taken) vehicle[f] = result.vehicle[f];
    vehicle.title = visibleText(vehicle.title, 200).trim();
    vehicle.url = listingUrl(result.vehicle.url);
    // No car in it – neither a price nor a name (an empty or a crafted link): the current estimate
    // stays as it is.
    if (vehicle.price === null && !vehicle.title) {
      toast(HASH_UNREADABLE);
      return;
    }
    // A name only – the page title, or the name in a portal link – and nothing about the car itself
    // (price, first registration, km, power): most likely the button was clicked on a page that is no
    // listing (a guide, a webmail). Nothing of it replaces the estimate, nor reaches other tabs.
    if (vehicle.price === null && !vehicle.firstReg && vehicle.km === null && vehicle.ps === null) {
      toast(HASH_NO_CAR);
      return;
    }
    // A new car: replace the vehicle, keep the subscription options.
    if (!estimateOpen()) est = loadEstimate();
    est.vehicle = vehicle;
    est.dealerRequest = null;
    saveEstimateNow();
    try {
      localStorage.setItem(KEYS.bookmarklet, "1");
    } catch {
      /* private mode: the guide just keeps its first title */
    }
    showEstimate({ keepState: true });
    const summary = foundSummary(taken, vehicle.isNew, false);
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
    window.addEventListener("hashchange", () => handleHash(location.hash));
    // While the Preisschätzung is shown the skip link leads to its heading – without a #… in the address.
    $(".skip-link").addEventListener("click", (e) => {
      if (!estimateOpen()) return;
      e.preventDefault();
      $("#est-title")?.focus();
    });
    // A press under way (see estRenderSoon). Released one tick later, after its click.
    document.addEventListener("pointerdown", () => {
      estPointerDown = true;
    }, true);
    for (const type of ["pointerup", "pointercancel"]) {
      document.addEventListener(type, () => setTimeout(() => {
        estPointerDown = false;
      }, 0), true);
    }
    // A toast shown inside a dialog stays visible when the dialog closes.
    for (const dialog of document.querySelectorAll("dialog")) {
      dialog.addEventListener("close", () => {
        const el = $("#toast");
        if (dialog.contains(el)) document.body.append(el);
      });
    }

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
      } else if (e.key === KEYS.estimate && estimateOpen()) {
        // E.g. the bookmarklet opened a car in a new tab. Take it over, unless this tab has an edit
        // that is not saved yet: that one stays on screen, but is not written over the other tab's
        // data now (the next edit here would) – reopening the view shows the other one.
        if (estSaveTimer) {
          clearTimeout(estSaveTimer);
          estSaveTimer = 0;
          toast("In einem anderen Tab geändert – Ansicht neu öffnen, um es zu sehen.");
          return;
        }
        est = loadEstimate();
        renderEstimate({ keepScroll: true });
      }
    });
  }

  function init() {
    // A listing from the bookmarklet (#preis=…) leaves the address bar before anything else happens
    // (nothing below waits for the web fonts first); it is read once the page is built.
    const listingHash = location.hash.startsWith("#preis=") ? location.hash : "";
    if (listingHash) history.replaceState(null, "", location.pathname + location.search);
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
    // The listing opens the Preisschätzung after the first preview was paginated with the workspace
    // visible – or after 1.5 s: slow or stalled web fonts never hold up the import (the preview is
    // paginated again when the Preisschätzung is left).
    const firstPreview = renderPreview().catch((err) => console.error(err));
    Promise.race([firstPreview, new Promise((resolve) => setTimeout(resolve, 1500))]).then(() => {
      try {
        handleHash(listingHash);
      } catch (err) {
        console.error(err);
        toast(HASH_UNREADABLE);
      }
      document.body.dataset.ready = "1";
    });
  }

  init();
})();
