// Builds an exact, plain-English teaching lesson from a CP Sudoku engine trace.
// Every candidate set and sentence comes strictly from the engine's trace payloads.

import { createLessonTimeline, formatList } from './lesson.js';

const CELL_RE = /^r(\d+)c(\d+)$/;

export function parseCellName(name) {
    const m = CELL_RE.exec(String(name || ''));
    if (!m) return null;
    return { r: Number(m[1]), c: Number(m[2]) };
}

export function formatCellName(name) {
    const pos = parseCellName(name);
    if (!pos) return String(name);
    return `row ${pos.r + 1}, column ${pos.c + 1}`;
}

export function formatCellCompact(name) {
    const pos = parseCellName(name);
    if (!pos) return String(name);
    return `row ${pos.r + 1}, col ${pos.c + 1}`;
}

export function getSudokuGeometry(model) {
    const vars = model?.variables || [];
    let maxR = -1;
    let maxC = -1;
    for (const v of vars) {
        const pos = parseCellName(v.name);
        if (pos) {
            if (pos.r > maxR) maxR = pos.r;
            if (pos.c > maxC) maxC = pos.c;
        }
    }
    const gridSize = Math.max(maxR, maxC) + 1;
    const boxSize = Math.round(Math.sqrt(gridSize));
    if (gridSize < 4 || boxSize * boxSize !== gridSize) return null;
    return { gridSize, boxSize };
}

export function describeSudokuConstraint(model, constraintIndex, geom) {
    const con = model?.constraints?.[constraintIndex];
    if (!con || !Array.isArray(con.vars) || con.vars.length === 0) return null;
    const coords = con.vars.map(parseCellName).filter(Boolean);
    if (coords.length !== con.vars.length) return null;

    const allSameRow = coords.every((p) => p.r === coords[0].r);
    if (allSameRow) {
        const num = coords[0].r + 1;
        return { kind: 'row', num, label: `row ${num}`, title: `Row ${num}`, cells: [...con.vars] };
    }
    const allSameCol = coords.every((p) => p.c === coords[0].c);
    if (allSameCol) {
        const num = coords[0].c + 1;
        return { kind: 'col', num, label: `column ${num}`, title: `Column ${num}`, cells: [...con.vars] };
    }
    const br = Math.floor(coords[0].r / geom.boxSize);
    const bc = Math.floor(coords[0].c / geom.boxSize);
    const boxesPerRow = geom.gridSize / geom.boxSize;
    const num = br * boxesPerRow + bc + 1;
    return { kind: 'box', num, label: `box ${num}`, title: `Box ${num}`, cells: [...con.vars] };
}

function cloneDomainMap(m) {
    const out = new Map();
    for (const [k, s] of m.entries()) out.set(k, new Set(s));
    return out;
}

function sortedVals(set) {
    return set ? [...set].sort((a, b) => a - b) : [];
}

