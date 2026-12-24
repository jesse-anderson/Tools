// Builds exact, plain-English teaching lessons from Network Flow traces
// (Max Flow / Min Cut, Bipartite Matching, Min-Cost Flow, and Linear Sum Assignment).
// Every path, bottleneck, tight arc, saturation state, potential, and min cut comes from the trace.

import { createLessonTimeline, formatList } from './lesson.js';

export function displayFlowNode(name) {
    if (name === '__source') return 'S';
    if (name === '__sink') return 'T';
    return String(name);
}

function formatPathNodes(path) {
    return (path || []).map(displayFlowNode).join(', ');
}

function findResidualOnPrevEdges(prevResidualEdges, u, v) {
    if (!Array.isArray(prevResidualEdges)) return null;
    const matches = prevResidualEdges.filter((e) => e.from === u && e.to === v);
    if (matches.length === 0) return null;
    // Prefer a forward edge if both exist, or the max residual capacity edge.
    const fwd = matches.find((e) => !e.isReverse);
    return fwd || matches[0];
}

function findResidualOnPrevArcFlows(prevArcFlows, u, v) {
    if (!Array.isArray(prevArcFlows)) return null;
    const fwd = prevArcFlows.find((a) => a.from === u && a.to === v && (a.capacity - a.flow) > 0);
    if (fwd) return { residualCapacity: fwd.capacity - fwd.flow, isReverse: false };
    const rev = prevArcFlows.find((a) => a.from === v && a.to === u && a.flow > 0);
    if (rev) return { residualCapacity: rev.flow, isReverse: true };
    return null;
}

