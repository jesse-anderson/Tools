// Girvan-Newman adapter: rebuilds a normalized dendrogram tree from the engine's
// consecutive split frames' memberships rather than trace.dendrogram (which records
// removed edges, not cluster merges). Handles single- and multi-component graphs.

function groupNodesByLabel(nodes, membership) {
    const map = new Map();
    for (const u of nodes) {
        const c = membership[u];
        if (!map.has(c)) map.set(c, []);
        map.get(c).push(u);
    }
    return [...map.values()];
}

function partitionsEquivalent(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    const aToB = new Map();
    const bToA = new Map();
    for (let i = 0; i < a.length; i++) {
        const ca = a[i];
        const cb = b[i];
        if (aToB.has(ca) && aToB.get(ca) !== cb) return false;
        if (bToA.has(cb) && bToA.get(cb) !== ca) return false;
        aToB.set(ca, cb);
        bToA.set(cb, ca);
    }
    return true;
}

function buildSplitTicks(totalSplits) {
    if (totalSplits <= 0) {
        return [{ value: 0, label: 'Leaves' }];
    }
    const ticks = [];
    // Place Split 1 at the top (height = totalSplits) and Split S at height = 1.
    const desired = 4;
    const splitStep = Math.max(1, Math.round(totalSplits / desired));
    const seen = new Set();
    const addSplitTick = (splitNum) => {
        if (splitNum < 1 || splitNum > totalSplits || seen.has(splitNum)) return;
        seen.add(splitNum);
        ticks.push({ value: totalSplits - splitNum + 1, label: `#${splitNum}` });
    };
    addSplitTick(1);
    for (let s = splitStep; s < totalSplits; s += splitStep) {
        if (s > 1 && totalSplits - s >= Math.max(1, Math.floor(splitStep * 0.4))) {
            addSplitTick(s);
        }
    }
    addSplitTick(totalSplits);
    ticks.push({ value: 0, label: 'Leaves' });
    return ticks;
}

