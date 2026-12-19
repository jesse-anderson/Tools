// Bottom-up merge adapter for agglomerative and walktrap traces.
// Builds a normalized dendrogram tree directly from trace.dendrogram (which stays
// complete even when trace.frames is capped), clamps non-monotone costs to child
// heights, and transforms multi-decade walktrap costs onto a log10 display axis.

function countUnique(arr) {
    if (!arr || !arr.length) return 0;
    const seen = new Set();
    for (let i = 0; i < arr.length; i++) seen.add(arr[i]);
    return seen.size;
}

function formatPowerOfTen(exp) {
    if (exp === 0) return '1';
    if (exp === -1) return '0.1';
    if (exp === -2) return '0.01';
    return `1e${exp}`;
}

function formatCompactSci(val) {
    if (!Number.isFinite(val) || val === 0) return '0';
    if (val >= 0.01 && val < 10) return val.toFixed(3);
    return val.toExponential(1);
}

function formatLevelCost(meta, algorithm) {
    if (!meta || meta.rawDistance === null || meta.rawDistance === undefined) return '';
    if (algorithm === 'walktrap') {
        const tag = meta.wasClamped ? ', clamped' : '';
        return `delta_sigma = ${meta.rawDistance.toExponential(2)}${tag}`;
    }
    return `dist = ${meta.rawDistance.toFixed(4)}`;
}

