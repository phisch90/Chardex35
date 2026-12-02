/*
  Kommt ein Update auf seinem Geraet an?

  Sein Satz war "Es kommt kein Update", und zweimal stand er schon in CLAUDE.md:
  eine ANZEIGE, DIE ETWAS WEISS, und eine AKTION, DIE ES NICHT KANN. Die Strecke,
  die das geprueft hat, gehoerte zu den rund 103 verlorenen — seit Monaten misst
  diesen Weg also gar nichts. Hier ist sie wieder.

  Der Weg laesst sich NUR mit ZWEI ECHTEN STAENDEN pruefen. Ein Test gegen einen
  einzigen Build kann gruen sein, waehrend auf dem Geraet nie etwas ankommt: der
  Service Worker beantwortet jede Navigation aus dem Zwischenspeicher, und genau
  das sieht man erst, wenn danach ein ANDERER Stand auf dem Server liegt.

  Deshalb baut diese Strecke selbst zweimal (mit verschiedenem GITHUB_SHA), stellt
  Stand A hin, laesst die App ankommen, TAUSCHT auf Stand B und prueft dann den
  Weg, den sein iPhone wirklich geht: zurueck in den Vordergrund, OHNE Neuladen.

  Und sie faehrt unter DEMSELBEN Pfad wie GitHub Pages (/Chardex35/) samt
  404-Rueckfall — ein Weg, der nur unter "/" funktioniert, ist fuer ihn keiner.

  KOPFNOTIZ: keine deutschen Anfuehrungszeichen. Textpruefungen mit /i.
*/
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromeExecutable, createReport } from "../lib/probe.mjs";

const E2E = dirname(dirname(fileURLToPath(import.meta.url)));
const ROOT = dirname(E2E);
const WEB = join(ROOT, "apps", "web");
const DIST = join(WEB, "dist");
const AUS = join(E2E, ".out");

/* Derselbe Pfad wie auf Pages: PAGES_BASE kommt dort aus dem Repo-Namen. */
const BASIS = "/Chardex35/";
const PORT = 5198;

const bericht = createReport("update");

/* Szenario 2 braucht einen zweiten frischen Browser — deshalb hier und nicht oben. */

/** Ein echter Build mit einem gesetzten Commit — nicht nachgebaut, sondern gebaut. */
function baue(sha, ziel) {
  rmSync(ziel, { recursive: true, force: true });
  const lauf = spawnSync("pnpm", ["--filter", "@codex35/web", "build"], {
    cwd: ROOT,
    stdio: "pipe",
    env: { ...process.env, GITHUB_SHA: sha, PAGES_BASE: BASIS },
  });
  if (lauf.status !== 0) {
    throw new Error(`Build ${sha} fehlgeschlagen:\n${lauf.stderr?.toString().slice(-2000)}`);
  }
  cpSync(DIST, ziel, { recursive: true });
  /* Was das Deployment danach tut: Deep-Links beantwortet die 404-Seite. */
  cpSync(join(ziel, "index.html"), join(ziel, "404.html"));
  return ziel;
}

const TYPEN = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

/*
  Ein Server, dessen WURZEL sich im Betrieb tauschen laesst. Genau das ist der
  Kern: zwei Staende hintereinander unter derselben Adresse, so wie ein Deployment
  es macht. Ein zweiter Port waere ein anderer Ursprung — dort hat der Service
  Worker gar nichts zu melden, und die Pruefung waere wertlos.
*/
let wurzel = null;
/*
  Der zweite Zustand, und der ist SEIN Fall: auf dem Server liegt ein neuer Stand,
  aber der Service Worker bekommt nichts Neues zu sehen — `registration.update()`
  findet dieselben Bytes, also wartet nie einer. Genau dort fuehrt ein Neuladen
  nicht heraus, und genau dafuer gibt es die dritte Sprosse der Leiter.
*/
let swHaengt = null;
/*
  Und der dritte Zustand, der SEINEN Satz erklaert: die Versionsdatei ist nicht
  erreichbar. Dann weiss die App nichts — und sagte frueher auch nichts.
*/
let versionWeg = false;
const server = createServer((req, res) => {
  const pfad = decodeURIComponent((req.url ?? "/").split("?")[0]);
  if (!pfad.startsWith(BASIS)) {
    res.writeHead(404).end("ausserhalb der Basis");
    return;
  }
  const rel = normalize(pfad.slice(BASIS.length)).replace(/^(\.\.[/\\])+/, "");
  /* Steckt der Worker fest, bekommt er weiter das alte `sw.js` — Byte fuer Byte. */
  if (versionWeg && rel === "version.json") {
    /* Wie Pages es taete, wenn die Datei fehlt: die 404-Seite, mit Status 404. */
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end(readFileSync(join(wurzel, "404.html")));
    return;
  }
  const ausWurzel = swHaengt !== null && rel === "sw.js" ? swHaengt : wurzel;
  let datei = join(ausWurzel, rel === "" || rel === "." ? "index.html" : rel);
  let status = 200;
  if (!existsSync(datei) || rel.endsWith("/")) {
    /* Wie Pages: was es nicht gibt, beantwortet 404.html — MIT Status 404. */
    datei = join(wurzel, "404.html");
    status = 404;
  }
  try {
    const inhalt = readFileSync(datei);
    res.writeHead(status, {
      "content-type": TYPEN[extname(datei)] ?? "application/octet-stream",
      /* Der Service Worker und die Versionsdatei duerfen nie aus einem Zwischenspeicher kommen. */
      "cache-control": /sw\.js$|version\.json$/.test(datei) ? "no-cache" : "max-age=600",
    });
    res.end(inhalt);
  } catch {
    res.writeHead(500).end("lesefehler");
  }
});

