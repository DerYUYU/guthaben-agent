// Kostenübersicht aus laeufe.jsonl.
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

const tag = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const monat = (d) => `${d.getFullYear()}-${d.getMonth() + 1}`;
const dollar = (x) => `${x.toFixed(4)} $`;

export function fasseZusammen(laeufe, jetzt = new Date()) {
  const s = { heute: 0, monat: 0, gesamt: 0, anzahlHeute: 0, anzahlMonat: 0 };
  for (const l of laeufe) {
    const d = new Date(l.zeit);
    const k = Number(l.kosten_usd) || 0;
    s.gesamt += k;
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

export function formatiereKosten(laeufe, jetzt = new Date(), letzte = 20) {
  if (laeufe.length === 0) return 'Noch keine Läufe protokolliert.\n';
  const s = fasseZusammen(laeufe, jetzt);
  const zeilen = [
    `Heute:        ${dollar(s.heute)} (${s.anzahlHeute} Läufe)`,
    `Diesen Monat: ${dollar(s.monat)} (${s.anzahlMonat} Läufe)`,
    `Gesamt:       ${dollar(s.gesamt)} (${laeufe.length} Läufe)`,
    '',
    `Letzte ${Math.min(letzte, laeufe.length)} Läufe:`,
  ];
  for (const l of laeufe.slice(-letzte)) {
    const t = l.tokens ?? {};
    const tok = (t.eingabe ?? 0) + (t.ausgabe ?? 0) + (t.cache_lesen ?? 0) + (t.cache_schreiben ?? 0);
    const zeit = new Date(l.zeit).toLocaleString('de-DE');
    zeilen.push(`${zeit}  ${dollar(Number(l.kosten_usd) || 0)}  ${tok} Tok.  ${l.ergebnis}  ${l.modell}  ${l.auftrag}`);
  }
  return `${zeilen.join('\n')}\n`;
}
