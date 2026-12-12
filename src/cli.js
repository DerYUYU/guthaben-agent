#!/usr/bin/env node
// agent "<auftrag>" [--anbieter claude|gemini] [Optionen]
// agent --kosten | agent --stand [--json]
import { parseArgs } from 'node:util';
import { statSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MODELLE, AgentFehler, datenOrdner, fuehreAus, pruefeSchluessel } from './agent.js';
import { GEMINI_STUFEN, geminiModellId, fuehreGeminiAus, leseKontingent } from './gemini.js';
import { leseLaeufe, formatiereKosten, fasseZusammen, formatiereStand } from './kosten.js';

export const HILFE = `Aufruf:
  agent "<auftrag>" [Optionen]
  agent --auftrag-datei <pfad> [Optionen]
  agent --kosten
  agent --stand [--json]

Optionen für beide Anbieter:
  --anbieter <name>     claude | gemini (Standard: claude)
  --auftrag-datei <pfad> Auftrag aus einer UTF-8-Datei (für mehrzeilige Aufträge;
                        über agent.cmd geht bei Text alles nach dem ersten Zeilenumbruch verloren)
  --ergebnis-datei <pfad> Ergebnis zusätzlich als JSON in diese Datei (gleiches Format für beide)

Nur --anbieter claude (Agent SDK, API-Guthaben):
  --ordner <pfad>       Arbeitsordner des Agenten (Standard: aktueller Ordner)
  --modell <name>       sonnet | opus | haiku (Standard: sonnet)
  --budget <dollar>     harte Kostengrenze je Auftrag (Standard: 2)
  --max-runden <n>      höchstens so viele Runden (Standard: 30)

Nur --anbieter gemini (agy, Abo-Kontingent, ohne Dateizugriff):
  --modell <name>       carbon | neon | hydrogen (Standard: neon)
  --aufwand <stufe>     low | medium | high | xhigh (Standard: medium; carbon ohne xhigh)
  --zeitlimit <s>       Sekunden bis zum Abbruch (Standard: 300)

Übersichten:
  --kosten              Übersicht der bisherigen Läufe beider Anbieter
  --stand               Gemini-Kontingente und Claude-Kosten heute und im Monat
  --json                mit --stand: maschinenlesbar
  --hilfe               diese Hilfe

Exit-Codes: 0 ok, 2 Eingabefehler, 3 Anbieter- oder Kontingentfehler, 4 leer oder verweigert, 5 Zeit.
`;

export const EXIT = { ok: 0, eingabe: 2, anbieter: 3, kontingent: 3, leer: 4, verweigert: 4, zeit: 5 };

const MAX_ZEITLIMIT_S = 86400;
const NUR_CLAUDE = ['ordner', 'budget', 'max-runden'];
const NUR_GEMINI = ['aufwand', 'zeitlimit'];

