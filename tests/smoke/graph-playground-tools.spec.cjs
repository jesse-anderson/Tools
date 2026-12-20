// Graph Playground (tools/graph-playground.html): the drawing, walking by hand,
// searches, editing, saving and pictures.
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { readDownloadText } = require('./helpers.cjs');
const { open, ask, cells, states } = require('./graph-playground-site.cjs');

const box = (page) => page.locator('#graph').evaluate((s) => s.getAttribute('viewBox').split(' ').map(Number));
const spots = (page) => page.evaluate(() => window.GraphPlayground.view.positions());
const shape = (page, name) => page.locator('#graph [data-node]').filter({ has: page.locator('.gp-node-text', { hasText: new RegExp(`^${name}$`) }) }).locator('.gp-shape');
const center = async (locator) => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
async function drag(page, from, to, steps = 8) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps });
}
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('graphPlayground.graphs.v1')));

test('scrolling zooms about the pointer, and hands the page its scroll back at the limit', async ({ page }) => {
  await open(page);
  await page.locator('#graph').scrollIntoViewIfNeeded();
  const before = await box(page);
  const ana = await center(shape(page, 'Ana'));
  await page.mouse.move(...ana);
  const top = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, -240);
  await expect.poll(async () => (await box(page))[2]).toBeLessThan(before[2] * 0.85);
  const now = await center(shape(page, 'Ana'));
  expect(Math.hypot(now[0] - ana[0], now[1] - ana[1])).toBeLessThan(2);
  expect(await page.evaluate(() => window.scrollY)).toBe(top);
  for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 400);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(top);
  expect((await box(page))[2]).toBeCloseTo(before[2] * 3, 0);
  await page.click('#zoomFit');
  expect((await box(page))[2]).toBeCloseTo(before[2], 0);
});

test('a pinch zooms', async ({ page }) => {
  await open(page);
  const before = await box(page);
  await page.locator('#graph').evaluate((svg) => {
    const b = svg.getBoundingClientRect();
    svg.setPointerCapture = () => {};
    const send = (type, id, dx) => svg.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: b.x + b.width / 2 + dx, clientY: b.y + 20, button: type === 'pointermove' ? -1 : 0, bubbles: true }));
    send('pointerdown', 1, -40); send('pointerdown', 2, 40);
    send('pointermove', 1, -80); send('pointermove', 2, 80);
    send('pointerup', 1, -80); send('pointerup', 2, 80);
  });
  expect((await box(page))[2]).toBeCloseTo(before[2] / 2, 0);
});

test('neighbors follow a dragged node, less when they have more ties, and can be told not to', async ({ page }) => {
  await open(page);
  await page.selectOption('#sample', 'packages');
  await expect(page.locator('#resultSummary')).toContainText('28 rows');
  await page.locator('#graph').scrollIntoViewIfNeeded();
  const index = (name) => page.evaluate((n) => window.GraphPlayground.current().graph.nodes.findIndex((x) => x.props.name === n), name);
  const [leaf, hub] = [await index('wrappy'), await index('once')];
  const move = async (name) => {
    const a = await spots(page);
    const from = await center(shape(page, name));
    await drag(page, from, [from[0] + 60, from[1] + 40]);
    await page.waitForTimeout(500);
    await page.mouse.up();
    const b = await spots(page);
    return b.map((p, i) => Math.hypot(p[0] - a[i][0], p[1] - a[i][1]));
  };
  // wrappy has one tie, to once. once has more.
  const pulledLeaf = await move('once');
  expect(pulledLeaf[leaf]).toBeGreaterThan(pulledLeaf[hub] * 0.5);
  const pulledHub = await move('wrappy');
  expect(pulledHub[hub]).toBeGreaterThan(1);
  expect(pulledHub[hub] / pulledHub[leaf]).toBeLessThan(pulledLeaf[leaf] / pulledLeaf[hub]);
  await page.uncheck('#followOn');
  expect((await move('once')).filter((d) => d > 1)).toHaveLength(1);
});

