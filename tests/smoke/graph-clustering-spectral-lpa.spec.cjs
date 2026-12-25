// Graph Clustering Phase 4 specs: normalized spectral clustering (Ng-Jordan-Weiss),
// 2D eigenvector embedding view with linked hover and k-means stepping, label propagation
// with independent Raghavan fixed-point checks, ARI stability, grouped 7-method selector,
// and teaching copy.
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

async function waitForIdle(page, timeout = 25_000) {
  await expect.poll(
    () => page.evaluate(() => {
      const st = window.GraphClustering.getState();
      return !st.busy && Boolean(st.trace);
    }),
    { timeout }
  ).toBe(true);
}

test('spectral clustering matches independent scikit-learn reference values and eigenvector eigenpair invariants', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const res = await page.evaluate(() => {
    const { engine, SAMPLES } = window.GraphClustering;
    const karate = SAMPLES.karate();
    const bc = SAMPLES.badly_connected();
    const planted15 = SAMPLES.planted(0.15, 7);
    const countK = (arr) => new Set(arr).size;

    const karateKs = {};
    for (const k of [0, 2, 3, 4, 5]) {
      const mem = engine.spectralKmeans(karate.n, karate.edges, k, 1, 1.0);
      karateKs[k] = {
        k: countK(mem),
        q: engine.modularity(karate.n, karate.edges, mem, 1.0)
      };
    }

    const bcMem = engine.spectralKmeans(bc.n, bc.edges, 3, 1, 1.0);
    const bcQ = engine.modularity(bc.n, bc.edges, bcMem, 1.0);

    const plantedMem = engine.spectralKmeans(planted15.n, planted15.edges, 4, 1, 1.0);
    const plantedQ = engine.modularity(planted15.n, planted15.edges, plantedMem, 1.0);
    const plantedAri = engine.adjustedRandIndex(planted15.planted, plantedMem);

    // Independently check that trace.embedding columns are eigenvectors 2 and 3 of M = D^(-1/2) A D^(-1/2).
    const trace = engine.spectralKmeansTrace(karate.n, karate.edges, 0, 1, 1.0, 1, 0);
    const emb = trace.embedding;
    const n = karate.n;
    const deg = new Float64Array(n);
    for (let i = 0; i < karate.edges.length; i += 2) {
      deg[karate.edges[i]] += 1;
      deg[karate.edges[i + 1]] += 1;
    }

    const v2 = emb.map((pt) => pt[0]);
    const v3 = emb.map((pt) => pt[1]);
    const v1Raw = Array.from(deg, (d) => Math.sqrt(d));
    const norm = (vec) => Math.sqrt(vec.reduce((acc, x) => acc + x * x, 0));
    const dot = (a, b) => a.reduce((acc, x, i) => acc + x * b[i], 0);
    const v1Norm = norm(v1Raw);
    const v1 = v1Raw.map((x) => x / v1Norm);

    const applyM = (vec) => {
      const out = new Array(n).fill(0);
      for (let i = 0; i < karate.edges.length; i += 2) {
        const u = karate.edges[i];
        const v = karate.edges[i + 1];
        const w = 1 / Math.sqrt(deg[u] * deg[v]);
        out[u] += w * vec[v];
        out[v] += w * vec[u];
      }
      return out;
    };

    const mv2 = applyM(v2);
    const mv3 = applyM(v3);
    const lam2 = dot(v2, mv2) / dot(v2, v2);
    const lam3 = dot(v3, mv3) / dot(v3, v3);
    const resid2 = norm(mv2.map((val, i) => val - lam2 * v2[i]));
    const resid3 = norm(mv3.map((val, i) => val - lam3 * v3[i]));

    return {
      karateKs,
      bcQ,
      bcK: countK(bcMem),
      plantedQ,
      plantedK: countK(plantedMem),
      plantedAri,
      embLen: emb.length,
      normV2: norm(v2),
      normV3: norm(v3),
      dot12: Math.abs(dot(v1, v2)),
      dot13: Math.abs(dot(v1, v3)),
      dot23: Math.abs(dot(v2, v3)),
      lam2,
      lam3,
      resid2,
      resid3,
      phases: [...new Set(trace.frames.map((f) => f.phase))],
      converged: trace.converged
    };
  });

  // Anchored against scikit-learn NJW reference values.
  expect(res.karateKs[2].k).toBe(2);
  expect(res.karateKs[2].q).toBeCloseTo(0.359961, 6);
  expect(res.karateKs[3].k).toBe(3);
  expect(res.karateKs[3].q).toBeCloseTo(0.399080, 6);
  expect(res.karateKs[4].k).toBe(4);
  expect(res.karateKs[4].q).toBeCloseTo(0.419790, 6);
  expect(res.karateKs[5].k).toBe(5);
  expect(res.karateKs[5].q).toBeCloseTo(0.398504, 6);

  // Automatic k = 0 picks k = 4 (the known Karate modularity optimum).
  expect(res.karateKs[0].k).toBe(4);
  expect(res.karateKs[0].q).toBeCloseTo(0.419790, 6);

  // Badly-connected demo k = 3 and planted mixing 0.15 k = 4.
  expect(res.bcK).toBe(3);
  expect(res.bcQ).toBeCloseTo(0.655894, 6);
  expect(res.plantedK).toBe(4);
  expect(res.plantedQ).toBeCloseTo(0.667462, 6);
  expect(res.plantedAri).toBeCloseTo(1.0, 6);

  // Independent eigenpair proof on D^(-1/2) A D^(-1/2): orthonormal to v1 and each other, tiny residual.
  expect(res.embLen).toBe(34);
  expect(res.normV2).toBeCloseTo(1.0, 6);
  expect(res.normV3).toBeCloseTo(1.0, 6);
  expect(res.dot12).toBeLessThan(1e-6);
  expect(res.dot13).toBeLessThan(1e-6);
  expect(res.dot23).toBeLessThan(1e-6);
  expect(res.lam2).toBeLessThan(1.0);
  expect(res.lam2).toBeGreaterThanOrEqual(res.lam3 - 1e-9);
  expect(res.lam3).toBeGreaterThan(0);
  expect(res.resid2).toBeLessThan(1e-6);
  expect(res.resid3).toBeLessThan(1e-6);
  expect(res.converged).toBe(true);
  expect(res.phases).toEqual(expect.arrayContaining(['init', 'embed', 'init_centroid', 'assign', 'iterate', 'done']));
});

