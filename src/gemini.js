// Zweiter Anbieter: Gemini über die Antigravity CLI `agy` (Abo-Kontingent, kein API-Schlüssel).
// agy läuft immer im Planungsmodus in einem frisch angelegten, leeren Temp-Ordner und ohne Shell.
// Die Startfunktion kommt von außen herein, damit die Tests agy nachbauen können.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { datenOrdner, kuerze } from './agent.js';

/** Erlaubte Aufwandsstufen je Modell (agy models: gemini-4-<modell>-<aufwand>). */
export const GEMINI_STUFEN = {
  carbon: ['low', 'medium', 'high'],
  neon: ['low', 'medium', 'high', 'xhigh'],
  hydrogen: ['low', 'medium', 'high', 'xhigh'],
};

export const geminiModellId = (modell, aufwand) => `gemini-4-${modell}-${aufwand}`;

// Im Planungsmodus versucht Gemini sonst Dateien per Bash zu lesen, wird verweigert und antwortet leer.
export const VORSATZ = 'Nutze keine Werkzeuge und lies keine Dateien. Alles Nötige steht in diesem Auftrag.';

const KONTINGENT = /quota|rate.?limit|resource.?exhausted|exhausted|limit (reached|exceeded)|\b429\b/i;

export const agyDatei = (plattform = process.platform) => (plattform === 'win32' ? 'agy.exe' : 'agy');

/** Umgebung für agy: ohne Anthropic-Schlüssel und ohne Reste einer Claude-Code-Sitzung. */
export function geminiUmgebung(env) {
  return Object.fromEntries(Object.entries(env).filter(([n]) => !/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$|CLAUDE_CONFIG_DIR$)/i.test(n)));
}

/**
 * Startet ein Programm ohne Shell (Argumente gehen unverändert hinein, auch Zeilenumbrüche)
 * und liefert { code, stdout, stderr, zeit, fehler }. Bei Zeitüberschreitung wird der ganze
 * Prozessbaum beendet.
 */
