// Builds exact, plain-English teaching lessons from SAT engine traces (CDCL and DPLL).
// Every clause status, trail level, learned clause, and sentence comes from the model and trace.

import { createLessonTimeline } from './lesson.js';

export function satVarName(varId, varNames) {
    const idx = Math.abs(Number(varId)) - 1;
    if (Array.isArray(varNames) && idx >= 0 && varNames[idx]) {
        return String(varNames[idx]);
    }
    return `x${Math.abs(Number(varId))}`;
}

export function formatSatLitPlain(lit, varNames) {
    const name = satVarName(lit, varNames);
    return lit < 0 ? `not ${name}` : name;
}

export function formatSatLitCompact(lit, varNames) {
    const name = satVarName(lit, varNames);
    return lit < 0 ? `-${name}` : `+${name}`;
}

export function formatSatClausePlain(clause, varNames, maxLits = 8) {
    if (!Array.isArray(clause) || clause.length === 0) return '()';
    if (clause.length <= maxLits) {
        return `(${clause.map((l) => formatSatLitPlain(l, varNames)).join(' or ')})`;
    }
    const head = clause.slice(0, maxLits).map((l) => formatSatLitPlain(l, varNames)).join(' or ');
    return `(${head} or ... +${clause.length - maxLits} more)`;
}

// Evaluate one clause's status strictly from the trace assignment map.
export function evaluateClauseStatus(clause, assignMap) {
    let unassignedCount = 0;
    let unitLit = null;
    for (const lit of clause) {
        const v = Math.abs(lit);
        if (!assignMap.has(v)) {
            unassignedCount += 1;
            unitLit = lit;
        } else if (assignMap.get(v) === (lit > 0)) {
            return { status: 'satisfied', unitLit: null, unassignedCount: 0 };
        }
    }
    if (unassignedCount === 0) return { status: 'conflicting', unitLit: null, unassignedCount: 0 };
    if (unassignedCount === 1) return { status: 'unit', unitLit, unassignedCount: 1 };
    return { status: 'open', unitLit: null, unassignedCount };
}

function resolveSatVarName(lit, payloadVarName, varNames) {
    const id = Math.abs(Number(lit));
    const idx = id - 1;
    if (Array.isArray(varNames) && idx >= 0 && varNames[idx]) {
        return String(varNames[idx]);
    }
    if (payloadVarName) return String(payloadVarName);
    return `x${id}`;
}

function cloneTrail(trailByLevel, varNames) {
    return trailByLevel.map((lvl) => ({
        level: lvl.level,
        assignments: (lvl.assignments || []).map((a) => ({
            ...a,
            varName: resolveSatVarName(a.lit, a.varName, varNames)
        }))
    }));
}

function trailToAssignMap(trailByLevel) {
    const map = new Map();
    for (const lvl of trailByLevel) {
        for (const a of lvl.assignments || []) {
            map.set(Math.abs(a.lit), a.lit > 0);
        }
    }
    return map;
}

function appendToTrail(trailByLevel, decisionLevel, entry, varNames) {
    const next = cloneTrail(trailByLevel, varNames);
    let col = next.find((c) => c.level === decisionLevel);
    if (!col) {
        col = { level: decisionLevel, assignments: [] };
        next.push(col);
        next.sort((a, b) => a.level - b.level);
    }
    if (!col.assignments.some((a) => Math.abs(a.lit) === Math.abs(entry.lit))) {
        col.assignments.push(entry);
    }
    return next;
}

function summarizeClauseCounts(clauses, assignMap) {
    const counts = { satisfied: 0, open: 0, unit: 0, conflicting: 0 };
    for (let i = 0; i < clauses.length; i++) {
        const ev = evaluateClauseStatus(clauses[i].literals, assignMap);
        counts[ev.status] += 1;
    }
    return counts;
}

