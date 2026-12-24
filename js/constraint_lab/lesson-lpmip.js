// Builds exact, plain-English teaching lessons from LP Simplex and MIP Branch-and-Bound traces.
// Every reduced cost, ratio test, vertex, LP bound, incumbent, and node closure comes from the trace.

import { createLessonTimeline } from './lesson.js';
import { fmtNum } from './dom.js';

export function pointFromTableau(tableau, varX = 'x', varY = 'y') {
    if (!tableau) return { x: 0, y: 0, z: 0 };
    const vals = { [varX]: 0, [varY]: 0 };
    (tableau.basis || []).forEach((bName, i) => {
        if (bName === varX || bName === varY) {
            vals[bName] = tableau.rhs?.[i] ?? 0;
        }
    });
    return { x: vals[varX], y: vals[varY], z: tableau.objectiveValue ?? 0 };
}

export function isTwoVarXYModel(model) {
    return (model?.variables || []).length === 2
        && model.variables[0].name === 'x'
        && model.variables[1].name === 'y';
}

function describeConstraintForRowVar(model, leavingName) {
    const m = /^([sea])_(\d+)$/.exec(String(leavingName || ''));
    if (!m) return null;
    const idx = Number(m[2]);
    const con = model?.constraints?.[idx];
    if (!con) return null;
    return { index: idx, name: con.name || `constraint ${idx + 1}` };
}

function formatBasisSummary(tableau) {
    if (!tableau || !Array.isArray(tableau.basis)) return '';
    return tableau.basis
        .map((b, i) => `${b} = ${fmtNum(tableau.rhs?.[i], 3)}`)
        .join(', ');
}

