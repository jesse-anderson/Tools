// Graph Playground (tools/graph-playground.html).
//
// The query engine only runs on the site's own address, so most tests open that
// address and answer every request for it from this checkout. Nothing is fetched
// from the live site. The last group uses the suite's normal local server, where
// the engine must refuse and the page must say so.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, readDownloadText } = require('./helpers.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SITE = 'https://tools.jesse-anderson.net';
const PAGE = '/tools/graph-playground.html';
const WASM = path.join(ROOT, 'js', 'graph_playground', 'WASM');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain' };

async function open(page) {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|fonts\.g/.test(m.text() + m.location().url)) problems.push(m.text()); });
  await page.context().route((url) => url.origin === SITE, (route) => {
    const file = path.join(ROOT, decodeURIComponent(new URL(route.request().url()).pathname));
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
  });
  await page.goto(SITE + PAGE);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true', { timeout: 20000 });
  return problems;
}

const ask = async (page, text) => {
  await page.fill('#query', text);
  await page.click('#run');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
};
const cells = (page) => page.locator('#results tbody tr').evaluateAll((rows) => rows.map((r) => [...r.cells].map((c) => c.textContent)));
const states = (page, kind) => page.locator(`#graph .gp-${kind}[data-state]`).evaluateAll((list) => list.map((e) => e.dataset.state).sort());

test('the engine file is the released one and carries its terms', () => {
  const bytes = fs.readFileSync(path.join(WASM, 'graph_engine.wasm'));
  const build = JSON.parse(fs.readFileSync(path.join(WASM, 'build.json'), 'utf8'));
  expect(crypto.createHash('sha256').update(bytes).digest('hex')).toBe(build.sha256);
  const terms = 'Copyright Jesse Anderson, all rights reserved. Licensed for use on tools.jesse-anderson.net only. Not covered by this repository\'s GPL-3.0 license.';
  expect(bytes.toString('latin1')).toContain(terms);
  expect(fs.readFileSync(path.join(WASM, 'LICENSE.txt'), 'utf8').replace(/\s+/g, ' ')).toContain(terms);
  expect(bytes.toString('latin1')).not.toMatch(/[A-Z]:\\|[\\/]Users[\\/]/);
});

test('every starter query runs, returns rows, and has SQL', async ({ page }) => {
  const problems = await open(page);
  const bad = await page.evaluate(async () => {
    const { SAMPLES, engine } = window.GraphPlayground;
    const out = [];
    for (const s of SAMPLES) {
      const loaded = await engine.load(s.graph);
      if (loaded.nodes !== s.graph.nodes.length || loaded.relationships !== s.graph.edges.length) out.push(`${s.id} did not load`);
      for (const q of s.queries) {
        const r = await engine.query(q.text);
        const sql = await engine.sql(q.text);
        if (r.error || !r.rows.length || r.stop !== 'complete' || r.notices.length || !sql.sql) out.push(`${s.id}: ${q.title} ${JSON.stringify(r.error ?? sql)}`);
      }
    }
    return out;
  });
  expect(bad).toEqual([]);
  expect(problems).toEqual([]);
});