function pruefeErgebnisDatei(datei, cwd) {
  const pfad = path.resolve(cwd, datei);
  let ok = false;
  try {
    ok = statSync(path.dirname(pfad)).isDirectory();
  } catch {}
  if (!ok) throw new AgentFehler(`Ordner für --ergebnis-datei nicht gefunden: ${path.dirname(pfad)}`);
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
      },
    }));
  } catch (e) {
    throw new AgentFehler(e.message);
  }
  if (werte.hilfe) return { aktion: 'hilfe' };
  if (werte.kosten) return { aktion: 'kosten' };
  if (werte.stand) return { aktion: 'stand', json: werte.json };
  if (werte.json) throw new AgentFehler('--json gibt es nur zusammen mit --stand.');

  const anbieter = werte.anbieter ?? 'claude';
  if (anbieter !== 'claude' && anbieter !== 'gemini') throw new AgentFehler(`Unbekannter Anbieter "${anbieter}", erlaubt: claude, gemini.`);
  const fremd = (anbieter === 'claude' ? NUR_GEMINI : NUR_CLAUDE).find((o) => werte[o] !== undefined);
  if (fremd) {
    const grund = anbieter === 'gemini' ? ' Gemini arbeitet ohne Dateizugriff in einem leeren Temp-Ordner und ohne Kosten in Dollar; Inhalte gehören in den Auftrag.' : '';
    throw new AgentFehler(`--${fremd} gilt nur für --anbieter ${anbieter === 'claude' ? 'gemini' : 'claude'}.${grund}`);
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

  if (anbieter === 'gemini') {
    const modell = werte.modell ?? 'neon';
    if (!Object.hasOwn(GEMINI_STUFEN, modell)) {
      throw new AgentFehler(`Unbekanntes Gemini-Modell "${modell}", erlaubt: ${Object.keys(GEMINI_STUFEN).join(', ')}.`);
    }
    const aufwand = werte.aufwand ?? 'medium';
    if (!GEMINI_STUFEN[modell].includes(aufwand)) {
      throw new AgentFehler(`Aufwand "${aufwand}" gibt es für ${modell} nicht, erlaubt: ${GEMINI_STUFEN[modell].join(', ')}.`);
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
  let istOrdner = false;
  try {
    istOrdner = statSync(ordner).isDirectory();
  } catch {}
  if (!istOrdner) throw new AgentFehler(`Ordner nicht gefunden: ${ordner}`);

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

const schreibeJson = (datei, obj) => writeFileSync(datei, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');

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
        claude: { heute_usd: s.heute, laeufe_heute: s.anzahlHeute, monat_usd: s.monat, laeufe_monat: s.anzahlMonat },
      };
      schreib(cfg.json ? `${JSON.stringify(stand, null, 2)}\n` : formatiereStand(stand));
      return 0;
    }
    if (cfg.quelle === 'text' && /[\r\n]/.test(cfg.auftrag)) {
      fehler('Warnung: Der Auftrag enthält Zeilenumbrüche. Über agent.cmd geht alles nach dem ersten Umbruch verloren, auch Optionen dahinter. Besser --auftrag-datei <pfad>.\n');
    }
    let ergebnis;
    if (cfg.anbieter === 'gemini') {
      ergebnis = await fuehreGeminiAus(cfg, { starte, env, schreib, warne: fehler, jetzt });
    } else {
      pruefeSchluessel(env);
      if (!query) ({ query } = await import('@anthropic-ai/claude-agent-sdk'));
      const start = Date.now();
      const r = await fuehreAus(cfg, { query, env, schreib, jetzt });
      ergebnis = claudeErgebnis(cfg, r, (Date.now() - start) / 1000, jetzt().toISOString());
    }
    if (cfg.ergebnisDatei) schreibeJson(cfg.ergebnisDatei, ergebnis);
    return EXIT[ergebnis.fehlerart ?? 'ok'];
  } catch (e) {
    if (!(e instanceof AgentFehler)) throw e;
    fehler(`Fehler: ${e.message}\n`);
    const ziel = cfg?.ergebnisDatei ?? rohWert(argv, 'ergebnis-datei');
    if (ziel) {
      const anbieter = cfg?.anbieter ?? (rohWert(argv, 'anbieter') === 'gemini' ? 'gemini' : 'claude');
      const modell = cfg?.aktion !== 'auftrag' ? null : anbieter === 'gemini' ? geminiModellId(cfg.modell, cfg.aufwand) : MODELLE[cfg.modell];
      try {
        schreibeJson(path.resolve(cwd, ziel), {
          anbieter,
          modell,
          status: 'fehler',
          fehlerart: 'eingabe',
          ergebnis: e.message,
          dauer_s: 0,
          verbrauch: { eingabe: 0, ausgabe: 0 },
          zeitpunkt: jetzt().toISOString(),
        });
      } catch (w) {
        fehler(`Ergebnisdatei nicht schreibbar: ${w.message}\n`);
      }
    }
    return EXIT.eingabe;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