test('a layout is repeatable, and keeps lines from running behind other nodes', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => window.GraphPlayground.SAMPLES.map((s) => {
    const { layout } = window.GraphPlayground;
    const [a, b] = [layout(s.graph, s.places), layout(s.graph, s.places)];
    let hidden = 0;
    for (const e of s.graph.edges) a.forEach((p, i) => {
      if (i === e.from || i === e.to) return;
      const [q, w] = [a[e.from], a[e.to]];
      const [lx, ly] = [w[0] - q[0], w[1] - q[1]];
      const t = ((p[0] - q[0]) * lx + (p[1] - q[1]) * ly) / (lx * lx + ly * ly || 1);
      if (t > 0 && t < 1 && Math.hypot(p[0] - q[0] - t * lx, p[1] - q[1] - t * ly) < 17) hidden++;
    });
    return { id: s.id, same: JSON.stringify(a) === JSON.stringify(b), hidden };
  }));
  for (const s of r) {
    expect(s.same, s.id).toBe(true);
    expect(s.hidden, s.id).toBe(0);
  }
});

test('searches agree with the engine on every sample, from every node', async ({ page }) => {
  await open(page);
  const bad = await page.evaluate(async () => {
    const { SAMPLES, engine, search, nodeName } = window.GraphPlayground;
    const out = [];
    for (const s of SAMPLES) {
      await engine.load(s.graph);
      const n = s.graph.nodes.length;
      for (const follow of ['out', 'in', 'both']) for (let start = 0; start < n; start += n > 20 ? 5 : 1) {
        for (const kind of ['bfs', 'dfs']) {
          const mine = search(s.graph, { kind, start, follow }, nodeName);
          const theirs = (await engine.walk(kind, start, { follow })).visits;
          if (JSON.stringify(mine.visits.map((v) => [v.node, v.depth, v.via])) !== JSON.stringify(theirs)) out.push(`${s.id} ${kind} ${follow} from ${start}`);
        }
        for (let end = 0; end < n; end += n > 20 ? 7 : 1) {
          const mine = search(s.graph, { kind: 'fewest', start, end, follow }, nodeName).path;
          const theirs = (await engine.walk('fewestHops', start, { end, follow })).path;
          if (JSON.stringify(mine?.edges ?? null) !== JSON.stringify(theirs)) out.push(`${s.id} fewest ${follow} ${start} to ${end}`);
        }
      }
    }
    return out;
  });
  expect(bad).toEqual([]);
});

test('the queue and stack on show are the ones that decide what comes next', async ({ page }) => {
  await open(page);
  const bad = await page.evaluate(() => {
    const { SAMPLES, search, nodeName } = window.GraphPlayground;
    const out = [];
    for (const s of SAMPLES) for (const kind of ['bfs', 'dfs', 'fewest']) {
      const { steps } = search(s.graph, { kind, start: 0, end: s.graph.nodes.length - 1, follow: 'both' }, nodeName);
      steps.forEach((x, i) => {
        if (i && x.at !== null && steps[i - 1].waiting[0] !== x.at) out.push(`${s.id} ${kind} step ${i}`);
        if (/undefined|NaN/.test(x.text)) out.push(x.text);
      });
    }
    return out;
  });
  expect(bad).toEqual([]);

  await page.click('#modeSearch');
  await shape(page, 'Ana').click();
  await page.click('#stepOn');
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toHaveText(/^Take Ana from the front of the queue\. New from here: Ben, Cleo, Harborview\./);
  await expect(page.locator('#frontier li')).toHaveText(['Ben', 'Cleo', 'Harborview']);
  await expect(page.locator('#graph .gp-badge')).toHaveCount(4);
  await page.selectOption('#searchKind', 'dfs');
  await expect(page.locator('#frontierName')).toHaveText('Stack, top first');
  await page.selectOption('#sample', 'transit');
  await page.selectOption('#searchKind', 'fewest');
  await page.selectOption('#searchFollow', 'both');
  await shape(page, 'Airport').click();
  await shape(page, 'Central').click();
  await page.locator('#seek').press('End');
  await expect(page.locator('#sentence')).toContainText('That is the goal: 1 hop, by way of Airport, Central.');
  expect(await states(page, 'edge')).toEqual(['path']);
});

