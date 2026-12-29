# HubSpot-Connector

Remote-MCP-Server für Claude. Claude legt damit Antwortentwürfe als **interne Kommentare** in
HubSpot-Inbox-Threads ab. Alle, die in der Inbox arbeiten, sehen den Entwurf im Thread, passen ihn an
und senden die Antwort selbst aus HubSpot. Der Connector schickt nie eine Mail.

Eine Netlify Function (`netlify/functions/mcp.mjs`, Pfad `/mcp`), keine Dependencies.

## Tools

| Tool               | Was es tut                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| `post_reply_draft` | Prüft das Format und legt den Entwurf als internen Kommentar in einen Thread (`threadId`, übrige Felder im nächsten Abschnitt). |
| `assign_thread`    | Weist einen Thread einer Person zu, HubSpot benachrichtigt sie (`threadId`, `userId` = HubSpot-User-ID). |

- Kanäle: E-Mail, Formulare, Livechat und WhatsApp. Der Kommentar ist überall intern. Das Ergebnis nennt
  den Kanal (`channel`).
- WhatsApp: Freitext geht nur bis 24 Stunden nach der letzten Kundennachricht. Ist sie älter, weist das
  Ergebnis darauf hin, dass HubSpot dann ein WhatsApp-Template verlangt.
- Threads finden und lesen läuft weiter über den offiziellen HubSpot-Connector in Claude
  (`search_conversations`, Feld `threadId`, nicht `conversationId`).
- Vor jedem Schreiben liest der Connector den Thread und prüft, ob dessen Inbox in `ALLOWED_INBOX_IDS`
  steht. Archivierte Threads lehnt er ab.
- Einen abgelegten Kommentar kann der Connector weder ändern noch löschen. HubSpots API löscht nur ganze
  Threads. Eine Korrektur kommt darum als neuer Kommentar.
- `userId` ist die HubSpot-User-ID (`hs_internal_user_id`), nicht die Owner-ID.

## Format der Entwürfe

Das Team soll den Entwurf kopieren und senden können. Weil ein Kommentar stehen bleibt, prüft
`post_reply_draft` das Format, bevor es etwas in HubSpot schreibt (`lib/format.mjs`). Passt etwas nicht, wird
nichts abgelegt, und die Meldung sagt, was zu ändern ist.

- `draft` (Pflicht): die fertige Antwort, ohne Betreff und Varianten.
  - Die letzte Zeile ist auf jedem Kanal die Unterschrift des Teams: `CARIFY Team`, französisch
    `Votre équipe CARIFY`, italienisch `Il team CARIFY`. Davor steht kein Name und kein Titel.
  - Wir-Form, also kein «ich», «I», «je» oder «mi» ausserhalb von Zitaten und Links. Knöpfe und Menüs stehen
    darum in «», etwa «Meine Buchungen».
  - Keine Platzhalter (`<Betrag>`, `[Datum]`, `XX`), kein Markdown, keine Emojis, keine Gedankenstriche.
- `note` (Pflicht): höchstens 3 Zeilen und 500 Zeichen, ohne Gedankenstriche. Zuerst, worum es geht, dann
  entweder `Kann raus.` oder `Erst klären: Person (Frage?).` Tage stehen als Datum da, nie als «heute» oder
  «morgen».
- `customerMessageGerman` und `draftGerman`: das Gespräch auf Deutsch, Pflicht bei jeder Fremdsprache ausser
  Englisch und immer beide zusammen. Es steht im Kommentar unter dem Entwurf und ist als intern markiert.
- `to` und `subject` (optional): nur wenn Empfänger oder Betreff vom Thread abweichen. Auch der Betreff steht
  ohne Platzhalter und Gedankenstriche.

Erkannt wird nur, was eindeutig ist: Namen nach einer üblichen Grussformel, gängiges Markdown und von den
Fremdsprachen Französisch und Italienisch, an Anrede, Gruss oder Unterschrift. Kurz antworten, nichts
Unbestätigtes zusagen und Schweizer Schreibweise stehen nur in den Feldbeschreibungen (`lib/tools.mjs`).
Hierher gehört nur die Form. Was wir antworten (Konditionen, Zuständigkeiten, Vorlagen), steht im Skill und nie
in diesem öffentlichen Repo.

## Sicherheit

Das Repo ist **öffentlich**. Darum:

- Keine Schlüssel, keine Kundendaten und keine echten IDs im Code. Tests und Dev-Server nutzen Fake-Daten.
- Der Connector schreibt nur Kommentare (`type: COMMENT`), nie Nachrichten an Kunden, und nur in erlaubte Inboxen.
- Zugriff nur mit dem Connector-Token im Header `Authorization: Bearer <token>` (Vergleich in konstanter
  Zeit). Netlify begrenzt auf 60 Requests pro Minute und IP.
- Die Function antwortet nur im Context «production» (und `netlify dev`). Deploy Previews und Branch
  Deploys bleiben aus.
- Keine Entwurfstexte oder HubSpot-Antworten in den Logs.

## Deploy auf Netlify: Checkliste

