#!/usr/bin/env node
// agent "<auftrag>" [--anbieter claude|gemini|antigravity] [Optionen]
// agent --kosten | agent --stand [--json]
import { parseArgs } from 'node:util';
import { statSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MODELLE, AgentFehler, datenOrdner, fuehreAus, pruefeSchluessel } from './agent.js';
import { AGY_ANBIETER, agyModellId, fuehreAgyAus, leseKontingent } from './agy.js';
import { leseLaeufe, formatiereKosten, fasseZusammen, formatiereStand } from './kosten.js';

export const HILFE = `Aufruf:
  agent "<auftrag>" [Optionen]
  agent --auftrag-datei <pfad> [Optionen]
  agent --kosten
  agent --stand [--json]

Optionen für alle Anbieter:
  --anbieter <name>     claude | gemini | antigravity (Standard: claude)
  --auftrag-datei <pfad> Auftrag aus einer UTF-8-Datei (für mehrzeilige Aufträge;
                        über agent.cmd geht bei Text alles nach dem ersten Zeilenumbruch verloren)
  --ergebnis-datei <pfad> Ergebnis zusätzlich als JSON in diese Datei (gleiches Format für alle):
                        {anbieter, modell, status: ok|fehler, fehlerart?, ergebnis, dauer_s, verbrauch, zeitpunkt}.
                        Eine alte Datei wird zu Beginn gelöscht; der Ordner muss schon da sein.

Nur --anbieter claude (Agent SDK, API-Guthaben):
  --ordner <pfad>       Arbeitsordner des Agenten (Standard: aktueller Ordner)
  --modell <name>       sonnet | opus | haiku (Standard: sonnet)
  --budget <dollar>     harte Kostengrenze je Auftrag (Standard: 2)
  --max-runden <n>      höchstens so viele Runden (Standard: 30)

Nur --anbieter gemini (agy, Abo-Kontingent, ohne Dateizugriff; der ganze Inhalt gehört in den
Auftrag, unter Windows höchstens rund 32.600 Zeichen):
  --modell <name>       carbon | neon | hydrogen (Standard: neon)
  --aufwand <stufe>     low | medium | high | xhigh (Standard: medium; carbon ohne xhigh)
  --zeitlimit <s>       Sekunden, dann wird agy samt Unterprozessen beendet (Standard: 300)

Nur --anbieter antigravity (Claude-Modelle über agy, Abo-Kontingent "Claude and GPT models";
gleicher Weg und gleiche Grenzen wie gemini; Antigravity verlangt dafür eingeschaltete
Datenerfassung: der Auftrag geht an Google, nur unkritische Inhalte):
  --modell <name>       opus | sonnet (Standard: sonnet)
  --aufwand <stufe>     low | medium | high (Standard: medium)
  --zeitlimit <s>       wie bei gemini (Standard: 300)

Übersichten:
  --kosten              Übersicht der bisherigen Läufe aller Anbieter
  --stand               agy-Kontingente (Gemini und Claude über Antigravity) und Claude-API-Kosten
                        heute und im Monat (Exit 0 auch ohne agy)
  --json                mit --stand: maschinenlesbar, {zeitpunkt, gemini: {erreichbar, fehler, gruppen},
                        jede Gruppe mit anbieter (gemini, antigravity oder null),
                        claude: {heute_usd, laeufe_heute, monat_usd, laeufe_monat}}
  --hilfe, -h, --help   diese Hilfe

Exit-Codes: 0 ok, 2 Eingabefehler, 3 Anbieter- oder Kontingentfehler, 4 leer oder verweigert, 5 Zeit.
Die Ergebnisdatei nennt dazu die fehlerart: eingabe (2), anbieter oder kontingent (3), leer oder
verweigert (4), zeit (5). Exit 1 ist ein unerwarteter Fehler im Werkzeug selbst, dann ohne Ergebnisdatei.
`;

export const EXIT = { ok: 0, eingabe: 2, anbieter: 3, kontingent: 3, leer: 4, verweigert: 4, zeit: 5 };

