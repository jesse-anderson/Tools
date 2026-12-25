// Graph Clustering cut score, Line view, and single-pass cut sweep specs.
// Verifies reference normalized cut numbers from networkx/numpy, one-pass sweep
// against scoreCut on all samples and mulberry32 random graphs, edge cases
// (n = 2, disconnected, isolated node, k != 2), live drawing, hover, keyboard
// navigation, dendrogram sync, theme contrast, and 1280/390 px layout.
const { test, expect } = require('@playwright/test');
const { expectPageToLoadCleanly, expectContrastAA } = require('./helpers.cjs');

const PAGE = '/tools/graph-clustering.html';

async function openReady(page, baseURL) {
  await expectPageToLoadCleanly(page, baseURL, PAGE);
  await expect.poll(
    () => page.evaluate(() => Boolean(window.GraphClustering && window.GraphClustering.ready)),
    { timeout: 15_000 }
  ).toBe(true);
}

async function waitForIdle(page, timeout = 30_000) {
  await expect.poll(
    () => page.evaluate(() => {
      const st = window.GraphClustering.getState();
      return !st.busy && Boolean(st.trace);
    }),
    { timeout }
  ).toBe(true);
}

test('reference numbers on Karate, custom, Badly-Connected, and Ring of Cliques match networkx/numpy', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const data = await page.evaluate(async () => {
    const api = window.GraphClustering;
    const { scoreCut } = await import('/js/algo_viz_common/cut-score.js');

    const karate = api.SAMPLES.karate();
    const karateTrace = api.engine.spectralKmeansTrace(karate.n, karate.edges, 2, 1, 1.0, 0, 0);
    const karateModel = api.buildLineCutModel(karate, karateTrace, 2);
    const karateSpectralCut = api.scorePartitionCut(karate.n, karate.edges, karateTrace.membership);

    // Girvan-Newman cut at two groups on Karate.
    const gnTrace = api.engine.girvanNewmanTrace(karate.n, karate.edges, 1.0, 0, 0);
    const gnTree = api.buildGirvanNewmanDendrogram(gnTrace, karate.labels);
    const gnLayout = api.layoutDendrogramTree(gnTree);
    const gnTwoIdx = gnTree.levels.findIndex((l) => l.k === 2);
    const gnCut2 = api.cutDendrogramAtLevel(gnLayout, gnTwoIdx);
    const gnPartitionCut = api.scorePartitionCut(karate.n, karate.edges, gnCut2.membership);

    const sideMembers = (membership) => {
      const sideA = membership[0];
      const out = [];
      for (let i = 0; i < karate.n; i++) {
        if (membership[i] === sideA) out.push(Number(karate.labels[i]));
      }
      return out.sort((a, b) => a - b);
    };

    const zeroLeftMembers = karateModel.order
      .slice(0, karateModel.zeroCutJ)
      .map((i) => Number(karate.labels[i]))
      .sort((a, b) => a - b);

    const lowestLeftMembers = karateModel.order
      .slice(0, karateModel.lowestCutJ)
      .map((i) => Number(karate.labels[i]))
      .sort((a, b) => a - b);

    // Published 1977 split scored both via scorePartitionCut and direct scoreCut.
    const pubCut = api.scorePartitionCut(karate.n, karate.edges, api.SAMPLES.KARATE_PUBLISHED_SPLIT);
    const pubDirect = scoreCut(
      api.edgePairsFromFlat(karate.edges),
      (u) => api.SAMPLES.KARATE_PUBLISHED_SPLIT[u] === 0
    );

    const tieLabelGroups = karateModel.tieGroups
      .map((grp) => grp.map((i) => Number(karate.labels[i])).sort((a, b) => a - b))
      .sort((a, b) => a[0] - b[0]);

    // Default custom edge list.
    const custText = [
      'A,B', 'B,C', 'C,A', 'A,D', 'B,D', 'C,D',
      'D,E',
      'E,F', 'F,G', 'G,E', 'E,H', 'F,H', 'G,H'
    ].join('\n');
    const cust = api.parseEdgeList(custText).graph;
    const custTrace = api.engine.spectralKmeansTrace(cust.n, cust.edges, 2, 1, 1.0, 0, 0);
    const custModel = api.buildLineCutModel(cust, custTrace, 2);

    // Badly-Connected Bridge demo.
    const bc = api.SAMPLES.badly_connected();
    const bcTrace = api.engine.spectralKmeansTrace(bc.n, bc.edges, 2, 1, 1.0, 0, 0);
    const bcModel = api.buildLineCutModel(bc, bcTrace, 2);
    const bcKmCut = api.scorePartitionCut(bc.n, bc.edges, bcTrace.membership);
    const bcDiffAtZero = api.compareCutWithKmeans(bcModel.rank, bcModel.zeroCutJ, bcTrace.membership, bc.labels);

    // Ring of 30 Cliques.
    const ring = api.SAMPLES.ring_cliques();
    const ringTrace = api.engine.spectralKmeansTrace(ring.n, ring.edges, 2, 1, 1.0, 0, 0);
    const ringModel = api.buildLineCutModel(ring, ringTrace, 2);

    return {
      karate: {
        eigs: karateTrace.eigenvalues.slice(0, 3),
        zeroCutJ: karateModel.zeroCutJ,
        zeroCut: karateModel.cuts[karateModel.zeroCutJ - 1],
        zeroLeftMembers,
        spectralCut: karateSpectralCut,
        spectralMembers: sideMembers(karateTrace.membership),
        gnCut: gnPartitionCut,
        gnMembers: sideMembers(gnCut2.membership),
        lowestCutJ: karateModel.lowestCutJ,
        lowestCut: karateModel.cuts[karateModel.lowestCutJ - 1],
        lowestLeftMembers,
        posMember3: karateModel.positions[2],
        posMember20: karateModel.positions[19],
        firstCut: karateModel.cuts[0],
        firstLabel: karate.labels[karateModel.order[0]],
        lastCut: karateModel.cuts[karateModel.cuts.length - 1],
        lastExcludedLabel: karate.labels[karateModel.order[karate.n - 1]],
        tieLabelGroups,
        pubCut,
        pubDirect
      },
      custom: {
        zeroCut: custModel.cuts[custModel.zeroCutJ - 1]
      },
      bc: {
        zeroCutJ: bcModel.zeroCutJ,
        zeroNodes: bcModel.zeroNodes,
        zeroCut: bcModel.cuts[bcModel.zeroCutJ - 1],
        kmCut: bcKmCut,
        diffAtZero: bcDiffAtZero.diffCount
      },
      ring: {
        eigs: ringTrace.eigenvalues.slice(0, 3),
        degenerateSecond: ringModel.degenerateSecond,
        status: ringModel.status
      }
    };
  });

  // Karate eigenvalues.
  expect(data.karate.eigs[0]).toBeCloseTo(0, 6);
  expect(data.karate.eigs[1]).toBeCloseTo(0.132272, 6);
  expect(data.karate.eigs[2]).toBeCloseTo(0.287049, 6);

  // Karate cut at 0, spectral k = 2, and Girvan-Newman k = 2 all match.
  const expectedSideA = [1, 2, 4, 5, 6, 7, 8, 11, 12, 13, 14, 17, 18, 20, 22];
  expect(data.karate.zeroLeftMembers).toEqual(expectedSideA);
  expect(data.karate.spectralMembers).toEqual(expectedSideA);
  expect(data.karate.gnMembers).toEqual(expectedSideA);

  for (const sc of [data.karate.zeroCut, data.karate.spectralCut, data.karate.gnCut]) {
    expect(sc.cutLinks).toBe(10);
    expect(sc.volumeA).toBe(66);
    expect(sc.volumeB).toBe(90);
    expect(sc.ncut).toBeCloseTo(0.262626, 6);
  }

  // Karate lowest of 33 cuts adds member 3 (j = 16).
  expect(data.karate.lowestCutJ).toBe(16);
  expect(data.karate.lowestLeftMembers).toEqual([...expectedSideA, 3].sort((a, b) => a - b));
  expect(data.karate.lowestCut.cutLinks).toBe(10);
  expect(data.karate.lowestCut.volumeA).toBe(76);
  expect(data.karate.lowestCut.volumeB).toBe(80);
  expect(data.karate.lowestCut.ncut).toBeCloseTo(0.256579, 6);
  expect(data.karate.posMember3).toBeCloseTo(0.0028, 3);
  expect(data.karate.posMember20).toBeCloseTo(-0.0179, 3);

  // First cut (member 17 alone) and last cut (all but member 30).
  expect(data.karate.firstLabel).toBe('17');
  expect(data.karate.firstCut.ncut).toBeCloseTo(1.012987, 6);
  expect(data.karate.lastExcludedLabel).toBe('30');
  expect(data.karate.lastCut.ncut).toBeCloseTo(1.026316, 6);

  // Shared positions on Karate.
  expect(data.karate.tieLabelGroups).toEqual([
    [5, 11],
    [6, 7],
    [15, 16, 19, 21, 23],
    [18, 22]
  ]);

  // Published 1977 split.
  expect(data.karate.pubCut.cutLinks).toBe(11);
  expect(data.karate.pubCut.volumeA).toBe(81);
  expect(data.karate.pubCut.volumeB).toBe(75);
  expect(data.karate.pubCut.ncut).toBeCloseTo(0.282469, 6);
  expect(data.karate.pubDirect.ncut).toBeCloseTo(0.282469, 6);

  // Default custom list.
  expect(data.custom.zeroCut.cutLinks).toBe(1);
  expect(data.custom.zeroCut.volumeA).toBe(13);
  expect(data.custom.zeroCut.volumeB).toBe(13);
  expect(data.custom.zeroCut.ncut).toBeCloseTo(0.153846, 6);

  // Badly-Connected: central clique 0 + hub 36 sit at exact 0 (13 nodes, placed on the right),
  // so cut at 0 cleanly cuts the bridge (1 link, 135 and 289, 0.010868) and differs from k-means on those 13 nodes.
  expect(data.bc.zeroNodes).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 36]);
  expect(data.bc.zeroCutJ).toBe(13);
  expect(data.bc.zeroCut.cutLinks).toBe(1);
  expect(data.bc.zeroCut.volumeA).toBe(135);
  expect(data.bc.zeroCut.volumeB).toBe(289);
  expect(data.bc.zeroCut.ncut).toBeCloseTo(0.010868, 6);
  expect(data.bc.zeroCut.separatesTie).toBe(false);
  expect(data.bc.diffAtZero).toBe(13);
  expect(data.bc.kmCut.cutLinks).toBe(1);
  expect(data.bc.kmCut.volumeA).toBe(289);
  expect(data.bc.kmCut.volumeB).toBe(135);
  expect(data.bc.kmCut.ncut).toBeCloseTo(0.010868, 6);

  // Ring of 30 cliques: equal 2nd and 3rd eigenvalues (~0.00142).
  expect(data.ring.status).toBe('ok');
  expect(data.ring.degenerateSecond).toBe(true);
  expect(data.ring.eigs[1]).toBeCloseTo(0.00142, 5);
  expect(data.ring.eigs[2]).toBeCloseTo(0.00142, 5);
  expect(Math.abs(data.ring.eigs[1] - data.ring.eigs[2])).toBeLessThanOrEqual(1e-6);
});

