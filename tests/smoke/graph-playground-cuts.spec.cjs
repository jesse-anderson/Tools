// Graph Playground (tools/graph-playground.html): Zachary's karate club sample,
// data-driven algorithm presets, and normalized cut scoring on s-t and global min cuts.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { expectContrastAA } = require('./helpers.cjs');
const { open } = require('./graph-playground-site.cjs');

const ROOT = path.resolve(__dirname, '..', '..');

// Independent cut scorer computed directly from raw graph edges in the spec.
function independentCutScore(edges, sideAIds, sideBIds, { weightProp = null, types = null, orientation = 'UNDIRECTED' } = {}) {
  const setA = new Set(sideAIds);
  const setB = new Set(sideBIds);
  const typeSet = types && types.length ? new Set(types) : null;
  let cutLinks = 0;
  let cutWeight = 0;
  let volumeA = 0;
  let volumeB = 0;
  for (const e of edges) {
    if (e.from === e.to) continue;
    if (typeSet && !typeSet.has(e.type)) continue;
    const w = weightProp ? Number(e.props[weightProp]) : 1;
    const inAFrom = setA.has(e.from);
    const inBFrom = setB.has(e.from);
    const inATo = setA.has(e.to);
    const inBTo = setB.has(e.to);
    if ((!inAFrom && !inBFrom) || (!inATo && !inBTo)) continue;
    if (orientation === 'UNDIRECTED') {
      if (inAFrom) volumeA += w; else volumeB += w;
      if (inATo) volumeA += w; else volumeB += w;
      if (inAFrom !== inATo) {
        cutLinks++;
        cutWeight += w;
      }
    } else if (orientation === 'NATURAL') {
      if (inAFrom && inBTo) {
        cutLinks++;
        cutWeight += w;
      }
    } else if (orientation === 'REVERSE') {
      if (inATo && inBFrom) {
        cutLinks++;
        cutWeight += w;
      }
    }
  }
  const ncut = orientation === 'UNDIRECTED' && volumeA > 0 && volumeB > 0
    ? cutWeight / volumeA + cutWeight / volumeB
    : null;
  return { cutLinks, cutWeight, volumeA, volumeB, ncut };
}