test('label propagation satisfies Raghavan fixed-point rule across samples and shows flooding at high mixing', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const res = await page.evaluate(() => {
    const { engine, SAMPLES, formatConvergenceNotice } = window.GraphClustering;

    // Independent fixed-point verifier directly over the undirected edge list:
    // every non-isolated node must hold a label tied for highest frequency among its neighbors.
    function verifyRaghavanFixedPoint(n, edges, membership) {
      const adj = Array.from({ length: n }, () => []);
      for (let i = 0; i < edges.length; i += 2) {
        adj[edges[i]].push(edges[i + 1]);
        adj[edges[i + 1]].push(edges[i]);
      }
      for (let u = 0; u < n; u++) {
        if (adj[u].length === 0) continue;
        const counts = new Map();
        let maxCount = 0;
        for (const v of adj[u]) {
          const c = (counts.get(membership[v]) || 0) + 1;
          counts.set(membership[v], c);
          if (c > maxCount) maxCount = c;
        }
        if ((counts.get(membership[u]) || 0) < maxCount) {
          return false;
        }
      }
      return true;
    }

    function sweepGraph(g) {
      const partitions = [];
      const ks = [];
      const qs = [];
      const plantedAris = [];
      let allFixedPoints = true;
      let allConverged = true;

      for (let s = 1; s <= 30; s++) {
        const mem = engine.labelPropagation(g.n, g.edges, s);
        const tr = engine.labelPropagationTrace(g.n, g.edges, s, 1.0, 0, 0);
        if (!tr.converged) allConverged = false;
        if (!verifyRaghavanFixedPoint(g.n, g.edges, mem)) allFixedPoints = false;
        if (!verifyRaghavanFixedPoint(g.n, g.edges, tr.membership)) allFixedPoints = false;
        partitions.push(mem);
        ks.push(new Set(mem).size);
        qs.push(engine.modularity(g.n, g.edges, mem, 1.0));
        if (g.planted) {
          plantedAris.push(engine.adjustedRandIndex(g.planted, mem));
        }
      }

      let pairSum = 0;
      let pairMin = Infinity;
      let pairCount = 0;
      for (let i = 0; i < partitions.length; i++) {
        for (let j = i + 1; j < partitions.length; j++) {
          const a = engine.adjustedRandIndex(partitions[i], partitions[j]);
          pairSum += a;
          if (a < pairMin) pairMin = a;
          pairCount++;
        }
      }

      return {
        kMin: Math.min(...ks),
        kMax: Math.max(...ks),
        qMin: Math.min(...qs),
        qMax: Math.max(...qs),
        pairAriMean: pairSum / pairCount,
        pairAriMin: pairMin,
        plantedAriMean: plantedAris.length ? plantedAris.reduce((a, b) => a + b, 0) / plantedAris.length : null,
        plantedAriMin: plantedAris.length ? Math.min(...plantedAris) : null,
        allFixedPoints,
        allConverged
      };
    }

    const karate = SAMPLES.karate();
    const fineTrace = engine.labelPropagationTrace(karate.n, karate.edges, 1, 1.0, 1, 0);

    return {
      karate: sweepGraph(karate),
      ring: sweepGraph(SAMPLES.ring_cliques()),
      bc: sweepGraph(SAMPLES.badly_connected()),
      planted15: sweepGraph(SAMPLES.planted(0.15, 7)),
      planted50: sweepGraph(SAMPLES.planted(0.50, 7)),
      finePhases: [...new Set(fineTrace.frames.map((f) => f.phase))],
      nonConvMsg: formatConvergenceNotice({ converged: false }),
      convMsg: formatConvergenceNotice({ converged: true })
    };
  });

  // Every run satisfies Raghavan's fixed point and reports converged = true.
  for (const run of [res.karate, res.ring, res.bc, res.planted15, res.planted50]) {
    expect(run.allFixedPoints).toBe(true);
    expect(run.allConverged).toBe(true);
  }

  // Karate seeds 1..30: k 2..4, Q ~0.3194..0.4151, pairwise ARI mean ~0.679, min ~0.184.
  expect(res.karate.kMin).toBeGreaterThanOrEqual(2);
  expect(res.karate.kMax).toBeLessThanOrEqual(4);
  expect(res.karate.qMin).toBeCloseTo(0.3194, 3);
  expect(res.karate.qMax).toBeCloseTo(0.4151, 3);
  expect(res.karate.pairAriMean).toBeCloseTo(0.679, 2);
  expect(res.karate.pairAriMin).toBeCloseTo(0.184, 2);

  // Ring of 30 K5: k 28..30, Q 0.8758..0.8774.
  expect(res.ring.kMin).toBeGreaterThanOrEqual(28);
  expect(res.ring.kMax).toBeLessThanOrEqual(30);
  expect(res.ring.qMin).toBeGreaterThanOrEqual(0.8757);
  expect(res.ring.qMax).toBeLessThanOrEqual(0.8775);

  // Badly-connected demo: k = 3, Q 0.6549..0.6559.
  expect(res.bc.kMin).toBe(3);
  expect(res.bc.kMax).toBe(3);
  expect(res.bc.qMin).toBeGreaterThanOrEqual(0.6548);
  expect(res.bc.qMax).toBeLessThanOrEqual(0.6560);

  // Planted mixing 0.15: exact recovery (k = 4, ARI = 1.0 on every seed).
  expect(res.planted15.kMin).toBe(4);
  expect(res.planted15.kMax).toBe(4);
  expect(res.planted15.plantedAriMin).toBeCloseTo(1.0, 6);

  // Planted mixing 0.50: floods the graph (k 1..3, Q 0..0.265, mean ARI vs planted ~0.008).
  expect(res.planted50.kMin).toBe(1);
  expect(res.planted50.kMax).toBeLessThanOrEqual(3);
  expect(res.planted50.qMin).toBeCloseTo(0.0, 6);
  expect(res.planted50.qMax).toBeLessThanOrEqual(0.27);
  expect(res.planted50.plantedAriMean).toBeLessThan(0.05);

  expect(res.finePhases).toEqual(expect.arrayContaining(['init', 'relabel', 'sweep', 'done']));
  expect(res.nonConvMsg).toContain('100-sweep cap');
  expect(res.nonConvMsg).toContain('not settled');
  expect(res.convMsg).toBe('');
});

