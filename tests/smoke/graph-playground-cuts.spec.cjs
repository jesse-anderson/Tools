// Graph Playground (tools/graph-playground.html): Zachary's karate club sample,
// data-driven algorithm presets, and normalized cut scoring on s-t and global min cuts.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { expectContrastAA, readDownloadText } = require('./helpers.cjs');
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
    const { KARATE_STRENGTHS } = await import('/js/algo_viz_common/karate-strengths.js');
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
      strengthsMatch: s.graph.edges.every((e, i) => Object.keys(e.props).join() === 'strength' && e.props.strength === KARATE_STRENGTHS[i]),
      strengthSum: KARATE_STRENGTHS.reduce((a, b) => a + b, 0),
      strengthAtMember: s.graph.edges.reduce((sum, e) => { sum[e.from] += e.props.strength; sum[e.to] += e.props.strength; return sum; }, Array(34).fill(0)),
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
  expect(check.strengthsMatch).toBe(true);
  // From networkx: 231 in all, and only these four members cost 3 to cut off alone.
  expect(check.strengthSum).toBe(231);
  expect(Math.min(...check.strengthAtMember)).toBe(3);
  expect(check.strengthAtMember.flatMap((w, i) => (w === 3 ? [i + 1] : []))).toEqual([10, 12, 18, 19]);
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

  expect(q['Strongest friendships'].rows[0]).toEqual(['26', '32', 7]);
  expect(q['Strongest friendships'].rows).toHaveLength(9);
  expect(q['Strongest friendships'].rows.slice(1).every((r) => r[2] < 7)).toBe(true);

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

  // Leaving a preset graph (karate) for transit or water resets orientation to default.
  await page.selectOption('#sample', 'transit');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.selectOption('#algoPick', 'gds.shortestPath.dijkstra.stream');
  await expect(page.locator('#algoOrient')).toHaveValue('NATURAL');
  await expect(page.locator('#algoSource')).toHaveValue('0');
  await expect(page.locator('#algoTargetHint')).toBeVisible();
  await expect(page.locator('#algoUnitWeight')).not.toBeChecked();
  await expect(page.locator('#algoWeightProp')).toHaveValue('minutes');

  // Non-preset graphs keep the reader's chosen direction across graph switches (transit -> water).
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await page.selectOption('#algoOrient', 'UNDIRECTED');
  await page.selectOption('#sample', 'water');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');

  // Reopening Karate club restores the preset in full, and leaving Karate for water resets to NATURAL.
  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await expect(page.locator('#algoPick')).toHaveValue('gds.minCut.st.stream');
  await expect(page.locator('#algoSource')).toHaveValue('0');
  await expect(page.locator('#algoTarget')).toHaveValue('33');
  await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');
  await expect(page.locator('#algoUnitWeight')).toBeChecked();
  await expect(page.locator('#algoTargetHint')).toBeHidden();

  await page.selectOption('#sample', 'water');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await expect(page.locator('#algoOrient')).toHaveValue('NATURAL');

  // Reopen Karate again before editing.
  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await expect(page.locator('#algoPick')).toHaveValue('gds.minCut.st.stream');
  await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');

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
      await expect(page.locator('#algoCutScore'), `water ${proc} ${orient}`).toContainText('few links cut and neither side tiny');
    } else {
      const dirMsg = 'Normalized cut needs links without direction. Choose "Ignoring direction" to see it.';
      await expect(page.locator('#algoCutScore'), `water ${proc} ${orient}`).toContainText(dirMsg);
      await expect(page.locator('#algoCutScore'), `water ${proc} ${orient}`).not.toContainText('Volumes:');
      await expect(page.locator('#algoCutScore'), `water ${proc} ${orient}`).not.toContainText('few links cut and neither side tiny');
      await expect(page.locator('#stepCutScore'), `water ${proc} ${orient}`).toContainText(dirMsg);
      await expect(page.locator('#stepCutScore'), `water ${proc} ${orient}`).not.toContainText('few links cut and neither side tiny');
      const maxStep = Number(await page.locator('#seek').getAttribute('max'));
      if (maxStep > 1) {
        await seekTo(page, 1);
        await expect(page.locator('#stepCutScore')).toBeHidden();
        await seekTo(page, maxStep);
        await expect(page.locator('#stepCutScore')).toBeVisible();
        await expect(page.locator('#stepCutScore')).toContainText(dirMsg);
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

test('s-t cut residual search steps match independent replay across karate, water, transit, undo-only, closed, omitted, and early stop', async ({ page }) => {
  const problems = await open(page);

  const check = await page.evaluate(async () => {
    const { engine, SAMPLES, readAlgoSteps, nodeName } = window.GraphPlayground;
    const by = (id) => SAMPLES.find((s) => s.id === id);
    const failures = [];
    let sawUndoOnly = false;
    let sawClosed = false;
    let karateSummary = null;

    // Independently replay residual room on every link from raw edges + augment steps alone.
    function verifyRun(label, graph, res, orientation, weightProp) {
      const built = readAlgoSteps(res, graph, nodeName);
      const who = (i) => nodeName(graph.nodes[i]);
      const rawSteps = res.trace.steps;
      if (built.steps.length !== rawSteps.length) {
        failures.push(`${label}: built steps ${built.steps.length} vs trace ${rawSteps.length}`);
        return null;
      }

      // Track net flow per edge id: positive = along stored (from -> to), negative = (to -> from).
      const netEdge = new Float64Array(graph.edges.length);
      const capEdge = graph.edges.map((e) => (weightProp ? Number(e.props[weightProp]) : 1));
      const eps = 1e-9;

      // Also track aggregated pair flow/capacity for verifying final flow labels.
      const twoWay = orientation === 'UNDIRECTED';
      const pairKey = (e) => (twoWay ? [Math.min(e.from, e.to), Math.max(e.from, e.to)] : [e.from, e.to]).join();
      const pairMap = new Map();
      graph.edges.forEach((e, idx) => {
        if (e.from === e.to) return;
        const k = pairKey(e);
        if (!pairMap.has(k)) pairMap.set(k, { cap: capEdge[idx], net: 0, first: idx });
        else pairMap.get(k).cap += capEdge[idx];
      });

      const fmt = (v) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(5))));
      const reached = new Set();
      const searchOrder = [];
      let augmentCount = 0;
      let searchIdx = 0;

      for (let i = 0; i < rawSteps.length; i++) {
        const raw = rawSteps[i];
        const step = built.steps[i];

        if (raw.kind === 'augment') {
          augmentCount++;
          if (step.cutScore) failures.push(`${label} #${i}: augment must not carry cutScore`);
          for (let k = 0; k < raw.edges.length; k++) {
            const eId = raw.edges[k];
            const e = graph.edges[eId];
            const u = raw.nodes[k];
            const v = raw.nodes[k + 1];
            const alongStored = (u === e.from && v === e.to);
            netEdge[eId] += alongStored ? raw.flow : -raw.flow;
            if (Math.abs(netEdge[eId]) <= raw.flow * eps) netEdge[eId] = 0;

            const p = pairMap.get(pairKey(e));
            const forward = twoWay ? u < v : !(raw.undone?.[k] > 0);
            p.net += forward ? raw.flow : -raw.flow;
            if (Math.abs(p.net) <= raw.flow * eps) p.net = 0;
          }
          continue;
        }

        if (raw.kind === 'search') {
          if (step.cutScore) failures.push(`${label} #${i}: search must not carry cutScore`);
          searchOrder.push(raw.node);
          reached.add(raw.node);

          // Independently compute residual room and undo on each recorded link from netEdge/capEdge.
          const newly = [];
          for (const l of raw.links ?? []) {
            const e = graph.edges[l.edge];
            if (!e) { failures.push(`${label} #${i}: missing edge ${l.edge}`); continue; }
            const cap = capEdge[l.edge];
            const f = netEdge[l.edge]; // flow along stored from -> to
            const isFrom = raw.node === e.from && l.to === e.to;
            const isTo = raw.node === e.to && l.to === e.from;
            if (!isFrom && !isTo) { failures.push(`${label} #${i}: edge ${l.edge} does not join ${raw.node} and ${l.to}`); continue; }

            let expSpare = 0;
            let expUndo = 0;
            let hasForwardDir = false;
            if (orientation === 'UNDIRECTED') {
              hasForwardDir = true;
              const flowAlong = isFrom ? f : -f;
              expSpare = cap - flowAlong;
              expUndo = Math.max(0, -flowAlong);
            } else if (orientation === 'NATURAL') {
              if (isFrom) {
                hasForwardDir = true;
                expSpare = cap - Math.max(0, f);
                expUndo = 0;
              } else {
                hasForwardDir = false;
                expSpare = Math.max(0, f);
                expUndo = expSpare;
              }
            } else if (orientation === 'REVERSE') {
              if (isTo) {
                hasForwardDir = true;
                // Stored from -> to is reversed to to -> from; net flow along reversed dir is -f.
                expSpare = cap - Math.max(0, -f);
                expUndo = 0;
              } else {
                hasForwardDir = false;
                expSpare = Math.max(0, -f);
                expUndo = expSpare;
              }
            }

            if (Math.abs(l.spare - expSpare) > 1e-6 || Math.abs(l.undo - expUndo) > 1e-6) {
              failures.push(`${label} #${i} edge ${l.edge}: spare/undo ${l.spare}/${l.undo} vs replayed ${expSpare}/${expUndo}`);
            }

            const expState = expSpare > eps
              ? (reached.has(l.to) ? 'seen' : 'reached')
              : (hasForwardDir ? 'full' : 'closed');
            if (l.state !== expState) {
              failures.push(`${label} #${i} edge ${l.edge}: state ${l.state} vs replayed ${expState}`);
            }

            if (expState === 'closed') sawClosed = true;
            if (expState === 'reached') {
              newly.push(l.to);
              const undoOnly = expUndo > eps && (expSpare - expUndo) <= eps;
              if (undoOnly) {
                sawUndoOnly = true;
                if (step.mark.edges.get(l.edge) !== 'undo') {
                  failures.push(`${label} #${i} edge ${l.edge}: undo-only edge state ${step.mark.edges.get(l.edge)}`);
                }
                if (!step.text.includes(`only by undoing ${fmt(expUndo)} flow`)) {
                  failures.push(`${label} #${i}: missing undo-only wording in "${step.text}"`);
                }
              } else if (step.mark.edges.get(l.edge) !== 'path') {
                failures.push(`${label} #${i} edge ${l.edge}: reached edge state ${step.mark.edges.get(l.edge)}`);
              }
            } else if (expState === 'full') {
              if (step.mark.edges.get(l.edge) !== 'no') {
                failures.push(`${label} #${i} edge ${l.edge}: full edge state ${step.mark.edges.get(l.edge)}`);
              }
            } else if (step.mark.edges.get(l.edge) !== 'keep') {
              failures.push(`${label} #${i} edge ${l.edge}: ${expState} edge state ${step.mark.edges.get(l.edge)}`);
            }
          }

          // Check node marks: searching = try, newly = path, prior reached = wait, unreached = absent (never g1/T).
          if (step.mark.nodes.get(raw.node) !== 'try') failures.push(`${label} #${i}: searching node not try`);
          for (const n of newly) {
            if (step.mark.nodes.get(n) !== 'path') failures.push(`${label} #${i}: newly reached ${n} not path`);
          }
          for (const n of reached) {
            if (n !== raw.node && step.mark.nodes.get(n) !== 'wait') {
              failures.push(`${label} #${i}: prior reached ${n} not wait`);
            }
          }
          const newlySet = new Set(newly);
          for (const [n, st] of step.mark.nodes) {
            if (!reached.has(n) && !newlySet.has(n)) failures.push(`${label} #${i}: unreached node ${n} marked ${st}`);
            if (st === 'g1') failures.push(`${label} #${i}: node ${n} prematurely marked g1`);
          }

          // Final flow / capacity labels stay intact during search.
          for (const p of pairMap.values()) {
            const wantLbl = `${fmt(Math.abs(p.net))} / ${fmt(p.cap)}`;
            if (step.mark.labels?.get(p.first) !== wantLbl) {
              failures.push(`${label} #${i}: flow label on edge ${p.first} is ${step.mark.labels?.get(p.first)} vs ${wantLbl}`);
              break;
            }
          }

          // Text checks.
          if (!step.text.includes(who(raw.node))) failures.push(`${label} #${i}: text missing node name ${who(raw.node)}`);
          if (searchIdx === 0 && !step.text.includes('No more flow fits')) {
            failures.push(`${label} #${i}: first search missing intro in "${step.text}"`);
          }
          if (newly.length === 0 && !/reaches no new nodes/i.test(step.text)) {
            failures.push(`${label} #${i}: missing no-new-nodes text in "${step.text}"`);
          }
          if (/undefined|NaN|[\u2013\u2014]/.test(step.text)) {
            failures.push(`${label} #${i}: bad chars in "${step.text}"`);
          }

          for (const n of newly) reached.add(n);
          searchIdx++;
          continue;
        }

        if (raw.kind === 'cut') {
          if (!step.cutScore) failures.push(`${label} #${i}: cut step missing cutScore`);
          if ((raw.cutEdges ?? []).length > 0 && !step.text.includes('capacities add up to the max flow')) {
            failures.push(`${label} #${i}: cut step missing why-cut wording in "${step.text}"`);
          }
        }
      }

      return {
        augmentCount,
        searchOrder,
        totalSteps: built.steps.length,
        firstSearchText: built.steps[augmentCount]?.text ?? '',
        firstSearchFullMarked: [...(built.steps[augmentCount]?.mark.edges.values() ?? [])].filter((v) => v === 'no').length
      };
    }

    const runs = [
      { id: 'karate', orient: 'UNDIRECTED', prop: null, src: 0, dst: 33 },
      { id: 'karate', orient: 'NATURAL', prop: null, src: 0, dst: 33 },
      { id: 'karate', orient: 'REVERSE', prop: null, src: 33, dst: 0 },
      { id: 'water', orient: 'NATURAL', prop: 'capacity', src: 0, dst: 7 },
      { id: 'water', orient: 'REVERSE', prop: 'capacity', src: 7, dst: 0 },
      { id: 'water', orient: 'UNDIRECTED', prop: 'capacity', src: 0, dst: 7 },
      { id: 'transit', orient: 'NATURAL', prop: 'minutes', src: 0, dst: 6 },
      { id: 'transit', orient: 'REVERSE', prop: 'minutes', src: 6, dst: 0 },
      { id: 'transit', orient: 'UNDIRECTED', prop: 'minutes', src: 0, dst: 6 }
    ];

    for (const cfg of runs) {
      const g = by(cfg.id).graph;
      await engine.load(g);
      const wOpt = cfg.prop ? `relationshipWeightProperty: '${cfg.prop}'` : 'assumeUnitWeight: true';
      const q = `CALL gds.minCut.st.stream({orientation: '${cfg.orient}', ${wOpt}, sourceNode: ${cfg.src}, targetNode: ${cfg.dst}})`;
      const res = await engine.query(q);
      if (res.error) { failures.push(`${cfg.id}/${cfg.orient}: ${res.error.message}`); continue; }
      const info = verifyRun(`${cfg.id}/${cfg.orient}`, g, res, cfg.orient, cfg.prop);
      if (cfg.id === 'karate' && cfg.orient === 'UNDIRECTED') karateSummary = info;
    }

    // Dedicated graph guaranteed to exercise BOTH undo-only reach and closed links.
    const undoClosedGraph = {
      nodes: ['S', 'A', 'B', 'T', 'C', 'D'].map((name) => ({ label: 'N', props: { name } })),
      edges: [
        { from: 0, to: 1, type: 'E', props: { cap: 4 } },
        { from: 1, to: 2, type: 'E', props: { cap: 4 } },
        { from: 2, to: 3, type: 'E', props: { cap: 4 } },
        { from: 0, to: 4, type: 'E', props: { cap: 10 } },
        { from: 4, to: 5, type: 'E', props: { cap: 10 } },
        { from: 5, to: 2, type: 'E', props: { cap: 10 } }
      ]
    };
    await engine.load(undoClosedGraph);
    const ucRes = await engine.query("CALL gds.minCut.st.stream({orientation: 'NATURAL', relationshipWeightProperty: 'cap', sourceNode: 0, targetNode: 3})");
    verifyRun('undoClosed/NATURAL', undoClosedGraph, ucRes, 'NATURAL', 'cap');

    // Synthetic trace for linksOmitted: true and early stop (trace.cut: true) during search.
    const omittedBuilt = readAlgoSteps({
      columns: ['sourceNode', 'targetNode', 'maxFlow', 'cutValue', 'sourceSide', 'targetSide', 'cutEdges'],
      rows: [[{ node: 0 }, { node: 3 }, { float: 4 }, { float: 4 }, [{ node: 0 }, { node: 4 }], [{ node: 1 }, { node: 2 }, { node: 3 }, { node: 5 }], [{ rel: 0 }]]],
      trace: {
        cut: true,
        meta: { algorithm: 'st_min_cut', orientation: 'NATURAL', weightMode: 'property', weightProperty: 'cap', summary: 'test', nodesInScope: 6, edgesInScope: 6 },
        steps: [
          { kind: 'augment', nodes: [0, 1, 2, 3], edges: [0, 1, 2], undone: [0, 0, 0], flow: 4, totalFlow: 4 },
          { kind: 'search', node: 0, links: [], linksOmitted: true },
          { kind: 'search', node: 4, from: 0, via: 3, links: [], linksOmitted: true }
        ]
      }
    }, undoClosedGraph, nodeName);

    return {
      failures,
      sawUndoOnly,
      sawClosed,
      karateSummary,
      omittedFirstText: omittedBuilt.steps[1]?.text ?? '',
      omittedSecondText: omittedBuilt.steps[2]?.text ?? '',
      earlyStopText: omittedBuilt.steps[3]?.text ?? '',
      earlyStopCutNotice: Boolean(omittedBuilt.steps[3]?.cutNotice),
      earlyStopHasCutScore: Boolean(omittedBuilt.steps[3]?.cutScore),
      earlyStopOpeningCutScore: Boolean(omittedBuilt.opening.cutScore)
    };
  });

  expect(check.failures).toEqual([]);
  expect(check.sawUndoOnly).toBe(true);
  expect(check.sawClosed).toBe(true);

  // Reference: karate 1 -> 34 UNDIRECTED has 10 pushes, 15 searches in exact order, 1 cut = 26 steps.
  expect(check.karateSummary.augmentCount).toBe(10);
  expect(check.karateSummary.searchOrder.map((i) => i + 1)).toEqual([1, 5, 6, 7, 11, 12, 22, 17, 2, 4, 8, 14, 18, 20, 13]);
  expect(check.karateSummary.totalSteps).toBe(26);
  // Node 1 (degree 16, max flow 10) has 10 full links: shortened in text ("and 5 more"), all 10 marked on the drawing.
  expect(check.karateSummary.firstSearchText).toContain('and 5 more');
  expect(check.karateSummary.firstSearchFullMarked).toBe(10);

  // Omitted link list and early stop during search.
  expect(check.omittedFirstText).toContain('No more flow fits');
  expect(check.omittedFirstText).toContain('its size limit');
  expect(check.omittedSecondText).toContain('its size limit');
  expect(check.earlyStopCutNotice).toBe(true);
  expect(check.earlyStopText).toContain('trace limit');
  expect(check.earlyStopHasCutScore).toBe(false);
  expect(check.earlyStopOpeningCutScore).toBe(true);

  expect(problems).toEqual([]);
});