test('single-pass sweep matches scoreCut from scratch at every j on all samples and mulberry32 random graphs', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const report = await page.evaluate(async () => {
    const api = window.GraphClustering;
    const { scoreCut } = await import('/js/algo_viz_common/cut-score.js');

    function mulberry32(seed) {
      let a = seed >>> 0;
      return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    function checkAllCuts(n, edges, positions) {
      const sweep = api.computeCutSweep(n, edges, positions);
      const links = Array.from(api.edgePairsFromFlat(edges));
      let maxErr = 0;
      let mismatches = 0;

      for (let j = 1; j < n; j++) {
        const left = new Set(sweep.order.slice(0, j));
        const ref = scoreCut(links, (u) => left.has(u));
        const got = sweep.cuts[j - 1];
        if (
          got.cutLinks !== ref.cutLinks
          || got.volumeA !== ref.volumeA
          || got.volumeB !== ref.volumeB
          || (got.ncut === null) !== (ref.ncut === null)
        ) {
          mismatches++;
        } else if (got.ncut !== null) {
          const err = Math.abs(got.ncut - ref.ncut);
          if (err > maxErr) maxErr = err;
        }
      }
      return { cutsChecked: n - 1, mismatches, maxErr };
    }

    const sampleGraphs = [
      api.SAMPLES.karate(),
      api.SAMPLES.ring_cliques(),
      api.SAMPLES.badly_connected(),
      api.SAMPLES.planted(0.15, 7),
      api.parseEdgeList('A,B\nB,C\nC,A\nA,D\nB,D\nC,D\nD,E\nE,F\nF,G\nG,E\nE,H\nF,H\nG,H').graph
    ];

    let sampleCuts = 0;
    let totalMismatches = 0;
    let worstErr = 0;

    for (const g of sampleGraphs) {
      const tr = api.engine.spectralKmeansTrace(g.n, g.edges, 2, 1, 1.0, 0, 0);
      const model = api.buildLineCutModel(g, tr, 2);
      const r = checkAllCuts(g.n, g.edges, model.positions);
      sampleCuts += r.cutsChecked;
      totalMismatches += r.mismatches;
      if (r.maxErr > worstErr) worstErr = r.maxErr;
    }

    // Generate distinct random graphs via mulberry32 and check every cut against scoreCut.
    const rng = mulberry32(20261225);
    const seenGraphs = new Set();
    let randomCuts = 0;

    for (let trial = 0; trial < 30; trial++) {
      const n = 5 + Math.floor(rng() * 26); // 5..30 nodes
      const p = 0.14 + rng() * 0.45;
      const edgePairs = [];
      const edgeSet = new Set();
      // Add a random spanning tree first so graphs are mostly connected, with occasional extras.
      for (let v = 1; v < n; v++) {
        const u = Math.floor(rng() * v);
        const key = `${u}:${v}`;
        edgeSet.add(key);
        edgePairs.push(u, v);
      }
      for (let u = 0; u < n; u++) {
        for (let v = u + 1; v < n; v++) {
          const key = `${u}:${v}`;
          if (!edgeSet.has(key) && rng() < p) {
            edgeSet.add(key);
            edgePairs.push(u, v);
          }
        }
      }
      const sig = `${n}|${edgePairs.join(',')}`;
      seenGraphs.add(sig);

      const edges = new Uint32Array(edgePairs);
      const tr = api.engine.spectralKmeansTrace(n, edges, 2, 1, 1.0, 0, 0);
      const posInfo = api.computeFiedlerPositions(n, edges, tr);
      const r = checkAllCuts(n, edges, posInfo.positions);
      randomCuts += r.cutsChecked;
      totalMismatches += r.mismatches;
      if (r.maxErr > worstErr) worstErr = r.maxErr;
    }

    return {
      sampleCount: sampleGraphs.length,
      sampleCuts,
      distinctRandomGraphs: seenGraphs.size,
      randomCuts,
      totalMismatches,
      worstErr
    };
  });

  console.log(
    `[cut-sweep] verified ${report.sampleCount} samples (${report.sampleCuts} cuts) and ${report.distinctRandomGraphs} distinct mulberry32 random graphs (${report.randomCuts} cuts), worstErr=${report.worstErr.toExponential(2)}`
  );

  expect(report.distinctRandomGraphs).toBe(30);
  expect(report.sampleCuts).toBeGreaterThan(200);
  expect(report.randomCuts).toBeGreaterThan(300);
  expect(report.totalMismatches).toBe(0);
  expect(report.worstErr).toBeLessThan(1e-12);
});