test('live UI drives Spectral 2D embedding, k-means stepping, linked hover, automatic and fixed k, and Label Propagation with ARI', async ({ page, baseURL }) => {
  const runtimeErrors = [];
  page.on('pageerror', (err) => runtimeErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(msg.text());
  });

  await openReady(page, baseURL);

  // All 7 algorithm buttons are one click away in their grouped selector.
  for (const id of [
    '#algoLouvain',
    '#algoLeiden',
    '#algoGirvanNewman',
    '#algoAgglomerative',
    '#algoWalktrap',
    '#algoSpectral',
    '#algoLabelPropagation'
  ]) {
    await expect(page.locator(id)).toBeVisible();
  }

  // 1. Switch to Spectral (default k = 0 Automatic -> picks k = 4 on Karate).
  await page.click('#algoSpectral');
  await waitForIdle(page);

  await expect(page.locator('#spectralControls')).toBeVisible();
  await expect(page.locator('#embeddingColumn')).toBeVisible();
  await expect(page.locator('#dendrogramPanel')).toBeHidden();
  await expect(page.locator('#ariDeterministicNote')).toBeHidden();
  await expect(page.locator('#ariSweepBody')).toBeVisible();
  await expect(page.locator('#seedInput')).toBeEnabled();
  await expect(page.locator('#spectralAutoCheck')).toBeChecked();
  await expect(page.locator('#spectralPickedK')).toContainText('Picked k = 4 (auto)');
  await expect(page.locator('#embeddingMeta')).toContainText('Picked k = 4 (auto)');
  await expect(page.locator('#spectralViewKmeans')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#spectralViewEigen')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#spectralAxisControls')).toBeVisible();
  await expect(page.locator('#eigenvaluesPanel')).toBeVisible();
  await expect(page.locator('#metricK')).toHaveText('4');
  await expect(page.locator('#metricQ')).toHaveText('0.4198');

  // Step through k-means trace and verify the canvas redraws across phases and matches trace frames.
  const stepping = await page.evaluate(() => {
    const api = window.GraphClustering;
    const st = api.getState();
    const frames = st.trace.frames;
    const centroidIdx = frames.findIndex((f) => f.phase === 'init_centroid');
    const lastCentroidIdx = frames.map((f) => f.phase).lastIndexOf('init_centroid');
    const assignIdx = frames.findIndex((f) => f.phase === 'assign');
    const doneIdx = frames.length - 1;
    const canvas = document.getElementById('embeddingCanvas');

    api.stepTo(centroidIdx);
    const snap1 = canvas.toDataURL();
    const plot1 = api.getState().spectralPlot;

    api.stepTo(lastCentroidIdx);
    const plotLastCentroid = api.getState().spectralPlot;

    api.stepTo(assignIdx);
    const snap2 = canvas.toDataURL();
    const plotAssign = api.getState().spectralPlot;

    api.stepTo(doneIdx);
    const snap3 = canvas.toDataURL();
    const plotDone = api.getState().spectralPlot;

    return {
      centroidCountStart: plot1.diamonds.length,
      centroidCountEnd: plotLastCentroid.diamonds.length,
      assignClusters: plotAssign.diamonds.length,
      doneClusters: plotDone.diamonds.length,
      changedCentroidToAssign: snap1 !== snap2,
      changedAssignToDone: snap2 !== snap3
    };
  });

  expect(stepping.centroidCountStart).toBe(1);
  expect(stepping.centroidCountEnd).toBe(4);
  expect(stepping.assignClusters).toBe(4);
  expect(stepping.doneClusters).toBe(4);
  expect(stepping.changedCentroidToAssign).toBe(true);
  expect(stepping.changedAssignToDone).toBe(true);

  // Linked hover in default "What k-means used" view: independently project node 0 from trace.kmeans_points.
  await page.locator('#embeddingCanvas').scrollIntoViewIfNeeded();
  const kmeansPoint0 = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    const canvas = document.getElementById('embeddingCanvas');
    const rect = canvas.getBoundingClientRect();
    const lastIter = [...st.trace.frames].reverse().find((f) => f.phase === 'iterate');
    const pts = st.trace.kmeans_points.map((r) => [r[0], r[1]]);
    const extra = (lastIter?.centroids || []).map((c) => [c.coords[0], c.coords[1]]);
    const all = [...pts, ...extra];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of all) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const padX = (maxX - minX) * 0.14;
    const padY = (maxY - minY) * 0.14;
    const bMinX = minX - padX, bMaxX = maxX + padX;
    const bMinY = minY - padY, bMaxY = maxY + padY;
    const plotX = 56, plotY = 22;
    const plotW = Math.max(20, rect.width - 56 - 18);
    const plotH = Math.max(20, rect.height - 22 - 42);
    const [vx, vy] = pts[0];
    return {
      x: rect.left + plotX + ((vx - bMinX) / (bMaxX - bMinX)) * plotW,
      y: rect.top + plotY + (1 - (vy - bMinY) / (bMaxY - bMinY)) * plotH,
      vx,
      vy
    };
  });
  await page.mouse.move(kmeansPoint0.x, kmeansPoint0.y);
  await expect(page.locator('#hoverReadout')).toContainText('id 0');
  await expect(page.locator('#embeddingReadout')).toContainText('id 0');
  await expect(page.locator('#embeddingReadout')).toContainText(`u1 = ${kmeansPoint0.vx.toFixed(4)}`);
  const hoveredFromKmeans = await page.evaluate(() => window.GraphClustering.getState().hoverNode);
  expect(hoveredFromKmeans).toBe(0);

  // Switch to "Eigenvectors 2 and 3" view and verify hover works there too.
  await page.click('#spectralViewEigen');
  await expect(page.locator('#spectralViewEigen')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#spectralAxisControls')).toBeHidden();
  await expect(page.locator('#embeddingViewNote')).toContainText('k-means did not use this picture');
  await page.locator('#embeddingCanvas').scrollIntoViewIfNeeded();

  const eigenPoint0 = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    const canvas = document.getElementById('embeddingCanvas');
    const rect = canvas.getBoundingClientRect();
    const pts = st.trace.embedding.map((p) => [p[0], p[1]]);
    const mem = st.trace.frames[st.frameIndex].membership;
    const groups = new Map();
    for (let i = 0; i < pts.length; i++) {
      const c = mem[i];
      if (!groups.has(c)) groups.set(c, [0, 0, 0]);
      const g = groups.get(c);
      g[0] += pts[i][0];
      g[1] += pts[i][1];
      g[2] += 1;
    }
    const avgs = [...groups.values()].map(([sx, sy, n]) => [sx / n, sy / n]);
    const all = [...pts, ...avgs];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of all) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const padX = (maxX - minX) * 0.14;
    const padY = (maxY - minY) * 0.14;
    const bMinX = minX - padX, bMaxX = maxX + padX;
    const bMinY = minY - padY, bMaxY = maxY + padY;
    const plotX = 56, plotY = 22;
    const plotW = Math.max(20, rect.width - 56 - 18);
    const plotH = Math.max(20, rect.height - 22 - 42);
    const [vx, vy] = pts[0];
    return {
      x: rect.left + plotX + ((vx - bMinX) / (bMaxX - bMinX)) * plotW,
      y: rect.top + plotY + (1 - (vy - bMinY) / (bMaxY - bMinY)) * plotH,
      vx,
      vy
    };
  });
  await page.mouse.move(eigenPoint0.x, eigenPoint0.y);
  await expect(page.locator('#hoverReadout')).toContainText('id 0');
  await expect(page.locator('#embeddingReadout')).toContainText('id 0');
  await expect(page.locator('#embeddingReadout')).toContainText(`v2 = ${eigenPoint0.vx.toFixed(4)}`);
  const hoveredFromEigen = await page.evaluate(() => window.GraphClustering.getState().hoverNode);
  expect(hoveredFromEigen).toBe(0);

  // Switch back to k-means view before checking graph-to-plot linked hover.
  await page.click('#spectralViewKmeans');

  // Linked hover the other direction: hovering node 33 on the graph highlights it in the spectral readout.
  const graphPoint33 = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    const canvas = document.getElementById('graphCanvas');
    const rect = canvas.getBoundingClientRect();
    const pad = Math.max(24, Math.min(40, Math.min(rect.width, rect.height) * 0.08));
    const scale = Math.min(Math.max(20, rect.width - pad * 2), Math.max(20, rect.height - pad * 2)) / 2;
    const p = st.graph.positions[33];
    return {
      x: rect.left + rect.width / 2 + p.x * scale,
      y: rect.top + rect.height / 2 + p.y * scale
    };
  });
  await page.mouse.move(graphPoint33.x, graphPoint33.y);
  await expect(page.locator('#hoverReadout')).toContainText('id 33');
  await expect(page.locator('#embeddingReadout')).toContainText('id 33');
  const hoveredFromGraph = await page.evaluate(() => window.GraphClustering.getState().hoverNode);
  expect(hoveredFromGraph).toBe(33);

  // Switch to fixed k = 3 via UI controls.
  await page.uncheck('#spectralAutoCheck');
  await expect(page.locator('#spectralKInput')).toBeEnabled();
  await page.fill('#spectralKInput', '3');
  await page.locator('#spectralKInput').dispatchEvent('change');
  await waitForIdle(page);
  await expect(page.locator('#spectralPickedK')).toContainText('Fixed k = 3');
  await expect(page.locator('#metricK')).toHaveText('3');
  await expect(page.locator('#metricQ')).toHaveText('0.3991');

  // 2. Switch to Label Propagation and test on Planted Partition at low and high mixing.
  await page.click('#algoLabelPropagation');
  await expect(page.locator('#embeddingColumn')).toBeHidden();
  await expect(page.locator('#spectralControls')).toBeHidden();
  await expect(page.locator('#resolutionHint')).toBeVisible();
  await expect(page.locator('#ariSweepBody')).toBeVisible();
  await expect(page.locator('#convergenceNotice')).toBeHidden();

  await page.selectOption('#sampleSelect', 'planted');
  await page.click('#algoLabelPropagation');
  await expect(page.locator('#plantedAriRow')).toBeVisible();
  await expect(page.locator('#metricPlantedAri')).toContainText('1.0000');

  // High mixing (0.50) causes flooding under LPA; planted ARI drops sharply.
  await page.evaluate(() => {
    window.GraphClustering.loadSample('planted', { applyRecommended: false, mixing: 0.5, graphSeed: 7 });
    window.GraphClustering.setParams({ algorithm: 'label_propagation', seed: 1 });
  });
  await expect(page.locator('#plantedAriRow')).toBeVisible();
  const floodedAri = await page.locator('#metricPlantedAri').textContent();
  const parsedAri = parseFloat(floodedAri);
  expect(Number.isFinite(parsedAri)).toBe(true);
  expect(parsedAri).toBeLessThan(0.35);

  // Also confirm planted ARI readout works with Spectral (k = 4 on mixing 0.15).
  await page.evaluate(() => {
    window.GraphClustering.loadSample('planted', { applyRecommended: false, mixing: 0.15, graphSeed: 7 });
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 4, seed: 1 });
  });
  await waitForIdle(page);
  await expect(page.locator('#plantedAriRow')).toBeVisible();
  await expect(page.locator('#metricPlantedAri')).toContainText('1.0000');

  // 3. Teaching copy checks for Spectral and Label Propagation cards.
  const specCard = page.locator('.gc-guide-card', { hasText: 'Spectral Clustering' });
  await expect(specCard).toHaveCount(1);
  await expect(specCard).toContainText('eigenvector');
  await expect(specCard).toContainText('k-means');
  await expect(specCard).toContainText('uneven');
  await expect(specCard).toContainText('200 nodes');

  const lpaCard = page.locator('.gc-guide-card', { hasText: 'Label Propagation' });
  await expect(lpaCard).toHaveCount(1);
  await expect(lpaCard).toContainText('most common label');
  await expect(lpaCard).toContainText('linear time');
  await expect(lpaCard).toContainText('floods');
  await expect(lpaCard).toContainText('seed-stability');

  // 4. Both themes and 768px layout with 7-method selector + 2D embedding view open.
  await page.click('[data-theme-toggle="light"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.click('[data-theme-toggle="dark"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.setViewportSize({ width: 768, height: 900 });
  const layout768 = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const embCol = document.getElementById('embeddingColumn').getBoundingClientRect();
    const graphBox = document.getElementById('graphCanvas').getBoundingClientRect();
    const btns = Array.from(document.querySelectorAll('.gc-seg-btn')).map((b) => {
      const r = b.getBoundingClientRect();
      return { id: b.id, width: r.width, height: r.height, clipped: b.scrollWidth > b.clientWidth + 1 };
    });
    return {
      overflow,
      embStacked: embCol.top >= graphBox.bottom - 2,
      btns
    };
  });
  expect(layout768.overflow).toBeLessThanOrEqual(1);
  expect(layout768.embStacked).toBe(true);
  for (const b of layout768.btns) {
    expect(b.width).toBeGreaterThan(60);
    expect(b.clipped).toBe(false);
  }

  expect(runtimeErrors).toEqual([]);
});

