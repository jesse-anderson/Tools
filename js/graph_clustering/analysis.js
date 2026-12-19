// Pure analysis helpers backed by the WASM engine: ARI seed stability,
// degree-preserving null model, and community summaries.

import { engine } from './engine.js';

// Girvan-Newman recomputes edge betweenness after each removal, O(m^2 n).
// Capping at 500 edges keeps single runs near or under 1 s in Chromium.
export const GIRVAN_NEWMAN_MAX_EDGES = 500;

// Spectral clustering runs a dense Jacobi eigensolver, O(n^3).
// Capping at 200 nodes keeps single runs under 2 s in Chromium.
export const SPECTRAL_MAX_NODES = 200;

export function isGirvanNewmanAllowed(edgeCount) {
    return edgeCount <= GIRVAN_NEWMAN_MAX_EDGES;
}

export function isSpectralAllowed(nodeCount) {
    return nodeCount <= SPECTRAL_MAX_NODES;
}

export function isHierarchicalAlgorithm(algorithm) {
    return algorithm === 'girvan_newman' || algorithm === 'agglomerative' || algorithm === 'walktrap';
}

export function isDeterministicAlgorithm(algorithm) {
    return algorithm === 'girvan_newman' || algorithm === 'agglomerative' || algorithm === 'walktrap';
}

export function isWorkerAlgorithm(algorithm) {
    return isHierarchicalAlgorithm(algorithm) || algorithm === 'spectral';
}

export function formatConvergenceNotice(trace) {
    if (!trace || trace.converged !== false) return '';
    return 'Did not converge: label propagation stopped at the 100-sweep cap and the labels have not settled into a fixed point.';
}

export function girvanNewmanCapReason(edgeCount) {
    return `Girvan-Newman is disabled above ${GIRVAN_NEWMAN_MAX_EDGES} edges (this graph has ${edgeCount}) because recomputing edge betweenness after each removal grows with the square of the edge count, O(m^2 n).`;
}

export function spectralCapReason(nodeCount) {
    return `Spectral is disabled above ${SPECTRAL_MAX_NODES} nodes (this graph has ${nodeCount}) because the eigenvector computation grows with the cube of the node count, O(n^3).`;
}

// Budget automatic spectral ARI sweeps by node count since each seed reruns the O(n^3) eigensolver.
export function defaultSpectralStabilitySeeds(n, requestedSeeds = 20) {
    const base = Math.max(2, Math.min(60, Math.round(requestedSeeds || 20)));
    if (n > 160) return Math.min(base, 3);
    if (n > 120) return Math.min(base, 4);
    if (n > 60) return Math.min(base, 6);
    return base;
}

export function countCommunities(membership) {
    const seen = new Set();
    for (let i = 0; i < membership.length; i++) {
        seen.add(membership[i]);
    }
    return seen.size;
}

export function nodeDegrees(n, edges) {
    const deg = new Uint32Array(n);
    for (let i = 0; i < edges.length; i += 2) {
        deg[edges[i]]++;
        deg[edges[i + 1]]++;
    }
    return deg;
}

// Identifies which community labels are internally disconnected so the UI can annotate them.
// The connectivity verdict itself always comes from WASM allCommunitiesConnected().
export function findDisconnectedCommunities(n, edges, membership) {
    const adj = Array.from({ length: n }, () => []);
    for (let i = 0; i < edges.length; i += 2) {
        const u = edges[i];
        const v = edges[i + 1];
        adj[u].push(v);
        adj[v].push(u);
    }

    const groups = new Map();
    for (let i = 0; i < n; i++) {
        const c = membership[i];
        if (!groups.has(c)) groups.set(c, []);
        groups.get(c).push(i);
    }

    const disconnected = [];
    for (const [commId, members] of groups.entries()) {
        if (members.length <= 1) continue;
        const memberSet = new Set(members);
        const visited = new Set([members[0]]);
        const queue = [members[0]];
        while (queue.length) {
            const cur = queue.shift();
            for (const nb of adj[cur]) {
                if (memberSet.has(nb) && !visited.has(nb)) {
                    visited.add(nb);
                    queue.push(nb);
                }
            }
        }
        if (visited.size < members.length) {
            disconnected.push({ community: commId, size: members.length, largestPiece: visited.size });
        }
    }
    return disconnected;
}

