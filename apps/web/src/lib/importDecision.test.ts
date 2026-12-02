/*
  Die vier Antworten des Imports.

  Die wichtigste ist `behalten`: genau dort stand frueher "uebersprungen", und
  damit warf der Import seinen letzten Stand weg. Geprueft wird deshalb nicht nur,
  DASS etwas behalten wird, sondern auch die Gegenprobe — gleicher Inhalt wird
  wirklich uebersprungen, sonst waechst die Liste bei jedem Import um eine Zeile.
*/
import { describe, expect, it } from "vitest";
import { decideImport } from "./importDecision.js";

const datei = (rev: number, fingerprint: string) => ({ rev, fingerprint });

describe("decideImport", () => {
  it("unbekannte Kennung: neu", () => {
    expect(decideImport(datei(1, "A"), undefined, [])).toBe("neu");
  });

  it("unbekannte Kennung bleibt neu, auch wenn der Inhalt schon da ist", () => {
    // Wer einen geloeschten Bogen aus der Sicherung zurueckholt, will ihn zurueck.
    expect(decideImport(datei(1, "A"), undefined, ["A"])).toBe("neu");
  });

  it("hoehere rev gewinnt", () => {
    expect(decideImport(datei(5, "A"), { rev: 4 }, ["B"])).toBe("aktualisiert");
  });

  it("aelter und ANDERS: behalten — das ist sein Fall", () => {
    expect(decideImport(datei(1, "altes-gepaeck"), { rev: 3 }, ["nur-waffen"])).toBe("behalten");
  });

  it("gleich alt und anders: auch behalten", () => {
    // Ein Auftrag erhoeht die rev nicht immer; gleich alt ist nicht gleich.
    expect(decideImport(datei(3, "altes-gepaeck"), { rev: 3 }, ["nur-waffen"])).toBe("behalten");
  });

  it("aelter, aber genau dieser Inhalt liegt schon da: uebersprungen", () => {
    expect(decideImport(datei(1, "A"), { rev: 3 }, ["nur-waffen", "A"])).toBe("uebersprungen");
  });

  it("derselbe Import zweimal legt keine zweite Kopie an", () => {
    const abdruck = "altes-gepaeck";
    const erste = decideImport(datei(1, abdruck), { rev: 3 }, ["nur-waffen"]);
    expect(erste).toBe("behalten");
    // Nach der ersten Runde liegt die Kopie im Bestand — mit demselben Abdruck,
    // denn der laesst Kennung, rev und das Konflikt-Anhaengsel aussen vor.
    expect(decideImport(datei(1, abdruck), { rev: 3 }, ["nur-waffen", abdruck])).toBe(
      "uebersprungen",
    );
  });
});
