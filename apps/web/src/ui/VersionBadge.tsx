import { useState } from "react";
import { S } from "../strings.js";
import { RUNNING, compareVersions, versionLabel } from "../lib/version.js";
import { useUpdateStore } from "../lib/updateStore.js";

/**
 * Die Versionsanzeige. Sie sagt nicht nur, WAS läuft, sondern auch, ob es der
 * veröffentlichte Stand ist — sonst müsste er die Nummer jedes Mal mit einer
 * Chat-Nachricht vergleichen.
 *
 * Drei Zustände, und der erste ist wichtig: solange keine Antwort vom Server
 * vorliegt (offline — am Spieltisch der Normalfall), wird nichts behauptet.
 * Ein Häkchen ohne Prüfung wäre eine Lüge.
 *
 * Zwei Dinge haben sich geändert, beide wegen „Es kommt kein Update":
 *
 * 1. Sie FRAGT nicht mehr selbst. Die Prüfung hängt jetzt an der Leiste im Layout
 *    und läuft damit auf jeder Seite (`useVersionWatch`) — vorher lief sie nur hier,
 *    also nur auf der Startseite und in den Einstellungen. Wer am Spieltisch auf
 *    einem Bogen saß, bei dem prüfte niemand.
 * 2. Ihr Knopf lädt nicht mehr neu. Der Service Worker beantwortet jede Navigation
 *    aus dem Cache (`NavigationRoute` auf die einbetonierte `index.html`); ein
 *    Neuladen brachte genau die alte App zurück. Der Knopf konnte nie halten, was
 *    die Marke daneben versprach. Jetzt geht er die Leiter in `lib/swUpdate.ts`.
 *
 * UND, nach seinem „Die App aktualisiert sich nicht", ein drittes:
 *
 * 3. Der Zustand „konnte nicht nachsehen" steht jetzt als WORT da, und es gibt
 *    einen Knopf, der nachsieht. Vorher war dieser Zustand von „aktuell" nur durch
 *    ein Häkchen zu unterscheiden, und die Erklärung hing an einem `title` — auf
 *    einem iPhone gibt es keinen Mauszeiger, also gab es sie dort nicht. Die App
 *    WUSSTE, dass sie nichts weiß, und sagte es an der einzigen Stelle, die er
 *    nicht erreicht. Genau das ist die dritte Fehlerfamilie, nur andersherum als
 *    sonst: hier fehlte nicht der Weg, sondern die Ansage.
 *
 * Und weil ein Knopf, der wortlos zurückkommt, derselbe Fehler wäre, sagt er
 * hinterher, was herauskam — auch und gerade, wenn das „nichts Neues" ist.
 *
 * `compact` für die Kopfzeile der Charakterliste: dort ist neben Titel und
 * „+ Neuer Charakter" nur Platz für die Nummer selbst. Dort steht auch kein Knopf:
 * eine Zeile, die schon voll ist, verträgt keinen weiteren — der Fund, den diese
 * App mehrfach bezahlt hat.
 */
export function VersionBadge({ compact = false }: { compact?: boolean } = {}) {
  const deployed = useUpdateStore((s) => s.deployed);
  const busy = useUpdateStore((s) => s.busy);
  const checking = useUpdateStore((s) => s.checking);
  const lastCheck = useUpdateStore((s) => s.lastCheck);
  const apply = useUpdateStore((s) => s.apply);
  const lookNow = useUpdateStore((s) => s.lookNow);
  const [gesucht, setGesucht] = useState(false);
  const state = compareVersions(RUNNING, deployed);

  if (state.kind === "veraltet") {
    return (
      <button
        onClick={() => void apply()}
        disabled={busy}
        title={`Läuft: ${versionLabel(state.running)} — auf dem Server: ${versionLabel(state.deployed)}`}
        className="shrink-0 rounded-full border border-amber-500 bg-amber-600/20 px-2 py-0.5 text-[11px] font-medium text-amber-200 disabled:opacity-60"
      >
        {busy ? S.update.busy : compact ? S.version.outdatedShort : S.version.outdated}
      </button>
    );
  }

  const nummer = (
    <span
      title={state.kind === "aktuell" ? S.version.currentHint : S.version.unknownHint}
      className="shrink-0 text-[11px] tabular-nums text-slate-500"
    >
      {state.kind === "aktuell" ? "✓ " : ""}
      {compact ? state.running.commit : versionLabel(state.running)}
    </span>
  );
  if (compact) return nummer;

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="flex items-center gap-2">
        {nummer}
        {/*
          Das WORT zur Nummer. Ohne es sind „aktuell" und „nicht nachgesehen" auf
          seinem Gerät dasselbe Bild — und wer nichts sieht, hält die App für kaputt.
        */}
        <span
          className={`shrink-0 text-[11px] ${
            state.kind === "aktuell" ? "text-emerald-400/80" : "text-slate-500"
          }`}
        >
          {state.kind === "aktuell" ? S.version.current : S.version.notChecked}
        </span>
      </div>
      <button
        onClick={() => {
          setGesucht(true);
          void lookNow();
        }}
        disabled={checking}
        className="shrink-0 rounded-full border border-slate-600 px-2.5 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-60"
      >
        {checking ? S.version.checking : S.version.check}
      </button>
      {/*
        Die Antwort. Sie steht nur nach einem TAP da — von allein läuft die Prüfung
        alle halbe Stunde, und ein Satz, der immer dasteht, wird nicht gelesen.

        Findet die Suche etwas Neues, steht dieser Kasten gar nicht mehr hier: dann
        ist der Zustand `veraltet`, und oben steht der Knopf, der es holt.
      */}
      {gesucht && !checking && (
        <p
          role="status"
          className={`text-center text-[11px] ${
            lastCheck === "kein-netz" ? "text-amber-300/90" : "text-slate-400"
          }`}
        >
          {lastCheck === "kein-netz" ? S.version.resultOffline : S.version.resultCurrent}
        </p>
      )}
    </div>
  );
}
