// Anbieter über die Antigravity CLI `agy` (Abo-Kontingent, kein API-Schlüssel): gemini und antigravity
// (Claude-Modelle in Antigravity). Beide nutzen genau denselben Weg, nur Modell und Anbieterkennung unterscheiden sich.
// agy läuft immer im Planungsmodus in einem frisch angelegten, leeren Temp-Ordner und ohne Shell.
// Die Startfunktion kommt von außen herein, damit die Tests agy nachbauen können.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { AgentFehler, datenOrdner, kuerze } from './agent.js';

/** Erlaubte Aufwandsstufen je Modell (agy models: gemini-4-<modell>-<aufwand>). */
export const GEMINI_STUFEN = {
  carbon: ['low', 'medium', 'high'],
  neon: ['low', 'medium', 'high', 'xhigh'],
  hydrogen: ['low', 'medium', 'high', 'xhigh'],
};

export const geminiModellId = (modell, aufwand) => `gemini-4-${modell}-${aufwand}`;

/** Erlaubte Aufwandsstufen der Claude-Modelle in Antigravity (agy models: claude-<modell>-5-5-<aufwand>, kein xhigh). */
export const ANTIGRAVITY_STUFEN = {
  opus: ['low', 'medium', 'high'],
  sonnet: ['low', 'medium', 'high'],
};

/**
 * Die Anbieter über agy: Anzeigename, Modelle mit Stufen, Standardmodell, Abbildung auf die agy-Modell-ID und
 * ob agy die Cache-Tokens schon in input_tokens zählt (Gemini) oder zusätzlich meldet (Claude, gemessen mit agy
 * 1.5.30: cache_read_tokens größer als input_tokens, total_tokens = input_tokens + output_tokens).
 */
export const AGY_ANBIETER = {
  gemini: { name: 'Gemini', stufen: GEMINI_STUFEN, standardModell: 'neon', modellId: geminiModellId, cacheInEingabe: true },
  antigravity: { name: 'Claude über Antigravity', stufen: ANTIGRAVITY_STUFEN, standardModell: 'sonnet', modellId: (modell, aufwand) => `claude-${modell}-5-5-${aufwand}`, cacheInEingabe: false },
};

const anbieterVon = (cfg) => {
  const schluessel = cfg.anbieter ?? 'gemini';
  if (!Object.hasOwn(AGY_ANBIETER, schluessel)) throw new AgentFehler(`Unbekannter Anbieter für agy: ${schluessel}`);
  return AGY_ANBIETER[schluessel];
};
export const agyModellId = (cfg) => anbieterVon(cfg).modellId(cfg.modell, cfg.aufwand);

// Im Planungsmodus versucht das Modell sonst Dateien per Bash zu lesen, wird verweigert und antwortet leer.
export const VORSATZ = 'Nutze keine Werkzeuge und lies keine Dateien. Alles Nötige steht in diesem Auftrag.';

const KONTINGENT = /quota|rate.?limit|resource.?exhausted|exhausted|limit (reached|exceeded)|\b429\b/i;

export const agyDatei = (plattform = process.platform) => (plattform === 'win32' ? 'agy.exe' : 'agy');

/**
 * Argumente für agy. Aus dem Aufruf kommen nur das Modell (aus der festen Liste) und der Auftrag.
 * Der Auftrag ist ein einziges Argument und beginnt immer mit dem Vorsatz: Er kann deshalb weder
 * als Option noch als Slash-Befehl gelesen werden, und --mode plan lässt sich nicht aushebeln.
 * Bewusst über -p und nicht über stdin: Bei agy 1.5.30 ließ sich nicht nachweisen, dass --mode plan
 * für einen Auftrag aus stdin gilt. Kein --disable-slash-commands: das hebt den Planungsmodus auf.
 */
export const agyArgs = (cfg) => ['-p', `${VORSATZ}\n\n${cfg.auftrag}`, '--mode', 'plan', '--model', agyModellId(cfg), '--output-format', 'json'];

/** Windows nimmt je Prozessstart höchstens so viele Zeichen (gemessen: 32.766 geht, 32.767 scheitert mit ENAMETOOLONG). */
export const MAX_BEFEHLSZEILE = 32766;

