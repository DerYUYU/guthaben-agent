# guthaben-agent

A small coding agent on the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) that pays from **API credits** instead of the weekly limit of a Claude subscription.

One command, one task, one project folder: `agent "<task>"` lets Claude read, search, edit files and run commands in that folder, with a hard cost limit per task and a cost log. I use it to hand off well-scoped build and test jobs from my main Claude Code session, which only writes the brief and checks the result.

Since 0.2.0 there is a second provider: `--anbieter gemini` sends a self-contained task, without file access, to Gemini through the Antigravity CLI `agy` (subscription quota, no API key). Both providers share one task format, one result file format, one set of exit codes and one cost log; see [Second provider](#second-provider-gemini-via-antigravity-cli).

Since 0.3.0 `--anbieter antigravity` sends the same kind of task to Claude Opus 5.5 or Sonnet 5.5 inside Antigravity, on the same `agy` path with the same safeguards, paid from the separate "Claude and GPT models" quota of the Google subscription; see [Third provider](#third-provider-claude-via-antigravity).

![Demo: the agent fixes a failing test in a small project for a fraction of a cent](docs/demo.gif)

<sub>A real run with Claude Haiku on a small example project: 6 tool calls, all tests green, cost 0.0023 USD. Only the folder path is shortened. The status lines are German: <i>Ergebnis</i> = result, <i>Kosten</i> = cost.</sub>

## Usage

```
agent "<task>" [--ordner <path>] [--modell sonnet|opus|haiku] [--budget <dollars>] [--max-runden <n>]
agent --auftrag-datei <file> [options]     # multi-line task from a UTF-8 file
agent --anbieter gemini "<task>" [--modell carbon|neon|hydrogen] [--aufwand low|medium|high|xhigh] [--zeitlimit <s>]
agent --anbieter antigravity "<task>" [--modell opus|sonnet] [--aufwand low|medium|high] [--zeitlimit <s>]
agent --kosten                             # spend today, this month, in total, last 20 runs
agent --stand [--json]                     # all pots at a glance: agy quotas, Claude API spend
```

| Option | Default | Meaning |
|---|---|---|
| `--ordner` | current folder | working folder of the agent |
| `--modell` | `sonnet` | `sonnet`, `opus` or `haiku` (Claude 5.5 family) |
| `--budget` | `2` | hard cost limit in USD per task (SDK `maxBudgetUsd`) |
| `--max-runden` | `30` | maximum number of turns (SDK `maxTurns`) |
| `--auftrag-datei` | | read the task from a file (cmd.exe cuts arguments at the first line break) |
| `--anbieter` | `claude` | provider: `claude`, `gemini` or `antigravity` |
| `--ergebnis-datei` | | also write the result as JSON to this file, same format for all providers; its folder must exist |
| `--hilfe` | | all options and exit codes (German); `-h` and `--help` work too |

Every run is appended to `%USERPROFILE%\.guthaben-agent\laeufe.jsonl` with provider (`anbieter`), model, folder, task, cost, tokens and result. Lines written before 0.2.0 have no `anbieter` and count as `claude`.

### Result file and exit codes

With `--ergebnis-datei <path>` all providers write the same JSON (terminal output stays as it is):

```json
{"anbieter":"gemini","modell":"gemini-4-neon-medium","status":"fehler","fehlerart":"leer","ergebnis":"…","dauer_s":3.1,"verbrauch":{"eingabe":10176,"ausgabe":109,"denken":100},"zeitpunkt":"2026-12-12T14:30:05.290Z"}
```

`status` is `ok` or `fehler` (error); `fehlerart` (error kind) is only present on errors. `verbrauch.eingabe` (input) includes cached tokens, `verbrauch.ausgabe` (output) includes the thinking tokens of the `agy` models (`denken` is their share). For Claude via Antigravity, `agy` reports cached tokens on top of `input_tokens`, so `agent` adds them. Claude results carry `kosten_usd` instead of `denken`. Input errors are written to the file too, as long as its path could be read.

The folder of the file must exist. A file left from an earlier run is deleted at the start, so a file found after the run always belongs to this run. If it cannot be written, `agent` exits with 2 and the result is only in the terminal output.

| Exit | `fehlerart` | Meaning | What the caller can do |
|---|---|---|---|
| 0 | | done | |
| 1 | no result file | unexpected error in the tool itself | read the message on stderr |
| 2 | `eingabe` | bad option, no key, missing task file, task too long for `agy`, result file not writable | fix the call |
| 3 | `anbieter`, `kontingent` | provider unreachable or failed, quota or `--budget` exhausted | switch provider |
| 4 | `leer`, `verweigert` | empty answer, with `agy` usually because the model tried to read files | put the content into the task and retry |
| 5 | `zeit` | time limit exceeded | split the task or raise `--zeitlimit` |

For Claude, an aborted run (wrong key source, turn limit) maps to `anbieter` and a budget stop to `kontingent`, both exit 3 (exit 1 up to 0.1.0).

### Status as JSON

`agent --stand --json` prints exactly one JSON object on stdout, always with the same fields, and exits with 0 even when `agy` is missing:

```json
{"zeitpunkt":"2026-12-12T14:52:34.736Z","gemini":{"erreichbar":true,"fehler":null,"gruppen":[{"name":"Gemini Models","anbieter":"gemini","toepfe":[{"fenster":"weekly","frei_prozent":98,"zuruecksetzung":"2026-12-19T14:18:46Z"},{"fenster":"5h","frei_prozent":97,"zuruecksetzung":"2026-12-12T19:18:46Z"}]},{"name":"Claude and GPT models","anbieter":"antigravity","toepfe":[{"fenster":"weekly","frei_prozent":100,"zuruecksetzung":null},{"fenster":"5h","frei_prozent":100,"zuruecksetzung":null}]}]},"claude":{"heute_usd":0.0123,"laeufe_heute":1,"monat_usd":0.4,"laeufe_monat":12}}
```

`gemini.erreichbar` (reachable) tells whether `agy usage` answered. If not, `gemini.fehler` holds the reason and `gruppen` (groups) is empty; otherwise `fehler` is `null`. Group names and windows (`fenster`: `weekly`, `5h`) are passed through from `agy`. Each group carries `anbieter`, the `--anbieter` value it pays for (`gemini` for "Gemini Models", `antigravity` for "Claude and GPT models"), or `null` for a group `agent` does not know. The key `gemini` holds all `agy` groups; it keeps its name so existing callers do not break. `frei_prozent` (percent left) is an integer from 0 to 100, or `null` when `agy` gives no value; `zuruecksetzung` (reset) is a UTC time or `null`. `claude` only counts runs from the local cost log (`heute` = today, `monat` = this month, `laeufe` = runs).

## Guard rails

- Tools: Read, Write, Edit, Glob, Grep and Bash, allowed without prompts; everything else is denied.
- A PreToolUse hook blocks file tools outside the working folder (Git Bash paths like `/c/x` are understood) and blocks `git push` in any form.
- Only the target folder's project settings are loaded, nothing from `~/.claude`: no user hooks, plugins, skills or MCP servers.

## Why it never bills the subscription

1. Without `ANTHROPIC_API_KEY` it stops before the SDK is even loaded.
2. The Claude Code process gets a scrubbed environment: every `ANTHROPIC_*` and `CLAUDE_CODE_*` variable except the API key is removed (OAuth token, auth token, Bedrock/Vertex switches, base URL).
3. `CLAUDE_CONFIG_DIR` points to a folder without stored credentials, so the subscription login is never found.
4. At runtime the SDK's `init` message must report `apiKeySource = ANTHROPIC_API_KEY`, otherwise the run is aborted.
5. `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` keeps the key out of the agent's shell commands.

The key itself comes from a secret store (Pane secrets via `runpane secrets exec`) and only lives in the environment of that one process; it is never printed, logged or written to disk.

## Second provider: Gemini via Antigravity CLI

`--anbieter gemini` hands the task to Gemini through `agy`, the command line of Google Antigravity. It is paid from the subscription quota of the signed-in Google account; no API key is needed. It is meant for tasks whose content is fully contained in the task: reviewing text, summarising, drafts, a second opinion on pasted code.

Setup:

1. Install the Antigravity CLI (tested with `agy` 1.5.30) and put `agy` on your `PATH`.
2. Run `agy login` once. Check with `agy usage` and `agent --stand`.
3. Gemini does not need the Claude key. `agent.cmd` and `agent` still fetch it through `runpane secrets exec`, but it is never passed on to `agy`. Without a Pane secret, call `node src/cli.js --anbieter gemini …`.

| Option | Default | Meaning |
|---|---|---|
| `--modell` | `neon` | `carbon`, `neon` or `hydrogen` |
| `--aufwand` | `medium` | effort `low`, `medium`, `high`, `xhigh` (`carbon` up to `high`); gives the model `gemini-4-<model>-<effort>` |
| `--zeitlimit` | `300` | seconds (at most 86400); then `agy` and its child processes are killed (exit 5), and `agent` returns a few seconds after the limit even if a child process hangs |

`--ordner`, `--budget` and `--max-runden` are Claude-only and rejected with a message for Gemini, just like `--aufwand` and `--zeitlimit` for Claude.

Security model:

- `agy` always runs with `--mode plan` (plan mode, no file changes) in a freshly created, empty temp folder that is deleted afterwards. The user's folder is never handed over.
- The content belongs in the task. A fixed sentence is put in front of every task, telling Gemini (in German) not to use tools or read files because everything it needs is in the task. If Gemini still tries to read files via Bash, plan mode denies it and the answer comes back empty; `agent` reports that as an error (`leer` or `verweigert`) even though `agy` says `SUCCESS`.
- `agy.exe` is started without a shell and gets the task as a single argument, so line breaks, quotes and non-ASCII characters arrive intact (through `agent.cmd`, multi-line tasks still need `--auftrag-datei`).
- Only the model (from a fixed list) and the task reach `agy` from the call. The task always starts with the fixed sentence, so it can be read neither as an option nor as a slash command; plan mode cannot be switched off through `agent`.
- `agy` gets a scrubbed environment: no `ANTHROPIC_*`, `CLAUDE*` or `PANE_*` (keys and leftovers of the calling session), no `AGY_*`, `ANTIGRAVITY_*`, `GEMINI_*` or `GOOGLE_*` (with `GEMINI_API_KEY` or `AGY_ADC_AUTH`, `agy` would bill a key or a cloud project instead of the subscription; only `AGY_CA_CERT` stays, for corporate proxies), and nothing whose name looks like a secret (token, secret, password, key, credential).
- Deliberately not used: `--disable-slash-commands` (`agy` 1.5.30 warns that it makes `--mode plan` ineffective) and passing the task on stdin (with `agy` 1.5.30 there was no evidence that `--mode plan` takes effect there). If `agy` warns that the mode is not in effect, `agent` discards the answer (kind `anbieter`).

Limits:

- `agy` keeps conversation history and plans in its own folder in the user profile, not in the temp folder (with `agy` 1.5.30 under `%USERPROFILE%\.gemini\antigravity-cli`, as a conversation and as a transcript). Whatever is in the task ends up there and at Google. `agent` itself only writes the first 120 characters of the task to the cost log, as it does for Claude.
- While it runs, the task is part of the command line of `agy` and therefore visible to other programs on the same machine (process list).
- How `agy` answers when the quota is used up is not documented. `agent` treats any status other than `SUCCESS`, a non-zero exit and unreadable JSON as errors; if the raw text mentions quota, rate limit, exhausted or 429 the kind is `kontingent`, otherwise `anbieter`. The shortened raw text is part of the result.
- Asked to act (create a file, run a command), Gemini answers in plan mode with a plan instead of a result.
- Length: the task is passed to `agy` as an argument, and Windows accepts at most 32,766 characters per process start. That leaves about 32,600 characters for the task, fewer with many double quotes (each counts twice). Longer tasks are rejected before the start as an input error (exit 2), with the number of characters over the limit.
- The time limit is verified on Windows. On Linux and macOS it only kills `agy` itself, not its child processes.
- For Claude, `agent --stand` only shows the spend from the local cost log, not the balance in the Claude Console.

## Third provider: Claude via Antigravity

`--anbieter antigravity` hands the task to Claude Opus 5.5 or Sonnet 5.5 inside Google Antigravity, through the same `agy` call as Gemini. It is meant for the moment when the weekly limit of the Claude subscription runs short: well-scoped, uncritical tasks that are fully contained in the task text, paid from the separate "Claude and GPT models" quota of the Google subscription (`agent --stand` shows it).

**Read this before using it:**

- Antigravity requires data collection to be switched on for Claude models. The task goes to Google and may be used there. Only send uncritical content: no customer data, credentials, private notes or anything confidential.
- The model has none of your project rules, skills or MCP servers there, and no file access. Everything it needs has to be in the task.

| Option | Default | Meaning |
|---|---|---|
| `--modell` | `sonnet` | `opus` or `sonnet` |
| `--aufwand` | `medium` | effort `low`, `medium` or `high` (no `xhigh`); gives the model `claude-<model>-5-5-<effort>` |
| `--zeitlimit` | `300` | as for Gemini |

Everything else is shared with Gemini, there is only one code path: plan mode, empty temp folder, no shell, scrubbed environment, length check, time limit, error kinds, the plan mode warning check, the result file and the exit codes. Runs are logged with `anbieter: "antigravity"` and shown separately by `agent --kosten`. `--ordner`, `--budget` and `--max-runden` are rejected, as for Gemini. Setup is the same as for Gemini (`agy login`); the Claude API key is not needed. All limits of the Gemini section apply as well.

Verified with `agy` 1.5.30: plan mode also holds for the Claude models (a request to create a file was denied, the folder stayed empty, no warning).

## Setup

1. Node 20+, then `npm install`.
2. Store the API key as a Pane secret (project `claude-api`, name `ANTHROPIC_API_KEY`), or adapt `agent` / `agent.cmd` to your own secret store.
3. Put the repo folder on your `PATH` and call `agent` (Git Bash) or `agent.cmd` (cmd, PowerShell).

## Limits

- On native Windows, Bash runs without a sandbox: the guard covers file tools, but shell commands could technically touch other folders. Only point it at your own projects.
- The budget is checked after each response, so the last step can overshoot slightly.

## Tests

`npm test` runs without the real API; the SDK `query` function and the `agy` start function are replaced by fakes.

The original, more detailed German documentation is in [README.de.md](README.de.md).

## License

MIT
