// Cut-score computation and plain-English formatting for s-t and global min cuts.
// Pure module: delegates undirected scoring to algo_viz_common/cut-score.js.

import { scoreCut } from '../algo_viz_common/cut-score.js';
import { edgesInScope, fmtNum, numericWeight } from './graph-algo-util.js';

export const NCUT_EXPLAIN = 'A low normalized cut means few links cut and neither side tiny, while a minimum cut only looks at the links.';

const SEARCH_LIST_LIMIT = 5;

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function shortList(items, limit = SEARCH_LIST_LIMIT) {
    if (items.length === 0) return '';
    if (items.length === 1) return items[0];
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    if (items.length <= limit + 1) return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
    return `${items.slice(0, limit).join(', ')} and ${items.length - limit} more`;
}

/** True when a residual link's entire spare room comes from undoing earlier flow. */
export function isUndoOnlyLink(link) {
    const spare = link?.spare ?? 0;
    const undo = link?.undo ?? 0;
    const eps = Math.abs(spare) * 1e-9;
    return undo > eps && (spare - undo) <= eps;
}

/**
 * Build one player step for a residual search event between the last augment
 * and the cut. Uses only the trace's own link states, spare room and undo values.
 */
export function buildCutSearchStep(step, reachedSoFar, { who, labels, flowLegend = null, isFirst = false }) {
    const links = Array.isArray(step.links) ? step.links : [];
    const omitted = Boolean(step.linksOmitted);
    const reached = omitted ? [] : links.filter((l) => l.state === 'reached');
    const full = omitted ? [] : links.filter((l) => l.state === 'full');
    const seen = omitted ? [] : links.filter((l) => l.state === 'seen');
    const closed = omitted ? [] : links.filter((l) => l.state === 'closed');

    const nodes = new Map();
    for (const n of reachedSoFar) nodes.set(n, 'wait');
    nodes.set(step.node, 'try');
    const newlyReached = [];
    for (const l of reached) {
        nodes.set(l.to, 'path');
        newlyReached.push(l.to);
    }

    const edges = new Map();
    for (const l of seen) edges.set(l.edge, 'keep');
    for (const l of closed) edges.set(l.edge, 'keep');
    for (const l of full) edges.set(l.edge, 'no');
    for (const l of reached) edges.set(l.edge, isUndoOnlyLink(l) ? 'undo' : 'path');

    const hasWait = [...reachedSoFar].some((n) => n !== step.node);
    const hasReached = newlyReached.length > 0;
    const hasUndoReached = reached.some(isUndoOnlyLink);
    const hasNormalReached = reached.some((l) => !isUndoOnlyLink(l));
    const hasFull = full.length > 0;
    const hasQuiet = seen.length > 0 || closed.length > 0;

    const legend = {
        kind: 'cut-search',
        items: [
            { state: 'try', label: 'Searching now' },
            ...(hasReached ? [{ state: 'path', label: 'Reached just now' }] : []),
            ...(hasWait ? [{ state: 'wait', label: 'Reached so far' }] : []),
            ...(hasNormalReached ? [{ line: 'flow', label: 'Link with room' }] : []),
            ...(hasUndoReached ? [{ line: 'undo', label: 'Reached only by undoing (dashed)' }] : []),
            ...(hasFull ? [{ line: 'full', label: 'Full link (no room)' }] : []),
            ...(hasQuiet ? [{ line: 'quiet', label: 'Already reached or closed' }] : []),
            ...(flowLegend ? [flowLegend] : [])
        ]
    };

    const nodeName = who(step.node);
    let text;
    if (omitted) {
        text = isFirst
            ? `No more flow fits, so search from ${nodeName} along every link that still has room; whatever is reached is the source side. Its link list was omitted from the trace because this node has too many links.`
            : `Search from ${nodeName}: its link list was omitted from the trace because this node has too many links.`;
    } else {
        const parts = [];
        const reachedLabels = reached.map((l) => (
            isUndoOnlyLink(l) ? `${who(l.to)} (only by undoing ${fmtNum(l.undo)} flow)` : who(l.to)
        ));
        if (isFirst) {
            parts.push(`No more flow fits, so search from ${nodeName} along every link that still has room; whatever is reached is the source side.`);
            parts.push(reachedLabels.length ? `Reaches ${shortList(reachedLabels)}.` : 'Reaches no new nodes.');
        } else {
            parts.push(reachedLabels.length
                ? `Search from ${nodeName}: reaches ${shortList(reachedLabels)}.`
                : `Search from ${nodeName}: reaches no new nodes.`);
        }

        if (full.length > 0) {
            const fullCounts = new Map();
            for (const l of full) fullCounts.set(l.to, (fullCounts.get(l.to) ?? 0) + 1);
            const fullLabels = [...fullCounts].map(([to, c]) => (c > 1 ? `${who(to)} (${c} links)` : who(to)));
            parts.push(full.length === 1
                ? `Link to ${fullLabels[0]} is full.`
                : `Links to ${shortList(fullLabels)} are full.`);
        }

        if (seen.length > 0 && closed.length > 0) {
            parts.push(`${plural(seen.length, 'link')} to already reached ${seen.length === 1 ? 'node' : 'nodes'}; ${plural(closed.length, 'incoming link')} closed (nothing to undo).`);
        } else if (seen.length > 0) {
            parts.push(`${plural(seen.length, 'other link')} to already reached ${seen.length === 1 ? 'node' : 'nodes'}.`);
        } else if (closed.length > 0) {
            parts.push(`${plural(closed.length, 'incoming link')} closed (nothing to undo).`);
        }
        text = parts.join(' ');
    }

    return {
        text,
        focus: [step.node, ...newlyReached.slice(0, 12)],
        mark: { nodes, edges, labels, dim: true },
        legend,
        newlyReached
    };
}