test('live UI covers k != 2 gate and button, Line drawing, slider, chart click, keyboard, hover, tied cuts, and restoring graph on exit', async ({ page, baseURL }) => {
  const runtimeErrors = [];
  page.on('pageerror', (err) => runtimeErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(msg.text());
  });

  await openReady(page, baseURL);
  await waitForIdle(page);

  // Switch to Spectral on Karate (auto picks k = 4).
  await page.click('#algoSpectral');
  await waitForIdle(page);
  await expect(page.locator('#metricK')).toHaveText('4');
  await expect(page.locator('#summaryCutNotice')).toBeVisible();
  await expect(page.locator('#summaryCutNotice')).toHaveText('Normalized cut is shown when the result has exactly two groups.');
  await expect(page.locator('#summaryCutValues')).toBeHidden();

  // Switch to Line view while k = 4 -> gate message + "Set k = 2 and run" button.
  await page.click('#spectralViewLine');
  await expect(page.locator('#spectralViewLine')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#lineStatusPanel')).toBeVisible();
  await expect(page.locator('#lineStatusMessage')).toHaveText('The line splits the graph in two. This run has k = 4.');
  await expect(page.locator('#lineSetK2Btn')).toBeVisible();
  await expect(page.locator('#lineActiveBody')).toBeHidden();

  // Activate "Set k = 2 and run" via keyboard Enter.
  await page.locator('#lineSetK2Btn').focus();
  await page.keyboard.press('Enter');
  await waitForIdle(page);

  // Now k = 2, Partition Summary shows normalized cut formula, Line view draws.
  await expect(page.locator('#metricK')).toHaveText('2');
  await expect(page.locator('#summaryCutNotice')).toBeHidden();
  await expect(page.locator('#summaryCutValues')).toBeVisible();
  await expect(page.locator('#summaryCutFormula')).toHaveText('10/66 + 10/90 = 0.2626');
  await expect(page.locator('#summaryCutDetail')).toContainText('Links cut: 10');
  await expect(page.locator('#summaryCutDetail')).toContainText('66 and 90');

  await expect(page.locator('#lineStatusPanel')).toBeHidden();
  await expect(page.locator('#lineActiveBody')).toBeVisible();
  await expect(page.locator('#embeddingViewNote')).toContainText('second eigenvector divided by the square root of the degree');
  await expect(page.locator('#embeddingViewNote')).toContainText('node 1 is negative');
  await expect(page.locator('#embeddingViewNote')).not.toContainText('node 0');
  await expect(page.locator('#embeddingViewNote')).toContainText('means nothing');
  await expect(page.locator('#embeddingViewNote')).toContainText('0 nodes on a different side');
  await expect(page.locator('#cutSlider')).toHaveAttribute('aria-valuetext', 'Cut 15 of 33');
  await expect(page.locator('#cutSweepReadout')).toContainText('Cut 15 of 33');
  await expect(page.locator('#cutSweepReadout')).toContainText('cut at 0');
  await expect(page.locator('#cutSweepReadout')).toContainText('10/66 + 10/90 = 0.2626');
  await expect(page.locator('#cutTieNotice')).toBeHidden();
  await expect(page.locator('#lineZeroNote')).toBeHidden();
  await expect(page.locator('#cutAtZeroBtn')).toBeDisabled();
  await expect(page.locator('#cutLowestBtn')).toBeEnabled();

  // Confirm Line view copy never calls the lowest cut the best possible split or uses "j =".
  const lineText = await page.locator('#embeddingColumn').innerText();
  expect(lineText.toLowerCase()).not.toContain('best possible');
  expect(lineText.toLowerCase()).not.toContain('best split');
  expect(lineText).not.toContain('j =');
  expect(lineText).not.toContain('j=');

  // Inspect drawn canvas state: Line canvas, Sweep chart, and Graph cut overlay.
  const drawnAt0 = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    const graphCanvas = document.getElementById('graphCanvas');
    const lineCanvas = document.getElementById('cutLineCanvas');
    const chartCanvas = document.getElementById('cutSweepChart');
    const countNonBg = (canvas) => {
      const ctx = canvas.getContext('2d');
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const r0 = img[0], g0 = img[1], b0 = img[2];
      let diff = 0;
      for (let i = 0; i < img.length; i += 4) {
        if (Math.abs(img[i] - r0) + Math.abs(img[i + 1] - g0) + Math.abs(img[i + 2] - b0) > 12) diff++;
      }
      return diff;
    };
    const pts = st.cutLine.lineRender.points;
    // Tied members 15,16,19,21,23 (0-indexed 14,15,18,20,22) must have distinct screen y.
    const tiedYs = [14, 15, 18, 20, 22].map((id) => Math.round(pts[id].sy));
    const uniqueTiedYs = new Set(tiedYs).size;
    return {
      lineNonBg: countNonBg(lineCanvas),
      chartNonBg: countNonBg(chartCanvas),
      graphUrlAt0: graphCanvas.toDataURL(),
      graphOverlay: st.graphRender.cutOverlay,
      lineJ: st.cutLine.j,
      uniqueTiedYs,
      pt14: pts[14],
      pt15: pts[15],
      lineRect: lineCanvas.getBoundingClientRect().toJSON(),
      chartRect: chartCanvas.getBoundingClientRect().toJSON(),
      chartInfo: st.cutLine.chartRender
    };
  });
  expect(drawnAt0.lineNonBg).toBeGreaterThan(200);
  expect(drawnAt0.chartNonBg).toBeGreaterThan(100);
  expect(drawnAt0.graphOverlay).not.toBeNull();
  expect(drawnAt0.graphOverlay.j).toBe(15);
  expect(drawnAt0.graphOverlay.leftCount).toBe(15);
  expect(drawnAt0.graphOverlay.rightCount).toBe(19);
  expect(drawnAt0.graphOverlay.cutEdgeCount).toBe(10);
  expect(drawnAt0.uniqueTiedYs).toBe(5);

  // Hover two tied nodes individually on the Line canvas and verify linked readouts.
  await page.locator('#cutLineCanvas').scrollIntoViewIfNeeded();
  const lineBox = await page.locator('#cutLineCanvas').boundingBox();
  await page.mouse.move(lineBox.x + drawnAt0.pt14.sx, lineBox.y + drawnAt0.pt14.sy);
  await expect(page.locator('#cutLineReadout')).toContainText('Node 15');
  await expect(page.locator('#cutLineReadout')).not.toContainText('(id ');
  await expect(page.locator('#hoverReadout')).toContainText('Node 15 (id 14)');

  await page.mouse.move(lineBox.x + drawnAt0.pt15.sx, lineBox.y + drawnAt0.pt15.sy);
  await expect(page.locator('#cutLineReadout')).toContainText('Node 16');
  await expect(page.locator('#cutLineReadout')).not.toContainText('(id ');
  await expect(page.locator('#hoverReadout')).toContainText('Node 16 (id 15)');

  // Keyboard use on slider: ArrowRight moves cut from 15 -> 16 (lowest cut on Karate, adds member 3).
  await page.locator('#cutSlider').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#cutSlider')).toHaveValue('16');
  await expect(page.locator('#cutSlider')).toHaveAttribute('aria-valuetext', 'Cut 16 of 33');
  await expect(page.locator('#cutSweepReadout')).toContainText('Cut 16 of 33');
  await expect(page.locator('#cutSweepReadout')).toContainText('lowest along this line');
  await expect(page.locator('#cutSweepReadout')).toContainText('10/76 + 10/80 = 0.2566');
  await expect(page.locator('#embeddingViewNote')).toContainText('1 node on a different side from k-means: 3.');
  await expect(page.locator('#cutLowestBtn')).toBeDisabled();
  await expect(page.locator('#cutAtZeroBtn')).toBeEnabled();

  const graphAt16 = await page.evaluate(() => ({
    url: document.getElementById('graphCanvas').toDataURL(),
    overlay: window.GraphClustering.getState().graphRender.cutOverlay
  }));
  expect(graphAt16.overlay.j).toBe(16);
  expect(graphAt16.overlay.leftCount).toBe(16);
  expect(graphAt16.url).not.toBe(drawnAt0.graphUrlAt0);

  // Keyboard Home moves to j = 1 (member 17 alone), ArrowRight moves to j = 2 (separates tied 7 and 6 -> flagged!).
  await page.keyboard.press('Home');
  await expect(page.locator('#cutSlider')).toHaveValue('1');
  await expect(page.locator('#cutSweepReadout')).toContainText('1.0130');
  await expect(page.locator('#cutTieNotice')).toBeHidden();

  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#cutSlider')).toHaveValue('2');
  await expect(page.locator('#cutTieNotice')).toBeVisible();
  await expect(page.locator('#cutTieNotice')).toContainText('same position');
  await expect(page.locator('#cutTieNotice')).toContainText('arbitrary');

  // Keyboard End moves to j = 33 (all but member 30).
  await page.keyboard.press('End');
  await expect(page.locator('#cutSlider')).toHaveValue('33');
  await expect(page.locator('#cutSweepReadout')).toContainText('1.0263');

  // Clicking the sweep chart moves the slider back near the middle.
  await page.locator('#cutSweepChart').scrollIntoViewIfNeeded();
  const chartBox = await page.locator('#cutSweepChart').boundingBox();
  const clickX = chartBox.x + drawnAt0.chartInfo.plot.x + drawnAt0.chartInfo.plot.w * 0.5;
  const clickY = chartBox.y + drawnAt0.chartInfo.plot.y + drawnAt0.chartInfo.plot.h * 0.5;
  await page.mouse.click(clickX, clickY);
  const afterChartJ = Number(await page.locator('#cutSlider').inputValue());
  expect(afterChartJ).toBeGreaterThanOrEqual(15);
  expect(afterChartJ).toBeLessThanOrEqual(19);

  // Keyboard activation of "Cut at 0" and "Lowest" buttons.
  await page.locator('#cutAtZeroBtn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#cutSlider')).toHaveValue('15');
  await page.locator('#cutLowestBtn').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#cutSlider')).toHaveValue('16');

  // Leaving Line view restores the ordinary graph drawing (no cut overlay).
  await page.click('#spectralViewKmeans');
  await expect(page.locator('#lineActiveBody')).toBeHidden();
  await expect(page.locator('#embeddingCanvas')).toBeVisible();
  const afterExit = await page.evaluate(() => ({
    overlay: window.GraphClustering.getState().graphRender.cutOverlay,
    url: document.getElementById('graphCanvas').toDataURL()
  }));
  expect(afterExit.overlay).toBeNull();
  expect(afterExit.url).not.toBe(graphAt16.url);

  expect(runtimeErrors).toEqual([]);
});

