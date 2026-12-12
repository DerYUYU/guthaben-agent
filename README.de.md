# guthaben-agent

Coding-Agent auf dem Claude Agent SDK, der aus dem API-Guthaben zahlt statt aus dem Abo-Wochenlimit.

Ein Befehl, ein Auftrag, ein Projektordner: `agent "<auftrag>"` lässt Claude im angegebenen Ordner lesen, suchen, Dateien ändern und Befehle ausführen. Abgerechnet wird über `ANTHROPIC_API_KEY` (API-Guthaben der Organisation), nie über die Claude-Abo-Anmeldung.

Seit 0.2.0 gibt es einen zweiten Anbieter: Mit `--anbieter gemini` geht ein Auftrag ohne Dateizugriff an Gemini über die Antigravity CLI `agy` (Abo-Kontingent, kein API-Schlüssel). Auftragsformat, Ergebnisdatei, Exit-Codes und Kostenliste sind für beide gleich; siehe [Zweiter Anbieter](#zweiter-anbieter-gemini-über-die-antigravity-cli).

Seit 0.3.0 schickt `--anbieter antigravity` dieselbe Art Auftrag an Claude Opus 5.5 oder Sonnet 5.5 in Antigravity, auf demselben `agy`-Weg mit denselben Sicherungen, bezahlt aus dem eigenen Kontingent „Claude and GPT models“ des Google-Abos; siehe [Dritter Anbieter](#dritter-anbieter-claude-über-antigravity).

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
agent --anbieter antigravity "<auftrag>" [--modell opus|sonnet] [--aufwand low|medium|high] [--zeitlimit <s>]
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
| `--anbieter` | `claude` | `claude`, `gemini` oder `antigravity` (siehe unten) |
| `--ergebnis-datei` | | Ergebnis zusätzlich als JSON in diese Datei, gleiches Format für alle Anbieter; der Ordner muss schon da sein |
| `--kosten` | | Claude: Summe heute, diesen Monat, gesamt; Gemini und Claude über Antigravity getrennt: Läufe und Tokens; dazu die letzten 20 Läufe |
| `--stand` | | ein Blick auf alle Töpfe: agy-Kontingente (Gemini, Claude über Antigravity) und Claude-API-Kosten heute und im Monat; mit `--json` maschinenlesbar (Felder siehe unten) |
| `--hilfe` | | alle Optionen und Exit-Codes; auch `-h` und `--help` |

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

Mit `--ergebnis-datei <pfad>` schreibt `agent` für alle Anbieter dasselbe JSON (die Ausgabe im Terminal bleibt):

```json
{"anbieter":"gemini","modell":"gemini-4-neon-medium","status":"fehler","fehlerart":"leer","ergebnis":"…","dauer_s":3.1,"verbrauch":{"eingabe":10176,"ausgabe":109,"denken":100},"zeitpunkt":"2026-12-12T14:30:05.290Z"}
```

`status` ist `ok` oder `fehler`, `fehlerart` gibt es nur bei Fehlern. `verbrauch.eingabe` zählt Cache-Tokens mit, `verbrauch.ausgabe` bei den `agy`-Modellen auch die Denk-Tokens (`denken` nennt ihren Anteil). Bei Claude über Antigravity meldet `agy` die Cache-Tokens zusätzlich zu `input_tokens`, `agent` zählt sie deshalb dazu. Bei Claude steht statt `denken` der Wert `kosten_usd`. Auch Eingabefehler landen in der Datei, sofern ihr Pfad lesbar war.

Der Ordner der Datei muss schon da sein. Eine Datei aus einem früheren Lauf wird zu Beginn gelöscht: Liegt nach dem Lauf eine Datei da, gehört sie zu diesem Lauf. Lässt sie sich nicht schreiben, endet `agent` mit Exit 2 und das Ergebnis steht nur in der Ausgabe.

| Exit | `fehlerart` | Bedeutung | Was der Aufrufer tun kann |
|---|---|---|---|
| 0 | | erledigt | |
| 1 | keine Ergebnisdatei | unerwarteter Fehler im Werkzeug selbst | Meldung auf stderr lesen |
| 2 | `eingabe` | falsche Option, kein Schlüssel, Auftragsdatei fehlt, Auftrag für `agy` zu lang, Ergebnisdatei nicht schreibbar | Aufruf korrigieren |
| 3 | `anbieter`, `kontingent` | Anbieter nicht erreichbar oder Fehler, Kontingent oder `--budget` erschöpft | anderen Anbieter nehmen |
| 4 | `leer`, `verweigert` | leere Antwort, bei `agy` oft weil das Modell Dateien lesen wollte | Inhalt in den Auftrag legen, neu stellen |
| 5 | `zeit` | Zeitlimit überschritten | kleiner schneiden oder `--zeitlimit` erhöhen |

Bei Claude zählen `abgebrochen` (u. a. falsche Schlüsselquelle, Rundengrenze) als `anbieter` und `budget` als `kontingent`, beides Exit 3 (bis 0.1.0 war das Exit 1).

### Stand als JSON

`agent --stand --json` gibt genau ein JSON-Objekt auf stdout aus, immer mit denselben Feldern, und endet mit Exit 0, auch wenn `agy` fehlt:

```json
{"zeitpunkt":"2026-12-12T14:52:34.736Z","gemini":{"erreichbar":true,"fehler":null,"gruppen":[{"name":"Gemini Models","anbieter":"gemini","toepfe":[{"fenster":"weekly","frei_prozent":98,"zuruecksetzung":"2026-12-19T14:18:46Z"},{"fenster":"5h","frei_prozent":97,"zuruecksetzung":"2026-12-12T19:18:46Z"}]},{"name":"Claude and GPT models","anbieter":"antigravity","toepfe":[{"fenster":"weekly","frei_prozent":100,"zuruecksetzung":null},{"fenster":"5h","frei_prozent":100,"zuruecksetzung":null}]}]},"claude":{"heute_usd":0.0123,"laeufe_heute":1,"monat_usd":0.4,"laeufe_monat":12}}
```

`gemini.erreichbar` sagt, ob `agy usage` geantwortet hat. Wenn nicht, steht der Grund in `gemini.fehler` und `gruppen` ist leer; sonst ist `fehler` `null`. Die Namen der Gruppen und die Fenster (`weekly`, `5h`) kommen unverändert von `agy`. Jede Gruppe trägt `anbieter`, den Wert für `--anbieter`, der aus ihr zahlt (`gemini` für „Gemini Models“, `antigravity` für „Claude and GPT models“), oder `null` bei einer Gruppe, die `agent` nicht kennt. Der Schlüssel `gemini` enthält alle `agy`-Gruppen; er behält seinen Namen, damit bestehende Aufrufer weiter funktionieren. `frei_prozent` ist eine ganze Zahl von 0 bis 100 oder `null`, wenn `agy` keinen Wert nennt; `zuruecksetzung` ist eine UTC-Zeit oder `null`. `claude` zählt nur die Läufe aus der eigenen Kostenliste.

## Protokoll

Jeder Lauf wird als eine Zeile in `%USERPROFILE%\.guthaben-agent\laeufe.jsonl` angehängt:

```json
{"zeit":"2026-12-05T22:40:00.000Z","anbieter":"claude","ordner":"C:\\Projekte\\x","modell":"claude-haiku-5-5","auftrag":"…","kosten_usd":0.0123,"tokens":{"eingabe":100,"ausgabe":50,"cache_lesen":10,"cache_schreiben":5},"ergebnis":"ok"}
```

`ergebnis` ist `ok`, `abgebrochen` oder `budget`, bei Gemini und Antigravity `ok` oder die `fehlerart`. Diese Zeilen haben `kosten_usd: 0` und die Tokens `eingabe`, `ausgabe`, `denken`, `cache_lesen`. Zeilen ohne `anbieter` (vor 0.2.0) zählen als `claude`. Die Kosten sind die Schätzung des SDK (`total_cost_usd`), keine Rechnung; maßgeblich bleibt die Abrechnung in der Claude Console.

Mehrere Läufe dürfen gleichzeitig laufen: Jede Zeile wird in einem Stück angehängt (gemessen mit 12 Prozessen zugleich, keine zerrissene Zeile). Lässt sich die Datei bei einem Gemini-Lauf nicht schreiben, gibt es nur eine Warnung und das Ergebnis bleibt.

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
| `--zeitlimit` | `300` | Sekunden (höchstens 86400), danach wird `agy` samt Unterprozessen beendet (Exit 5); `agent` kehrt wenige Sekunden nach dem Limit zurück, auch wenn ein Unterprozess hängt |

`--ordner`, `--budget` und `--max-runden` gelten nur für Claude und werden bei Gemini mit einer Meldung abgelehnt, ebenso `--aufwand` und `--zeitlimit` bei Claude.

Sicherheitsmodell:

- `agy` läuft immer mit `--mode plan` (Planungsmodus, ändert keine Dateien) und in einem frisch angelegten, leeren Temp-Ordner, der danach gelöscht wird. Der Ordner des Nutzers wird nie übergeben.
- Der Inhalt gehört in den Auftrag. Dem Auftrag wird fest vorangestellt: „Nutze keine Werkzeuge und lies keine Dateien. Alles Nötige steht in diesem Auftrag.“ Will Gemini trotzdem Dateien per Bash lesen, verweigert der Planungsmodus das und die Antwort ist leer; `agent` meldet das als Fehler (`leer` oder `verweigert`), auch wenn `agy` `SUCCESS` sagt.
- `agy.exe` wird ohne Shell gestartet, der Auftrag geht als ein Argument hinein. Zeilenumbrüche, Anführungszeichen und Umlaute kommen unverändert an (für den Weg über `agent.cmd` gilt trotzdem: mehrzeilig nur per `--auftrag-datei`).
- Aus dem Aufruf gelangen nur das Modell (feste Liste) und der Auftrag zu `agy`. Der Auftrag beginnt immer mit dem vorangestellten Satz, er kann also weder als Option noch als Slash-Befehl gelesen werden; der Planungsmodus lässt sich über `agent` nicht abschalten.
- `agy` bekommt eine bereinigte Umgebung: ohne `ANTHROPIC_*`, `CLAUDE*` und `PANE_*` (Schlüssel und Reste der aufrufenden Sitzung), ohne `AGY_*`, `ANTIGRAVITY_*`, `GEMINI_*` und `GOOGLE_*` (mit `GEMINI_API_KEY` oder `AGY_ADC_AUTH` würde `agy` über einen Schlüssel oder ein Cloud-Projekt abrechnen statt über das Abo; nur `AGY_CA_CERT` bleibt, für Firmen-Proxys) und ohne alles, dessen Name nach einem Geheimnis aussieht (Token, Secret, Passwort, Key, Credential).
- Bewusst nicht benutzt: `--disable-slash-commands` (`agy` 1.5.30 warnt, dass `--mode plan` damit wirkungslos wird) und die Übergabe des Auftrags über stdin (bei `agy` 1.5.30 ließ sich nicht nachweisen, dass `--mode plan` dort gilt). Warnt `agy`, dass der Modus nicht gilt, verwirft `agent` die Antwort (Fehlerart `anbieter`).

Grenzen:

- `agy` legt Gesprächsverlauf und Pläne in seinem eigenen Ordner im Benutzerprofil ab, nicht im Temp-Ordner (bei `agy` 1.5.30 unter `%USERPROFILE%\.gemini\antigravity-cli`, als Gespräch und als Mitschrift). Was im Auftrag steht, landet also dort und bei Google. `agent` selbst schreibt wie bei Claude nur die ersten 120 Zeichen des Auftrags in die Kostenliste.
- Während des Laufs steht der Auftrag in der Befehlszeile von `agy` und ist damit für andere Programme auf demselben Rechner sichtbar (Prozessliste).
- Wie `agy` bei erschöpftem Kontingent antwortet, ist nicht dokumentiert. `agent` wertet jeden Status ungleich `SUCCESS`, Exit ungleich 0 und nicht lesbares JSON als Fehler; erwähnt der Rohtext „quota“, „rate limit“, „exhausted“ oder 429, heißt die Fehlerart `kontingent`, sonst `anbieter`. Der Rohtext steht gekürzt im Ergebnis.
- Bittet man Gemini um eine Handlung (Datei anlegen, Befehl ausführen), antwortet es im Planungsmodus mit einem Plan statt mit einem Ergebnis.
- Länge: Der Auftrag geht als Argument an `agy`, und Windows nimmt je Prozessstart höchstens 32.766 Zeichen. Für den Auftrag bleiben rund 32.600 Zeichen, bei vielen Anführungszeichen weniger (jedes zählt doppelt). Längere Aufträge lehnt `agent` vor dem Start als Eingabefehler ab (Exit 2) und nennt, wie viele Zeichen zu viel sind.
- Das Zeitlimit ist unter Windows geprüft. Unter Linux und macOS beendet es nur `agy` selbst, nicht dessen Unterprozesse.
- `agent --stand` zeigt für Claude nur die Kosten aus der eigenen Kostenliste, nicht den Kontostand in der Claude Console.

## Dritter Anbieter: Claude über Antigravity

`--anbieter antigravity` gibt den Auftrag an Claude Opus 5.5 oder Sonnet 5.5 in Google Antigravity, über denselben `agy`-Aufruf wie Gemini. Gedacht für die Zeit, in der das Wochenlimit des Claude-Abos knapp wird: klar umrissene, unkritische Aufträge, deren Inhalt vollständig im Auftrag steht, bezahlt aus dem eigenen Kontingent „Claude and GPT models“ des Google-Abos (`agent --stand` zeigt es).

**Vor der Nutzung lesen:**

- Antigravity verlangt für Claude-Modelle eingeschaltete Datenerfassung. Der Auftrag geht an Google und kann dort verwendet werden. Nur unkritische Inhalte schicken: keine Kundendaten, Zugangsdaten, privaten Notizen oder sonst Vertrauliches.
- Das Modell hat dort keine Projektregeln, Skills oder MCP-Server und keinen Dateizugriff. Alles Nötige gehört in den Auftrag.

| Option | Standard | Bedeutung |
|---|---|---|
| `--modell` | `sonnet` | `opus` oder `sonnet` |
| `--aufwand` | `medium` | `low`, `medium` oder `high` (kein `xhigh`); ergibt das Modell `claude-<modell>-5-5-<aufwand>` |
| `--zeitlimit` | `300` | wie bei Gemini |

Alles andere teilt sich der Anbieter mit Gemini, es gibt nur einen Code-Pfad: Planungsmodus, leerer Temp-Ordner, Start ohne Shell, bereinigte Umgebung, Längenprüfung, Zeitlimit, Fehlerarten, Prüfung auf die Moduswarnung, Ergebnisdatei und Exit-Codes. Läufe stehen mit `anbieter: "antigravity"` in der Kostenliste, `agent --kosten` zeigt sie getrennt. `--ordner`, `--budget` und `--max-runden` werden wie bei Gemini abgelehnt. Die Einrichtung ist dieselbe wie bei Gemini (`agy login`), der Claude-API-Schlüssel wird nicht gebraucht. Alle Grenzen aus dem Gemini-Abschnitt gelten genauso.

Geprüft mit `agy` 1.5.30: Der Planungsmodus gilt auch für die Claude-Modelle (eine Bitte, eine Datei anzulegen, wurde verweigert, der Ordner blieb leer, keine Warnung).

## Grenzen

- Bash läuft unter nativem Windows ohne Sandbox (die Claude-Code-Sandbox gibt es nur für macOS, Linux und WSL2). Der Wächter sperrt Dateiwerkzeuge außerhalb des Ordners, Bash-Befehle können aber technisch überall lesen und schreiben. Nur auf eigene Projekte loslassen.
- Hooks aus `.claude/settings.json` des Zielordners werden mitgeladen (Projektebene).
- `--budget` wird vom SDK nach jeder Antwort geprüft; der letzte Schritt kann die Grenze leicht überschreiten.

## Tests

```
npm test
```

Die Tests laufen ohne echte API: Das SDK wird durch eine nachgebaute `query`-Funktion ersetzt, `agy` durch eine nachgebaute Startfunktion.
