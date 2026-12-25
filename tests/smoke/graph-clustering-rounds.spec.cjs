// Graph Clustering "Watch the rounds" and Toy / Office sample specs.
// Anchors Toy and Office numbers against external numpy/networkx values, cross-checks
// every sample and mulberry32 random connected graphs against an independent computation
// written from raw links, tests the weighted-average invariant, settled/still-moving/tied/
// disconnected/k!=2 gates, seeded starts and mirroring, plain rule, D and G next-move
// readouts, keyboard navigation, Play, prefers-reduced-motion, layout, and AA contrast.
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

test('Toy and Office reference numbers match numpy/networkx and layouts avoid node-on-edge overlap', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const data = await page.evaluate(() => {
    const api = window.GraphClustering;

    // 1. Toy graph (7 nodes, 8 links)
    const toy = api.SAMPLES.toy();
    const toyTrace = api.engine.spectralKmeansTrace(toy.n, toy.edges, 2, 1, 1.0, 0, 0);
    const toyModel = api.buildLineCutModel(toy, toyTrace, 2);
    const toyRounds = api.computeRoundsTrace({
      n: toy.n,
      edges: toy.edges,
      start: api.SAMPLES.TOY_START,
      solvedPositions: toyModel.positions,
      normalize: true,
      maxRounds: 400,
      allowMirror: false,
      stopAfterSettled: false
    });
    const toyPlain = api.computeRoundsTrace({
      n: toy.n,
      edges: toy.edges,
      start: api.SAMPLES.TOY_START,
      solvedPositions: toyModel.positions,
      normalize: false,
      maxRounds: 50,
      allowMirror: false,
      stopAfterSettled: false
    });

    // Check sides of 0 for Toy rounds 1..20: A, B, C left (<0) and D, E, F, G right (>0).
    let toySidesMatchFromR1 = true;
    for (let r = 1; r <= 20; r++) {
      const pos = toyRounds.rounds[r];
      if (!(pos[0] < 0 && pos[1] < 0 && pos[2] < 0 && pos[3] > 0 && pos[4] > 0 && pos[5] > 0 && pos[6] > 0)) {
        toySidesMatchFromR1 = false;
      }
    }

    // 2. Office graph (16 people, 32 links)
    const office = api.SAMPLES.office();
    const offTrace = api.engine.spectralKmeansTrace(office.n, office.edges, 2, 1, 1.0, 0, 0);
    const offModel = api.buildLineCutModel(office, offTrace, 2);
    const offZeroLeft = offModel.order.slice(0, offModel.zeroCutJ).map((i) => office.labels[i]).sort();
    const offZeroRight = offModel.order.slice(offModel.zeroCutJ).map((i) => office.labels[i]).sort();

    // Girvan-Newman at k = 2 on Office.
    const gnOff = api.engine.girvanNewmanTrace(office.n, office.edges, 1.0, 0, 0);
    const gnTree = api.buildGirvanNewmanDendrogram(gnOff, office.labels);
    const gnLayout = api.layoutDendrogramTree(gnTree);
    const gnTwoIdx = gnTree.levels.findIndex((l) => l.k === 2);
    const gnCut2 = api.cutDendrogramAtLevel(gnLayout, gnTwoIdx);
    const gnOffCut = api.scorePartitionCut(office.n, office.edges, gnCut2.membership);
    const gnGroups = new Map();
    for (let i = 0; i < office.n; i++) {
      const c = gnCut2.membership[i];
      if (!gnGroups.has(c)) gnGroups.set(c, []);
      gnGroups.get(c).push(office.labels[i]);
    }
    const gnGroupSets = Array.from(gnGroups.values()).map((arr) => arr.sort()).sort((a, b) => a.length - b.length);

    // 3. Eigenvalue decay check on Karate, Toy, and Badly-Connected.
    const karate = api.SAMPLES.karate();
    const kTrace = api.engine.spectralKmeansTrace(karate.n, karate.edges, 2, 1, 1.0, 0, 0);
    const kModel = api.buildLineCutModel(karate, kTrace, 2);
    const kRounds = api.computeRoundsTrace({
      n: karate.n,
      edges: karate.edges,
      start: api.generateSeededStart(karate.n, 1),
      solvedPositions: kModel.positions,
      normalize: true,
      maxRounds: 400,
      allowMirror: true,
      stopAfterSettled: true
    });

    const bc = api.SAMPLES.badly_connected();
    const bcTrace = api.engine.spectralKmeansTrace(bc.n, bc.edges, 2, 1, 1.0, 0, 0);
    const bcModel = api.buildLineCutModel(bc, bcTrace, 2);
    const bcRounds = api.computeRoundsTrace({
      n: bc.n,
      edges: bc.edges,
      start: api.generateSeededStart(bc.n, 1),
      solvedPositions: bcModel.positions,
      normalize: true,
      maxRounds: 400,
      allowMirror: true,
      stopAfterSettled: true
    });

    // 4. Layout clearance check: no node sits on a link that is not its own.
    function minNodeToNonIncidentEdge(graph) {
      let best = Infinity;
      const pos = graph.positions;
      for (let i = 0; i < graph.n; i++) {
        for (let e = 0; e < graph.edges.length; e += 2) {
          const u = graph.edges[e];
          const v = graph.edges[e + 1];
          if (i === u || i === v) continue;
          const ax = pos[u].x, ay = pos[u].y;
          const bx = pos[v].x, by = pos[v].y;
          const dx = bx - ax, dy = by - ay;
          const len2 = dx * dx + dy * dy;
          const t = len2 > 0 ? Math.max(0, Math.min(1, ((pos[i].x - ax) * dx + (pos[i].y - ay) * dy) / len2)) : 0;
          const d = Math.hypot(pos[i].x - (ax + t * dx), pos[i].y - (ay + t * dy));
          if (d < best) best = d;
        }
      }
      return best;
    }

    return {
      toy: {
        n: toy.n,
        links: toy.edges.length / 2,
        labels: toy.labels,
        recommended: toy.recommended,
        weightedSum: toyRounds.weightedSum,
        totalDegree: toyRounds.totalDegree,
        slide: toyRounds.weightedAverage,
        r1: toyRounds.rounds[1],
        r3: toyRounds.rounds[3],
        r10: toyRounds.rounds[10],
        r20: toyRounds.rounds[20],
        solved: toyRounds.solvedStretched,
        gap20: toyRounds.gaps[20],
        settled: toyRounds.settled,
        settledRound: toyRounds.settledRound,
        sentenceAt20: api.formatRoundSentence(toyRounds, 20),
        sentenceAt3: api.formatRoundSentence(toyRounds, 3),
        toySidesMatchFromR1,
        plainR1: toyPlain.rounds[1],
        plainR40Min: Math.min(...toyPlain.rounds[40]),
        plainR40Max: Math.max(...toyPlain.rounds[40]),
        zeroCut: toyModel.cuts[toyModel.zeroCutJ - 1],
        zeroCutJ: toyModel.zeroCutJ,
        lowestCutJ: toyModel.lowestCutJ,
        lastCut: toyModel.cuts[toyModel.cuts.length - 1],
        lastExcludedLabel: toy.labels[toyModel.order[toy.n - 1]],
        minClearance: minNodeToNonIncidentEdge(toy)
      },
      office: {
        n: office.n,
        links: office.edges.length / 2,
        description: office.description,
        recommended: office.recommended,
        eigs: offTrace.eigenvalues.slice(0, 3),
        zeroCut: offModel.cuts[offModel.zeroCutJ - 1],
        zeroCutJ: offModel.zeroCutJ,
        lowestCutJ: offModel.lowestCutJ,
        offZeroLeft,
        offZeroRight,
        gnOffCut,
        gnGroupSets,
        minClearance: minNodeToNonIncidentEdge(office)
      },
      decay: {
        toyEigs: toyTrace.eigenvalues.slice(1, 3),
        karateEigs: kTrace.eigenvalues.slice(1, 3),
        karateSettled: kRounds.settled,
        karateSettledRound: kRounds.settledRound,
        karateSentenceEnd: api.formatRoundSentence(kRounds, kRounds.lastRound),
        bcEigs: bcTrace.eigenvalues.slice(1, 3),
        bcSettled: bcRounds.settled,
        bcReachedCap: bcRounds.reachedCap,
        bcLastRound: bcRounds.lastRound,
        bcSentenceEnd: api.formatRoundSentence(bcRounds, bcRounds.lastRound)
      }
    };
  });

  // Toy graph basics and layout clearance.
  expect(data.toy.n).toBe(7);
  expect(data.toy.links).toBe(8);
  expect(data.toy.labels).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
  expect(data.toy.recommended).toMatchObject({ algorithm: 'spectral', k: 2 });
  expect(data.toy.minClearance).toBeGreaterThan(0.15);

  // Toy slide and rounds 1, 3, 10, 20, solved stretched, and gap at 20.
  expect(data.toy.weightedSum).toBeCloseTo(2.1, 10);
  expect(data.toy.totalDegree).toBe(16);
  expect(data.toy.slide).toBeCloseTo(0.13125, 10);

  const expectVec = (got, want, digits = 4) => {
    expect(got.length).toBe(want.length);
    for (let i = 0; i < want.length; i++) {
      expect(got[i]).toBeCloseTo(want[i], digits);
    }
  };
  expectVec(data.toy.r1, [-0.5056, -1, -0.2959, 0.573, 0.0337, 0.603, 0.3034], 4);
  expectVec(data.toy.r3, [-0.9458, -1, -0.539, 0.4357, 0.6218, 0.721, 0.7947], 4);
  expectVec(data.toy.r10, [-1, -1, -0.6582, 0.3582, 0.7161, 0.8265, 0.9884], 4);
  expectVec(data.toy.r20, [-1, -1, -0.6605, 0.3547, 0.7136, 0.8302, 0.9998], 4);
  expectVec(data.toy.solved, [-1, -1, -0.6606, 0.3546, 0.7135, 0.8303, 1], 4);
  expect(data.toy.gap20).toBeCloseTo(0.000216, 6);
  expect(data.toy.toySidesMatchFromR1).toBe(true);
  expect(data.toy.settled).toBe(true);
  expect(data.toy.sentenceAt20.toLowerCase()).toContain('settled');
  expect(data.toy.sentenceAt3.toLowerCase()).not.toContain('settled');

  // Toy plain rule (without slide/stretch).
  expectVec(data.toy.plainR1, [-0.15, -0.425, -0.0333, 0.45, 0.15, 0.4667, 0.3], 4);
  expect(data.toy.plainR40Min).toBeGreaterThanOrEqual(0.12);
  expect(data.toy.plainR40Max).toBeLessThanOrEqual(0.143);

  // Toy cuts along solved line.
  expect(data.toy.zeroCut.cutLinks).toBe(1);
  expect(data.toy.zeroCut.volumeA).toBe(7);
  expect(data.toy.zeroCut.volumeB).toBe(9);
  expect(data.toy.zeroCut.ncut).toBeCloseTo(0.253968, 6);
  expect(data.toy.lowestCutJ).toBe(data.toy.zeroCutJ);
  expect(data.toy.lastExcludedLabel).toBe('G');
  expect(data.toy.lastCut.cutLinks).toBe(1);
  expect(data.toy.lastCut.volumeA).toBe(15);
  expect(data.toy.lastCut.volumeB).toBe(1);
  expect(data.toy.lastCut.ncut).toBeCloseTo(1.066667, 6);

  // Office graph reference numbers and layout clearance.
  expect(data.office.n).toBe(16);
  expect(data.office.links).toBe(32);
  expect(data.office.description.toLowerCase()).toContain('made-up');
  expect(data.office.recommended).toMatchObject({ algorithm: 'spectral', k: 2 });
  expect(data.office.minClearance).toBeGreaterThan(0.09);
  expect(data.office.eigs[0]).toBeCloseTo(0, 6);
  expect(data.office.eigs[1]).toBeCloseTo(0.120245, 6);
  expect(data.office.eigs[2]).toBeCloseTo(0.28437, 5);
  expect(data.office.zeroCut.cutLinks).toBe(3);
  expect(data.office.zeroCut.volumeA).toBe(35);
  expect(data.office.zeroCut.volumeB).toBe(29);
  expect(data.office.zeroCut.ncut).toBeCloseTo(0.189163, 6);
  expect(data.office.lowestCutJ).toBe(data.office.zeroCutJ);
  expect(data.office.offZeroLeft).toEqual(['N1', 'N2', 'N3', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
  expect(data.office.offZeroRight).toEqual(['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'New']);

  // Girvan-Newman at k = 2 on Office separates the night crew.
  expect(data.office.gnOffCut.cutLinks).toBe(2);
  expect([data.office.gnOffCut.volumeA, data.office.gnOffCut.volumeB].sort((a, b) => a - b)).toEqual([8, 56]);
  expect(data.office.gnOffCut.ncut).toBeCloseTo(0.285714, 6);
  expect(data.office.gnGroupSets[0]).toEqual(['N1', 'N2', 'N3']);

  // Eigenvalue decay ratio (1 - v3/2) / (1 - v2/2) predicts fast settling on Toy,
  // moderate settling on Karate, and still-moving at the 400-round cap on Badly-Connected.
  const ratio = ([v2, v3]) => (1 - v3 / 2) / (1 - v2 / 2);
  expect(ratio(data.decay.toyEigs)).toBeLessThan(ratio(data.decay.karateEigs));
  expect(ratio(data.decay.karateEigs)).toBeLessThan(ratio(data.decay.bcEigs));
  expect(data.decay.karateSettled).toBe(true);
  expect(data.decay.karateSettledRound).toBeLessThan(200);
  expect(data.decay.karateSentenceEnd.toLowerCase()).toContain('settled');
  expect(data.decay.bcSettled).toBe(false);
  expect(data.decay.bcReachedCap).toBe(true);
  expect(data.decay.bcLastRound).toBe(400);
  expect(data.decay.bcSentenceEnd.toLowerCase()).toContain('still moving');
  expect(data.decay.bcSentenceEnd.toLowerCase()).not.toContain('settled');
});

test('independent raw-link rounds computation and weighted-average invariant hold on all samples and mulberry32 random connected graphs', async ({ page, baseURL }) => {
  await openReady(page, baseURL);

  const report = await page.evaluate(() => {
    const api = window.GraphClustering;

    function mulberry32Local(seed) {
      let a = seed >>> 0;
      return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    // Independent computation directly from raw [u, v] links, not calling cut-rounds.js.
    function independentRounds(n, rawLinks, start, numRounds, normalize) {
      const adj = Array.from({ length: n }, () => []);
      for (const [u, v] of rawLinks) {
        adj[u].push(v);
        adj[v].push(u);
      }
      const deg = adj.map((nb) => nb.length);
      const totalDeg = deg.reduce((s, d) => s + d, 0);
      const wAvg = (vec) => vec.reduce((s, x, i) => s + deg[i] * x, 0) / totalDeg;
      const stretch = (vec) => {
        const m = Math.max(...vec.map(Math.abs));
        return m > 0 ? vec.map((x) => x / m) : vec.slice();
      };

      const avg0 = wAvg(start);
      let x = normalize ? stretch(start.map((v) => v - avg0)) : start.slice();
      const out = [x.slice()];
      let maxAvgDrift = 0;

      for (let r = 1; r <= numRounds; r++) {
        const beforeAvg = wAvg(x);
        const rawStep = new Array(n);
        for (let i = 0; i < n; i++) {
          const sumNb = adj[i].reduce((s, j) => s + x[j], 0);
          rawStep[i] = 0.5 * (x[i] + sumNb / deg[i]);
        }
        const afterAvg = wAvg(rawStep);
        const drift = Math.abs(afterAvg - beforeAvg);
        if (drift > maxAvgDrift) maxAvgDrift = drift;

        if (normalize) {
          const c = wAvg(rawStep);
          x = stretch(rawStep.map((v) => v - c));
        } else {
          x = rawStep;
        }
        out.push(x.slice());
      }
      return { rounds: out, maxAvgDrift };
    }

    function compareGraph(graph, start, roundsToCheck) {
      const rawLinks = Array.from(api.edgePairsFromFlat(graph.edges));
      let worstNormErr = 0;
      let worstPlainErr = 0;
      let worstInvErr = 0;

      for (const normalize of [true, false]) {
        const ref = independentRounds(graph.n, rawLinks, start, roundsToCheck, normalize);
        const got = api.computeRoundsTrace({
          n: graph.n,
          edges: graph.edges,
          start,
          normalize,
          maxRounds: roundsToCheck,
          allowMirror: false,
          stopAfterSettled: false
        });
        if (ref.maxAvgDrift > worstInvErr) worstInvErr = ref.maxAvgDrift;

        // Also check stepNeighborHalfway directly preserves degree-weighted average.
        const { adj, degrees } = api.buildAdjacency(graph.n, graph.edges);
        const before = api.computeWeightedAverage(start, degrees).average;
        const afterStep = api.stepNeighborHalfway(adj, start);
        const after = api.computeWeightedAverage(afterStep, degrees).average;
        worstInvErr = Math.max(worstInvErr, Math.abs(after - before));

        for (let r = 0; r <= roundsToCheck; r++) {
          for (let i = 0; i < graph.n; i++) {
            const err = Math.abs(got.rounds[r][i] - ref.rounds[r][i]);
            if (normalize) {
              if (err > worstNormErr) worstNormErr = err;
            } else if (err > worstPlainErr) {
              worstPlainErr = err;
            }
          }
        }
      }
      return { worstNormErr, worstPlainErr, worstInvErr };
    }

    const sampleGraphs = [
      api.SAMPLES.karate(),
      api.SAMPLES.toy(),
      api.SAMPLES.office(),
      api.SAMPLES.ring_cliques(),
      api.SAMPLES.badly_connected(),
      api.SAMPLES.planted(0.15, 7)
    ];

    let maxNormErr = 0;
    let maxPlainErr = 0;
    let maxInvErr = 0;

    for (const g of sampleGraphs) {
      const st = g.id === 'toy' ? api.SAMPLES.TOY_START : api.generateSeededStart(g.n, 13);
      const res = compareGraph(g, st, 25);
      maxNormErr = Math.max(maxNormErr, res.worstNormErr);
      maxPlainErr = Math.max(maxPlainErr, res.worstPlainErr);
      maxInvErr = Math.max(maxInvErr, res.worstInvErr);
    }

    // Generate distinct random connected graphs with mulberry32.
    const rng = mulberry32Local(20261225);
    const distinctKeys = new Set();
    for (let trial = 0; trial < 40; trial++) {
      const n = 5 + Math.floor(rng() * 18); // 5..22 nodes
      const p = 0.12 + rng() * 0.42;
      const edgeSet = new Set();
      const edgeFlat = [];
      // Spanning tree guarantees connectivity.
      for (let v = 1; v < n; v++) {
        const u = Math.floor(rng() * v);
        const key = `${u}:${v}`;
        edgeSet.add(key);
        edgeFlat.push(u, v);
      }
      for (let u = 0; u < n; u++) {
        for (let v = u + 1; v < n; v++) {
          const key = `${u}:${v}`;
          if (!edgeSet.has(key) && rng() < p) {
            edgeSet.add(key);
            edgeFlat.push(u, v);
          }
        }
      }
      const sig = `${n}|${Array.from(edgeSet).sort().join(',')}`;
      distinctKeys.add(sig);

      const g = { n, edges: new Uint32Array(edgeFlat) };
      const st = Array.from({ length: n }, () => rng() * 2 - 1);
      const res = compareGraph(g, st, 20);
      maxNormErr = Math.max(maxNormErr, res.worstNormErr);
      maxPlainErr = Math.max(maxPlainErr, res.worstPlainErr);
      maxInvErr = Math.max(maxInvErr, res.worstInvErr);
    }

    return {
      samplesChecked: sampleGraphs.length,
      distinctRandomConnected: distinctKeys.size,
      maxNormErr,
      maxPlainErr,
      maxInvErr
    };
  });

  console.log(`Distinct mulberry32 random connected graphs checked: ${report.distinctRandomConnected}`);
  expect(report.samplesChecked).toBe(6);
  expect(report.distinctRandomConnected).toBeGreaterThanOrEqual(35);
  expect(report.maxNormErr).toBeLessThan(1e-12);
  expect(report.maxPlainErr).toBeLessThan(1e-12);
  expect(report.maxInvErr).toBeLessThan(1e-12);
});

test('Watch the rounds starts closed, computes on demand, renders hollow marks, D/G next moves, plain rule, seeded starts, and mirroring', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await waitForIdle(page);

  // On initial page load, rounds must not have been computed.
  const initialCount = await page.evaluate(() => window.GraphClustering.getState().cutRounds.computeCount);
  expect(initialCount).toBe(0);

  // Select Toy sample: opens directly in Spectral at k = 2.
  await page.selectOption('#sampleSelect', 'toy');
  await waitForIdle(page);

  const toyInit = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return {
      algorithm: st.algorithm,
      spectralK: st.spectralK,
      pickedK: st.spectralPickedK,
      computeCount: st.cutRounds.computeCount
    };
  });
  expect(toyInit.algorithm).toBe('spectral');
  expect(toyInit.spectralK).toBe(2);
  expect(toyInit.pickedK).toBe(2);
  expect(toyInit.computeCount).toBe(0);

  // Switch to Line view: fold starts closed and rounds are still not computed until opened.
  await page.click('#spectralViewLine');
  const fold = page.locator('details#roundsFold');
  await expect(fold).toBeVisible();
  await expect(fold).not.toHaveAttribute('open', /.*/);
  expect(await page.evaluate(() => window.GraphClustering.getState().cutRounds.computeCount)).toBe(0);

  // Open the fold: computes lazily on demand, starts at Round 0, shows disclaimer and hollow marks.
  await fold.locator(':scope > summary').click();
  await expect(fold).toHaveAttribute('open', '');
  await expect(page.locator('.gc-rounds-disclaimer')).toContainText('does not cluster this way');
  await expect(page.locator('#roundsCounter')).toHaveText(/^Round 0 \/ /);

  const afterOpen = await page.evaluate(() => {
    const st = window.GraphClustering.getState().cutRounds;
    return {
      computeCount: st.computeCount,
      round: st.round,
      useToyStart: st.useToyStart,
      mirrored: st.trace.mirrored,
      pointsCount: st.render.points.length,
      solvedPointsCount: st.render.solvedPoints ? st.render.solvedPoints.length : 0,
      sentence: document.getElementById('roundsSentence').textContent
    };
  });
  expect(afterOpen.computeCount).toBe(1);
  expect(afterOpen.round).toBe(0);
  expect(afterOpen.useToyStart).toBe(true);
  expect(afterOpen.mirrored).toBe(false);
  expect(afterOpen.pointsCount).toBe(7);
  expect(afterOpen.solvedPointsCount).toBe(7);
  expect(afterOpen.sentence).toContain('Round 0');
  expect(afterOpen.sentence.toLowerCase()).not.toContain('settled');

  // Verify no code names appear inside the Watch the rounds fold.
  const foldText = await fold.innerText();
  expect(foldText).not.toMatch(/\b(TOY_START|TOY_NODES|mulberry32|v2|ncut)\b/);

  // Step forward to Round 1, check drawn node positions and sentence, then back to 0, then slider to 20.
  await page.click('#roundsStepBtn');
  await expect(page.locator('#roundsCounter')).toHaveText(/^Round 1 \/ /);
  await expect(page.locator('#roundsSentence')).toContainText('3 nodes left of 0 and 4 nodes right of 0');

  await page.click('#roundsBackBtn');
  await expect(page.locator('#roundsCounter')).toHaveText(/^Round 0 \/ /);

  // Jump to Round 20 via slider/API and verify drawn dots sit right on hollow solved marks.
  await page.evaluate(() => window.GraphClustering.setRound(20));
  await expect(page.locator('#roundsCounter')).toHaveText(/^Round 20 \/ /);
  await expect(page.locator('#roundsSentence')).toContainText('settled');
  const r20Draw = await page.evaluate(() => {
    const r = window.GraphClustering.getState().cutRounds.render;
    const maxPxGap = Math.max(...r.points.map((pt, i) => Math.abs(pt.sx - r.solvedPoints[i].sx)));
    return { maxPxGap, sentence: document.getElementById('roundsSentence').textContent };
  });
  expect(r20Draw.maxPxGap).toBeLessThan(1.5);
  expect(r20Draw.sentence).toContain('0.000216');

  // Start again returns to round 0 and keeps TOY_START.
  await page.click('#roundsRestartBtn');
  await expect(page.locator('#roundsCounter')).toHaveText(/^Round 0 \/ /);
  expect(await page.evaluate(() => window.GraphClustering.getState().cutRounds.useToyStart)).toBe(true);

  // Plain rule (uncheck "Slide and stretch each round"): verify next-move numbers for D and G
  // at round 0, average spot marked on canvas, hollow solved marks removed, and round 40 pileup.
  await page.uncheck('#roundsNormalizeCheck');
  const plainCheck = await page.evaluate(() => {
    const api = window.GraphClustering;
    api.selectRoundsNode(3); // D
    const moveD = document.getElementById('roundsMoveReadout').textContent;
    api.selectRoundsNode(6); // G
    const moveG = document.getElementById('roundsMoveReadout').textContent;
    const r0 = api.getState().cutRounds.render;
    api.setRound(40);
    const s40 = document.getElementById('roundsSentence').textContent;
    return {
      moveD,
      moveG,
      hasAvgMarker: r0.averageScreenX !== null,
      solvedPoints: r0.solvedPoints,
      s40
    };
  });
  expect(plainCheck.moveD).toContain('Node D (0.8000)');
  expect(plainCheck.moveD).toContain('C (-0.1000)');
  expect(plainCheck.moveD).toContain('E (-0.6000)');
  expect(plainCheck.moveD).toContain('F (1.0000)');
  expect(plainCheck.moveD).toContain('neighbor average 0.1000');
  expect(plainCheck.moveD).toContain('halfway 0.4500');
  expect(plainCheck.moveG).toContain('Node G (-0.4000)');
  expect(plainCheck.moveG).toContain('F (1.0000)');
  expect(plainCheck.moveG).toContain('neighbor average 1.0000');
  expect(plainCheck.moveG).toContain('halfway 0.3000');
  expect(plainCheck.hasAvgMarker).toBe(true);
  expect(plainCheck.solvedPoints).toBeNull();
  expect(plainCheck.s40.toLowerCase()).toContain('average spot');
  expect(plainCheck.s40).toContain('0.1313');

  // Re-enable slide and stretch, test New start, Start again, same-seed repeatability, and mirroring.
  await page.check('#roundsNormalizeCheck');
  await page.click('#roundsNewStartBtn');
  const seedCheck = await page.evaluate(() => {
    const api = window.GraphClustering;
    const st1 = api.getState().cutRounds;
    const startSeed1 = st1.trace.rawStart.slice();

    // Start again keeps the current random start.
    api.setRound(5);
    api.restartRounds();
    const afterRestart = api.getState().cutRounds.trace.rawStart.slice();

    // Same seed reproduces the exact same start; different seed changes it.
    api.newRoundsStart(7);
    const seed7a = api.getState().cutRounds.trace.rawStart.slice();
    api.newRoundsStart(19);
    const seed19 = api.getState().cutRounds.trace.rawStart.slice();
    api.newRoundsStart(7);
    const seed7b = api.getState().cutRounds.trace.rawStart.slice();

    // Find a seed that gets mirrored and confirm it still settles to +solvedStretched.
    let mirroredSeed = -1;
    let mirroredEndGap = null;
    for (let s = 1; s <= 30; s++) {
      api.newRoundsStart(s);
      const cur = api.getState().cutRounds;
      if (cur.trace.mirrored) {
        mirroredSeed = s;
        mirroredEndGap = cur.trace.gaps[cur.trace.lastRound];
        break;
      }
    }

    return {
      useToyStartAfterNew: st1.useToyStart,
      sameAfterRestart: JSON.stringify(startSeed1) === JSON.stringify(afterRestart),
      sameSeedMatches: JSON.stringify(seed7a) === JSON.stringify(seed7b),
      diffSeedDiffers: JSON.stringify(seed7a) !== JSON.stringify(seed19),
      mirroredSeed,
      mirroredEndGap
    };
  });
  expect(seedCheck.useToyStartAfterNew).toBe(false);
  expect(seedCheck.sameAfterRestart).toBe(true);
  expect(seedCheck.sameSeedMatches).toBe(true);
  expect(seedCheck.diffSeedDiffers).toBe(true);
  expect(seedCheck.mirroredSeed).toBeGreaterThan(0);
  expect(seedCheck.mirroredEndGap).toBeLessThan(0.001);
});

test('gates cover wrong k, disconnected graph, tied eigenvalues (Ring of Cliques), and still-moving cap (Badly-Connected)', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await waitForIdle(page);

  // 1. k != 2 gate: Karate in Spectral Auto picks k = 4 -> Line and Watch the rounds are gated.
  await page.evaluate(() => window.GraphClustering.setParams({ algorithm: 'spectral', k: 0, stabilitySeeds: 2 }));
  await waitForIdle(page);
  await page.click('#spectralViewLine');
  await expect(page.locator('#lineStatusPanel')).toBeVisible();
  await expect(page.locator('#lineStatusMessage')).toContainText('k = 4');
  await expect(page.locator('#roundsFold')).toBeHidden();

  // 2. Disconnected graph gate: two separate triangles with k = 2 -> gated.
  await page.selectOption('#sampleSelect', 'custom');
  await page.fill('#edgeListInput', 'A,B\nB,C\nC,A\nD,E\nE,F\nF,D');
  await page.click('#applyCustomBtn');
  await page.evaluate(() => window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, stabilitySeeds: 2 }));
  await waitForIdle(page);
  await page.click('#spectralViewLine');
  await expect(page.locator('#lineStatusPanel')).toBeVisible();
  await expect(page.locator('#lineStatusMessage')).toContainText('separate pieces');
  await expect(page.locator('#roundsFold')).toBeHidden();

  // 3. Tied 2nd and 3rd eigenvalues: Ring of 30 Cliques -> no solved line or distance, explains why.
  await page.selectOption('#sampleSelect', 'ring_cliques');
  await page.evaluate(() => window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, stabilitySeeds: 2 }));
  await waitForIdle(page);
  await page.click('#spectralViewLine');
  await page.evaluate(() => window.GraphClustering.openRounds(true));
  await expect(page.locator('#roundsFold')).toHaveAttribute('open', '');
  const ringCheck = await page.evaluate(() => {
    const st = window.GraphClustering.getState().cutRounds;
    return {
      degenerateSecond: st.trace.degenerateSecond,
      solvedPoints: st.render.solvedPoints,
      sentence: document.getElementById('roundsSentence').textContent
    };
  });
  expect(ringCheck.degenerateSecond).toBe(true);
  expect(ringCheck.solvedPoints).toBeNull();
  expect(ringCheck.sentence.toLowerCase()).toContain('equal');
  expect(ringCheck.sentence.toLowerCase()).not.toContain('settled');

  // 4. Still-moving cap: Badly-Connected at k = 2 reaches round 400 and says still moving.
  await page.selectOption('#sampleSelect', 'badly_connected');
  await page.evaluate(() => window.GraphClustering.setParams({ algorithm: 'spectral', k: 2, stabilitySeeds: 2 }));
  await waitForIdle(page);
  await page.click('#spectralViewLine');
  await page.evaluate(() => {
    window.GraphClustering.openRounds(true);
    window.GraphClustering.setRound(400);
  });
  const bcCheck = await page.evaluate(() => {
    const st = window.GraphClustering.getState().cutRounds;
    return {
      round: st.round,
      reachedCap: st.trace.reachedCap,
      settled: st.trace.settled,
      sentence: document.getElementById('roundsSentence').textContent
    };
  });
  expect(bcCheck.round).toBe(400);
  expect(bcCheck.reachedCap).toBe(true);
  expect(bcCheck.settled).toBe(false);
  expect(bcCheck.sentence.toLowerCase()).toContain('still moving');
  expect(bcCheck.sentence.toLowerCase()).not.toContain('settled');
});

