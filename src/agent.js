// Kern des Agenten: Umgebung ohne Abo-Anmeldung, SDK-Optionen, Wächter und der Lauf selbst.
// Das SDK kommt als `query` von außen herein, damit die Tests es nachbauen können.
import { existsSync, mkdirSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const MODELLE = {
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  haiku: 'claude-haiku-5-5',
};

export const WERKZEUGE = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'];

export const SYSTEMANWEISUNG = [
  'Du arbeitest ausschließlich im aktuellen Arbeitsordner. Lies und ändere keine Dateien außerhalb davon.',
  'Führe niemals `git push` aus und ändere keine Git-Remotes. Commits sind erlaubt, wenn der Auftrag sie verlangt.',
  'Gib niemals Umgebungsvariablen, Schlüssel oder Zugangsdaten aus.',
].join('\n');

export class AgentFehler extends Error {}

/** Ordner für Protokoll und die abgeschottete Claude-Konfiguration (%USERPROFILE%\.guthaben-agent). */
export function datenOrdner(env = process.env) {
  return env.GUTHABEN_AGENT_DIR || path.join(os.homedir(), '.guthaben-agent');
}

export function pruefeSchluessel(env) {
  if (!env.ANTHROPIC_API_KEY || !env.ANTHROPIC_API_KEY.trim()) {
    throw new AgentFehler(
      'ANTHROPIC_API_KEY fehlt. Starte über agent.cmd bzw. ./agent ' +
        '(runpane secrets exec --project claude-api). Ohne Schlüssel läuft nichts, ' +
        'eine Abo-Anmeldung wird bewusst nicht benutzt.',
    );
  }
}

/**
 * Umgebung für den Claude-Code-Prozess des SDK.
 * - Alle Variablen ANTHROPIC_... und CLAUDE_CODE_... außer ANTHROPIC_API_KEY fliegen raus
 *   (OAuth-Token, Auth-Token, Bedrock/Vertex/Foundry, Profile, Basis-URL, Reste einer
 *   aufrufenden Claude-Code-Sitzung). Damit bleibt laut Vorrangliste nur der API-Schlüssel.
 * - CLAUDE_CONFIG_DIR zeigt auf einen eigenen, leeren Ordner: keine ~/.claude-Anmeldung,
 *   keine Nutzer-Einstellungen, Hooks, Plugins, Skills oder MCP-Server.
 * - CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1 nimmt den Schlüssel aus der Umgebung von Bash-Befehlen.
 */
export function baueUmgebung(env, configDir) {
  const neu = {};
  for (const [name, wert] of Object.entries(env)) {
    if (/^ANTHROPIC_API_KEY$/i.test(name)) neu.ANTHROPIC_API_KEY = wert;
    else if (/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$|CLAUDE_CONFIG_DIR$)/i.test(name)) continue;
    else neu[name] = wert;
  }
  neu.CLAUDE_CONFIG_DIR = configDir;
  neu.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = '1';
  neu.CLAUDE_AGENT_SDK_CLIENT_APP = 'guthaben-agent/0.1.0';
  return neu;
}

/** Unter Windows Git-Bash-Pfade wie /c/Projekte/x als C:/Projekte/x lesen. */
export function windowsPfad(p, plattform = process.platform) {
  if (plattform !== 'win32') return p;
  const m = /^\/([a-zA-Z])(?=\/|$)(.*)$/.exec(p);
  return m ? `${m[1].toUpperCase()}:${m[2] || '/'}` : p;
}

function liegtIn(wurzel, pfad) {
  const rel = path.relative(wurzel, path.resolve(wurzel, windowsPfad(pfad)));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

const verweigere = (grund) => ({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: grund },
});

/** PreToolUse-Wächter: Dateiwerkzeuge nur im Ordner, kein git push. */
export function baueWaechter(ordner) {
  const wurzel = path.resolve(ordner);
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const t = input.tool_input ?? {};
    if (input.tool_name === 'Bash' && /\bgit(\s+-\S+(\s+(?!-)\S+)?)*\s+push\b/.test(String(t.command ?? ''))) {
      return verweigere('git push ist für diesen Agenten gesperrt.');
    }
    const pfade = [t.file_path, t.path, t.notebook_path];
    // nur bei Glob ist pattern ein Pfadmuster; bei Grep ist es ein Regex (z. B. \bwort)
    if (input.tool_name === 'Glob' && typeof t.pattern === 'string' && path.isAbsolute(windowsPfad(t.pattern))) pfade.push(t.pattern);
    const draussen = pfade.find((p) => typeof p === 'string' && p !== '' && !liegtIn(wurzel, p));
    return draussen ? verweigere(`Pfad außerhalb des Arbeitsordners: ${draussen}`) : {};
  };
}

export function baueSdkOptionen(cfg, { env, abortController, waechter }) {
  return {
    cwd: cfg.ordner,
    model: MODELLE[cfg.modell],
    maxBudgetUsd: cfg.budget,
    maxTurns: cfg.maxRunden,
    tools: WERKZEUGE,
    allowedTools: WERKZEUGE,
    disallowedTools: ['Bash(git push:*)'],
    permissionMode: 'dontAsk',
    permissionPrompts: 'none',
    // nur Projekt-Einstellungen des Zielordners (u. a. dessen CLAUDE.md), nie 'user'
    settingSources: ['project'],
    strictMcpConfig: true,
    mcpServers: {},
    persistSession: false,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: SYSTEMANWEISUNG },
    hooks: { PreToolUse: [{ hooks: [waechter] }] },
    env,
    abortController,
  };
}