export function buildFlowsLesson(model, result, { presetKey = 'maxflow_clrs' } = {}) {
    if (!model || !result) return null;

    const mode = result.mode;
    const isMaxFlowFamily = mode === 'flow' || mode === 'bipartite_matching';
    const isBipartite = mode === 'bipartite_matching' || presetKey === 'bipartite';
    const isAssignment = mode === 'linear_sum_assignment' || presetKey === 'linear_assignment';
    const rawSteps = result.trace?.steps || [];
    const exactnessIssues = [];
    const lessonSteps = [];
    const rawToLessonIndex = new Map();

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

    const srcName = isBipartite ? 'S' : displayFlowNode(model.source || 's');
    const sinkName = isBipartite ? 'T' : displayFlowNode(model.sink || 't');

    let prevPayload = null;

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const arcFlows = Array.isArray(p.arcFlows) ? p.arcFlows.map((a) => ({ ...a })) : [];
        const residualEdges = Array.isArray(p.residualEdges) ? p.residualEdges.map((e) => ({ ...e })) : null;
        const potentials = p.potentials ? { ...p.potentials } : null;
        const saturatedCount = arcFlows.filter((a) => a.capacity > 0 && a.flow >= a.capacity).length;

        if (s.kind === 'init') {
            let sentence;
            if (isBipartite) {
                sentence = `Start: 0 pairs matched across ${(model.left || []).length} left nodes and ${(model.right || []).length} right nodes. Step forward to find augmenting paths that grow the matching.`;
            } else if (isMaxFlowFamily) {
                sentence = `Start: 0 flow on all ${arcFlows.length} arcs from ${srcName} to ${sinkName}. Step forward to push flow along augmenting paths until no residual path remains.`;
            } else if (isAssignment) {
                sentence = `Start: ${p.remainingExcess ?? 0} workers to assign to ${p.remainingExcess ?? 0} tasks at minimum total cost. Step forward to add 1 assignment along the cheapest residual path each round.`;
            } else {
                sentence = `Start: ${p.remainingExcess ?? 0} units of supply to ship across ${arcFlows.length} arcs at lowest total cost. Step forward to push flow along the cheapest residual path each round.`;
            }

            pushStep({
                kind: 'start',
                rawKind: s.kind,
                sentence,
                rawRange: [i, i],
                arcFlows,
                residualEdges,
                potentials,
                augmentingPath: null,
                bottleneck: null,
                tightArcs: [],
                totalFlow: p.totalFlow ?? 0,
                totalCost: p.totalCost ?? 0,
                remainingExcess: p.remainingExcess ?? null,
                pathUnitCost: null,
                saturatedCount,
                sourceSide: [],
                cutArcs: [],
                isMinCut: false
            });
            prevPayload = p;
            continue;
        }

        if (s.kind === 'augment') {
            const path = Array.isArray(p.augmentingPath) ? [...p.augmentingPath] : [];
            const pathText = formatPathNodes(path);

            if (isMaxFlowFamily) {
                const bottleneck = p.bottleneck ?? 0;
                const totalFlow = p.totalFlow ?? 0;
                const prevFlow = prevPayload?.totalFlow ?? 0;
                if (prevPayload && prevFlow + bottleneck !== totalFlow) {
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'total_flow_mismatch',
                        expected: prevFlow + bottleneck,
                        got: totalFlow
                    });
                }

                const tightArcs = [];
                let minHopCap = Infinity;
                let hasReverseHop = false;
                if (prevPayload && path.length >= 2) {
                    for (let k = 0; k < path.length - 1; k++) {
                        const u = path[k];
                        const v = path[k + 1];
                        const edge = findResidualOnPrevEdges(prevPayload.residualEdges, u, v);
                        if (!edge) {
                            exactnessIssues.push({ rawIndex: i, kind: 'missing_residual_hop', from: u, to: v });
                            continue;
                        }
                        if (edge.isReverse) hasReverseHop = true;
                        if (edge.residualCapacity < minHopCap) minHopCap = edge.residualCapacity;
                        if (edge.residualCapacity === bottleneck) {
                            tightArcs.push({ from: u, to: v, isReverse: Boolean(edge.isReverse) });
                        }
                    }
                    if (Number.isFinite(minHopCap) && minHopCap !== bottleneck) {
                        exactnessIssues.push({
                            rawIndex: i,
                            kind: 'bottleneck_mismatch',
                            computed: minHopCap,
                            traceValue: bottleneck
                        });
                    }
                }

                let sentence;
                if (isBipartite) {
                    if (hasReverseHop) {
                        sentence = `Path ${pathText} reroutes an existing pairing to match 1 more node. Matching size is now ${totalFlow}.`;
                    } else if (path.length >= 4) {
                        sentence = `Path ${pathText} pairs ${displayFlowNode(path[1])} with ${displayFlowNode(path[2])} (+1). Matching size is now ${totalFlow}.`;
                    } else {
                        sentence = `Path ${pathText} adds 1 match. Matching size is now ${totalFlow}.`;
                    }
                } else {
                    const tightLabels = tightArcs.map((t) =>
                        t.isReverse
                            ? `reverse arc ${displayFlowNode(t.from)} to ${displayFlowNode(t.to)}`
                            : `arc ${displayFlowNode(t.from)} to ${displayFlowNode(t.to)}`
                    );
                    const tightPart = tightLabels.length === 1
                        ? ` (${tightLabels[0]} is the tightest)`
                        : (tightLabels.length > 1 ? ` (${formatList(tightLabels)} tie as the tightest)` : '');
                    sentence = `Path ${pathText} can carry ${bottleneck} more${tightPart}. Total flow is now ${totalFlow}.`;
                }

                pushStep({
                    kind: 'augment',
                    rawKind: s.kind,
                    sentence,
                    rawRange: [i, i],
                    arcFlows,
                    residualEdges,
                    potentials,
                    augmentingPath: path,
                    bottleneck,
                    tightArcs,
                    totalFlow,
                    totalCost: 0,
                    remainingExcess: null,
                    pathUnitCost: null,
                    saturatedCount,
                    sourceSide: [],
                    cutArcs: [],
                    isMinCut: false
                });
                prevPayload = p;
                continue;
            }

            // Min-Cost Flow or Linear Sum Assignment augment
            const pushed = p.flowPushed ?? 0;
            const unitCost = p.pathUnitCost ?? 0;
            const totalCost = p.totalCost ?? 0;
            const remExcess = p.remainingExcess ?? 0;

            if (prevPayload) {
                const prevCost = prevPayload.totalCost ?? 0;
                const prevExc = prevPayload.remainingExcess ?? 0;
                if (Math.abs((prevCost + pushed * unitCost) - totalCost) > 1e-6) {
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'total_cost_mismatch',
                        expected: prevCost + pushed * unitCost,
                        got: totalCost
                    });
                }
                if (prevExc - pushed !== remExcess) {
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'remaining_excess_mismatch',
                        expected: prevExc - pushed,
                        got: remExcess
                    });
                }
            }

            const tightArcs = [];
            if (prevPayload && path.length >= 2) {
                for (let k = 0; k < path.length - 1; k++) {
                    const u = path[k];
                    const v = path[k + 1];
                    const edge = findResidualOnPrevArcFlows(prevPayload.arcFlows, u, v);
                    if (!edge) {
                        exactnessIssues.push({ rawIndex: i, kind: 'missing_mcf_hop', from: u, to: v });
                    } else if (edge.residualCapacity === pushed) {
                        tightArcs.push({ from: u, to: v, isReverse: edge.isReverse });
                    }
                }
            }

            let sentence;
            if (isAssignment) {
                if (path.length === 2) {
                    sentence = `Cheapest path pairs ${displayFlowNode(path[0])} with ${displayFlowNode(path[1])} at cost ${unitCost}. Total cost is now ${totalCost} (${remExcess} left to assign).`;
                } else {
                    sentence = `Cheapest augmenting path ${pathText} shifts an earlier pairing for net cost ${unitCost}. Total cost is now ${totalCost} (${remExcess} left to assign).`;
                }
            } else {
                const unitWord = pushed === 1 ? 'unit' : 'units';
                const tightLabels = tightArcs.map((t) =>
                    t.isReverse
                        ? `reverse arc ${displayFlowNode(t.from)} to ${displayFlowNode(t.to)}`
                        : `arc ${displayFlowNode(t.from)} to ${displayFlowNode(t.to)}`
                );
                const endNode = path.length > 0 ? displayFlowNode(path[path.length - 1]) : 'sink';
                const limitPart = tightLabels.length === 1
                    ? ` (${tightLabels[0]} is the tightest)`
                    : (tightLabels.length > 1
                        ? ` (${formatList(tightLabels)} tie as the tightest)`
                        : ` (meeting ${endNode}'s remaining demand)`);
                sentence = `Cheapest path ${pathText} carries ${pushed} ${unitWord} at unit cost ${unitCost}${limitPart}. Total cost is now ${totalCost} (${remExcess} left to ship).`;
            }

            pushStep({
                kind: 'augment',
                rawKind: s.kind,
                sentence,
                rawRange: [i, i],
                arcFlows,
                residualEdges,
                potentials,
                augmentingPath: path,
                bottleneck: pushed,
                tightArcs,
                totalFlow: null,
                totalCost,
                remainingExcess: remExcess,
                pathUnitCost: unitCost,
                saturatedCount,
                sourceSide: [],
                cutArcs: [],
                isMinCut: false
            });
            prevPayload = p;
            continue;
        }

        if (s.kind === 'min_cut') {
            const reach = Array.isArray(p.reachableFromSource) ? [...p.reachableFromSource] : [];
            const reachSet = new Set(reach);
            const cutArcs = arcFlows.filter((a) => reachSet.has(a.from) && !reachSet.has(a.to));
            const cutCap = cutArcs.reduce((sum, a) => sum + (a.capacity ?? 0), 0);
            const totalFlow = p.totalFlow ?? 0;

            if (cutCap !== totalFlow) {
                exactnessIssues.push({ rawIndex: i, kind: 'cut_capacity_mismatch', cutCap, totalFlow });
            }
            for (const a of cutArcs) {
                if (a.flow !== a.capacity) {
                    exactnessIssues.push({ rawIndex: i, kind: 'unsaturated_cut_arc', from: a.from, to: a.to });
                }
            }

            const reachNames = reach.map(displayFlowNode).join(', ');
            const sentence = isBipartite
                ? `No augmenting path from ${srcName} to ${sinkName} is left in the residual network, so ${totalFlow} is the maximum matching (matching the minimum vertex cover of size ${totalFlow}).`
                : `No path from ${srcName} to ${sinkName} is left in the residual network, so ${totalFlow} is the maximum; the arcs leaving {${reachNames}} form the cut (capacity ${cutCap}).`;

            pushStep({
                kind: 'min_cut',
                rawKind: s.kind,
                sentence,
                rawRange: [i, i],
                arcFlows,
                residualEdges,
                potentials,
                augmentingPath: null,
                bottleneck: null,
                tightArcs: [],
                totalFlow,
                totalCost: 0,
                remainingExcess: null,
                pathUnitCost: null,
                saturatedCount,
                sourceSide: reach,
                cutArcs,
                cutCapacity: cutCap,
                isMinCut: true,
                isSolution: true
            });
            prevPayload = p;
            continue;
        }

        if (s.kind === 'optimal') {
            const totalCost = p.totalCost ?? 0;
            const sentence = isAssignment
                ? `Optimal! Every worker is assigned to a distinct task and dual potentials certify ${totalCost} is the minimum total cost.`
                : `Optimal! All supply is routed with reduced-cost optimality holding on every arc, proving ${totalCost} is the minimum total cost.`;

            pushStep({
                kind: 'solution',
                rawKind: s.kind,
                sentence,
                rawRange: [i, i],
                arcFlows,
                residualEdges,
                potentials,
                augmentingPath: null,
                bottleneck: null,
                tightArcs: [],
                totalFlow: null,
                totalCost,
                remainingExcess: p.remainingExcess ?? 0,
                pathUnitCost: null,
                saturatedCount,
                sourceSide: [],
                cutArcs: [],
                isMinCut: false,
                isSolution: true
            });
            prevPayload = p;
            continue;
        }
    }

    const lastStep = lessonSteps[lessonSteps.length - 1];
    if (result.trace?.truncated && (!lastStep || !lastStep.isSolution)) {
        const arcFlows = Array.isArray(prevPayload?.arcFlows) ? prevPayload.arcFlows.map((a) => ({ ...a })) : [];
        pushStep({
            kind: 'truncated',
            rawKind: 'truncated',
            sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. Earlier steps show only the recorded augmentations.`,
            rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
            counterRawIndex: Math.max(0, rawSteps.length - 1),
            arcFlows,
            residualEdges: Array.isArray(prevPayload?.residualEdges) ? prevPayload.residualEdges.map((e) => ({ ...e })) : null,
            potentials: prevPayload?.potentials ? { ...prevPayload.potentials } : null,
            augmentingPath: null,
            bottleneck: null,
            tightArcs: [],
            totalFlow: prevPayload?.totalFlow ?? null,
            totalCost: prevPayload?.totalCost ?? null,
            remainingExcess: prevPayload?.remainingExcess ?? null,
            pathUnitCost: null,
            saturatedCount: arcFlows.filter((a) => a.capacity > 0 && a.flow >= a.capacity).length,
            sourceSide: [],
            cutArcs: [],
            isMinCut: false
        });
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'flows';
    timeline.flowMode = mode;
    timeline.presetKey = presetKey;
    return timeline;
}