test('a walk becomes a query that finds that walk', async ({ page }) => {
  await open(page);
  const bad = await page.evaluate(async () => {
    const { SAMPLES, engine, toCypher, ways } = window.GraphPlayground;
    let seed = 7;
    const pick = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const out = [];
    for (const s of SAMPLES) {
      await engine.load(s.graph);
      for (let t = 0; t < 40; t++) {
        const trail = { nodes: [pick(s.graph.nodes.length)], edges: [] };
        for (let k = pick(5); k > 0; k--) {
          const open = ways(s.graph, trail.nodes.at(-1)).filter((w) => !trail.edges.includes(w.edge));
          if (!open.length) break;
          const w = open[pick(open.length)];
          trail.nodes.push(w.to);
          trail.edges.push(w.edge);
        }
        for (const pinned of [true, false]) {
          const text = toCypher(s.graph, trail, pinned);
          const r = await engine.query(text, { maxRows: 1000000 });
          const path = [...trail.nodes, ...trail.edges].join();
          if (r.error || (r.stop === 'complete' && !r.paths.flat().some((p) => p.join() === path))) out.push(`${text} ${JSON.stringify(r.error)}`);
        }
      }
    }
    return out;
  });
  expect(bad).toEqual([]);

  // The engine now holds the last sample, so start the page afresh.
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await page.click('#modeWalk');
  await shape(page, 'Ana').click();
  await expect(page.locator('#walkHint')).toContainText('You are at Ana');
  await shape(page, 'Hana').click();
  await expect(page.locator('#walkHint')).toContainText('No relationship joins Ana and Hana');
  await shape(page, 'Ben').click();
  // Ben and Dev know each other, so there are two ways.
  await shape(page, 'Dev').click();
  await expect(page.locator('#walkHint')).toContainText('Several relationships lead to Dev');
  await page.click('#walkWays button:has-text("KNOWS to Dev")');
  await expect(page.locator('#walkTrail')).toHaveText('Ana -KNOWS-> Ben -KNOWS-> Dev');
  await page.check('#walkPin');
  await page.click('#walkUse');
  await expect(page.locator('#modeSteps')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#resultSummary')).toContainText('2 rows');
  expect(await cells(page)).toContainEqual(['Ana', 'Ben', 'Dev']);
});

test('a counted row shows every match behind it, and a walk is stepped along', async ({ page }) => {
  await open(page);
  await page.click('text=Who is known by the most people');
  await expect(page.locator('#resultSummary')).toContainText('8 rows from 12 matches');
  expect((await cells(page))[0]).toEqual(['Ben', '3']);
  await page.locator('#results tbody tr').first().click();
  await expect(page.locator('#picked')).toHaveText('3 matches behind this row.');
  expect([await states(page, 'node'), await states(page, 'edge')]).toEqual([['path', 'path', 'path', 'path'], ['path', 'path', 'path']]);
  await page.locator('#seek').press('End');
  await page.click('#stepBack');
  await ask(page, 'MATCH (a:Person) WHERE a.age > 99 RETURN count(*) AS n');
  expect(await cells(page)).toEqual([['0']]);
  await page.locator('#results tbody tr').first().click();
  await expect(page.locator('#picked')).toContainText('Nothing matched');

  await page.selectOption('#sample', 'workbook');
  await page.click('text=Every typed number behind Margin');
  await expect(page.locator('#resultSummary')).toContainText('5 rows from');
  // The first step covers every cell that is not the one asked for.
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toContainText(/^None of these \d+ nodes can start a match/);
  await page.click('#stepOn');
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toContainText('That is step 1 of the walk along -[:REFERS_TO*]->');
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toContainText('The walk could stop at');
  await page.click('#tabSql');
  await expect(page.locator('#sqlText')).toContainText('WITH RECURSIVE');
  // Two pieces of SQL answer to the one star, which is shown once.
  await expect(page.locator('#sqlCypher')).toHaveText(await page.inputValue('#query'));
  await page.locator('#sqlCypher [data-part="rel0"]').focus();
  await expect(page.locator('#sqlText .on')).toHaveCount(2);
});

test('editing a sample makes a copy, undo works, and it is there after a reload', async ({ page }) => {
  const problems = await open(page);
  await page.click('#modeEdit');
  await shape(page, 'Eli').click();
  await expect(page.locator('#editWhat')).toHaveText('Eli');
  await page.click('#editMore');
  await page.locator('#editProps .gp-key').last().fill('age');
  await page.locator('#editProps .gp-value').last().fill('33');
  await page.keyboard.press('Tab');
  // The cursor stays in the form after the change is applied.
  expect(await page.evaluate(() => document.activeElement.closest('#editForm') !== null)).toBe(true);
  await expect(page.locator('#mineName')).toHaveValue('My social network');
  await expect(page.locator('#sample option:checked')).toHaveText('My social network');
  expect(await page.evaluate(() => window.GraphPlayground.SAMPLES[0].graph.nodes[4].props)).toEqual({ name: 'Eli' });
  await ask(page, 'MATCH (p:Person) WHERE p.age = 33 RETURN p.name');
  expect(await cells(page)).toEqual([['Eli']]);

  await page.click('#modeEdit');
  await shape(page, 'Dev').click();
  await page.click('#editRemove');
  await expect(page.locator('#graph [data-node]')).toHaveCount(10);
  await expect(page.locator('#graphDesc')).toContainText('15 relationships');
  await page.click('#editUndo');
  await expect(page.locator('#graphDesc')).toContainText('11 nodes, 20 relationships');
  await page.click('#editRedo');
  await expect(page.locator('#graph [data-node]')).toHaveCount(10);
  await page.click('#editUndo');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await page.selectOption('#sample', { label: 'My social network' });
  await ask(page, 'MATCH (p:Person) WHERE p.age = 33 RETURN p.name');
  expect(await cells(page)).toEqual([['Eli']]);
  await page.click('#mineDelete');
  expect((await saved(page)).projects).toHaveLength(1);
  await page.click('#mineDelete');
  expect((await saved(page)).projects).toHaveLength(0);
  expect(problems).toEqual([]);
});

test('a graph can be built from nothing, by mouse and by form', async ({ page }) => {
  await open(page);
  await page.click('#mineNew');
  await expect(page.locator('#modeEdit')).toHaveAttribute('aria-selected', 'true');
  await page.locator('#graph').scrollIntoViewIfNeeded();
  const b = await page.locator('#graph').boundingBox();
  await page.mouse.click(b.x + b.width * 0.3, b.y + b.height * 0.4);
  await expect(page.locator('#graph [data-node]')).toHaveCount(1);
  await page.click('#editAdd');
  await expect(page.locator('#graph [data-node]')).toHaveCount(2);
  await page.check('#editConnect');
  await page.locator('#graph').scrollIntoViewIfNeeded();
  const [one, two] = [await center(shape(page, 'Person 1')), await center(shape(page, 'Person 2'))];
  await drag(page, one, two);
  await page.mouse.up();
  await expect(page.locator('#graphDesc')).toContainText('2 nodes, 1 relationship.');
  await expect(page.locator('#editWhat')).toHaveText('Person 1 KNOWS Person 2');
  await page.click('#editTurn');
  await expect(page.locator('#editWhat')).toHaveText('Person 2 KNOWS Person 1');
  await page.uncheck('#editConnect');

  // Names that need quoting, and one that is trying something.
  await shape(page, 'Person 1').click();
  await page.locator('#editName').fill('Odd label');
  await page.locator('#editProps .gp-value').first().fill('<img src=x onerror=alert(1)>');
  await page.keyboard.press('Tab');
  await page.fill('#editType', "it's a type");
  await page.selectOption('#editTo', '0');
  await page.click('#editLinkAdd');
  await expect(page.locator('#graphDesc')).toContainText('2 relationships');
  await page.click('#starters button:has-text("it\'s a type")');
  await expect(page.locator('#resultSummary')).toContainText('1 row');
  expect((await cells(page))[0][0]).toBe('<img src=x onerror=alert(1)>');
  await page.click('#tabSql');
  await expect(page.locator('#sqlText')).toContainText('odd_label');
  expect(await page.locator('main img').count()).toBe(0);
});

test('a graph file opens as it was saved, and a bad one is refused', async ({ page }) => {
  await open(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#mineSave')]);
  expect(download.suggestedFilename()).toBe('social-network.graph.json');
  const text = await readDownloadText(download);
  const before = await page.evaluate(() => window.GraphPlayground.current().graph);
  const upload = (body) => page.setInputFiles('#importFiles', { name: 'g.json', mimeType: 'application/json', buffer: Buffer.from(body) });
  await page.click('#mineOpen');
  await upload(text);
  await expect(page.locator('#mineName')).toHaveValue('Social network');
  expect(await page.evaluate(() => window.GraphPlayground.current().graph)).toEqual(before);
  await page.click('#mineOpen');
  await upload('not json');
  await expect(page.locator('#importProblem')).toContainText('not a graph saved from this page');
  await page.click('#importClose');
  const cleaned = await page.evaluate(() => window.GraphPlayground.cleanState({
    graph: { nodes: [{ label: ' A ', props: { ok: 1, f: { float: 2 }, bad: [1], huge: 1e300, __proto__x: null } }, null], edges: [{ from: 0, to: 9, type: 'X' }, { from: 0, to: 1 }] }, at: [[0, 'x']]
  }));
  expect(cleaned).toEqual({ graph: { nodes: [{ label: 'A', props: { ok: 1, f: { float: 2 } } }, { label: 'Node', props: {} }], edges: [{ from: 0, to: 1, type: 'LINKS', props: {} }] }, at: null });
});

test('pictures carry their own styles and font', async ({ page }) => {
  await open(page);
  const get = async (id) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(id)]); return d; };
  const svg = await get('#saveSvg');
  expect(svg.suggestedFilename()).toBe('social-network.svg');
  const text = await readDownloadText(svg);
  expect(text).toContain('@font-face');
  expect(text).toContain('>Ana</text>');
  expect(text).toMatch(/marker-end="url\(#gp-arrow-plain\)"/);
  expect(text).not.toMatch(/gp-hit|gp-rubber|var\(--/);
  const png = fs.readFileSync(await (await get('#savePng')).path());
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.readUInt32BE(16)).toBeGreaterThan(800);
});