function isSameSet(a, b) {
    if (!a || !b || a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false;
    return true;
}

function countGivens(model) {
    let count = 0;
    for (const v of model?.variables || []) {
        if (v.min === v.max) count += 1;
    }
    return count;
}

// Replay every raw trace step once, checking domain sizes against payload.domainSizes.
// Never recomputes candidates when the engine omits pruned entries on a conflict step.
function replaySudokuRawTrace(model, rawSteps, geom) {
    const initDomains = new Map();
    const givens = new Map();
    for (const v of model.variables || []) {
        const s = new Set();
        for (let d = v.min; d <= v.max; d++) s.add(d);
        initDomains.set(v.name, s);
        if (v.min === v.max) givens.set(v.name, v.min);
    }

    const stack = [{
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        branchVar: null,
        branchVal: null,
        branchChoices: [],
        rawIndex: -1,
        lastRawIndex: -1
    }];

    let current = {
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map()
    };
    stack[0] = {
        ...stack[0],
        domains: cloneDomainMap(initDomains)
    };

    const frames = [];
    const exactnessIssues = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const depth = typeof p.depth === 'number' ? p.depth : current.depth;
        const domainsBefore = cloneDomainMap(current.domains);
        const guessesBefore = new Map(current.guesses);
        const prevDepth = current.depth;

        let undoInfo = null;
        let frameDomains = null;
        let frameGuesses = null;
        const prunedByCell = new Map();
        const newlyForced = [];
        const untracedCounts = new Map();
        const emptyCells = [];

        if (s.kind === 'branch') {
            let failedBranch = null;
            if (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                while (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                    const popped = stack.pop();
                    if (popped.depth === depth + 1) failedBranch = popped;
                }
                const restoredSnap = stack[stack.length - 1];
                const restoredByCell = new Map();
                const prevFrame = frames[frames.length - 1];
                const prevShownDomains = prevFrame ? prevFrame.domains : domainsBefore;
                for (const [vn, restDom] of restoredSnap.domains.entries()) {
                    const prevDom = prevShownDomains.get(vn);
                    const restoredDigits = [];
                    for (const d of restDom) {
                        if (!prevDom || !prevDom.has(d)) restoredDigits.push(d);
                    }
                    if (restoredDigits.length > 0) {
                        restoredByCell.set(vn, restoredDigits.sort((a, b) => a - b));
                    }
                }
                undoInfo = {
                    targetDepth: depth,
                    fromDepth: prevDepth,
                    restoredRawIndex: restoredSnap.lastRawIndex,
                    failedVar: failedBranch?.branchVar || p.variable,
                    failedVal: failedBranch?.branchVal,
                    restoredDomains: cloneDomainMap(restoredSnap.domains),
                    restoredGuesses: new Map(restoredSnap.guesses),
                    restoredByCell,
                    nextVar: p.variable,
                    nextVal: p.value
                };
            }

            const base = stack[stack.length - 1];
            const choicesBefore = sortedVals(base.domains.get(p.variable));
            const nextDomains = cloneDomainMap(base.domains);
            const nextGuesses = new Map(base.guesses);
            if (p.variable !== undefined && p.value !== undefined) {
                nextDomains.set(p.variable, new Set([p.value]));
                nextGuesses.set(p.variable, p.value);
            }
            current = { depth: depth + 1, domains: nextDomains, guesses: nextGuesses };
            stack.push({
                depth: depth + 1,
                domains: cloneDomainMap(nextDomains),
                guesses: new Map(nextGuesses),
                branchVar: p.variable,
                branchVal: p.value,
                branchChoices: choicesBefore,
                rawIndex: i,
                lastRawIndex: i
            });
            frameDomains = cloneDomainMap(nextDomains);
            frameGuesses = new Map(nextGuesses);
            frames.push({
                rawIndex: i,
                rawStep: s,
                kind: s.kind,
                depth: depth + 1,
                branchDepth: depth,
                region: null,
                domainsBefore: cloneDomainMap(base.domains),
                domains: frameDomains,
                guesses: frameGuesses,
                prunedByCell,
                newlyForced,
                emptyCells,
                untracedCounts,
                branchVar: p.variable,
                branchVal: p.value,
                branchChoices: choicesBefore,
                undoInfo
            });
            continue;
        }

        if (s.kind === 'propagate') {
            if (Array.isArray(p.pruned)) {
                for (const [vn, removed] of p.pruned) {
                    const dom = current.domains.get(vn);
                    if (!dom || !Array.isArray(removed)) continue;
                    const beforeSize = dom.size;
                    const actualRemoved = [];
                    for (const val of removed) {
                        if (dom.delete(val)) actualRemoved.push(val);
                    }
                    if (actualRemoved.length > 0) {
                        prunedByCell.set(vn, actualRemoved.sort((a, b) => a - b));
                        if (beforeSize > 1 && dom.size === 1) {
                            newlyForced.push({ cell: vn, value: [...dom][0] });
                        }
                    }
                }
            }
            // Keep the top stack entry synced with root/depth propagations before the next child branch.
            stack[stack.length - 1].domains = cloneDomainMap(current.domains);
            stack[stack.length - 1].lastRawIndex = i;
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
        } else if (s.kind === 'conflict') {
            // Keep exact pre-failing-propagation domains; only flag the cell(s) the engine emptied.
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
            if (p.domainSizes) {
                for (const [vn, expectedSize] of Object.entries(p.domainSizes)) {
                    if (expectedSize === 0 && frameDomains.has(vn)) {
                        emptyCells.push(vn);
                    }
                }
            }
        } else {
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
        }

        // Cross-check non-conflict steps against engine domainSizes to catch any untraced delta.
        if (s.kind !== 'conflict' && p.domainSizes) {
            for (const [vn, expectedSize] of Object.entries(p.domainSizes)) {
                const dom = frameDomains.get(vn);
                if (dom && dom.size !== expectedSize) {
                    untracedCounts.set(vn, expectedSize);
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'domain_size_mismatch',
                        cell: vn,
                        reconstructedSize: dom.size,
                        expectedSize
                    });
                }
            }
        }

        const region = p.constraintIndex !== undefined
            ? describeSudokuConstraint(model, p.constraintIndex, geom)
            : null;

        frames.push({
            rawIndex: i,
            rawStep: s,
            kind: s.kind,
            depth: current.depth,
            region,
            domainsBefore,
            domains: frameDomains,
            guesses: frameGuesses,
            prunedByCell,
            newlyForced,
            emptyCells,
            untracedCounts,
            undoInfo: null
        });
    }

    return { initDomains, givens, frames, exactnessIssues };
}

