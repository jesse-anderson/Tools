// Pure iterative neighbor-averaging engine for "Watch the rounds" (no DOM).
// Computes round-by-round 1D positions, weighted averages, next-move breakdowns,
// and plain-language status sentences.

export const DEFAULT_MAX_ROUNDS = 400;
export const SETTLE_GAP_TOL = 0.001;
export const ZERO_SIDE_TOL = 1e-9;

// Deterministic mulberry32 PRNG returning uniform floats in [0, 1).
export function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Generates n uniform starting positions in [-1, 1] for a given seed.
export function generateSeededStart(n, seed) {
    const count = Math.max(0, Number(n) || 0);
    const rng = mulberry32(seed);
    const out = new Array(count);
    for (let i = 0; i < count; i++) {
        out[i] = rng() * 2 - 1;
    }
    return out;
}

// Builds sorted undirected neighbor lists and degrees from flat edge pairs.
export function buildAdjacency(n, edges) {
    const count = Math.max(0, Number(n) || 0);
    const adj = Array.from({ length: count }, () => []);
    if (edges) {
        for (let i = 0; i + 1 < edges.length; i += 2) {
            const u = edges[i];
            const v = edges[i + 1];
            if (u === v || u >= count || v >= count) continue;
            adj[u].push(v);
            adj[v].push(u);
        }
    }
    const degrees = new Uint32Array(count);
    for (let i = 0; i < count; i++) {
        adj[i].sort((a, b) => a - b);
        degrees[i] = adj[i].length;
    }
    return { adj, degrees };
}

// Computes the degree-weighted average position (each node counted once per link).
export function computeWeightedAverage(positions, degrees) {
    const n = Math.min(positions ? positions.length : 0, degrees ? degrees.length : 0);
    let weightedSum = 0;
    let totalDegree = 0;
    for (let i = 0; i < n; i++) {
        const d = Number(degrees[i]) || 0;
        weightedSum += d * (Number(positions[i]) || 0);
        totalDegree += d;
    }
    return {
        weightedSum,
        totalDegree,
        average: totalDegree > 0 ? weightedSum / totalDegree : 0
    };
}

// Stretches positions so the farthest node sits at 1 or -1.
export function stretchToUnit(positions) {
    const n = positions ? positions.length : 0;
    let maxAbs = 0;
    for (let i = 0; i < n; i++) {
        const a = Math.abs(Number(positions[i]) || 0);
        if (a > maxAbs) maxAbs = a;
    }
    const out = new Array(n);
    if (maxAbs <= 0) {
        out.fill(0);
        return { positions: out, scale: 0 };
    }
    for (let i = 0; i < n; i++) {
        out[i] = (Number(positions[i]) || 0) / maxAbs;
    }
    return { positions: out, scale: maxAbs };
}

// Applies one simultaneous round: each node moves halfway to its neighbors' average.
export function stepNeighborHalfway(adj, positions) {
    const n = adj.length;
    const next = new Array(n);
    for (let i = 0; i < n; i++) {
        const nbs = adj[i];
        const deg = nbs.length;
        const cur = Number(positions[i]) || 0;
        if (deg === 0) {
            next[i] = cur;
            continue;
        }
        let sum = 0;
        for (let k = 0; k < deg; k++) {
            sum += Number(positions[nbs[k]]) || 0;
        }
        next[i] = 0.5 * (cur + sum / deg);
    }
    return next;
}

export function maxAbsDiff(a, b) {
    if (!a || !b || a.length !== b.length || a.length === 0) return null;
    let worst = 0;
    for (let i = 0; i < a.length; i++) {
        const d = Math.abs(a[i] - b[i]);
        if (d > worst) worst = d;
    }
    return worst;
}

export function countSidesOfZero(positions) {
    let left = 0;
    let right = 0;
    let atZero = 0;
    for (let i = 0; i < positions.length; i++) {
        const v = positions[i];
        if (v < -ZERO_SIDE_TOL) left++;
        else if (v > ZERO_SIDE_TOL) right++;
        else atZero++;
    }
    return { left, right, atZero };
}

// Computes the neighbor average and halfway move for one node at the given round positions.
export function computeNodeNextMove(adj, positions, nodeIndex, nextRoundPositions = null) {
    if (!adj || !positions || nodeIndex < 0 || nodeIndex >= adj.length) return null;
    const pos = Number(positions[nodeIndex]) || 0;
    const nbs = adj[nodeIndex];
    const neighbors = nbs.map((id) => ({
        id,
        pos: Number(positions[id]) || 0
    }));
    let neighborAverage = pos;
    if (neighbors.length > 0) {
        let sum = 0;
        for (let i = 0; i < neighbors.length; i++) sum += neighbors[i].pos;
        neighborAverage = sum / neighbors.length;
    }
    const halfway = 0.5 * (pos + neighborAverage);
    const nextPos = nextRoundPositions && nextRoundPositions.length > nodeIndex
        ? Number(nextRoundPositions[nodeIndex])
        : null;
    return {
        node: nodeIndex,
        pos,
        neighbors,
        neighborAverage,
        halfway,
        nextPos
    };
}