const MAX_ZEITLIMIT_S = 86400;
const NUR_CLAUDE = ['ordner', 'budget', 'max-runden'];
const NUR_AGY = ['aufwand', 'zeitlimit'];
const ANBIETER = ['claude', ...Object.keys(AGY_ANBIETER)];

/** Fehler an der Ergebnisdatei selbst: Dann wird nicht noch einmal versucht, in sie zu schreiben. */
class ErgebnisDateiFehler extends AgentFehler {}

const istOrdner = (pfad) => {
  try {
    return statSync(pfad).isDirectory();
  } catch {
    return false;
  }
};

function pruefeErgebnisDatei(datei, cwd) {
  const pfad = path.resolve(cwd, datei);
  if (!istOrdner(path.dirname(pfad))) throw new ErgebnisDateiFehler(`Ordner für --ergebnis-datei nicht gefunden: ${path.dirname(pfad)}`);
  if (istOrdner(pfad)) throw new ErgebnisDateiFehler(`--ergebnis-datei zeigt auf einen Ordner, nicht auf eine Datei: ${pfad}`);
  return pfad;
}

export function parseOptionen(argv, cwd = process.cwd()) {
  let werte, positionals;
  try {
    ({ values: werte, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        anbieter: { type: 'string' },
        ordner: { type: 'string' },
        'auftrag-datei': { type: 'string' },
        'ergebnis-datei': { type: 'string' },
        modell: { type: 'string' },
        budget: { type: 'string' },
        'max-runden': { type: 'string' },
        aufwand: { type: 'string' },
        zeitlimit: { type: 'string' },
        kosten: { type: 'boolean', default: false },
        stand: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        hilfe: { type: 'boolean', short: 'h', default: false },
        help: { type: 'boolean', default: false },
      },
    }));
  } catch (e) {
    throw new AgentFehler(`${e.message} (agent --hilfe zeigt alle Optionen)`);
  }
  if (werte.hilfe || werte.help) return { aktion: 'hilfe' };
  if (werte.json && !werte.stand) throw new AgentFehler('--json gibt es nur zusammen mit --stand.');
  if (werte.kosten) return { aktion: 'kosten' };
  if (werte.stand) return { aktion: 'stand', json: werte.json };

  const anbieter = werte.anbieter ?? 'claude';
  if (!ANBIETER.includes(anbieter)) throw new AgentFehler(`Unbekannter Anbieter "${anbieter}", erlaubt: ${ANBIETER.join(', ')}.`);
  const agy = AGY_ANBIETER[anbieter];
  const fremd = (agy ? NUR_CLAUDE : NUR_AGY).find((o) => werte[o] !== undefined);
  if (fremd) {
    const grund = agy ? ` ${agy.name} arbeitet über agy ohne Dateizugriff in einem leeren Temp-Ordner und ohne Kosten in Dollar; Inhalte gehören in den Auftrag.` : '';
    throw new AgentFehler(`--${fremd} gilt nur für --anbieter ${agy ? 'claude' : 'gemini oder antigravity'}.${grund}`);
  }

  let auftrag = positionals.join(' ').trim();
  const datei = werte['auftrag-datei'];
  if (datei !== undefined) {
    if (auftrag) throw new AgentFehler('Entweder Text-Auftrag oder --auftrag-datei, nicht beides.');
    const pfad = path.resolve(cwd, datei);
    try {
      auftrag = readFileSync(pfad, 'utf8').replace(/^﻿/, '').trim();
    } catch (e) {
      throw new AgentFehler(`Auftragsdatei nicht lesbar: ${pfad} (${e.code ?? e.message})`);
    }
    if (!auftrag) throw new AgentFehler(`Auftragsdatei ist leer: ${pfad}`);
  }
  if (!auftrag) throw new AgentFehler('Kein Auftrag angegeben.');
  const quelle = datei === undefined ? 'text' : 'datei';
  const ergebnis = werte['ergebnis-datei'] === undefined ? {} : { ergebnisDatei: pruefeErgebnisDatei(werte['ergebnis-datei'], cwd) };

  if (agy) {
    const modell = werte.modell ?? agy.standardModell;
    if (!Object.hasOwn(agy.stufen, modell)) {
      throw new AgentFehler(`Unbekanntes Modell "${modell}" für ${agy.name}, erlaubt: ${Object.keys(agy.stufen).join(', ')}.`);
    }
    const aufwand = werte.aufwand ?? 'medium';
    if (!agy.stufen[modell].includes(aufwand)) {
      throw new AgentFehler(`Aufwand "${aufwand}" gibt es für ${modell} nicht, erlaubt: ${agy.stufen[modell].join(', ')}.`);
    }
    const zeitlimit = Number(werte.zeitlimit ?? '300');
    // Obergrenze: Ab rund 24 Tagen läuft der Zeitgeber von Node über und würde sofort auslösen.
    if (!(zeitlimit > 0 && zeitlimit <= MAX_ZEITLIMIT_S)) {
      throw new AgentFehler(`--zeitlimit muss eine Zahl > 0 und höchstens ${MAX_ZEITLIMIT_S} (ein Tag) sein, nicht "${werte.zeitlimit}".`);
    }
    return { aktion: 'auftrag', anbieter, auftrag, quelle, modell, aufwand, zeitlimit, ...ergebnis };
  }

  const modell = werte.modell ?? 'sonnet';
  if (!Object.hasOwn(MODELLE, modell)) {
    throw new AgentFehler(`Unbekanntes Modell "${modell}", erlaubt: ${Object.keys(MODELLE).join(', ')}.`);
  }
  const budget = Number(werte.budget ?? '2');
  if (!Number.isFinite(budget) || budget <= 0) throw new AgentFehler(`--budget muss eine Zahl > 0 sein, nicht "${werte.budget}".`);
  const maxRunden = Number(werte['max-runden'] ?? '30');
  if (!Number.isInteger(maxRunden) || maxRunden < 1) {
    throw new AgentFehler(`--max-runden muss eine ganze Zahl >= 1 sein, nicht "${werte['max-runden']}".`);
  }
  const ordner = path.resolve(cwd, werte.ordner ?? '.');
  if (!istOrdner(ordner)) throw new AgentFehler(`Ordner nicht gefunden: ${ordner}`);

  return { aktion: 'auftrag', anbieter, auftrag, quelle, ordner, modell, budget, maxRunden, ...ergebnis };
}