function buildSinglePropagateSentence(frame) {
    const region = frame.region;
    const regionTitle = region ? region.title : 'This group';
    const regionLabel = region ? region.label : 'this group';
    const prunedEntries = [...frame.prunedByCell.entries()];
    const allRemoved = [...new Set(prunedEntries.flatMap(([, vals]) => vals))].sort((a, b) => a - b);
    const usedRegin = String(frame.rawStep?.note || '').includes('Regin');

    // Identify cause cells inside this region that already held the eliminated digits.
    const causeCells = [];
    const fixedBeforeDigits = new Set();
    if (region) {
        for (const vn of region.cells) {
            const dom = frame.domainsBefore.get(vn);
            if (dom && dom.size === 1) {
                const digit = [...dom][0];
                if (allRemoved.includes(digit)) {
                    causeCells.push(vn);
                    fixedBeforeDigits.add(digit);
                }
            }
        }
    }

    // In a single propagator call, a newly forced digit can immediately prune peers in the same group.
    const forcedByCell = new Map(frame.newlyForced.map((f) => [f.cell, f.value]));
    const forcedDigitsInStep = new Set(frame.newlyForced.map((f) => f.value));
    const beforeTaken = allRemoved.filter((d) => fixedBeforeDigits.has(d));
    const cascadeRemoved = allRemoved.filter((d) => !fixedBeforeDigits.has(d) && forcedDigitsInStep.has(d));
    const isReginLockedGroup = usedRegin && allRemoved.some((d) => !fixedBeforeDigits.has(d) && !forcedDigitsInStep.has(d));

    const digitList = formatList(allRemoved);

    let sentence = '';
    if (isReginLockedGroup) {
        if (prunedEntries.length === 1) {
            const [cell, vals] = prunedEntries[0];
            const rem = sortedVals(frame.domains.get(cell));
            const remText = rem.length === 1
                ? `forcing ${formatCellName(cell)} to ${rem[0]}`
                : `leaving ${formatList(rem, 'or')} in ${formatCellName(cell)}`;
            sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and rules out ${formatList(vals)}, ${remText}.`;
        } else {
            const forcedText = frame.newlyForced.length > 0
                ? `, forcing ${formatList(frame.newlyForced.slice(0, 3).map((f) => `${formatCellName(f.cell)} to ${f.value}`))}`
                : '';
            sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and rules out ${digitList} from ${prunedEntries.length} cells${forcedText}.`;
        }
    } else if (cascadeRemoved.length > 0 && beforeTaken.length > 0) {
        const triggerCells = frame.newlyForced.filter((f) => cascadeRemoved.includes(f.value));
        const followCells = frame.newlyForced.filter((f) => !cascadeRemoved.includes(f.value));
        const triggerText = triggerCells.length > 0
            ? `forcing ${formatList(triggerCells.map((f) => `${formatCellName(f.cell)} to ${f.value}`))}`
            : `forcing ${formatList(cascadeRemoved)}`;
        const followText = followCells.length > 0
            ? ` and forces ${formatList(followCells.slice(0, 2).map((f) => `${formatCellName(f.cell)} to ${f.value}`))}${followCells.length > 2 ? ` plus ${followCells.length - 2} more` : ''}`
            : '';
        sentence = `${regionTitle} already has ${formatList(beforeTaken)}, ${triggerText}, which also rules out ${formatList(cascadeRemoved)} in ${regionLabel}${followText}.`;
    } else if (prunedEntries.length === 1) {
        const [cell, vals] = prunedEntries[0];
        const rem = sortedVals(frame.domains.get(cell));
        const takenList = formatList(vals);
        if (rem.length === 1) {
            sentence = `${regionTitle} already has ${takenList}, so ${formatCellName(cell)} must be ${rem[0]}.`;
        } else if (rem.length <= 4) {
            sentence = `${regionTitle} already has ${takenList}, so ${formatCellName(cell)} can only be ${formatList(rem, 'or')}.`;
        } else {
            sentence = `${regionTitle} already has ${takenList}, narrowing ${formatCellName(cell)} to ${rem.length} choices (${formatList(rem, 'or')}).`;
        }
    } else {
        const cellCount = prunedEntries.length;
        const knownList = beforeTaken.length > 0 ? formatList(beforeTaken) : digitList;
        const pronoun = (beforeTaken.length > 0 ? beforeTaken.length : allRemoved.length) === 1 ? 'it' : 'them';
        if (frame.newlyForced.length === 1) {
            const f = frame.newlyForced[0];
            sentence = `${regionTitle} already has ${knownList}, ruling ${pronoun} out of ${cellCount} cells in ${regionLabel} and forcing ${formatCellName(f.cell)} to ${f.value}.`;
        } else if (frame.newlyForced.length > 1) {
            const listed = frame.newlyForced.slice(0, 2).map((f) => `${formatCellName(f.cell)} = ${f.value}`);
            const extra = frame.newlyForced.length > 2 ? ` and ${frame.newlyForced.length - 2} more` : '';
            sentence = `${regionTitle} already has ${knownList}, crossing ${pronoun} off ${cellCount} cells and forcing ${formatList(listed)}${extra}.`;
        } else if (cellCount <= 2) {
            const names = formatList(prunedEntries.map(([vn]) => formatCellName(vn)));
            sentence = `${regionTitle} already has ${knownList}, ruling ${pronoun} out of ${names}.`;
        } else {
            sentence = `${regionTitle} already has ${knownList}, ruling ${pronoun} out of ${cellCount} empty cells in ${regionLabel}.`;
        }
    }

    return {
        kind: frame.newlyForced.length > 0 ? 'forced' : 'narrow',
        sentence,
        causeCells,
        regionCells: region ? region.cells : [],
        regionLabel: region ? region.title : '',
        forcedByCell
    };
}