test('edge cases: n = 2, two-piece graph, isolated node, degenerate Ring of Cliques, and dendrogram cut 2 -> 3', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await waitForIdle(page);

  // 1. Dendrogram cut on Girvan-Newman from k = 2 -> k = 3 updates Partition Summary normalized cut.
  await page.click('#algoGirvanNewman');
  await waitForIdle(page);

  await page.evaluate(() => {
    const api = window.GraphClustering;
    const tree = api.getState().dendrogram;
    const idx2 = tree.levels.findIndex((l) => l.k === 2);
    api.setCutLevel(idx2);
  });
  await expect(page.locator('#metricK')).toHaveText('2');
  await expect(page.locator('#summaryCutFormula')).toHaveText('10/66 + 10/90 = 0.2626');
  await expect(page.locator('#summaryCutNotice')).toBeHidden();

  await page.evaluate(() => {
    const api = window.GraphClustering;
    const tree = api.getState().dendrogram;
    const idx3 = tree.levels.findIndex((l) => l.k === 3);
    api.setCutLevel(idx3);
  });
  await expect(page.locator('#metricK')).toHaveText('3');
  await expect(page.locator('#summaryCutNotice')).toBeVisible();
  await expect(page.locator('#summaryCutNotice')).toHaveText('Normalized cut is shown when the result has exactly two groups.');
  await expect(page.locator('#summaryCutValues')).toBeHidden();

  // 2. Ring of 30 Cliques at k = 2: draws Line view and shows degenerate second/third eigenvalue note.
  await page.selectOption('#sampleSelect', 'ring_cliques');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1, stabilitySeeds: 2 });
  });
  await waitForIdle(page, 45_000);
  await page.click('#spectralViewLine');
  await expect(page.locator('#lineActiveBody')).toBeVisible();
  await expect(page.locator('#lineDegenerateNote')).toBeVisible();
  await expect(page.locator('#lineDegenerateNote')).toContainText('one of many equally good ones');

  // 3. n = 2 custom graph ("A,B") at k = 2.
  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', 'A,B');
  await page.click('#applyCustomBtn');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1 });
  });
  await waitForIdle(page);
  await expect(page.locator('#summaryCutFormula')).toHaveText('1/1 + 1/1 = 2.0000');
  await expect(page.locator('#lineActiveBody')).toBeVisible();
  await expect(page.locator('#cutSweepReadout')).toContainText('Cut 1 of 1');
  await expect(page.locator('#cutSweepReadout')).toContainText('1/1 + 1/1 = 2.0000');
  const n2Pos = await page.evaluate(() => window.GraphClustering.getState().cutLine.model.positions);
  expect(n2Pos[0]).toBeLessThan(0);
  expect(n2Pos[1]).toBeGreaterThan(0);

  // 4. Graph in two pieces (K3 + K3) at k = 2: do not draw Line view; say already in separate pieces.
  await page.fill('#edgeListInput', ['A,B', 'B,C', 'C,A', 'D,E', 'E,F', 'F,D'].join('\n'));
  await page.click('#applyCustomBtn');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1 });
  });
  await waitForIdle(page);
  await expect(page.locator('#summaryCutFormula')).toHaveText('0/6 + 0/6 = 0.0000');
  await expect(page.locator('#lineActiveBody')).toBeHidden();
  await expect(page.locator('#lineStatusPanel')).toBeVisible();
  await expect(page.locator('#lineStatusMessage')).toContainText('already in separate pieces');
  await expect(page.locator('#lineStatusMessage')).toContainText('cut of 0 exists');
  await expect(page.locator('#lineSetK2Btn')).toBeHidden();

  // 5. Graph with an isolated node (K3 + isolated node D) at k = 2:
  //    Partition Summary reports undefined normalized cut (zero volume on one side),
  //    and Line view refuses to draw (already in separate pieces).
  await page.evaluate(() => {
    window.GraphClustering.loadGraph({
      id: 'isolated_test',
      name: 'Triangle + Isolated Node',
      n: 4,
      edges: new Uint32Array([0, 1, 1, 2, 2, 0]),
      labels: ['A', 'B', 'C', 'D'],
      planted: null,
      plantedLabel: null,
      description: '3-cycle plus one isolated node.',
      positions: [
        { x: -0.6, y: -0.4 },
        { x: -0.2, y: 0.4 },
        { x: -0.8, y: 0.4 },
        { x: 0.7, y: 0.0 }
      ]
    }, false);
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1 });
  });
  await waitForIdle(page);
  await expect(page.locator('#metricK')).toHaveText('2');
  await expect(page.locator('#summaryCutFormula')).toHaveText('Undefined');
  await expect(page.locator('#summaryCutDetail')).toContainText('undefined');
  await expect(page.locator('#lineActiveBody')).toBeHidden();
  await expect(page.locator('#lineStatusPanel')).toBeVisible();
  await expect(page.locator('#lineStatusMessage')).toContainText('already in separate pieces');
  await expect(page.locator('#lineStatusMessage')).toContainText('cut of 0 exists');
});

