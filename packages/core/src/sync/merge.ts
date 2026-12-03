import { canonicalJson } from "../schema/character.js";

/**
 * Zusammenführen zweier Bestände OHNE Server. Jedes Dokument trägt `rev` und
 * `updatedAt`, Löschungen sind Tombstones (`deletedAt`) — damit lässt sich der
 * Abgleich rein aus den Dokumenten selbst entscheiden, es braucht keine
 * Änderungshistorie und keine Uhr, die beide Geräte teilen.
 *
 * Reihenfolge der Regeln:
 *   1. gleicher Inhalt  → die höhere rev gewinnt (Buchhaltung konvergiert)
 *   2. höhere rev        → gewinnt
 *   3. rev gleich, Inhalt verschieden → KONFLIKT: die neuere `updatedAt`
 *      gewinnt, aber der Verlierer wird herausgegeben, damit der Aufrufer ihn
 *      sichern kann. Stillschweigend Arbeit wegwerfen darf ein Sync nicht.
 */
export interface SyncDoc {
  id: string;
  rev: number;
  updatedAt: string;
  deletedAt?: string | undefined;
}

export interface SyncConflict<T> {
  id: string;
  winner: T;
  loser: T;
  /** Von welcher Seite der Verlierer stammt — für eine sprechende Beschriftung. */
  loserSide: "local" | "remote";
}

export interface MergeOutcome<T> {
  /** Der zusammengeführte Gesamtbestand. */
  merged: T[];
  /** Muss lokal geschrieben werden (die Gegenseite war neuer). */
  toLocal: T[];
  /** Muss zur Gegenseite (wir waren neuer). */
  toRemote: T[];
  /** Beide Seiten sind über den gemeinsamen Stand hinaus — hier wäre etwas verloren. */
  conflicts: SyncConflict<T>[];
  /**
   * Der gemeinsame Stand NACH diesem Abgleich, zum Mitschreiben.
   *
   * Muss erst gespeichert werden, wenn der Abgleich wirklich durch ist. Zu früh
   * gespeichert würde ein abgebrochener Lauf behaupten, man sei sich einig gewesen —
   * und der nächste Lauf hielte eine echte Divergenz für einseitige Arbeit.
   */
  nextBase: Map<string, number>;
}

/** Inhaltsvergleich ohne die Sync-Buchhaltung: rev und updatedAt zählen nicht. */
function sameContent<T extends SyncDoc>(a: T, b: T): boolean {
  const strip = ({ rev: _rev, updatedAt: _updatedAt, ...rest }: T) => rest;
  return canonicalJson(strip(a), 0) === canonicalJson(strip(b), 0);
}

/** Leeres `updatedAt` (Default im Schema) gilt als „ganz alt". */
function newer(a: SyncDoc, b: SyncDoc): boolean {
  return a.updatedAt > b.updatedAt;
}

// ---------------------------------------------------------------------------
// Konfliktkopien: Beschriftung und Bremse
// ---------------------------------------------------------------------------

/** Anhängsel einer Konfliktkopie — eine Stelle, damit Erzeugen und Erkennen nie auseinanderlaufen. */
const CONFLICT_SUFFIX = /\s*\(Konflikt [^)]*\)\s*$/u;

/** „Hike (Konflikt iPhone, 2026-07-27)" → „Hike". Mehrfach angehängt: alle weg. */
export function stripConflictSuffix(name: string): string {
  let out = name;
  while (CONFLICT_SUFFIX.test(out)) out = out.replace(CONFLICT_SUFFIX, "");
  const trimmed = out.trim();
  return trimmed === "" ? name.trim() : trimmed;
}

/**
 * Name einer Konfliktkopie. Erst das alte Anhängsel abschneiden: sonst heißt die
 * Kopie einer Kopie „Hike (Konflikt hier, …) (Konflikt hier, …)" und ist in der
 * Liste nicht mehr zu lesen.
 */