export const kuerze = (text, max) => {
  const flach = String(text).replace(/\s+/g, ' ').trim();
  return flach.length > max ? `${flach.slice(0, max - 1)}…` : flach;
};

function beschreibeWerkzeug(name, input = {}, ordner) {
  const pfad = input.file_path ?? input.path ?? input.notebook_path;
  if (typeof pfad === 'string') {
    const rel = path.relative(ordner, path.resolve(ordner, windowsPfad(pfad)));
    return `${name} ${rel.startsWith('..') ? pfad : rel || '.'}`;
  }
  if (input.command) return `${name} ${kuerze(input.command, 80)}`;
  if (input.pattern) return `${name} ${kuerze(input.pattern, 80)}`;
  return name;
}

export function zaehleTokens(modelUsage = {}) {
  const t = { eingabe: 0, ausgabe: 0, cache_lesen: 0, cache_schreiben: 0 };
  for (const u of Object.values(modelUsage)) {
    t.eingabe += u.inputTokens ?? 0;
    t.ausgabe += u.outputTokens ?? 0;
    t.cache_lesen += u.cacheReadInputTokens ?? 0;
    t.cache_schreiben += u.cacheCreationInputTokens ?? 0;
  }
  return t;
}

const summe = (t) => t.eingabe + t.ausgabe + t.cache_lesen + t.cache_schreiben;

/**
 * Führt einen Auftrag aus. Gibt { ergebnis, kosten, tokens, text, fehler? } zurück,
 * ergebnis ist 'ok', 'budget' oder 'abgebrochen'.
 */
export async function fuehreAus(cfg, { query, env = process.env, schreib = (s) => process.stdout.write(s), jetzt = () => new Date() }) {
  pruefeSchluessel(env);

  const daten = datenOrdner(env);
  const configDir = path.join(daten, 'claude-config');
  mkdirSync(configDir, { recursive: true });
  if (existsSync(path.join(configDir, '.credentials.json'))) {
    throw new AgentFehler(`In ${configDir} liegt eine .credentials.json (Abo-Anmeldung). Bitte löschen, der Agent läuft nur mit API-Schlüssel.`);
  }

  const abortController = new AbortController();
  const optionen = baueSdkOptionen(cfg, { env: baueUmgebung(env, configDir), abortController, waechter: baueWaechter(cfg.ordner) });

  schreib(`Agent: ${optionen.model} in ${cfg.ordner}, Budget ${cfg.budget} $, max. ${cfg.maxRunden} Runden\n`);
  const zeilen = cfg.auftrag.split(/\r?\n/).length;
  schreib(`Auftrag (${zeilen} ${zeilen === 1 ? 'Zeile' : 'Zeilen'}, ${cfg.auftrag.length} Zeichen): ${kuerze(cfg.auftrag, 80)}\n`);

  let ergebnis = 'abgebrochen';
  let kosten = 0;
  let tokens = zaehleTokens();
  let text = '';
  let fehler;
  try {
    for await (const m of query({ prompt: cfg.auftrag, options: optionen })) {
      if (m.type === 'system' && m.subtype === 'init' && m.apiKeySource !== 'ANTHROPIC_API_KEY') {
        abortController.abort();
        throw new AgentFehler(`Anmeldung kommt nicht aus ANTHROPIC_API_KEY (apiKeySource: ${m.apiKeySource}). Abgebrochen, bevor etwas abgerechnet wird.`);
      }
      if (m.type === 'assistant') {
        for (const block of m.message?.content ?? []) {
          if (block.type === 'tool_use') schreib(`  > ${beschreibeWerkzeug(block.name, block.input, cfg.ordner)}\n`);
        }
      }
      if (m.type === 'result') {
        kosten = m.total_cost_usd ?? 0;
        tokens = zaehleTokens(m.modelUsage);
        if (m.subtype === 'success' && !m.is_error) {
          ergebnis = 'ok';
          text = m.result ?? '';
        } else {
          ergebnis = m.subtype === 'error_max_budget_usd' ? 'budget' : 'abgebrochen';
          text = m.subtype === 'success' ? m.result ?? '' : (m.errors ?? []).join('\n') || m.subtype;
        }
      }
    }
  } catch (e) {
    fehler = e;
    ergebnis = 'abgebrochen';
  }

  const zeile = {
    zeit: jetzt().toISOString(),
    anbieter: 'claude',
    ordner: cfg.ordner,
    modell: optionen.model,
    auftrag: kuerze(cfg.auftrag, 120),
    kosten_usd: kosten,
    tokens,
    ergebnis,
  };
  mkdirSync(daten, { recursive: true });
  appendFileSync(path.join(daten, 'laeufe.jsonl'), `${JSON.stringify(zeile)}\n`);

  if (text) schreib(`\n${text}\n`);
  if (fehler) schreib(`\nFehler: ${fehler.message}\n`);
  schreib(
    `\nErgebnis: ${ergebnis} | Kosten: ${kosten.toFixed(4)} $ | Tokens: ${summe(tokens)} ` +
      `(ein ${tokens.eingabe}, aus ${tokens.ausgabe}, Cache lesen ${tokens.cache_lesen}, schreiben ${tokens.cache_schreiben})\n`,
  );
  return { ergebnis, kosten, tokens, text, fehler: fehler?.message };
}
