import {
  CURRENT_EXPORT_FORMAT_VERSION,
  canonicalJson,
  collectHomebrewClosure,
  CONFLICT_FROM_FILE,
  conflictCopyName,
  fileCopyId,
  contentFingerprint,
  exportEnvelopeSchema,
  type Character,
  type Entity,
  type ExportEnvelope,
  type HouseRules,
} from "@codex35/core";
import { db } from "../db/db.js";
import { decideImport } from "./importDecision.js";
import {
  SettingsRepo,
  hydrateCharacterRow,
  hydrateEntityRow,
  migrateAndParseCharacter,
  migrateAndParseEntity,
} from "../db/repo.js";

/**
 * Export: ein kanonisch sortiertes JSON-Envelope. Homebrew wird immer
 * eingebettet, SRD nie (Slugs lösen beim Empfänger auf).
 */
export async function buildExport(): Promise<string> {
  // Erst durchs Schema, dann in die Datei: eine Sicherung soll den Stand
  // enthalten, den die App auch anzeigt — nicht die Rohzeile, die eine ältere
  // Version einmal geschrieben hat. Sonst führt schon Export → Import zu zwei
  // Fassungen desselben Charakters, die sich für den Abgleich unterscheiden.
  const characters = (await db.characters.toArray())
    .filter((c) => !c.deletedAt)
    .map(hydrateCharacterRow);
  const homebrewEntities = (await db.entities.where("source").equals("homebrew").toArray())
    .filter((e) => !e.deletedAt)
    .map(hydrateEntityRow);
  const houseRules = await SettingsRepo.getHouseRules();
  const envelope: ExportEnvelope = {
    formatVersion: CURRENT_EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    app: "chardex35",
    characters,
    homebrewEntities,
    houseRules,
  };
  return canonicalJson(envelope);
}

/**
 * Ein einzelner Charakter samt dem Homebrew, das er BRAUCHT (transitiv, inkl.
 * Überschreibungen) — der Weg, um einen Bogen ohne Konto-Einrichtung auf ein
 * zweites Gerät zu bringen: teilen, drüben importieren.
 *
 * BEWUSST synchron und ohne Datenbankzugriff: der Aufrufer hat Charakter und
 * Kompendium ohnehin schon im Speicher, und `navigator.share()` muss auf
 * iOS/iPadOS im selben Zug wie der Fingertipp laufen. Jedes `await` davor
 * riskiert, dass Safari das Teilen-Blatt mit „NotAllowedError" verweigert.
 */
export function buildCharacterExport(
  character: Character,
  allEntities: Entity[],
  houseRules: HouseRules,
): { json: string; filename: string } {
  const homebrew = allEntities.filter((e) => e.source === "homebrew" && !e.deletedAt);
  const envelope: ExportEnvelope = {
    formatVersion: CURRENT_EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    app: "chardex35",
    characters: [character],
    homebrewEntities: collectHomebrewClosure(character, homebrew),
    houseRules,
  };
  return { json: canonicalJson(envelope), filename: `${slugForFile(character.name)}.json` };
}

/** Dateiname aus dem Charakternamen — Umlaute bleiben, Pfadzeichen nicht. */
function slugForFile(name: string): string {
  const stem = name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "-");
  return `chardex35-${stem === "" ? "charakter" : stem.toLowerCase()}`;
}

