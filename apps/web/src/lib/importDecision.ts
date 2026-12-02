/**
 * Was passiert mit einem Charakter aus einer Datei?
 *
 * Die Regel steht hier und nicht im Import selbst, weil sie EINMAL falsch war
 * und niemandem auffiel: eine aeltere `rev` hiess "uebersprungen", und damit warf
 * der Import einen Stand weg, den es sonst nirgends mehr gab.
 *
 * Sein Fall: nach einem Auftrag des Spielleiters war sein Gepaeck weg, und eine
 * Rettungskopie gab es nicht — die entsteht nur, wenn der Spieler selbst am
 * Aufbau gebaut hatte. Der alte Stand lag damit nur noch auf dem anderen Geraet,
 * also in einer DATEI. Und genau die haette der Import stillschweigend verworfen.
 *
 * Grundsatz, und er ist groesser als dieser eine Fall: ein Import darf nie
 * weniger Bestand hinterlassen, als er vorgefunden hat.
 *
 * Vier Antworten:
 *
 * - `neu` — die Kennung ist hier unbekannt. Auch dann, wenn derselbe INHALT schon
 *   unter einer anderen Kennung liegt: wer einen geloeschten Bogen aus seiner
 *   Sicherung zurueckholt, will ihn unter seiner eigenen Kennung zurueck.
 * - `aktualisiert` — die Datei ist neuer. Die hoehere `rev` gewinnt, wie im
 *   Geraete-Abgleich.
 * - `uebersprungen` — aelter ODER gleich alt, und genau dieser Inhalt liegt schon
 *   im Bestand. Da ist nichts zu retten, und eine Kopie waere nur eine Zeile mehr.
 * - `behalten` — aelter ODER gleich alt, aber ANDERS. Das ist der Fall, um den es
 *   geht: er wird als eigener Bogen behalten, und die Rettungskarte in der Liste
 *   holt die Ausruestung herueber.
 *
 * `bestand` traegt die Fingerabdruecke der Boegen, die WIRKLICH da sind —
 * geloeschte gehoeren nicht hinein. `contentFingerprint` laesst `deletedAt` aus,
 * ein geloeschter Bogen mit demselben Inhalt sieht also aus wie ein vorhandener;
 * wer ihn mitzaehlt, meldet "uebersprungen" und laesst die Sachen weg sein.
 */
export type ImportVerdict = "neu" | "aktualisiert" | "behalten" | "uebersprungen";

export function decideImport(
  incoming: { rev: number; fingerprint: string },
  existing: { rev: number } | undefined,
  bestand: readonly string[],
): ImportVerdict {
  if (existing === undefined) return "neu";
  if (incoming.rev > existing.rev) return "aktualisiert";
  return bestand.includes(incoming.fingerprint) ? "uebersprungen" : "behalten";
}