export function starteProzess(datei, args, { cwd, env, zeitlimitS }) {
  return new Promise((fertig) => {
    let stdout = '';
    let stderr = '';
    let zeit = false;
    let kind;
    try {
      kind = spawn(datei, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (fehler) {
      fertig({ code: null, stdout, stderr, zeit, fehler });
      return;
    }
    const uhr = setTimeout(() => {
      zeit = true;
      if (process.platform === 'win32' && kind.pid) spawnSync('taskkill', ['/pid', String(kind.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else kind.kill('SIGKILL');
    }, zeitlimitS * 1000);
    kind.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    kind.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    kind.on('error', (fehler) => {
      clearTimeout(uhr);
      fertig({ code: null, stdout, stderr, zeit, fehler });
    });
    kind.on('close', (code) => {
      clearTimeout(uhr);
      fertig({ code, stdout, stderr, zeit });
    });
  });
}

function leseJson(text) {
  const t = String(text).trim();
  for (const kandidat of [t, t.split(/\r?\n/).filter((z) => z.trim().startsWith('{')).pop()]) {
    if (!kandidat) continue;
    try {
      const j = JSON.parse(kandidat);
      if (j && typeof j === 'object') return j;
    } catch {}
  }
  return undefined;
}

const roh = (p) => kuerze([p.stderr, p.stdout].filter((s) => s && s.trim()).join(' | ') || '(keine Ausgabe)', 500);

/** Ordnet das Ergebnis eines agy-Laufs ein: { status, fehlerart?, text, antwort? }. */
export function werteAus(p, zeitlimitS) {
  if (p.zeit) return { status: 'fehler', fehlerart: 'zeit', text: `agy hat das Zeitlimit von ${zeitlimitS} s überschritten und wurde beendet. Rohtext: ${roh(p)}` };
  if (p.fehler) {
    const grund = p.fehler.code === 'ENOENT' ? 'agy nicht gefunden (installiert und im PATH?)' : p.fehler.message;
    return { status: 'fehler', fehlerart: 'anbieter', text: `agy ließ sich nicht starten: ${grund}` };
  }
  const antwort = leseJson(p.stdout);
  const art = (text) => (KONTINGENT.test(text) ? 'kontingent' : 'anbieter');
  if (p.code !== 0) return { status: 'fehler', fehlerart: art(`${p.stdout} ${p.stderr}`), text: `agy endete mit Exit ${p.code}. Rohtext: ${roh(p)}`, antwort };
  if (!antwort) return { status: 'fehler', fehlerart: art(`${p.stdout} ${p.stderr}`), text: `Antwort von agy ist kein lesbares JSON. Rohtext: ${roh(p)}` };
  if (antwort.status !== 'SUCCESS') {
    return { status: 'fehler', fehlerart: art(`${antwort.status} ${p.stdout} ${p.stderr}`), text: `agy meldet Status ${antwort.status ?? '(keiner)'}. Rohtext: ${roh(p)}`, antwort };
  }
  const text = typeof antwort.response === 'string' ? antwort.response.trim() : '';
  if (!text) {
    const verweigert = (antwort.denied_actions ?? []).map((a) => a.display_name ?? a.action).filter(Boolean);
    if (verweigert.length) {
      return { status: 'fehler', fehlerart: 'verweigert', text: `Leere Antwort, Gemini wollte Werkzeuge nutzen (verweigert: ${verweigert.join(', ')}). Alles Nötige gehört in den Auftrag.`, antwort };
    }
    return { status: 'fehler', fehlerart: 'leer', text: 'Gemini hat eine leere Antwort geliefert (trotz Status SUCCESS).', antwort };
  }
  return { status: 'ok', text, antwort };
}

/** Laut agy gilt total_tokens = input_tokens + output_tokens: Cache steckt in der Eingabe, Denken in der Ausgabe. */
export function geminiVerbrauch(usage = {}) {
  return {
    eingabe: usage.input_tokens ?? 0,
    ausgabe: usage.output_tokens ?? 0,
    denken: usage.thinking_tokens ?? 0,
    cache_lesen: usage.cache_read_tokens ?? 0,
  };
}

/**
 * Führt einen Auftrag mit Gemini aus und gibt das einheitliche Ergebnis zurück:
 * { anbieter, modell, status, fehlerart?, ergebnis, dauer_s, verbrauch, zeitpunkt }.
 */
export async function fuehreGeminiAus(cfg, { starte = starteProzess, env = process.env, schreib = (s) => process.stdout.write(s), jetzt = () => new Date() } = {}) {
  const modell = geminiModellId(cfg.modell, cfg.aufwand);
  schreib(`Agent: ${modell} über agy (Planungsmodus, leerer Temp-Ordner), Zeitlimit ${cfg.zeitlimit} s\n`);
  const zeilen = cfg.auftrag.split(/\r?\n/).length;
  schreib(`Auftrag (${zeilen} ${zeilen === 1 ? 'Zeile' : 'Zeilen'}, ${cfg.auftrag.length} Zeichen): ${kuerze(cfg.auftrag, 80)}\n`);

  const ordner = mkdtempSync(path.join(os.tmpdir(), 'guthaben-agent-gemini-'));
  // Kein --disable-slash-commands: laut agy 1.5.30 hebt das den Planungsmodus auf.
  const args = ['-p', `${VORSATZ}\n\n${cfg.auftrag}`, '--mode', 'plan', '--model', modell, '--output-format', 'json'];
  const start = Date.now();
  let p;
  try {
    p = await starte(agyDatei(), args, { cwd: ordner, env: geminiUmgebung(env), zeitlimitS: cfg.zeitlimit });
  } finally {
    rmSync(ordner, { recursive: true, force: true, maxRetries: 3 });
  }
  const a = werteAus(p, cfg.zeitlimit);
  const verbrauch = geminiVerbrauch(a.antwort?.usage);
  const dauer = typeof a.antwort?.duration_seconds === 'number' && a.antwort.duration_seconds > 0 ? a.antwort.duration_seconds : (Date.now() - start) / 1000;
  const zeitpunkt = jetzt().toISOString();

  const daten = datenOrdner(env);
  mkdirSync(daten, { recursive: true });
  const zeile = { zeit: zeitpunkt, anbieter: 'gemini', modell, auftrag: kuerze(cfg.auftrag, 120), kosten_usd: 0, tokens: verbrauch, ergebnis: a.fehlerart ?? 'ok' };
  appendFileSync(path.join(daten, 'laeufe.jsonl'), `${JSON.stringify(zeile)}\n`);

  schreib(a.status === 'ok' ? `\n${a.text}\n` : `\nFehler (${a.fehlerart}): ${a.text}\n`);
  const v = verbrauch;
  schreib(`\nErgebnis: ${a.fehlerart ?? 'ok'} | Dauer: ${dauer.toFixed(1)} s | Tokens: ${v.eingabe + v.ausgabe} (ein ${v.eingabe}, davon Cache ${v.cache_lesen}; aus ${v.ausgabe}, davon denken ${v.denken})\n`);

  return {
    anbieter: 'gemini',
    modell,
    status: a.status,
    ...(a.fehlerart && { fehlerart: a.fehlerart }),
    ergebnis: a.text,
    dauer_s: Math.round(dauer * 10) / 10,
    verbrauch: { eingabe: verbrauch.eingabe, ausgabe: verbrauch.ausgabe, denken: verbrauch.denken },
    zeitpunkt,
  };
}

/** Kontingente aus `agy usage --json`: { erreichbar, gruppen: [{ name, toepfe: [{ fenster, frei_prozent, zuruecksetzung }] }] }. */
export async function leseKontingent({ starte = starteProzess, env = process.env } = {}) {
  const p = await starte(agyDatei(), ['usage', '--json'], { cwd: os.tmpdir(), env: geminiUmgebung(env), zeitlimitS: 30 });
  const a = werteAus(p, 30);
  const gruppen = a.antwort?.command?.data?.groups;
  if (a.fehlerart && a.fehlerart !== 'leer') return { erreichbar: false, fehler: a.text };
  if (!Array.isArray(gruppen)) return { erreichbar: false, fehler: `Antwort von agy usage ohne Kontingente. Rohtext: ${roh(p)}` };
  return {
    erreichbar: true,
    gruppen: gruppen.map((g) => ({
      name: g.name,
      toepfe: (g.buckets ?? []).map((b) => ({
        fenster: b.window,
        frei_prozent: Math.round((Number(b.remaining_fraction) || 0) * 100), // gerundet wie in agys eigener Anzeige
        zuruecksetzung: b.reset_time ?? null,
      })),
    })),
  };
}