test('search steps work by keyboard, Play, saved SVG, guide copy, and contrast on water and karate', async ({ page }) => {
  const problems = await open(page);

  // 1. Water network: 3 augments + 5 searches + 1 cut = 9 steps.
  await page.selectOption('#sample', 'water');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');

  // "How this algorithm works" explains the residual search and full cut links.
  await page.locator('#algoHowFold summary').click();
  await expect(page.locator('#algoHowText')).toContainText('searches from the source along every link that still has room');
  await expect(page.locator('#algoHowText')).toContainText('capacities add up to the maximum flow');

  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#seek')).toHaveAttribute('max', '9');
  await expect(page.locator('#counts')).toContainText('Result view (9 steps recorded).');
  await expect(page.locator('#sentence')).toContainText('all 9 steps');
  await expect(page.locator('#stepCutScore')).toBeVisible();

  // Keyboard navigation through augments -> search steps -> cut.
  await page.locator('#seek').focus();
  for (let s = 1; s <= 4; s++) await page.keyboard.press('ArrowRight');
  // Step 4: first search step at Intake.
  await expect(page.locator('#counts')).toHaveText('Step 4 of 9.');
  await expect(page.locator('#stepCutScore')).toBeHidden();
  await expect(page.locator('#sentence')).toContainText('No more flow fits, so search from Intake');
  await expect(page.locator('#sentence')).toContainText('Reaches South.');
  await expect(page.locator('#sentence')).toContainText('Link to North is full.');
  await expect(page.locator('#graph .gp-node[data-node="0"]')).toHaveAttribute('data-state', 'try');
  await expect(page.locator('#graph .gp-node[data-node="2"]')).toHaveAttribute('data-state', 'path');
  await expect(page.locator('#graph .gp-edge[data-edge="0"]')).toHaveAttribute('data-state', 'no');
  await expect(page.locator('#legend')).toContainText('Searching now');
  await expect(page.locator('#legend')).toContainText('Full link (no room)');
  await expect(page.locator('#legend')).toContainText('Flow / capacity');

  // Advance to step 6: Mill reaches North ONLY by undoing 2 flow, Mill-Valve is full, unreached nodes stay quiet.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#counts')).toHaveText('Step 6 of 9.');
  await expect(page.locator('#stepCutScore')).toBeHidden();
  await expect(page.locator('#sentence')).toContainText('Search from Mill: reaches North (only by undoing 2 flow). Link to Valve is full.');
  await expect(page.locator('#graph .gp-node[data-node="3"]')).toHaveAttribute('data-state', 'try');
  await expect(page.locator('#graph .gp-node[data-node="1"]')).toHaveAttribute('data-state', 'path');
  await expect(page.locator('#graph .gp-node[data-node="0"]')).toHaveAttribute('data-state', 'wait');
  await expect(page.locator('#graph .gp-edge[data-edge="1"]')).toHaveAttribute('data-state', 'undo');
  await expect(page.locator('#graph .gp-edge[data-edge="2"]')).toHaveAttribute('data-state', 'no');
  await expect(page.locator('#graph .gp-node[data-node="5"]')).not.toHaveAttribute('data-state', /.+/);
  await expect(page.locator('#graph .gp-node[data-node="6"]')).not.toHaveAttribute('data-state', /.+/);
  await expect(page.locator('#graph .gp-node[data-node="7"]')).not.toHaveAttribute('data-state', /.+/);
  await expect(page.locator('#legend')).toContainText('Reached only by undoing');

  // Visual states differ by stroke-dasharray as well as color, and final flow labels remain visible.
  const dashes = await page.evaluate(() => ({
    wait: getComputedStyle(document.querySelector('#graph .gp-node[data-node="0"] .gp-shape')).strokeDasharray,
    try: getComputedStyle(document.querySelector('#graph .gp-node[data-node="3"] .gp-shape')).strokeDasharray,
    path: getComputedStyle(document.querySelector('#graph .gp-node[data-node="1"] .gp-shape')).strokeDasharray,
    full: getComputedStyle(document.querySelector('#graph .gp-edge[data-edge="2"] .gp-line')).strokeDasharray,
    undo: getComputedStyle(document.querySelector('#graph .gp-edge[data-edge="1"] .gp-line')).strokeDasharray,
    label1: document.querySelector('#graph .gp-edge[data-edge="1"] .gp-edge-text')?.textContent
  }));
  expect(dashes.path).toBe('none');
  expect(dashes.wait).not.toBe('none');
  expect(dashes.try).not.toBe('none');
  expect(dashes.wait).not.toBe(dashes.try);
  expect(dashes.full).not.toBe('none');
  expect(dashes.undo).not.toBe('none');
  expect(dashes.label1).toBe('2 / 6');

  // Saved SVG picture on a search step carries dash patterns and flow labels.
  const [svgDl] = await Promise.all([page.waitForEvent('download'), page.click('#saveSvg')]);
  const svgText = await readDownloadText(svgDl);
  expect(svgText).toContain('stroke-dasharray');
  expect(svgText).toContain('2 / 6');

  // Contrast AA and 390 px overflow check on search step in both themes.
  await expectContrastAA(page, '#sentence, #counts, #legend span');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.click(`[data-theme-toggle="${theme}"]`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `search 390px ${theme}`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 844 });

  // End jumps to step 9 (cut), Home returns to Start (Result view), and Play runs cleanly through all 9 steps.
  await page.locator('#seek').focus();
  await page.keyboard.press('End');
  await expect(page.locator('#counts')).toHaveText('Step 9 of 9.');
  await expect(page.locator('#sentence')).toContainText('Every link from the reached side to the rest is full, and their capacities add up to the max flow');
  await expect(page.locator('#stepCutScore')).toBeVisible();
  await expect(page.locator('#stepOn')).toBeDisabled();

  await page.keyboard.press('Home');
  await expect(page.locator('#counts')).toContainText('Result view (9 steps recorded).');
  await page.selectOption('#speed', '250');
  await page.click('#play');
  await expect(page.locator('#counts')).toHaveText('Step 9 of 9.', { timeout: 10000 });
  await expect(page.locator('#play')).toHaveText('Play');
  await expect(page.locator('#stepCutScore')).toBeVisible();

  // 2. Karate club: 26 steps total; first search (step 11), last search (step 25), and cut (step 26).
  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#seek')).toHaveAttribute('max', '26');
  await expect(page.locator('#counts')).toContainText('Result view (26 steps recorded).');

  await seekTo(page, 11);
  await expect(page.locator('#stepCutScore')).toBeHidden();
  await expect(page.locator('#sentence')).toContainText('No more flow fits, so search from 1');
  await expect(page.locator('#sentence')).toContainText('and 5 more');
  await expect(page.locator('#graph .gp-edge[data-state="no"]')).toHaveCount(10);

  await seekTo(page, 25);
  await expect(page.locator('#stepCutScore')).toBeHidden();
  await expect(page.locator('#sentence')).toContainText('Search from 13: reaches no new nodes.');

  await seekTo(page, 26);
  await expect(page.locator('#stepCutScore')).toBeVisible();
  await expect(page.locator('#stepCutScore')).toContainText('10/66 + 10/90 = 0.2626');
  await expect(page.locator('#sentence')).toContainText('capacities add up to the max flow');

  expect(problems).toEqual([]);
});