export function conflictCopyName(name: string, from: string, day: string): string {
  /*
    Klammern aus dem Gerätenamen entfernen. „iPad (alt)" ergab
    „… (Konflikt iPad (alt), 2026-07-29)", und das Anhängsel-Muster oben endet an der
    ERSTEN schließenden Klammer — damit war die Kopie nicht mehr als Kopie erkennbar:
    die Anhängsel stapelten sich, und die Aufräum-Karte in der Liste erschien nie.
  */
  const plain = (text: string) => text.replace(/[()]/g, "").trim();
  return `${stripConflictSuffix(name)} (Konflikt ${plain(from)}, ${plain(day)})`;
}

/**
 * Das Wort, mit dem eine Kopie aus einer eingelesenen DATEI beschriftet wird.
 *
 * Es steht hier und nicht im Import, weil zwei Stellen es brauchen: wer die Kopie
 * anlegt (`importEnvelope`) und wer hinterher erzaehlt, woher sie kommt (die
 * Rettungskarte). Zwei getippte Woerter waeren zwei Wahrheiten, und die eine
 * wuerde beim naechsten Umbau vergessen.
 */
export const CONFLICT_FROM_FILE = "Datei";

/**
 * Die harte SPUR in der Kennung einer Kopie — und die eine Stelle, die beide kennt.
 *
 * `<kennung>--sl-<auftrag>` kommt aus einem Auftrag des Spielleiters
 * (`group/orders.ts`), `<kennung>--datei-<zufall>` aus einer eingelesenen Datei
 * (`importEnvelope`). Vor dem Trenner steht in beiden Faellen die Kennung des
 * Bogens, zu dem die Kopie gehoert.
 *
 * Die Spur ist der Grund, warum die Rettungskarte ihren Bogen nicht am NAMEN
 * raten muss. Wer zwei Boegen gleich nennt, bekaeme sonst die Ausruestung in den
 * falschen geschrieben — und ueberschrieben wird dort wirklich.
 */
const COPY_TRAIL = /--(sl|datei)-/u;

/** Woraus ist diese Kopie entstanden? `undefined`, wenn die Kennung nichts sagt. */
function trailOf(id: string): { art: "sl" | "datei"; kennung: string } | undefined {
  const treffer = COPY_TRAIL.exec(id);
  if (treffer?.index === undefined || treffer.index <= 0) return undefined;
  return { art: treffer[1] as "sl" | "datei", kennung: id.slice(0, treffer.index) };
}

/** Die Kennung einer Kopie, die aus einer eingelesenen DATEI entsteht. */
export function fileCopyId(originId: string, zufall: string): string {
  return `${originId}--datei-${zufall}`;
}

/**
 * WOHER kam diese Kopie? „Hike (Konflikt Datei, 2026-12-02)" → „Datei".
 *
 * Das Anhängsel IST der Aufschrieb der Herkunft — `conflictCopyName` schreibt ihn,
 * also liest ihn genau diese Funktion wieder. Das ist kein Raten am Namen wie
 * „heißt es Backpack?": gelesen wird, was die App selbst hineingeschrieben hat,
 * und beide Hälften stehen in derselben Datei nebeneinander.
 *
 * Gebraucht wird sie, weil die drei Herkünfte sonst nicht zu unterscheiden sind:
 * eine Kopie aus einem AUFTRAG trägt `--sl-` in der Kennung, eine aus dem
 * Geräte-Abgleich und eine aus einer DATEI bekommen beide eine frische. Nur das
 * Wort im Anhängsel sagt, welche von beiden es ist — und die Rettungskarte
 * erzählt sonst die falsche Geschichte.
 */
export function conflictSource(name: string): string | undefined {
  const treffer = /\(Konflikt ([^,)]*)[,)]/u.exec(name.trim());
  const wort = treffer?.[1]?.trim();
  return wort === undefined || wort === "" ? undefined : wort;
}