test('symmetric zeros and ties: paths of 3, 5, 7, 9 nodes, two-triangle bridge, and bowtie', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const res = await page.evaluate(() => {
    const api = window.GraphClustering;

    function runModel(n, edgePairs) {
      const edges = new Uint32Array(edgePairs);
      const labels = Array.from({ length: n }, (_, i) => String(i + 1));
      const trace = api.engine.spectralKmeansTrace(n, edges, 2, 1, 1.0, 0, 0);
      const model = api.buildLineCutModel({ n, edges, labels }, trace, 2);
      return {
        order: model.order,
        positions: model.positions,
        zeroNodes: model.zeroNodes,
        zeroCutJ: model.zeroCutJ,
        tieGroups: model.tieGroups,
        zeroCut: model.cuts[model.zeroCutJ - 1],
        separatesTieFlags: model.cuts.map((c) => c.separatesTie)
      };
    }

    const paths = {};
    for (const n of [3, 5, 7, 9]) {
      const e = [];
      for (let i = 0; i < n - 1; i++) e.push(i, i + 1);
      paths[n] = runModel(n, e);
    }

    // 0-1, 1-2, 0-2, 2-3, 3-4, 4-5, 5-6, 4-6
    const bridge = runModel(7, [0, 1, 1, 2, 0, 2, 2, 3, 3, 4, 4, 5, 5, 6, 4, 6]);

    // Bowtie: 0-1, 0-2, 1-2, 2-3, 2-4, 3-4
    const bowtie = runModel(5, [0, 1, 0, 2, 1, 2, 2, 3, 2, 4, 3, 4]);

    return { paths, bridge, bowtie };
  });

  // Paths of 3, 5, 7, 9: middle node is exact 0 and always goes on the right.
  for (const n of [3, 5, 7, 9]) {
    const p = res.paths[n];
    const mid = Math.floor(n / 2);
    expect(p.order).toEqual(Array.from({ length: n }, (_, i) => i));
    expect(p.positions[mid]).toBe(0);
    expect(p.zeroNodes).toEqual([mid]);
    expect(p.zeroCutJ).toBe(mid);
    expect(p.zeroCut.cutLinks).toBe(1);
    expect(p.zeroCut.separatesTie).toBe(false);
  }

  // Two-triangle bridge: ties sorted strictly by node index (0 before 1, 5 before 6), middle node 3 at exact 0.
  expect(res.bridge.order).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(res.bridge.positions[0]).toBe(res.bridge.positions[1]);
  expect(res.bridge.positions[5]).toBe(res.bridge.positions[6]);
  expect(res.bridge.positions[3]).toBe(0);
  expect(res.bridge.zeroNodes).toEqual([3]);
  expect(res.bridge.zeroCutJ).toBe(3);
  expect(res.bridge.tieGroups).toEqual([[0, 1], [5, 6]]);
  expect(res.bridge.separatesTieFlags).toEqual([true, false, false, false, false, true]);

  // Bowtie: ties sorted by node index (0 before 1, 3 before 4), center node 2 at exact 0 on the right.
  expect(res.bowtie.order).toEqual([0, 1, 2, 3, 4]);
  expect(res.bowtie.positions[0]).toBe(res.bowtie.positions[1]);
  expect(res.bowtie.positions[3]).toBe(res.bowtie.positions[4]);
  expect(res.bowtie.positions[2]).toBe(0);
  expect(res.bowtie.zeroNodes).toEqual([2]);
  expect(res.bowtie.zeroCutJ).toBe(2);
  expect(res.bowtie.tieGroups).toEqual([[0, 1], [3, 4]]);
  expect(res.bowtie.zeroCut.cutLinks).toBe(2);
  expect(res.bowtie.zeroCut.volumeA).toBe(4);
  expect(res.bowtie.zeroCut.volumeB).toBe(8);
  expect(res.bowtie.zeroCut.ncut).toBeCloseTo(0.75, 6);
  expect(res.bowtie.separatesTieFlags).toEqual([true, false, false, true]);

  // Live UI on a 5-node path (labels 1..5): view names node 3 as sitting exactly at 0.
  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', ['1,2', '2,3', '3,4', '4,5'].join('\n'));
  await page.click('#applyCustomBtn');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1 });
  });
  await waitForIdle(page);
  await page.click('#spectralViewLine');
  await expect(page.locator('#lineZeroNote')).toBeVisible();
  await expect(page.locator('#lineZeroNote')).toHaveText(
    'Node 3 sits exactly at 0, so either side is as good (placed on the right).'
  );
  await expect(page.locator('#cutSweepReadout')).toContainText('Cut 2 of 4 (cut at 0, lowest along this line)');
  await expectContrastAA(page, '#lineZeroNote');
});

