# Offerten & Verträge

Erstellt Offerten und Auto-Abo-Verträge für Geschäftskunden im CARIFY-Design, als A4-PDF.
Statische Seite (`public/`), keine Dependencies, kein Server: alle Daten bleiben im Browser (localStorage).

Aufbau wie die bisherigen Dokumente:

| Dokument | Inhalt |
| --- | --- |
| **Offerte** | Deckblatt, Begleitbrief, «Warum ein Firmenwagen im Abo?», Preistabelle (Fahrzeug × Mindestlaufzeit × KM-Paket), optional Seite «Zusatzoptionen» |
| **Vertrag** | Auto-Abo Vertrag (1 Seite): Parteien, Fahrzeuge, Konditionen, Aborate, Unterschriften. Arten: *Neu*, *Anpassung* (neu ausgestellter Vertrag), *Übernahme* («Vertragsanpassung») |

Sprachen: Deutsch, Français, Italiano, English.

## Bedienung

1. **Einstellungen importieren** (einmal pro Browser): Firmenadresse, Team, Texte, Logo, Fahrzeugkatalog.
   Die Datei liegt intern (z. B. Google Drive), **nie im Repo**. Ohne Import arbeitet die App mit neutralen Platzhaltertexten.
   Für die [Preisschätzung](#preisschätzung) kommt die Kalkulations-Datei dazu.
2. **Neu → Offerte**: Kunde, Fahrzeuge (aus dem Katalog oder neu), Preise erfassen. Preise lassen sich aus
   Excel/Google Sheets in die Preistabelle einfügen. Die Checkliste oben zeigt, was noch fehlt.
3. **PDF erstellen** → im Druckdialog «Als PDF speichern». Der Dateiname ist schon gesetzt
   (`Offerte Nachname (Firma).pdf`, `CARIFY Vertrag - Firma.pdf`; italienische Dokumente:
   `Offerta Nachname (Firma).pdf`, `CARIFY Contratto - Firma.pdf`).
4. **Vertrag erstellen** (bei der Offerte): gewählte Variante anklicken – Kunde, Fahrzeug, KM-Package,
   Laufzeit und Aborate werden übernommen. Vertragsnummer und Abobeginn ergänzen.
5. **E-Mail-Text**: Vorlage «Offerte senden», «Nachfassen» oder «Vertrag senden» kopieren oder im Mailprogramm öffnen.

Entwürfe werden automatisch gespeichert (Entwürfe → öffnen, duplizieren, löschen, Backup).

Gut zu wissen:

- **Katalog** ist alphabetisch sortiert (Auswahl in der Offerte und Einstellungen).
- **Datum der Offerte** folgt automatisch dem heutigen Tag («Immer heutiges Datum»), bis es von Hand geändert wird.
- **Abobeginn pro Fahrzeug** (optional) in Offerte und Vertrag; im Vertrag gilt sonst der Abobeginn unter «Konditionen».
- **Fix / Flex** pro Laufzeit in der Offerte; die Spalte erscheint, sobald ein Wert gesetzt ist. Im Vertrag ist das der **Package Type** und steht nur einmal: als Zeile, wenn alle Modelle denselben haben, sonst als Spalte der Fahrzeugtabelle. Ein Vertrag aus der Offerte übernimmt Fix/Flex als Package Type; pro Modell lässt er sich nur bei mehreren Modellen abweichend setzen.
- **Preise inkl. MwSt** = exkl. × 1.081, auf ganze Franken aufgerundet (keine Kommazahlen). Im Vertrag rechnet Umschalten exkl. ↔ inkl. alle Beträge um; Mehrkilometer (CHF/km) bleiben auf den Rappen genau.
- **Versicherungs-Upgrade «beim Fahrzeug»** steht unter dem Modell (bei unterschiedlichen Beträgen je Laufzeit).
- **Vertrag mit mehreren Modellen**: kompakte Tabelle; passt er nicht auf eine Seite, setzt die App Schrift und Abstände automatisch enger.
- **Sprache** pro Dokument (Deutsch, Français, Italiano, English); ein Vertrag aus der Offerte übernimmt sie. Die Texte
  pro Sprache stehen unter Einstellungen → Texte. Hat die Einstellungs-Datei für eine Sprache keine Texte (ältere Dateien
  haben kein `texts.it`), gelten dafür die neutralen Standardtexte der App – die Texte der anderen Sprachen bleiben, wie
  sie sind. Eigene italienische Texte: unter Einstellungen → Texte → «Italiano» anpassen und die Einstellungen wieder
  exportieren. Bilder aus dem Design-Paket gelten für alle Sprachen (Text im Bild wird nicht übersetzt).

## Preisschätzung

Knopf **Preisschätzung** oben neben «＋ Neu»: Inserat rein – Händlervergütung und Kundenpreis raus. Für ein Auto aus einem
Inserat (AutoScout24, Autolina) schätzt die App pro Laufzeit die **Händlervergütung** (deckt Wertverlust, Zins,
Unterhalt, Steuern und Einlösung des Händlers) und den **Kundenpreis**. Mit «In Offerte übernehmen» landet das Auto
samt Preisen in einer neuen oder der offenen Offerte, die dann als «indikativ» markiert ist (abwählbar). Es sind
Richtwerte: Händlervergütung vor dem Versand mit dem Händler klären. Ein Wunsch des Händlers («Händler verlangt») gilt
für die Laufzeit und das KM-Paket, für die er eingetragen ist; die übrigen Laufzeiten und KM-Pakete passt die App
anteilig an.

So kommt das Inserat in die App:

1. **Text einfügen**: auf dem Inserat Ctrl+A, Ctrl+C (Mac: ⌘), in der App bei «Inserat einfügen» Ctrl+V. Die App liest
   Preis, Erstzulassung, km, PS, Treibstoff, Getriebe und Neupreis heraus. Der eingefügte Text wird nicht gespeichert.
2. **Lesezeichen-Knopf** «CARIFY Preis»: einmal in die Lesezeichenleiste ziehen, dann auf dem Inserat anklicken – die
   Schätzung öffnet sich schon ausgefüllt in einem neuen Tab. Nur am Computer und nur mit der Online-Version (https).
   In der App selbst zeigt ein Klick auf den Knopf nur einen Hinweis (auch mit der mittleren Maustaste) – er ist zum
   Ziehen da.
3. **Link**: wird beim Fahrzeug gespeichert und in die Offerte übernommen – ohne `#…`-Teil und ohne Tracking-Parameter;
   Marke und Modell liest die App wenn möglich aus dem Link. Den Rest füllst du von Hand aus, z. B. am Handy. Führt der
   Link nicht zu AutoScout24 oder Autolina, steht unter dem Feld «Link führt nicht zu AutoScout24 oder Autolina – bitte
   prüfen.» und die Kurzübersicht zeigt, wohin er führt.

Ist schon ein Auto erfasst (mit Link oder mit Händler-Wunsch) und du fügst den Link eines anderen Inserats ein, fragt die
App, ob sie die Felder leeren soll: OK = neues Auto (Felder und Händler-Wunsch leer), Abbrechen = gleiches Auto, nur der
Link kommt dazu. Erstzulassung geht auch kurz: `06.24` = 06.2024 (zweistellige Jahre bis nächstes Jahr = 20xx, sonst 19xx).

**Warum holt die App das Inserat nicht selbst?** AutoScout24 und Autolina sperren automatische Abrufe von Servern, und
die App ruft absichtlich keine fremden Seiten ab (kein Server, CSP `connect-src 'self'`). Darum werden die Daten im
eigenen Browser gelesen: Der Lesezeichen-Knopf nimmt auf der Seite, auf der du klickst, die Fahrzeugangaben und den
sichtbaren Text – Zeilen mit Telefonnummer, E-Mail, Strassenadresse oder Verkäufer- und Kontonamen lässt er weg, ebenso
einen Seitentitel mit Kontaktdaten – und öffnet die App mit diesen Daten im URL-Hash (`#preis=…`). Ist die Seite nicht
von AutoScout24 oder Autolina, fragt er zuerst nach und lässt Tracking- und Sitzungs-Parameter aus dem Link weg. Der
Hash geht nie an einen Server: Die App nimmt ihn beim Start sofort aus der Adresszeile, prüft jeden Wert und speichert
nur die erkannten Fahrzeugwerte, nie den Text. Den Verlauf des Browsers kann sie nicht leeren – dort bleibt die
geöffnete Adresse wie jede besuchte Seite (bei Bedarf den Eintrag im Verlauf löschen). Darum den Knopf nur auf
Inseraten anklicken. Bringt er weder Preis noch Bezeichnung mit, bleibt die Schätzung, wie sie ist, und die App meldet
«Inserat-Daten konnten nicht gelesen werden.». Bringt er nur eine Bezeichnung (den Seitentitel oder den Namen im Link),
aber weder Preis noch Erstzulassung, km oder PS – etwa auf einer Seite, die kein Inserat ist –, bleibt sie ebenso, und
die App fragt «Keine Fahrzeugdaten gefunden – ist das ein Inserat?».

**So wird gerechnet** (pro Monat und Laufzeit, Details in `public/lib/pricing.js`):

- **Wertverlust**: Restwert-Kurve aus Marktdaten nach Alter, Kilometerstand und Antrieb (Elektro verliert schneller) –
  Wert heute minus Wert am Laufzeitende, × Abdeckung in %.
- **Zins** auf den Ø-Fahrzeugwert während der Laufzeit.
- **Unterhalt**: Fixbetrag pro Monat + Rappen pro km (bei teureren Autos mehr).
- **Steuern & Vignette** pro Jahr, plus Anteil pro PS.
- **Einlösung & Übergabe**: einmalig, auf die Laufzeit verteilt. Die Summe (optional + Händler-Zuschlag) ist die
  Händlervergütung, aufgerundet auf ganze Franken.
- **Versicherung** = Grundbetrag pro Jahr + % vom Neupreis. Fehlt der Neupreis, schätzt ihn die App aus Preis, Alter und km.
- **Kundenpreis** über die Netto-Marge-Formel: so hoch, dass nach Händlervergütung, Versicherung, Zahlungsgebühren und
  MwSt auf den CARIFY-Anteil mindestens die **Mindestmarge der Laufzeit** bleibt.
- **Rundung**: Kundenpreis exkl. MwSt auf ganze Franken aufgerundet (wahlweise auf 5 oder 10 CHF), inkl. MwSt wie überall in der App.

### Kalkulations-Datei

Die echten Werte (Mindestmargen, Kostensätze, Versicherung, Restwert-Kurve) stehen in einer privaten JSON-Datei mit
`"schema": "carify-preisschaetzung/1"`. Sie liegt intern wie die Einstellungs-Datei, **nie im Repo**.

- **Import**: **Einstellungen → Preisschätzung → «Kalkulation importieren»** oder direkt in der Preisschätzung beim
  Hinweis «Beispielwerte» auf **Werte importieren**. Ersetzt nur die Kalkulation; Team, Texte und Katalog bleiben.
  Umgekehrt behält ein Import der Einstellungen die Kalkulation – ausser die Datei bringt eine eigene mit, die nicht als
  Beispielwerte markiert ist. Diese prüft die App genauso streng wie die Kalkulations-Datei; ist sie unvollständig oder
  ungültig, bleibt die bisherige, und die Meldung sagt warum.
- Die Datei wird streng geprüft: Unbekannte oder fehlende Felder und Werte ausserhalb des erlaubten Bereichs meldet die
  App mit Namen und übernimmt dann gar nichts. Nichts wird still korrigiert. Die Meldung bleibt unter Einstellungen →
  Preisschätzung stehen (und beim Hinweis «Beispielwerte»), bis eine Kalkulation übernommen ist.
- **«Kalkulation exportieren»** schreibt sie wieder als Datei (`carify-preisschaetzung-JJJJ-MM-TT.json`). Einzelne Werte
  lassen sich unter Einstellungen → Preisschätzung anpassen – eine Eingabe, die keine gültige Zahl ist (z. B. «5 %»),
  wird nicht gespeichert, der Wert von vorher bleibt. Der Export der Einstellungen enthält die Kalkulation auch.
- Aufbau wie `DEFAULT_PARAMS` in `public/lib/pricing.js` (kommentiert). Ein vollständiges Beispiel mit erfundenen
  Zahlen: `test/fixtures/pricing.fake.json`.

**Beispielwerte**: Ohne Import rechnet die App mit öffentlichen Beispielwerten – keine CARIFY-Zahlen. Dann zeigt die
Preisschätzung den Hinweis «Beispielwerte – keine echten CARIFY-Zahlen», die Tabelle ist als BEISPIEL markiert, und
«In Offerte übernehmen» sowie «Händler-Vorschlag kopieren» sind gesperrt, bis die Kalkulation importiert ist (oder die
Werte unter Einstellungen als geprüft markiert sind). Ist bei einer importierten Kalkulation «Werte sind geprüft»
abgewählt, steht in der Tabelle UNGEPRÜFT statt BEISPIEL, und beides bleibt gesperrt, bis das Häkchen wieder gesetzt ist.

## Lokal

```sh
npm test        # Unit-Tests (node:test)
npm run e2e     # Playwright-Durchlauf mit Fake-Daten, Screenshots + PDFs nach $SCREENSHOT_DIR
npm run dev     # http://127.0.0.1:8899
```

`public/index.html` funktioniert auch direkt per Doppelklick (file://), ohne Server.

## Deploy auf Netlify

Eigene Netlify-Site für diesen Ordner:

1. **Base directory = `offerten`** (hier liegt `netlify.toml`, Publish = `public`).
2. Keine Env vars nötig: Die Seite enthält keine Firmen- oder Kundendaten. Die kommen erst im Browser per Import dazu.
3. Optional Zugriffsschutz (Netlify Password Protection / Team-Login), damit die App nicht öffentlich auffindbar ist.
   `robots.txt` und `X-Robots-Tag` verhindern die Indexierung bereits.

## Daten & Datenschutz

Das Repo ist **öffentlich**. Darum:

- Keine echten Kundendaten, Preise, Adressen, Vertragstexte oder Logos im Code. Tests nutzen nur
  `test/fixtures/settings.fake.json` und `test/fixtures/pricing.fake.json` (fiktiv, erfundene Zahlen).
- Firmendaten stehen in der Einstellungs-Datei (`carify-einstellungen*.json`, `*.local.json` sind in `.gitignore`).
- Margen, Kostensätze und Versicherung der Preisschätzung kommen nur über die Kalkulations-Datei in den Browser;
  im Code stehen nur Beispielwerte. Die `.gitignore` im Wurzelordner des Repos hält Kalkulations-, Einstellungs-,
  Design- und Entwürfe-Dateien in jedem Ordner und in den üblichen Schreibweisen heraus (`carify-preisschaetzung*.json`,
  `Carify-Preisschätzung*.JSON` …); die Test-Fixtures (`*.fake.json`) sind davon nicht betroffen.
- Die App sendet nichts ins Internet (CSP `default-src 'self'`, Schrift Inter lokal unter `public/fonts/`, SIL OFL).

## Einstellungs-Datei

JSON mit `"schema": "carify-offerten/1"`. Fehlende Felder werden mit Standardwerten ergänzt.

| Feld | Inhalt |
| --- | --- |
| `company` | Name, rechtlicher Name, Adresse (für den Vertrag) |
| `team[]` | `name`, `role`, `phone`, `email` – Absender im Begleitbrief |
| `defaults` | KM-Pakete, Laufzeiten, MwSt-Satz, Gültigkeit, Mehrkilometer, Kündigungsfrist, Insurance-Packages, Package Types |
| `branding` | `logo`, `coverImage`, `coverLayout` (`bottom` oder `page`), `chartImage`, `whyImage` (Data-URLs), `references[]`, `referenceLogos[]`, `badges[]` (optional mit `image`) |
| `catalog[]` | Fahrzeuge mit Preismatrix (`kms`, `rows[{months, prices, insurance}]`) |
| `pricing` | Kalkulation der Preisschätzung wie in der Kalkulations-Datei (`schema` darf fehlen), dazu `example` (Beispielwerte ja/nein) und `importedAt`. Fehlt sie, hat sie nur Beispielwerte oder ist sie unvollständig bzw. ungültig (streng geprüft wie die Kalkulations-Datei), bleibt beim Import die Kalkulation im Browser |
| `texts.de/fr/it/en` | Alle Texte. Platzhalter `{{…}}`, `**fett**`, Leerzeile = Absatz, `• ` = Aufzählung. Fehlt eine Sprache, gelten dafür die Standardtexte |

Alles lässt sich auch in der App unter **Einstellungen** bearbeiten und wieder exportieren.

### Design-Paket

Original-Grafiken (Deckblatt-Collage, Grafik «Kosten vs. Bindung», Fahrzeuggrafik, Badges, Referenzlogos) kommen als eigenes Paket `carify-design.json` (Schema `carify-offerten-design/1`, nur `branding`). Import unter **Einstellungen → Daten & Import → Design importieren**; Team, Katalog und Texte bleiben unverändert. Das Paket gehört wie die Einstellungsdatei **nicht** ins Repository (`.gitignore`).

## Code

| Datei | Aufgabe |
| --- | --- |
| `public/lib/format.js` | CHF-, Zahlen- und Datumsformat (de-CH, fr-CH, it-CH, en-CH) |
| `public/lib/pricing.js` | Preisschätzung: Händlervergütung, Versicherung und Kundenpreis pro Laufzeit, Beispielwerte, Prüfung der Kalkulations-Datei |
| `public/lib/defaults.js` | Neutrale Standard-Einstellungen und Texte |
| `public/lib/model.js` | Datenmodell, abgeleitete Werte, Validierung, Dateiname, E-Mail-Text, Import von Einstellungen, Design und Kalkulation |
| `public/lib/listing.js` | Inserat lesen: eingefügter Text, Lesezeichen-Knopf (URL-Hash), Hinweise aus dem Link |
| `public/lib/render.js` | A4-Seiten mit automatischem Seitenumbruch |
| `public/document.css` | Dokument-Design (Bildschirm und Druck) |
| `public/app.js`, `styles.css` | Editor, Vorschau, Dialoge |