// Computes all rounds up to maxRounds (or slightly past settling when stopAfterSettled is true).
// Re-subtracts tiny IEEE-754 mean drift each round in normalized mode so stretching never amplifies it.
export function computeRoundsTrace(options) {
    const {
        n,
        edges,
        start,
        solvedPositions = null,
        normalize = true,
        maxRounds = DEFAULT_MAX_ROUNDS,
        degenerateSecond = false,
        allowMirror = false,
        stopAfterSettled = true
    } = options || {};

    const count = Math.max(0, Number(n) || 0);
    const cap = Math.max(1, Math.round(Number(maxRounds) || DEFAULT_MAX_ROUNDS));
    const { adj, degrees } = buildAdjacency(count, edges);

    const solvedStretched = (!degenerateSecond && solvedPositions && solvedPositions.length === count)
        ? stretchToUnit(solvedPositions).positions
        : null;

    const rawStart = new Array(count);
    for (let i = 0; i < count; i++) {
        rawStart[i] = start && start[i] !== undefined ? Number(start[i]) || 0 : 0;
    }

    let slideInfo = computeWeightedAverage(rawStart, degrees);
    let mirrored = false;

    // In the degree-weighted inner product, the sign of <start - slide, solved> determines
    // whether the rounds settle onto +solved or -solved.
    if (allowMirror && solvedStretched) {
        let dotD = 0;
        for (let i = 0; i < count; i++) {
            dotD += degrees[i] * (rawStart[i] - slideInfo.average) * solvedStretched[i];
        }
        if (dotD < 0) {
            mirrored = true;
            for (let i = 0; i < count; i++) {
                rawStart[i] = rawStart[i] === 0 ? 0 : -rawStart[i];
            }
            slideInfo = computeWeightedAverage(rawStart, degrees);
        }
    }

    const slidStart = rawStart.map((v) => v - slideInfo.average);
    const round0 = normalize ? stretchToUnit(slidStart).positions : rawStart.slice();

    const rounds = [round0];
    const gaps = [];
    const spreads = [];

    const measureRound = (pos) => {
        const gap = (normalize && solvedStretched) ? maxAbsDiff(pos, solvedStretched) : null;
        let minP = Infinity;
        let maxP = -Infinity;
        for (let i = 0; i < pos.length; i++) {
            if (pos[i] < minP) minP = pos[i];
            if (pos[i] > maxP) maxP = pos[i];
        }
        const spread = pos.length ? maxP - minP : 0;
        return { gap, spread };
    };

    const m0 = measureRound(round0);
    gaps.push(m0.gap);
    spreads.push(m0.spread);

    let settledRound = (m0.gap !== null && m0.gap < SETTLE_GAP_TOL) ? 0 : -1;
    let pileupRound = (!normalize && m0.spread < SETTLE_GAP_TOL) ? 0 : -1;
    let stopRound = cap;
    if (stopAfterSettled) {
        if (normalize && solvedStretched && settledRound >= 0) {
            stopRound = Math.min(cap, Math.max(settledRound + 5, 20));
        } else if (!normalize && pileupRound >= 0) {
            stopRound = Math.min(cap, Math.max(pileupRound + 5, 40));
        }
    }

    let cur = round0;
    for (let r = 1; r <= cap; r++) {
        const stepped = stepNeighborHalfway(adj, cur);
        let next;
        if (normalize) {
            const drift = computeWeightedAverage(stepped, degrees).average;
            const balanced = stepped.map((v) => v - drift);
            next = stretchToUnit(balanced).positions;
        } else {
            next = stepped;
        }
        rounds.push(next);
        cur = next;

        const m = measureRound(next);
        gaps.push(m.gap);
        spreads.push(m.spread);

        if (normalize && solvedStretched && settledRound < 0 && m.gap !== null && m.gap < SETTLE_GAP_TOL) {
            settledRound = r;
            if (stopAfterSettled) {
                stopRound = Math.min(cap, Math.max(settledRound + 5, 20));
            }
        }
        if (!normalize && pileupRound < 0 && m.spread < SETTLE_GAP_TOL) {
            pileupRound = r;
            if (stopAfterSettled) {
                stopRound = Math.min(cap, Math.max(pileupRound + 5, 40));
            }
        }
        if (stopAfterSettled && r >= stopRound) {
            break;
        }
    }

    const lastRound = rounds.length - 1;
    const settled = normalize && Boolean(solvedStretched) && settledRound >= 0;
    const reachedCap = lastRound === cap && (
        (normalize && Boolean(solvedStretched) && !settled)
        || (!normalize && pileupRound < 0)
    );

    return {
        n: count,
        adj,
        degrees: Array.from(degrees),
        normalize,
        degenerateSecond: Boolean(degenerateSecond),
        maxRounds: cap,
        mirrored,
        rawStart,
        slidStart,
        weightedSum: slideInfo.weightedSum,
        totalDegree: slideInfo.totalDegree,
        weightedAverage: slideInfo.average,
        solvedStretched,
        rounds,
        gaps,
        spreads,
        settled,
        settledRound,
        pileupRound,
        reachedCap,
        lastRound
    };
}