test('small cut samples match small-graphs.js, verify every starter notice, and match page sample counts', async ({ page }) => {
  const problems = await open(page);

  // Page disclaimer and license comment counts must match SAMPLES exactly.
  const html = fs.readFileSync(path.join(ROOT, 'tools', 'graph-playground.html'), 'utf8');
  const disclaimerText = await page.locator('p.disclaimer').first().textContent();
  const countWords = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
  const totalMatch = disclaimerText.match(/The (\w+) samples are for learning, and (\w+) are invented:/);
  const pubMatch = disclaimerText.match(/The other (\w+) \(([^)]+)\) come from published data/);
  expect(totalMatch, 'disclaimer total and invented counts').not.toBeNull();
  expect(pubMatch, 'disclaimer published count').not.toBeNull();

  const totalCount = countWords[totalMatch[1].toLowerCase()];
  const inventedCount = countWords[totalMatch[2].toLowerCase()];
  const publishedCount = countWords[pubMatch[1].toLowerCase()];
  expect(inventedCount + publishedCount).toBe(totalCount);
  expect(pubMatch[2]).toContain("Zachary's karate club");
  expect(disclaimerText).toContain('the toy graph');
  expect(disclaimerText).toContain('the two weighted triangles');
  expect(disclaimerText).toContain('the office');
  expect(html).toContain('a toy graph, two weighted triangles, an office');

  const check = await page.evaluate(async () => {
    const sg = await import('/js/algo_viz_common/small-graphs.js');
    const { SAMPLES, engine } = window.GraphPlayground;
    const byId = (id) => SAMPLES.find((s) => s.id === id);

    async function inspectSample(id, expectedNodes, expectedLinks, expectedLabel, expectedType, weighted = false) {
      const s = byId(id);
      await engine.load(s.graph);
      const rowsByTitle = {};
      for (const q of s.queries) {
        const r = await engine.query(q.text);
        const sql = await engine.sql(q.text);
        rowsByTitle[q.title] = { rows: r.rows, notice: q.notice, error: r.error ?? null, hasSql: Boolean(sql.sql) };
      }
      const names = s.graph.nodes.map((n) => n.props.name);
      const edgeTuples = s.graph.edges.map((e) => [names[e.from], names[e.to], ...(weighted ? [e.props.capacity] : [])]);
      return {
        name: s.name,
        about: s.about,
        hasPlaces: Array.isArray(s.places) && s.places.length === s.graph.nodes.length,
        namesMatch: JSON.stringify(names) === JSON.stringify(expectedNodes),
        labelsMatch: s.graph.nodes.every((n) => n.label === expectedLabel),
        typesMatch: s.graph.edges.every((e) => e.type === expectedType),
        orderAndWeightsMatch: JSON.stringify(edgeTuples) === JSON.stringify(expectedLinks),
        noEdgeProps: s.graph.edges.every((e) => Object.keys(e.props ?? {}).length === 0),
        teams: id === 'office' ? Object.fromEntries(s.graph.nodes.map((n) => [n.props.name, n.props.team])) : null,
        queryCount: s.queries.length,
        rowsByTitle
      };
    }

    return {
      sampleCount: SAMPLES.length,
      firstId: SAMPLES[0].id,
      sampleIds: SAMPLES.map((s) => s.id),
      toy: await inspectSample('toy', sg.TOY_NODES, sg.TOY_LINKS, 'Node', 'LINK', false),
      office: await inspectSample('office', sg.OFFICE_NODES, sg.OFFICE_LINKS, 'Person', 'KNOWS', false),
      triangles: await inspectSample('triangles', sg.TRIANGLE_NODES, sg.TRIANGLE_LINKS, 'Node', 'LINK', true)
    };
  });

  // First sample stays first; page counts match SAMPLES.
  expect(check.firstId).toBe('social');
  expect(check.sampleCount).toBe(totalCount);
  expect(await page.locator('#sample optgroup[label="Samples"] option')).toHaveCount(check.sampleCount);

  // Toy graph structure and starter query notices.
  expect(check.toy.name).toBe('Toy graph');
  expect(check.toy.about.toLowerCase()).toContain('made-up');
  expect(check.toy.about.toLowerCase()).toContain('direction carries no meaning');
  expect(check.toy.hasPlaces).toBe(true);
  expect(check.toy.namesMatch).toBe(true);
  expect(check.toy.labelsMatch).toBe(true);
  expect(check.toy.typesMatch).toBe(true);
  expect(check.toy.orderAndWeightsMatch).toBe(true);
  expect(check.toy.noEdgeProps).toBe(true);
  expect(check.toy.queryCount).toBeGreaterThanOrEqual(3);
  expect(check.toy.queryCount).toBeLessThanOrEqual(5);
  for (const [title, entry] of Object.entries(check.toy.rowsByTitle)) {
    expect(entry.error, `toy: ${title}`).toBeNull();
    expect(entry.hasSql, `toy SQL: ${title}`).toBe(true);
  }
  expect(check.toy.rowsByTitle['Links per node'].rows.slice(0, 3)).toEqual([['C', 3], ['D', 3], ['F', 3]]);
  expect(check.toy.rowsByTitle['Links per node'].rows.at(-1)).toEqual(['G', 1]);
  expect(check.toy.rowsByTitle['The two triangles'].rows).toEqual([['A', 'B', 'C'], ['D', 'E', 'F']]);
  expect(check.toy.rowsByTitle['Four-hop path from A to G'].rows).toEqual([['A', 'C', 'D', 'F', 'G']]);
  expect(check.toy.rowsByTitle['Four-hop path from A to G'].notice).toContain('shows C-D');
  expect(check.toy.rowsByTitle['Four-hop path from A to G'].notice).toContain('shows F-G');
  expect(check.toy.rowsByTitle['Four-hop path from A to G'].notice).toContain('neither is the only smallest cut');
  expect(check.toy.rowsByTitle['Who connects to G'].rows).toEqual([['G', 'F']]);
  expect(check.toy.rowsByTitle['Who connects to G'].notice).toContain('ties C-D');

  // Office structure, teams, and starter query notices.
  expect(check.office.name).toBe('Office');
  expect(check.office.about.toLowerCase()).toContain('made-up');
  expect(check.office.about.toLowerCase()).toContain('direction carries no meaning');
  expect(check.office.hasPlaces).toBe(true);
  expect(check.office.namesMatch).toBe(true);
  expect(check.office.labelsMatch).toBe(true);
  expect(check.office.typesMatch).toBe(true);
  expect(check.office.orderAndWeightsMatch).toBe(true);
  expect(check.office.noEdgeProps).toBe(true);
  for (const s of ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']) expect(check.office.teams[s]).toBe('Sales');
  for (const e of ['E1', 'E2', 'E3', 'E4', 'E5', 'E6']) expect(check.office.teams[e]).toBe('Engineering');
  for (const n of ['N1', 'N2', 'N3']) expect(check.office.teams[n]).toBe('Night crew');
  expect(check.office.teams.New).toBe('New hire');
  expect(check.office.queryCount).toBeGreaterThanOrEqual(3);
  expect(check.office.queryCount).toBeLessThanOrEqual(5);
  for (const [title, entry] of Object.entries(check.office.rowsByTitle)) {
    expect(entry.error, `office: ${title}`).toBeNull();
    expect(entry.hasSql, `office SQL: ${title}`).toBe(true);
  }
  expect(check.office.rowsByTitle['People per team'].rows).toEqual([
    ['Engineering', 6], ['Sales', 6], ['Night crew', 3], ['New hire', 1]
  ]);
  const crossRows = check.office.rowsByTitle['Links across teams'].rows;
  expect(crossRows).toHaveLength(6);
  expect(crossRows.filter((r) => r[1] === 'Engineering' && r[3] === 'Sales')).toHaveLength(3);
  expect(crossRows.filter((r) => r[1] === 'Night crew' && r[3] === 'Sales')).toHaveLength(2);
  expect(crossRows.filter((r) => r[1] === 'Engineering' && r[3] === 'New hire')).toHaveLength(1);
  expect(check.office.rowsByTitle['Least connected people'].rows[0]).toEqual(['New', 'New hire', 1]);
  expect(check.office.rowsByTitle['Least connected people'].rows.slice(1).every((r) => r[2] >= 2)).toBe(true);
  const topRows = check.office.rowsByTitle['Most connected people'].rows;
  expect(topRows[0]).toEqual(['E1', 'Engineering', 6]);
  expect(topRows.slice(1)).toHaveLength(6);
  expect(topRows.slice(1).every((r) => r[2] === 5)).toBe(true);
  expect(topRows.slice(1).filter((r) => r[1] === 'Engineering')).toHaveLength(2);
  expect(topRows.slice(1).filter((r) => r[1] === 'Sales')).toHaveLength(4);

  // Two weighted triangles structure and starter query notices.
  expect(check.triangles.name).toBe('Two weighted triangles');
  expect(check.triangles.about.toLowerCase()).toContain('made-up');
  expect(check.triangles.about.toLowerCase()).toContain('direction carries no meaning');
  expect(check.triangles.hasPlaces).toBe(true);
  expect(check.triangles.namesMatch).toBe(true);
  expect(check.triangles.labelsMatch).toBe(true);
  expect(check.triangles.typesMatch).toBe(true);
  expect(check.triangles.orderAndWeightsMatch).toBe(true);
  expect(check.triangles.queryCount).toBeGreaterThanOrEqual(3);
  expect(check.triangles.queryCount).toBeLessThanOrEqual(5);
  for (const [title, entry] of Object.entries(check.triangles.rowsByTitle)) {
    expect(entry.error, `triangles: ${title}`).toBeNull();
    expect(entry.hasSql, `triangles SQL: ${title}`).toBe(true);
  }
  expect(check.triangles.rowsByTitle['Weak bridges between the triangles'].rows).toEqual([
    ['B', 'E', 1], ['C', 'D', 1]
  ]);
  expect(check.triangles.rowsByTitle['Strong links inside the triangles'].rows).toHaveLength(6);
  expect(check.triangles.rowsByTitle['Total capacity at each node'].rows.slice(0, 2)).toEqual([
    ['A', 2, 6], ['F', 2, 6]
  ]);
  expect(check.triangles.rowsByTitle['Total capacity at each node'].rows.slice(2).every((r) => r[2] === 7)).toBe(true);
  expect(check.triangles.rowsByTitle['Every link by capacity'].rows).toHaveLength(8);
  expect(check.triangles.rowsByTitle['Every link by capacity'].rows.slice(0, 2).every((r) => r[2] === 1)).toBe(true);
  expect(check.triangles.rowsByTitle['Every link by capacity'].rows.slice(2).every((r) => r[2] === 3)).toBe(true);

  expect(problems).toEqual([]);
});