function buildGroupedPropagateStep(groupFrames, labelOverride = null) {
    const first = groupFrames[0];
    const last = groupFrames[groupFrames.length - 1];
    const prunedByCell = new Map();
    const newlyForced = [];
    const seenForced = new Set();
    const regionLabels = [];
    const regionLabelSet = new Set();
    const regionCells = new Set();
    const causeCells = new Set();

    for (const f of groupFrames) {
        if (f.region) {
            if (!regionLabelSet.has(f.region.label)) {
                regionLabelSet.add(f.region.label);
                regionLabels.push(f.region.label);
            }
            for (const c of f.region.cells) regionCells.add(c);
        }
        for (const [vn, vals] of f.prunedByCell.entries()) {
            const existing = prunedByCell.get(vn) || new Set();
            for (const v of vals) existing.add(v);
            prunedByCell.set(vn, existing);
        }
        for (const nf of f.newlyForced) {
            if (!seenForced.has(nf.cell)) {
                seenForced.add(nf.cell);
                newlyForced.push(nf);
            }
        }
    }

    const prunedClean = new Map();
    let totalRemoved = 0;
    for (const [vn, set] of prunedByCell.entries()) {
        const arr = sortedVals(set);
        prunedClean.set(vn, arr);
        totalRemoved += arr.length;
    }

    let sentence = '';
    if (labelOverride) {
        const forcedPart = newlyForced.length === 1
            ? ` and forces ${formatCellName(newlyForced[0].cell)} to ${newlyForced[0].value}`
            : (newlyForced.length > 1 ? ` and forces ${newlyForced.length} cells down to a single digit` : '');
        sentence = `${labelOverride}: crosses off ${totalRemoved} impossible candidates across ${prunedClean.size} cells${forcedPart}.`;
    } else {
        const regionSummary = regionLabels.length <= 3
            ? formatList(regionLabels)
            : `${regionLabels.slice(0, 2).join(', ')}, and ${regionLabels.length - 2} other groups`;
        if (newlyForced.length === 1) {
            const f = newlyForced[0];
            sentence = `Narrowing ${regionSummary} crosses off ${totalRemoved} candidates and forces ${formatCellName(f.cell)} to ${f.value}.`;
        } else if (newlyForced.length > 1) {
            const sample = newlyForced.slice(0, 2).map((f) => `${formatCellName(f.cell)} = ${f.value}`);
            const more = newlyForced.length > 2 ? ` plus ${newlyForced.length - 2} more` : '';
            sentence = `Narrowing ${regionSummary} crosses off ${totalRemoved} candidates and forces ${newlyForced.length} cells (${formatList(sample)}${more}).`;
        } else {
            sentence = `Narrowing ${regionSummary} crosses off ${totalRemoved} impossible candidates across ${prunedClean.size} cells.`;
        }
    }

    return {
        kind: newlyForced.length > 0 ? 'forced' : 'narrow',
        sentence,
        rawRange: [first.rawIndex, last.rawIndex],
        domains: last.domains,
        guesses: last.guesses,
        prunedByCell: prunedClean,
        newlyForced,
        causeCells: [...causeCells],
        regionCells: groupFrames.length === 1 ? [...regionCells] : [],
        focusCells: newlyForced.map((f) => f.cell),
        emptyCells: [],
        restoredByCell: new Map(),
        untracedCounts: last.untracedCounts,
        activeVar: null,
        depth: last.depth
    };
}