test('both themes at 1280 and 390 px: no sideways scroll and WCAG AA contrast on all new controls', async ({ page, baseURL }) => {
  const runtimeErrors = [];
  page.on('pageerror', (err) => runtimeErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(msg.text());
  });

  await openReady(page, baseURL);
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1 });
  });
  await waitForIdle(page);
  await page.click('#spectralViewLine');
  await expect(page.locator('#lineActiveBody')).toBeVisible();

  // Move to j = 2 on Karate so the tie notice is visible for contrast measurement too.
  await page.evaluate(() => window.GraphClustering.setCutJ(2));
  await expect(page.locator('#cutTieNotice')).toBeVisible();

  const contrastSel = [
    '#summaryCutBox .gc-stat-label',
    '#summaryCutFormula',
    '#summaryCutDetail',
    '#spectralViewKmeans',
    '#spectralViewEigen',
    '#spectralViewLine',
    '#embeddingViewNote',
    '#cutLineReadout',
    '#cutSweepReadout',
    '#cutTieNotice',
    '.gc-cut-slider-label',
    '#cutAtZeroBtn',
    '#cutLowestBtn',
    '.gc-cut-legend'
  ].join(',');
  await expectContrastAA(page, contrastSel);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
      await page.waitForTimeout(250);
      const layout = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const cw = document.documentElement.clientWidth;
        const ids = [
          'summaryCutBox', 'spectralViewLine', 'cutLineCanvas',
          'cutSweepReadout', 'cutSlider', 'cutAtZeroBtn', 'cutLowestBtn', 'cutSweepChart'
        ];
        const rects = ids.map((id) => {
          const el = document.getElementById(id);
          const r = el.getBoundingClientRect();
          return { id, width: r.width, right: r.right };
        });
        return { overflow, cw, rects };
      });
      expect(layout.overflow, `overflow at ${width}px ${theme}`).toBeLessThanOrEqual(1);
      for (const r of layout.rects) {
        expect(r.width, `${r.id} width at ${width}px ${theme}`).toBeGreaterThan(0);
        expect(r.right, `${r.id} right edge at ${width}px ${theme}`).toBeLessThanOrEqual(layout.cw + 1);
      }
    }
  }

  // Also check wrong-k gate panel contrast and fit in both themes.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 4, seed: 1 });
  });
  await waitForIdle(page);
  await expect(page.locator('#lineStatusPanel')).toBeVisible();
  await expectContrastAA(page, '#summaryCutNotice, #lineStatusMessage, #lineSetK2Btn');

  expect(runtimeErrors).toEqual([]);
});

