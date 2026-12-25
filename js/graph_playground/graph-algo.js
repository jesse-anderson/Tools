// Algorithm Cypher builder, orientation/weight descriptions, and trace-to-steps
// converter. Pure: computes no graph answers, only renders engine results.

import { edgesInScope, fmtNum, numericWeight } from './graph-algo-util.js';
import { buildCutSearchStep, scoreAlgoCut } from './graph-cut.js';
import { literal } from './graph-walk.js';

export { edgesInScope, fmtNum, numericWeight } from './graph-algo-util.js';

export const ORIENTATION_INFO = {
    NATURAL: { short: 'As stored (NATURAL)', brief: 'Follows arrows as drawn' },
    REVERSE: { short: 'Reversed (REVERSE)', brief: 'Follows every arrow backward' },
    UNDIRECTED: { short: 'Ignoring direction (UNDIRECTED)', brief: 'Treats every relationship as two-way' }
};

export const WEIGHT_MEANING = {
    stoer_wagner: 'Larger weight means harder to cut (higher capacity or stronger link).',
    st_min_cut: 'Larger weight means harder to cut (higher capacity).',
    pagerank: 'Larger weight means a stronger pull when passing rank.',
    dijkstra: 'Larger weight means a longer trip (higher cost to cross).',
    dijkstra_all: 'Larger weight means a longer trip (higher cost to cross).'
};

export const ALGO_GUIDE = {
    wcc: {
        how: 'Starts at an unvisited node and walks across every connected relationship in either direction until nothing more can be reached, then repeats for any remaining nodes. Every node reached in one sweep shares a component ID.'
    },
    scc: {
        how: 'Runs Tarjan depth-first search following the chosen direction, tracking each node\'s discovery index and lowest reachable index (low-link). When a node\'s low-link equals its own discovery index, all nodes on the active stack above it can reach one another and form one strongly connected component.'
    },
    bipartite: {
        how: 'Walks the graph in breadth-first layers, alternating between Left and Right sides so every relationship crosses between opposite sides. If a relationship connects two nodes already placed on the same side, the graph is not bipartite and the algorithm returns an odd cycle as proof.',
        uniqueness: 'Swapping Left and Right inside any connected component produces another equally valid two-coloring.',
        conflictUniqueness: 'A non-bipartite graph can contain several odd cycles; this shows one odd-cycle witness.'
    },
    bridges: {
        how: 'Runs Tarjan depth-first search ignoring direction. A tree relationship is a bridge when the subtree below it has no alternate edge reaching back to the parent or earlier, meaning removing that one relationship splits its component in two.'
    },
    articulation_points: {
        how: 'Runs Tarjan depth-first search ignoring direction. A non-root node is a cut node (also called an articulation point) when at least one child subtree cannot reach above it without passing through that node, so removing it splits its component; a root is one if it has two or more independent DFS children.'
    },
    stoer_wagner: {
        how: 'Repeatedly grows a tightly connected set by adding the most strongly linked node until every node has been added, records the cut separating the last node, and merges the last two nodes into one. Merging is safe because no cut that separates those two weighs less than the one just recorded. The smallest cut seen across all phases is the global minimum cut.',
        uniqueness: 'A graph can have several minimum cuts with the same cut value; this shows one optimal cut.'
    },
    st_min_cut: {
        how: 'Pushes flow from source to target along augmenting paths (Dinic blocking flow) until no path with spare capacity remains. Along the way, a later path can send flow back against an earlier push, undoing part or all of it so the search can repair an earlier choice and route more total flow. Once no more flow fits, it searches from the source along every link that still has room (including backward links that can undo earlier flow): every node reached forms the source side, every link leaving that side is full, and those full links form a minimum s-t cut whose capacities add up to the maximum flow.',
        uniqueness: 'Several s-t cuts can tie for the minimum capacity; this shows the cut closest to the source.'
    },
    pagerank: {
        how: 'Starts every node with equal rank (1 / N) and repeatedly distributes each node\'s rank across its outgoing relationships (weighted when weights are used), mixing with a random jump set by the damping factor until scores converge.',
        extraNote: 'Scores sum to 1 as NetworkX defines PageRank; Neo4j GDS reports unnormalized scores.'
    },
    dijkstra: {
        how: 'Maintains the cheapest known cost from the source to every node, always settling the unsettled node with the smallest cost and relaxing its outgoing relationships until the target is settled.',
        uniqueness: 'Several paths can tie for the same minimum cost; this shows one shortest path.'
    },
    dijkstra_all: {
        how: 'Runs Dijkstra from the source without stopping early, settling every reachable node in order of increasing total weight to build a shortest-path tree.',
        uniqueness: 'When multiple paths tie for the same minimum cost to a node, this shows one shortest path.'
    },
    bfs: {
        how: 'Explores outward from the source one hop layer at a time, stopping as soon as the target is reached so the first route found has the fewest hops.',
        uniqueness: 'Several routes can tie for the fewest hops; this shows one shortest path.'
    },
    bfs_all: {
        how: 'Explores outward from the source one hop layer at a time until every reachable node is visited, giving a fewest-hops path from the source to each reachable node.',
        uniqueness: 'When multiple routes tie for the fewest hops to a node, this shows one shortest path.'
    }
};

const GROUP_STATES = ['g0', 'g1', 'g2', 'g3', 'g4', 'g5'];
const RANK_STATES = ['r0', 'r1', 'r2', 'r3', 'r4'];

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function fmtScore(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '?';
    return v >= 0.001 ? v.toFixed(3) : v.toExponential(1);
}

/** Format an orientation token in plain English. */
export function formatOrientation(orientation) {
    return ORIENTATION_INFO[orientation]?.short ?? String(orientation ?? '');
}

/** Describe what an orientation means concretely on this graph. */
export function describeOrientation(orientation, graph, scope = {}, name = (n) => n?.props?.name ?? n?.label ?? 'node') {
    const base = ORIENTATION_INFO[orientation]?.brief ?? String(orientation);
    const inScope = edgesInScope(graph, scope);
    const edgeIdx = inScope[0] ?? (graph.edges.length ? 0 : null);
    if (edgeIdx === null) return `${base}. This graph has no relationships yet.`;
    const e = graph.edges[edgeIdx];
    const a = name(graph.nodes[e.from]);
    const b = name(graph.nodes[e.to]);
    const arrow = orientation === 'NATURAL' ? `${a} -> ${b}` : orientation === 'REVERSE' ? `${b} -> ${a}` : `${a} <-> ${b}`;
    const caveat = inScope.length ? '' : ' (None match the current filter.)';

    let bipartiteHint = '';
    if (inScope.length) {
        const fromLabels = new Set(inScope.map((i) => graph.nodes[graph.edges[i].from]?.label).filter(Boolean));
        const toLabels = new Set(inScope.map((i) => graph.nodes[graph.edges[i].to]?.label).filter(Boolean));
        const disjoint = fromLabels.size > 0 && toLabels.size > 0 && [...fromLabels].every((l) => !toLabels.has(l));
        const allCrossLabel = inScope.every((i) => graph.nodes[graph.edges[i].from]?.label !== graph.nodes[graph.edges[i].to]?.label);
        if (disjoint) {
            const leftNames = [...fromLabels].slice(0, 2).join('/');
            const rightNames = [...toLabels].slice(0, 2).join('/');
            if (orientation === 'NATURAL') {
                bipartiteHint = ` Stored arrows only run ${leftNames} -> ${rightNames}, so paths stop at ${rightNames} and cannot cross back to another ${leftNames} unless you ignore direction.`;
            } else if (orientation === 'REVERSE') {
                bipartiteHint = ` Reversed arrows only run ${rightNames} -> ${leftNames}, so paths stop at ${leftNames} and cannot cross back unless you ignore direction.`;
            } else {
                bipartiteHint = ` Ignoring direction lets walks step back and forth between ${leftNames} and ${rightNames}.`;
            }
        } else if (allCrossLabel && orientation === 'UNDIRECTED') {
            bipartiteHint = ' Ignoring direction lets paths cross back and forth across both sides.';
        }
    }
    return `${base}: on this graph, ${e.type} moves as ${arrow}.${bipartiteHint}${caveat}`;
}

/** Describe the weight choice carried on a trace meta block. */
export function formatWeightMode(meta) {
    if (!meta) return '';
    if (meta.weightMode === 'property') return `Weight property '${meta.weightProperty}'`;
    if (meta.weightMode === 'unit' || meta.assumeUnitWeight) return 'Assumed weight 1 for every relationship (assumeUnitWeight: true)';
    return 'Unweighted';
}

/**
 * Flow over capacity for each link of an s-t cut run, added up from the trace's
 * own pushes. Parallel relationships share one capacity, so the first carries
 * the label. push(step) applies one step and labels() reads the state.
 */
function flowTracker(trace, graph) {
    const { orientation, weightMode, weightProperty } = trace.meta;
    const twoWay = orientation === 'UNDIRECTED';
    const links = new Map();
    const keyOf = (e) => (twoWay ? [Math.min(e.from, e.to), Math.max(e.from, e.to)] : [e.from, e.to]).join();
    let shared = false;
    for (const i of edgesInScope(graph, trace.meta)) {
        const e = graph.edges[i];
        if (e.from === e.to) continue;
        const cap = weightMode === 'property' ? numericWeight(e.props?.[weightProperty]) ?? 0 : 1;
        const link = links.get(keyOf(e));
        if (link) { link.cap += cap; link.rest.push(i); shared = true; } else links.set(keyOf(e), { cap, net: 0, first: i, rest: [] });
    }
    return {
        push(s) {
            (s.edges ?? []).forEach((id, k) => {
                const link = links.get(keyOf(graph.edges[id]));
                if (!link) return;
                const forward = twoWay ? s.nodes[k] < s.nodes[k + 1] : !(s.undone?.[k] > 0);
                link.net += forward ? s.flow : -s.flow;
                if (Math.abs(link.net) <= s.flow * 1e-9) link.net = 0;
            });
        },
        labels() {
            const out = new Map();
            for (const { cap, net, first, rest } of links.values()) {
                out.set(first, `${fmtNum(Math.abs(net))} / ${fmtNum(cap)}`);
                for (const i of rest) out.set(i, '');
            }
            return out;
        },
        legend: { text: '4 / 6', label: shared ? 'Flow / capacity (parallel links share one label)' : 'Flow / capacity' }
    };
}

