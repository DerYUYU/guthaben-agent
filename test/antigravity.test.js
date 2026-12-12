// Tests für --anbieter antigravity (Claude-Modelle über agy), ohne echte Aufrufe: agy wird nachgebaut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, parseOptionen } from '../src/cli.js';
import { VORSATZ, agyArgs, agyVerbrauch } from '../src/agy.js';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'guthaben-agent-test-'));

const antwort = (extra = {}) => ({
  conversation_id: 'c1',
  status: 'SUCCESS',
  response: 'Fertig.\n',
  duration_seconds: 3.04,
  num_turns: 1,
  // Verhältnisse wie bei agy 1.5.30 gemessen: Cache kommt zur Eingabe dazu, total_tokens ohne Cache
  usage: { input_tokens: 2000, output_tokens: 80, thinking_tokens: 50, cache_read_tokens: 8800, total_tokens: 2080 },
  ...extra,
});
const ausgabe = (obj, extra = {}) => ({ code: 0, stdout: `${JSON.stringify(obj)}\n`, stderr: '', zeit: false, ...extra });

function fakeAgy(ergebnis) {
  const aufrufe = [];
  const starte = async (datei, args, opts) => {
    aufrufe.push({ datei, args, opts, ordnerLeer: existsSync(opts.cwd) && readdirSync(opts.cwd).length === 0 });
    return ergebnis;
  };
  return { starte, aufrufe };
}

function umgebung(extra = {}) {
  const daten = tmp();
  return { env: { PATH: process.env.PATH, GUTHABEN_AGENT_DIR: daten, ...extra }, daten };
}

async function lauf(argv, { env, starte, cwd = tmp() }) {
  let aus = '';
  let err = '';
  const code = await main(argv, { env, starte, cwd, schreib: (s) => (aus += s), fehler: (s) => (err += s) });
  return { code, aus, err };
}

const A = ['--anbieter', 'antigravity'];

test('Antigravity: Modell und Aufwand werden auf die agy-Modelle claude-<modell>-5-5-<aufwand> abgebildet', () => {
  const cwd = tmp();
  assert.deepEqual(parseOptionen([...A, 'x'], cwd), { aktion: 'auftrag', anbieter: 'antigravity', auftrag: 'x', quelle: 'text', modell: 'sonnet', aufwand: 'medium', zeitlimit: 300 });
  assert.equal(agyArgs(parseOptionen([...A, 'x'], cwd))[5], 'claude-sonnet-5-5-medium');
  for (const modell of ['opus', 'sonnet']) {
    for (const aufwand of ['low', 'medium', 'high']) {
      const cfg = parseOptionen([...A, 'x', '--modell', modell, '--aufwand', aufwand], cwd);
      assert.equal(agyArgs(cfg)[5], `claude-${modell}-5-5-${aufwand}`);
    }
  }
});

test('Antigravity: abgelehnte Kombinationen', () => {
  const cwd = tmp();
  assert.throws(() => parseOptionen([...A, 'x', '--aufwand', 'xhigh'], cwd), /Aufwand "xhigh" gibt es für sonnet nicht, erlaubt: low, medium, high/);
  assert.throws(() => parseOptionen([...A, 'x', '--modell', 'opus', '--aufwand', 'xhigh'], cwd), /Aufwand "xhigh" gibt es für opus nicht/);
  for (const modell of ['haiku', 'neon', 'claude-sonnet-5-5-low', 'sonnet --mode auto']) {
    assert.throws(() => parseOptionen([...A, 'x', '--modell', modell], cwd), /Unbekanntes Modell ".*" für Claude über Antigravity, erlaubt: opus, sonnet/);
  }
  // Gemini-Modelle gibt es nur bei gemini, Claude-Modelle nur bei antigravity
  assert.throws(() => parseOptionen(['--anbieter', 'gemini', 'x', '--modell', 'opus'], cwd), /für Gemini/);
  for (const o of [['--ordner', '.'], ['--budget', '1'], ['--max-runden', '3']]) {
    assert.throws(() => parseOptionen([...A, 'x', ...o], cwd), new RegExp(`${o[0]} gilt nur für --anbieter claude\\. Claude über Antigravity arbeitet über agy ohne Dateizugriff`));
  }
  for (const o of [['--aufwand', 'low'], ['--zeitlimit', '10']]) {
    assert.throws(() => parseOptionen(['x', ...o], cwd), new RegExp(`${o[0]} gilt nur für --anbieter gemini oder antigravity`));
  }
  assert.throws(() => parseOptionen(['--anbieter', 'gpt', 'x'], cwd), /erlaubt: claude, gemini, antigravity/);
});