test('line and rounds colors follow the side of the cut, matching the main drawing', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await page.getByRole('button', { name: /^Spectral/ }).first().click();
  await page.locator('#spectralViewLine').click();
  await page.locator('#lineSetK2Btn').click();
  await expect(page.locator('#cutSweepReadout')).toContainText('Cut 15 of 33');
  await page.locator('#roundsFold > summary').click();

  // Fill color actually painted beside each label, for the line, the rounds and the main drawing.
  const painted = () => page.evaluate(() => {
    const s = window.GraphClustering.getState();
    const at = (id, x, y) => {
      const c = document.getElementById(id);
      const k = c.width / c.getBoundingClientRect().width;
      return [...c.getContext('2d').getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data].slice(0, 3).join();
    };
    const line = s.cutLine.lineRender;
    const rounds = s.cutRounds.render;
    const up = (r) => r * 0.72;
    return {
      line: line.points.map((p) => at('cutLineCanvas', p.sx, p.sy - up(line.baseRadius))),
      sides: line.points.map((p) => p.cutSide),
      rounds: rounds.points.map((p) => p.color),
      solved: rounds.solvedPoints.map((p) => p.color),
      lineNames: line.points.map((p) => p.color)
    };
  });

  for (const [button, left] of [['#cutAtZeroBtn', 15], ['#cutLowestBtn', 16]]) {
    if (await page.locator(button).isEnabled()) await page.locator(button).click();
    await expect(page.locator('#cutSlider')).toHaveValue(String(left));
    const got = await painted();
    const member3 = got.sides[2];
    expect(member3).toBe(left === 16 ? 0 : 1);
    expect(got.sides.filter((v) => v === 0)).toHaveLength(left);
    // One painted color per side, and never the same one on both.
    const colors = [0, 1].map((side) => new Set(got.line.filter((_, i) => got.sides[i] === side)));
    expect(colors[0].size).toBe(1);
    expect(colors[1].size).toBe(1);
    expect([...colors[0]][0]).not.toBe([...colors[1]][0]);
    expect(got.line[2]).toBe([...colors[member3]][0]);
    expect(got.rounds).toEqual(got.lineNames);
    expect(got.solved).toEqual(got.lineNames);
  }
  await expect(page.locator('#embeddingViewNote')).toContainText('Color is the side of the cut.');
  await expect(page.locator('#embeddingViewNote')).toContainText('1 node on a different side from k-means: 3.');
  await expect(page.locator('.gc-rounds-disclaimer')).toContainText('Colors follow the cut chosen above.');
});
