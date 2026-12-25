// Graph Playground (tools/graph-playground.html): graph algorithms panel,
// engine-matched results, step-through playback, orientation and weight controls,
// SQL / refusal display, folds, contrast, and 390 px layout.
const { test, expect } = require('@playwright/test');
const { expectContrastAA, expectPageToLoadCleanly } = require('./helpers.cjs');
const { PAGE, open, cells, states } = require('./graph-playground-site.cjs');

// Matches the page's show() formatting so engine JSON values compare cleanly
// against the rendered table cells without re-computing any algorithm outputs.
async function engineTable(page, queryText) {
  return page.evaluate(async (text) => {
    const { engine, current, nodeName } = window.GraphPlayground;
    const g = current().graph;
    const who = (i) => nodeName(g.nodes[i]);
    const show = (v) => {
      if (v === null) return 'null';
      if (typeof v !== 'object') return String(v);
      if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`;
      if ('node' in v) return `(${who(v.node)})`;
      if ('rel' in v) {
        const e = g.edges[v.rel];
        return `[${who(e.from)} ${e.type} ${who(e.to)}]`;
      }
      if ('float' in v) return Number.isInteger(v.float) ? `${v.float}.0` : String(v.float);
      return v.int;
    };
    const r = await engine.query(text);
    const sql = await engine.sql(text);
    return {
      error: r.error ?? null,
      columns: r.columns ?? [],
      rows: (r.rows ?? []).map((row) => row.map(show)),
      traceMeta: r.trace?.meta ?? null,
      stepCount: r.trace?.steps?.length ?? 0,
      sql: sql.sql ?? null,
      untranslated: sql.untranslated ?? null
    };
  }, queryText);
}

async function verifyCatalogSlice(page, half) {
  const problems = await open(page);

  // Transit has numeric weights ('minutes') on every relationship plus bridges,
  // articulation points, an odd cycle, and multiple paths.
  await page.selectOption('#sample', 'transit');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await expect(page.locator('#algoBody')).toBeVisible();

  const catalog = await page.evaluate(async () => (await window.GraphPlayground.engine.algorithms()).algorithms);
  expect(catalog.length).toBeGreaterThanOrEqual(12);

  // Dropdown options must come straight from op 6 in catalog order.
  const domOptions = await page.locator('#algoPick option').evaluateAll((opts) => opts.map((o) => [o.value, o.textContent]));
  expect(domOptions).toEqual(catalog.map((a) => [a.procedure, a.label]));

  const mid = Math.ceil(catalog.length / 2);
  const slice = half === 0 ? catalog.slice(0, mid) : catalog.slice(mid);

  for (const spec of slice) {
    await page.selectOption('#algoPick', spec.procedure);

    // Supported orientations and default match the catalog entry.
    const orientValues = await page.locator('#algoOrient option').evaluateAll((opts) => opts.map((o) => o.value));
    expect(orientValues, spec.procedure).toEqual(spec.orientations);
    await expect(page.locator('#algoOrient'), spec.procedure).toHaveValue(spec.defaultOrientation);
    await expect(page.locator('#algoOrientSupport'), spec.procedure).not.toBeEmpty();
    await expect(page.locator('#algoOrientMeaning'), spec.procedure).not.toBeEmpty();

    await page.click('#algoRun');
    await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
    await expect(page.locator('#queryError')).toBeHidden();

    // Panel wrote the exact CALL query into the query box.
    const queryText = await page.inputValue('#query');
    expect(queryText, spec.procedure).toContain(`CALL ${spec.procedure}`);

    // Compare rendered table columns and rows directly against the engine's own result.
    const expected = await engineTable(page, queryText);
    expect(expected.error, spec.procedure).toBeNull();
    const headers = await page.locator('#results thead th').allTextContents();
    expect(headers, spec.procedure).toEqual(expected.columns);
    expect(await cells(page), spec.procedure).toEqual(expected.rows);

    // Orientation and weight choices appear on every result.
    const metaText = await page.locator('#algoResultMeta').textContent();
    expect(metaText, spec.procedure).toContain(expected.traceMeta.orientation);
    if (expected.traceMeta.weightMode === 'property') {
      expect(metaText, spec.procedure).toContain(expected.traceMeta.weightProperty);
    } else if (expected.traceMeta.weightMode === 'unit') {
      expect(metaText, spec.procedure).toContain('assumeUnitWeight: true');
    } else {
      expect(metaText, spec.procedure).toContain('Unweighted');
    }

    if (spec.algorithm === 'pagerank') {
      expect(metaText).toContain('sum to 1');
      expect(metaText).toContain('Neo4j GDS');
      await expect(page.locator('#legend')).toContainText('PageRank');
      const scaled = await page.locator('#graph .gp-node[data-state^="r"]').count();
      expect(scaled).toBeGreaterThan(0);
    } else {
      const markedCount = (await states(page, 'node')).length + (await states(page, 'edge')).length;
      expect(markedCount, `${spec.procedure} highlights`).toBeGreaterThan(0);
    }

    // Step player loads all steps, advances, shows plain-English captions, and steps back.
    expect(expected.stepCount, `${spec.procedure} trace steps`).toBeGreaterThan(0);
    await expect(page.locator('#player')).toBeVisible();
    await expect(page.locator('#counts')).toContainText('Result view');
    await page.click('#stepOn');
    await expect(page.locator('#counts')).toContainText('Step 1 of');
    const caption1 = await page.locator('#sentence').textContent();
    expect(caption1.trim().length, `${spec.procedure} caption 1`).toBeGreaterThan(5);
    expect(caption1, `${spec.procedure} caption 1`).not.toMatch(/undefined|NaN/);

    if (expected.stepCount > 1) {
      await page.click('#stepOn');
      await expect(page.locator('#counts')).toContainText('Step 2 of');
      const caption2 = await page.locator('#sentence').textContent();
      expect(caption2, `${spec.procedure} caption 2`).not.toMatch(/undefined|NaN/);
      await page.click('#stepBack');
      await expect(page.locator('#counts')).toContainText('Step 1 of');
    }
    await page.click('#stepBack');
    await expect(page.locator('#counts')).toContainText('Result view');

    // SQL panel shows the engine's SQL or its plain one-line refusal.
    await page.click('#tabSql');
    if (spec.hasSql) {
      await expect(page.locator('#sqlPair'), spec.procedure).toBeVisible();
      expect(await page.locator('#sqlText').textContent(), spec.procedure).toBe(expected.sql);
    } else {
      await expect(page.locator('#sqlPair'), spec.procedure).toBeHidden();
      expect(await page.locator('#sqlSummary').textContent(), spec.procedure).toBe(expected.untranslated);
    }
    await page.click('#tabResults');
  }

  expect(problems).toEqual([]);
}

test('catalog drives the panel and first half of algorithms match engine output, steps, metadata, and SQL', async ({ page }) => {
  await verifyCatalogSlice(page, 0);
});

test('catalog drives the panel and second half of algorithms match engine output, steps, metadata, and SQL', async ({ page }) => {
  await verifyCatalogSlice(page, 1);
});

test('bipartite two-coloring, orientation on one-way bipartite edges, editable CALL, and Graph Clustering link', async ({ page }) => {
  const problems = await open(page);

  // Citric acid cycle is bipartite (Compound <-> Reaction).
  await page.selectOption('#sample', 'cycle');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await page.selectOption('#algoPick', 'gds.bipartite.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });

  const bipQuery = await page.inputValue('#query');
  const bipEngine = await engineTable(page, bipQuery);
  expect(await cells(page)).toEqual(bipEngine.rows);
  expect((await cells(page))[0][0]).toBe('true');
  expect(await page.locator('#graph .gp-node[data-state="g0"]').count()).toBeGreaterThan(0);
  expect(await page.locator('#graph .gp-node[data-state="g1"]').count()).toBeGreaterThan(0);
  await expect(page.locator('#algoResultMeta')).toContainText('Swapping Left and Right');

  // Community detection links to the site's Graph Clustering tool.
  await expect(page.locator('#paneAlgo a[href="graph-clustering.html"]')).toBeVisible();

  // Social network filtered to LIVES_IN is one-way Person -> City: direction explanation calls it out.
  await page.selectOption('#sample', 'social');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.selectOption('#algoPick', 'gds.shortestPath.bfs.stream');
  await page.locator('#algoScopeFold summary').click();
  await page.locator('#algoTypes input[value="LIVES_IN"]').check();
  await page.selectOption('#algoOrient', 'NATURAL');
  await expect(page.locator('#algoOrientMeaning')).toContainText('Person -> City');
  await expect(page.locator('#algoOrientMeaning')).toContainText('ignore direction');
  await page.selectOption('#algoOrient', 'UNDIRECTED');
  await expect(page.locator('#algoOrientMeaning')).toContainText('back and forth');

  // Copy to query box lets the reader edit the CALL and run it directly via #run.
  await page.selectOption('#algoPick', 'gds.scc.stream');
  await page.locator('#algoTypes input[value="LIVES_IN"]').uncheck();
  await page.click('#algoCopy');
  const edited = `${await page.inputValue('#query')}\nYIELD nodeId, componentId\nRETURN nodeId, componentId\nLIMIT 4`;
  await page.fill('#query', edited);
  await page.click('#run');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const editedEngine = await engineTable(page, edited);
  expect(await cells(page)).toEqual(editedEngine.rows);
  expect(await cells(page)).toHaveLength(4);

  expect(problems).toEqual([]);
});

test('missing weights are named and highlighted, and the unit-weight toggle works explicitly', async ({ page }) => {
  const problems = await open(page);

  // On Social network, KNOWS has 'since' (12 edges) while LIVES_IN lacks it (8 edges).
  await page.click('#modeAlgo');
  await page.selectOption('#algoPick', 'gds.shortestPath.dijkstra.stream');

  // No property covers all 20 edges, so the unit-weight toggle starts checked.
  await expect(page.locator('#algoUnitWeight')).toBeChecked();
  await expect(page.locator('#algoCypher')).toContainText('assumeUnitWeight: true');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const unitQuery = await page.inputValue('#query');
  expect(await cells(page)).toEqual((await engineTable(page, unitQuery)).rows);
  await expect(page.locator('#algoResultMeta')).toContainText('assumeUnitWeight: true');

  // Unchecking unit weight with 'since' names the missing LIVES_IN edges and highlights them.
  await page.uncheck('#algoUnitWeight');
  await page.fill('#algoWeightProp', 'since');
  await expect(page.locator('#algoMissingWeights')).toBeVisible();
  await expect(page.locator('#algoMissingWeights')).toContainText('needs weight');
  await expect(page.locator('#algoMissingWeights')).toContainText('LIVES_IN');
  await expect(page.locator('#graph .gp-edge[data-state="no"]')).toHaveCount(8);

  // Running that query gets the engine's refusal and keeps the missing edges marked.
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeVisible();
  await expect(page.locator('#queryError')).toContainText('since');
  await expect(page.locator('#queryNotes')).toContainText('needs weight');
  await expect(page.locator('#graph .gp-edge[data-state="no"]')).toHaveCount(8);

  // Re-enabling the unit-weight toggle runs cleanly again and records it on the result.
  await page.check('#algoUnitWeight');
  await expect(page.locator('#algoMissingWeights')).toBeHidden();
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeHidden();
  await expect(page.locator('#algoResultMeta')).toContainText('Assumed weight 1');

  expect(problems).toEqual([]);
});

test('folds start closed, how-it-works updates, both themes pass WCAG AA contrast, and 390 px has no overflow', async ({ page }) => {
  const problems = await open(page);

  // Every fold on the page starts closed.
  const openCount = await page.locator('details').evaluateAll((list) => list.filter((d) => d.open).length);
  expect(openCount).toBe(0);

  await page.click('#modeAlgo');
  await page.selectOption('#algoPick', 'gds.pageRank.stream');
  await page.locator('#algoHowFold summary').click();
  const prHow = await page.locator('#algoHowText').textContent();
  expect(prHow).toContain('damping factor');

  await page.selectOption('#algoPick', 'gds.bridges.stream');
  const bridgeHow = await page.locator('#algoHowText').textContent();
  expect(bridgeHow).toContain('bridge');
  expect(bridgeHow).not.toBe(prHow);

  // Run PageRank and trigger missing-weight warning so all new text surfaces are measured.
  await page.selectOption('#algoPick', 'gds.pageRank.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await page.uncheck('#algoUnitWeight');
  await page.fill('#algoWeightProp', 'since');
  await expect(page.locator('#algoMissingWeights')).toBeVisible();

  // Check WCAG AA contrast in both themes across the Algorithms panel and result metadata.
  await expectContrastAA(page, [
    '#paneAlgo .gp-label',
    '#paneAlgo .gp-hint',
    '#paneAlgo .gp-notice',
    '#paneAlgo .gp-algo-warn',
    '#paneAlgo .gp-algo-warn li',
    '#paneAlgo .gp-algo-note',
    '#paneAlgo .gp-link-inline',
    '#paneAlgo .gp-algo-fold summary',
    '#paneAlgo .gp-code',
    '#algoResultMeta span',
    '#resultSummary',
    '#legend span'
  ].join(', '));

  // Check 390 px viewport has no horizontal overflow in both themes across tabs.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.click(`[data-theme-toggle="${theme}"]`);
    await page.click('#modeAlgo');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `algo ${theme}`).toBeLessThanOrEqual(0);
    await page.click('#tabSql');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `sql ${theme}`).toBeLessThanOrEqual(0);
    await page.click('#tabResults');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `results ${theme}`).toBeLessThanOrEqual(0);
  }

  expect(problems).toEqual([]);
});

test('default pair targets pick a far node via the engine, give a multi-step Dijkstra path on transit, and explain unreachable fallback', async ({ page }) => {
  const problems = await open(page);

  await page.selectOption('#sample', 'transit');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await expect(page.locator('#algoBody')).toBeVisible();

  // Helper: ask the engine's own single-source BFS for the farthest reachable target.
  const farthestFromEngine = (src, orient) => page.evaluate(async ({ s, o }) => {
    const r = await window.GraphPlayground.engine.query(
      `CALL gds.allShortestPaths.bfs.stream({orientation: '${o}', sourceNode: ${s}})`
    );
    const tCol = r.columns.indexOf('targetNode');
    const cCol = r.columns.indexOf('totalCost');
    let bestId = null;
    let bestHops = 0;
    for (const row of r.rows) {
      const id = row[tCol]?.node;
      const hops = typeof row[cCol] === 'number' ? row[cCol] : row[cCol]?.float;
      if (id === undefined || id === s || !(hops > 0)) continue;
      if (hops > bestHops || (hops === bestHops && id < bestId)) {
        bestHops = hops;
        bestId = id;
      }
    }
    return bestId === null ? null : { target: bestId, hops: bestHops };
  }, { s: src, o: orient });

  // Dijkstra on transit defaults to a far node rather than an adjacent stop.
  await page.selectOption('#algoPick', 'gds.shortestPath.dijkstra.stream');
  const expectedNatural = await farthestFromEngine(0, 'NATURAL');
  expect(expectedNatural).not.toBeNull();
  expect(expectedNatural.hops).toBeGreaterThan(1);
  await expect(page.locator('#algoTarget')).toHaveValue(String(expectedNatural.target));
  await expect(page.locator('#algoTargetHint')).toContainText(`${expectedNatural.hops} hops`);

  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeHidden();

  const dijkstraQuery = await page.inputValue('#query');
  const dijkstraCheck = await page.evaluate(async (text) => {
    const r = await window.GraphPlayground.engine.query(text);
    const nCol = r.columns.indexOf('nodeIds');
    return {
      pathNodes: r.rows[0]?.[nCol]?.length ?? 0,
      steps: r.trace?.steps?.length ?? 0
    };
  }, dijkstraQuery);
  expect(dijkstraCheck.pathNodes).toBeGreaterThan(2);
  expect(dijkstraCheck.steps).toBeGreaterThan(3);

  // Confirm the rendered table path and the step player reflect those counts.
  const headers = await page.locator('#results thead th').allTextContents();
  const nodeIdsCell = (await cells(page))[0][headers.indexOf('nodeIds')];
  expect(nodeIdsCell.split(',').length).toBeGreaterThan(2);
  await expect(page.locator('#player')).toBeVisible();
  for (let s = 1; s <= 4; s++) {
    await page.click('#stepOn');
    await expect(page.locator('#counts')).toContainText(`Step ${s} of ${dijkstraCheck.steps}`);
  }

  // s-t minimum cut also defaults to far nodes, not neighbors.
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await expect(page.locator('#algoTarget')).toHaveValue(String(expectedNatural.target));
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeHidden();
  const stQuery = await page.inputValue('#query');
  expect(await cells(page)).toEqual((await engineTable(page, stQuery)).rows);

  // Changing orientation recomputes the far target via the engine.
  await page.selectOption('#algoPick', 'gds.shortestPath.dijkstra.stream');
  await page.selectOption('#algoOrient', 'UNDIRECTED');
  const expectedUndirected = await farthestFromEngine(0, 'UNDIRECTED');
  expect(expectedUndirected).not.toBeNull();
  expect(expectedUndirected.hops).toBeGreaterThan(1);
  await expect(page.locator('#algoTarget')).toHaveValue(String(expectedUndirected.target));

  // When nothing is reachable (Airport has no incoming edges in REVERSE), keep target and say so.
  const targetBeforeReverse = await page.inputValue('#algoTarget');
  await page.selectOption('#algoOrient', 'REVERSE');
  await expect(page.locator('#algoRun')).toBeEnabled();
  await expect(page.locator('#algoTarget')).toHaveValue(targetBeforeReverse);
  await expect(page.locator('#algoTargetHint')).toContainText('No other node is reachable');

  // Picking a target manually pins it across orientation changes.
  await page.selectOption('#algoTarget', '3');
  await expect(page.locator('#algoTargetHint')).toBeHidden();
  await page.selectOption('#algoOrient', 'NATURAL');
  await expect(page.locator('#algoTarget')).toHaveValue('3');

  expect(problems).toEqual([]);
});

test('Tarjan walkthroughs keep cut-node badges via rings, fold duplicate marks, and use accurate component wording', async ({ page }) => {
  const problems = await open(page);

  // Toy graph with two triangles joined by bridge C-D, leaf G off F, plus a separate H-I component.
  const toyGraph = {
    nodes: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'].map((name) => ({ label: 'Node', props: { name } })),
    edges: [[0, 1], [1, 2], [2, 0], [2, 3], [3, 4], [4, 5], [5, 3], [5, 6], [7, 8]]
      .map(([from, to]) => ({ from, to, type: 'LINK', props: {} }))
  };

  await page.evaluate(async (g) => {
    await window.GraphPlayground.take('Tarjan toy', { graph: g, at: null });
  }, toyGraph);
  await page.click('#modeAlgo');
  await expect(page.locator('#algoBody')).toBeVisible();

  const readDomBadges = () => page.locator('#graph .gp-node').evaluateAll((nodes) => {
    const out = {};
    for (const n of nodes) {
      const b = n.querySelector('.gp-badge');
      if (b) out[n.dataset.node] = b.textContent;
    }
    return out;
  });

  const readDomRings = () => page.locator('#graph .gp-node[data-ring="cut"]').evaluateAll((nodes) => (
    nodes.map((n) => n.dataset.node).sort()
  ));

  const seekTo = async (stepIndex) => {
    await page.locator('#seek').evaluate((el, val) => {
      el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, stepIndex + 1);
  };

  // Helper: independently rebuild expected disc/low badges at each player step from raw trace events.
  const replayToyBadges = (queryText) => page.evaluate(async (q) => {
    const { engine } = window.GraphPlayground;
    const r = await engine.query(q);
    const algo = r.trace.meta.algorithm;
    const disc = new Map();
    const low = new Map();
    const perStep = [];
    for (let i = 0; i < r.trace.steps.length; i++) {
      const s = r.trace.steps[i];
      if (s.kind === 'visit') {
        disc.set(s.node, s.value);
        low.set(s.node, s.secondary);
      } else if (s.kind === 'relax') {
        low.set(s.from, s.value);
      } else if (s.kind === 'return') {
        low.set(s.parent, s.parentLow);
        const next = r.trace.steps[i + 1];
        if (algo === 'bridges' && s.verdict === 'bridge' && next?.kind === 'mark' && next.tag === 'bridge' && (next.edges ?? []).includes(s.edge)) {
          i++;
        } else if (algo === 'articulation_points' && (s.verdict === 'articulation' || s.verdict === 'root_child') && next?.kind === 'mark' && next.tag === 'articulation' && (next.nodes ?? []).includes(s.parent)) {
          i++;
        }
      }
      const snap = {};
      for (const [n, d] of disc) snap[String(n)] = `${d}/${low.get(n)}`;
      perStep.push(snap);
    }
    return perStep;
  }, queryText);

  // Bridges on toy graph: 21 trace events fold 3 bridge marks into their return steps -> 18 player steps.
  await page.selectOption('#algoPick', 'gds.bridges.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const bridgeExpectedBadges = await replayToyBadges(await page.inputValue('#query'));
  const bridgeCount = Number(await page.locator('#seek').getAttribute('max'));
  expect(bridgeCount).toBe(18);
  expect(bridgeExpectedBadges).toHaveLength(bridgeCount);

  const bridgeTexts = [];
  for (let i = 0; i < bridgeCount; i++) {
    await seekTo(i);
    bridgeTexts.push(await page.locator('#sentence').textContent());
    expect(await readDomBadges(), `bridges step ${i + 1} badges`).toEqual(bridgeExpectedBadges[i]);
  }
  await expect(page.locator('#legend')).toContainText('Discovery / low-link');
  await expect(page.locator('#legend')).toContainText('Direction ignored in this run');
  const bridgeEndBadges = await readDomBadges();
  expect(bridgeEndBadges['1'], 'bridges B badge').toBe('1/0');
  expect(bridgeEndBadges['4'], 'bridges E badge').toBe('4/3');
  expect(bridgeEndBadges['5'], 'bridges F badge').toBe('5/3');
  expect(bridgeTexts.some((t) => t.includes("lowers C's low-link to 0"))).toBe(true);
  expect(bridgeTexts.some((t) => t.includes("lowers F's low-link to 3"))).toBe(true);
  expect(bridgeTexts.some((t) => t.includes('not a bridge') && t.includes("B's low-link becomes 0"))).toBe(true);
  expect(bridgeTexts.some((t) => t.includes('removing F-G splits its component in two'))).toBe(true);
  expect(bridgeTexts.some((t) => t.includes('removing C-D splits its component in two'))).toBe(true);
  expect(bridgeTexts.some((t) => t.includes('removing H-I splits its component in two'))).toBe(true);
  expect(bridgeTexts.some((t) => /disconnects the graph|splits the graph|Bridge found:/i.test(t))).toBe(false);

  // Return C <- D (folded bridge step) marks edge 3 as 'no' immediately; non-bridge return E <- F uses 'ret'.
  const cdIdx = bridgeTexts.findIndex((t) => t.includes('so C-D is a bridge'));
  expect(cdIdx).toBeGreaterThan(0);
  await seekTo(cdIdx);
  await expect(page.locator('#graph .gp-edge[data-edge="3"]')).toHaveAttribute('data-state', 'no');
  await expect(page.locator('#sentence')).toContainText("Back at C from D: D's low-link 3 is greater than C's discovery 2, so C-D is a bridge; removing C-D splits its component in two.");
  const notBridgeIdx = bridgeTexts.findIndex((t) => t.includes('Back at E from F'));
  expect(notBridgeIdx).toBeGreaterThan(0);
  await seekTo(notBridgeIdx);
  await expect(page.locator('#graph .gp-edge[data-edge="5"]')).toHaveAttribute('data-state', 'ret');

  // Cut nodes on toy graph: 21 trace events fold 3 cut-node marks into their return steps -> 18 player steps.
  await page.selectOption('#algoPick', 'gds.articulationPoints.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const apExpectedBadges = await replayToyBadges(await page.inputValue('#query'));
  const apCount = Number(await page.locator('#seek').getAttribute('max'));
  expect(apCount).toBe(18);
  expect(apExpectedBadges).toHaveLength(apCount);

  // Opening text introduces the term once, legend names the outer ring, and Result view uses rings without '!'.
  const apOpening = await page.locator('#sentence').textContent();
  expect(apOpening).toContain('cut node (also called an articulation point)');
  await expect(page.locator('#legend')).toContainText('Cut node (outer ring, 3)');
  await expect(page.locator('#legend')).toContainText('Direction ignored in this run');
  expect(await readDomRings()).toEqual(['2', '3', '5']);
  expect(Object.values(await readDomBadges())).not.toContain('!');

  const apTexts = [];
  for (let i = 0; i < apCount; i++) {
    await seekTo(i);
    const txt = await page.locator('#sentence').textContent();
    apTexts.push(txt);
    const stepBadges = await readDomBadges();
    expect(stepBadges, `cut-node step ${i + 1} badges`).toEqual(apExpectedBadges[i]);
    expect(Object.values(stepBadges), `no '!' badge on step ${i + 1}`).not.toContain('!');
  }
  const apEndBadges = await readDomBadges();
  expect(apEndBadges['1'], 'cut-node B badge').toBe('1/0');
  expect(apEndBadges['4'], 'cut-node E badge').toBe('4/3');
  expect(apEndBadges['5'], 'cut-node F badge').toBe('5/3');
  expect(apTexts.some((t) => t.includes('removing F splits its component'))).toBe(true);
  expect(apTexts.some((t) => t.includes('removing D splits its component'))).toBe(true);
  expect(apTexts.some((t) => t.includes('removing C splits its component'))).toBe(true);
  expect(apTexts.some((t) => t.includes('start node A now has 1 DFS child; it is a cut node only with 2 or more'))).toBe(true);
  expect(apTexts.some((t) => /articulation point|splits the graph|disconnects the graph|Cut node found:/i.test(t))).toBe(false);

  // After F is marked as a cut node, F keeps both its outer ring and its disc/low badge '5/3' on the next step.
  const fCutIdx = apTexts.findIndex((t) => t.includes('so F is a cut node'));
  expect(fCutIdx).toBeGreaterThan(0);
  await seekTo(fCutIdx);
  await expect(page.locator('#legend')).toContainText('Cut node (outer ring)');
  await expect(page.locator('#legend')).toContainText('Discovery / low-link');
  expect(await readDomRings()).toContain('5');
  expect((await readDomBadges())['5']).toBe('5/3');
  await expect(page.locator('#graph .gp-node[data-node="5"] .gp-ring')).toHaveCount(1);
  await expect(page.locator('#graph .gp-node[data-node="5"] .gp-badge-bg')).toHaveCount(1);

  await seekTo(fCutIdx + 1);
  expect(await readDomRings()).toContain('5');
  expect((await readDomBadges())['5']).toBe('5/3');

  // Measure AA contrast of the cut-node ring (non-text >= 3:1) and badge text on pill/shape (>= 4.5:1) in both themes.
  const ringContrast = await page.evaluate(async () => {
    const parseColor = (raw) => {
      const m = raw.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
      if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
      const rgb = raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      return rgb ? [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255] : [0, 0, 0];
    };
    const lum = ([r, g, b]) => {
      const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };
    const ratio = (a, b) => {
      const [la, lb] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (la + 0.05) / (lb + 0.05);
    };
    const out = {};
    for (const theme of ['light', 'dark']) {
      document.documentElement.setAttribute('data-theme', theme);
      await new Promise((r) => setTimeout(r, 350));
      const bg = parseColor(getComputedStyle(document.querySelector('#graph')).backgroundColor);
      const ring = parseColor(getComputedStyle(document.querySelector('#graph .gp-node[data-node="5"] .gp-ring')).stroke);
      const shapeFill = parseColor(getComputedStyle(document.querySelector('#graph .gp-node[data-node="5"] .gp-shape')).fill);
      const pillFill = parseColor(getComputedStyle(document.querySelector('#graph .gp-node[data-node="5"] .gp-badge-bg')).fill);
      const badgeFill = parseColor(getComputedStyle(document.querySelector('#graph .gp-node[data-node="5"] .gp-badge')).fill);
      out[theme] = {
        ringVsCanvas: ratio(ring, bg),
        badgeVsPill: ratio(badgeFill, pillFill),
        badgeVsShape: ratio(badgeFill, shapeFill)
      };
    }
    return out;
  });
  for (const theme of ['light', 'dark']) {
    expect(ringContrast[theme].ringVsCanvas, `ring contrast ${theme}`).toBeGreaterThanOrEqual(3);
    expect(ringContrast[theme].badgeVsPill, `badge pill contrast ${theme}`).toBeGreaterThanOrEqual(4.5);
    expect(ringContrast[theme].badgeVsShape, `badge shape contrast ${theme}`).toBeGreaterThanOrEqual(4.5);
  }

  // SCC on toy graph: every step shows trace disc/low, and return B <- C has B = 1/0 and E = 4/3.
  await page.selectOption('#algoPick', 'gds.scc.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const sccExpectedBadges = await replayToyBadges(await page.inputValue('#query'));
  const sccCount = Number(await page.locator('#seek').getAttribute('max'));
  expect(sccExpectedBadges).toHaveLength(sccCount);
  const sccTexts = [];
  for (let i = 0; i < sccCount; i++) {
    await seekTo(i);
    sccTexts.push(await page.locator('#sentence').textContent());
    expect(await readDomBadges(), `scc step ${i + 1} badges`).toEqual(sccExpectedBadges[i]);
  }
  await expect(page.locator('#legend')).toContainText('Discovery / low-link');
  const bcReturnIdx = sccTexts.findIndex((t) => t.includes("Back at B from C: B's low-link becomes 0."));
  expect(bcReturnIdx).toBeGreaterThan(0);
  await seekTo(bcReturnIdx);
  const sccReturnBadges = await readDomBadges();
  expect(sccReturnBadges['1'], 'scc B badge on return').toBe('1/0');
  expect(sccReturnBadges['4'], 'scc E badge on return').toBe('4/3');
  await expect(page.locator('#graph .gp-edge[data-edge="1"]')).toHaveAttribute('data-state', 'ret');

  // Star graph tests root_child (1, 2, and 3 DFS children), folded mark, and missing lowered treated as true.
  const starCheck = await page.evaluate(async () => {
    const { engine, readAlgoSteps, nodeName } = window.GraphPlayground;
    const star = {
      nodes: ['A', 'B', 'C', 'D'].map((name) => ({ label: 'Node', props: { name } })),
      edges: [[0, 1], [0, 2], [0, 3]].map(([from, to]) => ({ from, to, type: 'LINK', props: {} }))
    };
    await engine.load(star);
    const r = await engine.query("CALL gds.articulationPoints.stream({orientation: 'UNDIRECTED'})");
    const built = readAlgoSteps(r, star, nodeName);

    // Synthetic relax without lowered field must be treated as lowered: true and name the node.
    const synth = readAlgoSteps({
      columns: [],
      rows: [],
      trace: {
        meta: { algorithm: 'bridges', orientation: 'UNDIRECTED', summary: 'test', nodesInScope: 2, edgesInScope: 1 },
        steps: [
          { kind: 'visit', node: 0, value: 0, secondary: 0 },
          { kind: 'visit', node: 1, via: 0, value: 1, secondary: 1 },
          { kind: 'relax', from: 1, to: 0, edge: 0, value: 0 }
        ]
      }
    }, star, nodeName);
    return {
      rawLen: r.trace.steps.length,
      builtLen: built.steps.length,
      rootSteps: built.steps.filter((s) => s.text.includes('start node A')).map((s) => ({
        text: s.text,
        hasRingA: Boolean(s.mark.rings?.has(0))
      })),
      synthRelaxText: synth.steps[2].text,
      synthRelaxEdgeState: synth.steps[2].mark.edges.get(0)
    };
  });
  expect(starCheck.builtLen).toBe(starCheck.rawLen - 1);
  expect(starCheck.rootSteps).toHaveLength(3);
  expect(starCheck.rootSteps[0].text).toContain('1 DFS child; it is a cut node only with 2 or more');
  expect(starCheck.rootSteps[0].hasRingA).toBe(false);
  expect(starCheck.rootSteps[1].text).toContain('2 DFS children, so A is a cut node; removing A splits its component.');
  expect(starCheck.rootSteps[1].hasRingA).toBe(true);
  expect(starCheck.rootSteps[2].text).toContain('3 DFS children, and A is already a cut node.');
  expect(starCheck.rootSteps[2].hasRingA).toBe(true);
  expect(starCheck.synthRelaxText).toContain("lowers B's low-link to 0");
  expect(starCheck.synthRelaxEdgeState).toBe('path');

  expect(problems).toEqual([]);
});

test('Tarjan low-link replay matches every step on every sample graph, with contrast and 390 px layout', async ({ page }) => {
  const problems = await open(page);

  // Replay every sample graph across SCC (NATURAL, REVERSE), bridges, and articulation points.
  const replay = await page.evaluate(async () => {
    const { engine, SAMPLES, readAlgoSteps, nodeName } = window.GraphPlayground;
    const queries = [
      ['scc_natural', "CALL gds.scc.stream({orientation: 'NATURAL'})"],
      ['scc_reverse', "CALL gds.scc.stream({orientation: 'REVERSE'})"],
      ['bridges', "CALL gds.bridges.stream({orientation: 'UNDIRECTED'})"],
      ['articulation_points', "CALL gds.articulationPoints.stream({orientation: 'UNDIRECTED'})"]
    ];
    const failures = [];
    let sawNotBridge = false;
    let sawAlreadyCut = false;
    let sawNoChangeRelax = false;
    let sawFoldedMark = false;
    let totalStepsChecked = 0;

    for (const sample of SAMPLES) {
      await engine.load(sample.graph);
      for (const [label, q] of queries) {
        const res = await engine.query(q);
        if (res.error) { failures.push(`${sample.id}/${label}: error ${res.error.message}`); continue; }
        if (res.trace.cut) failures.push(`${sample.id}/${label}: trace cut short`);
        const built = readAlgoSteps(res, sample.graph, nodeName);
        const algo = res.trace.meta.algorithm;

        if (algo === 'articulation_points' && !built.opening.text.includes('cut node (also called an articulation point)')) {
          failures.push(`${sample.id}/${label}: missing opening cut-node intro`);
        }

        // Independently rebuild discovery/low-links and folded mark count from raw trace events.
        const disc = new Map();
        const low = new Map();
        const foundAPs = new Set();
        let outIdx = 0;

        for (let i = 0; i < res.trace.steps.length; i++) {
          const raw = res.trace.steps[i];
          const step = built.steps[outIdx];
          if (!step) {
            failures.push(`${sample.id}/${label}#${i}: missing built step ${outIdx}`);
            break;
          }
          totalStepsChecked++;

          let foldedBridge = false;
          if (raw.kind === 'visit') {
            disc.set(raw.node, raw.value);
            low.set(raw.node, raw.secondary);
          } else if (raw.kind === 'relax' && raw.lowered !== false) {
            low.set(raw.from, raw.value);
          } else if (raw.kind === 'return') {
            low.set(raw.parent, raw.parentLow);
            const next = res.trace.steps[i + 1];
            if (algo === 'bridges' && raw.verdict === 'bridge') {
              foldedBridge = true;
              if (next && next.kind === 'mark' && next.tag === 'bridge' && (next.edges ?? []).includes(raw.edge)) {
                sawFoldedMark = true;
                i++;
              }
            } else if (algo === 'articulation_points') {
              if (raw.verdict === 'articulation' || (raw.verdict === 'root_child' && (raw.rootChildren ?? 0) >= 2)) {
                foundAPs.add(raw.parent);
              }
              if (next && next.kind === 'mark' && next.tag === 'articulation' && (next.nodes ?? []).includes(raw.parent)) {
                for (const n of next.nodes ?? []) foundAPs.add(n);
                sawFoldedMark = true;
                i++;
              }
            }
          } else if (raw.kind === 'mark' && raw.tag === 'articulation') {
            for (const n of raw.nodes ?? []) foundAPs.add(n);
          }

          // Check badge exactness against rebuilt disc/low pairs at every step (never '!' on cut nodes).
          const expectedBadges = new Map();
          for (const [n, d] of disc) expectedBadges.set(n, `${d}/${low.get(n)}`);
          const actualBadges = step.mark.badges ?? new Map();
          if (actualBadges.size !== expectedBadges.size) {
            failures.push(`${sample.id}/${label}#${outIdx}: badge count ${actualBadges.size} vs ${expectedBadges.size}`);
          } else {
            for (const [n, exp] of expectedBadges) {
              if (actualBadges.get(n) !== exp) {
                failures.push(`${sample.id}/${label}#${outIdx}: node ${n} badge ${actualBadges.get(n)} vs ${exp}`);
                break;
              }
            }
          }

          // Check cut-node rings match foundAPs exactly.
          if (algo === 'articulation_points') {
            const actualRings = step.mark.rings ?? new Set();
            if (actualRings.size !== foundAPs.size || [...foundAPs].some((n) => !actualRings.has(n))) {
              failures.push(`${sample.id}/${label}#${outIdx}: rings mismatch`);
            }
          }

          // Check return edge state, relax naming, and copy hygiene.
          if (raw.kind === 'return') {
            const wantEdgeState = foldedBridge ? 'no' : 'ret';
            if (step.mark.edges.get(raw.edge) !== wantEdgeState) {
              failures.push(`${sample.id}/${label}#${outIdx}: return edge ${raw.edge} state ${step.mark.edges.get(raw.edge)} vs ${wantEdgeState}`);
            }
          }
          if (raw.kind === 'relax') {
            if (raw.lowered === false) {
              sawNoChangeRelax = true;
              if (step.mark.edges.get(raw.edge) !== 'keep') {
                failures.push(`${sample.id}/${label}#${outIdx}: no-change relax edge state ${step.mark.edges.get(raw.edge)}`);
              }
              if (!/can reach .+ \(discovery \d+\), but .+'s low-link is already \d+\./.test(step.text)) {
                failures.push(`${sample.id}/${label}#${outIdx}: unexpected no-change text: ${step.text}`);
              }
            } else if (!/lowers .+'s low-link to \d+/.test(step.text)) {
              failures.push(`${sample.id}/${label}#${outIdx}: relax missing node name: ${step.text}`);
            }
          }
          if (outIdx > 0 && step.text === built.steps[outIdx - 1].text) {
            failures.push(`${sample.id}/${label}#${outIdx}: repeated previous sentence`);
          }
          if (/disconnects the graph|splits the graph|articulation point/i.test(step.text)) {
            failures.push(`${sample.id}/${label}#${outIdx}: loose or inconsistent term in "${step.text}"`);
          }
          if (/[<>]|[\u2013\u2014]|undefined|NaN|#\d+/.test(step.text)) {
            failures.push(`${sample.id}/${label}#${outIdx}: disallowed symbol/token in "${step.text}"`);
          }
          if (step.text.includes('not a bridge')) sawNotBridge = true;
          if (step.text.includes('already a cut node')) sawAlreadyCut = true;
          outIdx++;
        }

        if (outIdx !== built.steps.length || built.recordedSteps !== built.steps.length) {
          failures.push(`${sample.id}/${label}: step count mismatch ${outIdx} vs ${built.steps.length}/${built.recordedSteps}`);
        }
      }
    }
    return { failures, sawNotBridge, sawAlreadyCut, sawNoChangeRelax, sawFoldedMark, totalStepsChecked };
  });

  expect(replay.failures).toEqual([]);
  expect(replay.totalStepsChecked).toBeGreaterThan(1500);
  expect(replay.sawNotBridge).toBe(true);
  expect(replay.sawAlreadyCut).toBe(true);
  expect(replay.sawNoChangeRelax).toBe(true);
  expect(replay.sawFoldedMark).toBe(true);

  // Live UI check on transit (not a bridge + already a cut node + contrast + 390 px layout).
  await page.selectOption('#sample', 'transit');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');

  await page.selectOption('#algoPick', 'gds.bridges.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  let foundNotBridge = false;
  const maxB = Number(await page.locator('#seek').getAttribute('max'));
  for (let i = 1; i <= maxB; i++) {
    await page.locator('#seek').evaluate((el, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, i);
    const txt = await page.locator('#sentence').textContent();
    if (txt.includes('not a bridge')) { foundNotBridge = true; break; }
  }
  expect(foundNotBridge).toBe(true);
  await expect(page.locator('#graph .gp-edge[data-state="ret"]')).toHaveCount(1);

  await page.selectOption('#algoPick', 'gds.articulationPoints.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  let foundAlreadyCut = false;
  const maxAP = Number(await page.locator('#seek').getAttribute('max'));
  for (let i = 1; i <= maxAP; i++) {
    await page.locator('#seek').evaluate((el, v) => { el.value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, i);
    const txt = await page.locator('#sentence').textContent();
    if (txt.includes('already a cut node')) { foundAlreadyCut = true; break; }
  }
  expect(foundAlreadyCut).toBe(true);

  // Badge pills do not collide with each other, their own labels, or visible edge labels on transit.
  await page.evaluate(() => document.fonts.ready);
  const pillOverlap = await page.evaluate(() => {
    const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const nodes = [...document.querySelectorAll('#graph .gp-node')];
    const pills = nodes.map((n) => n.querySelector('.gp-badge-bg')?.getBoundingClientRect()).filter(Boolean);
    const edgeLabels = [...document.querySelectorAll('#graph .gp-edge-text')]
      .filter((e) => e.style.visibility !== 'hidden')
      .map((e) => e.getBoundingClientRect());
    let vsPill = 0;
    let vsOwnName = 0;
    let vsEdgeLabel = 0;
    for (let i = 0; i < pills.length; i++) {
      for (let j = i + 1; j < pills.length; j++) if (overlap(pills[i], pills[j])) vsPill++;
      for (const er of edgeLabels) if (overlap(pills[i], er)) vsEdgeLabel++;
    }
    for (const n of nodes) {
      const p = n.querySelector('.gp-badge-bg')?.getBoundingClientRect();
      const t = n.querySelector('.gp-node-text')?.getBoundingClientRect();
      if (p && t && overlap(p, t)) vsOwnName++;
    }
    return { pillCount: pills.length, vsPill, vsOwnName, vsEdgeLabel };
  });
  expect(pillOverlap.pillCount).toBeGreaterThan(0);
  expect(pillOverlap.vsPill).toBe(0);
  expect(pillOverlap.vsOwnName).toBe(0);
  expect(pillOverlap.vsEdgeLabel).toBe(0);

  // Both themes pass WCAG AA contrast on Tarjan step copy, legend, and metadata.
  await expectContrastAA(page, '#sentence, #counts, #legend span, #algoResultMeta span, #resultSummary');

  // 390 px viewport has no horizontal overflow while viewing a Tarjan return step in both themes.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.click(`[data-theme-toggle="${theme}"]`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `tarjan 390px ${theme}`).toBeLessThanOrEqual(0);
  }

  expect(problems).toEqual([]);
});

test('large imported graph (1,500 nodes, 4,000 edges) completes bridges, cut nodes, and SCC and ends cut traces cleanly', async ({ page }) => {
  const problems = await open(page);

  // Build 3 directed cycles with intra-block chords (sizes 600, 450, 450 = 1,500 nodes;
  // 4,000 edges total) joined by two one-way bridges added last: N0 -> N600 and N601 -> N1050.
  // Ground truth: 2 bridges, 4 cut nodes (N0, N600, N601, N1050), 3 SCCs (600, 450, 450).
  // Block 0 alone generates > 2,000 trace events before N0 explores N0 -> N600, so Blocks 1-2
  // (900 nodes) and both bridges fall past the 2,000-event trace limit.
  const csvLines = ['from,to,type'];
  const addEdge = (u, v) => csvLines.push(`N${u},N${v},LINK`);
  const blocks = [
    { base: 0, size: 600, extraStride7: 600 },
    { base: 600, size: 450, extraStride7: 200 },
    { base: 1050, size: 450, extraStride7: 198 }
  ];
  let edgeCount = 0;
  for (const { base, size, extraStride7 } of blocks) {
    for (let i = 0; i < size; i++) { addEdge(base + i, base + ((i + 1) % size)); edgeCount++; }
    for (let i = 0; i < size; i++) { addEdge(base + i, base + ((i + 2) % size)); edgeCount++; }
    for (let i = 0; i < extraStride7; i++) { addEdge(base + i, base + ((i + 7) % size)); edgeCount++; }
  }
  addEdge(0, 600);
  addEdge(601, 1050);
  edgeCount += 2;
  expect(edgeCount).toBe(4000);

  await page.click('#mineOpen');
  await page.setInputFiles('#importFiles', {
    name: 'large-tarjan.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvLines.join('\n'))
  });
  await expect(page.locator('#importState')).toHaveText('1,500 nodes and 4,000 relationships.', { timeout: 20000 });
  await page.click('#importMake');
  await expect(page.locator('#sample')).toHaveValue('loose');

  await page.click('#modeAlgo');
  await expect(page.locator('#algoBody')).toBeVisible();

  const seekToMax = async () => {
    const max = Number(await page.locator('#seek').getAttribute('max'));
    await page.locator('#seek').evaluate((el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, max);
    return max;
  };

  // Verify the engine result and cut-trace invariants directly from the imported graph.
  const verifyCutInvariants = async (queryText) => page.evaluate(async (q) => {
    const { engine, current, readAlgoSteps, nodeName } = window.GraphPlayground;
    const g = current().graph;
    const r = await engine.query(q);
    const built = readAlgoSteps(r, g, nodeName);

    // Collect nodes touched within the recorded trace (up to the 2,000-event limit).
    const visitedInTrace = new Set();
    for (const s of r.trace.steps) {
      if (s.kind === 'visit') visitedInTrace.add(s.node);
      else if (s.kind === 'relax') { visitedInTrace.add(s.from); visitedInTrace.add(s.to); }
      else if (s.kind === 'return') { visitedInTrace.add(s.parent); visitedInTrace.add(s.child); }
      else if (s.kind === 'mark') for (const n of s.nodes ?? []) visitedInTrace.add(n);
    }

    const lastRecorded = built.steps[built.recordedSteps - 1];
    const cutStep = built.steps[built.steps.length - 1];
    const extraBadgeNodes = [...(cutStep.mark.badges?.keys() ?? [])].filter((n) => !visitedInTrace.has(n));
    const extraRingNodes = [...(cutStep.mark.rings ?? [])].filter((n) => !visitedInTrace.has(n));
    const sameBadges = cutStep.mark.badges.size === lastRecorded.mark.badges.size
      && [...lastRecorded.mark.badges].every(([n, v]) => cutStep.mark.badges.get(n) === v);

    return {
      error: r.error ?? null,
      rowCount: r.rows.length,
      rows: r.rows,
      columns: r.columns,
      cut: Boolean(r.trace.cut),
      rawStepCount: r.trace.steps.length,
      recordedSteps: built.recordedSteps,
      totalSteps: built.steps.length,
      cutNotice: Boolean(cutStep.cutNotice),
      cutText: cutStep.text,
      visitedCount: visitedInTrace.size,
      visitedIds: [...visitedInTrace],
      totalNodes: g.nodes.length,
      extraBadgeNodes,
      extraRingNodes,
      sameBadges,
      names: g.nodes.map((n) => nodeName(n))
    };
  }, queryText);

  const domBadgedNodes = () => page.locator('#graph .gp-node').evaluateAll((nodes) => (
    nodes.filter((n) => n.querySelector('.gp-badge')).map((n) => Number(n.dataset.node))
  ));

  // 1. Bridges: exactly 2 bridges (N0-N600 and N601-N1050).
  await page.selectOption('#algoPick', 'gds.bridges.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeHidden();
  const bCheck = await verifyCutInvariants(await page.inputValue('#query'));
  expect(bCheck.error).toBeNull();
  expect(bCheck.cut).toBe(true);
  expect(bCheck.rawStepCount).toBe(2000);
  expect(bCheck.totalSteps).toBe(bCheck.recordedSteps + 1);
  expect(bCheck.cutNotice).toBe(true);
  expect(bCheck.visitedCount).toBeLessThan(bCheck.totalNodes);
  expect(bCheck.extraBadgeNodes).toEqual([]);
  expect(bCheck.sameBadges).toBe(true);
  const bridgePairs = bCheck.rows.map((row) => [bCheck.names[row[0].node], bCheck.names[row[1].node]].sort().join('-')).sort();
  expect(bridgePairs).toEqual(['N0-N600', 'N1050-N601']);
  expect(await cells(page)).toHaveLength(2);
  await expect(page.locator('#sentence')).toContainText('before the trace limit');
  const maxB = await seekToMax();
  expect(maxB).toBe(bCheck.totalSteps);
  await expect(page.locator('#sentence')).toContainText('Step-through stopped at the 2,000-event trace limit; the result table is complete.');
  await expect(page.locator('#counts')).toContainText(`Stopped after ${bCheck.recordedSteps.toLocaleString('en-US')} steps (trace limit). Results are complete.`);
  const bVisited = new Set(bCheck.visitedIds);
  expect((await domBadgedNodes()).filter((id) => !bVisited.has(id))).toEqual([]);

  // 2. Cut nodes: exactly 4 cut nodes (N0, N600, N601, N1050).
  await page.selectOption('#algoPick', 'gds.articulationPoints.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeHidden();
  const aCheck = await verifyCutInvariants(await page.inputValue('#query'));
  expect(aCheck.error).toBeNull();
  expect(aCheck.cut).toBe(true);
  expect(aCheck.rawStepCount).toBe(2000);
  expect(aCheck.totalSteps).toBe(aCheck.recordedSteps + 1);
  expect(aCheck.cutNotice).toBe(true);
  expect(aCheck.visitedCount).toBeLessThan(aCheck.totalNodes);
  expect(aCheck.extraBadgeNodes).toEqual([]);
  expect(aCheck.extraRingNodes).toEqual([]);
  expect(aCheck.sameBadges).toBe(true);
  const cutNames = aCheck.rows.map((row) => aCheck.names[row[0].node]).sort();
  expect(cutNames).toEqual(['N0', 'N1050', 'N600', 'N601']);
  expect(await cells(page)).toHaveLength(4);
  const maxA = await seekToMax();
  expect(maxA).toBe(aCheck.totalSteps);
  await expect(page.locator('#sentence')).toContainText('Step-through stopped at the 2,000-event trace limit; the result table is complete.');
  await expect(page.locator('#counts')).toContainText('Results are complete.');
  const aVisited = new Set(aCheck.visitedIds);
  expect((await domBadgedNodes()).filter((id) => !aVisited.has(id))).toEqual([]);

  // 3. SCC: all 1,500 nodes assigned to 3 exact SCCs (0..599, 600..1049, 1050..1499).
  await page.selectOption('#algoPick', 'gds.scc.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeHidden();
  const sCheck = await verifyCutInvariants(await page.inputValue('#query'));
  expect(sCheck.error).toBeNull();
  expect(sCheck.cut).toBe(true);
  expect(sCheck.rawStepCount).toBe(2000);
  expect(sCheck.totalSteps).toBe(sCheck.recordedSteps + 1);
  expect(sCheck.cutNotice).toBe(true);
  expect(sCheck.visitedCount).toBeLessThan(sCheck.totalNodes);
  expect(sCheck.extraBadgeNodes).toEqual([]);
  expect(sCheck.sameBadges).toBe(true);
  expect(sCheck.rowCount).toBe(1500);
  const byBlock = [new Set(), new Set(), new Set()];
  for (const row of sCheck.rows) {
    const num = Number(sCheck.names[row[0].node].slice(1));
    const blockIdx = num < 600 ? 0 : num < 1050 ? 1 : 2;
    byBlock[blockIdx].add(row[1]);
  }
  expect(byBlock.map((s) => s.size)).toEqual([1, 1, 1]);
  expect(new Set(byBlock.map((s) => [...s][0])).size).toBe(3);
  await expect(page.locator('#resultSummary')).toContainText('1,500 rows');
  const maxS = await seekToMax();
  expect(maxS).toBe(sCheck.totalSteps);
  await expect(page.locator('#sentence')).toContainText('Step-through stopped at the 2,000-event trace limit; the result table is complete.');
  await expect(page.locator('#counts')).toContainText('Results are complete.');
  const sVisited = new Set(sCheck.visitedIds);
  expect((await domBadgedNodes()).filter((id) => !sVisited.has(id))).toEqual([]);

  expect(problems).toEqual([]);
});

test('edge arrows match run orientation: none on UNDIRECTED, reversed on REVERSE, arrows on NATURAL and normal view', async ({ page }) => {
  const problems = await open(page);

  await page.selectOption('#sample', 'transit');
  await expect(page.locator('#resultSummary')).toContainText('rows');

  const inspectEdges = () => page.evaluate(() => {
    const svg = document.querySelector('#graph');
    const lines = [...document.querySelectorAll('#graph .gp-line')];
    const markers = lines.map((l) => getComputedStyle(l).markerEnd);
    const parseEndpoints = (d) => {
      const m = /^M([-\d.]+)\s+([-\d.]+)Q([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)$/.exec(d || '');
      return m ? { start: [Number(m[1]), Number(m[2])], end: [Number(m[5]), Number(m[6])] } : null;
    };
    return {
      attr: svg.getAttribute('data-orientation'),
      total: lines.length,
      noneCount: markers.filter((m) => m === 'none').length,
      arrowCount: markers.filter((m) => m.includes('gp-arrow-')).length,
      first: parseEndpoints(lines[0]?.getAttribute('d'))
    };
  });

  // Normal graph view outside an algorithm run keeps single-headed arrows.
  const normal = await inspectEdges();
  expect(normal.attr).toBeNull();
  expect(normal.total).toBeGreaterThan(0);
  expect(normal.arrowCount).toBe(normal.total);
  expect(normal.noneCount).toBe(0);

  // UNDIRECTED bridges run draws no arrowheads in Result view, walkthrough steps, and row selection.
  await page.click('#modeAlgo');
  await page.selectOption('#algoPick', 'gds.bridges.stream');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });

  const bridgesResult = await inspectEdges();
  expect(bridgesResult.attr).toBe('UNDIRECTED');
  expect(bridgesResult.noneCount).toBe(bridgesResult.total);
  expect(bridgesResult.arrowCount).toBe(0);
  await expect(page.locator('#legend')).toContainText('Direction ignored in this run');

  await page.click('#stepOn');
  const bridgesStep = await inspectEdges();
  expect(bridgesStep.attr).toBe('UNDIRECTED');
  expect(bridgesStep.noneCount).toBe(bridgesStep.total);
  expect(bridgesStep.arrowCount).toBe(0);
  await expect(page.locator('#legend')).toContainText('Direction ignored in this run');

  await page.locator('#results tbody tr').first().click();
  const bridgesRow = await inspectEdges();
  expect(bridgesRow.attr).toBe('UNDIRECTED');
  expect(bridgesRow.noneCount).toBe(bridgesRow.total);
  await expect(page.locator('#legend')).toContainText('Direction ignored in this run');

  // Changing the algorithm/orientation dropdown without running leaves the displayed UNDIRECTED run alone.
  await page.selectOption('#algoPick', 'gds.scc.stream');
  await page.selectOption('#algoOrient', 'NATURAL');
  expect((await inspectEdges()).noneCount).toBe(bridgesResult.total);

  // NATURAL SCC draws single-headed arrows and omits the undirected legend note.
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const sccNat = await inspectEdges();
  expect(sccNat.attr).toBe('NATURAL');
  expect(sccNat.arrowCount).toBe(sccNat.total);
  expect(sccNat.noneCount).toBe(0);
  expect(sccNat.first.start).toEqual(normal.first.start);
  expect(sccNat.first.end).toEqual(normal.first.end);
  await expect(page.locator('#legend')).not.toContainText('Direction ignored in this run');

  await page.click('#stepOn');
  const sccNatStep = await inspectEdges();
  expect(sccNatStep.arrowCount).toBe(sccNatStep.total);
  expect(sccNatStep.noneCount).toBe(0);

  // REVERSE SCC keeps single-headed arrows and reverses their drawn direction.
  await page.selectOption('#algoOrient', 'REVERSE');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const sccRev = await inspectEdges();
  expect(sccRev.attr).toBe('REVERSE');
  expect(sccRev.arrowCount).toBe(sccRev.total);
  expect(sccRev.noneCount).toBe(0);
  // Start of reversed path is near the normal end, and end of reversed path is near the normal start.
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  expect(dist(sccRev.first.start, normal.first.end)).toBeLessThan(dist(sccRev.first.start, normal.first.start));
  expect(dist(sccRev.first.end, normal.first.start)).toBeLessThan(dist(sccRev.first.end, normal.first.end));
  await expect(page.locator('#legend')).toContainText('Arrows reversed in this run');

  // UNDIRECTED PageRank and manual UNDIRECTED Dijkstra query also drop arrowheads from the run's orientation.
  await page.selectOption('#algoPick', 'gds.pageRank.stream');
  await page.selectOption('#algoOrient', 'UNDIRECTED');
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const prUndir = await inspectEdges();
  expect(prUndir.attr).toBe('UNDIRECTED');
  expect(prUndir.noneCount).toBe(prUndir.total);
  await expect(page.locator('#legend')).toContainText('PageRank');
  await expect(page.locator('#legend')).toContainText('Direction ignored in this run');

  await page.fill('#query', "CALL gds.shortestPath.dijkstra.stream({orientation: 'UNDIRECTED', relationshipWeightProperty: 'minutes', sourceNode: 0, targetNode: 5})");
  await page.click('#run');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const manualUndir = await inspectEdges();
  expect(manualUndir.attr).toBe('UNDIRECTED');
  expect(manualUndir.noneCount).toBe(manualUndir.total);
  await expect(page.locator('#legend')).toContainText('Direction ignored in this run');

  // Contrast AA in both themes and 390 px layout with undirected legend active.
  await expectContrastAA(page, '#legend span, #sentence, #counts, #algoResultMeta span');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.click(`[data-theme-toggle="${theme}"]`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `undirected 390px ${theme}`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // Leaving algorithm mode (Walk tab or a normal MATCH query) restores normal single-headed arrows.
  await page.click('#modeWalk');
  const afterWalk = await inspectEdges();
  expect(afterWalk.attr).toBeNull();
  expect(afterWalk.arrowCount).toBe(afterWalk.total);
  expect(afterWalk.noneCount).toBe(0);

  await page.click('#modeAlgo');
  const backToAlgo = await inspectEdges();
  expect(backToAlgo.attr).toBe('UNDIRECTED');
  expect(backToAlgo.noneCount).toBe(backToAlgo.total);

  await page.fill('#query', 'MATCH (a:Station)-[r]->(b:Station) RETURN a.name, b.name LIMIT 5');
  await page.click('#run');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  const afterMatch = await inspectEdges();
  expect(afterMatch.attr).toBeNull();
  expect(afterMatch.arrowCount).toBe(afterMatch.total);
  expect(afterMatch.noneCount).toBe(0);

  expect(problems).toEqual([]);
});

test('Stoer-Wagner additions and merges match independent graph replay, toggle compact mode, and handle orderOmitted', async ({ page }) => {
  const problems = await open(page);

  // Independently replay Stoer-Wagner phases from sample.graph (not from page helpers)
  // on both transit (unit weight 1) and water (capacity weight).
  const replay = await page.evaluate(async () => {
    const { engine, SAMPLES, readAlgoSteps, nodeName } = window.GraphPlayground;
    const failures = [];
    const stats = {};

    const runs = [
      { id: 'transit', prop: null, query: "CALL gds.minCut.stoerWagner.stream({orientation: 'UNDIRECTED', assumeUnitWeight: true})" },
      { id: 'water', prop: 'capacity', query: "CALL gds.minCut.stoerWagner.stream({orientation: 'UNDIRECTED', relationshipWeightProperty: 'capacity'})" }
    ];

    for (const cfg of runs) {
      const sample = SAMPLES.find((s) => s.id === cfg.id);
      const g = sample.graph;
      const who = (i) => nodeName(g.nodes[i]);
      const edgeW = (e) => (cfg.prop ? Number(e.props[cfg.prop]) : 1);

      await engine.load(g);
      const res = await engine.query(cfg.query);
      if (res.error) { failures.push(`${cfg.id}: ${res.error.message}`); continue; }

      const detailed = readAlgoSteps(res, g, nodeName, { showAdditions: true });
      const compact = readAlgoSteps(res, g, nodeName, { showAdditions: false });

      // Independently track active groups (rep -> array of member node ids).
      const groups = new Map(g.nodes.map((_, i) => [i, [i]]));
      let dIdx = 0;
      let cIdx = 0;
      let phase = 0;
      let sawMergedGroupName = false;

      const sumBetween = (setA, setB) => {
        let total = 0;
        const edgeIds = [];
        g.edges.forEach((e, idx) => {
          if ((setA.has(e.from) && setB.has(e.to)) || (setA.has(e.to) && setB.has(e.from))) {
            total += edgeW(e);
            edgeIds.push(idx);
          }
        });
        return { total, edgeIds };
      };

      for (const s of res.trace.steps) {
        if (s.kind === 'contract') {
          phase++;
          const n = s.order.length;
          if (n !== groups.size) failures.push(`${cfg.id} p${phase}: order length ${n} vs ${groups.size}`);
          if (s.weights[0] !== null) failures.push(`${cfg.id} p${phase}: first weight not null`);
          if (s.order[n - 2] !== s.into || s.order[n - 1] !== s.merged) {
            failures.push(`${cfg.id} p${phase}: last two ${s.order.slice(-2)} vs [${s.into}, ${s.merged}]`);
          }

          const inSet = new Set();
          const expectedBadges = new Map();
          const remaining = new Set(groups.keys());

          for (let k = 0; k < n; k++) {
            const rep = s.order[k];
            const members = groups.get(rep);
            const memberSet = new Set(members);
            const step = detailed.steps[dIdx++];
            if (!step) { failures.push(`${cfg.id} p${phase} add ${k}: missing step`); break; }
            for (const m of members) expectedBadges.set(m, String(k + 1));

            // Merged groups must show more than just a single representative name.
            if (members.length >= 2) {
              sawMergedGroupName = true;
              if (!step.text.includes(who(members[0])) || !step.text.includes(who(members[1]))) {
                failures.push(`${cfg.id} p${phase} add ${k}: merged group not named by members in "${step.text}"`);
              }
            } else if (!step.text.includes(who(members[0]))) {
              failures.push(`${cfg.id} p${phase} add ${k}: missing node name in "${step.text}"`);
            }

            if (k === 0) {
              if (!step.text.includes('start the set with')) {
                failures.push(`${cfg.id} p${phase} add 0: missing start wording in "${step.text}"`);
              }
              if (step.mark.edges.size !== 0) failures.push(`${cfg.id} p${phase} add 0: unexpected edges`);
            } else {
              const { total, edgeIds } = sumBetween(memberSet, inSet);
              if (Math.abs(s.weights[k] - total) > 1e-9) {
                failures.push(`${cfg.id} p${phase} add ${k}: weight ${s.weights[k]} vs rebuilt ${total}`);
              }
              for (const otherRep of remaining) {
                const otherW = sumBetween(new Set(groups.get(otherRep)), inSet).total;
                if (otherW > total + 1e-9) {
                  failures.push(`${cfg.id} p${phase} add ${k}: remaining ${otherRep} has ${otherW} > ${total}`);
                }
              }
              if (!step.text.includes('no remaining group has more') || !step.text.includes(String(total))) {
                failures.push(`${cfg.id} p${phase} add ${k}: text missing weight/maximality in "${step.text}"`);
              }
              const actualEdges = [...step.mark.edges.entries()].filter(([, st]) => st === 'try').map(([id]) => id).sort((a, b) => a - b);
              if (JSON.stringify(actualEdges) !== JSON.stringify(edgeIds.sort((a, b) => a - b))) {
                failures.push(`${cfg.id} p${phase} add ${k}: edge marks ${actualEdges} vs ${edgeIds}`);
              }
            }

            for (const m of inSet) {
              if (step.mark.nodes.get(m) !== 'wait') failures.push(`${cfg.id} p${phase} add ${k}: inSet node ${m} not wait`);
            }
            for (const m of members) {
              if (step.mark.nodes.get(m) !== 'try') failures.push(`${cfg.id} p${phase} add ${k}: added node ${m} not try`);
            }
            if (step.mark.badges.size !== expectedBadges.size) {
              failures.push(`${cfg.id} p${phase} add ${k}: badge count ${step.mark.badges.size} vs ${expectedBadges.size}`);
            } else {
              for (const [nodeId, badge] of expectedBadges) {
                if (step.mark.badges.get(nodeId) !== badge) {
                  failures.push(`${cfg.id} p${phase} add ${k}: badge on ${nodeId} is ${step.mark.badges.get(nodeId)} vs ${badge}`);
                  break;
                }
              }
            }

            remaining.delete(rep);
            for (const m of members) inSet.add(m);
          }

          // Check contraction step in both detailed and compact modes.
          const mergedMembers = groups.get(s.merged);
          const intoMembers = groups.get(s.into);
          const mergedSet = new Set(mergedMembers);
          const otherSet = new Set(g.nodes.map((_, i) => i).filter((i) => !mergedSet.has(i)));
          const rebuiltCut = sumBetween(mergedSet, otherSet);
          if (Math.abs(s.cutWeight - rebuiltCut.total) > 1e-9) {
            failures.push(`${cfg.id} p${phase} contract: cutWeight ${s.cutWeight} vs rebuilt ${rebuiltCut.total}`);
          }

          const dContract = detailed.steps[dIdx++];
          const cContract = compact.steps[cIdx++];
          for (const [modeLabel, st] of [['detailed', dContract], ['compact', cContract]]) {
            if (!st) { failures.push(`${cfg.id} p${phase} ${modeLabel}: missing contract step`); continue; }
            if (/contract into/i.test(st.text)) failures.push(`${cfg.id} p${phase} ${modeLabel}: old "contract into" wording`);
            if (!st.text.includes('last group added') || !st.text.includes(`were the last two added, and no cut that separates them weighs less than`) || !st.text.endsWith('so they merge.')) {
              failures.push(`${cfg.id} p${phase} ${modeLabel}: missing plain-words merge reason in "${st.text}"`);
            }
            if (!st.text.includes(String(rebuiltCut.total))) {
              failures.push(`${cfg.id} p${phase} ${modeLabel}: missing cut weight in "${st.text}"`);
            }
            if (mergedMembers.length >= 2 && (!st.text.includes(who(mergedMembers[0])) || !st.text.includes(who(mergedMembers[1])))) {
              failures.push(`${cfg.id} p${phase} ${modeLabel}: merged X not named by members`);
            }
            if (intoMembers.length >= 2 && (!st.text.includes(who(intoMembers[0])) || !st.text.includes(who(intoMembers[1])))) {
              failures.push(`${cfg.id} p${phase} ${modeLabel}: merged Y not named by members`);
            }
            const cutEdgesMarked = [...st.mark.edges.entries()].filter(([, v]) => v === 'no').map(([id]) => id).sort((a, b) => a - b);
            if (JSON.stringify(cutEdgesMarked) !== JSON.stringify(rebuiltCut.edgeIds.sort((a, b) => a - b))) {
              failures.push(`${cfg.id} p${phase} ${modeLabel}: cut edges ${cutEdgesMarked} vs ${rebuiltCut.edgeIds}`);
            }
            if (/[\u2013\u2014]|undefined|NaN/.test(st.text)) {
              failures.push(`${cfg.id} p${phase} ${modeLabel}: bad chars in "${st.text}"`);
            }
          }
          if (cContract && (!cContract.text.includes('order ') || !cContract.text.includes('(start)'))) {
            failures.push(`${cfg.id} p${phase} compact: missing order summary in "${cContract.text}"`);
          }

          groups.set(s.into, [...intoMembers, ...mergedMembers]);
          groups.delete(s.merged);
        } else if (s.kind === 'cut') {
          dIdx++;
          cIdx++;
        }
      }

      if (dIdx !== detailed.steps.length) failures.push(`${cfg.id}: detailed step count ${dIdx} vs ${detailed.steps.length}`);
      if (cIdx !== compact.steps.length) failures.push(`${cfg.id}: compact step count ${cIdx} vs ${compact.steps.length}`);
      if (!sawMergedGroupName) failures.push(`${cfg.id}: never checked a multi-member group`);
      stats[cfg.id] = { detailed: detailed.steps.length, compact: compact.steps.length, phases: phase };
    }

    // Crafted trace with orderOmitted: true on phase 2 after a merge in phase 1.
    const mini = {
      nodes: ['Alpha', 'Beta', 'Gamma'].map((name) => ({ label: 'N', props: { name } })),
      edges: [
        { from: 0, to: 1, type: 'E', props: {} },
        { from: 1, to: 2, type: 'E', props: {} },
        { from: 0, to: 2, type: 'E', props: {} }
      ]
    };
    const crafted = readAlgoSteps({
      columns: [],
      rows: [],
      trace: {
        meta: { algorithm: 'stoer_wagner', orientation: 'UNDIRECTED', summary: 'test', nodesInScope: 3, edgesInScope: 3 },
        steps: [
          { kind: 'contract', merged: 1, into: 0, cutWeight: 2, best: true, order: [2, 0, 1], weights: [null, 1, 2] },
          { kind: 'contract', merged: 2, into: 0, cutWeight: 2, best: false, orderOmitted: true },
          { kind: 'cut', cutValue: 2, sideA: [1], sideB: [0, 2], cutEdges: [0, 1] }
        ]
      }
    }, mini, nodeName, { showAdditions: true });

    return {
      failures,
      stats,
      omittedStep: crafted.steps[4]?.text ?? '',
      omittedBadgeCount: crafted.steps[4]?.mark?.badges?.size ?? -1
    };
  });

  expect(replay.failures).toEqual([]);
  expect(replay.stats.transit.detailed).toBe(118);
  expect(replay.stats.transit.compact).toBe(14);
  expect(replay.stats.water.detailed).toBe(43);
  expect(replay.stats.water.compact).toBe(8);
  expect(replay.omittedStep).toContain('addition order was left out');
  expect(replay.omittedStep).toContain('{Alpha, Beta}');
  expect(replay.omittedStep).toContain('Gamma');
  expect(replay.omittedBadgeCount).toBe(0);

  // Live UI check on transit: checkbox defaults on (~118 steps), toggling off gives 14 steps.
  await page.selectOption('#sample', 'transit');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await page.selectOption('#algoPick', 'gds.minCut.stoerWagner.stream');
  await expect(page.locator('#algoShowAdditions')).toBeChecked();
  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#algoSwRow')).toBeVisible();
  await expect(page.locator('#seek')).toHaveAttribute('max', '118');

  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toContainText('Phase 1 (1 of 14): start the set with');
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toContainText('no remaining group has more');
  await expect(page.locator('#graph .gp-edge[data-state="try"]')).toHaveCount(1);
  await expect(page.locator('#legend')).toContainText('Order added');

  // Uncheck "Show each addition" -> compact 14 steps (13 phases + 1 cut), still stating order and weights.
  await page.uncheck('#algoShowAdditions');
  await expect(page.locator('#seek')).toHaveAttribute('max', '14');
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toContainText('Phase 1: order ');
  await expect(page.locator('#sentence')).toContainText('no cut that separates them weighs less than');
  await expect(page.locator('#graph .gp-edge[data-state="no"]')).toHaveCount(2);

  // Re-check restores 118 steps.
  await page.check('#algoShowAdditions');
  await expect(page.locator('#seek')).toHaveAttribute('max', '118');

  // AA contrast in both themes and 390 px layout for the new toggle and captions.
  await expectContrastAA(page, '#algoSwRow label, #sentence, #counts, #legend span');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.click(`[data-theme-toggle="${theme}"]`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `sw 390px ${theme}`).toBeLessThanOrEqual(0);
  }

  expect(problems).toEqual([]);
});

test('Water network has no crossings, preselects S and T, really undoes flow, and matches independent net-flow replay', async ({ page }) => {
  const problems = await open(page);

  // Check Water network geometry (zero crossings) and replay net flow independently from the graph.
  const flowCheck = await page.evaluate(async () => {
    const { engine, SAMPLES, layout, readAlgoSteps, nodeName } = window.GraphPlayground;
    const water = SAMPLES.find((s) => s.id === 'water');
    const g = water.graph;
    const pts = layout(g, water.places);
    const ccw = (a, b, c) => (c[1] - a[1]) * (b[0] - a[0]) - (b[1] - a[1]) * (c[0] - a[0]);
    let crossings = 0;
    for (let i = 0; i < g.edges.length; i++) {
      for (let j = i + 1; j < g.edges.length; j++) {
        const e1 = g.edges[i], e2 = g.edges[j];
        if (e1.from === e2.from || e1.from === e2.to || e1.to === e2.from || e1.to === e2.to) continue;
        const p1 = pts[e1.from], p2 = pts[e1.to], p3 = pts[e2.from], p4 = pts[e2.to];
        if (ccw(p1, p3, p4) * ccw(p2, p3, p4) < 0 && ccw(p1, p2, p3) * ccw(p1, p2, p4) < 0) crossings++;
      }
    }

    const replayFlow = (graph, res, src, dst, undirected = false) => {
      const fails = [];
      const built = readAlgoSteps(res, graph, nodeName);
      // Track net directed flow along ordered pairs u -> v.
      const net = new Map();
      const key = (u, v) => `${u}->${v}`;
      const cap = new Map();
      for (const e of graph.edges) {
        const w = Number(e.props.capacity ?? 1);
        cap.set(key(e.from, e.to), (cap.get(key(e.from, e.to)) ?? 0) + w);
        if (undirected) cap.set(key(e.to, e.from), (cap.get(key(e.to, e.from)) ?? 0) + w);
      }
      let sawFullUndo = false;
      let sawPartUndo = false;
      let sawPlainPush = false;
      let lastTotal = 0;

      res.trace.steps.forEach((s, idx) => {
        const step = built.steps[idx];
        if (!step) { fails.push(`step ${idx}: missing`); return; }
        if (s.kind === 'augment') {
          const eps = Math.abs(s.flow) * 1e-9;
          let stepHasUndo = false;
          for (let k = 0; k < s.edges.length; k++) {
            const u = s.nodes[k];
            const v = s.nodes[k + 1];
            const rev = Math.max(0, net.get(key(v, u)) ?? 0);
            const expUndone = Math.min(s.flow, rev);
            if (Math.abs((s.undone[k] ?? 0) - expUndone) > eps) {
              fails.push(`step ${idx} link ${k}: undone ${s.undone[k]} vs rebuilt ${expUndone}`);
            }
            // Update net flow: first cancel reverse flow, then add forward flow.
            const cancel = Math.min(s.flow, rev);
            const forward = s.flow - cancel;
            if (cancel > 0) net.set(key(v, u), rev - cancel);
            if (forward > 0) net.set(key(u, v), (net.get(key(u, v)) ?? 0) + forward);
            if ((net.get(key(u, v)) ?? 0) > (cap.get(key(u, v)) ?? 0) + eps) {
              fails.push(`step ${idx} link ${k}: exceeded capacity on ${u}->${v}`);
            }

            const edgeState = step.mark.edges.get(s.edges[k]);
            if (expUndone <= eps) {
              if (edgeState !== 'path') fails.push(`step ${idx} link ${k}: new-flow edge state ${edgeState}`);
            } else if (s.flow - expUndone <= eps) {
              stepHasUndo = true;
              sawFullUndo = true;
              if (edgeState !== 'undo') fails.push(`step ${idx} link ${k}: full-undo edge state ${edgeState}`);
              const phrase = `sends ${s.flow} back along ${nodeName(graph.nodes[u])} to ${nodeName(graph.nodes[v])}, undoing earlier flow`;
              if (!step.text.includes(phrase)) fails.push(`step ${idx} link ${k}: missing "${phrase}" in "${step.text}"`);
            } else {
              stepHasUndo = true;
              sawPartUndo = true;
              if (edgeState !== 'undo-mix') fails.push(`step ${idx} link ${k}: part-undo edge state ${edgeState}`);
              if (!step.text.includes(`sends ${expUndone} back along ${nodeName(graph.nodes[u])} to ${nodeName(graph.nodes[v])}, undoing earlier flow, and sends ${s.flow - expUndone} new flow`)) {
                fails.push(`step ${idx} link ${k}: missing partial undo text in "${step.text}"`);
              }
            }
          }
          if (!stepHasUndo) {
            sawPlainPush = true;
            if (step.text.includes('Takes flow back')) fails.push(`step ${idx}: plain push should not mention taking flow back`);
          }
          // Flow conservation across all nodes and total flow at source/target.
          const bal = new Array(graph.nodes.length).fill(0);
          for (const [kStr, val] of net) {
            const [u, v] = kStr.split('->').map(Number);
            bal[u] += val;
            bal[v] -= val;
          }
          if (Math.abs(bal[src] - s.totalFlow) > 1e-9 || Math.abs(bal[dst] + s.totalFlow) > 1e-9) {
            fails.push(`step ${idx}: source/sink net ${bal[src]}/${bal[dst]} vs totalFlow ${s.totalFlow}`);
          }
          for (let i = 0; i < graph.nodes.length; i++) {
            if (i !== src && i !== dst && Math.abs(bal[i]) > 1e-9) {
              fails.push(`step ${idx}: conservation violated at node ${i} (${bal[i]})`);
            }
          }
          lastTotal = s.totalFlow;
        } else if (s.kind === 'cut') {
          const cutCap = (s.cutEdges ?? []).reduce((acc, eId) => acc + Number(graph.edges[eId].props.capacity ?? 1), 0);
          if (Math.abs(cutCap - s.cutValue) > 1e-9 || Math.abs(s.cutValue - lastTotal) > 1e-9) {
            fails.push(`cut: cutCap=${cutCap}, cutValue=${s.cutValue}, lastTotal=${lastTotal}`);
          }
        }
      });
      return { fails, sawFullUndo, sawPartUndo, sawPlainPush, lastTotal, steps: built.steps.length };
    };

    await engine.load(g);
    const waterRes = await engine.query("CALL gds.minCut.st.stream({orientation: 'NATURAL', relationshipWeightProperty: 'capacity', sourceNode: 0, targetNode: 7})");
    const waterReplay = replayFlow(g, waterRes, 0, 7);

    // Undirected graph that triggers partly-both (undone = 3, new = 5, flow = 8) in the real engine.
    const mixedGraph = {
      nodes: ['S', 'A', 'B', 'C', 'D', 'E', 'T'].map((name) => ({ label: 'Junction', props: { name } })),
      edges: [
        { from: 0, to: 1, type: 'PIPE', props: { capacity: 3 } },
        { from: 1, to: 2, type: 'PIPE', props: { capacity: 5 } },
        { from: 2, to: 6, type: 'PIPE', props: { capacity: 3 } },
        { from: 0, to: 3, type: 'PIPE', props: { capacity: 8 } },
        { from: 3, to: 2, type: 'PIPE', props: { capacity: 8 } },
        { from: 1, to: 4, type: 'PIPE', props: { capacity: 8 } },
        { from: 4, to: 5, type: 'PIPE', props: { capacity: 8 } },
        { from: 5, to: 6, type: 'PIPE', props: { capacity: 8 } }
      ]
    };
    await engine.load(mixedGraph);
    const mixedRes = await engine.query("CALL gds.minCut.st.stream({orientation: 'UNDIRECTED', relationshipWeightProperty: 'capacity', sourceNode: 0, targetNode: 6})");
    const mixedReplay = replayFlow(mixedGraph, mixedRes, 0, 6, true);

    // 1e-9 tolerance check: dust below 1e-9 of flow is treated as none (either all new or all undoing).
    const tolBuilt = readAlgoSteps({
      columns: [],
      rows: [],
      trace: {
        meta: { algorithm: 'st_min_cut', orientation: 'NATURAL', summary: 'tol', nodesInScope: 3, edgesInScope: 2 },
        steps: [
          { kind: 'augment', nodes: [0, 1, 2], edges: [0, 1], undone: [1e-10, 0], flow: 10, totalFlow: 10 },
          { kind: 'augment', nodes: [0, 1, 2], edges: [0, 1], undone: [10 - 1e-10, 0], flow: 10, totalFlow: 20 }
        ]
      }
    }, mixedGraph, nodeName);

    return {
      nodeCount: g.nodes.length,
      crossings,
      waterReplay,
      mixedReplay,
      tolNewText: tolBuilt.steps[0].text,
      tolNewState: tolBuilt.steps[0].mark.edges.get(0),
      tolUndoText: tolBuilt.steps[1].text,
      tolUndoState: tolBuilt.steps[1].mark.edges.get(0)
    };
  });

  expect(flowCheck.nodeCount).toBeGreaterThanOrEqual(7);
  expect(flowCheck.nodeCount).toBeLessThanOrEqual(9);
  expect(flowCheck.crossings).toBe(0);
  expect(flowCheck.waterReplay.fails).toEqual([]);
  expect(flowCheck.waterReplay.sawPlainPush).toBe(true);
  expect(flowCheck.waterReplay.sawFullUndo).toBe(true);
  expect(flowCheck.waterReplay.lastTotal).toBe(12);
  expect(flowCheck.mixedReplay.fails).toEqual([]);
  expect(flowCheck.mixedReplay.sawPartUndo).toBe(true);
  expect(flowCheck.tolNewState).toBe('path');
  expect(flowCheck.tolNewText).not.toContain('Takes flow back');
  expect(flowCheck.tolUndoState).toBe('undo');
  expect(flowCheck.tolUndoText).toContain('sends 10 back along S to A, undoing earlier flow');
  expect(flowCheck.tolUndoText).not.toContain('and sends');

  // Live UI check on Water network: preselects Intake (0) and Town (7), uses capacity, undoes flow on step 3.
  await page.selectOption('#sample', 'water');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');

  await expect(page.locator('#algoSource')).toHaveValue('0');
  await expect(page.locator('#algoTarget')).toHaveValue('7');
  await expect(page.locator('#algoOrient')).toHaveValue('NATURAL');
  await expect(page.locator('#algoUnitWeight')).not.toBeChecked();
  await expect(page.locator('#algoWeightProp')).toHaveValue('capacity');

  // ALGO_GUIDE explains that undoing lets the search repair an earlier choice.
  await page.locator('#algoHowFold summary').click();
  await expect(page.locator('#algoHowText')).toContainText('repair an earlier choice');

  await page.click('#algoRun');
  await expect(page.locator('#run')).toBeEnabled({ timeout: 20000 });
  await expect(page.locator('#queryError')).toBeHidden();

  // Step 1: plain push without undoing.
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toHaveText('Push flow 6 along Intake -> North -> Mill -> Valve -> Town (total flow now 6).');

  // Step 3: undoing push along Mill to North (edge 1) drawn in distinct dashed style + legend entry.
  await page.click('#stepOn');
  await page.click('#stepOn');
  await expect(page.locator('#sentence')).toContainText('Takes flow back: sends 4 back along Mill to North, undoing earlier flow');
  await expect(page.locator('#graph .gp-edge[data-edge="1"]')).toHaveAttribute('data-state', 'undo');
  await expect(page.locator('#graph .gp-edge[data-edge="4"]')).toHaveAttribute('data-state', 'path');
  await expect(page.locator('#legend')).toContainText('Undoing earlier flow');
  await expect(page.locator('#legend .gp-swatch-line[data-line="undo"]')).toHaveCount(1);

  const styleCheck = await page.evaluate(async () => {
    const parseColor = (raw) => {
      const rgb = raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      return rgb ? [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255] : [0, 0, 0];
    };
    const lum = ([r, g, b]) => {
      const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    };
    const ratio = (a, b) => {
      const [la, lb] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (la + 0.05) / (lb + 0.05);
    };
    const undoLine = document.querySelector('#graph .gp-edge[data-edge="1"] .gp-line');
    const newLine = document.querySelector('#graph .gp-edge[data-edge="4"] .gp-line');
    const undoDash = getComputedStyle(undoLine).strokeDasharray;
    const newDash = getComputedStyle(newLine).strokeDasharray;
    const contrast = {};
    for (const theme of ['light', 'dark']) {
      document.documentElement.setAttribute('data-theme', theme);
      await new Promise((r) => setTimeout(r, 350));
      const bg = parseColor(getComputedStyle(document.querySelector('#graph')).backgroundColor);
      const stroke = parseColor(getComputedStyle(undoLine).stroke);
      contrast[theme] = ratio(stroke, bg);
    }
    return { undoDash, newDash, contrast };
  });
  expect(styleCheck.undoDash).not.toBe('none');
  expect(styleCheck.newDash).toBe('none');
  expect(styleCheck.contrast.light).toBeGreaterThanOrEqual(3);
  expect(styleCheck.contrast.dark).toBeGreaterThanOrEqual(3);

  await expectContrastAA(page, '#sentence, #counts, #legend span, #algoHowText');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.click(`[data-theme-toggle="${theme}"]`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `st undo 390px ${theme}`).toBeLessThanOrEqual(0);
  }

  expect(problems).toEqual([]);
});

test('weight defaults match algorithm semantics on transit and water, preserve manual edits, and explain weight meaning', async ({ page }) => {
  const problems = await open(page);

  await page.selectOption('#sample', 'transit');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  await page.click('#modeAlgo');
  await expect(page.locator('#algoBody')).toBeVisible();

  // On transit (numeric 'minutes'), cuts and PageRank default to unit weight 1; shortest paths keep 'minutes'.
  for (const [proc, unit, meaning] of [
    ['gds.minCut.stoerWagner.stream', true, 'harder to cut'],
    ['gds.minCut.st.stream', true, 'harder to cut'],
    ['gds.pageRank.stream', true, 'stronger pull'],
    ['gds.shortestPath.dijkstra.stream', false, 'longer trip'],
    ['gds.allShortestPaths.dijkstra.stream', false, 'longer trip'],
    ['gds.minCut.stoerWagner.stream', true, 'harder to cut']
  ]) {
    await page.selectOption('#algoPick', proc);
    if (unit) {
      await expect(page.locator('#algoUnitWeight'), `${proc} unit`).toBeChecked();
      await expect(page.locator('#algoCypher'), `${proc} cypher`).toContainText('assumeUnitWeight: true');
    } else {
      await expect(page.locator('#algoUnitWeight'), `${proc} prop`).not.toBeChecked();
      await expect(page.locator('#algoWeightProp'), `${proc} prop val`).toHaveValue('minutes');
      await expect(page.locator('#algoCypher'), `${proc} cypher`).toContainText("relationshipWeightProperty: 'minutes'");
    }
    await expect(page.locator('#algoWeightMeaning'), `${proc} meaning`).toContainText(meaning);
  }

  // Changing the weight by hand sticks across algorithm switches on the same graph.
  await page.selectOption('#algoPick', 'gds.minCut.stoerWagner.stream');
  await page.uncheck('#algoUnitWeight');
  await page.fill('#algoWeightProp', 'minutes');
  await page.selectOption('#algoPick', 'gds.pageRank.stream');
  await expect(page.locator('#algoUnitWeight')).not.toBeChecked();
  await expect(page.locator('#algoWeightProp')).toHaveValue('minutes');
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await expect(page.locator('#algoUnitWeight')).not.toBeChecked();
  await expect(page.locator('#algoWeightProp')).toHaveValue('minutes');

  // Switching to Water network resets the manual pin; cuts default to 'capacity', PageRank defaults to unit weight 1.
  await page.selectOption('#sample', 'water');
  await expect(page.locator('#resultSummary')).toContainText('rows');
  for (const [proc, unit, prop, meaning] of [
    ['gds.minCut.stoerWagner.stream', false, 'capacity', 'harder to cut'],
    ['gds.minCut.st.stream', false, 'capacity', 'harder to cut'],
    ['gds.pageRank.stream', true, null, 'stronger pull'],
    ['gds.shortestPath.dijkstra.stream', false, 'capacity', 'longer trip'],
    ['gds.allShortestPaths.dijkstra.stream', false, 'capacity', 'longer trip']
  ]) {
    await page.selectOption('#algoPick', proc);
    if (unit) {
      await expect(page.locator('#algoUnitWeight'), `water ${proc}`).toBeChecked();
    } else {
      await expect(page.locator('#algoUnitWeight'), `water ${proc}`).not.toBeChecked();
      await expect(page.locator('#algoWeightProp'), `water ${proc}`).toHaveValue(prop);
    }
    await expect(page.locator('#algoWeightMeaning'), `water ${proc}`).toContainText(meaning);
  }

  // Manual toggle to unit weight on Water persists across algorithm switches until the graph changes.
  await page.check('#algoUnitWeight');
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await expect(page.locator('#algoUnitWeight')).toBeChecked();

  // Partial capacity on a graph causes min cut to fall back to unit weight 1.
  await page.evaluate(async () => {
    const partial = {
      nodes: ['A', 'B', 'C'].map((name) => ({ label: 'N', props: { name } })),
      edges: [
        { from: 0, to: 1, type: 'PIPE', props: { capacity: 5 } },
        { from: 1, to: 2, type: 'PIPE', props: {} }
      ]
    };
    await window.GraphPlayground.take('Partial cap', { graph: partial, at: null });
  });
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await expect(page.locator('#algoUnitWeight')).toBeChecked();

  // AA contrast and 390 px layout for #algoWeightMeaning and weight controls in both themes.
  await expectContrastAA(page, '#algoWeightBox .gp-label, #algoWeightMeaning, #algoWeightInfo, #algoWeightBox .gp-check');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['light', 'dark']) {
    await page.click(`[data-theme-toggle="${theme}"]`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `weight 390px ${theme}`).toBeLessThanOrEqual(0);
  }

  expect(problems).toEqual([]);
});

test('away from the site the Algorithms panel and op 6 refuse cleanly', async ({ page, baseURL }) => {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
  await page.click('#modeAlgo');
  await expect(page.locator('#algoUnavailable')).toBeVisible();
  await expect(page.locator('#algoBody')).toBeHidden();
  await expect(page.locator('#algoRun')).toBeDisabled();
  const cat = await page.evaluate(() => window.GraphPlayground.engine.algorithms());
  expect(cat.error.message).toContain('licensed for one site');
});

test('s-t cut shows flow over capacity on every pipe, and the type names return afterward', async ({ page }) => {
  const problems = await open(page);
  await page.selectOption('#sample', 'water');
  await page.click('#modeAlgo');
  await page.selectOption('#algoPick', 'gds.minCut.st.stream');
  await expect(page.locator('#algoRun')).toBeEnabled();
  await page.click('#algoRun');
  const pipes = () => page.evaluate(() => {
    const { graph } = window.GraphPlayground.current();
    return Object.fromEntries([...document.querySelectorAll('#drawing .gp-edge, svg .gp-edge')].map((g) => {
      const e = graph.edges[Number(g.dataset.edge)];
      const t = g.querySelector('.gp-edge-text');
      return [`${graph.nodes[e.from].props.name}-${graph.nodes[e.to].props.name}`, t.style.visibility === 'hidden' ? 'hidden' : t.textContent];
    }));
  });
  const flow = (a, b, c, d, e, f, g, h, i) => ({ 'Intake-North': `${a} / 8`, 'North-Mill': `${b} / 6`, 'Mill-Valve': `${c} / 6`, 'Valve-Town': `${d} / 15`, 'Intake-South': `${e} / 7`, 'South-Mill': `${f} / 5`, 'North-Hill': `${g} / 7`, 'Hill-Ridge': `${h} / 6`, 'Ridge-Valve': `${i} / 8` });
  // Worked by hand: 6 along the short route, 2 along the hills, then 4 that push back from Mill to North.
  const want = [flow(6, 6, 6, 6, 0, 0, 0, 0, 0), flow(8, 6, 6, 8, 0, 0, 2, 2, 2), flow(8, 2, 6, 12, 4, 4, 6, 6, 6)];
  want.push(want[2]);
  await expect.poll(pipes).toEqual(want[2]);
  for (const step of want) {
    await page.click('#stepOn');
    expect(await pipes()).toEqual(step);
    await expect(page.locator('#legend')).toContainText('Flow / capacity');
  }
  await expectContrastAA(page, '#legend .gp-swatch-text');
  // Each number has a box the color of the drawing between it and its pipe, so no line
  // crosses it, and enough of the pipe stays in view, its arrow end included.
  const loose = () => page.evaluate(() => {
    const back = getComputedStyle(document.getElementById('graph')).backgroundColor;
    return [...document.querySelectorAll('.gp-edge[data-flow]')].flatMap((g) => {
      const [line, box, text] = ['.gp-line', '.gp-flow-bg', '.gp-edge-text'].map((s) => g.querySelector(s));
      const [b, t] = [box.getBBox(), text.getBBox()];
      const covers = b.x <= t.x && b.x + b.width >= t.x + t.width && getComputedStyle(box).fill === back;
      const above = Boolean(line.compareDocumentPosition(box) & 4) && Boolean(box.compareDocumentPosition(text) & 4);
      const len = line.getTotalLength();
      const seen = Array.from({ length: 101 }, (_, k) => line.getPointAtLength(len * k / 100)).map((p) => p.x < b.x || p.x > b.x + b.width || p.y < b.y || p.y > b.y + b.height);
      const inView = seen.filter(Boolean).length / 101;
      return covers && above && seen[100] && inView > 0.4 ? [] : [{ edge: g.dataset.edge, covers, above, tip: seen[100], inView }];
    });
  });
  expect(await loose()).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  const compact = Object.fromEntries(Object.entries(want[3]).map(([k, v]) => [k, v.replaceAll(' ', '')]));
  await expect.poll(pipes).toEqual(compact);
  expect(await loose()).toEqual([]);
  // On a phone the numbers stay a readable height on screen.
  const height = await page.evaluate(() => Math.min(...[...document.querySelectorAll('.gp-edge[data-flow] .gp-edge-text')].map((t) => t.getBoundingClientRect().height)));
  expect(height).toBeGreaterThan(8);
  await page.selectOption('#algoPick', 'gds.minCut.stoerWagner.stream');
  await page.click('#algoRun');
  await expect.poll(async () => [...new Set(Object.values(await pipes()))].sort().at(-1)).toBe('PIPE');
  await expect(page.locator('.gp-flow-bg')).toHaveCount(0);
  await expect(page.locator('#algoHowText')).toContainText('until every node has been added');
  expect(problems).toEqual([]);
});
