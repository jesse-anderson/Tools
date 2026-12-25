// Pure helpers for two-group normalized cut scoring, Fiedler line positions,
// and single-pass cut sweeps over sorted nodes.

import { scoreCut } from '../algo_viz_common/cut-score.js';

// Match the eigenvalue panel tolerances in main.js.
export const EIGENVALUE_ZERO_TOL = 1e-9;
export const EIGENVALUE_TIE_TOL = 1e-6;
export const POSITION_TIE_TOL = 1e-9;

// Yields [u, v] pairs from the flat Uint32Array edge representation used by the engine.
export function* edgePairsFromFlat(edges) {
    if (!edges) return;
    for (let i = 0; i + 1 < edges.length; i += 2) {
        yield [edges[i], edges[i + 1]];
    }
}

// Scores any partition into exactly two groups using the shared scoreCut helper.
// Side A is the community of node 0 so volume order is deterministic.
export function scorePartitionCut(n, edges, membership) {
    const count = Number(n) || 0;
    if (!count || !membership || membership.length < count) {
        return {
            applicable: false,
            communities: 0,
            cutLinks: null,
            cutWeight: null,
            volumeA: null,
            volumeB: null,
            ncut: null,
            undefinedVolume: false,
            formula: '',
            reason: 'Normalized cut is shown when the result has exactly two groups.'
        };
    }

    const groups = new Set();
    for (let i = 0; i < count; i++) {
        groups.add(membership[i]);
    }

    if (groups.size !== 2) {
        return {
            applicable: false,
            communities: groups.size,
            cutLinks: null,
            cutWeight: null,
            volumeA: null,
            volumeB: null,
            ncut: null,
            undefinedVolume: false,
            formula: '',
            reason: 'Normalized cut is shown when the result has exactly two groups.'
        };
    }

    const groupA = membership[0];
    const scored = scoreCut(edgePairsFromFlat(edges), (u) => {
        if (u < 0 || u >= count) return null;
        return membership[u] === groupA;
    });

    const undefinedVolume = scored.ncut === null;
    const formula = undefinedVolume
        ? ''
        : `${scored.cutLinks}/${scored.volumeA} + ${scored.cutLinks}/${scored.volumeB} = ${scored.ncut.toFixed(4)}`;

    return {
        applicable: true,
        communities: 2,
        cutLinks: scored.cutLinks,
        cutWeight: scored.cutWeight,
        volumeA: scored.volumeA,
        volumeB: scored.volumeB,
        ncut: scored.ncut,
        undefinedVolume,
        formula,
        reason: undefinedVolume
            ? 'Normalized cut is undefined because one side has zero volume.'
            : ''
    };
}

// Computes undirected node degrees from flat edges, skipping self-loops to match scoreCut.
export function computeSimpleDegrees(n, edges) {
    const deg = new Uint32Array(n);
    if (!edges) return deg;
    for (let i = 0; i + 1 < edges.length; i += 2) {
        const u = edges[i];
        const v = edges[i + 1];
        if (u === v || u >= n || v >= n) continue;
        deg[u]++;
        deg[v]++;
    }
    return deg;
}