/** List candidate relationship property names in scope, with counts of valid numeric values. */
export function edgeWeightProps(graph, scope = {}) {
    const scopeEdges = edgesInScope(graph, scope);
    const counts = new Map();
    for (const i of scopeEdges) {
        const props = graph.edges[i].props ?? {};
        for (const [k, v] of Object.entries(props)) {
            if (!counts.has(k)) counts.set(k, { name: k, numeric: 0, total: scopeEdges.length });
            if (numericWeight(v) !== null) counts.get(k).numeric++;
        }
    }
    return [...counts.values()].sort((a, b) => b.numeric - a.numeric || a.name.localeCompare(b.name));
}

/** Pick the default weight setting for an algorithm on the current relationship scope. */
export function defaultWeightChoice(algorithm, props) {
    const complete = props.filter((p) => p.total > 0 && p.numeric === p.total);
    if (algorithm === 'stoer_wagner' || algorithm === 'st_min_cut') {
        const cap = complete.find((p) => p.name.toLowerCase() === 'capacity');
        if (cap) return { weightProp: cap.name, assumeUnitWeight: false };
        return { weightProp: props[0]?.name ?? '', assumeUnitWeight: true };
    }
    if (algorithm === 'pagerank') {
        return { weightProp: props[0]?.name ?? '', assumeUnitWeight: true };
    }
    if (complete.length) return { weightProp: complete[0].name, assumeUnitWeight: false };
    return { weightProp: props[0]?.name ?? '', assumeUnitWeight: true };
}

/** Check which relationships in scope lack a valid numeric value for weightProp. */
export function inspectWeights(graph, weightProp, scope = {}) {
    const inScope = edgesInScope(graph, scope);
    const prop = String(weightProp ?? '').trim();
    const missing = [];
    const negative = [];
    const valid = [];
    for (const i of inScope) {
        if (!prop) { missing.push(i); continue; }
        const val = numericWeight(graph.edges[i].props?.[prop]);
        if (val === null) missing.push(i);
        else {
            valid.push(i);
            if (val < 0) negative.push(i);
        }
    }
    return { prop, inScope, missing, negative, valid };
}