test('graphs over the 200-node cap disable Spectral with an explicit explanation, while graphs under it run with budgeted sweeps and working status', async ({ page, baseURL }) => {
  const runtimeErrors = [];
  page.on('pageerror', (err) => runtimeErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') runtimeErrors.push(msg.text());
  });

  await openReady(page, baseURL);

  // Start on Spectral on Karate to also exercise fallback when loading an oversized graph.
  await page.click('#algoSpectral');
  await waitForIdle(page);
  await expect(page.locator('#embeddingColumn')).toBeVisible();
  await expect(page.locator('#spectralCapNotice')).toBeHidden();

  // 1. Just over the 200-node cap: 205-node cycle (205 nodes, 205 edges).
  const overLines = [];
  for (let i = 0; i < 205; i++) {
    overLines.push(`${i},${(i + 1) % 205}`);
  }
  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', overLines.join('\n'));
  await page.click('#applyCustomBtn');

  const specBtn = page.locator('#algoSpectral');
  await expect(specBtn).toBeVisible();
  await expect(specBtn).toBeDisabled();
  await expect(specBtn).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#spectralCapNotice')).toBeVisible();
  await expect(page.locator('#spectralCapNotice')).toContainText('200 nodes');
  await expect(page.locator('#spectralCapNotice')).toContainText('205');
  await expect(page.locator('#spectralCapNotice')).toContainText('cube of the node count');
  await expect(page.locator('#embeddingColumn')).toBeHidden();

  const cappedState = await page.evaluate(() => {
    const api = window.GraphClustering;
    const skipped = api.setParams({ algorithm: 'spectral' });
    const st = api.getState();
    return {
      maxNodes: api.SPECTRAL_MAX_NODES,
      algorithm: st.algorithm,
      spectralAllowed: st.spectralAllowed,
      skipped
    };
  });
  expect(cappedState.maxNodes).toBe(200);
  expect(cappedState.algorithm).toBe('leiden');
  expect(cappedState.spectralAllowed).toBe(false);
  expect(cappedState.skipped.skipped).toBe(true);
  expect(cappedState.skipped.reason).toContain('200 nodes');

  // 2. Under the 200-node cap: 25 K5 cliques in a ring (125 nodes, 275 edges).
  const underLines = [];
  for (let c = 0; c < 25; c++) {
    const base = c * 5;
    for (let i = 0; i < 5; i++) {
      for (let j = i + 1; j < 5; j++) {
        underLines.push(`${base + i},${base + j}`);
      }
    }
    underLines.push(`${base + 1},${((c + 1) % 25) * 5}`);
  }
  await page.fill('#edgeListInput', underLines.join('\n'));
  await page.click('#applyCustomBtn');

  await expect(specBtn).toBeEnabled();
  await expect(page.locator('#spectralCapNotice')).toBeHidden();

  // Trigger Spectral: verify working banner appears during worker execution and clears on idle.
  await page.click('#algoSpectral');
  await expect(page.locator('#engineBanner')).toBeVisible();
  await expect(page.locator('#engineBanner')).toContainText('Working:');
  await waitForIdle(page, 25_000);
  await expect(page.locator('#engineBanner')).toBeHidden();

  const underResult = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return {
      algorithm: st.algorithm,
      spectralAllowed: st.spectralAllowed,
      embLen: st.trace?.embedding?.length || 0,
      ariSeeds: st.stability?.numSeeds || 0,
      ariPairs: st.stability?.pairCount || 0,
      nullDraws: st.nullModel?.numDraws || 0
    };
  });
  expect(underResult.algorithm).toBe('spectral');
  expect(underResult.spectralAllowed).toBe(true);
  expect(underResult.embLen).toBe(125);
  expect(underResult.ariSeeds).toBe(4);
  expect(underResult.ariPairs).toBe(6);
  expect(underResult.nullDraws).toBe(2);
  await expect(page.locator('#embeddingColumn')).toBeVisible();
  await expect(page.locator('#ariPairs')).toContainText('4 seeds (6 pairs)');
  await expect(page.locator('#nullDrawsMeta')).toHaveText('2 rewired draws');

  expect(runtimeErrors).toEqual([]);
});