/**
 * Die drei Herkuenfte einer Kopie, als EINE Entscheidung.
 *
 * - `auftrag` — aus einem Auftrag des Spielleiters. HARTE Spur: `--sl-` in der Kennung.
 * - `datei` — aus einer eingelesenen Datei. Das Anhaengsel sagt es.
 * - `abgleich` — vom Geraete-Abgleich. Dann ist das Wort im Anhaengsel der
 *   GERAETENAME, und `geraet` traegt ihn.
 *
 * Gebraucht, weil die Rettungskarte erzaehlt, warum das Gepaeck nicht da ist —
 * und ein Satz, der der Sache daneben widerspricht, ist schlimmer als keiner.
 * Stuende die Unterscheidung in der Anzeige, stuende sie bei der naechsten
 * Ansicht ein zweites Mal da.
 */
export function conflictOriginKind(copy: { id: string; name: string }): {
  kind: "auftrag" | "datei" | "abgleich";
  geraet: string | undefined;
} {
  const spur = trailOf(copy.id);
  if (spur?.art === "sl") return { kind: "auftrag", geraet: undefined };
  if (spur?.art === "datei") return { kind: "datei", geraet: undefined };
  const wort = conflictSource(copy.name);
  /*
    Der Name ist der RUECKFALL, nicht der erste Weg: eine Kopie aus der Fassung,
    die vor der Spur ausgeliefert wurde, traegt nur das Anhaengsel. Ein Geraetename
    ist dagegen frei waehlbar — wer sein iPad `Datei` nennt, soll trotzdem die
    richtige Geschichte bekommen, und deshalb gewinnt die Kennung.
  */
  if (wort === CONFLICT_FROM_FILE) return { kind: "datei", geraet: undefined };
  return { kind: "abgleich", geraet: wort };
}

/** Ist dieser Bogen eine Konfliktkopie? Erkannt am Anhaengsel, nicht an der Kennung. */
export function isConflictCopy(name: string): boolean {
  return stripConflictSuffix(name) !== name.trim();
}

/**
 * Zu welchem Bogen gehört diese Konfliktkopie?
 *
 * Gebraucht, seit sein Gepäck in einer Kopie lag und die App keinen Weg zurück
 * anbot: sie hatte seine Arbeit gerettet und ließ ihn damit allein. Eine Rettung
 * ohne Rückweg ist dieselbe Familie wie eine Anzeige ohne Aktion.
 *
 * ZWEI Wege, weil es zwei Sorten Kopien gibt und nur eine davon eine Spur trägt:
 *
 * 1. Die Kopie aus einem AUFTRAG des Spielleiters heißt `<kennung>--sl-<auftrag>`
 *    (siehe `group/orders.ts`). Der Teil davor IST der ursprüngliche Bogen — das
 *    ist die harte Herkunft, und sie wird zuerst gefragt.
 *    Dasselbe gilt für die Kopie aus einer eingelesenen DATEI
 *    (`<kennung>--datei-<zufall>`, siehe `fileCopyId`).
 * 2. Die Kopie aus dem GERÄTE-Abgleich bekommt eine frische Kennung
 *    (`crypto.randomUUID()` in `sync/sync.ts`) und hat damit gar keine Spur. Dort
 *    bleibt nur der Name ohne Anhängsel — weniger sicher, deshalb der zweite Weg
 *    und nicht der erste. Wer zwei Bögen gleich NENNT, kann hier den falschen
 *    treffen; mit Spur kann das nicht passieren.
 *
 * Gefunden wird nur ein Bogen, der SELBST keine Kopie ist und nicht gelöscht:
 * sonst zeigte der Rückweg von einer Kopie auf die nächste.
 */
/*
  `deletedAt?: string | undefined` und nicht `deletedAt?: string`: dieses Paket
  laeuft mit `exactOptionalPropertyTypes`, und dort sind die beiden NICHT dasselbe.
  Ohne das `| undefined` passt ein echter `Character` nicht auf die Schranke, und
  der Fehler erscheint erst beim Aufrufer — weit weg von seiner Ursache.
*/
export function conflictOrigin<
  T extends { id: string; name: string; deletedAt?: string | undefined },
