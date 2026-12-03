/*
  Der Weg ueber die DATEI — und warum er ueberhaupt einer sein muss.

  Sein Befund war "Idee warum ich keine Dinge mehr im Inventar habe? Also ausser
  waffen." Die Ursache stand in der Zuordnung (die Ausruestung zaehlte als Aufbau
  und gehoerte damit dem Spielleiter), und `rettung.mjs` prueft den Rueckweg ueber
  die KOPIE. Nur: die Kopie entsteht bloss, wenn der Spieler selbst am Aufbau
  gebaut hatte. Bei ihm gab es keine — sein alter Stand lag nur noch auf dem
  anderen Geraet, also in einer Datei.

  Und genau die haette der Import stillschweigend verworfen: aeltere `rev`, also
  "uebersprungen", eine Zahl im Bericht, fertig. Ein Import darf nie weniger
  Bestand hinterlassen, als er vorgefunden hat.

  Diese Strecke faehrt seinen Fall:

    datei-ziel  — der Bogen NACH dem Auftrag: nur Waffe und Ruestung, rev 3
    datei-alt   — die Datei vom anderen Geraet: SELBE Kennung, rev 1, alle sieben
                  Zeilen, ganz normaler Name

  Geprueft wird in beide Richtungen: die aeltere Datei wird BEHALTEN (und der
  vorhandene Bogen dabei nicht angefasst), und derselbe Import ein zweites Mal
  legt KEINE weitere Kopie an — sonst wuerde aus einem Bogen bei jedem Versuch
  einer mehr.

  KOPFNOTIZ: keine deutschen Anfuehrungszeichen. Textpruefungen mit /i.
*/
import {
  GROESSEN,
  bild,
  bodyText,
  BASE,
  createReport,
  importiere,
  oeffneApp,
  openTab,
  ueberlauf,
} from "../lib/probe.mjs";

const ZIEL = "e2e-rettung-0000-4000-8000-000000000001";

const bericht = createReport("datei");

/** Wie viele Gepaeckzeilen traegt der Bogen gerade wirklich? */
const zeilen = (page) =>
  page.evaluate(() => document.querySelectorAll("li[data-drag-id]").length);

/*
  Wie viele BOEGEN stehen in der Liste?

  Gezaehlt werden die Kennungen und nicht die Links. Zwei Fallen auf einmal:
  `/\/charaktere\//` passt auch auf `/charaktere/neu`, und die Rettungskarte traegt
  selbst einen Link auf die Kopie. Wer Links zaehlt, bekommt drei, wo zwei Boegen
  stehen — und meldet damit einen Fehler, den die App nicht hat.
*/
const boegen = (page) =>
  page.evaluate(
    () =>
      new Set(
        [...document.querySelectorAll('a[href*="/charaktere/"]')]
          .map((a) => /\/charaktere\/([0-9a-z-]{8,})$/i.exec(a.getAttribute("href") ?? "")?.[1])
          .filter((id) => id !== undefined),
      ).size,
  );