test('small sample presets apply on fresh open and after switching from another sample, and match expected cut numbers on the page', async ({ page }) => {
  const problems = await open(page);

  async function assertToyPreset() {
    await expect(page.locator('#algoPick')).toHaveValue('gds.minCut.st.stream');
    await expect(page.locator('#algoSource')).toHaveValue('0');
    await expect(page.locator('#algoTarget')).toHaveValue('6');
    await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');
    await expect(page.locator('#algoUnitWeight')).toBeChecked();
    await expect(page.locator('#algoTargetHint')).toBeHidden();
    await expect(page.locator('#algoRun')).toBeEnabled();
    await expect(page.locator('#algoCypher')).toContainText("orientation: 'UNDIRECTED'");
    await expect(page.locator('#algoCypher')).toContainText('assumeUnitWeight: true');
    await expect(page.locator('#algoCypher')).toContainText('sourceNode: 0');
    await expect(page.locator('#algoCypher')).toContainText('targetNode: 6');
  }

  async function assertOfficePreset() {
    await expect(page.locator('#algoPick')).toHaveValue('gds.minCut.stoerWagner.stream');
    await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');
    await expect(page.locator('#algoUnitWeight')).toBeChecked();
    await expect(page.locator('#algoRun')).toBeEnabled();
    await expect(page.locator('#algoCypher')).toContainText("orientation: 'UNDIRECTED'");
    await expect(page.locator('#algoCypher')).toContainText('assumeUnitWeight: true');
  }

  async function assertTrianglesPreset() {
    await expect(page.locator('#algoPick')).toHaveValue('gds.minCut.stoerWagner.stream');
    await expect(page.locator('#algoOrient')).toHaveValue('UNDIRECTED');
    await expect(page.locator('#algoUnitWeight')).not.toBeChecked();
    await expect(page.locator('#algoWeightProp')).toHaveValue('capacity');
    await expect(page.locator('#algoRun')).toBeEnabled();
    await expect(page.locator('#algoCypher')).toContainText("orientation: 'UNDIRECTED'");
    await expect(page.locator('#algoCypher')).toContainText("relationshipWeightProperty: 'capacity'");
  }

  async function readCurrentCut() {
    return page.evaluate(async () => {
      const { engine, current, scoreAlgoCut } = window.GraphPlayground;
      const g = current().graph;
      const r = await engine.query(document.querySelector('#query').value);
      const cut = r.trace.steps.find((s) => s.kind === 'cut');
      const names = (arr) => arr.map((i) => g.nodes[i].props.name);
      return {
        edges: g.edges,
        sideA: cut.sideA,
        sideB: cut.sideB,
        sideANames: names(cut.sideA),
        sideBNames: names(cut.sideB),
        cutValue: cut.cutValue,
        cutEdgeNames: cut.cutEdges.map((i) => `${g.nodes[g.edges[i].from].props.name}-${g.nodes[g.edges[i].to].props.name}`),
        moduleScore: scoreAlgoCut(r, g)
      };
    });
  }

  // 1. Fresh opens from Watch the query tab for each of the three samples.
  await page.selectOption('#sample', 'toy');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await assertToyPreset();

  await page.click('#modeSteps');
  await page.selectOption('#sample', 'office');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await assertOfficePreset();

  await page.click('#modeSteps');
  await page.selectOption('#sample', 'triangles');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await assertTrianglesPreset();

  // 2. Coming from another sample while staying in the Algorithms tab (including non-preset water).
  await page.selectOption('#sample', 'water');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await expect(page.locator('#algoOrient')).toHaveValue('NATURAL');

  // water -> toy: press ONLY Run, verify C-D cut (A, B, C; volumes 7 and 9; 0.253968 -> 0.2540).
  await page.selectOption('#sample', 'toy');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await assertToyPreset();
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const toySt = await readCurrentCut();
  const toyStExp = independentCutScore(toySt.edges, toySt.sideA, toySt.sideB);
  expect(toySt.cutValue).toBe(1);
  expect(toySt.cutEdgeNames).toEqual(['C-D']);
  expect(toySt.sideANames).toEqual(['A', 'B', 'C']);
  expect(toyStExp.cutLinks).toBe(1);
  expect(toyStExp.volumeA).toBe(7);
  expect(toyStExp.volumeB).toBe(9);
  expect(toyStExp.ncut).toBeCloseTo(0.253968, 6);
  for (const loc of [page.locator('#algoCutScore'), page.locator('#stepCutScore')]) {
    await expect(loc).toBeVisible();
    await expect(loc).toContainText('Links cut: 1');
    await expect(loc).toContainText('Source side 7, Target side 9');
    await expect(loc).toContainText('1/7 + 1/9 = 0.2540');
  }

  // Toy reversed s-t (G -> A) and global min cut (Stoer-Wagner) both show the tied F-G cut (G alone; 1 and 15; 1.066667 -> 1.0667).
  await page.selectOption('#algoSource', '6');
  await page.selectOption('#algoTarget', '0');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const toyRev = await readCurrentCut();
  const toyRevExp = independentCutScore(toyRev.edges, toyRev.sideA, toyRev.sideB);
  expect(toyRev.cutEdgeNames).toEqual(['F-G']);
  expect(toyRev.sideANames).toEqual(['G']);
  expect(toyRevExp.volumeA).toBe(1);
  expect(toyRevExp.volumeB).toBe(15);
  expect(toyRevExp.ncut).toBeCloseTo(1.066667, 6);
  await expect(page.locator('#algoCutScore')).toContainText('1/1 + 1/15 = 1.0667');

  await page.selectOption('#algoPick', 'gds.minCut.stoerWagner.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const toySw = await readCurrentCut();
  const toySwExp = independentCutScore(toySw.edges, toySw.sideA, toySw.sideB);
  expect(toySw.cutEdgeNames).toEqual(['F-G']);
  expect(toySw.sideANames).toEqual(['G']);
  expect(toySwExp.volumeA).toBe(1);
  expect(toySwExp.volumeB).toBe(15);
  expect(toySwExp.ncut).toBeCloseTo(1.066667, 6);
  await expect(page.locator('#algoCutScore')).toContainText('1/1 + 1/15 = 1.0667');
  await expect(page.locator('#stepCutScore')).toContainText('1/1 + 1/15 = 1.0667');

  // toy -> office: press ONLY Run, verify New hire alone (1 link, volumes 1 and 63, 1.015873 -> 1.0159).
  await page.selectOption('#sample', 'office');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await assertOfficePreset();
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const offSw = await readCurrentCut();
  const offExp = independentCutScore(offSw.edges, offSw.sideA, offSw.sideB);
  expect(offSw.cutValue).toBe(1);
  expect(offSw.cutEdgeNames).toEqual(['E3-New']);
  expect(offSw.sideANames).toEqual(['New']);
  expect(offExp.cutLinks).toBe(1);
  expect(offExp.volumeA).toBe(1);
  expect(offExp.volumeB).toBe(63);
  expect(offExp.ncut).toBeCloseTo(1.015873, 6);
  for (const loc of [page.locator('#algoCutScore'), page.locator('#stepCutScore')]) {
    await expect(loc).toBeVisible();
    await expect(loc).toContainText('Links cut: 1');
    await expect(loc).toContainText('Side A 1, Side B 63');
    await expect(loc).toContainText('1/1 + 1/63 = 1.0159');
  }

  // office -> triangles: press ONLY Run, verify C-D with B-E (weight 2, 2 links, volumes 20 and 20, ncut 0.2000).
  await page.selectOption('#sample', 'triangles');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await assertTrianglesPreset();
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const triSw = await readCurrentCut();
  const triExp = independentCutScore(triSw.edges, triSw.sideA, triSw.sideB, { weightProp: 'capacity' });
  expect(triSw.cutValue).toBe(2);
  expect(triSw.cutEdgeNames.sort()).toEqual(['B-E', 'C-D']);
  expect(triExp.cutLinks).toBe(2);
  expect(triExp.cutWeight).toBe(2);
  expect(triExp.volumeA).toBe(20);
  expect(triExp.volumeB).toBe(20);
  expect(triExp.ncut).toBeCloseTo(0.2, 6);
  // Independent check: cutting off A alone or F alone costs 6 with capacity weights.
  expect(independentCutScore(triSw.edges, [0], [1, 2, 3, 4, 5], { weightProp: 'capacity' }).cutWeight).toBe(6);
  expect(independentCutScore(triSw.edges, [5], [0, 1, 2, 3, 4], { weightProp: 'capacity' }).cutWeight).toBe(6);
  for (const loc of [page.locator('#algoCutScore'), page.locator('#stepCutScore')]) {
    await expect(loc).toBeVisible();
    await expect(loc).toContainText('Links cut: 2');
    await expect(loc).toContainText('Cut weight: 2 (capacity)');
    await expect(loc).toContainText('Side A 20, Side B 20');
    await expect(loc).toContainText('2/20 + 2/20 = 0.2000');
  }

  // Triangles with weight 1 instead of capacity: Stoer-Wagner shows F alone (2 links, volumes 2 and 14, 1.1429),
  // and s-t A -> F shows A alone (matching the starter query notice).
  await page.check('#algoUnitWeight');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const triUnitSw = await readCurrentCut();
  const triUnitSwExp = independentCutScore(triUnitSw.edges, triUnitSw.sideA, triUnitSw.sideB);
  expect(triUnitSw.cutValue).toBe(2);
  expect(triUnitSw.sideANames).toEqual(['F']);
  expect(triUnitSwExp.volumeA).toBe(2);
  expect(triUnitSwExp.volumeB).toBe(14);
  expect(triUnitSwExp.ncut).toBeCloseTo(2 / 2 + 2 / 14, 6);
  await expect(page.locator('#algoCutScore')).toContainText('2/2 + 2/14 = 1.1429');

  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await page.selectOption('#algoSource', '0');
  await page.selectOption('#algoTarget', '5');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const triUnitSt = await readCurrentCut();
  expect(triUnitSt.cutValue).toBe(2);
  expect(triUnitSt.sideANames).toEqual(['A']);
  await expect(page.locator('#algoCutScore')).toContainText('2/2 + 2/14 = 1.1429');

  // triangles -> karate -> toy -> triangles restores each preset completely.
  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.selectOption('#sample', 'toy');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await assertToyPreset();
  await page.selectOption('#sample', 'triangles');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await assertTrianglesPreset();

  expect(problems).toEqual([]);
});

test('three small samples have no sideways overflow at 1280 and 390 px in both themes after running presets', async ({ page }) => {
  const problems = await open(page);
  await page.click('#modeAlgo');

  for (const id of ['toy', 'office', 'triangles']) {
    await page.selectOption('#sample', id);
    await expect(page.locator('#resultSummary')).toContainText('rows');
    await page.click('#algoRun');
    await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
    await expect(page.locator('#algoCutScore')).toBeVisible();
    await expect(page.locator('#stepCutScore')).toBeVisible();

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const theme of ['light', 'dark']) {
        await page.click(`[data-theme-toggle="${theme}"]`);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
          `${id} ${width}px ${theme}`
        ).toBeLessThanOrEqual(0);
      }
    }
    await page.setViewportSize({ width: 1280, height: 844 });
  }

  expect(problems).toEqual([]);
});