test('both spectral views replay plotted points and diamonds against the trace across k = 1, 2, 3 (changed columns), k = n, and n = 2', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // Load 6-node cycle C6.
  const c6Edges = ['0,1', '1,2', '2,3', '3,4', '4,5', '5,0'].join('\n');
  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', c6Edges);
  await page.click('#applyCustomBtn');

  // 1. k = 2: exact 2D k-means space with unit circle, engine centroids on every frame, and iterate inertia wording.
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1, granularity: 1 });
  });
  await waitForIdle(page);

  await expect(page.locator('#spectralViewKmeans')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#spectralAxisControls')).toBeHidden();
  await expect(page.locator('#embeddingViewNote')).toContainText('unit circle');

  const k2Replay = await page.evaluate(() => {
    const api = window.GraphClustering;
    const st = api.getState();
    const tr = st.trace;
    const frames = tr.frames;
    const initIdx = frames.findIndex((f) => f.phase === 'init_centroid');
    const assignIdx = frames.findIndex((f) => f.phase === 'assign');
    const iterIdx = frames.findIndex((f) => f.phase === 'iterate');
    const lastIter = [...frames].reverse().find((f) => f.phase === 'iterate');
    const doneIdx = frames.length - 1;

    const checkKmeansFrame = (idx, expectedCentroids) => {
      api.stepTo(idx);
      const plot = api.getState().spectralPlot;
      const maxPtErr = Math.max(...plot.points.map((p) => Math.max(
        Math.abs(p.x - tr.kmeans_points[p.id][0]),
        Math.abs(p.y - tr.kmeans_points[p.id][1])
      )));
      const maxNormErr = Math.max(...plot.points.map((p) => Math.abs(Math.hypot(p.x, p.y) - 1)));
      const maxCenErr = expectedCentroids.length === plot.diamonds.length
        ? Math.max(0, ...plot.diamonds.map((d, s) => Math.max(
            Math.abs(d.x - expectedCentroids[s].coords[0]),
            Math.abs(d.y - expectedCentroids[s].coords[1])
          )))
        : Infinity;
      const labelsMatch = expectedCentroids.every((c, s) => plot.diamonds[s]?.label === c.label);
      return {
        drawUnitCircle: plot.drawUnitCircle,
        unitCircleR: plot.unitCircle?.r || 0,
        pointCount: plot.points.length,
        diamondCount: plot.diamonds.length,
        maxPtErr,
        maxNormErr,
        maxCenErr,
        labelsMatch,
        frameNote: document.getElementById('frameNote').textContent,
        frameMetric: document.getElementById('frameMetric').textContent
      };
    };

    const atInit = checkKmeansFrame(initIdx, frames[initIdx].centroids);
    const atAssign = checkKmeansFrame(assignIdx, frames[assignIdx].centroids);
    const atIter = checkKmeansFrame(iterIdx, frames[iterIdx].centroids);
    const atDone = checkKmeansFrame(doneIdx, lastIter.centroids);
    const doneFrameRawCentroids = frames[doneIdx].centroids.length;

    // Switch to Eigenvectors 2 and 3 and independently verify plotted points and cluster averages.
    api.setSpectralView('eigen');
    api.stepTo(doneIdx);
    const eigenPlot = api.getState().spectralPlot;
    const eigenMaxPtErr = Math.max(...eigenPlot.points.map((p) => Math.max(
      Math.abs(p.x - tr.embedding[p.id][0]),
      Math.abs(p.y - tr.embedding[p.id][1])
    )));
    const mem = frames[doneIdx].membership;
    const expectedByComm = new Map();
    for (let i = 0; i < tr.embedding.length; i++) {
      const c = mem[i];
      if (!expectedByComm.has(c)) expectedByComm.set(c, [0, 0, 0]);
      const g = expectedByComm.get(c);
      g[0] += tr.embedding[i][0];
      g[1] += tr.embedding[i][1];
      g[2] += 1;
    }
    let eigenMaxAvgErr = 0;
    for (const d of eigenPlot.diamonds) {
      const g = expectedByComm.get(d.label);
      eigenMaxAvgErr = Math.max(
        eigenMaxAvgErr,
        Math.abs(d.x - g[0] / g[2]),
        Math.abs(d.y - g[1] / g[2])
      );
    }

    return {
      atInit,
      atAssign,
      atIter,
      atDone,
      doneFrameRawCentroids,
      eigenMaxPtErr,
      eigenMaxAvgErr,
      eigenDiamondKinds: eigenPlot.diamonds.map((d) => d.kind),
      eigenDiamondCount: eigenPlot.diamonds.length,
      eigenViewNote: document.getElementById('embeddingViewNote').textContent,
      eigenReadout: document.getElementById('embeddingReadout').textContent
    };
  });

  expect(k2Replay.atInit.drawUnitCircle).toBe(true);
  expect(k2Replay.atInit.unitCircleR).toBeGreaterThan(40);
  expect(k2Replay.atInit.maxPtErr).toBeLessThan(1e-9);
  expect(k2Replay.atInit.maxNormErr).toBeLessThan(1e-6);
  expect(k2Replay.atInit.maxCenErr).toBeLessThan(1e-9);
  expect(k2Replay.atInit.diamondCount).toBe(1);
  expect(k2Replay.atAssign.maxCenErr).toBeLessThan(1e-9);
  expect(k2Replay.atAssign.labelsMatch).toBe(true);
  expect(k2Replay.atIter.maxCenErr).toBeLessThan(1e-9);
  expect(k2Replay.atIter.labelsMatch).toBe(true);
  expect(k2Replay.atIter.frameMetric).toContain('before centroid move');
  expect(k2Replay.atIter.frameNote).toContain('before move');
  expect(k2Replay.doneFrameRawCentroids).toBe(0);
  expect(k2Replay.atDone.diamondCount).toBe(2);
  expect(k2Replay.atDone.maxCenErr).toBeLessThan(1e-9);
  expect(k2Replay.atDone.labelsMatch).toBe(true);

  expect(k2Replay.eigenMaxPtErr).toBeLessThan(1e-9);
  expect(k2Replay.eigenMaxAvgErr).toBeLessThan(1e-9);
  expect(k2Replay.eigenDiamondCount).toBe(2);
  expect(k2Replay.eigenDiamondKinds).toEqual(['cluster_average', 'cluster_average']);
  expect(k2Replay.eigenViewNote).toContain('k-means did not use this picture');
  expect(k2Replay.eigenViewNote).toContain('average');
  expect(k2Replay.eigenReadout).toContain('average');
  expect(k2Replay.eigenReadout).not.toContain('centroids');

  // 2. k = 3 with changed column pair (columns 2 and 3 of 3) via live UI selects.
  await page.click('#spectralViewKmeans');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 3, seed: 1, granularity: 1 });
  });
  await waitForIdle(page);

  await expect(page.locator('#spectralAxisControls')).toBeVisible();
  await expect(page.locator('#embeddingViewNote')).toContainText('projection of the 3D');

  await page.selectOption('#spectralColX', '1');
  await page.selectOption('#spectralColY', '2');
  await page.locator('#embeddingCanvas').scrollIntoViewIfNeeded();

  const k3Replay = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    const tr = st.trace;
    const lastIter = [...tr.frames].reverse().find((f) => f.phase === 'iterate');
    const plot = st.spectralPlot;
    const maxPtErr = Math.max(...plot.points.map((p) => Math.max(
      Math.abs(p.x - tr.kmeans_points[p.id][1]),
      Math.abs(p.y - tr.kmeans_points[p.id][2])
    )));
    const maxCenErr = Math.max(...plot.diamonds.map((d, s) => Math.max(
      Math.abs(d.x - lastIter.centroids[s].coords[1]),
      Math.abs(d.y - lastIter.centroids[s].coords[2])
    )));
    const rect = document.getElementById('embeddingCanvas').getBoundingClientRect();
    const allPts = [
      ...tr.kmeans_points.map((r) => [r[1], r[2]]),
      ...lastIter.centroids.map((c) => [c.coords[1], c.coords[2]])
    ];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of allPts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const padX = (maxX - minX) * 0.14;
    const padY = (maxY - minY) * 0.14;
    const bMinX = minX - padX, bMaxX = maxX + padX;
    const bMinY = minY - padY, bMaxY = maxY + padY;
    const plotX = 56, plotY = 22;
    const plotW = Math.max(20, rect.width - 56 - 18);
    const plotH = Math.max(20, rect.height - 22 - 42);
    const [vx, vy] = [tr.kmeans_points[2][1], tr.kmeans_points[2][2]];
    return {
      colX: plot.colX,
      colY: plot.colY,
      drawUnitCircle: plot.drawUnitCircle,
      maxPtErr,
      maxCenErr,
      pt2Screen: {
        x: rect.left + plotX + ((vx - bMinX) / (bMaxX - bMinX)) * plotW,
        y: rect.top + plotY + (1 - (vy - bMinY) / (bMaxY - bMinY)) * plotH
      },
      pt2Expected: [vx, vy]
    };
  });
  expect(k3Replay.colX).toBe(1);
  expect(k3Replay.colY).toBe(2);
  expect(k3Replay.drawUnitCircle).toBe(false);
  expect(k3Replay.maxPtErr).toBeLessThan(1e-9);
  expect(k3Replay.maxCenErr).toBeLessThan(1e-9);
  await expect(page.locator('#embeddingViewNote')).toContainText('columns 2 and 3 of 3');

  // Hover node 2 under the changed column pair and verify coordinate readout matches cols 2 and 3.
  await page.mouse.move(k3Replay.pt2Screen.x, k3Replay.pt2Screen.y);
  await expect(page.locator('#embeddingReadout')).toContainText('id 2');
  await expect(page.locator('#embeddingReadout')).toContainText(`u2 = ${k3Replay.pt2Expected[0].toFixed(4)}`);
  await expect(page.locator('#embeddingReadout')).toContainText(`u3 = ${k3Replay.pt2Expected[1].toFixed(4)}`);

  // 3. k = 1: k-means view explains 1D single cluster; eigenvector view still plots embedding + 1 cluster average.
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 1, seed: 1, granularity: 1 });
  });
  await waitForIdle(page);

  await expect(page.locator('#spectralAxisControls')).toBeHidden();
  await expect(page.locator('#embeddingViewNote')).toContainText('k = 1');
  const k1Check = await page.evaluate(() => {
    const api = window.GraphClustering;
    const kmPlot = api.getState().spectralPlot;
    api.setSpectralView('eigen');
    const st = api.getState();
    const tr = st.trace;
    const meanX = tr.embedding.reduce((s, p) => s + p[0], 0) / tr.embedding.length;
    const meanY = tr.embedding.reduce((s, p) => s + p[1], 0) / tr.embedding.length;
    const evPlot = st.spectralPlot;
    return {
      kmStatus: kmPlot.status,
      kmPoints: kmPlot.points.length,
      evPoints: evPlot.points.length,
      evDiamonds: evPlot.diamonds.length,
      evAvgErr: Math.max(Math.abs(evPlot.diamonds[0].x - meanX), Math.abs(evPlot.diamonds[0].y - meanY))
    };
  });
  expect(k1Check.kmStatus).toBe('k_is_1');
  expect(k1Check.kmPoints).toBe(0);
  expect(k1Check.evPoints).toBe(6);
  expect(k1Check.evDiamonds).toBe(1);
  expect(k1Check.evAvgErr).toBeLessThan(1e-9);

  // 4. k = n (k = 6 on C6): k-means did not run; eigenvector view still plots embedding + 6 singleton averages.
  await page.click('#spectralViewKmeans');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 6, seed: 1, granularity: 1 });
  });
  await waitForIdle(page);

  await expect(page.locator('#embeddingViewNote')).toContainText('k-means did not run');
  const knCheck = await page.evaluate(() => {
    const api = window.GraphClustering;
    const st0 = api.getState();
    const kmStatus = st0.spectralPlot.status;
    const kmRawLen = st0.trace.kmeans_points.length;
    api.setSpectralView('eigen');
    const st1 = api.getState();
    const evPlot = st1.spectralPlot;
    const maxPtErr = Math.max(...evPlot.points.map((p) => Math.max(
      Math.abs(p.x - st1.trace.embedding[p.id][0]),
      Math.abs(p.y - st1.trace.embedding[p.id][1])
    )));
    return {
      kmStatus,
      kmRawLen,
      evPoints: evPlot.points.length,
      evDiamonds: evPlot.diamonds.length,
      maxPtErr
    };
  });
  expect(knCheck.kmRawLen).toBe(0);
  expect(knCheck.kmStatus).toBe('no_kmeans');
  expect(knCheck.evPoints).toBe(6);
  expect(knCheck.evDiamonds).toBe(6);
  expect(knCheck.maxPtErr).toBeLessThan(1e-9);

  // 5. n = 2: raw embedding holds eigenvectors 1 and 2, so eigenvector view labels axes v1 and v2.
  await page.fill('#edgeListInput', 'A,B');
  await page.click('#applyCustomBtn');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 0, seed: 1, granularity: 1 });
  });
  await waitForIdle(page);
  await page.click('#spectralViewEigen');

  const n2Check = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return {
      xAxisLabel: st.spectralPlot.xAxisLabel,
      yAxisLabel: st.spectralPlot.yAxisLabel,
      meta: document.getElementById('embeddingMeta').textContent,
      note: document.getElementById('embeddingViewNote').textContent
    };
  });
  expect(n2Check.xAxisLabel).toContain('v1');
  expect(n2Check.yAxisLabel).toContain('v2');
  expect(n2Check.meta).toContain('eigenvectors 1 & 2');
  expect(n2Check.note).toContain('eigenvectors 1 and 2');
});