// Reconstructs a normalized dendrogram from a girvanNewmanTrace() object (coarse or fine).
// Vertical height encodes split order: split 1 sits at height S (top), split S at height 1,
// and leaves at height 0, so every split gets a clear, readable band even on dense cliques.
export function buildGirvanNewmanDendrogram(trace, leafLabels = null) {
    if (!trace || !Array.isArray(trace.frames) || !trace.frames.length) {
        throw new Error('Girvan-Newman trace has no frames');
    }

    const frames = trace.frames;
    const initFrame = frames.find((f) => f.phase === 'init') || frames[0];
    const n = initFrame.membership.length;
    const labels = Array.isArray(leafLabels) && leafLabels.length === n
        ? leafLabels.map(String)
        : Array.from({ length: n }, (_, i) => String(i));

    const splitEntries = [];
    frames.forEach((frame, frameIndex) => {
        if (frame.phase === 'split') {
            splitEntries.push({ frame, frameIndex });
        }
    });
    const initFrameIndex = frames.indexOf(initFrame);
    const totalSplits = splitEntries.length;

    const makeLeaf = (u) => ({
        id: u,
        isLeaf: true,
        leafIndex: u,
        label: labels[u],
        height: 0,
        size: 1,
        children: []
    });

    let nextInternalId = n;
    const makePlaceholder = (members) => ({
        id: nextInternalId++,
        isLeaf: false,
        height: 0,
        size: members.length,
        children: [],
        modularity: null,
        levelIndex: null,
        meta: null
    });

    // Seed the top-level roots from the graph's initial connected components.
    const allNodes = Array.from({ length: n }, (_, i) => i);
    const initGroups = groupNodesByLabel(allNodes, initFrame.membership);
    const roots = [];
    const active = [];

    for (const members of initGroups) {
        if (members.length === 1) {
            roots.push(makeLeaf(members[0]));
        } else {
            const node = makePlaceholder(members);
            roots.push(node);
            active.push({ members, node });
        }
    }

    // Walk consecutive split frames top-down; each split divides one active cluster into >= 2.
    for (let sIdx = 0; sIdx < totalSplits; sIdx++) {
        const splitNum = sIdx + 1;
        const height = totalSplits - sIdx;
        const { frame } = splitEntries[sIdx];
        const nextActive = [];

        for (const item of active) {
            const subGroups = groupNodesByLabel(item.members, frame.membership);
            if (subGroups.length <= 1) {
                nextActive.push(item);
                continue;
            }

            item.node.height = height;
            item.node.modularity = Number(frame.modularity) || 0;
            item.node.levelIndex = splitNum;
            item.node.meta = {
                splitIndex: splitNum,
                edgesRemoved: Array.isArray(frame.removed_edges) ? frame.removed_edges.length : null,
                edgeBetweenness: frame.metric !== null && frame.metric !== undefined ? Number(frame.metric) : null,
                removedEdge: Array.isArray(frame.focus_edges) && frame.focus_edges.length ? frame.focus_edges[0] : null
            };

            const childNodes = [];
            for (const sub of subGroups) {
                if (sub.length === 1) {
                    childNodes.push(makeLeaf(sub[0]));
                } else {
                    const childPlaceholder = makePlaceholder(sub);
                    childNodes.push(childPlaceholder);
                    nextActive.push({ members: sub, node: childPlaceholder });
                }
            }
            item.node.children = childNodes;
        }

        active.length = 0;
        for (const item of nextActive) active.push(item);
    }

    // Safety fallback if a graph had unsplit multi-node clusters (e.g., partial trace).
    for (const item of active) {
        item.node.height = 0.5;
        item.node.children = item.members.map((u) => makeLeaf(u));
    }

    // Build ordered cut levels from coarsest (level 0 = init components) to finest (singletons).
    const levels = [];
    levels.push({
        levelIndex: 0,
        cutHeight: totalSplits + 0.5,
        k: initGroups.length,
        modularity: Number(initFrame.modularity) || 0,
        label: `Initial components (0 edges removed)`,
        meta: {
            splitIndex: 0,
            frameIndex: initFrameIndex,
            edgesRemoved: 0,
            removedEdges: [],
            edgeBetweenness: null
        }
    });

    for (let sIdx = 0; sIdx < totalSplits; sIdx++) {
        const splitNum = sIdx + 1;
        const { frame, frameIndex } = splitEntries[sIdx];
        const edgesRemoved = Array.isArray(frame.removed_edges) ? frame.removed_edges.length : null;
        const edgeSuffix = edgesRemoved !== null
            ? `, ${edgesRemoved} ${edgesRemoved === 1 ? 'edge' : 'edges'} removed`
            : '';
        levels.push({
            levelIndex: splitNum,
            cutHeight: totalSplits - sIdx - 0.5,
            k: Number(frame.num_communities) || (initGroups.length + splitNum),
            modularity: Number(frame.modularity) || 0,
            label: `Split ${splitNum} / ${totalSplits}${edgeSuffix}`,
            meta: {
                splitIndex: splitNum,
                frameIndex,
                edgesRemoved,
                removedEdges: Array.isArray(frame.removed_edges) ? frame.removed_edges : [],
                edgeBetweenness: frame.metric !== null && frame.metric !== undefined ? Number(frame.metric) : null,
                removedEdge: Array.isArray(frame.focus_edges) && frame.focus_edges.length ? frame.focus_edges[0] : null
            }
        });
    }

    // Match the engine's best-Q partition (trace.membership) to its exact cut level.
    const bestMembership = trace.membership;
    const bestQ = Number(trace.modularity);
    let bestLevelIndex = 0;
    let foundExact = false;

    if (bestMembership && partitionsEquivalent(initFrame.membership, bestMembership)) {
        bestLevelIndex = 0;
        foundExact = true;
    }
    if (!foundExact && bestMembership) {
        for (let sIdx = 0; sIdx < totalSplits; sIdx++) {
            if (partitionsEquivalent(splitEntries[sIdx].frame.membership, bestMembership)) {
                bestLevelIndex = sIdx + 1;
                foundExact = true;
                break;
            }
        }
    }
    if (!foundExact) {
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
        heightAxis: {
            label: 'Split order (top = first)',
            min: 0,
            max: totalSplits + 0.75,
            ticks: buildSplitTicks(totalSplits)
        },
        metricLabel: 'Modularity Q'
    };
}
