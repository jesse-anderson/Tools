// Builds exact, plain-English teaching lessons from Graph Coloring traces (Greedy, DSATUR, CP, SAT).
// Every node color, neighbor color list, saturation degree, and k-test outcome comes from the model and trace.

import { createLessonTimeline, formatList } from './lesson.js';

export const COLORING_PALETTE = [
    { name: 'blue', fill: '#0369a1', text: '#ffffff' },
    { name: 'amber', fill: '#b45309', text: '#ffffff' },
    { name: 'green', fill: '#15803d', text: '#ffffff' },
    { name: 'red', fill: '#b91c1c', text: '#ffffff' },
    { name: 'purple', fill: '#6d28d9', text: '#ffffff' },
    { name: 'teal', fill: '#0f766e', text: '#ffffff' },
    { name: 'pink', fill: '#be185d', text: '#ffffff' },
    { name: 'indigo', fill: '#4338ca', text: '#ffffff' }
];

export function colorInfo(colorIdx) {
    if (colorIdx === null || colorIdx === undefined || colorIdx < 0) {
        return { name: 'uncolored', fill: 'var(--cl-surface-alt)', text: 'var(--cl-svg-label)' };
    }
    const base = COLORING_PALETTE[colorIdx % COLORING_PALETTE.length];
    const name = colorIdx < COLORING_PALETTE.length ? base.name : `color ${colorIdx + 1}`;
    return { name, fill: base.fill, text: base.text };
}

export function colorName(colorIdx) {
    return colorInfo(colorIdx).name;
}

function buildAdjacency(numNodes, edges) {
    const adj = Array.from({ length: numNodes }, () => []);
    for (const [u, v] of edges || []) {
        if (u >= 0 && u < numNodes && v >= 0 && v < numNodes) {
            adj[u].push(v);
            adj[v].push(u);
        }
    }
    for (const list of adj) list.sort((a, b) => a - b);
    return adj;
}

function parseExactKOutcome(note, method) {
    const text = String(note || '');
    const isInfeasible = /infeasible/i.test(text);
    const isOptimal = /optimal|feasible/i.test(text) && !isInfeasible;
    if (method === 'cp') {
        const m = /after\s+(\d+)\s+search\s+nodes?/i.exec(text);
        const nodes = m ? Number(m[1]) : null;
        return {
            outcome: isInfeasible ? 'infeasible' : (isOptimal ? 'feasible' : 'tested'),
            detail: nodes !== null ? `${nodes} CP search ${nodes === 1 ? 'node' : 'nodes'}` : text,
            nodes,
            conflicts: null,
            clauses: null
        };
    }
    const ms = /\((\d+)\s+vars?,\s*(\d+)\s+clauses?,\s*(\d+)\s+conflicts?\)/i.exec(text);
    const vars = ms ? Number(ms[1]) : null;
    const clauses = ms ? Number(ms[2]) : null;
    const conflicts = ms ? Number(ms[3]) : null;
    return {
        outcome: isInfeasible ? 'infeasible' : (isOptimal ? 'feasible' : 'tested'),
        detail: conflicts !== null ? `${conflicts} SAT ${conflicts === 1 ? 'conflict' : 'conflicts'}, ${clauses} clauses` : text,
        nodes: null,
        vars,
        clauses,
        conflicts
    };
}

function hasEdgeConflict(edges, colors) {
    for (const [u, v] of edges || []) {
        const cu = colors[u];
        const cv = colors[v];
        if (cu !== null && cu !== undefined && cu === cv) return [u, v];
    }
    return null;
}

