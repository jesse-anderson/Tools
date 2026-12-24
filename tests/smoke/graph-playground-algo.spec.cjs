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