/** Parse relationship indices (#12, #13, ...) named in an engine weight error message. */
export function parseMissingWeightEdges(message) {
    if (typeof message !== 'string' || !/weight property|negative on/i.test(message)) return [];
    return [...message.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
}

/**
 * Pick the reachable node with the most hops from an engine single-source BFS result.
 * Ties break by lowest node ID; returns null when no other node is reachable.
 */
export function pickFarthestTarget(result, sourceNode) {
    if (!result || result.error || !Array.isArray(result.columns) || !Array.isArray(result.rows)) return null;
    const targetCol = result.columns.indexOf('targetNode');
    const costCol = result.columns.indexOf('totalCost');
    const nodesCol = result.columns.indexOf('nodeIds');
    if (targetCol < 0) return null;
    let bestId = null;
    let bestHops = 0;
    for (const row of result.rows) {
        const targetId = row[targetCol]?.node;
        if (!Number.isInteger(targetId) || targetId === sourceNode) continue;
        let hops = costCol >= 0 ? numericWeight(row[costCol]) : null;
        if (hops === null && costCol >= 0 && row[costCol] && typeof row[costCol].int === 'string') {
            const parsed = Number(row[costCol].int);
            if (Number.isFinite(parsed)) hops = parsed;
        }
        if (hops === null && nodesCol >= 0 && Array.isArray(row[nodesCol])) {
            hops = row[nodesCol].length - 1;
        }
        if (hops === null || hops <= 0) continue;
        if (hops > bestHops || (hops === bestHops && (bestId === null || targetId < bestId))) {
            bestHops = hops;
            bestId = targetId;
        }
    }
    return bestId === null ? null : { target: bestId, hops: bestHops };
}

/**
 * Build a runnable CALL gds.... Cypher query from a catalog entry and panel options.
 * Bare CALL yields all columns cleanly and avoids SQL-keyword collisions on `left` and `from`.
 */
export function buildAlgoCypher(spec, opts = {}) {
    const allowedOpts = new Set(spec.options ?? []);
    const entries = [];
    const orient = opts.orientation || spec.defaultOrientation;
    if (allowedOpts.has('orientation') && orient) entries.push(`orientation: ${literal(orient)}`);
    if (spec.weighted) {
        if (opts.assumeUnitWeight) entries.push('assumeUnitWeight: true');
        else if (opts.weightProp && String(opts.weightProp).trim()) {
            entries.push(`relationshipWeightProperty: ${literal(String(opts.weightProp).trim())}`);
        }
    }
    if (spec.needsSource && Number.isInteger(opts.sourceNode)) entries.push(`sourceNode: ${opts.sourceNode}`);
    if (spec.needsTarget && Number.isInteger(opts.targetNode)) entries.push(`targetNode: ${opts.targetNode}`);
    if (allowedOpts.has('nodeLabels') && opts.nodeLabels?.length) {
        entries.push(`nodeLabels: [${opts.nodeLabels.map(literal).join(', ')}]`);
    }
    if (allowedOpts.has('relationshipTypes') && opts.relationshipTypes?.length) {
        entries.push(`relationshipTypes: [${opts.relationshipTypes.map(literal).join(', ')}]`);
    }
    if (allowedOpts.has('dampingFactor') && opts.dampingFactor !== '' && opts.dampingFactor !== undefined) {
        const d = Number(opts.dampingFactor);
        if (Number.isFinite(d)) entries.push(`dampingFactor: ${d}`);
    }
    if (allowedOpts.has('maxIterations') && opts.maxIterations !== '' && opts.maxIterations !== undefined) {
        const m = Number(opts.maxIterations);
        if (Number.isInteger(m)) entries.push(`maxIterations: ${m}`);
    }
    if (allowedOpts.has('tolerance') && opts.tolerance !== '' && opts.tolerance !== undefined) {
        const t = Number(opts.tolerance);
        if (Number.isFinite(t)) entries.push(`tolerance: ${t}`);
    }
    const call = `CALL ${spec.procedure}({${entries.join(', ')}})`;
    if (spec.algorithm === 'pagerank') {
        return `${call}\nYIELD nodeId, score\nRETURN nodeId, score\nORDER BY score DESC`;
    }
    return call;
}

// ---------- Helpers for rendering algorithm marks ----------

function findEdgeBetween(graph, u, v, preferred = null, scope = null) {
    const scopeSet = scope && (scope.nodeLabels?.length || scope.relationshipTypes?.length)
        ? new Set(edgesInScope(graph, scope))
        : null;
    if (preferred !== null && preferred !== undefined && (!scopeSet || scopeSet.has(preferred))) {
        const e = graph.edges[preferred];
        if (e && ((e.from === u && e.to === v) || (e.from === v && e.to === u))) return preferred;
    }
    for (let i = 0; i < graph.edges.length; i++) {
        if (scopeSet && !scopeSet.has(i)) continue;
        const e = graph.edges[i];
        if ((e.from === u && e.to === v) || (e.from === v && e.to === u)) return i;
    }
    return null;
}

function cycleEdges(graph, cycle, conflictEdge, treeEdge, scope = null) {
    const out = [];
    for (let k = 0; k < cycle.length; k++) {
        const u = cycle[k];
        const v = cycle[(k + 1) % cycle.length];
        const pref = findEdgeBetween(graph, u, v, conflictEdge, scope) === conflictEdge ? conflictEdge
            : (treeEdge.get(u) !== undefined && findEdgeBetween(graph, u, v, treeEdge.get(u), scope) === treeEdge.get(u) ? treeEdge.get(u)
                : (treeEdge.get(v) !== undefined && findEdgeBetween(graph, u, v, treeEdge.get(v), scope) === treeEdge.get(v) ? treeEdge.get(v) : null));
        const e = findEdgeBetween(graph, u, v, pref, scope);
        if (e !== null) out.push(e);
    }
    return out;
}

function intraGroupEdges(graph, groupOf, scope = null) {
    const edges = new Map();
    const candidates = scope && (scope.nodeLabels?.length || scope.relationshipTypes?.length)
        ? edgesInScope(graph, scope)
        : graph.edges.map((_, i) => i);
    for (const i of candidates) {
        const e = graph.edges[i];
        const g = groupOf.get(e.from);
        if (g !== undefined && g === groupOf.get(e.to)) edges.set(i, GROUP_STATES[g % GROUP_STATES.length]);
    }
    return edges;
}

function pageRankMark(nodes, scores) {
    const nodeStates = new Map();
    const badges = new Map();
    const scales = new Map();
    if (!nodes.length || !scores.length) {
        return { mark: { nodes: nodeStates, edges: new Map(), badges, scales, dim: false }, legend: null };
    }
    let min = Infinity;
    let max = -Infinity;
    for (const s of scores) {
        if (s < min) min = s;
        if (s > max) max = s;
    }
    const span = max - min;
    nodes.forEach((id, k) => {
        const s = scores[k];
        const t = span > 1e-12 ? (s - min) / span : 0.5;
        const bin = Math.min(RANK_STATES.length - 1, Math.floor(t * RANK_STATES.length));
        nodeStates.set(id, RANK_STATES[bin]);
        scales.set(id, Number((0.85 + t * 0.75).toFixed(2)));
        badges.set(id, `${(s * 100).toFixed(s >= 0.1 ? 0 : 1)}%`);
    });
    return {
        mark: { nodes: nodeStates, edges: new Map(), badges, scales, dim: false },
        legend: {
            kind: 'pagerank',
            min: fmtScore(min),
            max: fmtScore(max),
            items: RANK_STATES.map((state, idx) => ({ state, label: idx === 0 ? fmtScore(min) : idx === RANK_STATES.length - 1 ? fmtScore(max) : '' }))
        }
    };
}

function groupColorIndex(groupIds, id) {
    if (!groupIds.has(id)) groupIds.set(id, groupIds.size);
    return groupIds.get(id);
}

function tarjanBadges(discOf, lowOf) {
    const badges = new Map();
    for (const [n, d] of discOf) {
        const l = lowOf.get(n);
        badges.set(n, l !== undefined ? `${d}/${l}` : String(d));
    }
    return badges;
}

function withOrientationMark(mark, orientation) {
    if (!orientation) return mark;
    return { ...(mark ?? {}), orientation };
}

function withOrientationLegend(legend, orientation) {
    if (orientation !== 'UNDIRECTED' && orientation !== 'REVERSE') return legend;
    const orientationNote = orientation === 'UNDIRECTED'
        ? { line: 'undirected', label: 'Direction ignored in this run' }
        : { line: 'reverse', label: 'Arrows reversed in this run' };
    if (!legend) return { kind: 'orientation', items: [], orientationNote };
    return { ...legend, orientationNote };
}

/** Build the final result drawing highlight and legend directly from engine rows and trace. */
export function buildAlgoOverview(result, graph, name) {
    const trace = result.trace;
    if (!trace) return { mark: {}, legend: null, note: '' };
    const orientation = trace.meta?.orientation ?? null;
    const base = buildAlgoOverviewCore(result, graph, name);
    return {
        ...base,
        mark: withOrientationMark(base.mark, orientation),
        legend: withOrientationLegend(base.legend, orientation)
    };
}

function buildAlgoOverviewCore(result, graph, name) {
    const trace = result.trace;
    const algo = trace.meta.algorithm;
    const who = (i) => (graph.nodes[i] ? name(graph.nodes[i]) : `#${i}`);
    const colIndex = Object.fromEntries(result.columns.map((c, i) => [c, i]));
    const rows = result.rows;

    if (algo === 'wcc' || algo === 'scc') {
        const groupIds = new Map();
        const groupOf = new Map();
        const nodeStates = new Map();
        const badges = new Map();
        if (colIndex.nodeId !== undefined && colIndex.componentId !== undefined) {
            for (const r of rows) {
                const n = r[colIndex.nodeId]?.node;
                const gid = r[colIndex.componentId];
                if (n === undefined || gid === undefined) continue;
                const idx = groupColorIndex(groupIds, gid);
                const st = GROUP_STATES[idx % GROUP_STATES.length];
                groupOf.set(n, idx);
                nodeStates.set(n, st);
                badges.set(n, String(idx + 1));
            }
        }
        if (!nodeStates.size) {
            for (const step of trace.steps) {
                if (step.kind === 'mark' && (step.tag === 'component' || step.tag === 'scc')) {
                    const idx = groupColorIndex(groupIds, step.group ?? groupIds.size);
                    const st = GROUP_STATES[idx % GROUP_STATES.length];
                    for (const n of step.nodes) {
                        groupOf.set(n, idx);
                        nodeStates.set(n, st);
                        badges.set(n, String(idx + 1));
                    }
                }
            }
        }
        const edges = intraGroupEdges(graph, groupOf, trace.meta);
        const legendItems = [...groupIds.entries()].slice(0, 8).map(([gid, idx]) => ({
            state: GROUP_STATES[idx % GROUP_STATES.length],
            label: `${algo === 'scc' ? 'SCC' : 'Component'} ${idx + 1} (id ${gid})`
        }));
        if (groupIds.size > 8) legendItems.push({ state: 'plain', label: `and ${groupIds.size - 8} more` });
        return {
            mark: { nodes: nodeStates, edges, badges, dim: nodeStates.size < graph.nodes.length },
            legend: legendItems.length ? { kind: 'groups', items: legendItems } : null
        };
    }

    if (algo === 'bipartite') {
        const conflict = [...trace.steps].reverse().find((s) => s.kind === 'conflict');
        if (conflict) {
            const treeEdge = new Map();
            for (const s of trace.steps) if (s.kind === 'color' && s.via !== undefined) treeEdge.set(s.node, s.via);
            const cEdges = cycleEdges(graph, conflict.cycle, conflict.edge, treeEdge, trace.meta);
            return {
                mark: {
                    nodes: new Map(conflict.cycle.map((n) => [n, 'no'])),
                    edges: new Map(cEdges.map((e) => [e, 'no'])),
                    badges: new Map(conflict.cycle.map((n, k) => [n, String(k + 1)])),
                    dim: true
                },
                legend: { kind: 'bipartite', items: [{ state: 'no', label: `Odd cycle (${conflict.cycle.length} nodes)` }] }
            };
        }
        if (rows[0] && colIndex.isBipartite !== undefined && rows[0][colIndex.isBipartite] === false && Array.isArray(rows[0][colIndex.oddCycle])) {
            const cycle = rows[0][colIndex.oddCycle].map((v) => v.node);
            const cEdges = cycleEdges(graph, cycle, null, new Map(), trace.meta);
            return {
                mark: {
                    nodes: new Map(cycle.map((n) => [n, 'no'])),
                    edges: new Map(cEdges.map((e) => [e, 'no'])),
                    badges: new Map(cycle.map((n, k) => [n, String(k + 1)])),
                    dim: true
                },
                legend: { kind: 'bipartite', items: [{ state: 'no', label: `Odd cycle (${cycle.length} nodes)` }] }
            };
        }
        const nodeStates = new Map();
        const badges = new Map();
        if (rows[0] && Array.isArray(rows[0][colIndex.left]) && Array.isArray(rows[0][colIndex.right])) {
            for (const v of rows[0][colIndex.left]) if (v?.node !== undefined) { nodeStates.set(v.node, 'g0'); badges.set(v.node, 'L'); }
            for (const v of rows[0][colIndex.right]) if (v?.node !== undefined) { nodeStates.set(v.node, 'g1'); badges.set(v.node, 'R'); }
        } else {
            for (const s of trace.steps) {
                if (s.kind === 'mark' && s.tag === 'bipartite') {
                    const st = s.group === 0 ? 'g0' : 'g1';
                    const tag = s.group === 0 ? 'L' : 'R';
                    for (const n of s.nodes) { nodeStates.set(n, st); badges.set(n, tag); }
                }
            }
        }
        return {
            mark: { nodes: nodeStates, edges: new Map(), badges, dim: nodeStates.size > 0 && nodeStates.size < graph.nodes.length },
            legend: { kind: 'bipartite', items: [{ state: 'g0', label: 'Left side (L)' }, { state: 'g1', label: 'Right side (R)' }] }
        };
    }

    if (algo === 'bridges') {
        const nodeStates = new Map();
        const edgeStates = new Map();
        if (colIndex.relationshipId !== undefined) {
            for (const r of rows) {
                const relId = r[colIndex.relationshipId]?.rel;
                if (relId === undefined) continue;
                edgeStates.set(relId, 'no');
                const e = graph.edges[relId];
                if (e) { nodeStates.set(e.from, 'try'); nodeStates.set(e.to, 'try'); }
            }
        } else {
            for (const s of trace.steps) {
                if (s.kind === 'mark' && s.tag === 'bridge') {
                    for (const e of s.edges ?? []) edgeStates.set(e, 'no');
                    for (const n of s.nodes ?? []) nodeStates.set(n, 'try');
                }
            }
        }
        return {
            mark: { nodes: nodeStates, edges: edgeStates, dim: edgeStates.size > 0 },
            legend: { kind: 'bridge', items: [{ state: 'no', label: edgeStates.size ? `Bridge (${edgeStates.size})` : 'No bridges found' }] }
        };
    }

    if (algo === 'articulation_points') {
        const nodeStates = new Map();
        const rings = new Set();
        if (colIndex.nodeId !== undefined) {
            for (const r of rows) {
                const n = r[colIndex.nodeId]?.node;
                if (n !== undefined) { nodeStates.set(n, 'no'); rings.add(n); }
            }
        } else {
            for (const s of trace.steps) {
                if (s.kind === 'mark' && s.tag === 'articulation') {
                    for (const n of s.nodes ?? []) { nodeStates.set(n, 'no'); rings.add(n); }
                }
            }
        }
        return {
            mark: { nodes: nodeStates, edges: new Map(), rings, dim: nodeStates.size > 0 },
            legend: { kind: 'articulation', items: [{ state: 'cut-ring', label: nodeStates.size ? `Cut node (outer ring, ${nodeStates.size})` : 'No cut nodes found' }] }
        };
    }

    if (algo === 'stoer_wagner' || algo === 'st_min_cut') {
        const cut = [...trace.steps].reverse().find((s) => s.kind === 'cut');
        const sideA = cut?.sideA
            ?? (Array.isArray(rows[0]?.[colIndex.sideA]) ? rows[0][colIndex.sideA].map((v) => v.node)
                : Array.isArray(rows[0]?.[colIndex.sourceSide]) ? rows[0][colIndex.sourceSide].map((v) => v.node) : null);
        const sideB = cut?.sideB
            ?? (Array.isArray(rows[0]?.[colIndex.sideB]) ? rows[0][colIndex.sideB].map((v) => v.node)
                : Array.isArray(rows[0]?.[colIndex.targetSide]) ? rows[0][colIndex.targetSide].map((v) => v.node) : null);
        const cutEdges = cut?.cutEdges ?? (Array.isArray(rows[0]?.[colIndex.cutEdges]) ? rows[0][colIndex.cutEdges].map((v) => v.rel) : null);
        const cutValue = cut?.cutValue ?? rows[0]?.[colIndex.cutValue];
        if (!sideA && !sideB) return { mark: {}, legend: null };
        const nodeStates = new Map();
        const badges = new Map();
        const tagA = algo === 'st_min_cut' ? 'S' : 'A';
        const tagB = algo === 'st_min_cut' ? 'T' : 'B';
        for (const n of sideA ?? []) { nodeStates.set(n, 'g0'); badges.set(n, tagA); }
        for (const n of sideB ?? []) { nodeStates.set(n, 'g1'); badges.set(n, tagB); }
        const edgeStates = new Map((cutEdges ?? []).map((e) => [e, 'no']));
        // A trace that stopped early does not hold the final flow.
        const tracker = algo === 'st_min_cut' && cut ? flowTracker(trace, graph) : null;
        if (tracker) for (const s of trace.steps) if (s.kind === 'augment') tracker.push(s);
        return {
            mark: { nodes: nodeStates, edges: edgeStates, badges, labels: tracker?.labels(), dim: nodeStates.size < graph.nodes.length },
            legend: {
                kind: 'cut',
                items: [
                    { state: 'g0', label: algo === 'st_min_cut' ? 'Source side (S)' : 'Side A' },
                    { state: 'g1', label: algo === 'st_min_cut' ? 'Target side (T)' : 'Side B' },
                    { state: 'no', label: `Cut (${fmtNum(cutValue)})` },
                    ...(tracker ? [tracker.legend] : [])
                ]
            }
        };
    }

    if (algo === 'pagerank') {
        if (colIndex.nodeId !== undefined && colIndex.score !== undefined && rows.length) {
            const ids = [];
            const vals = [];
            for (const r of rows) {
                const n = r[colIndex.nodeId];
                const s = numericWeight(r[colIndex.score]);
                if (n && typeof n === 'object' && 'node' in n && s !== null) { ids.push(n.node); vals.push(s); }
            }
            if (ids.length) return pageRankMark(ids, vals);
        }
        const lastIter = [...trace.steps].reverse().find((s) => s.kind === 'iteration');
        if (lastIter) return pageRankMark(trace.nodes ?? [], lastIter.scores ?? []);
        return { mark: {}, legend: null };
    }

    if (algo === 'dijkstra' || algo === 'bfs') {
        const pathStep = [...trace.steps].reverse().find((s) => s.kind === 'path');
        if (pathStep) {
            const nodeStates = new Map(pathStep.nodes.map((n) => [n, 'path']));
            const edgeStates = new Map(pathStep.edges.map((e) => [e, 'path']));
            const badges = new Map();
            const costRow = colIndex.costs !== undefined && rows[0] ? rows[0][colIndex.costs] : null;
            if (Array.isArray(costRow) && costRow.length === pathStep.nodes.length) {
                pathStep.nodes.forEach((n, k) => badges.set(n, fmtNum(costRow[k])));
            } else {
                pathStep.nodes.forEach((n, k) => badges.set(n, String(k)));
            }
            return {
                mark: { nodes: nodeStates, edges: edgeStates, badges, dim: true },
                legend: { kind: 'path', items: [{ state: 'path', label: `Shortest path (cost ${fmtNum(pathStep.cost)})` }] }
            };
        }
        if (rows[0] && Array.isArray(rows[0][colIndex.nodeIds])) {
            const ids = rows[0][colIndex.nodeIds].map((v) => v.node);
            const costs = Array.isArray(rows[0][colIndex.costs]) ? rows[0][colIndex.costs] : [];
            const edgeIds = ids.slice(0, -1).map((u, k) => findEdgeBetween(graph, u, ids[k + 1], null, trace.meta)).filter((e) => e !== null);
            const badges = new Map(ids.map((n, k) => [n, costs[k] !== undefined ? fmtNum(costs[k]) : String(k)]));
            return {
                mark: { nodes: new Map(ids.map((n) => [n, 'path'])), edges: new Map(edgeIds.map((e) => [e, 'path'])), badges, dim: true },
                legend: { kind: 'path', items: [{ state: 'path', label: `Shortest path (cost ${fmtNum(rows[0][colIndex.totalCost])})` }] }
            };
        }
        const startStep = trace.steps.find((s) => s.kind === 'start');
        return {
            mark: startStep ? { nodes: new Map([[startStep.node, 'try']]), edges: new Map(), dim: true } : {},
            legend: { kind: 'path', items: [{ state: 'no', label: 'No path found' }] }
        };
    }

    if (algo === 'dijkstra_all' || algo === 'bfs_all') {
        const nodeStates = new Map();
        const edgeStates = new Map();
        const badges = new Map();
        let src = null;
        for (const s of trace.steps) {
            if (s.kind === 'start') { src = s.node; nodeStates.set(s.node, 'try'); badges.set(s.node, '0'); }
            else if (s.kind === 'visit') {
                if (s.node !== src) nodeStates.set(s.node, 'path');
                if (s.via !== undefined) edgeStates.set(s.via, 'path');
                if (s.value !== undefined) badges.set(s.node, fmtNum(s.value));
            }
        }
        return {
            mark: { nodes: nodeStates, edges: edgeStates, badges, dim: true },
            legend: { kind: 'path', items: [{ state: 'try', label: src !== null ? `Source (${who(src)})` : 'Source' }, { state: 'path', label: 'Shortest-path tree' }] }
        };
    }

    return { mark: {}, legend: null };
}

/**
 * Turn result.trace into a list of step states for the existing step player.
 * Each step has { text, mark, focus, legend }.
 */
export function readAlgoSteps(result, graph, name, opts = {}) {
    const trace = result.trace;
    if (!trace) return null;
    const showAdditions = opts.showAdditions !== false;
    const algo = trace.meta.algorithm;
    const scopeEdges = edgesInScope(graph, trace.meta);
    const who = (i) => (graph.nodes[i] ? name(graph.nodes[i]) : `#${i}`);
    const edgeText = (id) => {
        const e = graph.edges[id];
        return e ? `${who(e.from)} ${e.type} ${who(e.to)}` : `#${id}`;
    };
    const edgePair = (id) => {
        const e = graph.edges[id];
        return e ? `${who(e.from)}-${who(e.to)}` : `#${id}`;
    };
    const overview = buildAlgoOverview(result, graph, name);

    const steps = [];
    const tracker = algo === 'st_min_cut' ? flowTracker(trace, graph) : null;
    const groupIds = new Map();
    const fixedGroupOf = new Map();
    const activeNodes = new Map();
    const activeEdges = new Map();
    const treeEdge = new Map();
    const settled = new Map();       // node -> value
    const tentative = new Map();     // node -> value
    const sideOf = new Map();        // node -> 0 | 1
    const foundBridges = new Set();
    const foundAPs = new Set();
    const dfsEdges = new Set();
    const discOf = new Map();
    const lowOf = new Map();
    const mergedSets = new Map();    // rep -> Set<node>
    const searchReached = new Set();
    let searchCount = 0;
    let phase = 0;

    const getGroup = (rep) => {
        if (!mergedSets.has(rep)) mergedSets.set(rep, new Set([rep]));
        return mergedSets.get(rep);
    };

    const groupName = (members) => {
        if (members.length <= 1) return who(members[0]);
        if (members.length <= 4) return `{${members.map(who).join(', ')}}`;
        return `{${members.slice(0, 4).map(who).join(', ')} and ${members.length - 4} more}`;
    };

    const swAddLegend = {
        kind: 'stoer_wagner',
        items: [
            { state: 'wait', label: 'Set so far' },
            { state: 'try', label: 'Added group and links' },
            { badge: '1', label: 'Order added' }
        ]
    };

    const tarjanNoChangeText = (s) => {
        const toDisc = discOf.get(s.to);
        const toDesc = toDisc !== undefined ? `${who(s.to)} (discovery ${toDisc})` : who(s.to);
        return `${who(s.from)} can reach ${toDesc}, but ${who(s.from)}'s low-link is already ${s.value}.`;
    };

    const tarjanStepLegend = algo === 'bridges'
        ? {
            kind: 'tarjan',
            items: [
                { state: 'try', label: 'Current' },
                { state: 'ret', label: 'DFS return' },
                { state: 'path', label: 'Cycle bypass' },
                { state: 'keep', label: 'No change' },
                { state: 'no', label: 'Bridge' },
                { badge: 'd/l', label: 'Discovery / low-link' }
            ]
        }
        : algo === 'articulation_points'
            ? {
                kind: 'tarjan',
                items: [
                    { state: 'try', label: 'Current' },
                    { state: 'ret', label: 'DFS return' },
                    { state: 'path', label: 'Cycle bypass' },
                    { state: 'keep', label: 'No change' },
                    { state: 'cut-ring', label: 'Cut node (outer ring)' },
                    { badge: 'd/l', label: 'Discovery / low-link' }
                ]
            }
            : algo === 'scc'
                ? {
                    kind: 'tarjan',
                    items: [
                        { state: 'try', label: 'Current' },
                        { state: 'ret', label: 'DFS return' },
                        { state: 'path', label: 'Lowers low-link' },
                        { state: 'keep', label: 'No change' },
                        { state: 'g0', label: 'Closed SCC' },
                        { badge: 'd/l', label: 'Discovery / low-link' }
                    ]
                }
                : overview.legend;

    for (let stepIdx = 0; stepIdx < trace.steps.length; stepIdx++) {
        const s = trace.steps[stepIdx];
        if (algo === 'wcc') {
            if (s.kind === 'start') {
                const idx = groupColorIndex(groupIds, s.group ?? groupIds.size);
                const st = GROUP_STATES[idx % GROUP_STATES.length];
                activeNodes.set(s.node, st);
                const nodes = new Map(activeNodes);
                nodes.set(s.node, 'try');
                const badges = new Map([...activeNodes].map(([n]) => [n, String((fixedGroupOf.get(n) ?? idx) + 1)]));
                fixedGroupOf.set(s.node, idx);
                steps.push({
                    text: `Start component ${idx + 1} at ${who(s.node)}.`,
                    focus: [s.node],
                    mark: { nodes, edges: new Map(activeEdges), badges, dim: true },
                    legend: overview.legend
                });
            } else if (s.kind === 'visit') {
                const idx = groupColorIndex(groupIds, s.group ?? 0);
                const st = GROUP_STATES[idx % GROUP_STATES.length];
                activeNodes.set(s.node, st);
                fixedGroupOf.set(s.node, idx);
                if (s.via !== undefined) activeEdges.set(s.via, st);
                const nodes = new Map(activeNodes);
                nodes.set(s.node, 'try');
                const edges = new Map(activeEdges);
                if (s.via !== undefined) edges.set(s.via, 'try');
                const badges = new Map([...fixedGroupOf].map(([n, g]) => [n, String(g + 1)]));
                steps.push({
                    text: `Reach ${who(s.node)}${s.via !== undefined ? ` along ${graph.edges[s.via]?.type ?? 'relationship'}` : ''} into component ${idx + 1}.`,
                    focus: [s.node],
                    mark: { nodes, edges, badges, dim: true },
                    legend: overview.legend
                });
            } else if (s.kind === 'mark') {
                const idx = groupColorIndex(groupIds, s.group ?? 0);
                const st = GROUP_STATES[idx % GROUP_STATES.length];
                for (const n of s.nodes ?? []) { activeNodes.set(n, st); fixedGroupOf.set(n, idx); }
                const edges = intraGroupEdges(graph, fixedGroupOf, trace.meta);
                const badges = new Map([...fixedGroupOf].map(([n, g]) => [n, String(g + 1)]));
                steps.push({
                    text: `Component ${idx + 1} finishes with ${plural((s.nodes ?? []).length, 'node')}.`,
                    focus: (s.nodes ?? []).slice(0, 12),
                    mark: { nodes: new Map(activeNodes), edges, badges, dim: true },
                    legend: overview.legend
                });
            }
            continue;
        }

        if (algo === 'scc') {
            if (s.kind === 'visit') {
                discOf.set(s.node, s.value);
                lowOf.set(s.node, s.secondary);
                if (s.via !== undefined) dfsEdges.add(s.via);
                const nodes = new Map();
                for (const [n, g] of fixedGroupOf) nodes.set(n, GROUP_STATES[g % GROUP_STATES.length]);
                for (const n of discOf.keys()) if (!fixedGroupOf.has(n)) nodes.set(n, 'wait');
                nodes.set(s.node, 'try');
                const edges = new Map([...dfsEdges].map((e) => [e, 'wait']));
                if (s.via !== undefined) edges.set(s.via, 'try');
                const badges = tarjanBadges(discOf, lowOf);
                steps.push({
                    text: `Visit ${who(s.node)} (discovery ${s.value}, low-link ${s.secondary})${s.via !== undefined ? ` via ${graph.edges[s.via]?.type ?? 'relationship'}` : ''}.`,
                    focus: [s.node],
                    mark: { nodes, edges, badges, dim: true },
                    legend: tarjanStepLegend
                });
            } else if (s.kind === 'relax') {
                const lowered = s.lowered !== false;
                lowOf.set(s.from, s.value);
                const nodes = new Map();
                for (const [n, g] of fixedGroupOf) nodes.set(n, GROUP_STATES[g % GROUP_STATES.length]);
                for (const n of discOf.keys()) if (!fixedGroupOf.has(n)) nodes.set(n, 'wait');
                nodes.set(s.from, 'try');
                if (lowered) nodes.set(s.to, 'path');
                else if (!fixedGroupOf.has(s.to)) nodes.set(s.to, 'keep');
                const edges = new Map([...dfsEdges].map((e) => [e, 'wait']));
                edges.set(s.edge, lowered ? 'try' : 'keep');
                const badges = tarjanBadges(discOf, lowOf);
                steps.push({
                    text: lowered
                        ? `Link from ${who(s.from)} to ${who(s.to)} lowers ${who(s.from)}'s low-link to ${s.value}.`
                        : tarjanNoChangeText(s),
                    focus: [s.from, s.to],
                    mark: { nodes, edges, badges, dim: true },
                    legend: tarjanStepLegend
                });
            } else if (s.kind === 'return') {
                const prevLow = lowOf.get(s.parent);
                lowOf.set(s.parent, s.parentLow);
                const lowVerb = prevLow !== undefined && s.parentLow !== prevLow ? 'becomes' : 'stays';
                const pName = who(s.parent);
                const cName = who(s.child);
                const nodes = new Map();
                for (const [n, g] of fixedGroupOf) nodes.set(n, GROUP_STATES[g % GROUP_STATES.length]);
                for (const n of discOf.keys()) if (!fixedGroupOf.has(n)) nodes.set(n, 'wait');
                if (!fixedGroupOf.has(s.child)) nodes.set(s.child, 'ret');
                nodes.set(s.parent, 'try');
                const edges = new Map([...dfsEdges].map((e) => [e, 'wait']));
                edges.set(s.edge, 'ret');
                const badges = tarjanBadges(discOf, lowOf);
                steps.push({
                    text: `Back at ${pName} from ${cName}: ${pName}'s low-link ${lowVerb} ${s.parentLow}.`,
                    focus: [s.parent, s.child],
                    mark: { nodes, edges, badges, dim: true },
                    legend: tarjanStepLegend
                });
            } else if (s.kind === 'mark') {
                const idx = groupColorIndex(groupIds, s.group ?? groupIds.size);
                for (const n of s.nodes ?? []) fixedGroupOf.set(n, idx);
                const nodes = new Map();
                for (const n of discOf.keys()) if (!fixedGroupOf.has(n)) nodes.set(n, 'wait');
                for (const [n, g] of fixedGroupOf) nodes.set(n, GROUP_STATES[g % GROUP_STATES.length]);
                const edges = intraGroupEdges(graph, fixedGroupOf, trace.meta);
                const badges = tarjanBadges(discOf, lowOf);
                const names = (s.nodes ?? []).slice(0, 4).map(who).join(', ');
                const extra = (s.nodes ?? []).length > 4 ? ` and ${(s.nodes ?? []).length - 4} more` : '';
                steps.push({
                    text: `Strongly connected component ${idx + 1} closes with ${plural((s.nodes ?? []).length, 'node')}: ${names}${extra}.`,
                    focus: (s.nodes ?? []).slice(0, 12),
                    mark: { nodes, edges, badges, dim: true },
                    legend: tarjanStepLegend
                });
            }
            continue;
        }

        if (algo === 'bipartite') {
            if (s.kind === 'color') {
                sideOf.set(s.node, s.side);
                if (s.via !== undefined) treeEdge.set(s.node, s.via);
                const nodes = new Map([...sideOf].map(([n, side]) => [n, side === 0 ? 'g0' : 'g1']));
                const badges = new Map([...sideOf].map(([n, side]) => [n, side === 0 ? 'L' : 'R']));
                const edges = new Map([...treeEdge.values()].map((e) => [e, 'wait']));
                if (s.via !== undefined) edges.set(s.via, 'try');
                const sideName = s.side === 0 ? 'Left' : 'Right';
                steps.push({
                    text: `Place ${who(s.node)} on the ${sideName} side${s.via !== undefined ? ` across ${graph.edges[s.via]?.type ?? 'relationship'}` : ' as a component start'}.`,
                    focus: [s.node],
                    mark: { nodes, edges, badges, dim: true },
                    legend: { kind: 'bipartite', items: [{ state: 'g0', label: 'Left side (L)' }, { state: 'g1', label: 'Right side (R)' }] }
                });
            } else if (s.kind === 'conflict') {
                const cEdges = cycleEdges(graph, s.cycle ?? [], s.edge, treeEdge, trace.meta);
                const nodes = new Map((s.cycle ?? []).map((n) => [n, 'no']));
                const edges = new Map(cEdges.map((e) => [e, 'no']));
                const badges = new Map((s.cycle ?? []).map((n, k) => [n, String(k + 1)]));
                const names = (s.cycle ?? []).slice(0, 5).map(who).join(' - ');
                steps.push({
                    text: `Conflict on ${edgeText(s.edge)}: both ends share a side, giving an odd cycle of ${(s.cycle ?? []).length} nodes (${names}).`,
                    focus: s.cycle ?? [],
                    mark: { nodes, edges, badges, dim: true },
                    legend: { kind: 'bipartite', items: [{ state: 'no', label: `Odd cycle (${(s.cycle ?? []).length} nodes)` }] }
                });
            } else if (s.kind === 'mark') {
                for (const n of s.nodes ?? []) sideOf.set(n, s.group ?? 0);
                const nodes = new Map([...sideOf].map(([n, side]) => [n, side === 0 ? 'g0' : 'g1']));
                const badges = new Map([...sideOf].map(([n, side]) => [n, side === 0 ? 'L' : 'R']));
                const sideName = s.group === 0 ? 'Left' : 'Right';
                steps.push({
                    text: `Graph is bipartite: ${sideName} side has ${plural((s.nodes ?? []).length, 'node')}.`,
                    focus: (s.nodes ?? []).slice(0, 12),
                    mark: { nodes, edges: new Map(), badges, dim: nodes.size > 0 && nodes.size < graph.nodes.length },
                    legend: overview.legend
                });
            }
            continue;
        }

        if (algo === 'bridges' || algo === 'articulation_points') {
            if (s.kind === 'visit') {
                discOf.set(s.node, s.value);
                lowOf.set(s.node, s.secondary);
                if (s.via !== undefined) dfsEdges.add(s.via);
                const nodes = new Map([...discOf.keys()].map((n) => [n, 'wait']));
                nodes.set(s.node, 'try');
                const edges = new Map([...dfsEdges].map((e) => [e, 'wait']));
                for (const b of foundBridges) edges.set(b, 'no');
                if (s.via !== undefined && !foundBridges.has(s.via)) edges.set(s.via, 'try');
                const badges = tarjanBadges(discOf, lowOf);
                steps.push({
                    text: `Visit ${who(s.node)} (discovery ${s.value}, low-link ${s.secondary})${s.via !== undefined ? ` along ${graph.edges[s.via]?.type ?? 'relationship'}` : ''}.`,
                    focus: [s.node],
                    mark: { nodes, edges, badges, rings: new Set(foundAPs), dim: true },
                    legend: tarjanStepLegend
                });
            } else if (s.kind === 'relax') {
                const lowered = s.lowered !== false;
                lowOf.set(s.from, s.value);
                const nodes = new Map([...discOf.keys()].map((n) => [n, 'wait']));
                nodes.set(s.from, 'try');
                nodes.set(s.to, lowered ? 'path' : 'keep');
                const edges = new Map([...dfsEdges].map((e) => [e, 'wait']));
                for (const b of foundBridges) edges.set(b, 'no');
                edges.set(s.edge, lowered ? 'path' : 'keep');
                const badges = tarjanBadges(discOf, lowOf);
                steps.push({
                    text: lowered
                        ? `Alternate route from ${who(s.from)} to ${who(s.to)} lowers ${who(s.from)}'s low-link to ${s.value} (cycle bypass found).`
                        : tarjanNoChangeText(s),
                    focus: [s.from, s.to],
                    mark: { nodes, edges, badges, rings: new Set(foundAPs), dim: true },
                    legend: tarjanStepLegend
                });
            } else if (s.kind === 'return') {
                const prevLow = lowOf.get(s.parent);
                lowOf.set(s.parent, s.parentLow);
                const lowVerb = prevLow !== undefined && s.parentLow !== prevLow ? 'becomes' : 'stays';
                const pName = who(s.parent);
                const cName = who(s.child);
                const next = trace.steps[stepIdx + 1];

                // Fold an immediately following bridge or cut-node mark into this return step
                // so the verdict and visual highlight appear together without a duplicate step.
                let isBridgeReturn = false;
                if (s.verdict === 'bridge') {
                    foundBridges.add(s.edge);
                    isBridgeReturn = true;
                    if (next && next.kind === 'mark' && next.tag === 'bridge' && (next.edges ?? []).includes(s.edge)) {
                        for (const e of next.edges ?? []) foundBridges.add(e);
                        stepIdx++;
                    }
                } else if (s.verdict === 'articulation') {
                    foundAPs.add(s.parent);
                    if (next && next.kind === 'mark' && next.tag === 'articulation' && (next.nodes ?? []).includes(s.parent)) {
                        for (const n of next.nodes ?? []) foundAPs.add(n);
                        stepIdx++;
                    }
                } else if (s.verdict === 'root_child') {
                    const kids = s.rootChildren ?? 1;
                    if (kids >= 2) foundAPs.add(s.parent);
                    if (next && next.kind === 'mark' && next.tag === 'articulation' && (next.nodes ?? []).includes(s.parent)) {
                        for (const n of next.nodes ?? []) foundAPs.add(n);
                        stepIdx++;
                    }
                }

                const nodes = new Map([...discOf.keys()].map((n) => [n, 'wait']));
                nodes.set(s.child, 'ret');
                nodes.set(s.parent, 'try');
                const edges = new Map([...dfsEdges].map((e) => [e, 'wait']));
                for (const b of foundBridges) edges.set(b, 'no');
                if (!isBridgeReturn) edges.set(s.edge, 'ret');
                const badges = tarjanBadges(discOf, lowOf);

                let text;
                if (s.verdict === 'bridge') {
                    text = `Back at ${pName} from ${cName}: ${cName}'s low-link ${s.childLow} is greater than ${pName}'s discovery ${s.parentDisc}, so ${pName}-${cName} is a bridge; removing ${pName}-${cName} splits its component in two.`;
                } else if (s.verdict === 'not_bridge') {
                    text = `Back at ${pName} from ${cName}: ${cName}'s low-link ${s.childLow} is not greater than ${pName}'s discovery ${s.parentDisc}, so ${pName}-${cName} is not a bridge; ${pName}'s low-link ${lowVerb} ${s.parentLow}.`;
                } else if (s.verdict === 'articulation') {
                    text = `Back at ${pName} from ${cName}: ${cName}'s low-link ${s.childLow} is greater than or equal to ${pName}'s discovery ${s.parentDisc}, so ${pName} is a cut node; removing ${pName} splits its component.`;
                } else if (s.verdict === 'already_articulation') {
                    text = `Back at ${pName} from ${cName}: ${cName}'s low-link ${s.childLow} is greater than or equal to ${pName}'s discovery ${s.parentDisc}, and ${pName} is already a cut node.`;
                } else if (s.verdict === 'not_articulation') {
                    text = `Back at ${pName} from ${cName}: ${cName}'s low-link ${s.childLow} is less than ${pName}'s discovery ${s.parentDisc}, so this branch does not make ${pName} a cut node; ${pName}'s low-link ${lowVerb} ${s.parentLow}.`;
                } else if (s.verdict === 'root_child') {
                    const kids = s.rootChildren ?? 1;
                    const kidText = plural(kids, 'DFS child', 'DFS children');
                    if (kids < 2) {
                        text = `Back at ${pName} from ${cName}: the start node ${pName} now has ${kidText}; it is a cut node only with 2 or more.`;
                    } else if (kids === 2) {
                        text = `Back at ${pName} from ${cName}: the start node ${pName} now has ${kidText}, so ${pName} is a cut node; removing ${pName} splits its component.`;
                    } else {
                        text = `Back at ${pName} from ${cName}: the start node ${pName} now has ${kidText}, and ${pName} is already a cut node.`;
                    }
                } else {
                    text = `Back at ${pName} from ${cName}: ${pName}'s low-link ${lowVerb} ${s.parentLow}.`;
                }
                steps.push({
                    text,
                    focus: [s.parent, s.child],
                    mark: { nodes, edges, badges, rings: new Set(foundAPs), dim: true },
                    legend: tarjanStepLegend
                });
            } else if (s.kind === 'mark' && s.tag === 'bridge') {
                for (const e of s.edges ?? []) foundBridges.add(e);
                const nodes = new Map([...discOf.keys()].map((n) => [n, 'wait']));
                for (const n of s.nodes ?? []) nodes.set(n, 'try');
                const edges = new Map([...dfsEdges].map((e) => [e, 'wait']));
                for (const b of foundBridges) edges.set(b, 'no');
                const badges = tarjanBadges(discOf, lowOf);
                steps.push({
                    text: `Bridge found: removing ${edgePair((s.edges ?? [])[0])} splits its component in two.`,
                    focus: s.nodes ?? [],
                    mark: { nodes, edges, badges, rings: new Set(foundAPs), dim: true },
                    legend: tarjanStepLegend
                });
            } else if (s.kind === 'mark' && s.tag === 'articulation') {
                for (const n of s.nodes ?? []) foundAPs.add(n);
                const nodes = new Map([...discOf.keys()].map((n) => [n, 'wait']));
                const edges = new Map([...dfsEdges].map((e) => [e, 'wait']));
                const badges = tarjanBadges(discOf, lowOf);
                steps.push({
                    text: `Cut node found: removing ${who((s.nodes ?? [])[0])} splits its component.`,
                    focus: s.nodes ?? [],
                    mark: { nodes, edges, badges, rings: new Set(foundAPs), dim: true },
                    legend: tarjanStepLegend
                });
            }
            continue;
        }

        if (algo === 'stoer_wagner') {
            if (s.kind === 'contract') {
                phase++;
                const hasOrder = !s.orderOmitted
                    && Array.isArray(s.order)
                    && s.order.length > 0
                    && Array.isArray(s.weights)
                    && s.weights.length === s.order.length;
                const inSet = new Set();
                const orderBadges = new Map();
                const orderParts = [];

                if (hasOrder) {
                    const phaseTotal = s.order.length;
                    for (let k = 0; k < phaseTotal; k++) {
                        const rep = s.order[k];
                        const members = [...getGroup(rep)];
                        const memberSet = new Set(members);
                        const gLabel = groupName(members);
                        for (const n of members) orderBadges.set(n, String(k + 1));
                        orderParts.push(k === 0 ? `${gLabel} (start)` : `${gLabel} (${fmtNum(s.weights[k])})`);

                        if (showAdditions) {
                            const nodes = new Map();
                            for (const n of inSet) nodes.set(n, 'wait');
                            for (const n of members) nodes.set(n, 'try');
                            const edges = new Map();
                            if (k > 0) {
                                for (const eId of scopeEdges) {
                                    const e = graph.edges[eId];
                                    if ((memberSet.has(e.from) && inSet.has(e.to)) || (memberSet.has(e.to) && inSet.has(e.from))) {
                                        edges.set(eId, 'try');
                                    }
                                }
                            }
                            const text = k === 0
                                ? `Phase ${phase} (1 of ${phaseTotal}): start the set with ${gLabel}.`
                                : `Phase ${phase} (${k + 1} of ${phaseTotal}): add ${gLabel}; its links to the set so far weigh ${fmtNum(s.weights[k])}, and no remaining group has more.`;
                            steps.push({
                                text,
                                focus: members.slice(0, 12),
                                mark: { nodes, edges, badges: new Map(orderBadges), dim: true },
                                legend: swAddLegend
                            });
                        }
                        for (const n of members) inSet.add(n);
                    }
                }

                const mergedMembers = [...getGroup(s.merged)];
                const intoSet = getGroup(s.into);
                const intoMembers = [...intoSet];
                const mergedSet = new Set(mergedMembers);
                const xLabel = groupName(mergedMembers);
                const yLabel = groupName(intoMembers);

                const nodes = new Map();
                if (hasOrder) for (const n of inSet) nodes.set(n, 'wait');
                for (const n of intoMembers) nodes.set(n, 'g0');
                for (const n of mergedMembers) nodes.set(n, s.best ? 'path' : 'try');

                const edges = new Map();
                for (const eId of scopeEdges) {
                    const e = graph.edges[eId];
                    if (mergedSet.has(e.from) !== mergedSet.has(e.to)) edges.set(eId, 'no');
                }

                const explain = `The last group added is ${xLabel}; its links to everything else weigh ${fmtNum(s.cutWeight)}, which is this phase's cut${s.best ? ' (new best minimum cut)' : ''}. ${xLabel} and ${yLabel} were the last two added, and no cut that separates them weighs less than ${fmtNum(s.cutWeight)}, so they merge.`;
                const text = !hasOrder
                    ? `Phase ${phase}: addition order was left out for this phase. ${explain}`
                    : showAdditions
                        ? `Phase ${phase}: ${explain}`
                        : `Phase ${phase}: order ${orderParts.join(', ')}. ${explain}`;

                const contractLegend = {
                    kind: 'stoer_wagner',
                    items: [
                        { state: s.best ? 'path' : 'try', label: s.best ? 'Last added (new best cut)' : 'Last added (merges)' },
                        { state: 'g0', label: 'Second-to-last (merges)' },
                        { state: 'no', label: `Phase cut (${fmtNum(s.cutWeight)})` },
                        ...(hasOrder ? [{ badge: '1', label: 'Order added' }] : [])
                    ]
                };

                steps.push({
                    text,
                    focus: [...mergedMembers.slice(0, 6), ...intoMembers.slice(0, 6)],
                    mark: { nodes, edges, badges: hasOrder ? new Map(orderBadges) : new Map(), dim: true },
                    legend: contractLegend
                });

                for (const n of mergedMembers) intoSet.add(n);
                mergedSets.delete(s.merged);
            } else if (s.kind === 'cut') {
                const nodes = new Map();
                const badges = new Map();
                for (const n of s.sideA ?? []) { nodes.set(n, 'g0'); badges.set(n, 'A'); }
                for (const n of s.sideB ?? []) { nodes.set(n, 'g1'); badges.set(n, 'B'); }
                const edges = new Map((s.cutEdges ?? []).map((e) => [e, 'no']));
                steps.push({
                    text: `Global minimum cut has weight ${fmtNum(s.cutValue)} across ${plural((s.cutEdges ?? []).length, 'relationship')}.`,
                    focus: [...(s.sideA ?? []).slice(0, 6), ...(s.sideB ?? []).slice(0, 6)],
                    mark: { nodes, edges, badges, dim: nodes.size < graph.nodes.length },
                    legend: overview.legend,
                    cutScore: scoreAlgoCut(result, graph, s)
                });
            }
            continue;
        }

        if (algo === 'st_min_cut') {
            if (s.kind === 'augment') {
                const pathNodes = s.nodes ?? [];
                const pathEdges = s.edges ?? [];
                const undoneArr = Array.isArray(s.undone) ? s.undone : [];
                const flow = s.flow ?? 0;
                const eps = Math.abs(flow) * 1e-9;

                const nodes = new Map(pathNodes.map((n) => [n, 'path']));
                if (pathNodes.length) {
                    nodes.set(pathNodes[0], 'try');
                    nodes.set(pathNodes[pathNodes.length - 1], 'wait');
                }
                const edges = new Map();
                const undoClauses = [];
                let hasNew = false;
                let hasFullUndo = false;
                let hasPartUndo = false;

                for (let k = 0; k < pathEdges.length; k++) {
                    const edgeId = pathEdges[k];
                    const u = pathNodes[k];
                    const v = pathNodes[k + 1];
                    const rawUndone = typeof undoneArr[k] === 'number' ? undoneArr[k] : 0;
                    if (rawUndone <= eps) {
                        hasNew = true;
                        edges.set(edgeId, 'path');
                    } else if (flow - rawUndone <= eps) {
                        hasFullUndo = true;
                        edges.set(edgeId, 'undo');
                        undoClauses.push(`sends ${fmtNum(flow)} back along ${who(u)} to ${who(v)}, undoing earlier flow`);
                    } else {
                        hasPartUndo = true;
                        edges.set(edgeId, 'undo-mix');
                        undoClauses.push(`sends ${fmtNum(rawUndone)} back along ${who(u)} to ${who(v)}, undoing earlier flow, and sends ${fmtNum(flow - rawUndone)} new flow`);
                    }
                }

                const route = pathNodes.map(who).join(' -> ');
                const baseText = `Push flow ${fmtNum(s.flow)} along ${route} (total flow now ${fmtNum(s.totalFlow)}).`;
                const text = undoClauses.length
                    ? `${baseText} Takes flow back: ${undoClauses.join('; ')}${hasNew ? '; other links on the path carry new flow' : ''}.`
                    : baseText;
                const stepLegend = {
                    kind: 'augment',
                    items: [
                        { state: 'try', label: 'Source' },
                        { state: 'wait', label: 'Target' },
                        ...(hasNew || !undoClauses.length ? [{ line: 'flow', label: 'New flow' }] : []),
                        ...(hasFullUndo ? [{ line: 'undo', label: 'Undoing earlier flow (dashed)' }] : []),
                        ...(hasPartUndo ? [{ line: 'undo-mix', label: 'Partly undoing, partly new (dash-dot)' }] : []),
                        tracker.legend
                    ]
                };
                tracker.push(s);
                steps.push({
                    text,
                    focus: pathNodes,
                    mark: { nodes, edges, labels: tracker.labels(), dim: true },
                    legend: stepLegend
                });
            } else if (s.kind === 'search') {
                searchReached.add(s.node);
                const built = buildCutSearchStep(s, searchReached, {
                    who,
                    labels: tracker.labels(),
                    flowLegend: tracker.legend,
                    isFirst: searchCount === 0
                });
                searchCount++;
                for (const n of built.newlyReached) searchReached.add(n);
                steps.push({
                    text: built.text,
                    focus: built.focus,
                    mark: built.mark,
                    legend: built.legend
                });
            } else if (s.kind === 'cut') {
                const nodes = new Map();
                const badges = new Map();
                for (const n of s.sideA ?? []) { nodes.set(n, 'g0'); badges.set(n, 'S'); }
                for (const n of s.sideB ?? []) { nodes.set(n, 'g1'); badges.set(n, 'T'); }
                const edges = new Map((s.cutEdges ?? []).map((e) => [e, 'no']));
                const cutCount = (s.cutEdges ?? []).length;
                const cutText = cutCount === 0 && (s.cutValue ?? 0) === 0
                    ? 'The search is done. No link crosses from the reached side to the rest, so max flow and minimum cut are 0 across 0 cut relationships.'
                    : `The search is done. Every link from the reached side to the rest is full, and their capacities add up to the max flow: minimum cut ${fmtNum(s.cutValue)} across ${plural(cutCount, 'cut relationship')}.`;
                steps.push({
                    text: cutText,
                    focus: [...(s.sideA ?? []).slice(0, 6), ...(s.sideB ?? []).slice(0, 6)],
                    mark: { nodes, edges, badges, labels: tracker.labels(), dim: nodes.size < graph.nodes.length },
                    legend: overview.legend,
                    cutScore: scoreAlgoCut(result, graph, s)
                });
            }
            continue;
        }

        if (algo === 'pagerank') {
            if (s.kind === 'iteration') {
                const pr = pageRankMark(trace.nodes ?? [], s.scores ?? []);
                let bestIdx = 0;
                for (let k = 1; k < (s.scores ?? []).length; k++) if (s.scores[k] > s.scores[bestIdx]) bestIdx = k;
                const topNode = (trace.nodes ?? [])[bestIdx];
                const topScore = (s.scores ?? [])[bestIdx];
                const topText = topNode !== undefined ? ` Top: ${who(topNode)} (${fmtScore(topScore)}).` : '';
                steps.push({
                    text: `Iteration ${s.iter}: largest rank change ${fmtNum(s.delta)}.${topText}`,
                    focus: topNode !== undefined ? [topNode] : [],
                    mark: pr.mark,
                    legend: pr.legend
                });
            }
            continue;
        }

        if (algo === 'dijkstra' || algo === 'dijkstra_all' || algo === 'bfs' || algo === 'bfs_all') {
            const weighted = algo === 'dijkstra' || algo === 'dijkstra_all';
            if (s.kind === 'start') {
                settled.set(s.node, 0);
                steps.push({
                    text: `Start ${weighted ? 'Dijkstra' : 'BFS'} at ${who(s.node)} with ${weighted ? 'cost 0' : '0 hops'}.`,
                    focus: [s.node],
                    mark: { nodes: new Map([[s.node, 'try']]), edges: new Map(), badges: new Map([[s.node, '0']]), dim: true },
                    legend: overview.legend
                });
            } else if (s.kind === 'relax') {
                tentative.set(s.to, s.value);
                const nodes = new Map([...tentative.keys()].map((n) => [n, 'wait']));
                for (const n of settled.keys()) nodes.set(n, 'path');
                nodes.set(s.from, 'path');
                nodes.set(s.to, 'try');
                const edges = new Map([...treeEdge.values()].map((e) => [e, 'path']));
                edges.set(s.edge, 'try');
                const badges = new Map([...tentative, ...settled].map(([n, v]) => [n, fmtNum(v)]));
                steps.push({
                    text: `From ${who(s.from)}, relax ${graph.edges[s.edge]?.type ?? 'relationship'} to ${who(s.to)} for tentative cost ${fmtNum(s.value)}.`,
                    focus: [s.from, s.to],
                    mark: { nodes, edges, badges, dim: true },
                    legend: overview.legend
                });
            } else if (s.kind === 'visit') {
                settled.set(s.node, s.value ?? 0);
                tentative.delete(s.node);
                if (s.via !== undefined) treeEdge.set(s.node, s.via);
                const nodes = new Map([...tentative.keys()].map((n) => [n, 'wait']));
                for (const n of settled.keys()) nodes.set(n, 'path');
                nodes.set(s.node, 'try');
                const edges = new Map([...treeEdge.values()].map((e) => [e, 'path']));
                if (s.via !== undefined) edges.set(s.via, 'try');
                const badges = new Map([...tentative, ...settled].map(([n, v]) => [n, fmtNum(v)]));
                const unit = weighted ? `cost ${fmtNum(s.value)}` : plural(s.value ?? 0, 'hop');
                steps.push({
                    text: `${weighted ? 'Settle' : 'Reach'} ${who(s.node)} at ${unit}${s.via !== undefined ? ` via ${graph.edges[s.via]?.type ?? 'relationship'}` : ''}.`,
                    focus: [s.node],
                    mark: { nodes, edges, badges, dim: true },
                    legend: overview.legend
                });
            } else if (s.kind === 'path') {
                const nodes = new Map((s.nodes ?? []).map((n) => [n, 'path']));
                const edges = new Map((s.edges ?? []).map((e) => [e, 'path']));
                const badges = new Map();
                (s.nodes ?? []).forEach((n, k) => badges.set(n, settled.has(n) ? fmtNum(settled.get(n)) : String(k)));
                const route = (s.nodes ?? []).map(who).join(' -> ');
                steps.push({
                    text: `Shortest path found (${weighted ? `cost ${fmtNum(s.cost)}` : plural(s.cost ?? 0, 'hop')}): ${route}.`,
                    focus: s.nodes ?? [],
                    mark: { nodes, edges, badges, dim: true },
                    legend: overview.legend
                });
            }
        }
    }

    const recordedSteps = steps.length;
    const cut = Boolean(trace.cut);
    if (cut) {
        const last = steps[steps.length - 1];
        // Hold the last recorded step's marks so values past the trace limit never appear.
        steps.push({
            cutNotice: true,
            text: `Step-through stopped at the ${trace.steps.length.toLocaleString('en-US')}-event trace limit; the result table is complete. Press Start to view the full result.`,
            focus: last?.focus ?? [],
            mark: last?.mark ?? { nodes: new Map(), edges: new Map(), badges: new Map(), dim: false },
            legend: last?.legend ?? null
        });
    }

    const cutIntro = algo === 'articulation_points'
        ? ' A cut node (also called an articulation point) is a node whose removal splits its component.'
        : '';
    const openingText = recordedSteps
        ? cut
            ? `${trace.meta.summary}.${cutIntro} Showing the complete result; press Step or Play to watch the first ${plural(recordedSteps, 'step')} before the trace limit.`
            : `${trace.meta.summary}.${cutIntro} Showing the result; press Step or Play to watch all ${plural(recordedSteps, 'step')}.`
        : `${trace.meta.summary}.${cutIntro}`;

    const orientation = trace.meta?.orientation ?? null;
    const orientedSteps = steps.map((step) => ({
        ...step,
        mark: withOrientationMark(step.mark, orientation),
        legend: withOrientationLegend(step.legend, orientation)
    }));

    const cutScore = scoreAlgoCut(result, graph);
    return {
        meta: trace.meta,
        cut,
        recordedSteps,
        cutScore,
        opening: { text: openingText, mark: overview.mark, legend: overview.legend, cutScore },
        steps: orientedSteps
    };
}

/** Highlight a single clicked row of an algorithm result table on the drawing. */
export function pickAlgoRow(result, rowIndex, graph, name) {
    const picked = pickAlgoRowCore(result, rowIndex, graph, name);
    if (!picked) return null;
    const orientation = result.trace?.meta?.orientation ?? null;
    return {
        ...picked,
        mark: withOrientationMark(picked.mark, orientation),
        ...(picked.legend ? { legend: withOrientationLegend(picked.legend, orientation) } : {})
    };
}

function pickAlgoRowCore(result, rowIndex, graph, name) {
    const row = result.rows[rowIndex];
    if (!row) return null;
    const who = (i) => (graph.nodes[i] ? name(graph.nodes[i]) : `#${i}`);
    const byCol = Object.fromEntries(result.columns.map((c, i) => [c, row[i]]));
    const algo = result.trace?.meta?.algorithm;

    // Shortest path row: nodeIds + costs.
    if (Array.isArray(byCol.nodeIds)) {
        const ids = byCol.nodeIds.filter((v) => v && typeof v === 'object' && 'node' in v).map((v) => v.node);
        const costs = Array.isArray(byCol.costs) ? byCol.costs : [];
        const rawPath = result.paths?.[rowIndex]?.[0] ?? [];
        const edgeIds = rawPath.length === ids.length * 2 - 1 ? rawPath.slice(ids.length)
            : ids.slice(0, -1).map((u, k) => findEdgeBetween(graph, u, ids[k + 1])).filter((e) => e !== null);
        const badges = new Map(ids.map((n, k) => [n, costs[k] !== undefined ? fmtNum(costs[k]) : String(k)]));
        return {
            focus: ids,
            mark: { nodes: new Map(ids.map((n) => [n, 'path'])), edges: new Map(edgeIds.map((e) => [e, 'path'])), badges, dim: true },
            text: `${ids.map(who).join(' -> ')} (total cost ${fmtNum(byCol.totalCost)})`
        };
    }

    // Min cut row (Stoer-Wagner or s-t).
    if (Array.isArray(byCol.cutEdges)) {
        const overview = buildAlgoOverview(result, graph, name);
        return {
            focus: [...(overview.mark.nodes?.keys() ?? [])].slice(0, 20),
            mark: overview.mark,
            legend: overview.legend,
            text: `Cut value ${fmtNum(byCol.cutValue)} across ${plural(byCol.cutEdges.length, 'relationship')}.`
        };
    }

    // Bipartite summary row.
    if ('isBipartite' in byCol) {
        const overview = buildAlgoOverview(result, graph, name);
        const text = byCol.isBipartite
            ? `Bipartite: ${plural((byCol.left ?? []).length, 'node')} on Left, ${plural((byCol.right ?? []).length, 'node')} on Right.`
            : `Not bipartite: odd cycle of ${(byCol.oddCycle ?? []).length} nodes (${(byCol.oddCycle ?? []).map((v) => who(v.node)).join(' - ')}).`;
        return { focus: [...(overview.mark.nodes?.keys() ?? [])].slice(0, 20), mark: overview.mark, legend: overview.legend, text };
    }

    // Bridges row.
    if (byCol.relationshipId && typeof byCol.relationshipId === 'object' && 'rel' in byCol.relationshipId) {
        const relId = byCol.relationshipId.rel;
        const e = graph.edges[relId];
        return {
            focus: e ? [e.from, e.to] : [],
            mark: { nodes: e ? new Map([[e.from, 'try'], [e.to, 'try']]) : new Map(), edges: new Map([[relId, 'no']]), dim: true },
            text: e ? `Bridge: ${who(e.from)} ${e.type} ${who(e.to)}` : `Bridge #${relId}`
        };
    }

    // WCC / SCC component row: highlight the whole component and focus this node.
    if ((algo === 'wcc' || algo === 'scc') && byCol.nodeId?.node !== undefined && byCol.componentId !== undefined) {
        const targetComp = byCol.componentId;
        const members = [];
        const nodeCol = result.columns.indexOf('nodeId');
        const compCol = result.columns.indexOf('componentId');
        for (const r of result.rows) {
            if (r[compCol] === targetComp && r[nodeCol]?.node !== undefined) members.push(r[nodeCol].node);
        }
        const nodes = new Map(members.map((n) => [n, 'g0']));
        nodes.set(byCol.nodeId.node, 'try');
        const memberSet = new Set(members);
        const edges = new Map();
        graph.edges.forEach((e, i) => { if (memberSet.has(e.from) && memberSet.has(e.to)) edges.set(i, 'g0'); });
        return {
            focus: [byCol.nodeId.node],
            mark: { nodes, edges, dim: true },
            text: `${who(byCol.nodeId.node)} is in component ${targetComp} (${plural(members.length, 'node')}).`
        };
    }

    // PageRank row: keep PageRank scaling and highlight the selected node.
    if (algo === 'pagerank' && byCol.nodeId?.node !== undefined) {
        const overview = buildAlgoOverview(result, graph, name);
        const nodes = new Map(overview.mark.nodes ?? []);
        nodes.set(byCol.nodeId.node, 'try');
        return {
            focus: [byCol.nodeId.node],
            mark: { ...overview.mark, nodes },
            legend: overview.legend,
            text: `${who(byCol.nodeId.node)}: PageRank score ${fmtNum(byCol.score)}.`
        };
    }

    // Generic fallback: highlight any node or relationship values present in the row.
    const nodes = new Map();
    const edges = new Map();
    const collect = (v) => {
        if (Array.isArray(v)) v.forEach(collect);
        else if (v && typeof v === 'object') {
            if ('node' in v) nodes.set(v.node, algo === 'articulation_points' ? 'no' : 'path');
            if ('rel' in v) edges.set(v.rel, 'path');
        }
    };
    row.forEach(collect);
    const focus = [...nodes.keys()];
    return {
        focus,
        mark: {
            nodes,
            edges,
            rings: algo === 'articulation_points' ? new Set(focus) : null,
            dim: nodes.size > 0 || edges.size > 0
        },
        text: focus.length ? focus.map(who).join(', ') : ''
    };
}