/** Welches Bundle hat die Seite WIRKLICH geladen? A und B haben verschiedene Namen. */
const geladenesBundle = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('script[type="module"][src]');
    return el ? el.getAttribute("src").split("/").pop() : null;
  });

/** Kontrolliert ein Service Worker die Seite schon? */
const wirdKontrolliert = (page) =>
  page.evaluate(() =>
    navigator.serviceWorker
      ? navigator.serviceWorker.ready.then(() => navigator.serviceWorker.controller !== null)
      : false,
  );

const A = join(AUS, "update-a");
const B = join(AUS, "update-b");
const SICHERUNG = join(AUS, "update-dist-vorher");
let ctx = null;

/*
  WICHTIG, und ich haette es fast selbst gebaut: diese Strecke baut `dist` zweimal
  um — mit fremdem Commit UND mit dem Pages-Pfad. Die Vorschau auf 5199, gegen die
  alle anderen Strecken laufen, zeigt danach auf Dateien unter /Chardex35/ und
  waere kaputt. Nach Namen laeuft `warfocus` HINTER `update`, haette also einen
  Fehler gemeldet, der nicht in der App liegt.

  Wer den gemeinsamen Stand anfasst, stellt ihn zurueck. Deshalb hier eine Kopie
  vorher und ein Zuruecklegen im `finally` — auch wenn die Strecke abbricht.
*/
const hatteDist = existsSync(DIST);
if (hatteDist) {
  rmSync(SICHERUNG, { recursive: true, force: true });
  cpSync(DIST, SICHERUNG, { recursive: true });
}