>(
  copy: T,
  all: readonly T[],
): T | undefined {
  const taugt = (row: T) =>
    row.id !== copy.id && row.deletedAt === undefined && !isConflictCopy(row.name);

  const spur = trailOf(copy.id);
  if (spur !== undefined) {
    const treffer = all.find((row) => row.id === spur.kennung && taugt(row));
    if (treffer !== undefined) return treffer;
  }

  const name = stripConflictSuffix(copy.name);
  return all.find((row) => taugt(row) && row.name.trim() === name);
}

/**
 * Fingerabdruck des INHALTS: ohne Sync-Buchhaltung, ohne id und ohne das
 * Konflikt-Anhängsel am Namen. Beantwortet die Frage „habe ich diesen Stand
 * schon irgendwo im Bestand?" — und zwar auch dann, wenn er als Kopie unter
 * neuer id und mit Anhängsel dort liegt.
 *
 * Der Name selbst zählt mit (nur ohne Anhängsel): eine Umbenennung IST eine
 * Änderung, die man nicht wegwerfen darf.
 */
export function contentFingerprint(doc: object): string {
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(doc)) {
    if (key === "id" || key === "rev" || key === "updatedAt" || key === "deletedAt") continue;
    rest[key] = key === "name" && typeof value === "string" ? stripConflictSuffix(value) : value;
  }
  return canonicalJson(rest, 0);
}

/**
 * Welche Konflikte brauchen wirklich eine Kopie?
 *
 * Eine Kopie ist dafür da, den Stand des Verlierers zu RETTEN. Liegt genau
 * dieser Stand schon als eigenes Dokument im Bestand, gibt es nichts zu retten
 * — dann wäre die Kopie nur eine weitere Zeile in der Charakterliste.
 *
 * Diese Bremse ist aus Schaden gebaut. Eine Konfliktursache, die bei JEDEM
 * Abgleich erneut zuschlägt, erzeugte vorher pro Abgleich eine weitere Kopie:
 * aus einem Charakter wurden binnen Minuten sieben. Die Ursache ist behoben
 * (beide Seiten werden vor dem Vergleich durchs Schema geschickt) — aber eine
 * Kopiervorlage, die sich selbst vervielfältigt, darf gar nicht möglich sein,
 * egal aus welchem Grund ein Konflikt wiederkehrt.
 *
 * Tombstones fallen ebenfalls heraus: aus einer Löschung eine „gerettete"
 * Kopie zu machen wäre genau die Wiederauferstehung, die niemand will.
 */
export function conflictCopiesNeeded<T extends SyncDoc>(
  conflicts: SyncConflict<T>[],
  existing: T[],
): SyncConflict<T>[] {
  const known = new Set(
    existing.filter((doc) => doc.deletedAt === undefined).map((doc) => contentFingerprint(doc)),
  );
  const out: SyncConflict<T>[] = [];
  for (const conflict of conflicts) {
    if (conflict.loser.deletedAt !== undefined) continue;
    const print = contentFingerprint(conflict.loser);
    if (known.has(print)) continue;
    known.add(print); // zwei gleiche Verlierer in EINEM Lauf ergeben eine Kopie
    out.push(conflict);
  }
  return out;
}

/**
 * Konfliktkopien, die niemand braucht: solche, deren Inhalt schon unter einem
 * anderen Dokument im Bestand liegt.
 *
 * Zum Aufräumen dessen, was die Lawine hinterlassen hat — und bewusst
 * vorsichtig:
 *
 *  - Nur Dokumente MIT Konflikt-Anhängsel kommen überhaupt in Frage. Alles, was
 *    von Hand angelegt oder importiert wurde, bleibt unangetastet, selbst wenn
 *    es doppelt aussieht: ob zwei gleich aussehende Figuren dasselbe sind, weiß
 *    nur der Mensch davor.
 *  - Eine Kopie mit EINZIGARTIGEM Inhalt bleibt. Genau für sie gibt es
 *    Konfliktkopien überhaupt.
 *  - Gibt es zu einem Inhalt nur Kopien und kein Original, bleibt eine übrig.
 */