test('eigenvalues match closed forms, zero count matches connected components, and cutoff tie notes arbitrary vectors', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // 1. Cycle C6: closed-form normalized Laplacian eigenvalues 1 - cos(2*pi*j/6) = [0, 0.5, 0.5, 1.5, 1.5, 2].
  const c6ClosedForm = Array.from({ length: 6 }, (_, j) => 1 - Math.cos((2 * Math.PI * j) / 6)).sort((a, b) => a - b);
  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', ['0,1', '1,2', '2,3', '3,4', '4,5', '5,0'].join('\n'));
  await page.click('#applyCustomBtn');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1 });
  });
  await waitForIdle(page);

  const c6Eig = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('#eigenvaluesList .gc-eig-item'));
    return {
      values: items.map((el) => Number(el.dataset.value)),
      usedFlags: items.map((el) => el.dataset.used === 'true'),
      zeroText: document.getElementById('eigenvaluesZeroNote').textContent,
      tieHidden: document.getElementById('eigenvaluesTieNote').hidden,
      tieText: document.getElementById('eigenvaluesTieNote').textContent
    };
  });
  expect(c6Eig.values.length).toBe(6);
  for (let i = 0; i < 6; i++) {
    expect(c6Eig.values[i]).toBeCloseTo(c6ClosedForm[i], 6);
  }
  expect(c6Eig.usedFlags).toEqual([true, true, false, false, false, false]);
  expect(c6Eig.zeroText).toContain('1 zero');
  expect(c6Eig.zeroText).toContain('1 connected component');
  expect(c6Eig.tieHidden).toBe(false);
  expect(c6Eig.tieText).toContain('arbitrary');

  // At k = 3 on C6, lambda_3 = 0.5 != lambda_4 = 1.5, so tie notice hides.
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 3, seed: 1 });
  });
  await waitForIdle(page);
  await expect(page.locator('#eigenvaluesTieNote')).toBeHidden();

  // 2. Two disjoint triangles (K3 + K3): closed-form eigenvalues [0, 0, 1.5, 1.5, 1.5, 1.5], 2 connected components.
  const twoTri = ['A,B', 'B,C', 'C,A', 'D,E', 'E,F', 'F,D'].join('\n');
  await page.fill('#edgeListInput', twoTri);
  await page.click('#applyCustomBtn');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1 });
  });
  await waitForIdle(page);

  const triEig = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('#eigenvaluesList .gc-eig-item'));
    return {
      values: items.map((el) => Number(el.dataset.value)),
      zeroText: document.getElementById('eigenvaluesZeroNote').textContent,
      tieHidden: document.getElementById('eigenvaluesTieNote').hidden
    };
  });
  const expectedTwoTri = [0, 0, 1.5, 1.5, 1.5, 1.5];
  expect(triEig.values.length).toBe(6);
  for (let i = 0; i < 6; i++) {
    expect(triEig.values[i]).toBeCloseTo(expectedTwoTri[i], 6);
  }
  expect(triEig.zeroText).toContain('2 zeros');
  expect(triEig.zeroText).toContain('2 connected components');
  expect(triEig.tieHidden).toBe(true);

  // At k = 3 on K3 + K3, lambda_3 = lambda_4 = 1.5 -> arbitrary-vectors notice appears.
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 3, seed: 1 });
  });
  await waitForIdle(page);
  await expect(page.locator('#eigenvaluesTieNote')).toBeVisible();
  await expect(page.locator('#eigenvaluesTieNote')).toContainText('arbitrary');
});