test('Karate club cuts by friendship strength after one click: 22 from 1 to 34, and 3 anywhere', async ({ page }) => {
  const problems = await open(page);
  await page.selectOption('#sample', 'karate');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await expect(page.locator('#algoUnitWeight')).toBeChecked();
  await expect(page.locator('#algoWeightProp')).toHaveValue('strength');

  // Unchecking the box is all it takes; the property is already filled in and complete.
  await page.uncheck('#algoUnitWeight');
  await expect(page.locator('#algoWeightProp')).toBeEnabled();
  await expect(page.locator('#algoMissingWeights')).toBeHidden();
  await expect(page.locator('#algoCypher')).toContainText("relationshipWeightProperty: 'strength'");
  await page.click('#algoRun');
  const score = page.locator('#algoCutScore');
  await expect(score).toContainText('Cut weight: 22 (strength)');
  await expect(score).toContainText('Links cut: 10');
  await expect(score).toContainText('22/220 + 22/242 = 0.1909');
  const cut = () => page.evaluate(async () => {
    const r = await window.GraphPlayground.engine.query(document.querySelector('#query').value);
    const c = r.trace.steps.find((s) => s.kind === 'cut');
    return { a: c.sideA.map((i) => i + 1), b: c.sideB.map((i) => i + 1) };
  });
  expect((await cut()).a).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 13, 14, 17, 18, 20, 22]);

  // The choice carries over to the global minimum cut.
  await page.selectOption('#algoPick', 'gds.minCut.stoerWagner.stream');
  await expect(page.locator('#algoUnitWeight')).not.toBeChecked();
  await page.click('#algoRun');
  await expect(score).toContainText('Cut weight: 3 (strength)');
  await expect(score).toContainText('3/3 + 3/459 = 1.0065');
  const global = await cut();
  expect(global.a.length < global.b.length ? global.a : global.b).toEqual([19]);
  expect(problems).toEqual([]);
});