function formatSidesText(sides) {
    const leftNoun = sides.left === 1 ? 'node' : 'nodes';
    const rightNoun = sides.right === 1 ? 'node' : 'nodes';
    if (sides.atZero > 0) {
        return `${sides.left} ${leftNoun} left of 0, ${sides.right} right of 0, and ${sides.atZero} at 0`;
    }
    return `${sides.left} ${leftNoun} left of 0 and ${sides.right} ${rightNoun} right of 0`;
}

function formatGap(gap) {
    if (gap === null || !Number.isFinite(gap)) return '';
    if (gap < 1e-9) return '0.0000';
    return gap < 0.001 ? gap.toFixed(6) : gap.toFixed(4);
}

// Formats the single plain-language sentence describing the current round.
export function formatRoundSentence(trace, roundIndex) {
    if (!trace || !trace.rounds || !trace.rounds.length) return '';
    const r = Math.max(0, Math.min(trace.rounds.length - 1, Math.round(Number(roundIndex) || 0)));
    const pos = trace.rounds[r];

    if (!trace.normalize) {
        let minP = Infinity;
        let maxP = -Infinity;
        for (let i = 0; i < pos.length; i++) {
            if (pos[i] < minP) minP = pos[i];
            if (pos[i] > maxP) maxP = pos[i];
        }
        const spread = maxP - minP;
        const avgStr = trace.weightedAverage.toFixed(4);
        if (spread < SETTLE_GAP_TOL) {
            return `Round ${r} (plain rule): all nodes sit between ${minP.toFixed(4)} and ${maxP.toFixed(4)}, piled up at the average spot (${avgStr}).`;
        }
        return `Round ${r} (plain rule): nodes span ${minP.toFixed(4)} to ${maxP.toFixed(4)}, piling up toward the average spot (${avgStr}).`;
    }

    const sides = formatSidesText(countSidesOfZero(pos));

    if (trace.degenerateSecond || !trace.solvedStretched) {
        return `Round ${r}: ${sides}. Second and third eigenvalues are equal, so the rounds can settle on any of many lines and no solved line or distance is shown.`;
    }

    const gap = trace.gaps[r];
    const gapText = formatGap(gap);

    if (gap !== null && gap < SETTLE_GAP_TOL) {
        return `Round ${r}: ${sides}; largest distance to the solved line is ${gapText}, so the rounds have settled on it.`;
    }
    if (r === trace.maxRounds && trace.reachedCap) {
        return `Round ${r} (cap reached): ${sides}; largest distance to the solved line is ${gapText}, and the rounds are still moving.`;
    }
    return `Round ${r}: ${sides}; largest distance to the solved line is ${gapText}.`;
}

// Formats the next-move explanation for a hovered or keyboard-selected node using drawn labels.
export function formatNextMoveReadout(move, labels, normalize = true) {
    if (!move) {
        return 'Hover a node or focus the line and press Left/Right arrows to inspect its move for the next round.';
    }
    const labelOf = (id) => (labels && labels[id] !== undefined ? String(labels[id]) : String(id));
    const name = labelOf(move.node);
    const nbs = move.neighbors;

    if (nbs.length === 0) {
        return `Node ${name} (${move.pos.toFixed(4)}): no neighbors, stays at ${move.pos.toFixed(4)}.`;
    }

    const maxListed = 8;
    const shown = nbs.length <= maxListed ? nbs : nbs.slice(0, 6);
    const listParts = shown.map((nb) => `${labelOf(nb.id)} (${nb.pos.toFixed(4)})`);
    if (nbs.length > maxListed) {
        listParts.push(`and ${nbs.length - shown.length} more`);
    }
    const nbWord = nbs.length === 1 ? 'neighbor' : 'neighbors';
    const base = `Node ${name} (${move.pos.toFixed(4)}): ${nbWord} ${listParts.join(', ')}; neighbor average ${move.neighborAverage.toFixed(4)}, halfway ${move.halfway.toFixed(4)}`;

    if (normalize && move.nextPos !== null && move.nextPos !== undefined) {
        return `${base} (next round after stretch: ${move.nextPos.toFixed(4)}).`;
    }
    return `${base}.`;
}