test('what the starter notes claim is true', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const { SAMPLES, engine } = window.GraphPlayground;
    const by = (id) => SAMPLES.find((s) => s.id === id);
    const run = async (id, title, options) => { await engine.load(by(id).graph); return engine.query(by(id).queries.find((q) => q.title === title).text, options); };
    await engine.load(by('workbook').graph);
    return {
      friends: (await run('social', 'Friends of friends')).rows,
      pairs: (await run('social', 'Two people who know the same person')).rows,
      circle: (await run('social', 'A circle of three')).rows,
      age: (await run('social', 'Who has no age on record')).rows.map((x) => x[0]),
      airport: (await run('transit', 'Airport to Central')).rows,
      central: (await run('transit', 'One stop from Central')).rows,
      first: await run('packages', 'Who needs ms', { start: 'first' }),
      last: await run('packages', 'Who needs ms', { start: 'last' }),
      cells: by('workbook').graph.nodes.filter((n) => n.label === 'Cell').map((n) => n.props)
    };
  });
  expect(r.friends.filter((x) => x[1] === 'Dev')).toHaveLength(2);
  expect(r.pairs.filter(([a, , c]) => a === c)).toEqual([]);
  expect(r.circle).toHaveLength(3);
  expect(new Set(r.circle.map((x) => [...x].sort().join()))).toEqual(new Set(['Fay,Gus,Hana']));
  expect(r.age).not.toContain('Eli');
  expect(r.airport).toHaveLength(1);
  expect(r.airport[0].slice(2).reduce((a, b) => a + b)).toBe(14);
  expect(r.central).toContainEqual(['Airport', 'Express', 25]);
  expect(r.first.rows.map(String).sort()).toEqual(r.last.rows.map(String).sort());
  expect(r.last.edgesTried).toBeLessThan(r.first.edgesTried / 10);

  // The invented workbook has to add up.
  const value = Object.fromEntries(r.cells.map((c) => [c.name, c.value]));
  for (const c of r.cells.filter((x) => x.formula)) {
    const sheet = c.name.split('!')[0];
    const sum = c.formula.slice(1).replace(/(?:(\w+)!)?([A-Z]\d+)/g, (_, s, ref) => `(${value[`${s || sheet}!${ref}`]})`);
    expect(sum).toMatch(/^[\d.()+*/-]+$/);
    expect(Function(`return ${sum}`)(), c.name).toBeCloseTo(c.value, 3);
  }
});

test('the steps add up to the answer, from either end', async ({ page }) => {
  await open(page);
  const bad = await page.evaluate(async () => {
    const { SAMPLES, engine, readSteps, nodeName } = window.GraphPlayground;
    const out = [];
    for (const s of SAMPLES) {
      await engine.load(s.graph);
      for (const q of s.queries) for (const start of ['first', 'last']) {
        const r = await engine.query(q.text, { start, maxEvents: 20000 });
        const steps = readSteps(r, q.text, s.graph, nodeName);
        const where = `${s.id}, ${q.title}, ${start}`;
        if (r.eventsCut) out.push(`${where}: cut`);
        if (steps.filter((x) => x.edge !== null).length !== r.edgesTried) out.push(`${where}: relationships`);
        // Every path found while stepping, against the path of every row.
        const found = new Set(steps.filter((x) => x.kind === 'row').map(({ path }) => {
          const [n, e] = [[...path.nodes], [...path.edges]];
          if (r.startedLast) { n.reverse(); e.reverse(); }
          return [...n, ...e].join();
        }));
        if (!r.paths.every((p) => found.has(p.join()))) out.push(`${where}: a row has no matching step`);
        if (!/DISTINCT/.test(q.text) && found.size !== r.rows.length) out.push(`${where}: ${found.size} steps for ${r.rows.length} rows`);
        // The part shown for a fitting node must name that node's own label.
        const wrong = steps.find((x) => x.kind === 'yes' && !q.text.slice(...r.nodeSpans[x.part.index]).includes(`:${s.graph.nodes[x.node].label}`) && q.text.slice(...r.nodeSpans[x.part.index]).includes(':'));
        if (wrong) out.push(`${where}: wrong part at "${wrong.text}"`);
        for (const x of steps) {
          const joined = x.path.edges.every((e, i) => { const g = s.graph.edges[e]; const ends = [x.path.nodes[i], x.path.nodes[i + 1]]; return (g.from === ends[0] && g.to === ends[1]) || (g.to === ends[0] && g.from === ends[1]); });
          if (!joined || x.path.edges.length !== Math.max(x.path.nodes.length - 1, 0) || /undefined|NaN/.test(x.text)) { out.push(`${where}: broken path at "${x.text}"`); break; }
        }
      }
    }
    return out;
  });
  expect(bad).toEqual([]);
});

