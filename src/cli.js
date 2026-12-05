#!/usr/bin/env node
// agent "<auftrag>" [--ordner <pfad>] [--modell sonnet|opus|haiku] [--budget <dollar>] [--max-runden <n>]
// agent --kosten
import { parseArgs } from 'node:util';
import { statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MODELLE, AgentFehler, datenOrdner, fuehreAus, pruefeSchluessel } from './agent.js';
import { leseLaeufe, formatiereKosten } from './kosten.js';

export const HILFE = `Aufruf:
  agent "<auftrag>" [Optionen]
  agent --auftrag-datei <pfad> [Optionen]
  agent --kosten

Optionen:
  --auftrag-datei <pfad> Auftrag aus einer UTF-8-Datei (für mehrzeilige Aufträge;
                        über agent.cmd geht bei Text alles nach dem ersten Zeilenumbruch verloren)
  --ordner <pfad>       Arbeitsordner des Agenten (Standard: aktueller Ordner)
  --modell <name>       sonnet | opus | haiku (Standard: sonnet)
  --budget <dollar>     harte Kostengrenze je Auftrag (Standard: 2)
  --max-runden <n>      höchstens so viele Runden (Standard: 30)
  --kosten              Übersicht der bisherigen Läufe
  --hilfe               diese Hilfe
`;

export function parseOptionen(argv, cwd = process.cwd()) {
  let werte, positionals;
  try {
    ({ values: werte, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        ordner: { type: 'string' },
        'auftrag-datei': { type: 'string' },
        modell: { type: 'string', default: 'sonnet' },
        budget: { type: 'string', default: '2' },
        'max-runden': { type: 'string', default: '30' },
        kosten: { type: 'boolean', default: false },
        hilfe: { type: 'boolean', short: 'h', default: false },
      },
    }));
  } catch (e) {
    throw new AgentFehler(e.message);
  }
  if (werte.hilfe) return { aktion: 'hilfe' };
  if (werte.kosten) return { aktion: 'kosten' };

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
  if (!Object.hasOwn(MODELLE, werte.modell)) {
    throw new AgentFehler(`Unbekanntes Modell "${werte.modell}", erlaubt: ${Object.keys(MODELLE).join(', ')}.`);
  }
  const budget = Number(werte.budget);
  if (!Number.isFinite(budget) || budget <= 0) throw new AgentFehler(`--budget muss eine Zahl > 0 sein, nicht "${werte.budget}".`);
  const maxRunden = Number(werte['max-runden']);
  if (!Number.isInteger(maxRunden) || maxRunden < 1) {
    throw new AgentFehler(`--max-runden muss eine ganze Zahl >= 1 sein, nicht "${werte['max-runden']}".`);
  }
  const ordner = path.resolve(cwd, werte.ordner ?? '.');
  let istOrdner = false;
  try {
    istOrdner = statSync(ordner).isDirectory();
  } catch {}
  if (!istOrdner) throw new AgentFehler(`Ordner nicht gefunden: ${ordner}`);

  const quelle = datei === undefined ? 'text' : 'datei';
  return { aktion: 'auftrag', auftrag, quelle, ordner, modell: werte.modell, budget, maxRunden };
}

/** Gibt den Exit-Code zurück. */
export async function main(argv, { query, env = process.env, schreib = (s) => process.stdout.write(s), fehler = (s) => process.stderr.write(s), cwd = process.cwd(), jetzt = () => new Date() } = {}) {
  try {
    const cfg = parseOptionen(argv, cwd);
    if (cfg.aktion === 'hilfe') {
      schreib(HILFE);
      return 0;
    }
    if (cfg.aktion === 'kosten') {
      schreib(formatiereKosten(leseLaeufe(path.join(datenOrdner(env), 'laeufe.jsonl')), jetzt()));
      return 0;
    }
    if (cfg.quelle === 'text' && /[\r\n]/.test(cfg.auftrag)) {
      fehler('Warnung: Der Auftrag enthält Zeilenumbrüche. Über agent.cmd geht alles nach dem ersten Umbruch verloren, auch Optionen dahinter. Besser --auftrag-datei <pfad>.\n');
    }
    pruefeSchluessel(env);
    if (!query) ({ query } = await import('@anthropic-ai/claude-agent-sdk'));
    const r = await fuehreAus(cfg, { query, env, schreib, jetzt });
    return r.ergebnis === 'ok' ? 0 : 1;
  } catch (e) {
    if (!(e instanceof AgentFehler)) throw e;
    fehler(`Fehler: ${e.message}\n`);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