export function redundantConflictCopies<T extends SyncDoc & { name: string }>(docs: T[]): T[] {
  const alive = docs.filter((doc) => doc.deletedAt === undefined);
  const groups = new Map<string, T[]>();
  for (const doc of alive) {
    const print = contentFingerprint(doc);
    const group = groups.get(print);
    if (group) group.push(doc);
    else groups.set(print, [doc]);
  }

  const out: T[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const isCopy = (doc: T) => stripConflictSuffix(doc.name) !== doc.name;
    const original = group.find((doc) => !isCopy(doc));
    // Ohne Original bleibt die Kopie mit der kleinsten id — irgendeine muss
    // bleiben, und die Wahl muss auf beiden Geräten dieselbe sein.
    const keep = original ?? [...group].sort((a, b) => a.id.localeCompare(b.id))[0];
    for (const doc of group) {
      if (doc.id !== keep?.id && isCopy(doc)) out.push(doc);
    }
  }
  return out;
}

/**
 * Was dieses GERÄT beim letzten erfolgreichen Abgleich gesehen hat: Dokument-ID →
 * `rev`. Der gemeinsame Abzweigpunkt.
 *
 * Ohne diese Angabe lässt sich „beide haben gearbeitet" grundsätzlich nicht von
 * „nur einer hat gearbeitet" unterscheiden. Eine einzelne Zahl sagt, WIE OFT
 * gespeichert wurde, nicht WOVON aus — und genau daran ist die alte Erkennung
 * gescheitert (siehe unten).
 *
 * Die Angabe gehört dem Gerät, nicht dem Dokument: sie darf nicht mitreisen, denn
 * auf dem anderen Gerät bedeutet sie etwas anderes.
 */
export type SyncBase = ReadonlyMap<string, number>;