// Snaps near-zero values to 0, flips sign so the first nonzero node is negative,
// and assigns one canonical value to every group of tied positions within POSITION_TIE_TOL.
export function canonicalizePositions(rawPositions) {
    const count = rawPositions ? rawPositions.length : 0;
    const positions = new Float64Array(count);
    for (let i = 0; i < count; i++) {
        const v = Number(rawPositions[i]) || 0;
        positions[i] = Math.abs(v) <= POSITION_TIE_TOL ? 0 : v;
    }

    let anchorNode = 0;
    let flip = false;
    if (count > 0) {
        if (positions[0] !== 0) {
            flip = positions[0] > 0;
        } else {
            for (let i = 1; i < count; i++) {
                if (positions[i] !== 0) {
                    anchorNode = i;
                    flip = positions[i] > 0;
                    break;
                }
            }
        }
    }

    if (flip) {
        for (let i = 0; i < count; i++) {
            positions[i] = positions[i] === 0 ? 0 : -positions[i];
        }
    }

    const sortedIdx = Array.from({ length: count }, (_, i) => i)
        .sort((a, b) => (positions[a] - positions[b]) || (a - b));
    let start = 0;
    while (start < count) {
        let end = start + 1;
        while (
            end < count
            && Math.abs(positions[sortedIdx[end]] - positions[sortedIdx[start]]) <= POSITION_TIE_TOL
        ) {
            end++;
        }
        if (end - start > 1) {
            let hasZero = false;
            let sum = 0;
            for (let k = start; k < end; k++) {
                const v = positions[sortedIdx[k]];
                if (v === 0) hasZero = true;
                sum += v;
            }
            const rep = hasZero ? 0 : sum / (end - start);
            for (let k = start; k < end; k++) {
                positions[sortedIdx[k]] = rep;
            }
        }
        start = end;
    }

    const zeroNodes = [];
    for (let i = 0; i < count; i++) {
        if (positions[i] === 0) zeroNodes.push(i);
    }

    return { positions, anchorNode, zeroNodes };
}

// Extracts 1D line positions v2[i] / sqrt(deg[i]), canonicalizing ties and zeros
// before sorting so rounding noise never flips a zero node or tie order.
// trace.embedding[i] holds [v2, v3], except when n = 2 where it holds [v1, v2].
export function computeFiedlerPositions(n, edges, trace) {
    const count = Number(n) || 0;
    const eigenvalues = Array.isArray(trace?.eigenvalues)
        ? trace.eigenvalues.map((v) => Number(v))
        : [];
    const embedding = Array.isArray(trace?.embedding) ? trace.embedding : [];
    const degrees = computeSimpleDegrees(count, edges);

    let zeroCount = 0;
    for (let i = 0; i < eigenvalues.length; i++) {
        if (Math.abs(eigenvalues[i]) < EIGENVALUE_ZERO_TOL) {
            zeroCount++;
        }
    }

    let isolatedCount = 0;
    for (let i = 0; i < count; i++) {
        if (degrees[i] === 0) isolatedCount++;
    }

    const disconnected = zeroCount >= 2 || (count >= 2 && isolatedCount > 0);
    const degenerateSecond = eigenvalues.length >= 3
        && Math.abs(eigenvalues[1] - eigenvalues[2]) <= EIGENVALUE_TIE_TOL;

    let positions = new Float64Array(count);
    let anchorNode = 0;
    let zeroNodes = [];
    const hasEmbedding = embedding.length === count && count >= 2;

    if (hasEmbedding) {
        const colIdx = count === 2 ? 1 : 0;
        const raw = new Float64Array(count);
        for (let i = 0; i < count; i++) {
            const val = Number(embedding[i]?.[colIdx]) || 0;
            raw[i] = degrees[i] > 0 ? val / Math.sqrt(degrees[i]) : 0;
        }
        const canonical = canonicalizePositions(raw);
        positions = canonical.positions;
        anchorNode = canonical.anchorNode;
        zeroNodes = canonical.zeroNodes;
    }

    return {
        positions,
        anchorNode,
        zeroNodes,
        degrees,
        eigenvalues,
        zeroCount,
        isolatedCount,
        disconnected,
        degenerateSecond,
        hasEmbedding
    };
}

