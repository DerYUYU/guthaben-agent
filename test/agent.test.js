// Tests ohne echte API: das SDK wird durch eine nachgebaute query-Funktion ersetzt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, parseOptionen } from '../src/cli.js';
import { baueUmgebung, baueWaechter, windowsPfad, MODELLE, AgentFehler } from '../src/agent.js';
import { formatiereKosten, fasseZusammen } from '../src/kosten.js';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'guthaben-agent-test-'));

const ERFOLG = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'Fertig.',
  total_cost_usd: 0.0123,
  modelUsage: {
    'claude-haiku-5-5': { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 10, cacheCreationInputTokens: 5 },
  },
};
const INIT = { type: 'system', subtype: 'init', apiKeySource: 'ANTHROPIC_API_KEY' };

function fakeQuery(nachrichten) {
  const aufrufe = [];
  const query = (params) => {
    aufrufe.push(params);
    return (async function* () {
      for (const n of nachrichten) {
        if (params.options.abortController?.signal.aborted) return;
        yield n;
      }
    })();
  };
  return { query, aufrufe };
}

function umgebung(extra = {}) {
  const daten = tmp();
  return { env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: 'sk-test-geheim', GUTHABEN_AGENT_DIR: daten, ...extra }, daten };
}

function lauf(argv, { env, query }) {
  let aus = '';
  let err = '';
  const code = main(argv, { env, query, schreib: (s) => (aus += s), fehler: (s) => (err += s), cwd: tmp() });
  return code.then((c) => ({ code: c, aus, err }));
}

test('ohne ANTHROPIC_API_KEY bricht der Befehl sofort ab und ruft die API nicht', async () => {
  const { query, aufrufe } = fakeQuery([INIT, ERFOLG]);
  const { env } = umgebung({ ANTHROPIC_API_KEY: '' });
  const r = await lauf(['mach was'], { env, query });
  assert.equal(r.code, 2);
  assert.match(r.err, /ANTHROPIC_API_KEY fehlt/);
  assert.equal(aufrufe.length, 0);
});

test('Optionen: Standardwerte', () => {
  const cwd = tmp();
  const cfg = parseOptionen(['lege', 'datei', 'an'], cwd);
  assert.deepEqual(cfg, { aktion: 'auftrag', anbieter: 'claude', auftrag: 'lege datei an', quelle: 'text', ordner: path.resolve(cwd), modell: 'sonnet', budget: 2, maxRunden: 30 });
});

test('Optionen: eigene Werte und Fehler', () => {
  const cwd = tmp();
  mkdirSync(path.join(cwd, 'projekt'));
  const cfg = parseOptionen(['x', '--ordner', 'projekt', '--modell', 'haiku', '--budget', '0.10', '--max-runden', '5'], cwd);
  assert.equal(cfg.ordner, path.join(cwd, 'projekt'));
  assert.equal(cfg.modell, 'haiku');
  assert.equal(cfg.budget, 0.1);
  assert.equal(cfg.maxRunden, 5);
  assert.equal(parseOptionen(['--kosten'], cwd).aktion, 'kosten');
  assert.throws(() => parseOptionen([], cwd), AgentFehler);
  assert.throws(() => parseOptionen(['x', '--modell', 'gpt'], cwd), /Unbekanntes Modell/);
  assert.throws(() => parseOptionen(['x', '--budget', '0'], cwd), /--budget/);
  assert.throws(() => parseOptionen(['x', '--budget', 'viel'], cwd), /--budget/);
  assert.throws(() => parseOptionen(['x', '--max-runden', '2.5'], cwd), /--max-runden/);
  assert.throws(() => parseOptionen(['x', '--ordner', 'gibtsnicht'], cwd), /Ordner nicht gefunden/);
  assert.throws(() => parseOptionen(['x', '--unbekannt'], cwd), AgentFehler);
});

