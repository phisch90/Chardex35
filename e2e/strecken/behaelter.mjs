/*
  Das Gepaeck kann keine Zeile verschlucken.

  Anlass war sein Befund: "Idee warum ich keine Dinge mehr im Inventar habe? Also
  ausser waffen." Die erste Frage war nicht, WARUM etwas fehlt, sondern ob die
  Anzeige ueberhaupt etwas verstecken KANN — denn davon haengt alles ab: ist es die
  Anzeige, ist es reparierbar; sind es die Daten, muss man sie zurueckholen.

  Geprueft wird deshalb die ZUSAGE aus `CLAUDE.md`, und zwar an den boesen Faellen:
  eine Kennung ins Leere heisst "am Koerper" und nicht "weg". Ein geloeschter
  Rucksack darf seinen Inhalt nicht mitnehmen, ein Gegenstand, den das Kompendium
  nicht mehr kennt, darf nicht aus der Liste fallen, und eine Freitext-Zeile ohne
  Kompendium-Eintrag auch nicht.

  Der Bereich war seit dem Verlust der rund 103 Teststrecken voellig ungeprueft —
  es gab nicht einmal eine Bogendatei mit einem Behaelter.

  KOPFNOTIZ: keine deutschen Anfuehrungszeichen. Textpruefungen mit /i.
*/
import {
  GROESSEN,
  bild,
  createReport,
  importiere,
  oeffneApp,
  oeffneBogen,
  openTab,
  ueberlauf,
} from "../lib/probe.mjs";

const bericht = createReport("behaelter");

/** Jede Gepaeckzeile traegt ihre Kennung am `li` — gesucht wird der ORT, nicht ein Wort. */
const zeilenIds = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("li[data-drag-id]")].map((li) => li.getAttribute("data-drag-id")),
  );

/** In welchem Abschnitt steht die Zeile — angelegt, im Gepaeck, oder in einem Behaelter? */
const abschnittVon = (page, id) =>
  page.evaluate((gesucht) => {
    const li = document.querySelector(`li[data-drag-id="${gesucht}"]`);
    if (li === null) return "fehlt";
    const drin = li.parentElement?.closest("li[data-drag-id]");
    if (drin !== null && drin !== undefined) return `in:${drin.getAttribute("data-drag-id")}`;
    /* Sonst entscheidet die Ueberschrift darueber. */
    const text = document.body.innerText;
    const vor = text.slice(0, text.indexOf(li.innerText.split("\n")[0]));
    return /im gep[aä]ck/i.test(vor.slice(-400)) ? "gepaeck" : "angelegt";
  }, id);

for (const [groesse, width, height] of GROESSEN) {
  console.log(`\n=== ${groesse} (${width}x${height})`);
  const { ctx, page, seitenfehler, dialoge } = await oeffneApp(width, height);

  /* ---------- Der gewoehnliche Fall: Rucksack mit Inhalt ---------- */
  await importiere(page, "gepaeck");
  await oeffneBogen(page, /Gepaeckprobe/i);
  await openTab(page, /Ausr/i);
  await page.waitForTimeout(1200);

  const normal = await zeilenIds(page);
  bericht.check(
    "alle sieben Zeilen stehen da (zwei angelegt, Rucksack mit drei, einer daneben)",
    normal.length === 7,
    normal.join(","),
  );
  for (const id of ["inv-seil", "inv-ration", "inv-fackel"]) {
    bericht.check(`${id} liegt IM Rucksack`, (await abschnittVon(page, id)) === "in:inv-rucksack");
  }
  bericht.check(
    "und der Wasserschlauch daneben nicht",
    (await abschnittVon(page, "inv-schlauch")) !== "in:inv-rucksack",
  );
  await bild(page, `behaelter-${groesse}-normal`);

  /* ---------- Die boesen Faelle ---------- */
  await page.goto(page.url().replace(/\/charaktere\/.*/, "/"), { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await importiere(page, "hartprobe");
  await oeffneBogen(page, /Hartprobe/i);
  await openTab(page, /Ausr/i);
  await page.waitForTimeout(1200);

  const hart = await zeilenIds(page);
  /*
    DIE Pruefung dieser Strecke. Sieben Zeilen hinein, sieben Zeilen heraus —
    egal wie kaputt die Verweise sind. Eine Zeile, die die Anzeige auslaesst,
    sieht fuer ihn aus wie eine geloeschte, und danach sucht er den Fehler in
    seinen Daten statt in der Liste.
  */
  bericht.check("auch kaputte Verweise kosten keine Zeile", hart.length === 7, hart.join(","));
  for (const id of ["w1", "ruck", "k1", "k2", "k3", "k4", "k5"]) {
    bericht.check(`${id} wird angezeigt`, hart.includes(id));
  }

  /* Ein ANGELEGTER Behaelter zeigt seinen Inhalt trotzdem. */
  bericht.check(
    "der angelegte Rucksack zeigt seinen Inhalt",
    (await abschnittVon(page, "k1")) === "in:ruck",
  );
  /*
    Und die Schutzregel: eine Kennung ins Leere heisst "am Koerper". Wuerde die
    Zeile stattdessen in einem Behaelter gesucht, den es nicht gibt, stuende sie
    nirgends — genau der Fehler, nach dem er gefragt hat.
  */
  bericht.check(
    "Kennung ins Leere: die Fackel liegt am Koerper, nicht nirgends",
    (await abschnittVon(page, "k2")) === "gepaeck",
  );
  bericht.check(
    "Kennung auf etwas, das kein Behaelter ist: ebenso",
    (await abschnittVon(page, "k3")) === "gepaeck",
  );
  bericht.check(
    "ein Gegenstand ohne Kompendium-Eintrag faellt nicht heraus",
    (await abschnittVon(page, "k4")) === "gepaeck",
  );
  bericht.check(
    "und eine reine Freitext-Zeile auch nicht",
    (await abschnittVon(page, "k5")) === "gepaeck",
  );
  /* Die Freitext-Zeile traegt ihren Namen — ohne ihn waere sie eine leere Zeile. */
  const brief = await page.locator('li[data-drag-id="k5"]').innerText();
  bericht.check("die Freitext-Zeile nennt ihren Namen", /brief vom baron/i.test(brief), brief.split("\n")[0]);

  bericht.check("kein Browser-Dialog", dialoge.length === 0, dialoge.join(" | "));
  bericht.check("keine Seitenfehler", seitenfehler.length === 0, seitenfehler.join(" | "));
  bericht.check("kein seitlicher Ueberlauf", (await ueberlauf(page)) <= 1);
  await bild(page, `behaelter-${groesse}-hart`);
  await ctx.close();
}

/* GEMESSEN: drei Groessen zu je 22 Pruefungen. */
bericht.done(66);
