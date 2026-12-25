// Cut-score computation and plain-English formatting for s-t and global min cuts.
// Pure module: delegates undirected scoring to algo_viz_common/cut-score.js.

import { scoreCut } from '../algo_viz_common/cut-score.js';
import { edgesInScope, fmtNum, numericWeight } from './graph-algo-util.js';

export const NCUT_EXPLAIN = 'A low normalized cut means few links cut and neither side tiny, while a minimum cut only looks at the links.';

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
