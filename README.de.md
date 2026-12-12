# guthaben-agent

Coding-Agent auf dem Claude Agent SDK, der aus dem API-Guthaben zahlt statt aus dem Abo-Wochenlimit.

Ein Befehl, ein Auftrag, ein Projektordner: `agent "<auftrag>"` lässt Claude im angegebenen Ordner lesen, suchen, Dateien ändern und Befehle ausführen. Abgerechnet wird über `ANTHROPIC_API_KEY` (API-Guthaben der Organisation), nie über die Claude-Abo-Anmeldung.

Seit 0.2.0 gibt es einen zweiten Anbieter: Mit `--anbieter gemini` geht ein Auftrag ohne Dateizugriff an Gemini über die Antigravity CLI `agy` (Abo-Kontingent, kein API-Schlüssel). Auftragsformat, Ergebnisdatei, Exit-Codes und Kostenliste sind für beide gleich; siehe [Zweiter Anbieter](#zweiter-anbieter-gemini-über-die-antigravity-cli).

## Einrichtung

1. Node 20 oder neuer, dann im Repo:
   ```
   npm install
   ```
2. API-Schlüssel als Pane-Geheimnis anlegen: Projekt `claude-api`, Name `ANTHROPIC_API_KEY`
   (Pane → Einstellungen → Secrets). Prüfen mit `runpane secrets list`.
3. Repo-Ordner in den `PATH` aufnehmen, dann ist `agent` überall aufrufbar:
   - Windows (cmd, PowerShell): `agent.cmd`
   - Git Bash: `agent` (Shellskript)

Beide Startskripte rufen `runpane secrets exec --project claude-api --only ANTHROPIC_API_KEY -- node src/cli.js …` auf. Das Git-Bash-Skript nimmt dafür das sh-Shim `~/.pane/bin/runpane`, nicht `runpane.cmd`. Der Schlüssel landet nur in der Umgebung dieses einen Prozesses, er wird nie ausgegeben, protokolliert oder in Dateien geschrieben.

## Benutzung

```
agent "<auftrag>" [--ordner <pfad>] [--modell sonnet|opus|haiku] [--budget <dollar>] [--max-runden <n>]
agent --auftrag-datei <pfad> [Optionen]
agent --anbieter gemini "<auftrag>" [--modell carbon|neon|hydrogen] [--aufwand low|medium|high|xhigh] [--zeitlimit <s>]
agent --kosten
agent --stand [--json]
```

| Option | Standard | Bedeutung |
|---|---|---|
| `--auftrag-datei` | | Auftrag aus einer UTF-8-Datei statt als Text, für mehrzeilige Aufträge; schließt den Text-Auftrag aus |
| `--ordner` | aktueller Ordner | Arbeitsordner, in dem der Agent arbeitet |
| `--modell` | `sonnet` | `sonnet` = claude-sonnet-5-5, `opus` = claude-opus-5-5, `haiku` = claude-haiku-5-5 |
| `--budget` | `2` | harte Kostengrenze in $ je Auftrag (SDK-Option `maxBudgetUsd`) |
| `--max-runden` | `30` | höchstens so viele Runden (SDK-Option `maxTurns`) |
| `--anbieter` | `claude` | `claude` oder `gemini` (siehe unten) |
| `--ergebnis-datei` | | Ergebnis zusätzlich als JSON in diese Datei, gleiches Format für beide Anbieter |
| `--kosten` | | Claude: Summe heute, diesen Monat, gesamt; Gemini: Läufe und Tokens; dazu die letzten 20 Läufe |
| `--stand` | | ein Blick auf beide Töpfe: Gemini-Kontingente und Claude-Kosten heute und im Monat; mit `--json` maschinenlesbar |

Beispiele:

```
agent "Schreib Tests für src/kosten.js und lass sie laufen" --ordner C:\Projekte\mein-projekt
agent "Benenne die Funktion foo in bar um, überall" --modell haiku --budget 0.5
agent "Finde den Fehler in der Anmeldung und behebe ihn" --modell opus --budget 5 --max-runden 60
agent --auftrag-datei C:\Projekte\mein-projekt\auftrag.md --ordner C:\Projekte\mein-projekt --max-runden 60
agent --kosten
```

**Mehrzeilige Aufträge immer über `--auftrag-datei`.** `agent.cmd` läuft über cmd.exe, und cmd.exe schneidet ein Argument am ersten Zeilenumbruch ab und verwirft alles dahinter, auch die folgenden Optionen. Das Git-Bash-Skript `agent` reicht Zeilenumbrüche zwar korrekt weiter, die Datei ist aber auf beiden Wegen sicher. Enthält ein Text-Auftrag Zeilenumbrüche, warnt `agent`.

Im Kopf der Ausgabe stehen Modell, Ordner, Budget, Rundenzahl sowie Zeilenzahl, Länge und die ersten 80 Zeichen des Auftrags. So sieht man sofort, ob er vollständig angekommen ist. Während des Laufs steht im Terminal knapp, welches Werkzeug auf welche Datei zugreift. Am Ende kommen der Ergebnistext, die Kosten in $ und die Tokens.

### Ergebnisdatei und Exit-Codes

Mit `--ergebnis-datei <pfad>` schreibt `agent` für beide Anbieter dasselbe JSON (die Ausgabe im Terminal bleibt):

```json
{"anbieter":"gemini","modell":"gemini-4-neon-medium","status":"fehler","fehlerart":"leer","ergebnis":"…","dauer_s":3.1,"verbrauch":{"eingabe":10176,"ausgabe":109,"denken":100},"zeitpunkt":"2026-12-12T14:30:05.290Z"}
```

`status` ist `ok` oder `fehler`, `fehlerart` gibt es nur bei Fehlern. `verbrauch.eingabe` zählt Cache-Tokens mit, `verbrauch.ausgabe` bei Gemini auch die Denk-Tokens (`denken` nennt ihren Anteil). Bei Claude steht statt `denken` der Wert `kosten_usd`. Auch Eingabefehler landen in der Datei, sofern ihr Pfad lesbar war.

| Exit | `fehlerart` | Bedeutung | Was der Aufrufer tun kann |
|---|---|---|---|
| 0 | | erledigt | |
| 2 | `eingabe` | falsche Option, kein Schlüssel, Auftragsdatei fehlt | Aufruf korrigieren |
| 3 | `anbieter`, `kontingent` | Anbieter nicht erreichbar oder Fehler, Kontingent oder `--budget` erschöpft | anderen Anbieter nehmen |
| 4 | `leer`, `verweigert` | leere Antwort, bei Gemini oft weil es Dateien lesen wollte | Inhalt in den Auftrag legen, neu stellen |
| 5 | `zeit` | Zeitlimit überschritten | kleiner schneiden oder `--zeitlimit` erhöhen |

Bei Claude zählen `abgebrochen` (u. a. falsche Schlüsselquelle, Rundengrenze) als `anbieter` und `budget` als `kontingent`, beides Exit 3 (bis 0.1.0 war das Exit 1).

## Protokoll

Jeder Lauf wird als eine Zeile in `%USERPROFILE%\.guthaben-agent\laeufe.jsonl` angehängt:

```json
{"zeit":"2026-12-05T22:40:00.000Z","anbieter":"claude","ordner":"C:\\Projekte\\x","modell":"claude-haiku-5-5","auftrag":"…","kosten_usd":0.0123,"tokens":{"eingabe":100,"ausgabe":50,"cache_lesen":10,"cache_schreiben":5},"ergebnis":"ok"}
```

`ergebnis` ist `ok`, `abgebrochen` oder `budget`, bei Gemini `ok` oder die `fehlerart`. Gemini-Zeilen haben `kosten_usd: 0` und die Tokens `eingabe`, `ausgabe`, `denken`, `cache_lesen`. Zeilen ohne `anbieter` (vor 0.2.0) zählen als `claude`. Die Kosten sind die Schätzung des SDK (`total_cost_usd`), keine Rechnung; maßgeblich bleibt die Abrechnung in der Claude Console.

## Was der Agent darf

- Werkzeuge: Read, Write, Edit, Glob, Grep, Bash. Freigegeben ohne Rückfrage (`permissionMode: 'dontAsk'` mit diesen sechs als erlaubt); alles andere wird verweigert, nie nachgefragt.
- Dateiwerkzeuge nur im Arbeitsordner: Ein eigener PreToolUse-Wächter verweigert Pfade außerhalb. Git-Bash-Pfade wie `/c/Projekte/x` liest er unter Windows als `C:\Projekte\x`. Das Suchmuster von Grep ist ein Regex und wird nicht als Pfad geprüft, das von Glob schon.
- Kein `git push`: Sperrregel `Bash(git push:*)`, derselbe Wächter (fängt auch `git -C x push`), plus Systemanweisung.
- Geladen wird nur die Projektebene des Zielordners (`settingSources: ['project']`, also dessen `CLAUDE.md` und `.claude/settings.json`). Nichts aus `~/.claude`: keine Nutzer-Einstellungen, Hooks, Plugins, Skills oder MCP-Server (`strictMcpConfig`, eigener `CLAUDE_CONFIG_DIR`).

## Warum nie das Abo bezahlt

1. Ohne `ANTHROPIC_API_KEY` bricht `agent` sofort ab, bevor das SDK überhaupt geladen wird.
2. Der Claude-Code-Prozess des SDK bekommt eine bereinigte Umgebung: Alle `ANTHROPIC_*`- und `CLAUDE_CODE_*`-Variablen außer `ANTHROPIC_API_KEY` werden entfernt (u. a. `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_USE_BEDROCK/VERTEX/FOUNDRY`, `ANTHROPIC_PROFILE`, `ANTHROPIC_BASE_URL`).
3. `CLAUDE_CONFIG_DIR` zeigt auf `%USERPROFILE%\.guthaben-agent\claude-config`. Dort liegt keine `.credentials.json`, die Abo-Anmeldung aus `%USERPROFILE%\.claude` wird also gar nicht gefunden. Liegt dort doch eine, bricht `agent` ab.
4. Laut Vorrangliste der Claude-Code-Anmeldung steht `ANTHROPIC_API_KEY` vor `CLAUDE_CODE_OAUTH_TOKEN` und vor der Abo-Anmeldung aus `/login`; im nicht-interaktiven Betrieb wird der Schlüssel immer benutzt, wenn er gesetzt ist (https://code.claude.com/docs/en/authentication, Abschnitt „Authentication precedence“).
5. Kontrolle zur Laufzeit: Meldet die `init`-Nachricht des SDK als `apiKeySource` etwas anderes als `ANTHROPIC_API_KEY`, wird der Lauf sofort abgebrochen.
6. `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` nimmt den Schlüssel aus der Umgebung der Bash-Befehle des Agenten.

## Zweiter Anbieter: Gemini über die Antigravity CLI

`--anbieter gemini` gibt den Auftrag an Gemini über `agy`, die Kommandozeile von Google Antigravity. Bezahlt wird aus dem Abo-Kontingent des angemeldeten Google-Kontos, ein API-Schlüssel ist nicht nötig. Gedacht für Aufträge, deren Inhalt vollständig im Auftrag steht: Text prüfen, zusammenfassen, Entwürfe, Zweitmeinung zu eingefügtem Code.

Einrichtung:

1. Antigravity CLI installieren (getestet mit `agy` 1.5.30) und `agy` in den `PATH` legen.
2. Einmal `agy login` ausführen. Prüfen mit `agy usage` und `agent --stand`.
3. Gemini braucht den Claude-Schlüssel nicht. `agent.cmd` und `agent` holen ihn trotzdem über `runpane secrets exec`, er wird aber nicht an `agy` weitergegeben. Ohne Pane-Geheimnis geht `node src/cli.js --anbieter gemini …`.

| Option | Standard | Bedeutung |
|---|---|---|
| `--modell` | `neon` | `carbon`, `neon` oder `hydrogen` |
| `--aufwand` | `medium` | `low`, `medium`, `high`, `xhigh` (`carbon` nur bis `high`); ergibt das Modell `gemini-4-<modell>-<aufwand>` |
| `--zeitlimit` | `300` | Sekunden, danach wird `agy` samt Unterprozessen beendet (Exit 5) |

`--ordner`, `--budget` und `--max-runden` gelten nur für Claude und werden bei Gemini mit einer Meldung abgelehnt, ebenso `--aufwand` und `--zeitlimit` bei Claude.

Sicherheitsmodell:

- `agy` läuft immer mit `--mode plan` (Planungsmodus, ändert keine Dateien) und in einem frisch angelegten, leeren Temp-Ordner, der danach gelöscht wird. Der Ordner des Nutzers wird nie übergeben.
- Der Inhalt gehört in den Auftrag. Dem Auftrag wird fest vorangestellt: „Nutze keine Werkzeuge und lies keine Dateien. Alles Nötige steht in diesem Auftrag.“ Will Gemini trotzdem Dateien per Bash lesen, verweigert der Planungsmodus das und die Antwort ist leer; `agent` meldet das als Fehler (`leer` oder `verweigert`), auch wenn `agy` `SUCCESS` sagt.
- `agy.exe` wird ohne Shell gestartet, der Auftrag geht als ein Argument hinein. Zeilenumbrüche, Anführungszeichen und Umlaute kommen unverändert an (für den Weg über `agent.cmd` gilt trotzdem: mehrzeilig nur per `--auftrag-datei`).
- `agy` bekommt eine Umgebung ohne `ANTHROPIC_*`- und `CLAUDE_CODE_*`-Variablen.
- Bewusst nicht benutzt: `--disable-slash-commands`. `agy` 1.5.30 warnt, dass `--mode plan` damit wirkungslos wird.

Grenzen:

- `agy` legt Gesprächsverlauf und Pläne in seinem eigenen Ordner im Benutzerprofil ab, nicht im Temp-Ordner. Was im Auftrag steht, landet also dort und bei Google.
- Wie `agy` bei erschöpftem Kontingent antwortet, ist nicht dokumentiert. `agent` wertet jeden Status ungleich `SUCCESS`, Exit ungleich 0 und nicht lesbares JSON als Fehler; erwähnt der Rohtext „quota“, „rate limit“, „exhausted“ oder 429, heißt die Fehlerart `kontingent`, sonst `anbieter`. Der Rohtext steht gekürzt im Ergebnis.
- Bittet man Gemini um eine Handlung (Datei anlegen, Befehl ausführen), antwortet es im Planungsmodus mit einem Plan statt mit einem Ergebnis.
- `agent --stand` zeigt für Claude nur die Kosten aus der eigenen Kostenliste, nicht den Kontostand in der Claude Console.

## Grenzen

- Bash läuft unter nativem Windows ohne Sandbox (die Claude-Code-Sandbox gibt es nur für macOS, Linux und WSL2). Der Wächter sperrt Dateiwerkzeuge außerhalb des Ordners, Bash-Befehle können aber technisch überall lesen und schreiben. Nur auf eigene Projekte loslassen.
- Hooks aus `.claude/settings.json` des Zielordners werden mitgeladen (Projektebene).
- `--budget` wird vom SDK nach jeder Antwort geprüft; der letzte Schritt kann die Grenze leicht überschreiten.

## Tests

```
npm test
```

Die Tests laufen ohne echte API: Das SDK wird durch eine nachgebaute `query`-Funktion ersetzt, `agy` durch eine nachgebaute Startfunktion.
