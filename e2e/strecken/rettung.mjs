/*
  Die geretteten Sachen kommen zurueck.

  Sein Befund: "Idee warum ich keine Dinge mehr im Inventar habe? Also ausser
  waffen." Nachgemessen war die Anzeige unschuldig (siehe `behaelter.mjs`) — die
  Zeilen waren wirklich weg: die Ausruestung zaehlte als AUFBAU, der Aufbau gehoert
  dem Spielleiter, und ein Auftrag hatte sie ersetzt. Seine Arbeit lag als
  Rettungskopie daneben, aber es gab keinen Weg zurueck.

  Eine Rettung ohne Rueckweg ist dieselbe Fehlerfamilie wie eine Anzeige ohne
  Aktion. Diese Strecke prueft den Rueckweg: die Karte steht da, nennt BEIDE
  Zahlen, der Knopf holt das Gepaeck wirklich an den Bogen, und die Ruecknahme
  bringt den alten Stand zurueck.

  Die Bogendatei bildet genau seinen Fall ab: der Bogen hat nur noch Waffe und
  Ruestung, die Kopie (`…--sl-auftrag-7`) hat alle sieben Zeilen.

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

/*
  Geoeffnet wird ueber die KENNUNG und nicht ueber den Namen. `hasText` prueft
  `textContent`, und das verkettet die ganze Karte — ein `^Rettungsprobe$` trifft
  deshalb nichts, und ein blosses `/Rettungsprobe/` traefe auch die Kopie
  ("Rettungsprobe (Konflikt Martin, …)"). Beides waere ein Fehler, der hinterher
  auf die App zeigt.
*/
const ZIEL = "e2e-rettung-0000-4000-8000-000000000001";
const oeffneZiel = async (page) => {
  await page.goto(`${BASE}/charaktere/${ZIEL}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
};
const zurueckZurListe = async (page) => {
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(2000);
};

const bericht = createReport("rettung");

/** Wie viele Gepaeckzeilen traegt der Bogen gerade wirklich? */
const zeilen = (page) =>
  page.evaluate(() => document.querySelectorAll("li[data-drag-id]").length);

for (const [groesse, width, height] of GROESSEN) {
  console.log(`\n=== ${groesse} (${width}x${height})`);
  const { ctx, page, seitenfehler, dialoge } = await oeffneApp(width, height);
  await importiere(page, "rettung");
  await page.waitForTimeout(1500);

  /* ---------- Die Karte steht in der Liste ---------- */
  const karte = page.locator("div").filter({ hasText: /gerettete ausr[uü]stung gefunden/i }).last();
  bericht.check("die Karte steht in der Liste", (await karte.count()) >= 1);
  const text = await bodyText(page);
  /*
    BEIDE Zahlen. "Ausruestung zurueckholen" allein liesse ihn raten, ob er etwas
    gewinnt oder etwas ueberschreibt — und ueberschrieben wird hier wirklich.
  */
  bericht.check("sie nennt, was in der Kopie liegt", /7 Ausr[uü]stungszeilen/i.test(text), "7");
  bericht.check("und was am Bogen steht", /sind es 2/i.test(text));
  bericht.check("sie sagt auch, woher die Kopie kommt", /auftrag/i.test(text));

  /* ---------- Vorher: der Bogen hat nur die Waffen ---------- */
  await oeffneZiel(page);
  await openTab(page, /Ausr/i);
  await page.waitForTimeout(1000);
  const vorher = await zeilen(page);
  bericht.check("vorher: nur zwei Zeilen am Bogen", vorher === 2, `${vorher}`);
  await bild(page, `rettung-${groesse}-vorher`);

  /* ---------- Der Knopf ---------- */
  await zurueckZurListe(page);
  const knopf = page.locator("button").filter({ hasText: /Ausr[uü]stung nach .* holen/i });
  bericht.check("der Knopf nennt das ZIEL im Text", (await knopf.count()) === 1);
  bericht.check(
    "und zwar namentlich",
    /Ausr[uü]stung nach Rettungsprobe holen/i.test(await knopf.first().innerText()),
    await knopf.first().innerText(),
  );
  await knopf.first().click();
  await page.waitForTimeout(2500);

  /* ---------- Die Ruecknahme, SOFORT ---------- */
  /*
    Hier und nicht spaeter: eine Ruecknahme, die einen Seitenwechsel ueberleben
    muesste, gibt es nicht und soll es nicht geben. Geprueft wird der Moment, in
    dem er sie braucht — direkt nach dem Tap.

    Die erste Fassung dieser Strecke schaute erst nach dem Umweg ueber den Bogen
    nach und meldete die App als falsch. Dabei war die App damals WIRKLICH falsch,
    nur anders: die Leiste steckte IN der Karte, und die Karte verschwindet genau
    dann, wenn der Knopf gewirkt hat. Zwei Fehler, die sich gegenseitig verdeckt
    haetten.
  */
  const listentext = await bodyText(page);
  bericht.check("eine Ruecknahme wird angeboten", /r[uü]ckg[aä]ngig/i.test(listentext), listentext.slice(0, 120));
  /*
    Und mit dem richtigen Verb: "uebernommen geloescht" waeren zwei Verben, von
    denen das zweite luegt — das hat die Spellcraft-Buchung schon einmal gekostet.
  */
  bericht.check(
    "sie sagt uebernommen und nicht geloescht",
    /[uü]bernommen/i.test(listentext) && !/zeilen nach .* gel[oö]scht/i.test(listentext),
  );

  /* ---------- Nachher: alles da ---------- */
  await oeffneZiel(page);
  await openTab(page, /Ausr/i);
  await page.waitForTimeout(1200);
  const nachher = await zeilen(page);
  bericht.check("nachher: alle sieben Zeilen am Bogen", nachher === 7, `${nachher}`);
  const bogen = await bodyText(page);
  bericht.check("das Seil ist da", /hanfseil/i.test(bogen));
  bericht.check("der Rucksack auch", /rucksack/i.test(bogen));
  await bild(page, `rettung-${groesse}-nachher`);

  await zurueckZurListe(page);
  /* ---------- Die Karte ist weg, wenn es nichts mehr zu holen gibt ---------- */
  /*
    Ohne diese Gegenprobe bliebe ein Knopf stehen, der nichts mehr aendert — und
    ein Knopf ohne Wirkung ist schlimmer als keiner.
  */
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  const nochDa = await page
    .locator("button")
    .filter({ hasText: /Ausr[uü]stung nach .* holen/i })
    .count();
  bericht.check("der Knopf verschwindet, sobald beide gleich sind", nochDa === 0, `${nochDa}`);

  bericht.check("kein Browser-Dialog", dialoge.length === 0, dialoge.join(" | "));
  bericht.check("keine Seitenfehler", seitenfehler.length === 0, seitenfehler.join(" | "));
  bericht.check("kein seitlicher Ueberlauf", (await ueberlauf(page)) <= 1);
  await ctx.close();
}

/* GEMESSEN: drei Groessen. */
bericht.done(48);