export function mergeDocSets<T extends SyncDoc>(
  local: T[],
  remote: T[],
  /**
   * Der letzte gemeinsame Stand je Dokument. Fehlt er (oder fehlt ein Eintrag),
   * gilt das alte Verhalten „höhere rev gewinnt" — siehe die Begründung unten bei
   * `diverged`.
   */
  base?: SyncBase,
): MergeOutcome<T> {
  const localById = new Map(local.map((d) => [d.id, d]));
  const remoteById = new Map(remote.map((d) => [d.id, d]));
  const out: MergeOutcome<T> = {
    merged: [],
    toLocal: [],
    toRemote: [],
    conflicts: [],
    nextBase: new Map(),
  };

  // Sortierte Vereinigung: gleiche Eingaben → gleiche Ausgabe, egal in welcher
  // Reihenfolge die Datenbank ihre Zeilen liefert.
  for (const id of [...new Set([...localById.keys(), ...remoteById.keys()])].sort()) {
    const l = localById.get(id);
    const r = remoteById.get(id);

    if (l && !r) {
      out.merged.push(l);
      out.toRemote.push(l);
      continue;
    }
    if (r && !l) {
      out.merged.push(r);
      out.toLocal.push(r);
      continue;
    }
    if (!l || !r) continue;

    if (sameContent(l, r)) {
      if (l.rev === r.rev) {
        out.merged.push(l);
      } else if (l.rev > r.rev) {
        out.merged.push(l);
        out.toRemote.push(l);
      } else {
        out.merged.push(r);
        out.toLocal.push(r);
      }
      continue;
    }

    /*
      HIER saß der schlimmste Fehler dieses Projekts, und er war jahrelang als
      Absicht dokumentiert.

      Vorher galt: ungleiche rev → die höhere gewinnt, fertig. Ein Konflikt wurde
      NUR bei genau gleicher rev erkannt. Zwei Geräte, die beide gearbeitet haben,
      haben aber fast nie dieselbe Zahl — Gleichstand ist der Ausnahmefall. Der
      Normalfall lief damit still ins Verlieren:

        beide bei rev 7 einig
        iPhone: 13 Schaden eingetragen        → 8
        iPad (ohne Netz): Cleave + Notiz      → 9
        Abgleich: das iPad gewinnt, der Schaden ist weg, keine Kopie, keine
        Warnung, im Bericht steht „1 geholt".

      Nachgestellt und bestätigt. Es traf auch den NEUEREN Stand: iPhone rev 10 um
      20:30 gegen iPad rev 9 um 21:00 — das iPhone gewinnt, das Talent von vor einer
      halben Stunde fehlt.

      Richtig ist: ein Konflikt liegt vor, wenn BEIDE Seiten über den letzten
      gemeinsamen Stand hinausgelaufen sind — egal wie weit. Der Gewinner wird dann
      nach Zeitstempel bestimmt und der Verlierer als Kopie gerettet.

      Ist der gemeinsame Stand unbekannt (erster Abgleich dieses Dokuments auf
      diesem Gerät, oder der erste Abgleich nach dieser Änderung), bleibt es beim
      alten Verhalten. Das ist bewusst: sonst gäbe es beim ersten Lauf nach dem
      Update für jedes abweichende Dokument eine Kopie — eine Lawine als
      Begrüßung. Der Abzweigpunkt wird bei diesem Lauf mitgeschrieben, also greift
      die Erkennung ab dem zweiten Abgleich vollständig.
    */
    const common = base?.get(id);
    /*
      Divergenz: beide über dem gemeinsamen Stand.

      Und ein Sicherheitsnetz dazu: eine rev UNTER dem gemeinsamen Stand kann es
      eigentlich nicht geben — Zahlen wachsen. Wenn es doch passiert, hat irgendwo
      etwas eine Zahl zurückgesetzt (eine Gegenprüfung hat genau so einen Fall in der
      Gruppe gefunden), und dann ist „die höhere gewinnt" blind für den Unterschied.
      Lieber eine Kopie zu viel als ein stiller Verlust.
    */
    const rolledBack = common !== undefined && (l.rev < common || r.rev < common);
    const diverged =
      common !== undefined && ((l.rev > common && r.rev > common) || rolledBack);

    if (!diverged) {
      if (l.rev > r.rev) {
        out.merged.push(l);
        out.toRemote.push(l);
        continue;
      }
      if (r.rev > l.rev) {
        out.merged.push(r);
        out.toLocal.push(r);
        continue;
      }
    }

    // Beide Seiten haben denselben Stand unterschiedlich weitergeschrieben.
    // Der Gewinner bekommt rev+1, damit der nächste Abgleich nicht wieder auf
    // Gleichstand läuft, und geht deshalb an BEIDE Seiten.
    // Die Gegenseite muss STRIKT neuer sein, um zu gewinnen — bei gleichem
    // Zeitstempel behält das Gerät, an dem man gerade sitzt, seinen Stand.
    const winnerIsLocal = !newer(r, l);
    const winnerSource = winnerIsLocal ? l : r;
    const loser = winnerIsLocal ? r : l;
    const winner: T = { ...winnerSource, rev: Math.max(l.rev, r.rev) + 1 };
    out.merged.push(winner);
    out.toLocal.push(winner);
    out.toRemote.push(winner);
    out.conflicts.push({ id, winner, loser, loserSide: winnerIsLocal ? "remote" : "local" });
  }

  /*
    Der neue gemeinsame Stand ist das Ergebnis: nach diesem Abgleich haben beide
    Seiten für jedes Dokument genau das, was in `merged` steht. Aus dem Ergebnis
    abgeleitet und nicht an jeder Verzweigung von Hand gesetzt — sonst fehlt der
    Eintrag genau in dem Zweig, den man beim Ändern übersieht.
  */
  for (const doc of out.merged) out.nextBase.set(doc.id, doc.rev);

  return out;
}