1. **HubSpot Service Key** (Super Admin oder Recht «Developer tools access»):
   Settings > Integrations > Service Keys > Create service key.
   - Name z. B. «Claude Antwortentwürfe», Scopes `conversations.read` und `conversations.write`.
   - Key kopieren (Show > Copy) und direkt in Netlify einfügen, nirgends sonst ablegen.
2. **Netlify-Projekt:** Add new project > Import an existing project > GitHub > dieses Repo.
   - **Branch** = der Branch mit diesem Ordner (nach dem Merge der Standard-Branch).
   - **Base directory = `hubspot-connector`.** Ohne Base directory findet Netlify diese `netlify.toml`
     nicht. Kein Build command nötig.
3. **Env vars** (Project configuration > Environment variables):

   | Variable                  | Pflicht | Inhalt                                                                     |
   | ------------------------- | ------- | -------------------------------------------------------------------------- |
   | `HUBSPOT_SERVICE_KEY`     | ja      | Service Key aus Schritt 1                                                  |
   | `CONNECTOR_TOKEN`         | ja      | Zufälliger Schlüssel, mind. 32 Zeichen (z. B. aus dem Passwortmanager)     |
   | `ALLOWED_INBOX_IDS`       | ja      | Erlaubte Inbox-IDs, kommagetrennt (z. B. `111,222`), oder `*` für alle      |
   | `HUBSPOT_PORTAL_ID`       | nein    | HubSpot Account-ID, für Links zum Thread                                   |
   | `HUBSPOT_UI_DOMAIN`       | nein    | `app-eu1.hubspot.com` für EU-Accounts (Standard `app.hubspot.com`)         |
   | `HUBSPOT_API_BASE`        | nein    | Standard `https://api.hubapi.com`                                          |
   | `COMMENT_SENDER_ACTOR_ID` | nein    | Nur falls HubSpot einen Absender für Kommentare verlangt: `A-<User-ID>`    |
   | `ALLOWED_ORIGINS`         | nein    | Browser-Origins, Standard `https://claude.ai,https://claude.com`           |

   - `HUBSPOT_SERVICE_KEY` und `CONNECTOR_TOKEN` als **Secret** markieren und **nur für den Context
     «Production»** setzen.
   - Nach jeder Änderung neu deployen.
4. **Deploy Previews von Forks:** auf «Require approval» oder ganz aus stellen
   (Project configuration > Build & deploy > Deploy Previews).
5. **Claude** (Owner der Organisation): Admin settings > Connectors > Add custom connector.
   - URL: `https://<projekt>.netlify.app/mcp`
   - Sign-in: «API key» bzw. «No sign-in», unter **Request headers** den Header `authorization` mit dem
     Wert `Bearer <CONNECTOR_TOKEN>`.
   - Danach können alle Mitglieder den Connector unter Settings > Connectors verbinden.
6. **Test:** In Claude einen Entwurf in einen Test-Thread legen lassen und den Kommentar im Thread prüfen.
   Der Kommentar bleibt stehen, darum einen Thread wählen, in dem das nicht stört.

## Lokal

```sh
npm test                         # Unit-Tests (node:test)
npm run dev -- --mock-hubspot    # http://127.0.0.1:8890/mcp gegen ein Fake-HubSpot, Token steht im Log

# Kompatibilität mit den offiziellen MCP-Clients (nur für den Check installieren, nie committen):
npm i --no-save --no-package-lock @modelcontextprotocol/client @modelcontextprotocol/sdk
npm run sdk-check
```

## Protokoll

MCP Streamable HTTP, zustandslos, eine JSON-Antwort pro Request (keine SSE-Streams, GET und DELETE
antworten 405). Unterstützt:

- **2026-07-28** ohne Handshake: `server/discover`, `tools/list`, `tools/call`. Die Header
  `MCP-Protocol-Version`, `Mcp-Method` und `Mcp-Name` müssen zum Body passen, sonst 400 (`-32020`).
- **2025-11-25, 2025-06-18, 2025-03-26** mit `initialize`, ohne Session-ID.

## Fehlerbilder

| Meldung                                          | Ursache                                                         |
| ------------------------------------------------ | --------------------------------------------------------------- |
| 401 beim Verbinden                               | Token in Claude passt nicht zu `CONNECTOR_TOKEN`                |
| `Connector not configured: …`                    | Env var fehlt oder ist ungültig (die Meldung nennt sie)          |
| `Connector disabled in deploy context …`         | Aufruf auf einem Deploy Preview statt der Production-URL        |
| Tool-Fehler `Nothing was posted. Fix this …`     | Entwurf, Hinweis oder Übersetzung passt nicht zum Format, die Meldung sagt, was zu ändern ist |
| Tool-Fehler `… may be in the thread anyway …`    | HubSpot hat nicht rechtzeitig geantwortet. Erst im Thread nachsehen, sonst steht der Entwurf doppelt |
| Tool-Fehler 403                                  | Service Key ohne `conversations.read` / `conversations.write`   |
| Tool-Fehler `… which this connector may not write to` | Inbox fehlt in `ALLOWED_INBOX_IDS`                         |
| Tool-Fehler `HubSpot has no thread …`            | `conversationId` statt `threadId` verwendet                     |
| HubSpot 400, Hinweis auf `senderActorId`         | `COMMENT_SENDER_ACTOR_ID` setzen                                |