test('Budget, Runden, Modell, Ordner und Werkzeuge gehen an das SDK', async () => {
  const { query, aufrufe } = fakeQuery([INIT, ERFOLG]);
  const { env } = umgebung();
  const ordner = tmp();
  const r = await lauf(['lege hallo.txt an', '--ordner', ordner, '--modell', 'haiku', '--budget', '0.10', '--max-runden', '7'], { env, query });
  assert.equal(r.code, 0);
  const o = aufrufe[0].options;
  assert.equal(aufrufe[0].prompt, 'lege hallo.txt an');
  assert.equal(o.maxBudgetUsd, 0.1);
  assert.equal(o.maxTurns, 7);
  assert.equal(o.model, MODELLE.haiku);
  assert.equal(o.cwd, ordner);
  assert.deepEqual(o.tools, ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash']);
  assert.deepEqual(o.allowedTools, o.tools);
  assert.ok(o.disallowedTools.includes('Bash(git push:*)'));
  assert.equal(o.permissionMode, 'dontAsk');
  assert.match(o.systemPrompt.append, /git push/);
  assert.match(r.aus, /Ergebnis: ok \| Kosten: 0\.0123 \$ \| Tokens: 165/);
});

test('keine Abo-Anmeldung: Umgebung, Einstellungsquellen und Konfigurationsordner', async () => {
  const { query, aufrufe } = fakeQuery([INIT, ERFOLG]);
  const { env, daten } = umgebung({
    CLAUDE_CODE_OAUTH_TOKEN: 'oauth',
    ANTHROPIC_AUTH_TOKEN: 'bearer',
    CLAUDE_CODE_USE_BEDROCK: '1',
    ANTHROPIC_BASE_URL: 'https://fremd.example',
    ANTHROPIC_PROFILE: 'abo',
    CLAUDE_CONFIG_DIR: path.join(os.homedir(), '.claude'),
    CLAUDECODE: '1',
  });
  await lauf(['x'], { env, query });
  const o = aufrufe[0].options;
  for (const name of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_PROFILE', 'CLAUDECODE']) {
    assert.equal(o.env[name], undefined, name);
  }
  assert.equal(o.env.ANTHROPIC_API_KEY, 'sk-test-geheim');
  assert.equal(o.env.CLAUDE_CONFIG_DIR, path.join(daten, 'claude-config'));
  assert.equal(o.env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB, '1');
  assert.deepEqual(o.settingSources, ['project']);
  assert.equal(o.strictMcpConfig, true);
  assert.deepEqual(o.mcpServers, {});
});

test('Windows: Variablennamen in anderer Schreibweise werden auch entfernt', () => {
  const env = baueUmgebung({ anthropic_api_key: 'k', Claude_Code_OAuth_Token: 'o', Path: 'p' }, 'C:\\cfg');
  assert.deepEqual(env, { ANTHROPIC_API_KEY: 'k', Path: 'p', CLAUDE_CONFIG_DIR: 'C:\\cfg', CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1', CLAUDE_AGENT_SDK_CLIENT_APP: 'guthaben-agent/0.1.0' });
});

test('keine Abo-Anmeldung: meldet das SDK eine andere Schlüsselquelle, wird sofort abgebrochen', async () => {
  const { query, aufrufe } = fakeQuery([{ ...INIT, apiKeySource: 'none' }, ERFOLG]);
  const { env, daten } = umgebung();
  const r = await lauf(['x'], { env, query });
  assert.equal(r.code, 3);
  assert.equal(aufrufe[0].options.abortController.signal.aborted, true);
  assert.match(r.aus, /apiKeySource: none/);
  const zeile = JSON.parse(readFileSync(path.join(daten, 'laeufe.jsonl'), 'utf8'));
  assert.equal(zeile.ergebnis, 'abgebrochen');
});

test('keine Abo-Anmeldung: eine .credentials.json im eigenen Konfigurationsordner stoppt den Lauf', async () => {
  const { query, aufrufe } = fakeQuery([INIT, ERFOLG]);
  const { env, daten } = umgebung();
  mkdirSync(path.join(daten, 'claude-config'), { recursive: true });
  writeFileSync(path.join(daten, 'claude-config', '.credentials.json'), '{}');
  const r = await lauf(['x'], { env, query });
  assert.equal(r.code, 2);
  assert.match(r.err, /credentials/);
  assert.equal(aufrufe.length, 0);
});

test('Protokoll: Lauf landet in laeufe.jsonl, Budget-Abbruch als "budget", Schlüssel nie im Protokoll', async () => {
  const budgetEnde = { type: 'result', subtype: 'error_max_budget_usd', is_error: true, errors: [], total_cost_usd: 0.1001, modelUsage: {} };
  const { env, daten } = umgebung();
  await lauf(['erster Auftrag'], { env, query: fakeQuery([INIT, ERFOLG]).query });
  const r = await lauf(['zweiter Auftrag'], { env, query: fakeQuery([INIT, budgetEnde]).query });
  assert.equal(r.code, 3);
  const inhalt = readFileSync(path.join(daten, 'laeufe.jsonl'), 'utf8');
  assert.doesNotMatch(inhalt, /sk-test-geheim/);
  const [a, b] = inhalt.trim().split('\n').map((z) => JSON.parse(z));
  assert.equal(a.ergebnis, 'ok');
  assert.equal(a.kosten_usd, 0.0123);
  assert.deepEqual(a.tokens, { eingabe: 100, ausgabe: 50, cache_lesen: 10, cache_schreiben: 5 });
  assert.equal(a.modell, 'claude-sonnet-5-5');
  assert.equal(b.ergebnis, 'budget');
  assert.equal(b.auftrag, 'zweiter Auftrag');
  assert.ok(!existsSync(path.join(daten, 'claude-config', '.credentials.json')));
});

test('Kostenübersicht: heute, Monat, gesamt und je Lauf', async () => {
  const jetzt = new Date(2026, 11, 5, 12, 0);
  const l = (d, k) => ({ zeit: d.toISOString(), kosten_usd: k, tokens: { eingabe: 1, ausgabe: 2 }, ergebnis: 'ok', modell: 'm', auftrag: 'a' });
  const laeufe = [l(new Date(2026, 10, 30, 12), 1), l(new Date(2026, 11, 1, 12), 0.5), l(new Date(2026, 11, 5, 9), 0.25), l(new Date(2026, 11, 5, 11), 0.125)];
  const s = fasseZusammen(laeufe, jetzt);
  assert.equal(s.heute, 0.375);
  assert.equal(s.anzahlHeute, 2);
  assert.equal(s.monat, 0.875);
  assert.equal(s.gesamt, 1.875);
  const text = formatiereKosten(laeufe, jetzt);
  assert.match(text, /Heute: +0\.3750 \$ \(2 Läufe\)/);
  assert.match(text, /Diesen Monat: 0\.8750 \$ \(3 Läufe\)/);
  assert.match(text, /Gesamt: +1\.8750 \$ \(4 Läufe\)/);
  assert.equal(text.split('\n').filter((z) => z.includes('3 Tok.')).length, 4);
});

test('--kosten liest das Protokoll und braucht keinen Schlüssel', async () => {
  const { env, daten } = umgebung({ ANTHROPIC_API_KEY: '' });
  writeFileSync(path.join(daten, 'laeufe.jsonl'), `${JSON.stringify({ zeit: new Date().toISOString(), kosten_usd: 0.5, tokens: {}, ergebnis: 'ok', modell: 'm', auftrag: 'a' })}\nkaputt\n`);
  const r = await lauf(['--kosten'], { env });
  assert.equal(r.code, 0);
  assert.match(r.aus, /Heute: +0\.5000 \$/);
});

test('Wächter: Dateien außerhalb des Ordners und git push werden verweigert', async () => {
  const ordner = tmp();
  const w = baueWaechter(ordner);
  const frage = (tool_name, tool_input) => w({ hook_event_name: 'PreToolUse', tool_name, tool_input });
  const nein = (r) => r.hookSpecificOutput?.permissionDecision === 'deny';
  assert.ok(!nein(await frage('Write', { file_path: path.join(ordner, 'a.txt') })));
  assert.ok(!nein(await frage('Read', { file_path: 'unter/b.txt' })));
  assert.ok(!nein(await frage('Grep', { pattern: 'foo' })));
  assert.ok(!nein(await frage('Bash', { command: 'git commit -m "push später"' })));
  assert.ok(nein(await frage('Read', { file_path: path.join(os.homedir(), '.claude', '.credentials.json') })));
  assert.ok(nein(await frage('Edit', { file_path: '../draussen.txt' })));
  assert.ok(nein(await frage('Glob', { pattern: '*.js', path: path.dirname(ordner) })));
  assert.ok(nein(await frage('Bash', { command: 'git push origin main' })));
  assert.ok(nein(await frage('Bash', { command: 'cd x && git -C . push --force' })));
});

test('--auftrag-datei: mehrzeiliger UTF-8-Auftrag kommt vollständig an, Optionen danach gelten', async () => {
  const { query, aufrufe } = fakeQuery([INIT, ERFOLG]);
  const { env } = umgebung();
  const ordner = tmp();
  const text = 'Titelzeile mit Ümlauten\n\n- Punkt eins\r\n- Punkt zwei';
  const datei = path.join(ordner, 'auftrag.md');
  writeFileSync(datei, `\uFEFF${text}\n`, 'utf8');
  const r = await lauf(['--auftrag-datei', datei, '--ordner', ordner, '--max-runden', '60'], { env, query });
  assert.equal(r.code, 0);
  assert.equal(aufrufe[0].prompt, text);
  assert.equal(aufrufe[0].options.maxTurns, 60);
  assert.match(r.aus, /max\. 60 Runden/);
  assert.match(r.aus, /Auftrag \(4 Zeilen, \d+ Zeichen\): Titelzeile mit Ümlauten - Punkt eins - Punkt zwei/);
  assert.equal(r.err, '');
});

test('--auftrag-datei: Fehlerfälle', () => {
  const cwd = tmp();
  writeFileSync(path.join(cwd, 'a.txt'), 'Auftrag');
  writeFileSync(path.join(cwd, 'leer.txt'), '\uFEFF \n');
  assert.equal(parseOptionen(['--auftrag-datei', 'a.txt'], cwd).quelle, 'datei');
  assert.throws(() => parseOptionen(['text', '--auftrag-datei', 'a.txt'], cwd), /nicht beides/);
  assert.throws(() => parseOptionen(['--auftrag-datei', 'fehlt.txt'], cwd), /nicht lesbar/);
  assert.throws(() => parseOptionen(['--auftrag-datei', 'leer.txt'], cwd), /leer/);
});

test('Kopf zeigt die ersten 80 Zeichen und die Zeilenzahl, Warnung bei Zeilenumbruch im Text-Auftrag', async () => {
  const { query } = fakeQuery([INIT, ERFOLG]);
  const { env } = umgebung();
  const lang = `${'x'.repeat(100)}\nzweite Zeile`;
  const r = await lauf([lang], { env, query });
  const kopf = r.aus.split('\n').find((z) => z.startsWith('Auftrag ('));
  assert.equal(kopf, `Auftrag (2 Zeilen, ${lang.length} Zeichen): ${'x'.repeat(79)}…`);
  assert.match(r.err, /Warnung: Der Auftrag enthält Zeilenumbrüche.*--auftrag-datei/);
  const einzeilig = await lauf(['kurz'], { env, query: fakeQuery([INIT, ERFOLG]).query });
  assert.match(einzeilig.aus, /Auftrag \(1 Zeile, 4 Zeichen\): kurz\n/);
  assert.equal(einzeilig.err, '');
});

test('windowsPfad: Git-Bash-Pfade unter Windows, sonst unverändert', () => {
  assert.equal(windowsPfad('/c/Projekte/x', 'win32'), 'C:/Projekte/x');
  assert.equal(windowsPfad('/d', 'win32'), 'D:/');
  assert.equal(windowsPfad('/tmp/x', 'win32'), '/tmp/x');
  assert.equal(windowsPfad('C:\\x', 'win32'), 'C:\\x');
  assert.equal(windowsPfad('/c/Projekte/x', 'linux'), '/c/Projekte/x');
});

test('Wächter: Grep-Muster sind keine Pfade, Git-Bash-Pfade im Ordner sind erlaubt', { skip: process.platform !== 'win32' && 'nur unter Windows' }, async () => {
  const ordner = tmp();
  const w = baueWaechter(ordner);
  const frage = (tool_name, tool_input) => w({ hook_event_name: 'PreToolUse', tool_name, tool_input });
  const nein = (r) => r.hookSpecificOutput?.permissionDecision === 'deny';
  const posix = (p) => p.replace(/^([A-Za-z]):/, (_, l) => `/${l.toLowerCase()}`).replaceAll('\\', '/');
  assert.ok(!nein(await frage('Grep', { pattern: 'x', path: posix(ordner) })));
  assert.ok(!nein(await frage('Grep', { pattern: 'x', path: `${posix(ordner)}/src` })));
  assert.ok(!nein(await frage('Read', { file_path: `${posix(ordner)}/a.txt` })));
  assert.ok(!nein(await frage('Grep', { pattern: '\\bwort\\b' })));
  assert.ok(!nein(await frage('Grep', { pattern: '/api/v1' })));
  assert.ok(!nein(await frage('Glob', { pattern: `${posix(ordner)}/**/*.js` })));
  assert.ok(nein(await frage('Grep', { pattern: 'x', path: posix(path.dirname(ordner)) })));
  assert.ok(nein(await frage('Glob', { pattern: `${posix(path.dirname(ordner))}/**` })));
});