export function buildSatLesson(cnfModel, result, { algorithm = 'cdcl' } = {}) {
    if (!cnfModel || !Array.isArray(cnfModel.clauses) || !result) return null;

    const varNames = Array.isArray(cnfModel.varNames) ? cnfModel.varNames : null;
    const rawSteps = result.trace?.steps || [];
    const origCount = cnfModel.clauses.length;

    // Master clause table grows only as the trace emits learned_clause steps.
    const allClauses = cnfModel.clauses.map((lits, idx) => ({
        index: idx,
        literals: [...lits],
        isLearned: false,
        learnedAtLessonStep: -1
    }));

    // CDCL loads length-1 input clauses onto level 0 before step 0 without emitting propagate steps for them.
    let initTrail = [];
    let seededUnitCount = 0;
    if (algorithm === 'cdcl') {
        const level0 = [];
        const seenVars = new Set();
        for (let ci = 0; ci < origCount; ci++) {
            const cl = cnfModel.clauses[ci];
            if (cl.length === 1) {
                const lit = cl[0];
                const v = Math.abs(lit);
                if (!seenVars.has(v)) {
                    seenVars.add(v);
                    level0.push({
                        lit,
                        varName: satVarName(v, varNames),
                        isDecision: false,
                        reasonClause: ci
                    });
                    seededUnitCount += 1;
                }
            }
        }
        if (level0.length > 0) {
            initTrail = [{ level: 0, assignments: level0 }];
        }
    }

    const exactnessIssues = [];
    const lessonSteps = [];
    const rawToLessonIndex = new Map();
    const learnedSoFar = [];
    const decisionPath = [];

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

    const startAssign = trailToAssignMap(initTrail);
    const startCounts = summarizeClauseCounts(allClauses, startAssign);
    const unitInitNote = seededUnitCount > 0
        ? ` ${seededUnitCount} single-literal ${seededUnitCount === 1 ? 'clause is' : 'clauses are'} already fixed at level 0.`
        : '';
    pushStep({
        kind: 'start',
        rawKind: 'start',
        sentence: `Start: ${cnfModel.numVars} Boolean variables and ${origCount} clauses.${unitInitNote} Step forward to watch unit propagation, guesses, and conflict learning.`,
        rawRange: [-1, -1],
        decisionLevel: 0,
        trailByLevel: cloneTrail(initTrail, varNames),
        assignMap: startAssign,
        clauseCount: allClauses.length,
        clauseCounts: startCounts,
        activeClauseIndex: null,
        activeLit: null,
        learnedSoFar: [],
        implicationGraph: null,
        conflictStepIndex: -1,
        decisionPath: []
    });

    let currentTrail = cloneTrail(initTrail, varNames);
    let currentAssign = new Map(startAssign);
    let lastImplication = null;
    let lastConflictLessonIdx = -1;
    let prevRawKind = null;
    let prevDecisionLevel = 0;

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const dl = p.decisionLevel ?? 0;

        if (s.kind === 'branch') {
            const vName = resolveSatVarName(p.lit, p.varName, varNames);
            if (Array.isArray(p.trailByLevel)) {
                currentTrail = cloneTrail(p.trailByLevel, varNames);
            } else if (p.lit !== undefined) {
                currentTrail = appendToTrail(currentTrail, dl, {
                    lit: p.lit,
                    varName: vName,
                    isDecision: true
                }, varNames);
            }
            currentAssign = trailToAssignMap(currentTrail);
            const valWord = p.lit > 0 ? 'true' : 'false';
            const flippedAfterConflict = prevRawKind === 'conflict' && dl <= prevDecisionLevel;
            const sentence = flippedAfterConflict
                ? `Try the other choice at level ${dl}: guess ${vName} = ${valWord}.`
                : `Guess ${vName} = ${valWord} (level ${dl}).`;

            // Keep the active decision stack from trailByLevel for the small search tree.
            decisionPath.length = 0;
            for (const lvl of currentTrail) {
                const dec = (lvl.assignments || []).find((a) => a.isDecision);
                if (dec) {
                    decisionPath.push({
                        level: lvl.level,
                        lit: dec.lit,
                        varName: resolveSatVarName(dec.lit, dec.varName, varNames)
                    });
                }
            }

            pushStep({
                kind: 'guess',
                rawKind: 'branch',
                sentence,
                rawRange: [i, i],
                decisionLevel: dl,
                lit: p.lit,
                varName: vName,
                trailByLevel: cloneTrail(currentTrail, varNames),
                assignMap: new Map(currentAssign),
                clauseCount: allClauses.length,
                clauseCounts: summarizeClauseCounts(allClauses, currentAssign),
                activeClauseIndex: null,
                activeLit: p.lit,
                learnedSoFar: [...learnedSoFar],
                implicationGraph: lastImplication,
                conflictStepIndex: lastConflictLessonIdx,
                decisionPath: decisionPath.map((d) => ({ ...d }))
            });
            prevRawKind = s.kind;
            prevDecisionLevel = dl;
            continue;
        }

        if (s.kind === 'propagate') {
            const ci = p.reasonClause;
            const reasonEntry = ci !== undefined && ci !== null ? allClauses[ci] : null;
            const vName = resolveSatVarName(p.lit, p.varName, varNames);
            const valWord = p.lit > 0 ? 'true' : 'false';

            // Exactness check against the pre-step trail before adding p.lit.
            if (!reasonEntry) {
                exactnessIssues.push({ rawIndex: i, kind: 'missing_reason_clause', reasonClause: ci });
            } else {
                const preEval = evaluateClauseStatus(reasonEntry.literals, currentAssign);
                if (preEval.status !== 'unit' || preEval.unitLit !== p.lit) {
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'not_unit_before_propagate',
                        reasonClause: ci,
                        expectedLit: p.lit,
                        observedStatus: preEval.status,
                        observedUnitLit: preEval.unitLit
                    });
                }
            }

            currentTrail = appendToTrail(currentTrail, dl, {
                lit: p.lit,
                varName: vName,
                isDecision: false,
                reasonClause: ci
            }, varNames);
            currentAssign = trailToAssignMap(currentTrail);

            const clauseLabel = reasonEntry
                ? `Clause ${ci + 1} ${formatSatClausePlain(reasonEntry.literals, varNames)}`
                : `Clause ${(ci ?? 0) + 1}`;
            const litPlain = formatSatLitPlain(p.lit, varNames);
            const sentence = reasonEntry && reasonEntry.literals.length === 1
                ? `${clauseLabel} has only one literal, so ${vName} must be ${valWord}.`
                : `${clauseLabel} has only ${litPlain} left, so ${vName} must be ${valWord}.`;

            pushStep({
                kind: 'forced',
                rawKind: 'propagate',
                sentence,
                rawRange: [i, i],
                decisionLevel: dl,
                lit: p.lit,
                varName: vName,
                reasonClause: ci,
                trailByLevel: cloneTrail(currentTrail, varNames),
                assignMap: new Map(currentAssign),
                clauseCount: allClauses.length,
                clauseCounts: summarizeClauseCounts(allClauses, currentAssign),
                activeClauseIndex: ci ?? null,
                activeLit: p.lit,
                learnedSoFar: [...learnedSoFar],
                implicationGraph: lastImplication,
                conflictStepIndex: lastConflictLessonIdx,
                decisionPath: decisionPath.map((d) => ({ ...d }))
            });
            prevRawKind = s.kind;
            prevDecisionLevel = dl;
            continue;
        }

        if (s.kind === 'conflict') {
            if (Array.isArray(p.trailByLevel)) {
                currentTrail = cloneTrail(p.trailByLevel, varNames);
                currentAssign = trailToAssignMap(currentTrail);
            }
            const ci = p.reasonClause;
            const conflictEntry = ci !== undefined && ci !== null ? allClauses[ci] : null;
            const conflictLits = conflictEntry ? conflictEntry.literals : (p.implicationGraph?.conflictClause || null);

            if (!conflictLits) {
                exactnessIssues.push({ rawIndex: i, kind: 'missing_conflict_clause', reasonClause: ci });
            } else {
                const ev = evaluateClauseStatus(conflictLits, currentAssign);
                if (ev.status !== 'conflicting') {
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'conflict_clause_not_false',
                        reasonClause: ci,
                        observedStatus: ev.status
                    });
                }
            }

            const clauseText = conflictLits
                ? `Clause ${(ci ?? 0) + 1} ${formatSatClausePlain(conflictLits, varNames)}`
                : `Clause ${(ci ?? 0) + 1}`;

            let sentence;
            if (dl === 0) {
                sentence = `${clauseText} is now false at level 0: conflict. No guesses remain to undo, so the formula is unsatisfiable.`;
            } else if (p.backjumpLevel !== undefined && !p.implicationGraph) {
                sentence = `${clauseText} is now false at level ${dl}: conflict. Backtrack chronologically to level ${p.backjumpLevel}.`;
            } else {
                sentence = `${clauseText} is now false at level ${dl}: conflict. Trace the implication graph to learn why this combination failed.`;
            }

            if (p.implicationGraph) {
                lastImplication = p.implicationGraph;
            }
            const stepIdx = pushStep({
                kind: 'conflict',
                rawKind: 'conflict',
                sentence,
                rawRange: [i, i],
                decisionLevel: dl,
                reasonClause: ci,
                backjumpLevel: p.backjumpLevel,
                trailByLevel: cloneTrail(currentTrail, varNames),
                assignMap: new Map(currentAssign),
                clauseCount: allClauses.length,
                clauseCounts: summarizeClauseCounts(allClauses, currentAssign),
                activeClauseIndex: ci ?? null,
                activeLit: null,
                learnedSoFar: [...learnedSoFar],
                implicationGraph: p.implicationGraph || lastImplication,
                conflictStepIndex: lessonSteps.length,
                decisionPath: decisionPath.map((d) => ({ ...d }))
            });
            lastConflictLessonIdx = stepIdx;
            prevRawKind = s.kind;
            prevDecisionLevel = dl;
            continue;
        }

        if (s.kind === 'learned_clause') {
            const lits = Array.isArray(p.learnedClause) ? [...p.learnedClause] : [];
            const newClauseIdx = allClauses.length;
            const nextLessonIdx = lessonSteps.length;
            allClauses.push({
                index: newClauseIdx,
                literals: lits,
                isLearned: true,
                learnedAtLessonStep: nextLessonIdx
            });
            learnedSoFar.push({
                clauseIndex: newClauseIdx,
                lessonStepIndex: nextLessonIdx,
                clause: lits,
                backjumpLevel: p.backjumpLevel ?? dl
            });

            if (Array.isArray(p.trailByLevel)) {
                currentTrail = cloneTrail(p.trailByLevel, varNames);
                currentAssign = trailToAssignMap(currentTrail);
            }
            const vName = p.lit !== undefined ? resolveSatVarName(p.lit, p.varName, varNames) : '';
            const valWord = p.lit > 0 ? 'true' : 'false';
            const bj = p.backjumpLevel ?? dl;
            const learnedText = formatSatClausePlain(lits, varNames);
            const forceSuffix = p.lit !== undefined
                ? `, forcing ${vName} = ${valWord}`
                : '';
            const sentence = `Learned clause ${newClauseIdx + 1} ${learnedText}; jump back to level ${bj}${forceSuffix}.`;

            decisionPath.length = 0;
            for (const lvl of currentTrail) {
                const dec = (lvl.assignments || []).find((a) => a.isDecision);
                if (dec) {
                    decisionPath.push({
                        level: lvl.level,
                        lit: dec.lit,
                        varName: resolveSatVarName(dec.lit, dec.varName, varNames)
                    });
                }
            }

            pushStep({
                kind: 'learn',
                rawKind: 'learned_clause',
                sentence,
                rawRange: [i, i],
                decisionLevel: dl,
                lit: p.lit,
                varName: vName,
                backjumpLevel: bj,
                learnedClause: lits,
                learnedClauseIndex: newClauseIdx,
                trailByLevel: cloneTrail(currentTrail, varNames),
                assignMap: new Map(currentAssign),
                clauseCount: allClauses.length,
                clauseCounts: summarizeClauseCounts(allClauses, currentAssign),
                activeClauseIndex: newClauseIdx,
                activeLit: p.lit ?? null,
                learnedSoFar: [...learnedSoFar],
                implicationGraph: lastImplication,
                conflictStepIndex: lastConflictLessonIdx,
                decisionPath: decisionPath.map((d) => ({ ...d }))
            });
            prevRawKind = s.kind;
            prevDecisionLevel = dl;
            continue;
        }

        if (s.kind === 'solution') {
            if (Array.isArray(p.trailByLevel)) {
                currentTrail = cloneTrail(p.trailByLevel, varNames);
                currentAssign = trailToAssignMap(currentTrail);
            }
            const counts = summarizeClauseCounts(allClauses, currentAssign);
            if (counts.conflicting > 0 || counts.open > 0 || counts.unit > 0) {
                exactnessIssues.push({ rawIndex: i, kind: 'solution_clauses_unsatisfied', counts });
            }
            pushStep({
                kind: 'solution',
                rawKind: 'solution',
                sentence: `Satisfied! All ${origCount} clauses hold under this assignment with zero conflicts.`,
                rawRange: [i, i],
                decisionLevel: dl,
                trailByLevel: cloneTrail(currentTrail, varNames),
                assignMap: new Map(currentAssign),
                clauseCount: allClauses.length,
                clauseCounts: counts,
                activeClauseIndex: null,
                activeLit: null,
                learnedSoFar: [...learnedSoFar],
                implicationGraph: lastImplication,
                conflictStepIndex: lastConflictLessonIdx,
                decisionPath: decisionPath.map((d) => ({ ...d })),
                isSolution: true
            });
            prevRawKind = s.kind;
            prevDecisionLevel = dl;
            continue;
        }
    }

    const lastStep = lessonSteps[lessonSteps.length - 1];
    if (result.trace?.truncated) {
        if (!lastStep || (lastStep.kind !== 'solution' && lastStep.kind !== 'infeasible')) {
            const statusText = result.status === 'OPTIMAL'
                ? 'SAT'
                : (result.status === 'INFEASIBLE' ? 'UNSAT' : result.status);
            pushStep({
                kind: 'truncated',
                rawKind: 'truncated',
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. The solver finished with status ${statusText}; earlier steps show only the recorded portion of the search.`,
                rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
                counterRawIndex: Math.max(0, rawSteps.length - 1),
                decisionLevel: lastStep?.decisionLevel ?? 0,
                trailByLevel: cloneTrail(currentTrail, varNames),
                assignMap: new Map(currentAssign),
                clauseCount: allClauses.length,
                clauseCounts: summarizeClauseCounts(allClauses, currentAssign),
                activeClauseIndex: null,
                activeLit: null,
                learnedSoFar: [...learnedSoFar],
                implicationGraph: lastImplication,
                conflictStepIndex: lastConflictLessonIdx,
                decisionPath: decisionPath.map((d) => ({ ...d }))
            });
        }
    } else if (result.status === 'INFEASIBLE') {
        const alreadyUnsat = lastStep?.kind === 'conflict' && lastStep.decisionLevel === 0;
        if (!alreadyUnsat) {
            pushStep({
                kind: 'infeasible',
                rawKind: 'infeasible',
                sentence: `All branches led to conflicts, proving this formula is unsatisfiable (UNSAT).`,
                rawRange: [Math.max(-1, rawSteps.length - 1), Math.max(-1, rawSteps.length - 1)],
                counterRawIndex: Math.max(0, rawSteps.length - 1),
                decisionLevel: 0,
                trailByLevel: cloneTrail(currentTrail, varNames),
                assignMap: new Map(currentAssign),
                clauseCount: allClauses.length,
                clauseCounts: summarizeClauseCounts(allClauses, currentAssign),
                activeClauseIndex: lastStep?.activeClauseIndex ?? null,
                activeLit: null,
                learnedSoFar: [...learnedSoFar],
                implicationGraph: lastImplication,
                conflictStepIndex: lastConflictLessonIdx,
                decisionPath: []
            });
        }
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'sat';
    timeline.algorithm = algorithm;
    timeline.allClauses = allClauses;
    timeline.originalClauseCount = origCount;
    timeline.varNames = varNames;
    timeline.conflictLessonIndices = lessonSteps
        .filter((st) => st.kind === 'conflict' && st.implicationGraph)
        .map((st) => st.index);
    return timeline;
}