test('Antigravity nutzt denselben Weg wie Gemini: gleiche Argumente bis aufs Modell, Planungsmodus, leerer Ordner, bereinigte Umgebung', async () => {
  const geheim = { ANTHROPIC_API_KEY: 'sk-test-geheim', CLAUDE_CODE_OAUTH_TOKEN: 'o', GEMINI_API_KEY: 'g', PANE_MCP_TOKEN: 'p' };
  const g = fakeAgy(ausgabe(antwort()));
  const a = fakeAgy(ausgabe(antwort()));
  assert.equal((await lauf(['--anbieter', 'gemini', '--zeitlimit', '42', 'fasse zusammen:\nZeile zwei'], { env: umgebung(geheim).env, starte: g.starte })).code, 0);
  assert.equal((await lauf([...A, '--zeitlimit', '42', 'fasse zusammen:\nZeile zwei'], { env: umgebung(geheim).env, starte: a.starte })).code, 0);
  const [ga, aa] = [g.aufrufe[0], a.aufrufe[0]];
  assert.equal(aa.datei, ga.datei);
  assert.deepEqual(aa.args, ['-p', `${VORSATZ}\n\nfasse zusammen:\nZeile zwei`, '--mode', 'plan', '--model', 'claude-sonnet-5-5-medium', '--output-format', 'json']);
  assert.deepEqual([...aa.args.slice(0, 5), ...aa.args.slice(6)], [...ga.args.slice(0, 5), ...ga.args.slice(6)]);
  assert.ok(aa.ordnerLeer, 'Arbeitsordner ist beim Start leer');
  assert.ok(path.basename(aa.opts.cwd).startsWith('guthaben-agent-antigravity-'));
  assert.ok(!existsSync(aa.opts.cwd), 'Temp-Ordner wird danach gelöscht');
  assert.equal(aa.opts.zeitlimitS, 42);
  assert.deepEqual(Object.keys(aa.opts.env).sort(), Object.keys(ga.opts.env).sort());
  for (const n of Object.keys(geheim)) assert.equal(aa.opts.env[n], undefined, n);
});

test('Antigravity: Fehlereinordnung, Moduswarnung und Exit-Codes wie bei Gemini, Meldungen nennen den Anbieter', async () => {
  const leer = await lauf([...A, 'x'], { env: umgebung().env, starte: fakeAgy(ausgabe(antwort({ response: '' }))).starte });
  assert.equal(leer.code, 4);
  assert.match(leer.aus, /Fehler \(leer\): Claude über Antigravity hat eine leere Antwort geliefert/);
  const verweigert = await lauf([...A, 'x'], { env: umgebung().env, starte: fakeAgy(ausgabe(antwort({ response: '', denied_actions: [{ display_name: 'Bash' }] }))).starte });
  assert.equal(verweigert.code, 4);
  assert.match(verweigert.aus, /Fehler \(verweigert\): Leere Antwort, Claude über Antigravity wollte Werkzeuge nutzen \(verweigert: Bash\)/);
  const warnung = await lauf([...A, 'x'], { env: umgebung().env, starte: fakeAgy(ausgabe(antwort(), { stderr: 'Warning: --mode is ignored for this model\n' })).starte });
  assert.equal(warnung.code, 3);
  assert.match(warnung.aus, /Fehler \(anbieter\): agy hat den Planungsmodus nicht angewendet/);
  const quota = await lauf([...A, 'x'], { env: umgebung().env, starte: fakeAgy({ code: 1, stdout: '', stderr: 'RESOURCE_EXHAUSTED', zeit: false }).starte });
  assert.equal(quota.code, 3);
  assert.match(quota.aus, /Fehler \(kontingent\)/);
  const zeit = await lauf([...A, 'x'], { env: umgebung().env, starte: fakeAgy({ code: null, stdout: '', stderr: '', zeit: true }).starte });
  assert.equal(zeit.code, 5);
});

test('Antigravity: zu langer Auftrag ist Eingabefehler vor dem Start und nennt den Anbieter', { skip: process.platform !== 'win32' }, async () => {
  const { starte, aufrufe } = fakeAgy(ausgabe(antwort()));
  const r = await lauf([...A, 'x'.repeat(33000)], { env: umgebung().env, starte });
  assert.equal(r.code, 2);
  assert.equal(aufrufe.length, 0);
  assert.match(r.err, /Der Auftrag ist für Claude über Antigravity zu lang/);
});