test('keyboard node selection, Play autoplay, and prefers-reduced-motion work cleanly', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await waitForIdle(page);

  await page.selectOption('#sampleSelect', 'toy');
  await waitForIdle(page);
  await page.click('#spectralViewLine');
  await page.locator('#roundsFold > summary').click();

  // Keyboard selection on the rounds canvas: ArrowRight, End, Home, Escape.
  const canvas = page.locator('#roundsLineCanvas');
  await canvas.focus();
  await canvas.press('ArrowRight');
  await expect(page.locator('#roundsMoveReadout')).toContainText('neighbor average');
  const firstLabel = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return st.graph.labels[st.cutRounds.selectedNode];
  });
  expect(firstLabel).toBe('B'); // Leftmost at round 0 on Toy (-1.0)

  await canvas.press('End');
  const lastLabel = await page.evaluate(() => {
    const st = window.GraphClustering.getState();
    return st.graph.labels[st.cutRounds.selectedNode];
  });
  expect(lastLabel).toBe('F'); // Rightmost at round 0 on Toy (+0.8424)

  await canvas.press('Escape');
  expect(await page.evaluate(() => window.GraphClustering.getState().cutRounds.selectedNode)).toBe(-1);

  // Normal motion: Play advances rounds automatically and Pause stops it.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('#roundsPlayBtn')).toBeEnabled();
  await page.click('#roundsPlayBtn');
  await expect.poll(
    () => page.evaluate(() => window.GraphClustering.getState().cutRounds.round),
    { timeout: 5_000 }
  ).toBeGreaterThan(1);
  await page.click('#roundsPlayBtn');
  await expect(page.locator('#roundsPlayBtn')).toHaveText('Play');

  // Reduced motion: Play is disabled, notice is shown, playRounds() does not start timer, Step still works.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('#roundsPlayBtn')).toBeDisabled();
  await expect(page.locator('#roundsMotionNote')).toBeVisible();
  const roundBefore = await page.evaluate(() => {
    const started = window.GraphClustering.playRounds();
    const st = window.GraphClustering.getState().cutRounds;
    return { started, playing: st.playing, round: st.round };
  });
  expect(roundBefore.started).toBe(false);
  expect(roundBefore.playing).toBe(false);

  // Step button still works under reduced motion.
  await page.click('#roundsStepBtn');
  const roundAfter = await page.evaluate(() => window.GraphClustering.getState().cutRounds.round);
  expect(roundAfter).toBe(roundBefore.round + 1);
});