export function buildColoringLesson(graphModel, result, { method = 'dsatur', greedyOrder = null, triangles = null } = {}) {
    if (!graphModel || !result) return null;

    const numNodes = graphModel.numNodes ?? graphModel.nodes ?? 0;
    const edges = graphModel.edges || [];
    const adj = buildAdjacency(numNodes, edges);
    const rawSteps = result.trace?.steps || [];
    const exactnessIssues = [];
    const lessonSteps = [];
    const rawToLessonIndex = new Map();

    const orderRank = new Map();
    if (Array.isArray(greedyOrder)) {
        greedyOrder.forEach((v, idx) => orderRank.set(v, idx + 1));
    }

    const pushStep = (stepObj) => {
        const idx = lessonSteps.length;
        lessonSteps.push({ index: idx, ...stepObj });
        if (Array.isArray(stepObj.rawRange) && stepObj.rawRange[0] >= 0) {
            for (let r = stepObj.rawRange[0]; r <= stepObj.rawRange[1]; r++) {
                if (!rawToLessonIndex.has(r)) rawToLessonIndex.set(r, idx);
            }
        }
        return idx;
    };

    const emptyColors = new Array(numNodes).fill(null);
    const triNote = typeof triangles === 'number' ? ` (${triangles} ${triangles === 1 ? 'triangle' : 'triangles'})` : '';
    let startSentence;
    if (method === 'dsatur') {
        startSentence = `Start: ${graphModel.name} has ${numNodes} nodes and ${edges.length} edges${triNote}, all uncolored. DSATUR picks whichever uncolored node touches the most distinct colors next, then assigns the smallest unused color.`;
    } else if (method === 'greedy') {
        startSentence = `Start: ${graphModel.name} has ${numNodes} nodes and ${edges.length} edges${triNote}, all uncolored. Greedy colors nodes in fixed order, giving each the smallest color not used by its neighbors.`;
    } else {
        const solverName = method === 'cp' ? 'CP' : 'SAT';
        startSentence = `Start: ${graphModel.name} has ${numNodes} nodes and ${edges.length} edges${triNote}. Exact ${solverName} search tests k = 1, 2, ... colors until it finds the smallest valid coloring and proves k - 1 is impossible.`;
    }

    pushStep({
        kind: 'start',
        rawKind: 'start',
        sentence: startSentence,
        rawRange: [-1, -1],
        colorsSoFar: [...emptyColors],
        activeNode: null,
        assignedColor: null,
        saturationDegree: null,
        neighborDetails: [],
        blockedColors: [],
        candidateK: null,
        kAttempts: []
    });

    let prevColors = [...emptyColors];
    const kAttempts = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};

        if (s.kind === 'assign_color') {
            const node = p.node;
            const color = p.color;
            const nextColors = Array.isArray(p.colorsSoFar) ? [...p.colorsSoFar] : [...prevColors];
            if (!Array.isArray(p.colorsSoFar) && node !== undefined) {
                nextColors[node] = color;
            }

            // Compute neighbor colors strictly from prevColors and graphModel.edges.
            const neighborDetails = (adj[node] || []).map((nb) => ({
                node: nb,
                color: prevColors[nb]
            }));
            const blockedSet = new Set(
                neighborDetails.map((d) => d.color).filter((c) => c !== null && c !== undefined)
            );
            const blockedColors = [...blockedSet].sort((a, b) => a - b);

            // Replay exactness checks against the trace payload.
            if (method === 'dsatur' && p.saturationDegree !== undefined && blockedColors.length !== p.saturationDegree) {
                exactnessIssues.push({
                    rawIndex: i,
                    kind: 'saturation_mismatch',
                    node,
                    computed: blockedColors.length,
                    traceValue: p.saturationDegree
                });
            }
            let smallestUnused = 0;
            while (blockedSet.has(smallestUnused)) smallestUnused += 1;
            if (color !== smallestUnused) {
                exactnessIssues.push({
                    rawIndex: i,
                    kind: 'color_not_smallest_unused',
                    node,
                    computed: smallestUnused,
                    traceValue: color
                });
            }
            const conflictEdge = hasEdgeConflict(edges, nextColors);
            if (conflictEdge) {
                exactnessIssues.push({ rawIndex: i, kind: 'edge_conflict', edge: conflictEdge });
            }

            const chosenName = colorName(color);
            const blockedNames = blockedColors.map(colorName);
            let sentence;

            if (method === 'dsatur') {
                const satDeg = p.saturationDegree ?? blockedColors.length;
                let maxOtherSat = -1;
                for (let u = 0; u < numNodes; u++) {
                    if (u === node || prevColors[u] !== null) continue;
                    const sSet = new Set();
                    for (const nb of adj[u]) {
                        if (prevColors[nb] !== null) sSet.add(prevColors[nb]);
                    }
                    if (sSet.size > maxOtherSat) maxOtherSat = sSet.size;
                }
                const rankPhrase = maxOtherSat > satDeg
                    ? 'selected next'
                    : (maxOtherSat === satDeg ? 'tied for the most of any uncolored node' : 'the most of any uncolored node');

                if (satDeg === 0) {
                    sentence = `Node v${node} touches 0 colors so far (${rankPhrase}), so it goes next. Smallest color not used by a neighbor: ${chosenName}.`;
                } else {
                    const colorWord = satDeg === 1 ? 'color' : 'colors';
                    sentence = `Node v${node} touches ${satDeg} different ${colorWord} already (${formatList(blockedNames)}), ${rankPhrase}, so it goes next. Smallest color not used by a neighbor: ${chosenName}.`;
                }
            } else {
                const rank = orderRank.get(node);
                const rankPrefix = rank ? `Next in fixed order (#${rank}): ` : '';
                if (blockedNames.length === 0) {
                    sentence = `${rankPrefix}node v${node} has no colored neighbors yet. Smallest available color: ${chosenName}.`;
                } else {
                    sentence = `${rankPrefix}node v${node} touches ${formatList(blockedNames)}. Smallest color not used by a neighbor: ${chosenName}.`;
                }
            }

            const prevUsed = new Set(prevColors.filter((c) => c !== null && c !== undefined));
            const opensNewColor = !prevUsed.has(color);

            pushStep({
                kind: 'color',
                rawKind: 'assign_color',
                sentence,
                rawRange: [i, i],
                colorsSoFar: [...nextColors],
                activeNode: node,
                assignedColor: color,
                opensNewColor,
                saturationDegree: p.saturationDegree ?? blockedColors.length,
                neighborDetails,
                blockedColors,
                candidateK: null,
                kAttempts: []
            });
            prevColors = nextColors;
            continue;
        }

        if (s.kind === 'try_k') {
            const k = p.candidateK;
            const parsed = parseExactKOutcome(s.note, method);
            const solverName = method === 'cp' ? 'CP' : 'SAT';
            kAttempts.push({ k, outcome: parsed.outcome, detail: parsed.detail });

            let sentence;
            if (parsed.outcome === 'infeasible') {
                if (method === 'cp' && parsed.nodes !== null) {
                    sentence = `Try k = ${k} ${k === 1 ? 'color' : 'colors'} with CP: failed, because no valid ${k}-coloring exists (CP exhausted ${parsed.nodes} search ${parsed.nodes === 1 ? 'node' : 'nodes'}).`;
                } else if (method === 'sat' && parsed.conflicts !== null) {
                    sentence = `Try k = ${k} ${k === 1 ? 'color' : 'colors'} with SAT: failed, because no valid ${k}-coloring exists (SAT hit ${parsed.conflicts} ${parsed.conflicts === 1 ? 'conflict' : 'conflicts'} across ${parsed.clauses} clauses).`;
                } else {
                    sentence = `Try k = ${k} ${k === 1 ? 'color' : 'colors'} with ${solverName}: infeasible, so ${k} ${k === 1 ? 'color is' : 'colors are'} not enough.`;
                }
            } else {
                const effort = method === 'cp' && parsed.nodes !== null
                    ? ` after ${parsed.nodes} search ${parsed.nodes === 1 ? 'node' : 'nodes'}`
                    : (method === 'sat' && parsed.conflicts !== null
                        ? ` (${parsed.conflicts} ${parsed.conflicts === 1 ? 'conflict' : 'conflicts'} across ${parsed.clauses} clauses)`
                        : '');
                const proofTail = k > 1 ? ` Since k = ${k - 1} failed, ${k} is the smallest possible count.` : '';
                sentence = `Try k = ${k} ${k === 1 ? 'color' : 'colors'} with ${solverName}: found a valid ${k}-coloring${effort}.${proofTail}`;
            }

            pushStep({
                kind: parsed.outcome === 'infeasible' ? 'conflict' : 'try_k',
                rawKind: 'try_k',
                sentence,
                rawRange: [i, i],
                colorsSoFar: Array.isArray(p.colorsSoFar) ? [...p.colorsSoFar] : [...prevColors],
                activeNode: null,
                assignedColor: null,
                saturationDegree: null,
                neighborDetails: [],
                blockedColors: [],
                candidateK: k,
                kOutcome: parsed.outcome,
                kAttempts: kAttempts.map((a) => ({ ...a }))
            });
            prevColors = Array.isArray(p.colorsSoFar) ? [...p.colorsSoFar] : prevColors;
            continue;
        }

        if (s.kind === 'solution') {
            const finalColors = Array.isArray(p.colorsSoFar) ? [...p.colorsSoFar] : [...prevColors];
            const conflictEdge = hasEdgeConflict(edges, finalColors);
            if (conflictEdge) {
                exactnessIssues.push({ rawIndex: i, kind: 'solution_edge_conflict', edge: conflictEdge });
            }
            const used = [...new Set(finalColors.filter((c) => c !== null && c !== undefined))].sort((a, b) => a - b);
            const k = p.candidateK ?? used.length;
            const solverName = method === 'cp' ? 'CP' : 'SAT';
            const usedNames = used.map(colorName);
            const proofPart = k > 1 ? ` and proved k = ${k - 1} is impossible` : '';
            pushStep({
                kind: 'solution',
                rawKind: 'solution',
                sentence: `Solved! ${solverName} colored all ${numNodes} nodes using ${k} ${k === 1 ? 'color' : 'colors'} (${formatList(usedNames)})${proofPart}.`,
                rawRange: [i, i],
                colorsSoFar: finalColors,
                activeNode: null,
                assignedColor: null,
                saturationDegree: null,
                neighborDetails: [],
                blockedColors: [],
                candidateK: k,
                kAttempts: kAttempts.map((a) => ({ ...a })),
                isSolution: true
            });
            prevColors = finalColors;
            continue;
        }
    }

    const lastStep = lessonSteps[lessonSteps.length - 1];
    if (result.trace?.truncated) {
        if (!lastStep || lastStep.kind !== 'solution') {
            pushStep({
                kind: 'truncated',
                rawKind: 'truncated',
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. Earlier steps show only the recorded portion of the coloring.`,
                rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
                counterRawIndex: Math.max(0, rawSteps.length - 1),
                colorsSoFar: [...prevColors],
                activeNode: null,
                assignedColor: null,
                saturationDegree: null,
                neighborDetails: [],
                blockedColors: [],
                candidateK: lastStep?.candidateK ?? null,
                kAttempts: kAttempts.map((a) => ({ ...a }))
            });
        }
    } else if ((method === 'greedy' || method === 'dsatur') && prevColors.every((c) => c !== null && c !== undefined)) {
        const used = [...new Set(prevColors)].sort((a, b) => a - b);
        const usedNames = used.map(colorName);
        const methodLabel = method === 'dsatur' ? 'DSATUR' : 'Greedy';
        pushStep({
            kind: 'solution',
            rawKind: 'complete',
            sentence: `Done: ${methodLabel} colored all ${numNodes} nodes using ${used.length} ${used.length === 1 ? 'color' : 'colors'} (${formatList(usedNames)}). This is a valid upper bound; run CP or SAT to prove whether fewer colors exist.`,
            rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
            counterRawIndex: Math.max(0, rawSteps.length - 1),
            colorsSoFar: [...prevColors],
            activeNode: null,
            assignedColor: null,
            saturationDegree: null,
            neighborDetails: [],
            blockedColors: [],
            candidateK: used.length,
            kAttempts: [],
            isSolution: true
        });
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'coloring';
    timeline.method = method;
    timeline.numNodes = numNodes;
    return timeline;
}