test('graphs are capped, and a relationship can be edited from its table row', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(() => {
    const { cleanState, LIMITS } = window.GraphPlayground;
    const many = cleanState({ graph: { nodes: Array.from({ length: LIMITS.nodes + 50 }, () => ({ label: 'N' })), edges: [] } });
    return [many.graph.nodes.length, LIMITS.nodes];
  });
  expect(r[0]).toBe(r[1]);
  await page.click('#modeEdit');
  await page.click('#tabData');
  await page.locator('#edgeTable tbody tr').first().click();
  await expect(page.locator('#editWhat')).toHaveText('Ana KNOWS Ben');
  await expect(page.locator('#editNameLabel')).toHaveText('Type');
});

test('crowded edge labels are thinned, names are kept, and a highlighted one stays', async ({ page }) => {
  await open(page);
  await page.selectOption('#sample', 'workbook');
  await page.waitForFunction(() => document.querySelectorAll('#graph .gp-edge-text').length > 0);
  await page.evaluate(() => document.fonts.ready);
  const r = await page.evaluate(() => {
    const texts = [...document.querySelectorAll('#graph .gp-edge-text')];
    const rects = texts.map((e) => e.getBoundingClientRect());
    const overlaps = (idx) => { let n = 0; for (let i = 0; i < idx.length; i++) for (let j = i + 1; j < idx.length; j++) { const a = rects[idx[i]], b = rects[idx[j]]; if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) n++; } return n; };
    const shown = texts.map((_, i) => i).filter((i) => texts[i].style.visibility !== 'hidden');
    return {
      total: texts.length,
      shown: shown.length,
      overAll: overlaps(texts.map((_, i) => i)),
      overShown: overlaps(shown),
      namesKept: [...document.querySelectorAll('#graph .gp-node-text')].every((e) => e.style.visibility !== 'hidden')
    };
  });
  expect(r.namesKept).toBe(true);
  expect(r.shown).toBeLessThan(r.total);        // crowding really did hide some
  expect(r.overShown).toBeLessThan(r.overAll);  // and the visible ones overlap far less
  expect(r.overShown).toBeLessThanOrEqual(1);

  // A highlighted relationship keeps its label even where it would otherwise be hidden.
  await ask(page, "MATCH (c:Cell {name: 'Summary!B4'})-[:REFERS_TO]->(i:Cell) RETURN i.name");
  await page.locator('#results tbody tr').first().click();
  const litShown = await page.evaluate(() => {
    const lit = [...document.querySelectorAll('#graph .gp-edge[data-state] .gp-edge-text')];
    return lit.length > 0 && lit.every((e) => e.style.visibility !== 'hidden');
  });
  expect(litShown).toBe(true);
});