test('Watch the rounds and Office sample hold AA contrast and zero horizontal overflow at 1280 and 390 px in both themes', async ({ page, baseURL }) => {
  await openReady(page, baseURL);
  await waitForIdle(page);

  await page.selectOption('#sampleSelect', 'office');
  await waitForIdle(page);
  await page.click('#spectralViewLine');
  await page.locator('#roundsFold > summary').click();
  await page.evaluate(() => {
    window.GraphClustering.setRound(10);
    window.GraphClustering.selectRoundsNode(8); // E3
  });

  const selector = [
    '#roundsFold > summary',
    '.gc-rounds-disclaimer',
    '#roundsMoveReadout',
    '#roundsSentence',
    '#roundsCounter',
    '#roundsStartMeta',
    '.gc-rounds-check',
    '#roundsBackBtn',
    '#roundsPlayBtn',
    '#roundsStepBtn',
    '#roundsRestartBtn',
    '#roundsNewStartBtn'
  ].join(',');

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['dark', 'light']) {
      await page.evaluate((t) => {
        document.documentElement.setAttribute('data-theme', t);
      }, theme);
      await expectContrastAA(page, selector, theme);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `${theme} theme at ${width} px overflowed horizontally by ${overflow} px`).toBeLessThanOrEqual(1);
    }
  }
});
