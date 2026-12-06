# guthaben-agent

Coding-Agent auf dem Claude Agent SDK, der aus dem API-Guthaben zahlt statt aus dem Abo-Wochenlimit.

Ein Befehl, ein Auftrag, ein Projektordner: `agent "<auftrag>"` lässt Claude im angegebenen Ordner lesen, suchen, Dateien ändern und Befehle ausführen. Abgerechnet wird über `ANTHROPIC_API_KEY` (API-Guthaben der Organisation), nie über die Claude-Abo-Anmeldung.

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
agent --kosten
```

| Option | Standard | Bedeutung |
|---|---|---|
| `--auftrag-datei` | | Auftrag aus einer UTF-8-Datei statt als Text, für mehrzeilige Aufträge; schließt den Text-Auftrag aus |
| `--ordner` | aktueller Ordner | Arbeitsordner, in dem der Agent arbeitet |
| `--modell` | `sonnet` | `sonnet` = claude-sonnet-5-5, `opus` = claude-opus-5-5, `haiku` = claude-haiku-5-5 |
| `--budget` | `2` | harte Kostengrenze in $ je Auftrag (SDK-Option `maxBudgetUsd`) |
| `--max-runden` | `30` | höchstens so viele Runden (SDK-Option `maxTurns`) |
| `--kosten` | | Summe heute, diesen Monat, gesamt und die letzten 20 Läufe |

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

Exit-Codes: `0` erledigt, `1` abgebrochen oder Budget erreicht, `2` Aufruffehler (z. B. kein Schlüssel, falsche Option).

## Protokoll

Jeder Lauf wird als eine Zeile in `%USERPROFILE%\.guthaben-agent\laeufe.jsonl` angehängt:

```json
{"zeit":"2026-12-05T22:40:00.000Z","ordner":"C:\\Projekte\\x","modell":"claude-haiku-5-5","auftrag":"…","kosten_usd":0.0123,"tokens":{"eingabe":100,"ausgabe":50,"cache_lesen":10,"cache_schreiben":5},"ergebnis":"ok"}
```

`ergebnis` ist `ok`, `abgebrochen` oder `budget`. Die Kosten sind die Schätzung des SDK (`total_cost_usd`), keine Rechnung; maßgeblich bleibt die Abrechnung in der Claude Console.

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

## Grenzen

- Bash läuft unter nativem Windows ohne Sandbox (die Claude-Code-Sandbox gibt es nur für macOS, Linux und WSL2). Der Wächter sperrt Dateiwerkzeuge außerhalb des Ordners, Bash-Befehle können aber technisch überall lesen und schreiben. Nur auf eigene Projekte loslassen.
- Hooks aus `.claude/settings.json` des Zielordners werden mitgeladen (Projektebene).
- `--budget` wird vom SDK nach jeder Antwort geprüft; der letzte Schritt kann die Grenze leicht überschreiten.

## Tests

```
npm test
```

Die Tests laufen ohne echte API: Das SDK wird durch eine nachgebaute `query`-Funktion ersetzt.