test('Antigravity: Kostenliste mit anbieter antigravity, --kosten zeigt die Läufe getrennt', async () => {
  const { env, daten } = umgebung({ ANTHROPIC_API_KEY: 'sk-test-geheim' });
  const r = await lauf([...A, 'x', '--modell', 'opus', '--aufwand', 'low'], { env, starte: fakeAgy(ausgabe(antwort())).starte });
  assert.equal(r.code, 0);
  assert.match(r.aus, /^Agent: claude-opus-5-5-low über agy \(Planungsmodus, leerer Temp-Ordner\)/);
  assert.match(r.aus, /Ergebnis: ok \| Dauer: 3\.0 s \| Tokens: 10880 \(ein 10800, davon Cache 8800; aus 80, davon denken 50\)/);
  const roh = readFileSync(path.join(daten, 'laeufe.jsonl'), 'utf8');
  const zeile = JSON.parse(roh);
  assert.equal(zeile.anbieter, 'antigravity');
  assert.equal(zeile.modell, 'claude-opus-5-5-low');
  assert.equal(zeile.kosten_usd, 0);
  assert.equal(zeile.ergebnis, 'ok');
  assert.deepEqual(zeile.tokens, { eingabe: 10800, ausgabe: 80, denken: 50, cache_lesen: 8800 });
  assert.doesNotMatch(roh, /sk-test-geheim/);
  const k = await lauf(['--kosten'], { env });
  assert.match(k.aus, /Claude über Antigravity \(Abo-Kontingent\):\nHeute: +1 Läufe, 10880 Tok\./);
  assert.match(k.aus, /Claude \(API-Guthaben\):\nHeute: +0\.0000 \$ \(0 Läufe\)/);
  assert.match(k.aus, /Abo +10880 Tok\. +ok +claude-opus-5-5-low +x/);
});

test('Antigravity: Ergebnisdatei im gleichen Format wie Gemini, auch bei Eingabefehlern', async () => {
  const ordner = tmp();
  const datei = path.join(ordner, 'a.json');
  const r = await lauf([...A, 'x', '--modell', 'sonnet', '--aufwand', 'low', '--ergebnis-datei', datei], { env: umgebung().env, starte: fakeAgy(ausgabe(antwort())).starte });
  assert.equal(r.code, 0);
  const e = JSON.parse(readFileSync(datei, 'utf8'));
  assert.deepEqual({ ...e, zeitpunkt: 'z' }, {
    anbieter: 'antigravity',
    modell: 'claude-sonnet-5-5-low',
    status: 'ok',
    ergebnis: 'Fertig.',
    dauer_s: 3,
    verbrauch: { eingabe: 10800, ausgabe: 80, denken: 50 },
    zeitpunkt: 'z',
  });

  const falsch = path.join(ordner, 'f.json');
  const { starte, aufrufe } = fakeAgy(ausgabe(antwort()));
  const f = await lauf([...A, 'x', '--aufwand', 'xhigh', '--ergebnis-datei', falsch], { env: umgebung().env, starte });
  assert.equal(f.code, 2);
  assert.equal(aufrufe.length, 0);
  const fe = JSON.parse(readFileSync(falsch, 'utf8'));
  assert.equal(fe.anbieter, 'antigravity');
  assert.equal(fe.modell, null);
  assert.equal(fe.fehlerart, 'eingabe');
  assert.match(fe.ergebnis, /xhigh/);
});

test('Hilfe nennt den dritten Anbieter mit Modellen und dem Hinweis auf die Datenerfassung', async () => {
  const r = await lauf(['--hilfe'], { env: umgebung().env });
  assert.match(r.aus, /--anbieter <name> +claude \| gemini \| antigravity/);
  assert.match(r.aus, /Nur --anbieter antigravity[\s\S]*--modell <name> +opus \| sonnet \(Standard: sonnet\)\n +--aufwand <stufe> +low \| medium \| high \(Standard: medium\)/);
  assert.match(r.aus, /Datenerfassung/);
});

test('Verbrauch: bei Claude über Antigravity zählt der Cache zur Eingabe dazu, bei Gemini steckt er schon drin', async () => {
  const usage = { input_tokens: 6759, output_tokens: 134, thinking_tokens: 0, cache_read_tokens: 8835, total_tokens: 6893 };
  assert.deepEqual(agyVerbrauch(usage, false), { eingabe: 15594, ausgabe: 134, denken: 0, cache_lesen: 8835 });
  assert.deepEqual(agyVerbrauch(usage), { eingabe: 6759, ausgabe: 134, denken: 0, cache_lesen: 8835 });
  const { daten, env } = umgebung();
  await lauf(['--anbieter', 'gemini', 'x'], { env, starte: fakeAgy(ausgabe(antwort({ usage }))).starte });
  await lauf([...A, 'x'], { env, starte: fakeAgy(ausgabe(antwort({ usage }))).starte });
  const [g, a] = readFileSync(path.join(daten, 'laeufe.jsonl'), 'utf8').trim().split('\n').map((z) => JSON.parse(z));
  assert.equal(g.tokens.eingabe, 6759);
  assert.equal(a.tokens.eingabe, 15594);
});

test('agyVerbrauch verträgt "usage": null aus agy', () => {
  assert.deepEqual(agyVerbrauch(null, false), { eingabe: 0, ausgabe: 0, denken: 0, cache_lesen: 0 });
  assert.deepEqual(agyVerbrauch(undefined), { eingabe: 0, ausgabe: 0, denken: 0, cache_lesen: 0 });
});