test('a new empty graph shows guidance, not a blank canvas', async ({ page }) => {
  await open(page);
  await expect(page.locator('#graph .gp-empty')).toHaveCount(0);   // a sample is not empty
  await page.click('#mineNew');
  await expect(page.locator('#graph .gp-empty')).toHaveText(/This graph is empty/);
  await expect(page.locator('#graphDesc')).toContainText('nothing in it yet');
});

test('a large graph is drawn at once and its layout settles off the main thread', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => typeof window.GraphPlayground.view.reposition)).toBe('function');
  // Count the node elements already drawn when the worker's layout arrives.
  // Reading that from the test instead would race it: the settle lands about
  // 170 ms after the quick placement, which is inside one poll interval, so a
  // snapshot taken from here can already be the settled layout and then never
  // appear to change. Recording it in the page cannot miss the order.
  await page.evaluate(() => {
    window.__settles = 0;
    window.__drawnAtFirstSettle = null;
    const view = window.GraphPlayground.view;
    const real = view.reposition;
    view.reposition = function (...args) {
      window.__settles += 1;
      if (window.__drawnAtFirstSettle === null) {
        window.__drawnAtFirstSettle = document.querySelectorAll('#graph [data-node]').length;
      }
      return real.apply(view, args);
    };
  });
  // A graph past the editable limit is held loose and drawn in part.
  const done = page.evaluate(() => {
    const n = 1500;
    const nodes = Array.from({ length: n }, (_, i) => ({ label: 'N', props: { name: 'n' + i } }));
    const edges = [];
    for (let i = 0; i < n; i++) { edges.push({ from: i, to: (i + 1) % n, type: 'E', props: {} }); if (i % 2) edges.push({ from: i, to: (i * 131) % 60, type: 'H', props: {} }); }
    return window.GraphPlayground.take('big', { graph: { nodes, edges }, at: null });
  });
  // The drawing appears immediately, not after the whole layout is computed.
  await expect(page.locator('#graph [data-node]')).toHaveCount(200);
  await done;
  // The worker returns its real layout and repositions what is already drawn.
  await expect.poll(() => page.evaluate(() => window.__settles), { timeout: 30000 })
    .toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__drawnAtFirstSettle)).toBe(200);
  await expect(page.locator('#graph [data-node]')).toHaveCount(200);
});