/** Wert einer Option direkt aus argv, auch wenn das Parsen sonst scheitert (für die Ergebnisdatei bei Eingabefehlern). */
function rohWert(argv, name) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === `--${name}`) return argv[i + 1];
    if (argv[i].startsWith(`--${name}=`)) return argv[i].slice(name.length + 3);
  }
  return undefined;
}

function claudeErgebnis(cfg, r, dauerS, zeitpunkt) {
  const t = r.tokens;
  const fehlerart = r.ergebnis === 'ok' ? undefined : r.ergebnis === 'budget' ? 'kontingent' : 'anbieter';
  return {
    anbieter: 'claude',
    modell: MODELLE[cfg.modell],
    status: fehlerart ? 'fehler' : 'ok',
    ...(fehlerart && { fehlerart }),
    ergebnis: [r.text, r.fehler].filter(Boolean).join('\n'),
    dauer_s: Math.round(dauerS * 10) / 10,
    verbrauch: { eingabe: t.eingabe + t.cache_lesen + t.cache_schreiben, ausgabe: t.ausgabe, kosten_usd: r.kosten },
    zeitpunkt,
  };
}

/** Schreibt die Ergebnisdatei. Geht das nicht, steht der Grund auf stderr und die Funktion gibt false zurück. */
function schreibeErgebnis(datei, obj, fehler) {
  try {
    writeFileSync(datei, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
    return true;
  } catch (e) {
    fehler(`Fehler: Ergebnisdatei nicht schreibbar: ${datei} (${e.code ?? e.message})\n`);
    return false;
  }
}

const usd = (x) => Math.round(x * 1e6) / 1e6;

/** Gibt den Exit-Code zurück. */
export async function main(argv, { query, starte, env = process.env, schreib = (s) => process.stdout.write(s), fehler = (s) => process.stderr.write(s), cwd = process.cwd(), jetzt = () => new Date() } = {}) {
  let cfg;
  try {
    cfg = parseOptionen(argv, cwd);
    if (cfg.aktion === 'hilfe') {
      schreib(HILFE);
      return 0;
    }
    if (cfg.aktion === 'kosten') {
      schreib(formatiereKosten(leseLaeufe(path.join(datenOrdner(env), 'laeufe.jsonl')), jetzt()));
      return 0;
    }
    if (cfg.aktion === 'stand') {
      const kontingent = await leseKontingent({ starte, env, warne: fehler });
      const s = fasseZusammen(leseLaeufe(path.join(datenOrdner(env), 'laeufe.jsonl')), jetzt());
      const stand = {
        zeitpunkt: jetzt().toISOString(),
        gemini: kontingent,
        claude: { heute_usd: usd(s.heute), laeufe_heute: s.anzahlHeute, monat_usd: usd(s.monat), laeufe_monat: s.anzahlMonat },
      };
      schreib(cfg.json ? `${JSON.stringify(stand, null, 2)}\n` : formatiereStand(stand));
      return 0;
    }
    if (cfg.quelle === 'text' && /[\r\n]/.test(cfg.auftrag)) {
      fehler('Warnung: Der Auftrag enthält Zeilenumbrüche. Über agent.cmd geht alles nach dem ersten Umbruch verloren, auch Optionen dahinter. Besser --auftrag-datei <pfad>.\n');
    }
    if (cfg.ergebnisDatei) {
      // Eine Datei aus einem früheren Lauf darf nie als Ergebnis dieses Laufs gelesen werden.
      try {
        rmSync(cfg.ergebnisDatei, { force: true });
      } catch (e) {
        throw new ErgebnisDateiFehler(`Ergebnisdatei nicht schreibbar: ${cfg.ergebnisDatei} (${e.code ?? e.message})`);
      }
    }
    let ergebnis;
    if (AGY_ANBIETER[cfg.anbieter]) {
      ergebnis = await fuehreAgyAus(cfg, { starte, env, schreib, warne: fehler, jetzt });
    } else {
      pruefeSchluessel(env);
      if (!query) ({ query } = await import('@anthropic-ai/claude-agent-sdk'));
      const start = Date.now();
      const r = await fuehreAus(cfg, { query, env, schreib, jetzt });
      ergebnis = claudeErgebnis(cfg, r, (Date.now() - start) / 1000, jetzt().toISOString());
    }
    // Ohne Ergebnisdatei kann der Aufrufer das Ergebnis nicht lesen: Dann zählt der Lauf als Eingabefehler.
    if (cfg.ergebnisDatei && !schreibeErgebnis(cfg.ergebnisDatei, ergebnis, fehler)) return EXIT.eingabe;
    return EXIT[ergebnis.fehlerart ?? 'ok'] ?? EXIT.anbieter;
  } catch (e) {
    if (!(e instanceof AgentFehler)) throw e;
    fehler(`Fehler: ${e.message}\n`);
    const ziel = cfg?.ergebnisDatei ?? rohWert(argv, 'ergebnis-datei');
    if (ziel && !(e instanceof ErgebnisDateiFehler)) {
      const anbieter = cfg?.anbieter ?? (ANBIETER.includes(rohWert(argv, 'anbieter')) ? rohWert(argv, 'anbieter') : 'claude');
      const modell = cfg?.aktion !== 'auftrag' ? null : AGY_ANBIETER[anbieter] ? agyModellId(cfg) : MODELLE[cfg.modell];
      schreibeErgebnis(path.resolve(cwd, ziel), { anbieter, modell, status: 'fehler', fehlerart: 'eingabe', ergebnis: e.message, dauer_s: 0, verbrauch: { eingabe: 0, ausgabe: 0 }, zeitpunkt: jetzt().toISOString() }, fehler);
    }
    return EXIT.eingabe;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
