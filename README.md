# guthaben-agent

A small coding agent on the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) that pays from **API credits** instead of the weekly limit of a Claude subscription.

One command, one task, one project folder: `agent "<task>"` lets Claude read, search, edit files and run commands in that folder, with a hard cost limit per task and a cost log. I use it to hand off well-scoped build and test jobs from my main Claude Code session, which only writes the brief and checks the result.

![Demo: the agent fixes a failing test in a small project for a fraction of a cent](docs/demo.gif)

<sub>A real run with Claude Haiku on a small example project: 6 tool calls, all tests green, cost 0.0023 USD. Only the folder path is shortened. The status lines are German: <i>Ergebnis</i> = result, <i>Kosten</i> = cost.</sub>

## Usage

```
agent "<task>" [--ordner <path>] [--modell sonnet|opus|haiku] [--budget <dollars>] [--max-runden <n>]
agent --auftrag-datei <file> [options]     # multi-line task from a UTF-8 file
agent --kosten                             # spend today, this month, in total, last 20 runs
```

| Option | Default | Meaning |
|---|---|---|
| `--ordner` | current folder | working folder of the agent |
| `--modell` | `sonnet` | `sonnet`, `opus` or `haiku` (Claude 5.5 family) |
| `--budget` | `2` | hard cost limit in USD per task (SDK `maxBudgetUsd`) |
| `--max-runden` | `30` | maximum number of turns (SDK `maxTurns`) |
| `--auftrag-datei` | | read the task from a file (cmd.exe cuts arguments at the first line break) |

Every run is appended to `%USERPROFILE%\.guthaben-agent\laeufe.jsonl` with model, folder, task, cost, tokens and result.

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

## Setup

1. Node 20+, then `npm install`.
2. Store the API key as a Pane secret (project `claude-api`, name `ANTHROPIC_API_KEY`), or adapt `agent` / `agent.cmd` to your own secret store.
3. Put the repo folder on your `PATH` and call `agent` (Git Bash) or `agent.cmd` (cmd, PowerShell).

## Limits

- On native Windows, Bash runs without a sandbox: the guard covers file tools, but shell commands could technically touch other folders. Only point it at your own projects.
- The budget is checked after each response, so the last step can overshoot slightly.

## Tests

`npm test` runs without the real API; the SDK `query` function is replaced by a fake.

The original, more detailed German documentation is in [README.de.md](README.de.md).

## License

MIT