function buildConflictSentence(frame) {
    const region = frame.region;
    const regionLabel = region ? region.label : 'this group';
    const regionTitle = region ? region.title : 'This group';
    const empty = frame.emptyCells;

    if (empty.length > 0) {
        const target = empty[0];
        const beforeDom = sortedVals(frame.domainsBefore.get(target));
        const collidingCells = [];
        const fixedBeforeDigits = new Set();
        if (region) {
            for (const vn of region.cells) {
                if (vn === target) continue;
                const d = frame.domainsBefore.get(vn);
                if (d && d.size === 1) {
                    const val = [...d][0];
                    if (beforeDom.includes(val)) {
                        collidingCells.push({ cell: vn, digit: val });
                        fixedBeforeDigits.add(val);
                    }
                }
            }
        }
        if (beforeDom.length === 1 && collidingCells.length >= 1) {
            const other = collidingCells[0];
            return {
                sentence: `Dead end in ${regionLabel}: both ${formatCellName(other.cell)} and ${formatCellName(target)} must be ${other.digit}, leaving ${formatCellName(target)} with no valid digit.`,
                causeCells: collidingCells.map((c) => c.cell)
            };
        }
        const allAlreadyFixed = beforeDom.length > 0 && beforeDom.every((d) => fixedBeforeDigits.has(d));
        if (allAlreadyFixed) {
            const digits = formatList(beforeDom);
            return {
                sentence: `Dead end in ${regionLabel}: ${digits} ${beforeDom.length === 1 ? 'is' : 'are'} already taken in ${regionLabel}, leaving ${formatCellName(target)} with no valid digit.`,
                causeCells: collidingCells.map((c) => c.cell)
            };
        }
        if (beforeDom.length > 0) {
            return {
                sentence: `Dead end in ${regionLabel}: keeping all digits distinct in ${regionLabel} leaves ${formatCellName(target)} (only ${formatList(beforeDom, 'or')}) with no valid digit.`,
                causeCells: collidingCells.map((c) => c.cell)
            };
        }
        return {
            sentence: `Dead end in ${regionLabel}: ${formatCellName(target)} has no valid digit left.`,
            causeCells: []
        };
    }

    return {
        sentence: `Dead end in ${regionLabel}: ${regionTitle} no longer has enough distinct digits to fill every cell.`,
        causeCells: []
    };
}