test('stepping marks the drawing, the pattern and the sentence', async ({ page }) => {
  await open(page);
  await page.click('text=Two people who know the same person');
  await expect(page.locator('#sentence')).toContainText('will start from the first node');
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toHaveText('Look at Ana. Ana fits (a:Person).');
  await expect(page.locator('#patternText .on')).toHaveText('(a:Person)');
  expect(await states(page, 'node')).toEqual(['try']);
  await page.click('#stepOn');
  await expect(page.locator('#patternText .on')).toHaveText('(b:Person)');
  expect([await states(page, 'node'), await states(page, 'edge')]).toEqual([['path', 'try'], ['try']]);
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toContainText('already uses that relationship');
  expect(await states(page, 'edge')).toEqual(['no']);
  await page.click('#nextRow');
  await expect(page.locator('#sentence')).toContainText('The whole pattern fits');
  await expect(page.locator('#counts')).toContainText('1 match found');
  await page.click('#stepBack');
  await expect(page.locator('#counts')).toContainText('0 matches found');
  await page.click('#toStart');
  expect(await states(page, 'node')).toEqual([]);
  await page.selectOption('#speed', '250');
  await page.click('#play');
  await expect(page.locator('#play')).toHaveText('Pause');
  await expect(page.locator('#counts')).toContainText(/Step ([4-9]|\d\d) of/);
  await page.click('#play');
  await expect(page.locator('#play')).toHaveText('Play');
});

test('rows, nodes and relationships can be looked up from either side', async ({ page }) => {
  await open(page);
  await page.click('text=Friends of friends');
  await page.locator('#results tbody tr').first().press('Enter');
  expect([await states(page, 'node'), await states(page, 'edge')]).toEqual([['path', 'path', 'path'], ['path', 'path']]);
  await expect(page.locator('#picked')).toHaveText(/^Ana -KNOWS-> \w+ -KNOWS-> \w+$/);
  const dev = page.locator('#graph [data-node]', { hasText: 'Dev' });
  await dev.scrollIntoViewIfNeeded();
  await dev.locator('.gp-shape').click();
  await expect(page.locator('#picked')).toContainText("name: 'Dev'");
  await expect(page.locator('#picked')).toContainText('in 2 rows of the results');
  await expect(page.locator('#results tr.on')).toHaveCount(2);

  const before = await page.locator('#graph [data-node]').evaluateAll((l) => l.map((e) => e.getAttribute('transform')));
  const box = await dev.locator('.gp-shape').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y - 40, { steps: 4 });
  await page.mouse.up();
  const after = await page.locator('#graph [data-node]').evaluateAll((l) => l.map((e) => e.getAttribute('transform')));
  expect(after.filter((t, i) => t !== before[i])).toHaveLength(1);
});

test('the SQL tab links each part, marks the extra condition, and says when there is no SQL', async ({ page }) => {
  await open(page);
  await page.click('text=Two people who know the same person');
  await page.click('#tabSql');
  await expect(page.locator('#sqlText')).toContainText('JOIN person_knows_person AS r1 ON r1.source_id = a.id');
  await expect(page.locator('#sqlText .gp-once')).toHaveText('r1.id <> r2.id');
  await page.locator('#sqlText [data-part="rel1"]').focus();
  await expect(page.locator('#sqlCypher .on')).toHaveText('<-[:KNOWS]-');
  await expect(page.locator('#sqlTables')).toContainText('CREATE TABLE person_lives_in_city');
  await page.click('.gp-fold summary');
  for (const [button, name, starts] of [['#saveSql', 'social.sql', 'BEGIN;'], ['#saveCypher', 'social.cypher', 'CREATE']]) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
    expect(download.suggestedFilename()).toBe(name);
    expect((await readDownloadText(download)).startsWith(starts)).toBe(true);
  }
  await ask(page, 'MATCH (a)-->(b) RETURN a, b');
  await expect(page.locator('#sqlSummary')).toContainText('has no label');
  await expect(page.locator('#sqlPair')).toBeHidden();
  await page.click('#tabResults');
  expect((await cells(page))[0]).toEqual(['(Ana)', '(Ben)']);
});