// Reconstructs a normalized dendrogram from an agglomerativeTrace() or walktrapTrace()
// object using trace.dendrogram, supporting single trees and multi-component forests.
export function buildMergeDendrogram(trace, options = {}) {
    if (!trace || !Array.isArray(trace.dendrogram)) {
        throw new Error('Merge trace has no dendrogram array');
    }

    const frames = Array.isArray(trace.frames) ? trace.frames : [];
    const initFrame = frames.find((f) => f.phase === 'init') || frames[0] || null;
    const initFrameIndex = initFrame ? frames.indexOf(initFrame) : -1;
    const n = Array.isArray(trace.membership) && trace.membership.length
        ? trace.membership.length
        : (initFrame && Array.isArray(initFrame.membership) ? initFrame.membership.length : 0);

    if (n <= 0) {
        throw new Error('Merge trace has no nodes');
    }

    const algorithm = options.algorithm || trace.algorithm || 'agglomerative';
    const scale = options.scale || (algorithm === 'walktrap' ? 'log10' : 'linear');
    const metricName = options.metricName || 'Jaccard';
    const labels = Array.isArray(options.leafLabels) && options.leafLabels.length === n
        ? options.leafLabels.map(String)
        : Array.from({ length: n }, (_, i) => String(i));

    const merges = trace.dendrogram;
    const M = merges.length;

    const nodeById = new Map();
    const clampedRawById = new Map();
    const rootsSet = new Set();

    for (let i = 0; i < n; i++) {
        const leaf = {
            id: i,
            isLeaf: true,
            leafIndex: i,
            label: labels[i],
            height: 0,
            size: 1,
            children: []
        };
        nodeById.set(i, leaf);
        clampedRawById.set(i, 0);
        rootsSet.add(i);
    }

    const mergeNodes = [];
    let clampedCount = 0;
    let prevClampedRaw = 0;

    for (let idx = 0; idx < M; idx++) {
        const m = merges[idx];
        const step = Number.isFinite(Number(m.step)) ? Number(m.step) : (idx + 1);
        const newId = n + step - 1;
        const leftNode = nodeById.get(m.left);
        const rightNode = nodeById.get(m.right);
        if (!leftNode || !rightNode) {
            throw new Error(`Invalid merge ${step}: missing child ${m.left} or ${m.right}`);
        }

        const rawDist = Math.max(0, Number(m.distance) || 0);
        const leftH = clampedRawById.get(m.left) || 0;
        const rightH = clampedRawById.get(m.right) || 0;
        const maxChildH = Math.max(leftH, rightH);

        // Ignore float64 rounding drift on equal-cost merges when counting inversions.
        const wasClamped = maxChildH > 0 && rawDist < maxChildH * (1 - 1e-9);
        if (wasClamped) clampedCount++;

        const clampedRaw = Math.max(rawDist, maxChildH, prevClampedRaw);
        prevClampedRaw = clampedRaw;

        const internal = {
            id: newId,
            isLeaf: false,
            height: clampedRaw,
            size: Number(m.size) || (leftNode.size + rightNode.size),
            children: [leftNode, rightNode],
            modularity: Number(m.modularity) || 0,
            levelIndex: M - idx,
            meta: {
                mergeStep: step,
                rawDistance: rawDist,
                clampedDistance: clampedRaw,
                wasClamped
            }
        };

        nodeById.set(newId, internal);
        clampedRawById.set(newId, clampedRaw);
        rootsSet.delete(m.left);
        rootsSet.delete(m.right);
        rootsSet.add(newId);
        mergeNodes.push(internal);
    }

    const roots = [...rootsSet].map((id) => nodeById.get(id));

    let axisLabel;
    let axisMax;
    let topCutHeight;
    let ticks;

    if (scale === 'log10') {
        const firstPos = mergeNodes.find((nd) => nd.meta.clampedDistance > 0);
        if (!firstPos) {
            for (const nd of mergeNodes) nd.height = 0;
            topCutHeight = 0.5;
            axisMax = 1.0;
            ticks = [{ value: 0, label: '0' }];
        } else {
            const minPos = firstPos.meta.clampedDistance;
            const maxPos = mergeNodes[M - 1].meta.clampedDistance;
            const logMin = Math.log10(minPos);
            const logMax = Math.log10(maxPos);
            const span = Math.max(1.0, logMax - logMin);
            const logFloor = logMin - Math.max(0.35, span * 0.08);
            const toDisplay = (v) => (v <= 0 ? 0 : Math.max(0, Math.log10(v) - logFloor));

            for (const nd of mergeNodes) {
                nd.height = toDisplay(nd.meta.clampedDistance);
            }

            const maxDisplay = mergeNodes[M - 1].height;
            const headroom = Math.max(0.25, span * 0.08);
            topCutHeight = maxDisplay + headroom;
            axisMax = maxDisplay + headroom * 1.45;

            const eMin = Math.ceil(logFloor + 0.08);
            const eMax = Math.floor(logMax + headroom * 0.5);
            ticks = [];
            if (eMax >= eMin) {
                const count = eMax - eMin + 1;
                const stride = Math.max(1, Math.ceil(count / 5));
                for (let e = eMin; e <= eMax; e += stride) {
                    ticks.push({ value: e - logFloor, label: formatPowerOfTen(e) });
                }
            }
            if (ticks.length < 2) {
                ticks = [
                    { value: 0, label: 'Leaves' },
                    { value: maxDisplay, label: formatCompactSci(maxPos) }
                ];
            }
        }
        axisLabel = clampedCount > 0 ? 'Ward cost (log10, clamped)' : 'Ward cost (log10)';
    } else {
        const maxRaw = M > 0 ? mergeNodes[M - 1].height : 1.0;
        const upper = Math.max(1.0, maxRaw);
        topCutHeight = maxRaw + upper * 0.05;
        axisMax = upper * 1.08;
        ticks = [0, 0.25, 0.5, 0.75, 1.0].map((v) => ({
            value: v * upper,
            label: (v * upper).toFixed(2)
        }));
        axisLabel = `Merge distance (1 - ${metricName})${clampedCount > 0 ? ', clamped' : ''}`;
    }

    // Index available trace frames by community count so stepping and cutting stay aligned.
    const frameIndexByK = new Map();
    frames.forEach((f, fi) => {
        if (f.phase === 'merge' && Number.isFinite(Number(f.num_communities))) {
            frameIndexByK.set(Number(f.num_communities), fi);
        }
    });
    const initQ = initFrame ? (Number(initFrame.modularity) || 0) : 0;

    // Build ordered cut levels from coarsest (levelIndex 0 = roots) to finest (levelIndex M = singletons).
    const levels = [];
    const topK = roots.length;
    const topModularity = M > 0 ? mergeNodes[M - 1].modularity : initQ;
    const topLabel = M === 0
        ? `Singletons (0 merges)`
        : (topK === 1 ? `All ${M} merges (1 cluster)` : `All ${M} merges (${topK} components)`);

    levels.push({
        levelIndex: 0,
        cutHeight: topCutHeight,
        k: topK,
        modularity: topModularity,
        label: topLabel,
        meta: {
            mergeCount: M,
            frameIndex: frameIndexByK.has(topK) ? frameIndexByK.get(topK) : null,
            mergeStep: M > 0 ? mergeNodes[M - 1].meta.mergeStep : 0,
            rawDistance: M > 0 ? mergeNodes[M - 1].meta.rawDistance : null,
            clampedDistance: M > 0 ? mergeNodes[M - 1].meta.clampedDistance : null,
            wasClamped: M > 0 ? mergeNodes[M - 1].meta.wasClamped : false
        }
    });

    for (let levelIndex = 1; levelIndex < M; levelIndex++) {
        const mergeCount = M - levelIndex;
        const k = topK + levelIndex;
        const upperNode = mergeNodes[mergeCount];
        const lowerNode = mergeNodes[mergeCount - 1];
        const cutHeight = upperNode.height > lowerNode.height
            ? (upperNode.height + lowerNode.height) / 2
            : upperNode.height;
        const costText = formatLevelCost(lowerNode.meta, algorithm);

        levels.push({
            levelIndex,
            cutHeight,
            k,
            modularity: lowerNode.modularity,
            label: `Merge ${mergeCount} / ${M}${costText ? ` (${costText})` : ''}`,
            meta: {
                mergeCount,
                frameIndex: frameIndexByK.has(k) ? frameIndexByK.get(k) : null,
                mergeStep: lowerNode.meta.mergeStep,
                rawDistance: lowerNode.meta.rawDistance,
                clampedDistance: lowerNode.meta.clampedDistance,
                wasClamped: lowerNode.meta.wasClamped
            }
        });
    }

    if (M > 0) {
        const bottomNode = mergeNodes[0];
        const bottomCutHeight = bottomNode.height > 0 ? bottomNode.height * 0.5 : 0;
        levels.push({
            levelIndex: M,
            cutHeight: bottomCutHeight,
            k: n,
            modularity: initQ,
            label: 'Singletons (0 merges)',
            meta: {
                mergeCount: 0,
                frameIndex: initFrameIndex >= 0 ? initFrameIndex : null,
                mergeStep: 0,
                rawDistance: null,
                clampedDistance: null,
                wasClamped: false
            }
        });
    }

    // Match the engine's selected partition (trace.membership) to its exact level.
    const bestK = countUnique(trace.membership);
    const bestQ = Number(trace.modularity);
    let bestLevelIndex = 0;
    const candidateIdx = bestK - topK;

    if (
        candidateIdx >= 0
        && candidateIdx < levels.length
        && (!Number.isFinite(bestQ) || Math.abs(levels[candidateIdx].modularity - bestQ) < 1e-6)
    ) {
        bestLevelIndex = candidateIdx;
    } else {
        let maxQ = -Infinity;
        for (let i = 0; i < levels.length; i++) {
            const q = levels[i].modularity;
            if (Number.isFinite(bestQ) && Math.abs(q - bestQ) < 1e-9) {
                bestLevelIndex = i;
                break;
            }
            if (q > maxQ) {
                maxQ = q;
                bestLevelIndex = i;
            }
        }
    }

    return {
        leafCount: n,
        leafLabels: labels,
        roots,
        levels,
        bestLevelIndex,
        clampedCount,
        heightScale: scale,
        heightAxis: {
            label: axisLabel,
            min: 0,
            max: axisMax,
            ticks
        },
        metricLabel: 'Modularity Q'
    };
}