// Run the selected algorithm across N deterministic seeds and measure pairwise ARI via WASM.
// Deterministic methods skip the sweep and report determinism explicitly.
export function runStabilityAnalysis(graph, algorithm, resolution, numSeeds = 20, baseSeed = 1, algoOpts = {}) {
    if (isDeterministicAlgorithm(algorithm)) {
        return {
            algorithm,
            resolution,
            deterministic: true,
            numSeeds: 0,
            baseSeed: 0,
            pairCount: 0,
            mean: null,
            min: null,
            max: null,
            bins: null,
            disconnectedRuns: 0,
            verdict: 'deterministic',
            qMin: null,
            qMax: null,
            kMin: null,
            kMax: null
        };
    }

    const count = Math.max(2, Math.min(60, Math.round(numSeeds)));
    const start = Math.max(1, Math.round(baseSeed));
    const partitions = [];
    const modularities = [];
    const communityCounts = [];
    let disconnectedRuns = 0;

    for (let i = 0; i < count; i++) {
        const seed = start + i;
        const membership = engine.runAlgorithm(algorithm, graph.n, graph.edges, seed, resolution, algoOpts);
        partitions.push(membership);
        modularities.push(engine.modularity(graph.n, graph.edges, membership, resolution));
        communityCounts.push(countCommunities(membership));
        if (!engine.allCommunitiesConnected(graph.n, graph.edges, membership)) {
            disconnectedRuns++;
        }
    }

    const pairs = [];
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;

    for (let i = 0; i < count; i++) {
        for (let j = i + 1; j < count; j++) {
            const ari = engine.adjustedRandIndex(partitions[i], partitions[j]);
            pairs.push(ari);
            sum += ari;
            if (ari < min) min = ari;
            if (ari > max) max = ari;
        }
    }

    const mean = pairs.length ? sum / pairs.length : 1;

    // Build 10 histogram bins over [0, 1], with values < 0 folded into bin 0 and exact 1.0 in bin 9.
    const binCount = 10;
    const bins = new Array(binCount).fill(0);
    for (const v of pairs) {
        const clamped = Math.max(0, Math.min(1, v));
        const idx = clamped >= 1 ? binCount - 1 : Math.floor(clamped * binCount);
        bins[idx]++;
    }

    let verdict = 'low';
    if (mean >= 0.85) verdict = 'high';
    else if (mean >= 0.55) verdict = 'moderate';

    return {
        algorithm,
        resolution,
        numSeeds: count,
        baseSeed: start,
        pairCount: pairs.length,
        mean,
        min,
        max,
        bins,
        disconnectedRuns,
        verdict,
        qMin: Math.min(...modularities),
        qMax: Math.max(...modularities),
        kMin: Math.min(...communityCounts),
        kMax: Math.max(...communityCounts)
    };
}

// Scale null-model draw count down by graph size and algorithm cost so rewiring stays responsive.
export function defaultNullDraws(n, edgeCount, algorithm = 'leiden') {
    if (algorithm === 'girvan_newman') {
        if (edgeCount > 350) return 2;
        if (edgeCount > 220) return 3;
        if (edgeCount > 120) return 5;
        return 8;
    }
    if (algorithm === 'agglomerative' || algorithm === 'walktrap') {
        if (n > 300) return 2;
        if (n > 180) return 3;
        if (n > 100) return 5;
        return 8;
    }
    if (algorithm === 'spectral') {
        if (n > 120) return 2;
        if (n > 60) return 3;
        return 6;
    }
    if (edgeCount > 1500 || n > 300) return 3;
    if (edgeCount > 600 || n > 180) return 5;
    return 10;
}

// Rewire the graph degree-preservingly across multiple draws via WASM, cluster each,
// and compare the real modularity against the null distribution (mean and range).
export function runNullModelComparison(
    graph,
    algorithm,
    resolution,
    seed = 1,
    swapsPerEdge = 10,
    realQ = null,
    numDraws = null,
    algoOpts = {}
) {
    const edgeCount = graph.edges.length / 2;
    const draws = numDraws !== null && numDraws !== undefined
        ? Math.max(1, Math.min(20, Math.round(numDraws)))
        : defaultNullDraws(graph.n, edgeCount, algorithm);
    const startSeed = Math.max(1, Math.round(Number(seed) || 1));

    const actualRealQ = realQ !== null
        ? realQ
        : engine.modularity(
            graph.n,
            graph.edges,
            engine.runAlgorithm(algorithm, graph.n, graph.edges, startSeed, resolution, algoOpts),
            resolution
        );

    const nullQs = [];
    const nullCommunities = [];
    let sumQ = 0;
    let minQ = Infinity;
    let maxQ = -Infinity;

    for (let i = 0; i < draws; i++) {
        const drawSeed = startSeed + i;
        const rewiredEdges = engine.rewire(graph.n, graph.edges, drawSeed, swapsPerEdge);
        const nullMembership = engine.runAlgorithm(algorithm, graph.n, rewiredEdges, drawSeed, resolution, algoOpts);
        const q = engine.modularity(graph.n, rewiredEdges, nullMembership, resolution);
        nullQs.push(q);
        nullCommunities.push(countCommunities(nullMembership));
        sumQ += q;
        if (q < minQ) minQ = q;
        if (q > maxQ) maxQ = q;
    }

    const nullQMean = sumQ / draws;

    return {
        algorithm,
        resolution,
        seed: startSeed,
        swapsPerEdge,
        numDraws: draws,
        draws: nullQs,
        realQ: actualRealQ,
        nullQ: nullQMean,
        nullQMean,
        nullQMin: minQ,
        nullQMax: maxQ,
        deltaQ: actualRealQ - nullQMean,
        marginAboveMax: actualRealQ - maxQ,
        exceedsRange: actualRealQ > maxQ,
        nullCommunities,
        edgeCount
    };
}

// Format a factual readout stating only what was measured: where real Q falls
// relative to the null draws, its offset from the null mean, and the draw count.
export function formatNullVerdict(nm) {
    const drawWord = nm.numDraws === 1 ? 'draw' : 'draws';
    const sign = nm.deltaQ >= 0 ? '+' : '';
    const detail = `range ${nm.nullQMin.toFixed(4)} to ${nm.nullQMax.toFixed(4)}, mean ${nm.nullQMean.toFixed(4)}, ${sign}${nm.deltaQ.toFixed(4)} vs null mean`;

    if (nm.realQ > nm.nullQMax) {
        return `Real Q (${nm.realQ.toFixed(4)}) is above all ${nm.numDraws} degree-matched null ${drawWord} (${detail}).`;
    }
    if (nm.realQ < nm.nullQMin) {
        return `Real Q (${nm.realQ.toFixed(4)}) is below all ${nm.numDraws} degree-matched null ${drawWord} (${detail}).`;
    }
    return `Real Q (${nm.realQ.toFixed(4)}) falls within the ${nm.numDraws} degree-matched null ${drawWord} (${detail}).`;
}