test('new spectral controls and eigenvalues clear WCAG AA contrast in both themes and fit at 390 px', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  // Use Karate (k = 4) so axis picker and "Show all 34 eigenvalues" fold are visible, then C6 k = 2 for tie notice.
  await page.click('#algoSpectral');
  await waitForIdle(page);

  const karateContrastSel = [
    '#spectralViewKmeans',
    '#spectralViewEigen',
    '#spectralAxisControls .gc-axis-field span',
    '#spectralColX',
    '#spectralColY',
    '#embeddingViewNote',
    '#embeddingReadout',
    '#eigenvaluesHeading',
    '#eigenvaluesExplain',
    '#eigenvaluesZeroNote',
    '#eigenvaluesList .gc-eig-idx',
    '#eigenvaluesList .gc-eig-val',
    '#eigenvaluesList .gc-eig-tag',
    '#eigenvaluesAllSummary'
  ].join(',');
  await expectContrastAA(page, karateContrastSel);

  // Check 390 px layout on Karate spectral with axis picker + eigenvalues open.
  await page.setViewportSize({ width: 390, height: 844 });
  const layout390 = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const ids = ['spectralViewKmeans', 'spectralViewEigen', 'spectralColX', 'spectralColY', 'eigenvaluesPanel'];
    const rects = ids.map((id) => {
      const el = document.getElementById(id);
      const r = el.getBoundingClientRect();
      return { id, right: r.right, width: r.width };
    });
    return { overflow, clientWidth: document.documentElement.clientWidth, rects };
  });
  expect(layout390.overflow).toBeLessThanOrEqual(1);
  for (const r of layout390.rects) {
    expect(r.width, `${r.id} has zero width`).toBeGreaterThan(0);
    expect(r.right, `${r.id} overflows 390px viewport`).toBeLessThanOrEqual(layout390.clientWidth + 1);
  }

  // Also check tie notice contrast on C6 k = 2 in both themes.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', ['0,1', '1,2', '2,3', '3,4', '4,5', '5,0'].join('\n'));
  await page.click('#applyCustomBtn');
  await page.evaluate(() => {
    window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, seed: 1 });
  });
  await waitForIdle(page);
  await expectContrastAA(page, '#eigenvaluesTieNote, #eigenvaluesList .gc-eig-item.is-boundary-tie .gc-eig-tag');
});