const zurueckZurListe = async (page) => {
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
};
const oeffneZiel = async (page) => {
  await page.goto(`${BASE}/charaktere/${ZIEL}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
};

for (const [groesse, width, height] of GROESSEN) {
  console.log(`\n=== ${groesse} (${width}x${height})`);
  const { ctx, page, seitenfehler, dialoge } = await oeffneApp(width, height);

  /* ---------- Ausgangslage: der Bogen nach dem Auftrag ---------- */
  await importiere(page, "datei-ziel");
  await page.waitForTimeout(1500);
  const amAnfang = await boegen(page);
  bericht.check("ein Bogen in der Liste", amAnfang === 1, `${amAnfang}`);

  await oeffneZiel(page);
  await openTab(page, /Ausr/i);
  await page.waitForTimeout(1000);
  const vorher = await zeilen(page);
  bericht.check("er traegt nur die zwei Waffenzeilen", vorher === 2, `${vorher}`);

  /* ---------- Die aeltere Datei: BEHALTEN, nicht weggeworfen ---------- */
  await zurueckZurListe(page);
  await importiere(page, "datei-alt");
  await page.waitForTimeout(1500);
  const bericht1 = await bodyText(page);
  bericht.check(
    "der Bericht sagt, dass die aeltere Fassung behalten wurde",
    /1 ältere als Kopie behalten/i.test(bericht1),
    bericht1.slice(0, 200),
  );
  /*
    Die Gegenprobe zum Satz: sie darf NICHT als uebersprungen gezaehlt werden.
    Genau das stand dort frueher, und es war die Zahl, die niemand liest.
  */
  bericht.check(
    "und nicht als uebersprungen",
    !/übersprungen/i.test(bericht1),
    bericht1.slice(0, 200),
  );
  const nachImport = await boegen(page);
  bericht.check("jetzt stehen zwei Boegen in der Liste", nachImport === 2, `${nachImport}`);
  bericht.check(
    "die Kopie ist als Kopie aus einer DATEI erkennbar",
    /Konflikt Datei/i.test(bericht1),
    bericht1.slice(0, 200),
  );

  /* ---------- Der vorhandene Bogen bleibt unberuehrt ---------- */
  /*
    Das ist die Haelfte, die niemand sieht, bis sie fehlt: eine AELTERE Datei darf
    den Bogen auf dem Geraet nicht ueberschreiben. Sonst waere aus der Rettung ein
    zweiter Datenverlust geworden, nur in die andere Richtung.
  */
  await oeffneZiel(page);
  await openTab(page, /Ausr/i);
  await page.waitForTimeout(1000);
  const unberuehrt = await zeilen(page);
  bericht.check("der Bogen selbst ist unveraendert", unberuehrt === 2, `${unberuehrt}`);

  /* ---------- Derselbe Import ein zweites Mal legt nichts an ---------- */
  await zurueckZurListe(page);
  await importiere(page, "datei-alt");
  await page.waitForTimeout(1500);
  const bericht2 = await bodyText(page);
  bericht.check(
    "beim zweiten Mal wird wirklich uebersprungen",
    /1 übersprungen/i.test(bericht2),
    bericht2.slice(0, 200),
  );
  const nachZweitem = await boegen(page);
  bericht.check("und es kommt keine dritte Zeile dazu", nachZweitem === 2, `${nachZweitem}`);

  /* ---------- Die Kopie traegt die harte Spur zu ihrem Bogen ---------- */
  /*
    Ohne sie muesste die Rettungskarte ihr Ziel am NAMEN raten — und wer zwei
    Boegen gleich nennt, bekaeme die Ausruestung in den falschen geschrieben.
    Geprueft wird die Kennung in der Adresse, nicht ein Text: ein Name kann
    stimmen, waehrend die Zuordnung falsch ist.
  */
  const kennungen = await page.evaluate(() =>
    [...document.querySelectorAll('a[href*="/charaktere/"]')]
      .map((a) => /\/charaktere\/([0-9a-z-]{8,})$/i.exec(a.getAttribute("href") ?? "")?.[1])
      .filter((id) => id !== undefined),
  );
  const spur = kennungen.find((id) => id.includes("--datei-"));
  bericht.check("die Kopie traegt die Spur in der Kennung", spur !== undefined, kennungen.join(" | "));
  bericht.check(
    "und davor steht die Kennung des Bogens, zu dem sie gehoert",
    spur !== undefined && spur.startsWith(`${ZIEL}--datei-`),
    spur ?? "-",
  );

  /* ---------- Und die Rettungskarte greift auf die Kopie aus der Datei ---------- */
  /*
    Der eigentliche Zweck des Behaltens. Ohne diesen Teil waere die Kopie nur eine
    Zeile mehr in der Liste — eine Datei, die dasteht und nichts tut.
  */
  await bild(page, `datei-${groesse}-liste`);
  const knopf = page.locator("button").filter({ hasText: /Ausr[uü]stung nach .* holen/i });
  bericht.check("die Rettungskarte bietet die Datei an", (await knopf.count()) === 1);
  /*
    Und sie erzaehlt die RICHTIGE Geschichte. Hier stand fest "als ein Auftrag
    deinen Aufbau ersetzt hat" — bei einer Kopie aus einer Datei ist das gelogen.
    Die Gegenprobe dazu steht in `rettung.mjs`: dort MUSS der Auftrag dastehen.
  */
  const kartentext = await bodyText(page);
  bericht.check(
    "sie sagt, dass die Kopie aus einer Datei kommt",
    /kommt aus einer Datei/i.test(kartentext),
    kartentext.slice(0, 200),
  );
  bericht.check("und redet nicht von einem Auftrag", !/auftrag deinen aufbau/i.test(kartentext));
  bericht.check(
    "und nennt das Ziel namentlich",
    /Ausr[uü]stung nach Rettungsprobe holen/i.test(await knopf.first().innerText()),
    await knopf.first().innerText(),
  );
  await knopf.first().click();
  await page.waitForTimeout(2500);

  await oeffneZiel(page);
  await openTab(page, /Ausr/i);
  await page.waitForTimeout(1200);
  const nachher = await zeilen(page);
  bericht.check("danach stehen alle sieben Zeilen am Bogen", nachher === 7, `${nachher}`);
  const bogen = await bodyText(page);
  bericht.check("das Seil ist da", /hanfseil/i.test(bogen));
  bericht.check("der Rucksack auch", /rucksack/i.test(bogen));
  await bild(page, `datei-${groesse}-nachher`);

  bericht.check("kein Browser-Dialog", dialoge.length === 0, dialoge.join(" | "));
  bericht.check("keine Seitenfehler", seitenfehler.length === 0, seitenfehler.join(" | "));
  bericht.check("kein seitlicher Ueberlauf", (await ueberlauf(page)) <= 1);
  await ctx.close();
}

bericht.done(63);