// Sweeps all n - 1 prefix cuts in O(n log n + m) using a single pass over the sorted nodes.
export function computeCutSweep(n, edges, positions) {
    const count = Number(n) || 0;
    if (count < 2 || !positions || positions.length < count) {
        return {
            n: count,
            order: [],
            rank: new Int32Array(0),
            cuts: [],
            zeroCutJ: 1,
            lowestCutJ: 1,
            lowestNcut: null,
            totalVolume: 0
        };
    }

    const adj = Array.from({ length: count }, () => []);
    let totalVolume = 0;
    if (edges) {
        for (let i = 0; i + 1 < edges.length; i += 2) {
            const u = edges[i];
            const v = edges[i + 1];
            if (u === v || u >= count || v >= count) continue;
            adj[u].push(v);
            adj[v].push(u);
            totalVolume += 2;
        }
    }

    const order = Array.from({ length: count }, (_, i) => i);
    order.sort((a, b) => (positions[a] - positions[b]) || (a - b));

    const rank = new Int32Array(count);
    for (let r = 0; r < count; r++) {
        rank[order[r]] = r;
    }

    const cuts = new Array(count - 1);
    let volumeA = 0;
    let volumeB = totalVolume;
    let cutLinks = 0;
    let lowestCutJ = 1;
    let lowestNcut = Infinity;

    for (let j = 1; j < count; j++) {
        const u = order[j - 1];
        const neighbors = adj[u];
        const degU = neighbors.length;
        volumeA += degU;
        volumeB -= degU;

        for (let idx = 0; idx < degU; idx++) {
            const v = neighbors[idx];
            if (rank[v] < j - 1) {
                cutLinks--;
            } else {
                cutLinks++;
            }
        }

        const ncut = volumeA > 0 && volumeB > 0
            ? (cutLinks / volumeA) + (cutLinks / volumeB)
            : null;
        const leftEndNode = order[j - 1];
        const rightStartNode = order[j];
        const posLeft = positions[leftEndNode];
        const posRight = positions[rightStartNode];
        const separatesTie = posLeft === posRight || Math.abs(posRight - posLeft) <= POSITION_TIE_TOL;
        const spansZero = posLeft < 0 && posRight >= 0;
        const cutX = spansZero ? 0 : 0.5 * (posLeft + posRight);

        cuts[j - 1] = {
            j,
            cutLinks,
            volumeA,
            volumeB,
            ncut,
            separatesTie,
            spansZero,
            cutX,
            leftEndNode,
            rightStartNode
        };

        if (ncut !== null && ncut < lowestNcut) {
            lowestNcut = ncut;
            lowestCutJ = j;
        }
    }

    let negCount = 0;
    for (let i = 0; i < count; i++) {
        if (positions[order[i]] < 0) negCount++;
        else break;
    }
    const zeroCutJ = Math.max(1, Math.min(count - 1, negCount || 1));

    return {
        n: count,
        order,
        rank,
        cuts,
        zeroCutJ,
        lowestCutJ,
        lowestNcut: Number.isFinite(lowestNcut) ? lowestNcut : null,
        totalVolume
    };
}

// Groups nodes whose positions match within POSITION_TIE_TOL for reporting and tests.
export function findPositionTieGroups(positions, order) {
    const groups = [];
    if (!order || order.length < 2) return groups;
    let start = 0;
    while (start < order.length) {
        let end = start + 1;
        while (end < order.length && Math.abs(positions[order[end]] - positions[order[start]]) <= POSITION_TIE_TOL) {
            end++;
        }
        if (end - start > 1) {
            groups.push(order.slice(start, end));
        }
        start = end;
    }
    return groups;
}

// Compares a cut along the line (first j sorted nodes on the left) against the k-means
// two-group partition under the label alignment that minimizes disagreements.
export function compareCutWithKmeans(rank, j, kmeansMembership, labels = null) {
    const n = rank.length;
    if (!n || !kmeansMembership || kmeansMembership.length < n) {
        return { diffCount: 0, diffNodes: [], diffLabels: [] };
    }

    const unique = [];
    for (let i = 0; i < n; i++) {
        const c = kmeansMembership[i];
        if (!unique.includes(c)) unique.push(c);
    }

    const label0 = unique[0];
    const diffDirect = [];
    const diffSwapped = [];

    for (let i = 0; i < n; i++) {
        const onLeft = rank[i] < j;
        const inLabel0 = kmeansMembership[i] === label0;
        if (onLeft !== inLabel0) diffDirect.push(i);
        if (onLeft === inLabel0) diffSwapped.push(i);
    }

    let chosen;
    if (diffDirect.length < diffSwapped.length) {
        chosen = diffDirect;
    } else if (diffSwapped.length < diffDirect.length) {
        chosen = diffSwapped;
    } else {
        // Tie-break by whichever alignment keeps node 0 in agreement.
        chosen = !diffDirect.includes(0) ? diffDirect : diffSwapped;
    }

    const diffLabels = chosen.map((id) => (labels && labels[id] !== undefined ? String(labels[id]) : String(id)));
    return {
        diffCount: chosen.length,
        diffNodes: chosen,
        diffLabels
    };
}

