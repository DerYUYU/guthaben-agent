// Kostenübersicht aus laeufe.jsonl. Zeilen ohne Feld `anbieter` stammen aus der Zeit vor Gemini und zählen als claude.
// gemini und antigravity laufen beide über agy und zahlen aus dem Abo-Kontingent, nicht in Dollar.
import { existsSync, readFileSync } from 'node:fs';

export function leseLaeufe(datei) {
  if (!existsSync(datei)) return [];
  return readFileSync(datei, 'utf8')
    .split('\n')
    .filter((z) => z.trim())
    .flatMap((z) => {
      try {
        return [JSON.parse(z)];
      } catch {
        return [];
      }
    });
}

export const anbieterVon = (lauf) => lauf.anbieter ?? 'claude';

const tag = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const monat = (d) => `${d.getFullYear()}-${d.getMonth() + 1}`;
const dollar = (x) => `${x.toFixed(4)} $`;
// Claude über die API zählt Cache getrennt von der Eingabe; bei agy stecken Cache in der Eingabe und Denken in der Ausgabe.
const tokenSumme = (l) => {
  const t = l.tokens ?? {};
  const basis = (t.eingabe ?? 0) + (t.ausgabe ?? 0);
  return anbieterVon(l) === 'claude' ? basis + (t.cache_lesen ?? 0) + (t.cache_schreiben ?? 0) : basis;
};

/** Anbieter über agy mit ihrer Überschrift in `--kosten`. */
export const ABO_ANBIETER = { gemini: 'Gemini (Abo-Kontingent)', antigravity: 'Claude über Antigravity (Abo-Kontingent)' };

/** Claude-Kosten in Dollar (nur Läufe mit anbieter claude oder ohne Feld). */
export function fasseZusammen(laeufe, jetzt = new Date()) {
  const s = { heute: 0, monat: 0, gesamt: 0, anzahlHeute: 0, anzahlMonat: 0, anzahl: 0 };
  for (const l of laeufe) {
    if (anbieterVon(l) !== 'claude') continue;
    const d = new Date(l.zeit);
    const k = Number(l.kosten_usd) || 0;
    s.gesamt += k;
    s.anzahl++;
    if (monat(d) === monat(jetzt)) {
      s.monat += k;
      s.anzahlMonat++;
      if (tag(d) === tag(jetzt)) {
        s.heute += k;
        s.anzahlHeute++;
      }
    }
  }
  return s;
}

/** Läufe und Tokens eines Anbieters über agy (Abo-Kontingent, keine Dollar). */
export function fasseAboZusammen(laeufe, jetzt = new Date(), anbieter = 'gemini') {
  const s = { heute: { laeufe: 0, tokens: 0 }, monat: { laeufe: 0, tokens: 0 }, gesamt: { laeufe: 0, tokens: 0 } };
  for (const l of laeufe) {
    if (anbieterVon(l) !== anbieter) continue;
    const d = new Date(l.zeit);
    const t = tokenSumme(l);
    const zaehle = (x) => {
      x.laeufe++;
      x.tokens += t;
    };
    zaehle(s.gesamt);
    if (monat(d) === monat(jetzt)) {
      zaehle(s.monat);
      if (tag(d) === tag(jetzt)) zaehle(s.heute);
    }
  }
  return s;
}

export function formatiereKosten(laeufe, jetzt = new Date(), letzte = 20) {
  if (laeufe.length === 0) return 'Noch keine Läufe protokolliert.\n';
  const s = fasseZusammen(laeufe, jetzt);
  const zeilen = [
    'Claude (API-Guthaben):',
    `Heute:        ${dollar(s.heute)} (${s.anzahlHeute} Läufe)`,
    `Diesen Monat: ${dollar(s.monat)} (${s.anzahlMonat} Läufe)`,
    `Gesamt:       ${dollar(s.gesamt)} (${s.anzahl} Läufe)`,
  ];
  for (const [anbieter, titel] of Object.entries(ABO_ANBIETER)) {
    const g = fasseAboZusammen(laeufe, jetzt, anbieter);
    if (g.gesamt.laeufe === 0) continue;
    zeilen.push(
      '',
      `${titel}:`,
      `Heute:        ${g.heute.laeufe} Läufe, ${g.heute.tokens} Tok.`,
      `Diesen Monat: ${g.monat.laeufe} Läufe, ${g.monat.tokens} Tok.`,
      `Gesamt:       ${g.gesamt.laeufe} Läufe, ${g.gesamt.tokens} Tok.`,
    );
  }
  zeilen.push('', `Letzte ${Math.min(letzte, laeufe.length)} Läufe:`);
  for (const l of laeufe.slice(-letzte)) {
    const zeit = new Date(l.zeit).toLocaleString('de-DE');
    const preis = anbieterVon(l) === 'claude' ? dollar(Number(l.kosten_usd) || 0) : 'Abo';
    zeilen.push(`${zeit}  ${preis}  ${tokenSumme(l)} Tok.  ${l.ergebnis}  ${l.modell}  ${l.auftrag}`);
  }
  return `${zeilen.join('\n')}\n`;
}

const FENSTER = { weekly: 'Woche', '5h': '5 Std.' };

/** Textfassung von `agent --stand`. */
export function formatiereStand(stand) {
  const zeilen = ['Antigravity (agy, Abo-Kontingent):'];
  if (!stand.gemini.erreichbar) {
    zeilen.push(`  agy nicht erreichbar: ${stand.gemini.fehler}`);
  } else {
    for (const g of stand.gemini.gruppen) {
      const toepfe = g.toepfe.map((t) => {
        const bis = t.zuruecksetzung ? ` (voll ab ${new Date(t.zuruecksetzung).toLocaleString('de-DE')})` : '';
        return `${FENSTER[t.fenster] ?? t.fenster} ${t.frei_prozent === null ? 'Stand unbekannt' : `${t.frei_prozent} % frei`}${bis}`;
      });
      const fuer = g.anbieter ? ` (--anbieter ${g.anbieter})` : '';
      zeilen.push(`  ${g.name}${fuer}: ${toepfe.join(', ')}`);
    }
  }
  const c = stand.claude;
  zeilen.push(
    'Claude (API-Guthaben, laut Kostenliste):',
    `  Heute:        ${dollar(c.heute_usd)} (${c.laeufe_heute} Läufe)`,
    `  Diesen Monat: ${dollar(c.monat_usd)} (${c.laeufe_monat} Läufe)`,
  );
  return `${zeilen.join('\n')}\n`;
}