async function seekTo(page, sliderVal) {
  await page.locator('#seek').evaluate((el, v) => {
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, sliderVal);
}

test('Karate club sample structure, attribution, and starter query notices match the engine', async ({ page }) => {
  const problems = await open(page);

  // Source appears in both the page's HTML license comment and the View Licenses dialog.
  const html = fs.readFileSync(path.join(ROOT, 'tools', 'graph-playground.html'), 'utf8');
  expect(html).toContain('W. W. Zachary');
  expect(html).toContain('10.1086/jar.33.4.3629752');

  await page.click('#viewLicenses');
  await expect(page.locator('#licenseDialog')).toContainText('W. W. Zachary');
  await expect(page.locator('#licenseDialog')).toContainText('Journal of Anthropological Research 33(4), 1977');
  await expect(page.locator('#licenseDialog a[href="https://doi.org/10.1086/jar.33.4.3629752"]')).toBeVisible();
  await page.click('#closeLicenses');

  // Check graph structure against the shared karate module.
  const check = await page.evaluate(async () => {
    const { KARATE_EDGE_PAIRS, KARATE_PUBLISHED_SPLIT } = await import('/js/algo_viz_common/karate.js');
    const { SAMPLES, engine } = window.GraphPlayground;
    const s = SAMPLES.find((x) => x.id === 'karate');
    await engine.load(s.graph);
    const rowsByTitle = {};
    for (const q of s.queries) {
      const r = await engine.query(q.text);
      rowsByTitle[q.title] = { rows: r.rows, notice: q.notice, error: r.error ?? null };
    }
    const deg = Array(34).fill(0);
    const nbr12 = [];
    for (const e of s.graph.edges) {
      deg[e.from]++;
      deg[e.to]++;
      if (e.from === 11) nbr12.push(e.to + 1);
      if (e.to === 11) nbr12.push(e.from + 1);
    }
    return {
      name: s.name,
      about: s.about,
      nodeCount: s.graph.nodes.length,
      edgeCount: s.graph.edges.length,
      allMember: s.graph.nodes.every((n) => n.label === 'Member'),
      namesMatch: s.graph.nodes.every((n, i) => n.props.name === String(i + 1)),
      sidesMatch: s.graph.nodes.every((n, i) => n.props.side === (KARATE_PUBLISHED_SPLIT[i] === 0 ? 'Mr. Hi' : 'Officer')),
      allTie: s.graph.edges.every((e) => e.type === 'TIE'),
      allLowToHigh: s.graph.edges.every((e) => e.from < e.to),
      noWeights: s.graph.edges.every((e) => Object.keys(e.props ?? {}).length === 0),
      edgePairsMatch: s.graph.edges.length === KARATE_EDGE_PAIRS.length
        && s.graph.edges.every((e, i) => e.from === Math.min(KARATE_EDGE_PAIRS[i][0], KARATE_EDGE_PAIRS[i][1])
          && e.to === Math.max(KARATE_EDGE_PAIRS[i][0], KARATE_EDGE_PAIRS[i][1])),
      deg1Nodes: deg.map((d, i) => (d === 1 ? i + 1 : null)).filter(Boolean),
      nbr12,
      queryCount: s.queries.length,
      rowsByTitle
    };
  });

  expect(check.name).toBe('Karate club');
  expect(check.about.toLowerCase()).toContain('direction carries no meaning');
  expect(check.nodeCount).toBe(34);
  expect(check.edgeCount).toBe(78);
  expect(check.allMember).toBe(true);
  expect(check.namesMatch).toBe(true);
  expect(check.sidesMatch).toBe(true);
  expect(check.allTie).toBe(true);
  expect(check.allLowToHigh).toBe(true);
  expect(check.noWeights).toBe(true);
  expect(check.edgePairsMatch).toBe(true);
  expect(check.deg1Nodes).toEqual([12]);
  expect(check.nbr12).toEqual([1]);
  expect(check.queryCount).toBeGreaterThanOrEqual(4);
  expect(check.queryCount).toBeLessThanOrEqual(6);

  // Every starter notice is verified against the engine's own rows.
  const q = check.rowsByTitle;
  for (const [title, entry] of Object.entries(q)) {
    expect(entry.error, title).toBeNull();
    expect(entry.notice.length, title).toBeGreaterThan(10);
  }
  expect(q['Most connected members'].rows.slice(0, 2)).toEqual([['34', 'Officer', 17], ['1', 'Mr. Hi', 16]]);
  expect(q['Ties across the split'].rows).toHaveLength(11);
  expect(q['Members tied to both leaders'].rows).toEqual([
    ['14', 'Mr. Hi'],
    ['20', 'Mr. Hi'],
    ['32', 'Officer'],
    ['9', 'Mr. Hi']
  ]);
  const m9 = q["Member 9's ties"].rows;
  expect(m9.filter((r) => r[1] === 'Officer')).toHaveLength(3);
  expect(m9.filter((r) => r[1] === 'Mr. Hi')).toHaveLength(2);
  expect(q['Least connected members'].rows[0]).toEqual(['12', 'Mr. Hi', 1]);
  expect(q['Least connected members'].rows.slice(1).every((r) => r[2] >= 2)).toBe(true);

  // Open the sample in the UI and confirm the first starter notice renders cleanly.
  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#starterNotice')).toBeVisible();
  await expect(page.locator('#starterNotice')).toContainText('Member 34');
  expect(problems).toEqual([]);
});

test('Karate club preset leaves only Run to press, preserves hand choices, leaves other samples unchanged, and restores on reopen', async ({ page }) => {
  const problems = await open(page);

  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await expect(page.locator('#algoBody')).toBeVisible();

  // Preset is pre-populated and ready: s-t min cut, 1 -> 34, UNDIRECTED, weight 1, no farthest-node override.
  await expect(page.locator('#algoPick')).toHaveValue('gds.minCut.st.stream');
  await expect(page.locator('#algoSource')).toHaveValue('0');
  await expect(page.locator('#algoTarget')).toHaveValue('33');
  await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');
  await expect(page.locator('#algoUnitWeight')).toBeChecked();
  await expect(page.locator('#algoTargetHint')).toBeHidden();
  await expect(page.locator('#algoRun')).toBeEnabled();
  await expect(page.locator('#algoCypher')).toContainText("orientation: 'UNDIRECTED'");
  await expect(page.locator('#algoCypher')).toContainText('sourceNode: 0');
  await expect(page.locator('#algoCypher')).toContainText('targetNode: 33');

  // Switching to other algorithms keeps 1, 34, and UNDIRECTED where supported.
  await page.selectOption('#algoPick', 'gds.shortestPath.dijkstra.stream');
  await expect(page.locator('#algoSource')).toHaveValue('0');
  await expect(page.locator('#algoTarget')).toHaveValue('33');
  await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');
  await expect(page.locator('#algoTargetHint')).toBeHidden();

  await page.selectOption('#algoPick', 'gds.shortestPath.bfs.stream');
  await expect(page.locator('#algoSource')).toHaveValue('0');
  await expect(page.locator('#algoTarget')).toHaveValue('33');
  await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');

  // SCC does not support UNDIRECTED; falls back to NATURAL, then PageRank restores UNDIRECTED.
  await page.selectOption('#algoPick', 'gds.scc.stream');
  await expect(page.locator('#algoOrient')).toHaveValue('NATURAL');
  await page.selectOption('#algoPick', 'gds.pageRank.stream');
  await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');

  // Reader's hand choices win across algorithm and tab switches until the graph changes.
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await page.selectOption('#algoSource', '2');
  await page.selectOption('#algoTarget', '5');
  await page.selectOption('#algoOrient', 'NATURAL');
  await page.selectOption('#algoPick', 'gds.shortestPath.dijkstra.stream');
  await expect(page.locator('#algoSource')).toHaveValue('2');
  await expect(page.locator('#algoTarget')).toHaveValue('5');
  await expect(page.locator('#algoOrient')).toHaveValue('NATURAL');

  await page.click('#modeSteps');
  await page.click('#modeAlgo');
  await expect(page.locator('#algoPick')).toHaveValue('gds.shortestPath.dijkstra.stream');
  await expect(page.locator('#algoSource')).toHaveValue('2');
  await expect(page.locator('#algoTarget')).toHaveValue('5');
  await expect(page.locator('#algoOrient')).toHaveValue('NATURAL');

  // Other samples behave identically to before: transit resets to NATURAL, uses farthest-node search and 'minutes'.
  await page.selectOption('#sample', 'transit');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.selectOption('#algoPick', 'gds.shortestPath.dijkstra.stream');
  await expect(page.locator('#algoOrient')).toHaveValue('NATURAL');
  await expect(page.locator('#algoSource')).toHaveValue('0');
  await expect(page.locator('#algoTargetHint')).toBeVisible();
  await expect(page.locator('#algoUnitWeight')).not.toBeChecked();
  await expect(page.locator('#algoWeightProp')).toHaveValue('minutes');

  // Reopening Karate club restores the preset in full.
  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await expect(page.locator('#algoPick')).toHaveValue('gds.minCut.st.stream');
  await expect(page.locator('#algoSource')).toHaveValue('0');
  await expect(page.locator('#algoTarget')).toHaveValue('33');
  await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');
  await expect(page.locator('#algoUnitWeight')).toBeChecked();
  await expect(page.locator('#algoTargetHint')).toBeHidden();

  // Editing Karate club creates a copy that does not force the preset.
  await page.click('#modeEdit');
  await page.click('#editAdd');
  await expect(page.locator('#mineName')).toHaveValue('My karate club');
  await page.click('#modeAlgo');
  await expect(page.locator('#algoOrient')).toHaveValue('NATURAL');
  await expect(page.locator('#algoSource')).toHaveValue('0');

  expect(problems).toEqual([]);
});

test('Karate club s-t and global min cuts match independent calculations and show scores only on result and finished cut step', async ({ page }) => {
  const problems = await open(page);

  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');

  // Press ONLY Run for the preset s-t minimum cut (1 to 34, UNDIRECTED, weight 1).
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeHidden();

  // Read the engine's actual cut sides and verify independently from raw edges.
  const stData = await page.evaluate(async () => {
    const { engine, current, scoreAlgoCut } = window.GraphPlayground;
    const g = current().graph;
    const r = await engine.query(document.querySelector('#query').value);
    const cut = r.trace.steps.find((s) => s.kind === 'cut');
    return {
      edges: g.edges,
      sideA: cut.sideA,
      sideB: cut.sideB,
      cutValue: cut.cutValue,
      cutEdges: cut.cutEdges,
      moduleScore: scoreAlgoCut(r, g)
    };
  });

  const stExpected = independentCutScore(stData.edges, stData.sideA, stData.sideB);
  expect(stData.cutValue).toBe(10);
  expect(stExpected.cutLinks).toBe(10);
  expect(stExpected.cutWeight).toBe(10);
  expect(stExpected.volumeA + stExpected.volumeB).toBe(156);
  // Dinic returns the closest-to-source minimum cut (15 vs 19: volumes 66 and 90, ncut 0.2626).
  expect(stData.sideA.map((i) => i + 1)).toEqual([1, 2, 4, 5, 6, 7, 8, 11, 12, 13, 14, 17, 18, 20, 22]);
  expect(stExpected.volumeA).toBe(66);
  expect(stExpected.volumeB).toBe(90);
  expect(stExpected.ncut).toBeCloseTo(10 / 66 + 10 / 90, 6);
  expect(stData.moduleScore.ncut).toBeCloseTo(stExpected.ncut, 9);

  // Check what is shown on the page in Results (#algoCutScore) and Result view (#stepCutScore).
  const expectedStFormula = `10/${stExpected.volumeA} + 10/${stExpected.volumeB} = ${stExpected.ncut.toFixed(4)}`;
  for (const loc of [page.locator('#algoCutScore'), page.locator('#stepCutScore')]) {
    await expect(loc).toBeVisible();
    await expect(loc).toContainText('Links cut: 10');
    await expect(loc).toContainText(`Source side ${stExpected.volumeA}`);
    await expect(loc).toContainText(`Target side ${stExpected.volumeB}`);
    await expect(loc).toContainText(expectedStFormula);
    await expect(loc).toContainText('few links cut and neither side tiny');
    await expect(loc).not.toContainText('Cut weight');
  }

  // Earlier steps hide #stepCutScore; the finished cut step shows it again.
  const stMax = Number(await page.locator('#seek').getAttribute('max'));
  expect(stMax).toBeGreaterThan(2);
  await seekTo(page, 1);
  await expect(page.locator('#stepCutScore')).toBeHidden();
  await seekTo(page, stMax - 1);
  await expect(page.locator('#stepCutScore')).toBeHidden();
  await seekTo(page, stMax);
  await expect(page.locator('#stepCutScore')).toBeVisible();
  await expect(page.locator('#stepCutScore')).toContainText(expectedStFormula);

  // Running 34 -> 1 produces the tied 17-vs-17 minimum cut (volumes 78 and 78, ncut 0.256410).
  await page.selectOption('#algoSource', '33');
  await page.selectOption('#algoTarget', '0');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const revSides = await page.evaluate(async () => {
    const { engine, current } = window.GraphPlayground;
    const r = await engine.query(document.querySelector('#query').value);
    const cut = r.trace.steps.find((s) => s.kind === 'cut');
    return { edges: current().graph.edges, sideA: cut.sideA, sideB: cut.sideB, cutValue: cut.cutValue };
  });
  const revExpected = independentCutScore(revSides.edges, revSides.sideA, revSides.sideB);
  expect(revSides.cutValue).toBe(10);
  expect(revSides.sideB.map((i) => i + 1)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 17, 18, 20, 22]);
  expect(revExpected.volumeA).toBe(78);
  expect(revExpected.volumeB).toBe(78);
  expect(revExpected.ncut).toBeCloseTo(0.256410, 6);
  await expect(page.locator('#algoCutScore')).toContainText('10/78 + 10/78 = 0.2564');

  // Global minimum cut (Stoer-Wagner): value 1, 1 link, volumes 1 and 155, ncut 1.0065 (1.006452).
  await page.selectOption('#algoPick', 'gds.minCut.stoerWagner.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeHidden();

  const swData = await page.evaluate(async () => {
    const { engine, current, scoreAlgoCut } = window.GraphPlayground;
    const g = current().graph;
    const r = await engine.query(document.querySelector('#query').value);
    const cut = r.trace.steps.find((s) => s.kind === 'cut');
    return { edges: g.edges, sideA: cut.sideA, sideB: cut.sideB, cutValue: cut.cutValue, moduleScore: scoreAlgoCut(r, g) };
  });
  const swExpected = independentCutScore(swData.edges, swData.sideA, swData.sideB);
  expect(swData.cutValue).toBe(1);
  expect(swExpected.cutLinks).toBe(1);
  expect(swExpected.volumeA + swExpected.volumeB).toBe(156);
  expect([swExpected.volumeA, swExpected.volumeB].sort((a, b) => a - b)).toEqual([1, 155]);
  expect(swExpected.ncut).toBeCloseTo(1.006452, 6);
  expect(swData.moduleScore.ncut).toBeCloseTo(swExpected.ncut, 9);
  expect(swData.sideA.length === 1 || swData.sideB.length === 1).toBe(true);

  const swFormula = `1/${swExpected.volumeA} + 1/${swExpected.volumeB} = ${swExpected.ncut.toFixed(4)}`;
  await expect(page.locator('#algoCutScore')).toContainText('Links cut: 1');
  await expect(page.locator('#algoCutScore')).toContainText(swFormula);
  await expect(page.locator('#stepCutScore')).toBeVisible();
  await expect(page.locator('#stepCutScore')).toContainText(swFormula);

  // Earlier Stoer-Wagner steps hide #stepCutScore; final cut step shows it.
  const swMax = Number(await page.locator('#seek').getAttribute('max'));
  await seekTo(page, 1);
  await expect(page.locator('#stepCutScore')).toBeHidden();
  await seekTo(page, swMax - 1);
  await expect(page.locator('#stepCutScore')).toBeHidden();
  await seekTo(page, swMax);
  await expect(page.locator('#stepCutScore')).toBeVisible();
  await expect(page.locator('#stepCutScore')).toContainText(swFormula);

  expect(problems).toEqual([]);
});

test('weighted scores on transit and water match raw-edge calculations, and directed cuts guide the reader', async ({ page }) => {
  const problems = await open(page);

  await page.click('#modeAlgo');

  // 1. Transit sample with minutes weight (Stoer-Wagner & undirected s-t min cut).
  await page.selectOption('#sample', 'transit');
  await expect(page.locator('#resultSummary')).toContainText('rows');

  for (const proc of ['gds.minCut.stoerWagner.stream', 'gds.minCut.st.stream']) {
    await page.selectOption('#algoPick', proc);
    if (proc === 'gds.minCut.st.stream') await page.selectOption('#algoOrient', 'UNDIRECTED');
    await page.uncheck('#algoUnitWeight');
    await page.fill('#algoWeightProp', 'minutes');
    await page.click('#algoRun');
    await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });

    const data = await page.evaluate(async () => {
      const { engine, current } = window.GraphPlayground;
      const g = current().graph;
      const r = await engine.query(document.querySelector('#query').value);
      const cut = r.trace.steps.find((s) => s.kind === 'cut');
      return { edges: g.edges, sideA: cut.sideA, sideB: cut.sideB };
    });
    const exp = independentCutScore(data.edges, data.sideA, data.sideB, { weightProp: 'minutes' });
    const formula = `${exp.cutWeight}/${exp.volumeA} + ${exp.cutWeight}/${exp.volumeB} = ${exp.ncut.toFixed(4)}`;

    await expect(page.locator('#algoCutScore'), `transit ${proc}`).toContainText(`Links cut: ${exp.cutLinks}`);
    await expect(page.locator('#algoCutScore'), `transit ${proc}`).toContainText(`Cut weight: ${exp.cutWeight} (minutes)`);
    await expect(page.locator('#algoCutScore'), `transit ${proc}`).toContainText(formula);
    await expect(page.locator('#stepCutScore'), `transit ${proc}`).toContainText(formula);
  }

  // 2. Water sample with capacity weight: Stoer-Wagner (UNDIRECTED), s-t UNDIRECTED, s-t NATURAL, and s-t REVERSE.
  await page.selectOption('#sample', 'water');
  await expect(page.locator('#resultSummary')).toContainText('rows');

  for (const [proc, orient, src, dst] of [
    ['gds.minCut.stoerWagner.stream', 'UNDIRECTED', null, null],
    ['gds.minCut.st.stream', 'UNDIRECTED', '0', '7'],
    ['gds.minCut.st.stream', 'NATURAL', '0', '7'],
    ['gds.minCut.st.stream', 'REVERSE', '7', '0']
  ]) {
    await page.selectOption('#algoPick', proc);
    if (proc === 'gds.minCut.st.stream') {
      await page.selectOption('#algoOrient', orient);
      await page.selectOption('#algoSource', src);
      await page.selectOption('#algoTarget', dst);
    }
    await expect(page.locator('#algoUnitWeight')).not.toBeChecked();
    await expect(page.locator('#algoWeightProp')).toHaveValue('capacity');
    await page.click('#algoRun');
    await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });

    const data = await page.evaluate(async () => {
      const { engine, current } = window.GraphPlayground;
      const g = current().graph;
      const r = await engine.query(document.querySelector('#query').value);
      const cut = r.trace.steps.find((s) => s.kind === 'cut');
      return { edges: g.edges, sideA: cut.sideA, sideB: cut.sideB, cutValue: cut.cutValue };
    });
    const exp = independentCutScore(data.edges, data.sideA, data.sideB, { weightProp: 'capacity', orientation: orient });
    expect(data.cutValue, `water ${proc} ${orient}`).toBe(exp.cutWeight);

    await expect(page.locator('#algoCutScore'), `water ${proc} ${orient}`).toContainText(`Links cut: ${exp.cutLinks}`);
    await expect(page.locator('#algoCutScore'), `water ${proc} ${orient}`).toContainText(`Cut weight: ${exp.cutWeight} (capacity)`);
    if (orient === 'UNDIRECTED') {
      const formula = `${exp.cutWeight}/${exp.volumeA} + ${exp.cutWeight}/${exp.volumeB} = ${exp.ncut.toFixed(4)}`;
      await expect(page.locator('#algoCutScore'), `water ${proc} ${orient}`).toContainText(formula);
    } else {
      await expect(page.locator('#algoCutScore'), `water ${proc} ${orient}`).toContainText('Ignoring direction');
      await expect(page.locator('#algoCutScore'), `water ${proc} ${orient}`).not.toContainText('Volumes:');
      await expect(page.locator('#stepCutScore'), `water ${proc} ${orient}`).toContainText('Ignoring direction');
      const maxStep = Number(await page.locator('#seek').getAttribute('max'));
      if (maxStep > 1) {
        await seekTo(page, 1);
        await expect(page.locator('#stepCutScore')).toBeHidden();
        await seekTo(page, maxStep);
        await expect(page.locator('#stepCutScore')).toBeVisible();
        await expect(page.locator('#stepCutScore')).toContainText('Ignoring direction');
      }
    }
  }

  expect(problems).toEqual([]);
});