try {
  console.log("\n== Zwei echte Staende bauen");
  baue("aaaaaaa1111111111111111111111111111111111", A);
  baue("bbbbbbb2222222222222222222222222222222222", B);
  const bundleA = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(readFileSync(join(A, "index.html"), "utf8"))[1];
  const bundleB = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(readFileSync(join(B, "index.html"), "utf8"))[1];
  bericht.check("die zwei Staende sind wirklich verschieden", bundleA !== bundleB, `${bundleA} / ${bundleB}`);

  /*
    DIE Gegenprobe, ohne die der ganze Weg lautlos tot waere: version.json darf
    NICHT im Precache stehen. Sonst vergleicht die App ihre eigene mitgelieferte
    Kopie mit sich selbst und haelt sich fuer ewig aktuell.
  */
  const sw = readFileSync(join(A, "sw.js"), "utf8");
  bericht.check("version.json steht NICHT im Precache", !/version\.json/.test(sw));
  const verA = JSON.parse(readFileSync(join(A, "version.json"), "utf8"));
  const verB = JSON.parse(readFileSync(join(B, "version.json"), "utf8"));
  bericht.check("Stand A nennt seinen Commit", verA.commit === "aaaaaaa", verA.commit);
  bericht.check("Stand B nennt seinen Commit", verB.commit === "bbbbbbb", verB.commit);

  wurzel = A;
  await new Promise((ok) => server.listen(PORT, ok));
  console.log(`== Server auf http://localhost:${PORT}${BASIS} (Stand A)`);

  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "chardex-update-")), {
    executablePath: chromeExecutable(),
    viewport: { width: 390, height: 844 },
    args: ["--no-sandbox"],
  });
  const page = await ctx.newPage();
  const seitenfehler = [];
  page.on("pageerror", (e) => seitenfehler.push(String(e)));

  await page.goto(`http://localhost:${PORT}${BASIS}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(6000);

  bericht.check("Stand A laeuft", (await geladenesBundle(page)) === bundleA, `${await geladenesBundle(page)}`);
  /*
    Und JETZT erst die Frage nach der Kontrolle. Beim allerersten Besuch wird der
    Worker nur installiert — `controller` ist dort `null`, und das ist richtig so
    (kein `clientsClaim`, sonst uebernaehme ein Update eine laufende Sitzung).
    Meine erste Fassung fragte vor dem zweiten Laden und meldete damit die App als
    falsch, die recht hatte. Geprueft wird der Zustand, den sein Geraet wirklich
    hat: den ZWEITEN Besuch.
  */
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(3000);
  bericht.check("beim zweiten Besuch kontrolliert der Service Worker die Seite", await wirdKontrolliert(page));

  /* Solange nichts Neues da ist, darf die Leiste NICHT stehen. */
  const leiste = () => page.locator('[role="status"]').filter({ hasText: /neue Fassung/i });
  await page.waitForTimeout(1500);
  bericht.check("keine Update-Leiste, solange A aktuell ist", (await leiste().count()) === 0);

  /* ---------- Der Tausch: ab jetzt liegt B auf dem Server ---------- */
  console.log("== Tausch auf Stand B");
  wurzel = B;

  /*
    Und jetzt der Weg, den sein iPhone WIRKLICH geht: die installierte App kommt
    aus dem Hintergrund zurueck, die Seite wird NICHT neu geladen. Genau deshalb
    lief die alte Pruefung nie an — sie startete immer mit einem Neuladen.
  */
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(6000);

  bericht.check(
    "ohne Neuladen laeuft immer noch A (der Service Worker antwortet aus dem Cache)",
    (await geladenesBundle(page)) === bundleA,
  );
  bericht.check("die Leiste meldet den neuen Stand", (await leiste().count()) === 1);
  /*
    Hier steht "Neue Fassung ist da" und NICHT der Commit — das ist der saubere
    Fall: der neue Worker liegt schon fertig bereit, ein Tap genuegt, und nichts
    wird verworfen. Die Nummer gehoert in den anderen Zustand (Szenario 2), wo
    der Server etwas anderes hat als das, was heruntergeladen ist. Meine erste
    Fassung verlangte sie hier und klagte die App an, die recht hatte.
  */
  const text = (await leiste().count()) === 1 ? await leiste().innerText() : "";
  bericht.check("und zwar als fertig heruntergeladen", /neue Fassung ist da/i.test(text), text.replace(/\n/g, " | "));

  /* ---------- Der Tap, an dem es frueher scheiterte ---------- */
  const knopf = leiste().locator("button").filter({ hasText: /jetzt laden/i });
  bericht.check("der Knopf steht da", (await knopf.count()) === 1);
  await knopf.first().click();
  await page.waitForTimeout(9000);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(3000);

  const nachher = await geladenesBundle(page);
  bericht.check("NACH dem Tap laeuft wirklich Stand B", nachher === bundleB, `${nachher}`);
  bericht.check("und die Leiste ist weg", (await leiste().count()) === 0);

  /* Gegenprobe: sie kommt auch nicht gleich wieder. */
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(4000);
  bericht.check("sie bleibt weg, solange B der Stand ist", (await leiste().count()) === 0);
  bericht.check("keine Seitenfehler", seitenfehler.length === 0, seitenfehler.join(" | "));

  await page.screenshot({ path: join(AUS, "update-nachher.png") });

  /* ================= Szenario 2: der Service Worker steckt fest ================= */
  /*
    SEIN Fall. Auf dem Server liegt B, aber der Worker bekommt weiter das alte
    `sw.js` zu sehen — es wartet also nie einer, und ein Neuladen holt garantiert
    die alte Seite aus dem Zwischenspeicher. Ohne die dritte Sprosse der Leiter
    (Cache leeren und abmelden) kaeme hier NIE ein Update an, und die Leiste
    koennte ewig melden, ohne etwas bewirken zu koennen.
  */
  console.log("\n== Szenario 2: Stand A, Server hat B, sw.js haengt auf A");
  await ctx.close();
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "chardex-update2-")), {
    executablePath: chromeExecutable(),
    viewport: { width: 390, height: 844 },
    args: ["--no-sandbox"],
  });
  const seite = await ctx.newPage();
  const fehler2 = [];
  seite.on("pageerror", (e) => fehler2.push(String(e)));

  wurzel = A;
  swHaengt = null;
  await seite.goto(`http://localhost:${PORT}${BASIS}`, { waitUntil: "networkidle" });
  await seite.waitForTimeout(5000);
  await seite.reload({ waitUntil: "networkidle" });
  await seite.waitForTimeout(3000);
  bericht.check("Szenario 2 startet auf Stand A", (await geladenesBundle(seite)) === bundleA);

  wurzel = B;
  swHaengt = A;
  await seite.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await seite.waitForTimeout(7000);

  const leiste2 = () => seite.locator('[role="status"]').filter({ hasText: /neue Fassung/i });
  bericht.check("die Leiste steht da, obwohl kein Worker wartet", (await leiste2().count()) === 1);
  const text2 = (await leiste2().count()) === 1 ? await leiste2().innerText() : "";
  bericht.check("sie sagt, dass es auf dem SERVER liegt", /es gibt eine neue fassung/i.test(text2), text2.replace(/\n/g, " | "));
  /*
    Und sie nennt die Nummer. In diesem Zustand ist sie die einzige Auskunft
    darueber, WAS da liegt — "veraltet" ohne Nummer waere eine Behauptung.
  */
  bericht.check("und sie nennt den Commit des Servers", /bbbbbbb/i.test(text2), text2.replace(/\n/g, " | "));

  /* DER Tap, an dem es frueher scheiterte: hier bringt ein Neuladen nichts. */
  await leiste2().locator("button").filter({ hasText: /jetzt laden/i }).first().click();
  await seite.waitForTimeout(10000);
  await seite.waitForLoadState("networkidle").catch(() => {});
  await seite.waitForTimeout(3000);
  const nach2 = await geladenesBundle(seite);
  bericht.check("auch mit haengendem Worker landet der Tap auf Stand B", nach2 === bundleB, `${nach2}`);
  bericht.check("keine Seitenfehler in Szenario 2", fehler2.length === 0, fehler2.join(" | "));
  await seite.screenshot({ path: join(AUS, "update-haenger.png") });

  /* ============ Szenario 3: die App kann NICHT nachsehen — und sagt es ============ */
  /*
    Das ist die leiseste Form und sein Satz: `Die App aktualisiert sich nicht.`
    Ohne Antwort vom Server liefert die Pruefung `null`, und die Marke zeigte dann
    dieselbe Nummer wie im Zustand `aktuell`, nur ohne Haekchen — die Erklaerung
    hing an einem `title`. Auf einem iPhone gibt es keinen Mauszeiger, also gab es
    sie dort nicht. Geprueft wird deshalb der TEXT, den er wirklich sieht.
  */
  console.log("\n== Szenario 3: Einstellungen, mit und ohne Verbindung");
  await ctx.close();
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "chardex-update3-")), {
    executablePath: chromeExecutable(),
    viewport: { width: 390, height: 844 },
    args: ["--no-sandbox"],
  });
  const dritte = await ctx.newPage();
  const fehler3 = [];
  dritte.on("pageerror", (e) => fehler3.push(String(e)));

  wurzel = B;
  swHaengt = null;
  versionWeg = true;
  await dritte.goto(`http://localhost:${PORT}${BASIS}einstellungen`, { waitUntil: "networkidle" });
  await dritte.waitForTimeout(6000);

  const marke = dritte.locator("text=/nicht nachgesehen/i");
  bericht.check("ohne Verbindung steht das WORT da, nicht nur eine Nummer", (await marke.count()) >= 1);
  const haken = await dritte.locator("text=/✓/").count();
  bericht.check("und kein Haekchen, das eine Pruefung behauptet", haken === 0, `${haken}`);

  const suchen = dritte.locator("button").filter({ hasText: /nach update suchen/i });
  bericht.check("es gibt einen Knopf, der nachsieht", (await suchen.count()) === 1);
  await suchen.first().click();
  await dritte.waitForTimeout(3000);
  const antwort = await dritte.locator('p[role="status"]').innerText();
  bericht.check("und er sagt, dass es nicht ging", /keine verbindung/i.test(antwort), antwort);

  /* Jetzt mit Verbindung — derselbe Knopf, andere Antwort. */
  versionWeg = false;
  await suchen.first().click();
  await dritte.waitForTimeout(3000);
  const antwort2 = await dritte.locator('p[role="status"]').innerText();
  bericht.check("mit Verbindung sagt er, dass alles aktuell ist", /neuesten stand/i.test(antwort2), antwort2);
  bericht.check("und die Marke sagt jetzt aktuell", (await dritte.locator("text=/aktuell/i").count()) >= 1);
  bericht.check("keine Seitenfehler in Szenario 3", fehler3.length === 0, fehler3.join(" | "));
  await dritte.screenshot({ path: join(AUS, "update-einstellungen.png") });
} finally {
  if (ctx !== null) await ctx.close().catch(() => {});
  server.close();
  /* Den gemeinsamen Stand zurueckgeben — siehe oben. */
  if (hatteDist) {
    rmSync(DIST, { recursive: true, force: true });
    cpSync(SICHERUNG, DIST, { recursive: true });
    rmSync(SICHERUNG, { recursive: true, force: true });
  }
}

/* GEMESSEN: zwoelf Pruefungen in einem Durchlauf. */
/* GEMESSEN: drei Szenarien, zusammen 28 Pruefungen. */
bericht.done(28);