/**
 * Länge der Befehlszeile, wie Node sie unter Windows baut: Argumente mit Leerzeichen, Tab oder "
 * stehen in Anführungszeichen, jedes " bekommt ein \ davor, und \ direkt vor einem " oder am Ende
 * werden verdoppelt.
 */
export function befehlszeilenLaenge(datei, args) {
  const laenge = (a) => {
    if (a === '') return 2;
    if (!/[ \t"]/.test(a)) return a.length;
    let extra = 2;
    let davor = 0; // Zahl der \ direkt vor der aktuellen Stelle
    for (let i = 0; i < a.length; i++) {
      const z = a[i];
      if (z === '\\') davor++;
      else {
        if (z === '"') extra += davor + 1;
        davor = 0;
      }
    }
    return a.length + extra + davor;
  };
  return [datei, ...args].reduce((summe, a) => summe + laenge(a), args.length);
}

/** Zu lange Aufträge sind ein Eingabefehler, bevor irgendetwas startet. Andere Systeme melden die Grenze erst beim Start. */
export function pruefeAuftragsLaenge(cfg, plattform = process.platform) {
  if (plattform !== 'win32') return;
  const zuViel = befehlszeilenLaenge(agyDatei(plattform), agyArgs(cfg)) - MAX_BEFEHLSZEILE;
  if (zuViel > 0) {
    throw new AgentFehler(
      `Der Auftrag ist für ${anbieterVon(cfg).name} zu lang: ${cfg.auftrag.length} Zeichen, das sind ${zuViel} zu viel. ` +
        `Die Windows-Kommandozeile fasst je Aufruf ${MAX_BEFEHLSZEILE} Zeichen (Anführungszeichen zählen doppelt). ` +
        'Auftrag kürzen oder teilen, oder --anbieter claude nehmen.',
    );
  }
}

const FREMD = /^(ANTHROPIC_|CLAUDE|PANE_|AGY_|ANTIGRAVITY_|GEMINI_|GOOGLE_)/i;
const GEHEIM = /TOKEN|SECRET|PASSWOR[DT]|PASSWD|CREDENTIAL|APIKEY|(^|_)KEY(_|$)/i;

/**
 * Umgebung für agy. Heraus fliegt, was agy nicht braucht und was schaden kann:
 * - ANTHROPIC_..., CLAUDE... und PANE_...: Schlüssel und Reste der aufrufenden Sitzung.
 * - AGY_..., ANTIGRAVITY_..., GEMINI_... und GOOGLE_...: Sie stellen Anmeldung und Abrechnung um
 *   (mit GEMINI_API_KEY oder AGY_ADC_AUTH rechnet agy über Schlüssel oder Cloud-Projekt ab statt über das Abo)
 *   oder hängen agy an eine laufende Antigravity-Sitzung. Nur AGY_CA_CERT bleibt (Zertifikat hinter Firmen-Proxy).
 * - Alles, dessen Name nach einem Geheimnis aussieht (Token, Secret, Passwort, Key, Credential).
 */
export function agyUmgebung(env) {
  return Object.fromEntries(Object.entries(env).filter(([n]) => /^AGY_CA_CERT$/i.test(n) || !(FREMD.test(n) || GEHEIM.test(n))));
}

/** Beendet einen Prozess samt Unterprozessen. */
export function beendeBaum(kind) {
  if (process.platform === 'win32' && kind.pid) {
    // voller Pfad, damit kein taskkill.exe aus dem aktuellen Ordner zum Zug kommt
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const r = spawnSync(taskkill, ['/pid', String(kind.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 10000 });
    if (r.status === 0) return;
  }
  kind.kill('SIGKILL');
}

/**
 * Startet ein Programm ohne Shell (Argumente gehen unverändert hinein, auch Zeilenumbrüche)
 * und liefert { code, stdout, stderr, zeit, fehler }. Beim Zeitlimit wird der ganze Prozessbaum
 * beendet. Die Funktion kehrt spätestens `nachfristMs` nach Zeitlimit oder Prozessende zurück,
 * auch wenn ein Enkelprozess die Ausgabe-Pipes offen hält (dann käme 'close' nie).
 */
export function starteProzess(datei, args, { cwd, env, zeitlimitS, nachfristMs = 2000 }) {
  return new Promise((fertig) => {
    let stdout = '';
    let stderr = '';
    let zeit = false;
    let uhr;
    let nachfrist;
    let kind;
    const ende = (rest) => {
      clearTimeout(uhr);
      clearTimeout(nachfrist);
      fertig({ stdout, stderr, zeit, ...rest });
    };
    try {
      kind = spawn(datei, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (fehler) {
      ende({ code: null, fehler });
      return;
    }
    const warteKurz = (code) => {
      nachfrist ??= setTimeout(() => {
        kind.stdout.destroy();
        kind.stderr.destroy();
        ende({ code });
      }, nachfristMs);
    };
    uhr = setTimeout(() => {
      zeit = true;
      beendeBaum(kind);
      warteKurz(null);
    }, zeitlimitS * 1000);
    kind.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    kind.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    kind.on('error', (fehler) => ende({ code: null, fehler }));
    kind.on('exit', (code) => {
      clearTimeout(uhr);
      warteKurz(code);
    });
    kind.on('close', (code) => ende({ code }));
  });
}

/** Legt einen frischen, leeren Temp-Ordner an, lässt `arbeit` darin laufen und löscht ihn danach, auch bei Fehlern. */
async function imLeerenOrdner(warne, arbeit, kennung = 'agy') {
  let ordner;
  try {
    ordner = mkdtempSync(path.join(os.tmpdir(), `guthaben-agent-${kennung}-`));
  } catch (fehler) {
    return { code: null, stdout: '', stderr: '', zeit: false, fehler };
  }
  try {
    return await arbeit(ordner);
  } finally {
    // Kurz nach einem Abbruch hält Windows den Ordner manchmal noch fest: ein paar Versuche, dann nur eine Warnung.
    for (let versuch = 1; ; versuch++) {
      try {
        rmSync(ordner, { recursive: true, force: true });
        break;
      } catch (e) {
        if (versuch === 5) {
          warne(`Warnung: Temp-Ordner ließ sich nicht löschen (${e.code ?? e.message}): ${ordner}\n`);
          break;
        }
        await new Promise((weiter) => setTimeout(weiter, 200));
      }
    }
  }
}

function leseJson(text) {
  const t = String(text).trim();
  const letzteZeile = t.split(/\r?\n/).filter((z) => z.trim().startsWith('{')).pop();
  for (const kandidat of [t, letzteZeile, t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)]) {
    if (!kandidat) continue;
    try {
      const j = JSON.parse(kandidat);
      if (j && typeof j === 'object') return j;
    } catch {}
  }
  return undefined;
}

const roh = (p) => kuerze([p.stderr, p.stdout].filter((s) => s && s.trim()).join(' | ') || '(keine Ausgabe)', 500);

/** Ordnet das Ergebnis eines agy-Laufs ein: { status, fehlerart?, text, antwort? }. `name` steht in den Meldungen. */
export function werteAus(p, zeitlimitS, name = 'Das Modell') {
  if (p.zeit) return { status: 'fehler', fehlerart: 'zeit', text: `agy hat das Zeitlimit von ${zeitlimitS} s überschritten und wurde beendet. Rohtext: ${roh(p)}` };
  if (p.fehler) {
    const grund = p.fehler.code === 'ENOENT' ? 'agy nicht gefunden (installiert und im PATH?)' : p.fehler.message;
    return { status: 'fehler', fehlerart: 'anbieter', text: `agy ließ sich nicht starten: ${grund}` };
  }
  const antwort = leseJson(p.stdout);
  // agy warnt so, wenn es den verlangten Modus nicht anwendet. Dann zählt die Antwort nicht.
  const modusWarnung = /^warning:.*--mode\b.*$/im.exec(p.stderr)?.[0];
  if (modusWarnung) {
    return { status: 'fehler', fehlerart: 'anbieter', text: `agy hat den Planungsmodus nicht angewendet, die Antwort wird verworfen. Meldung: ${kuerze(modusWarnung, 300)}`, antwort };
  }
  // Stichworte nur in Meldungen suchen, nicht in den Token-Zahlen (dort kann zufällig 429 stehen)
  const { usage, conversation_id, ...meldung } = antwort ?? {};
  const art = () => (KONTINGENT.test(`${antwort ? JSON.stringify(meldung) : p.stdout} ${p.stderr}`) ? 'kontingent' : 'anbieter');
  if (p.code !== 0) return { status: 'fehler', fehlerart: art(), text: `agy endete mit Exit ${p.code}. Rohtext: ${roh(p)}`, antwort };
  if (!antwort) return { status: 'fehler', fehlerart: art(), text: `Antwort von agy ist kein lesbares JSON. Rohtext: ${roh(p)}` };
  if (antwort.status !== 'SUCCESS') {
    return { status: 'fehler', fehlerart: art(), text: `agy meldet Status ${antwort.status ?? '(keiner)'}. Rohtext: ${roh(p)}`, antwort };
  }
  const text = typeof antwort.response === 'string' ? antwort.response.trim() : '';
  if (!text) {
    const verweigert = (antwort.denied_actions ?? []).map((a) => a.display_name ?? a.action).filter(Boolean);
    if (verweigert.length) {
      return { status: 'fehler', fehlerart: 'verweigert', text: `Leere Antwort, ${name} wollte Werkzeuge nutzen (verweigert: ${verweigert.join(', ')}). Alles Nötige gehört in den Auftrag.`, antwort };
    }
    return { status: 'fehler', fehlerart: 'leer', text: `${name} hat eine leere Antwort geliefert (trotz Status SUCCESS).`, antwort };
  }
  return { status: 'ok', text, antwort };
}

/**
 * Einheitlicher Verbrauch: eingabe enthält immer den Cache, ausgabe das Denken. Bei Gemini steckt der Cache
 * schon in input_tokens; bei Claude über Antigravity kommt er dazu (cacheInEingabe false).
 */
export function agyVerbrauch(usage, cacheInEingabe = true) {
  usage ??= {}; // agy kann "usage": null liefern, z. B. bei Fehlerantworten
  return {
    eingabe: (usage.input_tokens ?? 0) + (cacheInEingabe ? 0 : (usage.cache_read_tokens ?? 0)),
    ausgabe: usage.output_tokens ?? 0,
    denken: usage.thinking_tokens ?? 0,
    cache_lesen: usage.cache_read_tokens ?? 0,
  };
}

/**
 * Führt einen Auftrag über agy aus (cfg.anbieter: gemini oder antigravity) und gibt das einheitliche Ergebnis zurück:
 * { anbieter, modell, status, fehlerart?, ergebnis, dauer_s, verbrauch, zeitpunkt }.
 */
export async function fuehreAgyAus(
  cfg,
  { starte = starteProzess, env = process.env, schreib = (s) => process.stdout.write(s), warne = (s) => process.stderr.write(s), jetzt = () => new Date() } = {},
) {
  pruefeAuftragsLaenge(cfg);
  const anbieter = cfg.anbieter ?? 'gemini';
  const { name, cacheInEingabe } = AGY_ANBIETER[anbieter];
  const modell = agyModellId(cfg);
  schreib(`Agent: ${modell} über agy (Planungsmodus, leerer Temp-Ordner), Zeitlimit ${cfg.zeitlimit} s\n`);
  const zeilen = cfg.auftrag.split(/\r?\n/).length;
  schreib(`Auftrag (${zeilen} ${zeilen === 1 ? 'Zeile' : 'Zeilen'}, ${cfg.auftrag.length} Zeichen): ${kuerze(cfg.auftrag, 80)}\n`);

  const start = Date.now();
  const p = await imLeerenOrdner(warne, (ordner) => starte(agyDatei(), agyArgs(cfg), { cwd: ordner, env: agyUmgebung(env), zeitlimitS: cfg.zeitlimit }), anbieter);
  if (['ENAMETOOLONG', 'E2BIG'].includes(p.fehler?.code)) {
    throw new AgentFehler(`Der Auftrag ist für ${name} zu lang (${cfg.auftrag.length} Zeichen): Das Betriebssystem nimmt ihn nicht als Argument an. Auftrag kürzen oder teilen, oder --anbieter claude nehmen.`);
  }
  const a = werteAus(p, cfg.zeitlimit, name);
  const verbrauch = agyVerbrauch(a.antwort?.usage, cacheInEingabe);
  const dauer = typeof a.antwort?.duration_seconds === 'number' && a.antwort.duration_seconds > 0 ? a.antwort.duration_seconds : (Date.now() - start) / 1000;
  const zeitpunkt = jetzt().toISOString();

  // Die Kostenliste darf das Ergebnis nicht kosten: Schlägt das Schreiben fehl, gibt es nur eine Warnung.
  try {
    const daten = datenOrdner(env);
    mkdirSync(daten, { recursive: true });
    const zeile = { zeit: zeitpunkt, anbieter, modell, auftrag: kuerze(cfg.auftrag, 120), kosten_usd: 0, tokens: verbrauch, ergebnis: a.fehlerart ?? 'ok' };
    appendFileSync(path.join(daten, 'laeufe.jsonl'), `${JSON.stringify(zeile)}\n`);
  } catch (e) {
    warne(`Warnung: Kostenliste nicht schreibbar (${e.code ?? e.message}), dieser Lauf fehlt dort.\n`);
  }

  schreib(a.status === 'ok' ? `\n${a.text}\n` : `\nFehler (${a.fehlerart}): ${a.text}\n`);
  const v = verbrauch;
  schreib(`\nErgebnis: ${a.fehlerart ?? 'ok'} | Dauer: ${dauer.toFixed(1)} s | Tokens: ${v.eingabe + v.ausgabe} (ein ${v.eingabe}, davon Cache ${v.cache_lesen}; aus ${v.ausgabe}, davon denken ${v.denken})\n`);

  return {
    anbieter,
    modell,
    status: a.status,
    ...(a.fehlerart && { fehlerart: a.fehlerart }),
    ergebnis: a.text,
    dauer_s: Math.round(dauer * 10) / 10,
    verbrauch: { eingabe: verbrauch.eingabe, ausgabe: verbrauch.ausgabe, denken: verbrauch.denken },
    zeitpunkt,
  };
}

/** Welcher Anbieter aus welchem agy-Topf zahlt (Gruppennamen aus `agy usage --json`, agy 1.5.30). */
export function topfAnbieter(name = '') {
  if (/^gemini\b/i.test(name)) return 'gemini';
  if (/\bclaude\b/i.test(name)) return 'antigravity';
  return null;
}

/**
 * Kontingente aus `agy usage --json`. Immer dieselben Felder:
 * { erreichbar, fehler, gruppen: [{ name, anbieter, toepfe: [{ fenster, frei_prozent, zuruecksetzung }] }] }.
 * anbieter ist der Wert für --anbieter, der aus diesem Topf zahlt (gemini, antigravity), sonst null.
 * Nicht erreichbar: fehler ist ein Text und gruppen leer. Erreichbar: fehler ist null.
 */
export async function leseKontingent({ starte = starteProzess, env = process.env, warne = (s) => process.stderr.write(s) } = {}) {
  const p = await imLeerenOrdner(warne, (ordner) => starte(agyDatei(), ['usage', '--json'], { cwd: ordner, env: agyUmgebung(env), zeitlimitS: 30 }));
  const a = werteAus(p, 30);
  const gruppen = a.antwort?.command?.data?.groups;
  if (a.fehlerart && a.fehlerart !== 'leer') return { erreichbar: false, fehler: a.text, gruppen: [] };
  if (!Array.isArray(gruppen)) return { erreichbar: false, fehler: `Antwort von agy usage ohne Kontingente. Rohtext: ${roh(p)}`, gruppen: [] };
  return {
    erreichbar: true,
    fehler: null,
    gruppen: gruppen.map((g) => ({
      name: g.name,
      anbieter: topfAnbieter(g.name),
      toepfe: (g.buckets ?? []).map((b) => ({
        fenster: b.window,
        // gerundet wie in agys eigener Anzeige; null, wenn agy keinen Wert nennt (nicht mit 0 % verwechseln)
        frei_prozent: typeof b.remaining_fraction === 'number' ? Math.round(b.remaining_fraction * 100) : null,
        zuruecksetzung: b.reset_time ?? null,
      })),
    })),
  };
}