test('parallel links, self-loops, relationship-type filters, and zero-volume sides score accurately on the page', async ({ page }) => {
  const problems = await open(page);

  // Graph with parallel MAIN links (3 + 5 = 8) between A and B, a BACKUP link (10) between A and C,
  // a MAIN link (20) between B and C, a heavy self-loop (99) on A, and an isolated node D.
  const customGraph = {
    nodes: ['A', 'B', 'C', 'D'].map((name) => ({ label: 'Hub', props: { name } })),
    edges: [
      { from: 0, to: 1, type: 'MAIN', props: { cap: 3 } },
      { from: 0, to: 1, type: 'MAIN', props: { cap: 5 } },
      { from: 1, to: 2, type: 'MAIN', props: { cap: 20 } },
      { from: 0, to: 2, type: 'BACKUP', props: { cap: 10 } },
      { from: 0, to: 0, type: 'MAIN', props: { cap: 99 } }
    ]
  };

  await page.evaluate(async (g) => {
    await window.GraphPlayground.take('Parallel filter test', { graph: g, at: null });
  }, customGraph);

  await page.click('#modeAlgo');
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await page.selectOption('#algoOrient', 'UNDIRECTED');
  await page.uncheck('#algoUnitWeight');
  await page.fill('#algoWeightProp', 'cap');

  // 1. Filter to MAIN only (drops BACKUP link A-C): s-t cut A -> C cuts both parallel MAIN links (3 + 5 = 8).
  // Self-loop on A (99) is skipped, so vol(A) = 8, vol(B,C) = 8 + 2*20 = 48, ncut = 8/8 + 8/48 = 1.1667.
  await page.locator('#algoScopeFold summary').click();
  await page.locator('#algoTypes input[value="MAIN"]').check();
  await page.selectOption('#algoSource', '0');
  await page.selectOption('#algoTarget', '2');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });

  const parExpected = independentCutScore(customGraph.edges, [0], [1, 2, 3], { weightProp: 'cap', types: ['MAIN'] });
  expect(parExpected.cutLinks).toBe(2);
  expect(parExpected.cutWeight).toBe(8);
  expect(parExpected.volumeA).toBe(8);
  expect(parExpected.volumeB).toBe(48);
  const parFormula = `8/8 + 8/48 = ${parExpected.ncut.toFixed(4)}`;
  await expect(page.locator('#algoCutScore')).toContainText('Links cut: 2');
  await expect(page.locator('#algoCutScore')).toContainText('Cut weight: 8 (cap)');
  await expect(page.locator('#algoCutScore')).toContainText('Source side 8, Target side 48');
  await expect(page.locator('#algoCutScore')).toContainText(parFormula);
  await expect(page.locator('#stepCutScore')).toContainText(parFormula);

  // 2. Uncheck MAIN filter (now includes BACKUP 10): A -> C cuts 3 links (3 + 5 + 10 = 18).
  // vol(A) = 18, vol(B,C) = 18 + 2*20 = 58, ncut = 18/18 + 18/58 = 1.3103.
  await page.locator('#algoTypes input[value="MAIN"]').uncheck();
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const bothExpected = independentCutScore(customGraph.edges, [0], [1, 2, 3], { weightProp: 'cap' });
  expect(bothExpected.cutLinks).toBe(3);
  expect(bothExpected.cutWeight).toBe(18);
  await expect(page.locator('#algoCutScore')).toContainText('Links cut: 3');
  await expect(page.locator('#algoCutScore')).toContainText('Cut weight: 18 (cap)');
  await expect(page.locator('#algoCutScore')).toContainText(`18/18 + 18/58 = ${bothExpected.ncut.toFixed(4)}`);

  // 3. Isolated node D (index 3) as source -> D has 0 volume -> normalized cut is undefined.
  await page.selectOption('#algoSource', '3');
  await page.selectOption('#algoTarget', '2');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#algoCutScore')).toContainText('Links cut: 0');
  await expect(page.locator('#algoCutScore')).toContainText('Source side 0');
  await expect(page.locator('#algoCutScore')).toContainText('undefined');
  await expect(page.locator('#stepCutScore')).toContainText('undefined');

  // 4. Global min cut on graph with isolated node D also has 0 volume -> undefined.
  await page.selectOption('#algoPick', 'gds.minCut.stoerWagner.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#algoCutScore')).toContainText('undefined');

  expect(problems).toEqual([]);
});

test('Karate club cut scores pass WCAG AA contrast and have no sideways overflow at 1280 and 390 px in both themes', async ({ page }) => {
  const problems = await open(page);

  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#algoCutScore')).toBeVisible();
  await expect(page.locator('#stepCutScore')).toBeVisible();

  await expectContrastAA(page, [
    '#algoCutScore span',
    '#algoCutScore p',
    '#stepCutScore span',
    '#stepCutScore p',
    '#algoResultMeta span',
    '#sentence',
    '#counts',
    '#legend span'
  ].join(', '));

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ['light', 'dark']) {
      await page.click(`[data-theme-toggle="${theme}"]`);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
        `karate ${width}px ${theme}`
      ).toBeLessThanOrEqual(0);
    }
  }

  expect(problems).toEqual([]);
});