export function downloadExport(json: string, filename?: string): void {
  const stamp = new Date().toISOString().slice(0, 10);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename ?? `chardex35-export-${stamp}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

export type ShareOutcome = "shared" | "cancelled" | "downloaded";

/**
 * Auf iOS/iPadOS öffnet das das System-Teilen-Blatt: AirDrop aufs iPad,
 * „In Dateien speichern" (iCloud Drive) oder direkt in eine Nachricht. Wo es
 * das nicht gibt (Desktop-Browser), wird schlicht heruntergeladen.
 */
export async function shareOrDownload(
  json: string,
  filename: string,
  title: string,
): Promise<ShareOutcome> {
  const file = new File([json], filename, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] }) === true) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (error) {
      // Abbruch durch den Nutzer ist kein Fehler; alles andere (z.B. fehlende
      // Nutzer-Interaktion in Safari) fällt auf den Download zurück.
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    }
  }
  downloadExport(json, filename);
  return "downloaded";
}

export interface ImportResult {
  charactersAdded: number;
  charactersUpdated: number;
  charactersSkipped: number;
  /**
   * Ältere Fassungen, die NICHT weggeworfen, sondern als eigener Bogen behalten
   * wurden — siehe die lange Notiz an `importEnvelope`.
   */
  charactersKept: number;
  entitiesAdded: number;
  entitiesUpdated: number;
  entitiesSkipped: number;
}

/**
 * Import: Zod-validiert (Trust Boundary), Migrationen laufen eager.
 *
 * Konfliktregel: die höhere `rev` gewinnt. Eine ÄLTERE Fassung wird aber nicht
 * mehr weggeworfen, sondern als eigener Bogen behalten — und das ist aus Schaden
 * gelernt.
 *
 * Sein Fall: nach einem Auftrag des Spielleiters war sein Gepäck weg
 * („Idee warum ich keine Dinge mehr im Inventar habe? Also außer waffen"), und
 * eine Rettungskopie gab es nicht — die entsteht nur, wenn der Spieler selbst am
 * Aufbau gebaut hatte. Der alte Stand lag damit nur noch auf dem anderen Gerät,
 * also in einer DATEI. Und genau die hätte dieser Import stillschweigend
 * verworfen: ältere `rev`, also „übersprungen", eine Zahl im Bericht, fertig.
 *
 * Das ist die Fehlerfamilie dieses Projekts in ihrer teuersten Form — die App hat
 * seine Daten in der Hand und wirft sie weg, mit einer Zahl, die niemand liest.
 * Ein Import darf nie weniger Bestand hinterlassen, als er vorgefunden hat.
 *
 * Deshalb jetzt: gleicher INHALT (Fingerabdruck, ohne Kennung/rev/Anhängsel) →
 * wirklich übersprungen, denn da ist nichts zu retten. Anderer Inhalt mit älterer
 * `rev` → als eigener Bogen mit Konflikt-Anhängsel, wo er sichtbar ist und die
 * Rettungskarte in der Liste seine Ausrüstung herüberholen kann.
 *
 * `envelope.houseRules` wird BEWUSST nicht übernommen: Hausregeln gehören dem
 * Tisch, der importiert, nicht dem, der exportiert hat. Sie stehen nur in der
 * Datei, damit man nachlesen kann, unter welchen Regeln die Werte entstanden
 * sind. Einstellen tut man sie in den Einstellungen.
 */
export async function importEnvelope(raw: unknown): Promise<ImportResult> {
  const envelope = exportEnvelopeSchema.parse(raw);
  const result: ImportResult = {
    charactersAdded: 0,
    charactersUpdated: 0,
    charactersSkipped: 0,
    charactersKept: 0,
    entitiesAdded: 0,
    entitiesUpdated: 0,
    entitiesSkipped: 0,
  };

  /*
    Der Bestand, EINMAL gelesen: die Fingerabdruecke aller Boegen, die wirklich da
    sind. Verglichen wird ohne Kennung, `rev` und Konflikt-Anhaengsel — sonst legte
    derselbe Import beim zweiten Mal eine weitere Kopie an, und aus einem Bogen
    wuerden sieben. Diese Bremse gibt es im Geraete-Abgleich aus genau diesem Grund
    schon.

    GELOESCHTE zaehlen nicht mit. `contentFingerprint` laesst `deletedAt` aus, ein
    geloeschter Bogen sieht also aus wie ein vorhandener — wer ihn mitzaehlt,
    meldet "uebersprungen" und laesst die Sachen weg sein.
  */
  const bestand = new Map<string, string>();

  await db.transaction("rw", db.characters, db.entities, async () => {
    for (const row of await db.characters.toArray()) {
      if (row.deletedAt === undefined) {
        bestand.set(row.id, contentFingerprint(hydrateCharacterRow(row)));
      }
    }
    for (const rawCharacter of envelope.characters) {
      const incoming = migrateAndParseCharacter(rawCharacter);
      const fingerprint = contentFingerprint(incoming);
      const existing = await db.characters.get(incoming.id);
      /*
        Nach der KENNUNG gefuehrt und nicht als blosse Liste: ein ueberschriebener
        Bogen muss seinen alten Abdruck VERLIEREN. Bliebe der stehen, koennte ein
        spaeterer Bogen derselben Datei auf ihn treffen und als "uebersprungen"
        wegfallen — und das ist die Richtung, die Bestand kostet.
      */
      switch (decideImport({ rev: incoming.rev, fingerprint }, existing, [...bestand.values()])) {
        case "neu":
          await db.characters.put(incoming);
          bestand.set(incoming.id, fingerprint);
          result.charactersAdded++;
          break;
        case "aktualisiert":
          await db.characters.put(incoming);
          bestand.set(incoming.id, fingerprint);
          result.charactersUpdated++;
          break;
        case "uebersprungen":
          result.charactersSkipped++;
          break;
        case "behalten":
          /*
            Aelter, aber ANDERS: behalten. Mit frischer Kennung, damit der vorhandene
            Bogen unberuehrt bleibt, und mit dem Konflikt-Anhaengsel, das die
            Rettungskarte in der Liste wiedererkennt.
          */
          {
            /*
              Die Kennung traegt die HARTE Spur zum Bogen, zu dem die Datei gehoert
              (`<kennung>--datei-<zufall>`). Ohne sie muesste die Rettungskarte ihr
              Ziel am NAMEN raten — und wer zwei Boegen gleich nennt, bekaeme die
              Ausruestung in den falschen geschrieben. Hier ist die Zugehoerigkeit
              bekannt; sie wegzuwerfen und spaeter zu raten waere die Familie
              "etwas weiss es, und etwas anderes kann es nicht".
            */
            const kopie = fileCopyId(incoming.id, crypto.randomUUID());
            await db.characters.put({
              ...incoming,
              id: kopie,
              name: conflictCopyName(
                incoming.name,
                CONFLICT_FROM_FILE,
                new Date().toISOString().slice(0, 10),
              ),
              rev: 1,
              updatedAt: new Date().toISOString(),
            });
            bestand.set(kopie, fingerprint);
          }
          result.charactersKept++;
          break;
      }
    }
    for (const rawEntity of envelope.homebrewEntities) {
      const incoming = migrateAndParseEntity(rawEntity);
      if (incoming.source !== "homebrew") continue; // SRD kommt nie per Import.
      const existing = await db.entities.get(incoming.id);
      if (!existing) {
        await db.entities.put(incoming);
        result.entitiesAdded++;
      } else if (incoming.rev > existing.rev) {
        await db.entities.put(incoming);
        result.entitiesUpdated++;
      } else {
        result.entitiesSkipped++;
      }
    }
  });

  return result;
}
