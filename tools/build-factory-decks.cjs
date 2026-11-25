// Run against the matching local studio to compile its eight original EEL decks.
const { chromium } = require(process.env.PRISM_PLAYWRIGHT || 'playwright');
const fs = require('node:fs/promises'),
  path = require('node:path');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PRISM_CHROME || undefined });
  try {
    const page = await browser.newPage();
    await page.goto(new URL('guide.html', process.env.PRISM_URL || 'http://127.0.0.1:4863/').href);
    const rows = await page.evaluate(async () => {
      const { pressDecks, orbitalDecks } = await import('./preset-audio-milk.js');
      const { parseMilk } = await import('./milk.js'),
        result = [];
      for (const deck of [...pressDecks, ...orbitalDecks])
        result.push({ source: deck.source, preset: await parseMilk(deck.source) });
      return result;
    });
    if (rows.length !== 8 || new Set(rows.map((r) => r.source)).size !== 8)
      throw Error('Expected eight unique sources.');
    const out = path.join(__dirname, '../factory-milk-decks.json');
    const tmp = out + '.partial';
    await fs.writeFile(tmp, JSON.stringify(rows) + '\n');
    await fs.rename(tmp, out);
    console.log('Compiled eight factory decks with the bundled converter.');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