test('mistakes are explained and pointed at', async ({ page }) => {
  await open(page);
  await ask(page, 'SELECT * FROM person');
  await expect(page.locator('#queryError')).toContainText('SELECT is SQL');
  await expect(page.locator('#player')).toBeHidden();
  await expect(page.locator('#results tr')).toHaveCount(0);
  await ask(page, "MATCH (a:Person) WHERE a.name != 'Ana' RETURN a");
  await expect(page.locator('#queryError')).toContainText('<>');
  expect(await page.locator('#query').evaluate((t) => t.value.slice(t.selectionStart, t.selectionEnd))).toBe('!=');
  await ask(page, 'MATCH (a:person) RETURN a');
  await expect(page.locator('#queryNotes')).toContainText('This graph has: Person, City');
  await ask(page, 'MATCH (a:City) RETURN a.name AS `<img src=x onerror=alert(1)>`');
  await expect(page.locator('#results th')).toHaveText('<img src=x onerror=alert(1)>');
  await expect(page.locator('#results img')).toHaveCount(0);
});

test('a long query can be canceled, and the page keeps working', async ({ page }) => {
  await open(page);
  // No sample is heavy enough to wait for, so the engine gets a dense graph behind the page's back.
  await page.evaluate(() => {
    const nodes = Array.from({ length: 300 }, () => ({ label: 'N' }));
    const edges = [];
    for (let i = 0; i < 300; i++) for (let j = 0; j < 100; j++) edges.push({ from: i, to: (i * 7 + j * 3) % 300, type: 'E' });
    return window.GraphPlayground.engine.load({ nodes, edges });
  });
  await page.fill('#query', 'MATCH (a)-->(b)-->(c)-->(d)-->(e)-->(f) WHERE f.x = 1 RETURN a');
  await page.click('#run');
  await page.click('#cancel', { timeout: 10000 });
  await expect(page.locator('#queryError')).toHaveText('Canceled.');
  await expect(page.locator('#run')).toBeEnabled();
  await page.selectOption('#sample', 'packages');
  await expect(page.locator('#resultSummary')).toContainText('28 rows');
});

test('works by keyboard, fits a phone in both themes, and asks no other site', async ({ page }) => {
  const others = new Set();
  page.on('request', (r) => { const o = new URL(r.url()).origin; if (/^http/.test(o) && o !== SITE) others.add(o); });
  await open(page);
  await page.fill('#query', 'MATCH (c:City) RETURN c.name');
  await page.locator('#query').press('Control+Enter');
  await expect(page.locator('#resultSummary')).toContainText('3 rows');
  await page.locator('#tabResults').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#paneSql')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#nodeTable tbody tr')).toHaveCount(11);
  await page.locator('#edgeTable tbody tr').first().press('Enter');
  await expect(page.locator('#picked')).toHaveText('Ana KNOWS Ben, since: 2015');
  await page.setViewportSize({ width: 360, height: 800 });
  for (const theme of ['light', 'dark']) {
    await page.click(`[data-theme-toggle="${theme}"]`);
    for (const id of await page.locator('#sample option').evaluateAll((o) => o.map((x) => x.value))) {
      await page.selectOption('#sample', id);
      await expect(page.locator('#starterNotice')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${id} ${theme}`).toBeLessThanOrEqual(0);
    }
  }
  expect([...others].filter((o) => !/fonts\.(googleapis|gstatic)\.com$/.test(o))).toEqual([]);
});

test('away from the site the engine refuses, and the page says so without errors', async ({ page, baseURL }) => {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#banner')).toContainText('tools.jesse-anderson.net only');
  await expect(page.locator('#run')).toBeDisabled();
  await expect(page.locator('#graph [data-node]')).toHaveCount(11);
  // The refusal comes from the engine, not from the page choosing not to ask.
  const r = await page.evaluate(async () => { const { engine, SAMPLES } = window.GraphPlayground; return [await engine.load(SAMPLES[0].graph), await engine.query('MATCH (a) RETURN a')]; });
  for (const x of r) expect(x.error.message).toContain('licensed for one site');
});