export function buildSudokuLesson(model, result) {
    const geom = getSudokuGeometry(model);
    if (!geom) return null;

    const rawSteps = result?.trace?.steps || [];
    const { initDomains, givens, frames, exactnessIssues } = replaySudokuRawTrace(model, rawSteps, geom);
    const lessonSteps = [];
    const rawToLessonIndex = new Map();

    const pushLessonStep = (stepObj) => {
        const idx = lessonSteps.length;
        lessonSteps.push({ index: idx, ...stepObj });
        if (Array.isArray(stepObj.rawRange)) {
            const [a, b] = stepObj.rawRange;
            if (a >= 0) {
                for (let r = a; r <= b; r++) {
                    if (!rawToLessonIndex.has(r)) rawToLessonIndex.set(r, idx);
                }
            }
        }
        return idx;
    };

    const clueCount = countGivens(model);
    const emptyCount = (model.variables || []).length - clueCount;
    pushLessonStep({
        kind: 'start',
        sentence: `Start: ${clueCount} clues are placed on this ${geom.gridSize}x${geom.gridSize} board. Each of the ${emptyCount} empty cells starts with digits 1 through ${geom.gridSize} as candidates.`,
        rawRange: [-1, -1],
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        prunedByCell: new Map(),
        newlyForced: [],
        causeCells: [],
        regionCells: [],
        focusCells: [],
        emptyCells: [],
        restoredByCell: new Map(),
        untracedCounts: new Map(),
        activeVar: null,
        depth: 0
    });

    const isLargeTrace = rawSteps.length > 180;
    const isTinyPuzzle = geom.gridSize <= 4 || rawSteps.length <= 24;

    // Group initial-clue sweeps on 9x9 puzzles: show Row 1, Column 1, and Box 1 individually,
    // then summarize the remaining rows, columns, and boxes in that initial sweep.
    let i = 0;
    let shownFirstRow = false;
    let shownFirstCol = false;
    let shownFirstBox = false;
    let inInitialSweep = !isTinyPuzzle;

    const emitSinglePropagate = (f) => {
        const info = buildSinglePropagateSentence(f);
        pushLessonStep({
            kind: info.kind,
            sentence: info.sentence,
            rawRange: [f.rawIndex, f.rawIndex],
            domains: f.domains,
            guesses: f.guesses,
            prunedByCell: f.prunedByCell,
            newlyForced: f.newlyForced,
            causeCells: info.causeCells,
            regionCells: info.regionCells,
            focusCells: f.newlyForced.map((nf) => nf.cell),
            emptyCells: [],
            restoredByCell: new Map(),
            untracedCounts: f.untracedCounts,
            activeVar: f.newlyForced[0]?.cell || null,
            depth: f.depth
        });
    };

    while (i < frames.length) {
        const f = frames[i];

        if (f.kind === 'propagate') {
            // Collect maximal contiguous run of propagate steps at the same depth.
            const run = [];
            while (i < frames.length && frames[i].kind === 'propagate' && frames[i].depth === f.depth) {
                run.push(frames[i]);
                i += 1;
            }

            if (isTinyPuzzle) {
                for (const rf of run) emitSinglePropagate(rf);
                continue;
            }

            let cursor = 0;
            if (inInitialSweep && f.depth === 0) {
                // Split out initial row, column, and box sweeps.
                const consumeKind = (regionKind, alreadyShown, batchLabel) => {
                    const sub = [];
                    while (cursor < run.length && run[cursor].region?.kind === regionKind) {
                        sub.push(run[cursor]);
                        cursor += 1;
                    }
                    if (sub.length === 0) return alreadyShown;
                    if (!alreadyShown) {
                        emitSinglePropagate(sub[0]);
                        if (sub.length > 1) {
                            pushLessonStep(buildGroupedPropagateStep(sub.slice(1), batchLabel));
                        }
                        return true;
                    }
                    pushLessonStep(buildGroupedPropagateStep(sub, batchLabel));
                    return true;
                };

                if (cursor < run.length && run[cursor].region?.kind === 'row') {
                    shownFirstRow = consumeKind('row', shownFirstRow, 'Finish clearing starting clues in rows 2 through 9');
                }
                if (cursor < run.length && run[cursor].region?.kind === 'col') {
                    shownFirstCol = consumeKind('col', shownFirstCol, 'Finish clearing starting clues in columns 2 through 9');
                }
                if (cursor < run.length && run[cursor].region?.kind === 'box') {
                    shownFirstBox = consumeKind('box', shownFirstBox, 'Finish clearing starting clues in boxes 2 through 9');
                }
                inInitialSweep = false;
            }

            const rest = run.slice(cursor);
            if (rest.length === 0) continue;

            if (isLargeTrace) {
                // On hard puzzles (Inkala), collapse each inter-branch propagation cascade
                // into 1 crisp summary step so the reader follows guesses and dead ends cleanly.
                pushLessonStep(buildGroupedPropagateStep(rest));
            } else if (rest.length <= 7) {
                // Short cascade (such as right after a guess before a dead end): keep every step individual!
                for (const rf of rest) emitSinglePropagate(rf);
            } else {
                // Show the first 2 deductions individually, then batch the rest in compact waves of 4.
                emitSinglePropagate(rest[0]);
                emitSinglePropagate(rest[1]);
                const waveSize = 4;
                for (let k = 2; k < rest.length; k += waveSize) {
                    const chunk = rest.slice(k, k + waveSize);
                    if (chunk.length === 1) emitSinglePropagate(chunk[0]);
                    else pushLessonStep(buildGroupedPropagateStep(chunk));
                }
            }
            continue;
        }

        if (f.kind === 'branch') {
            if (f.undoInfo) {
                const u = f.undoInfo;
                const restoredCount = u.restoredByCell.size;
                const failedName = formatCellName(u.failedVar);
                const failedValText = u.failedVal !== undefined ? `trying ${u.failedVal}` : 'that guess';
                const restoreNote = restoredCount > 0
                    ? ` and restore candidates in ${restoredCount} ${restoredCount === 1 ? 'cell' : 'cells'}`
                    : '';
                pushLessonStep({
                    kind: 'backtrack',
                    sentence: `Undo back to ${failedName}: ${failedValText} hit a dead end, so back up${restoreNote}.`,
                    rawRange: [u.restoredRawIndex, u.restoredRawIndex],
                    counterRawIndex: Math.max(0, f.rawIndex - 1),
                    domains: u.restoredDomains,
                    guesses: u.restoredGuesses,
                    prunedByCell: new Map(),
                    newlyForced: [],
                    causeCells: [],
                    regionCells: [],
                    focusCells: [u.failedVar],
                    emptyCells: [],
                    restoredByCell: u.restoredByCell,
                    untracedCounts: new Map(),
                    activeVar: u.failedVar,
                    depth: u.targetDepth
                });
            }

            const choicesText = formatList(f.branchChoices, 'or');
            const targetName = formatCellName(f.branchVar);
            const sentence = f.undoInfo
                ? `Try the next choice for ${targetName}: set it to ${f.branchVal} (choices were ${choicesText}).`
                : `Stuck: no cell is forced. ${targetName[0].toUpperCase()}${targetName.slice(1)} has the fewest choices (${choicesText}), so try ${f.branchVal}.`;

            const branchStepIdx = pushLessonStep({
                kind: 'guess',
                sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByCell: new Map(),
                newlyForced: [],
                causeCells: [],
                regionCells: [],
                focusCells: [f.branchVar],
                emptyCells: [],
                restoredByCell: new Map(),
                untracedCounts: f.untracedCounts,
                activeVar: f.branchVar,
                depth: f.depth,
                branchVar: f.branchVar,
                branchVal: f.branchVal,
                branchDepth: f.branchDepth
            });
            rawToLessonIndex.set(f.rawIndex, branchStepIdx);
            i += 1;
            continue;
        }

        if (f.kind === 'conflict') {
            const info = buildConflictSentence(f);
            pushLessonStep({
                kind: 'conflict',
                sentence: info.sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByCell: new Map(),
                newlyForced: [],
                causeCells: info.causeCells,
                regionCells: f.region ? f.region.cells : [],
                focusCells: f.emptyCells,
                emptyCells: f.emptyCells,
                restoredByCell: new Map(),
                untracedCounts: new Map(),
                activeVar: f.emptyCells[0] || null,
                depth: f.depth
            });
            i += 1;
            continue;
        }

        if (f.kind === 'solution') {
            pushLessonStep({
                kind: 'solution',
                sentence: `Solved! Every row, column, and box contains digits 1 through ${geom.gridSize} once, with no contradictions.`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                prunedByCell: new Map(),
                newlyForced: [],
                causeCells: [],
                regionCells: [],
                focusCells: [],
                emptyCells: [],
                restoredByCell: new Map(),
                untracedCounts: new Map(),
                activeVar: null,
                depth: f.depth,
                isSolution: true
            });
            i += 1;
            continue;
        }

        i += 1;
    }

    if (result?.trace?.truncated) {
        const lastFrame = frames[frames.length - 1];
        if (lastFrame && lastFrame.kind !== 'solution') {
            const truncRaw = lastFrame.kind === 'conflict'
                ? Math.max(-1, lastFrame.rawIndex - 1)
                : lastFrame.rawIndex;
            pushLessonStep({
                kind: 'truncated',
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. The solver finished with status ${result.status}; switch to Regin's stronger rule in "Under the hood" to finish in far fewer steps.`,
                rawRange: [truncRaw, truncRaw],
                counterRawIndex: lastFrame.rawIndex,
                domains: lastFrame.domains,
                guesses: lastFrame.guesses,
                prunedByCell: new Map(),
                newlyForced: [],
                causeCells: [],
                regionCells: [],
                focusCells: [],
                emptyCells: lastFrame.emptyCells,
                restoredByCell: new Map(),
                untracedCounts: new Map(),
                activeVar: null,
                depth: lastFrame.depth
            });
        }
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result?.trace,
        exactnessIssues
    });
    timeline.geom = geom;
    timeline.givens = givens;
    return timeline;
}