function extractSides(result, stepCut) {
    if (stepCut && Array.isArray(stepCut.sideA) && Array.isArray(stepCut.sideB)) {
        return { sideA: stepCut.sideA, sideB: stepCut.sideB };
    }
    const cut = [...(result.trace?.steps ?? [])].reverse().find((s) => s.kind === 'cut');
    if (cut && Array.isArray(cut.sideA) && Array.isArray(cut.sideB)) {
        return { sideA: cut.sideA, sideB: cut.sideB };
    }
    const row = result.rows?.[0];
    if (!row || !Array.isArray(result.columns)) return null;
    const col = Object.fromEntries(result.columns.map((c, i) => [c, i]));
    const readNodes = (cell) => (Array.isArray(cell) ? cell.map((v) => v?.node).filter(Number.isInteger) : null);
    const sideA = readNodes(row[col.sideA]) ?? readNodes(row[col.sourceSide]);
    const sideB = readNodes(row[col.sideB]) ?? readNodes(row[col.targetSide]);
    return sideA && sideB ? { sideA, sideB } : null;
}

/**
 * Score a finished s-t or global minimum cut using the run's scope, direction,
 * and weights from trace.meta. Returns null for other algorithms or incomplete results.
 */
export function scoreAlgoCut(result, graph, stepCut = null) {
    const meta = result?.trace?.meta;
    if (!meta || (meta.algorithm !== 'st_min_cut' && meta.algorithm !== 'stoer_wagner')) return null;
    const sides = extractSides(result, stepCut);
    if (!sides) return null;

    const orientation = meta.orientation ?? 'UNDIRECTED';
    const directed = orientation === 'NATURAL' || orientation === 'REVERSE';
    const weighted = meta.weightMode === 'property' && Boolean(meta.weightProperty);
    const weightProp = weighted ? meta.weightProperty : null;
    const inScope = edgesInScope(graph, meta).map((i) => graph.edges[i]);
    const weightOf = (e) => (weighted ? (numericWeight(e.props?.[weightProp]) ?? 0) : 1);

    const setA = new Set(sides.sideA);
    const setB = new Set(sides.sideB);
    const labelA = meta.algorithm === 'st_min_cut' ? 'Source side' : 'Side A';
    const labelB = meta.algorithm === 'st_min_cut' ? 'Target side' : 'Side B';

    if (directed) {
        let cutLinks = 0;
        let cutWeight = 0;
        for (const e of inScope) {
            if (e.from === e.to) continue;
            const crosses = orientation === 'NATURAL'
                ? setA.has(e.from) && setB.has(e.to)
                : setA.has(e.to) && setB.has(e.from);
            if (crosses) {
                cutLinks++;
                cutWeight += weightOf(e);
            }
        }
        return {
            algorithm: meta.algorithm,
            orientation,
            directed: true,
            weighted,
            weightProperty: weightProp,
            labelA,
            labelB,
            cutLinks,
            cutWeight,
            volumeA: null,
            volumeB: null,
            ncut: null,
            formula: null
        };
    }

    const links = inScope.map((e) => [e.from, e.to, weightOf(e)]);
    const sideOf = (u) => (setA.has(u) ? true : setB.has(u) ? false : null);
    const { cutWeight, cutLinks, volumeA, volumeB, ncut } = scoreCut(links, sideOf);
    const formula = ncut !== null
        ? `${fmtNum(cutWeight)}/${fmtNum(volumeA)} + ${fmtNum(cutWeight)}/${fmtNum(volumeB)} = ${ncut.toFixed(4)}`
        : null;

    return {
        algorithm: meta.algorithm,
        orientation,
        directed: false,
        weighted,
        weightProperty: weightProp,
        labelA,
        labelB,
        cutLinks,
        cutWeight,
        volumeA,
        volumeB,
        ncut,
        formula
    };
}

/** Build display strings for a scored cut: metric items and the one-sentence explanation. */
export function formatCutScore(score) {
    if (!score) return null;
    const items = [`Links cut: ${score.cutLinks.toLocaleString('en-US')}`];
    if (score.weighted) {
        items.push(`Cut weight: ${fmtNum(score.cutWeight)} (${score.weightProperty})`);
    } else if (score.directed) {
        items.push(`Cut weight: ${fmtNum(score.cutWeight)}`);
    }

    if (score.directed) {
        items.push('Normalized cut needs links without direction. Choose "Ignoring direction" to see it.');
        return { items, explain: null };
    }
    items.push(`Volumes: ${score.labelA} ${fmtNum(score.volumeA)}, ${score.labelB} ${fmtNum(score.volumeB)}`);
    items.push(score.formula
        ? `Normalized cut: ${score.formula}`
        : 'Normalized cut: undefined (a side has no volume)');
    return { items, explain: NCUT_EXPLAIN };
}