export function buildLpLesson(model, result) {
    if (!model || !result || result.mode !== 'lp') return null;

    const rawSteps = result.trace?.steps || [];
    const twoVar = isTwoVarXYModel(model);
    const sense = model.objective?.sense === 'minimize' ? 'minimize' : 'maximize';
    const objLabel = sense === 'minimize' ? 'Cost' : 'Objective';
    const exactnessIssues = [];
    const lessonSteps = [];
    const rawToLessonIndex = new Map();
    const visitedVertices = [];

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

    let prevTab = null;

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const tab = p.tableau || null;

        if (tab && twoVar) {
            const pt = pointFromTableau(tab);
            const lastPt = visitedVertices[visitedVertices.length - 1];
            if (!lastPt || Math.hypot(lastPt.x - pt.x, lastPt.y - pt.y) > 1e-7) {
                visitedVertices.push(pt);
            }
        }

        if (s.kind === 'phase1_init') {
            const artSum = Math.abs(tab?.objectiveValue ?? 0);
            pushStep({
                kind: 'start',
                rawKind: s.kind,
                sentence: `Start Phase I: the origin is not feasible yet, so artificial variables are added (artificial sum = ${fmtNum(artSum, 3)}). Step forward to drive them to zero.`,
                rawRange: [i, i],
                phase: p.phase ?? 1,
                pivotCount: p.pivotCount ?? 0,
                tableau: tab,
                entering: null,
                leaving: null,
                pivotRow: null,
                pivotCol: null,
                pivotSummary: null,
                vertexPath: visitedVertices.map((v) => ({ ...v }))
            });
            if (tab) prevTab = tab;
            continue;
        }

        if (s.kind === 'phase2_init') {
            const ptText = twoVar && tab
                ? `corner (${fmtNum(pointFromTableau(tab).x, 2)}, ${fmtNum(pointFromTableau(tab).y, 2)})`
                : `basic feasible corner (${formatBasisSummary(tab)})`;
            const isFirst = lessonSteps.length === 0;
            pushStep({
                kind: isFirst ? 'start' : 'narrow',
                rawKind: s.kind,
                sentence: `Start Phase II at ${ptText}; ${objLabel.toLowerCase()} is ${fmtNum(tab?.objectiveValue ?? 0, 3)}.`,
                rawRange: [i, i],
                phase: p.phase ?? 2,
                pivotCount: p.pivotCount ?? 0,
                tableau: tab,
                entering: null,
                leaving: null,
                pivotRow: null,
                pivotCol: null,
                pivotSummary: null,
                vertexPath: visitedVertices.map((v) => ({ ...v }))
            });
            if (tab) prevTab = tab;
            continue;
        }

        if (s.kind === 'pivot') {
            const entering = p.entering;
            const leaving = p.leaving;
            const pivotRow = p.pivotRow;
            const pivotCol = p.pivotCol;
            const phase = p.phase ?? 2;

            let rc = null;
            let maxRc = null;
            let ratio = null;
            let rhsVal = null;
            let coeffVal = null;

            if (prevTab && typeof pivotCol === 'number' && typeof pivotRow === 'number') {
                if (prevTab.columns?.[pivotCol] !== entering) {
                    exactnessIssues.push({ rawIndex: i, kind: 'entering_col_mismatch', expected: entering, got: prevTab.columns?.[pivotCol] });
                }
                if (prevTab.basis?.[pivotRow] !== leaving) {
                    exactnessIssues.push({ rawIndex: i, kind: 'leaving_row_mismatch', expected: leaving, got: prevTab.basis?.[pivotRow] });
                }
                rc = prevTab.reducedCosts?.[pivotCol] ?? null;
                const allRc = prevTab.reducedCosts || [];
                maxRc = allRc.length > 0 ? Math.max(...allRc) : null;
                rhsVal = prevTab.rhs?.[pivotRow] ?? null;
                coeffVal = prevTab.rows?.[pivotRow]?.[pivotCol] ?? null;
                if (coeffVal !== null && Math.abs(coeffVal) > 1e-12) {
                    ratio = rhsVal / coeffVal;
                }
                if (rc !== null && rc <= 1e-9) {
                    exactnessIssues.push({ rawIndex: i, kind: 'non_positive_reduced_cost', rc });
                }
                if (coeffVal !== null && coeffVal <= 1e-9) {
                    exactnessIssues.push({ rawIndex: i, kind: 'non_positive_pivot_entry', coeffVal });
                }
            }

            let enterPart;
            if (rc !== null && maxRc !== null && Math.abs(rc - maxRc) < 1e-9) {
                enterPart = `${entering} improves the ${phase === 1 ? 'feasibility ' : ''}objective fastest (+${fmtNum(rc, 3)} per unit), so it enters.`;
            } else if (rc !== null) {
                enterPart = `${entering} is the first variable with a positive reduced cost (+${fmtNum(rc, 3)} per unit, Bland's rule), so it enters.`;
            } else {
                enterPart = `${entering} enters the basis.`;
            }

            const conInfo = describeConstraintForRowVar(model, leaving);
            const ratioNote = ratio !== null ? ` (ratio ${fmtNum(ratio, 3)})` : '';
            const leavePart = conInfo
                ? `Constraint ${conInfo.index + 1} (${conInfo.name}) runs out first${ratioNote}, so ${leaving} leaves.`
                : `Row ${(pivotRow ?? 0) + 1} (${leaving}) hits zero first${ratioNote}, so ${leaving} leaves.`;

            let resultPart;
            if (phase === 1) {
                resultPart = `Artificial sum is now ${fmtNum(Math.abs(tab?.objectiveValue ?? 0), 3)}.`;
            } else if (twoVar && tab) {
                const pt = pointFromTableau(tab);
                resultPart = `${objLabel} is now ${fmtNum(tab.objectiveValue, 3)} at (${fmtNum(pt.x, 2)}, ${fmtNum(pt.y, 2)}).`;
            } else {
                resultPart = `${objLabel} is now ${fmtNum(tab?.objectiveValue ?? 0, 3)}.`;
            }

            pushStep({
                kind: 'pivot',
                rawKind: s.kind,
                sentence: `${enterPart} ${leavePart} ${resultPart}`,
                rawRange: [i, i],
                phase,
                pivotCount: p.pivotCount ?? 0,
                tableau: tab,
                entering,
                leaving,
                pivotRow,
                pivotCol,
                pivotSummary: {
                    entering,
                    leaving,
                    reducedCost: rc,
                    ratio,
                    rhsVal,
                    coeffVal,
                    constraintName: conInfo?.name || null
                },
                vertexPath: visitedVertices.map((v) => ({ ...v }))
            });
            if (tab) prevTab = tab;
            continue;
        }

        if (s.kind === 'optimal') {
            const objVal = tab?.objectiveValue ?? 0;
            const ptSuffix = twoVar && tab
                ? ` at (${fmtNum(pointFromTableau(tab).x, 2)}, ${fmtNum(pointFromTableau(tab).y, 2)})`
                : '';
            pushStep({
                kind: 'solution',
                rawKind: s.kind,
                sentence: `Optimal! Every reduced cost is <= 0, so no variable can improve the objective further. Best ${objLabel.toLowerCase()} is ${fmtNum(objVal, 3)}${ptSuffix}.`,
                rawRange: [i, i],
                phase: p.phase ?? 2,
                pivotCount: p.pivotCount ?? 0,
                tableau: tab,
                entering: null,
                leaving: null,
                pivotRow: null,
                pivotCol: null,
                pivotSummary: null,
                vertexPath: visitedVertices.map((v) => ({ ...v })),
                isSolution: true
            });
            if (tab) prevTab = tab;
            continue;
        }

        if (s.kind === 'unbounded') {
            const rc = tab?.reducedCosts?.[p.pivotCol];
            const rcNote = rc !== undefined ? ` (+${fmtNum(rc, 3)} per unit)` : '';
            pushStep({
                kind: 'unbounded',
                rawKind: s.kind,
                sentence: `Unbounded: ${p.entering} has positive reduced cost${rcNote}, but no constraint row has a positive entry in its column to stop it, so the objective grows without bound.`,
                rawRange: [i, i],
                phase: p.phase ?? 2,
                pivotCount: p.pivotCount ?? 0,
                tableau: tab,
                entering: p.entering ?? null,
                leaving: null,
                pivotRow: null,
                pivotCol: p.pivotCol ?? null,
                pivotSummary: null,
                vertexPath: visitedVertices.map((v) => ({ ...v })),
                isTerminal: true
            });
            if (tab) prevTab = tab;
            continue;
        }
    }

    const lastStep = lessonSteps[lessonSteps.length - 1];
    if (result.trace?.truncated) {
        if (!lastStep || (!lastStep.isSolution && !lastStep.isTerminal)) {
            pushStep({
                kind: 'truncated',
                rawKind: 'truncated',
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. Earlier steps show only the recorded pivots.`,
                rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
                counterRawIndex: Math.max(0, rawSteps.length - 1),
                phase: lastStep?.phase ?? 2,
                pivotCount: lastStep?.pivotCount ?? 0,
                tableau: prevTab,
                entering: null,
                leaving: null,
                pivotRow: null,
                pivotCol: null,
                pivotSummary: null,
                vertexPath: visitedVertices.map((v) => ({ ...v }))
            });
        }
    } else if (result.status === 'INFEASIBLE' && (!lastStep || lastStep.kind !== 'infeasible')) {
        const artSum = Math.abs(prevTab?.objectiveValue ?? 0);
        pushStep({
            kind: 'infeasible',
            rawKind: 'infeasible',
            sentence: `Infeasible: Phase I finished with no improving pivots left, yet the artificial sum is still ${fmtNum(artSum, 3)} (> 0), proving the constraints contradict each other.`,
            rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
            counterRawIndex: Math.max(0, rawSteps.length - 1),
            phase: 1,
            pivotCount: lastStep?.pivotCount ?? 0,
            tableau: prevTab,
            entering: null,
            leaving: null,
            pivotRow: null,
            pivotCol: null,
            pivotSummary: null,
            vertexPath: visitedVertices.map((v) => ({ ...v })),
            isTerminal: true
        });
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'lp';
    timeline.isTwoVar = twoVar;
    return timeline;
}

function parseFractionalFromNote(note) {
    const m = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([0-9.]+)\s+is\s+fractional/i.exec(String(note || ''));
    if (!m) return null;
    return { variable: m[1], value: m[2] };
}

export function buildMipLesson(model, result) {
    if (!model || !result || result.mode !== 'mip') return null;

    const rawSteps = result.trace?.steps || [];
    const exactnessIssues = [];
    const lessonSteps = [];
    const rawToLessonIndex = new Map();
    const nodeToLessonStep = new Map();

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

    pushStep({
        kind: 'start',
        rawKind: 'start',
        sentence: `Start: Branch-and-Bound relaxes integer rules to solve an LP bound at each node, splits on fractional variables, and cuts branches whose bound cannot beat the best whole-number plan found so far.`,
        rawRange: [-1, -1],
        nodeId: null,
        depth: 0,
        lpBound: null,
        incumbentObjective: null,
        bestBound: null,
        openNodes: 1,
        tree: [],
        nodeState: null
    });

    let lastPayload = null;
    let lastTree = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const tree = Array.isArray(p.tree) ? p.tree.map((nd) => ({ ...nd })) : [];
        const nodeObj = tree.find((nd) => nd.id === p.nodeId) || null;
        const branchLabel = nodeObj?.branchNote || (p.nodeId === 0 ? 'root' : `node #${p.nodeId}`);
        const nodeState = nodeObj?.state || null;

        if (tree.length > 0 && p.nodeId !== undefined && !nodeObj) {
            exactnessIssues.push({ rawIndex: i, kind: 'missing_active_tree_node', nodeId: p.nodeId });
        }

        if (s.kind === 'branch') {
            const children = tree.filter((nd) => nd.parentId === p.nodeId);
            const childNotes = children.map((c) => c.branchNote).filter(Boolean);
            const frac = parseFractionalFromNote(s.note);
            const fracText = frac ? `${frac.variable} = ${fmtNum(Number(frac.value), 3)} is fractional` : 'the LP corner is fractional';
            const splitText = childNotes.length === 2
                ? `branch into ${childNotes[0]} and ${childNotes[1]}`
                : 'split into two child branches';
            const sentence = `Node #${p.nodeId} (${branchLabel}) has LP bound ${fmtNum(p.lpBound, 3)}, but ${fracText}, so ${splitText}.`;

            const stepIdx = pushStep({
                kind: 'guess',
                rawKind: s.kind,
                sentence,
                rawRange: [i, i],
                nodeId: p.nodeId,
                parentId: p.parentId ?? null,
                depth: p.depth ?? 0,
                lpBound: p.lpBound ?? null,
                incumbentObjective: p.incumbentObjective ?? null,
                bestBound: p.bestBound ?? null,
                openNodes: p.openNodes ?? 0,
                tree,
                nodeState
            });
            nodeToLessonStep.set(p.nodeId, stepIdx);
            lastPayload = p;
            lastTree = tree;
            continue;
        }

        if (s.kind === 'incumbent') {
            const incVal = p.incumbentObjective ?? p.lpBound;
            const sentence = `Node #${p.nodeId} (${branchLabel}) is whole-number feasible with value ${fmtNum(incVal, 3)}, setting a new best plan (incumbent = ${fmtNum(incVal, 3)}).`;
            const stepIdx = pushStep({
                kind: 'incumbent',
                rawKind: s.kind,
                sentence,
                rawRange: [i, i],
                nodeId: p.nodeId,
                parentId: p.parentId ?? null,
                depth: p.depth ?? 0,
                lpBound: p.lpBound ?? incVal,
                incumbentObjective: incVal,
                bestBound: p.bestBound ?? null,
                openNodes: p.openNodes ?? 0,
                tree,
                nodeState
            });
            nodeToLessonStep.set(p.nodeId, stepIdx);
            lastPayload = p;
            lastTree = tree;
            continue;
        }

        if (s.kind === 'prune') {
            let sentence;
            if (nodeState === 'pruned_infeasible' || (p.lpBound === undefined || p.lpBound === null)) {
                sentence = `Node #${p.nodeId} (${branchLabel}) has an infeasible LP relaxation, so this branch is cut.`;
            } else {
                const bndText = fmtNum(p.lpBound, 3);
                const incText = fmtNum(p.incumbentObjective, 3);
                sentence = `Node #${p.nodeId} (${branchLabel}) has LP bound ${bndText}, which cannot beat the ${incText} already found, so this branch is cut.`;
            }
            if (p.openNodes === 0 && p.incumbentObjective !== undefined && p.incumbentObjective !== null) {
                sentence += ` No open branches remain.`;
            }
            const stepIdx = pushStep({
                kind: 'prune',
                rawKind: s.kind,
                sentence,
                rawRange: [i, i],
                nodeId: p.nodeId,
                parentId: p.parentId ?? null,
                depth: p.depth ?? 0,
                lpBound: p.lpBound ?? null,
                incumbentObjective: p.incumbentObjective ?? null,
                bestBound: p.bestBound ?? null,
                openNodes: p.openNodes ?? 0,
                tree,
                nodeState
            });
            nodeToLessonStep.set(p.nodeId, stepIdx);
            lastPayload = p;
            lastTree = tree;
            continue;
        }

        if (s.kind === 'relaxation_unbounded') {
            const sentence = `Node #${p.nodeId} (${branchLabel}) has an unbounded LP relaxation with a fractional vertex, so the integer program cannot have a finite optimum (status: INFEASIBLE_OR_UNBOUNDED).`;
            const stepIdx = pushStep({
                kind: 'unbounded',
                rawKind: s.kind,
                sentence,
                rawRange: [i, i],
                nodeId: p.nodeId,
                parentId: p.parentId ?? null,
                depth: p.depth ?? 0,
                lpBound: null,
                incumbentObjective: null,
                bestBound: null,
                openNodes: 0,
                tree,
                nodeState,
                isUnboundedRelaxation: true,
                isTerminal: true
            });
            nodeToLessonStep.set(p.nodeId, stepIdx);
            lastPayload = p;
            lastTree = tree;
            continue;
        }
    }

    const lastStep = lessonSteps[lessonSteps.length - 1];
    if (result.trace?.truncated) {
        if (!lastStep || !lastStep.isTerminal) {
            pushStep({
                kind: 'truncated',
                rawKind: 'truncated',
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. Earlier steps show only the recorded portion of the branch-and-bound tree.`,
                rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
                counterRawIndex: Math.max(0, rawSteps.length - 1),
                nodeId: lastPayload?.nodeId ?? null,
                depth: lastPayload?.depth ?? 0,
                lpBound: lastPayload?.lpBound ?? null,
                incumbentObjective: lastPayload?.incumbentObjective ?? null,
                bestBound: lastPayload?.bestBound ?? null,
                openNodes: lastPayload?.openNodes ?? 0,
                tree: lastTree,
                nodeState: null
            });
        }
    } else if (result.status === 'OPTIMAL' && lastPayload && lastPayload.openNodes === 0) {
        const inc = lastPayload.incumbentObjective;
        pushStep({
            kind: 'solution',
            rawKind: 'optimal',
            sentence: `Solved! Every branch is closed and the best bound (${fmtNum(lastPayload.bestBound, 3)}) meets the incumbent (${fmtNum(inc, 3)}), proving ${fmtNum(inc, 3)} is the integer optimum.`,
            rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
            counterRawIndex: Math.max(0, rawSteps.length - 1),
            nodeId: lastPayload.nodeId ?? null,
            depth: lastPayload.depth ?? 0,
            lpBound: lastPayload.lpBound ?? null,
            incumbentObjective: inc ?? null,
            bestBound: lastPayload.bestBound ?? null,
            openNodes: 0,
            tree: lastTree,
            nodeState: 'optimal',
            isSolution: true
        });
    } else if (result.status === 'INFEASIBLE' && (!lastStep || lastStep.kind !== 'infeasible')) {
        pushStep({
            kind: 'infeasible',
            rawKind: 'infeasible',
            sentence: `All branches were closed without finding a whole-number solution, proving this integer program is infeasible.`,
            rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
            counterRawIndex: Math.max(0, rawSteps.length - 1),
            nodeId: lastPayload?.nodeId ?? null,
            depth: lastPayload?.depth ?? 0,
            lpBound: null,
            incumbentObjective: null,
            bestBound: null,
            openNodes: 0,
            tree: lastTree,
            nodeState: 'infeasible',
            isTerminal: true
        });
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'mip';
    timeline.nodeToLessonStep = nodeToLessonStep;
    return timeline;
}

export function buildLpMipLesson(model, result) {
    if (!model || !result) return null;
    if (result.mode === 'lp') return buildLpLesson(model, result);
    if (result.mode === 'mip') return buildMipLesson(model, result);
    return null;
}