// Builds the complete Line view model for the current graph, trace, and picked cluster count.
export function buildLineCutModel(graph, trace, pickedK) {
    const n = graph ? graph.n : 0;
    const k = Number(pickedK) || 0;

    if (k !== 2) {
        return {
            status: 'wrong_k',
            k,
            n,
            message: `The line splits the graph in two. This run has k = ${k}.`
        };
    }

    if (n < 2 || !trace) {
        return {
            status: 'unavailable',
            k,
            n,
            message: 'The line view needs a graph with at least two nodes.'
        };
    }

    const fiedler = computeFiedlerPositions(n, graph.edges, trace);
    if (fiedler.disconnected) {
        const pieceNote = fiedler.zeroCount >= 2
            ? ` (${fiedler.zeroCount} zero eigenvalues)`
            : '';
        return {
            status: 'disconnected',
            k,
            n,
            zeroCount: fiedler.zeroCount,
            isolatedCount: fiedler.isolatedCount,
            eigenvalues: fiedler.eigenvalues,
            message: `The graph is already in separate pieces${pieceNote}, so a cut of 0 exists.`
        };
    }

    if (!fiedler.hasEmbedding) {
        return {
            status: 'unavailable',
            k,
            n,
            message: 'No spectral embedding is available for this run.'
        };
    }

    const sweep = computeCutSweep(n, graph.edges, fiedler.positions);
    const tieGroups = findPositionTieGroups(fiedler.positions, sweep.order);

    return {
        status: 'ok',
        k,
        n,
        positions: Array.from(fiedler.positions),
        anchorNode: fiedler.anchorNode,
        zeroNodes: fiedler.zeroNodes,
        degrees: Array.from(fiedler.degrees),
        eigenvalues: fiedler.eigenvalues,
        zeroCount: fiedler.zeroCount,
        degenerateSecond: fiedler.degenerateSecond,
        degenerateNote: fiedler.degenerateSecond
            ? 'Second and third eigenvalues are equal, so this line is one of many equally good ones.'
            : '',
        order: sweep.order,
        rank: Array.from(sweep.rank),
        cuts: sweep.cuts,
        zeroCutJ: sweep.zeroCutJ,
        lowestCutJ: sweep.lowestCutJ,
        lowestNcut: sweep.lowestNcut,
        totalVolume: sweep.totalVolume,
        tieGroups
    };
}

// Formats a note naming nodes that sit exactly at 0, which the cut at 0 places on the right.
export function formatZeroNodesNote(zeroNodes, labels = null) {
    if (!Array.isArray(zeroNodes) || zeroNodes.length === 0) return '';
    const names = zeroNodes.map((id) => (labels && labels[id] !== undefined ? String(labels[id]) : String(id)));
    if (names.length === 1) {
        return `Node ${names[0]} sits exactly at 0, so either side is as good (placed on the right).`;
    }
    if (names.length <= 5) {
        return `Nodes ${names.join(', ')} sit exactly at 0, so either side is as good (placed on the right).`;
    }
    return `${names.length} nodes sit exactly at 0 (${names.slice(0, 5).join(', ')}, and ${names.length - 5} more), so either side is as good (placed on the right).`;
}

// Formats a concise human-readable note comparing the current cut with k-means.
export function formatKmeansDiffNote(diff) {
    if (!diff || diff.diffCount === 0) {
        return 'This cut agrees with k-means on every node (0 nodes on a different side).';
    }
    const noun = diff.diffCount === 1 ? 'node' : 'nodes';
    if (diff.diffCount <= 5) {
        return `This cut puts ${diff.diffCount} ${noun} on a different side from k-means: ${diff.diffLabels.join(', ')}.`;
    }
    return `This cut puts ${diff.diffCount} nodes on a different side from k-means.`;
}
