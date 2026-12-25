// Builds exact, plain-English teaching lessons from CP engine traces (Sudoku, N-Queens, Worker Assignment).
// Every candidate set, attacked square, crossed-out option, and sentence comes strictly from engine trace payloads.

import { createLessonTimeline, extractPrunedEntries, formatList } from './lesson.js';
import { buildNurseLesson } from './lesson-nurse.js';
import { buildOvenLesson } from './lesson-oven.js';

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

function formatCellList(cells) {
    const names = cells.map(formatCellName);
    if (names.length === 0) return '';
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} and ${names[1]}`;
    return `${names.slice(0, -1).join('; ')}; and ${names[names.length - 1]}`;
}

function formatForcedList(forcedEntries) {
    const parts = forcedEntries.map((f) => `${formatCellName(f.cell)} to ${f.value}`);
    if (parts.length === 0) return '';
    if (parts.length === 1) return parts[0];
    if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
    return `${parts.slice(0, -1).join('; ')}; and ${parts[parts.length - 1]}`;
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
            if (p.prunedTruncated) {
                exactnessIssues.push({ rawIndex: i, kind: 'pruned_truncated' });
            }
            const prunedEntries = extractPrunedEntries(p);
            for (const [vn, removed] of prunedEntries.entries()) {
                const dom = current.domains.get(vn);
                if (!dom) continue;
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

function getEarlierRuledOut(frame, geom, cell, forcedValue, accountedDigits) {
    const domBefore = frame.domainsBefore.get(cell);
    const accounted = new Set(accountedDigits);
    const out = [];
    for (let d = 1; d <= geom.gridSize; d++) {
        if (d === forcedValue || accounted.has(d)) continue;
        if (!domBefore || !domBefore.has(d)) out.push(d);
    }
    return out;
}

function formatEarlierClause(digits) {
    if (!digits || digits.length === 0) return '';
    const verb = digits.length === 1 ? 'was' : 'were';
    return `${formatList(digits)} ${verb} already ruled out`;
}

function buildSinglePropagateSentence(frame, geom) {
    const region = frame.region;
    const regionTitle = region ? region.title : 'This group';
    const regionLabel = region ? region.label : 'this group';
    const prunedEntries = [...frame.prunedByCell.entries()];
    const allRemoved = [...new Set(prunedEntries.flatMap(([, vals]) => vals))].sort((a, b) => a - b);
    const usedRegin = String(frame.rawStep?.note || '').includes('Regin');

    // Collect every cell already fixed in this group before this step, and those matching removed digits.
    const allFixedBeforeCells = [];
    const allFixedBeforeDigits = [];
    const causeCells = [];
    const fixedBeforeRemovedSet = new Set();
    if (region) {
        for (const vn of region.cells) {
            const dom = frame.domainsBefore.get(vn);
            if (dom && dom.size === 1) {
                const digit = [...dom][0];
                allFixedBeforeCells.push(vn);
                allFixedBeforeDigits.push(digit);
                if (allRemoved.includes(digit)) {
                    causeCells.push(vn);
                    fixedBeforeRemovedSet.add(digit);
                }
            }
        }
    }
    allFixedBeforeDigits.sort((a, b) => a - b);

    const forcedByCell = new Map(frame.newlyForced.map((f) => [f.cell, f.value]));
    const forcedDigitsInStep = new Set(frame.newlyForced.map((f) => f.value));
    const narrowedOnlyCells = prunedEntries.map(([vn]) => vn).filter((vn) => !forcedByCell.has(vn));
    const beforeTaken = allRemoved.filter((d) => fixedBeforeRemovedSet.has(d));
    const cascadeRemoved = allRemoved.filter((d) => !fixedBeforeRemovedSet.has(d) && forcedDigitsInStep.has(d));
    const isReginLockedGroup = usedRegin && allRemoved.some((d) => !fixedBeforeRemovedSet.has(d) && !forcedDigitsInStep.has(d));
    const digitList = formatList(allRemoved);

    let sentence = '';
    let finalCauseCells = causeCells;

    if (isReginLockedGroup) {
        if (prunedEntries.length === 1) {
            const [cell, vals] = prunedEntries[0];
            const rem = sortedVals(frame.domains.get(cell));
            if (rem.length === 1) {
                const earlier = getEarlierRuledOut(frame, geom, cell, rem[0], vals);
                const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${formatList(vals)}${earlierPart}, so ${formatCellName(cell)} must be ${rem[0]}.`;
            } else {
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${formatList(vals)}, leaving ${formatList(rem, 'or')} in ${formatCellName(cell)}.`;
            }
        } else if (frame.newlyForced.length === 1) {
            const nf = frame.newlyForced[0];
            const cellRemoved = frame.prunedByCell.get(nf.cell) || [];
            const earlier = getEarlierRuledOut(frame, geom, nf.cell, nf.value, cellRemoved);
            if (cellRemoved.length === allRemoved.length) {
                const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
                const narrowNote = narrowedOnlyCells.length > 0
                    ? ` (also narrowing ${formatCellList(narrowedOnlyCells)})`
                    : '';
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, so ${formatCellName(nf.cell)} must be ${nf.value}${narrowNote}.`;
            } else {
                const earlierPart = earlier.length > 0 ? ' (with other digits already ruled out earlier)' : '';
                if (narrowedOnlyCells.length > 0) {
                    sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)} and narrowing ${formatCellList(narrowedOnlyCells)}.`;
                } else {
                    sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}.`;
                }
            }
        } else if (frame.newlyForced.length > 1) {
            const anyEarlier = frame.newlyForced.some((nf) => getEarlierRuledOut(frame, geom, nf.cell, nf.value, allRemoved).length > 0);
            const earlierPart = anyEarlier ? ' (with other digits already ruled out earlier)' : '';
            if (narrowedOnlyCells.length > 0) {
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}, and narrowing ${formatCellList(narrowedOnlyCells)}.`;
            } else {
                sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}.`;
            }
        } else {
            sentence = `Regin's stronger rule spots a locked group in ${regionLabel} and crosses off ${digitList} from ${formatCellList(narrowedOnlyCells)}.`;
        }
    } else if (cascadeRemoved.length > 0 && beforeTaken.length > 0) {
        // Distinguish cells forced directly by already-placed digits from cells forced by the chain.
        const initialTriggers = frame.newlyForced.filter((f) => {
            const pruned = frame.prunedByCell.get(f.cell) || [];
            return pruned.length > 0 && pruned.every((d) => fixedBeforeRemovedSet.has(d));
        });
        const triggerSet = new Set(initialTriggers.map((f) => f.cell));
        const chainedForced = frame.newlyForced.filter((f) => !triggerSet.has(f.cell));
        const triggers = initialTriggers.length > 0 ? initialTriggers : frame.newlyForced;
        const followForced = initialTriggers.length > 0 ? chainedForced : [];
        const hasMultiHop = chainedForced.some((f) => cascadeRemoved.includes(f.value));

        const groupDigits = allFixedBeforeDigits.length > 0 ? allFixedBeforeDigits : beforeTaken;
        if (allFixedBeforeDigits.length > 0) finalCauseCells = allFixedBeforeCells;

        let lead = '';
        if (triggers.length === 1) {
            const earlier = getEarlierRuledOut(frame, geom, triggers[0].cell, triggers[0].value, groupDigits);
            const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
            lead = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, forcing ${formatForcedList(triggers)}`;
        } else {
            const anyEarlier = triggers.some((t) => getEarlierRuledOut(frame, geom, t.cell, t.value, groupDigits).length > 0);
            const earlierPart = anyEarlier ? ' (with other digits already ruled out earlier)' : '';
            lead = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, forcing ${formatForcedList(triggers)}`;
        }

        if (hasMultiHop) {
            const tailParts = [];
            if (followForced.length > 0) tailParts.push(`force ${formatForcedList(followForced)}`);
            if (narrowedOnlyCells.length > 0) tailParts.push(`narrow ${formatCellList(narrowedOnlyCells)}`);
            const tail = tailParts.length > 0 ? ` to ${tailParts.join(' and ')}` : '';
            sentence = `${lead}, which cascades in ${regionLabel}${tail}.`;
        } else if (followForced.length > 0 && narrowedOnlyCells.length > 0) {
            const sep = followForced.length > 1 ? ', and' : ' and';
            sentence = `${lead}, which also rules out ${formatList(cascadeRemoved)} in ${regionLabel}, forcing ${formatForcedList(followForced)}${sep} narrowing ${formatCellList(narrowedOnlyCells)}.`;
        } else if (followForced.length > 0) {
            sentence = `${lead}, which also rules out ${formatList(cascadeRemoved)} in ${regionLabel} and forces ${formatForcedList(followForced)}.`;
        } else if (narrowedOnlyCells.length > 0) {
            sentence = `${lead}, which also crosses ${formatList(cascadeRemoved)} off ${formatCellList(narrowedOnlyCells)}.`;
        } else {
            sentence = `${lead} in ${regionLabel}.`;
        }
    } else if (prunedEntries.length === 1) {
        const [cell, vals] = prunedEntries[0];
        const rem = sortedVals(frame.domains.get(cell));
        if (rem.length === 1) {
            const groupDigits = allFixedBeforeDigits.length > 0 ? allFixedBeforeDigits : vals;
            if (allFixedBeforeDigits.length > 0) finalCauseCells = allFixedBeforeCells;
            const earlier = getEarlierRuledOut(frame, geom, cell, rem[0], groupDigits);
            const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
            sentence = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, so ${formatCellName(cell)} must be ${rem[0]}.`;
        } else if (rem.length <= 4) {
            sentence = `${regionTitle} already has ${formatList(vals)}, so ${formatCellName(cell)} can only be ${formatList(rem, 'or')}.`;
        } else {
            const pronoun = vals.length === 1 ? 'it' : 'them';
            sentence = `${regionTitle} already has ${formatList(vals)}, crossing ${pronoun} off ${formatCellName(cell)} (leaving ${formatList(rem, 'or')}).`;
        }
    } else if (frame.newlyForced.length > 0) {
        const groupDigits = allFixedBeforeDigits.length > 0
            ? allFixedBeforeDigits
            : (beforeTaken.length > 0 ? beforeTaken : allRemoved);
        if (allFixedBeforeDigits.length > 0) finalCauseCells = allFixedBeforeCells;

        if (frame.newlyForced.length === 1) {
            const nf = frame.newlyForced[0];
            const earlier = getEarlierRuledOut(frame, geom, nf.cell, nf.value, groupDigits);
            const earlierPart = earlier.length > 0 ? `, and ${formatEarlierClause(earlier)}` : '';
            const narrowNote = narrowedOnlyCells.length > 0
                ? ` (also narrowing ${formatCellList(narrowedOnlyCells)})`
                : '';
            sentence = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, so ${formatCellName(nf.cell)} must be ${nf.value}${narrowNote}.`;
        } else {
            const anyEarlier = frame.newlyForced.some((nf) => getEarlierRuledOut(frame, geom, nf.cell, nf.value, groupDigits).length > 0);
            const earlierPart = anyEarlier ? ' (with other digits already ruled out earlier)' : '';
            if (narrowedOnlyCells.length > 0) {
                sentence = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}, and narrowing ${formatCellList(narrowedOnlyCells)}.`;
            } else {
                sentence = `${regionTitle} already has ${formatList(groupDigits)}${earlierPart}, forcing ${formatForcedList(frame.newlyForced)}.`;
            }
        }
    } else {
        const knownDigits = beforeTaken.length > 0 ? beforeTaken : allRemoved;
        const knownList = formatList(knownDigits);
        const pronoun = knownDigits.length === 1 ? 'it' : 'them';
        sentence = `${regionTitle} already has ${knownList}, crossing ${pronoun} off ${formatCellList(narrowedOnlyCells)}.`;
    }

    return {
        kind: frame.newlyForced.length > 0 ? 'forced' : 'narrow',
        sentence,
        causeCells: finalCauseCells,
        regionCells: region ? region.cells : [],
        regionKind: region ? region.kind : null,
        regionLabel: region ? region.label : '',
        forcedByCell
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

export function buildSudokuLesson(model, result, options = {}) {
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
    const startSentence = emptyCount === 0
        ? `Start: all ${clueCount} cells are already filled on this ${geom.gridSize}x${geom.gridSize} board.`
        : `Start: ${clueCount} clues are placed on this ${geom.gridSize}x${geom.gridSize} board. Each of the ${emptyCount} empty cells starts with digits 1 through ${geom.gridSize} as candidates.`;
    pushLessonStep({
        kind: 'start',
        sentence: startSentence,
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

    // Emit one single-group lesson step per effective propagate event.
    // Skip propagate events that remove nothing or only repeat removals already shown.
    const emitSinglePropagate = (f) => {
        const info = buildSinglePropagateSentence(f, geom);
        pushLessonStep({
            kind: info.kind,
            rawKind: f.kind,
            sentence: info.sentence,
            rawRange: [f.rawIndex, f.rawIndex],
            domains: f.domains,
            guesses: f.guesses,
            prunedByCell: f.prunedByCell,
            newlyForced: f.newlyForced,
            causeCells: info.causeCells,
            regionCells: info.regionCells,
            regionKind: info.regionKind,
            regionLabel: info.regionLabel,
            focusCells: f.newlyForced.map((nf) => nf.cell),
            emptyCells: [],
            restoredByCell: new Map(),
            untracedCounts: f.untracedCounts,
            activeVar: f.newlyForced[0]?.cell || null,
            depth: f.depth
        });
    };

    for (let i = 0; i < frames.length; i++) {
        const f = frames[i];

        if (f.kind === 'propagate') {
            if (f.prunedByCell.size === 0) {
                rawToLessonIndex.set(f.rawIndex, Math.max(0, lessonSteps.length - 1));
                continue;
            }
            emitSinglePropagate(f);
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
                branchLabel: `${formatCellCompact(f.branchVar)} = ${f.branchVal}`,
                branchDepth: f.branchDepth
            });
            rawToLessonIndex.set(f.rawIndex, branchStepIdx);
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
            continue;
        }

        if (f.kind === 'solution') {
            let solSentence = `Solved! Every row, column, and box contains digits 1 through ${geom.gridSize} once, with no contradictions.`;
            if (options?.uniqueness?.state === 'multiple') {
                solSentence += ' This puzzle has more than one solution; this lesson found one of them.';
            } else if (options?.uniqueness?.state === 'unchecked') {
                solSentence += ' Uniqueness was not checked because the search limit was reached.';
            }
            pushLessonStep({
                kind: 'solution',
                sentence: solSentence,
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
            continue;
        }
    }

    if (result?.trace?.truncated) {
        const lastFrame = frames[frames.length - 1];
        if (lastFrame && lastFrame.kind !== 'solution') {
            const truncRaw = lastFrame.kind === 'conflict'
                ? Math.max(-1, lastFrame.rawIndex - 1)
                : lastFrame.rawIndex;
            const usedRegin = frames.some((f) => String(f.rawStep?.note || '').includes('Regin'));
            const tail = usedRegin
                ? 'earlier steps show only the recorded portion of the search.'
                : 'switch to Regin\'s stronger rule in "Under the hood" to finish in far fewer steps.';
            pushLessonStep({
                kind: 'truncated',
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. The solver finished with status ${result.status}; ${tail}`,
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
    } else if (result?.status === 'INFEASIBLE') {
        const lastFrame = frames[frames.length - 1];
        const hasBranch = frames.some((f) => f.kind === 'branch');
        const finalRaw = lastFrame
            ? (lastFrame.kind === 'conflict' ? Math.max(-1, lastFrame.rawIndex - 1) : lastFrame.rawIndex)
            : -1;
        pushLessonStep({
            kind: 'infeasible',
            sentence: hasBranch
                ? 'No solution: every branch led to a dead end, proving this puzzle has no valid solution.'
                : 'No solution: narrowing rules reached a dead end without guessing, proving this puzzle has no valid solution.',
            rawRange: [finalRaw, finalRaw],
            counterRawIndex: lastFrame ? lastFrame.rawIndex : -1,
            domains: lastFrame ? lastFrame.domains : cloneDomainMap(initDomains),
            guesses: lastFrame ? lastFrame.guesses : new Map(),
            prunedByCell: new Map(),
            newlyForced: [],
            causeCells: [],
            regionCells: [],
            focusCells: lastFrame ? lastFrame.emptyCells : [],
            emptyCells: lastFrame ? lastFrame.emptyCells : [],
            restoredByCell: new Map(),
            untracedCounts: new Map(),
            activeVar: lastFrame?.emptyCells?.[0] || null,
            depth: lastFrame ? lastFrame.depth : 0
        });
    } else if (result?.status === 'UNKNOWN') {
        const lastFrame = frames[frames.length - 1];
        const finalRaw = lastFrame
            ? (lastFrame.kind === 'conflict' ? Math.max(-1, lastFrame.rawIndex - 1) : lastFrame.rawIndex)
            : -1;
        pushLessonStep({
            kind: 'truncated',
            sentence: 'Search limit reached before finding a solution (status UNKNOWN). Earlier steps show only the recorded portion of the search.',
            rawRange: [finalRaw, finalRaw],
            counterRawIndex: lastFrame ? lastFrame.rawIndex : -1,
            domains: lastFrame ? lastFrame.domains : cloneDomainMap(initDomains),
            guesses: lastFrame ? lastFrame.guesses : new Map(),
            prunedByCell: new Map(),
            newlyForced: [],
            causeCells: [],
            regionCells: [],
            focusCells: [],
            emptyCells: lastFrame ? lastFrame.emptyCells : [],
            restoredByCell: new Map(),
            untracedCounts: new Map(),
            activeVar: null,
            depth: lastFrame ? lastFrame.depth : 0
        });
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result?.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'sudoku';
    timeline.geom = geom;
    timeline.givens = givens;
    return timeline;
}

// ---------- N-QUEENS LESSON ----------

const QUEEN_VAR_RE = /^q_(\d+)$/;
const DIAG_POS_RE = /^diag_pos_(\d+)$/;
const DIAG_NEG_RE = /^diag_neg_(\d+)$/;

export function getNQueensGeometry(model) {
    const rows = [];
    for (const v of model?.variables || []) {
        const m = QUEEN_VAR_RE.exec(String(v.name || ''));
        if (m) rows.push(Number(m[1]));
    }
    if (rows.length === 0) return null;
    rows.sort((a, b) => a - b);
    const n = rows.length;
    if (rows[0] !== 0 || rows[n - 1] !== n - 1) return null;
    return { n };
}

function describeNQueensConstraint(model, constraintIndex) {
    const con = model?.constraints?.[constraintIndex];
    if (!con) return null;
    if (con.type === 'allDifferent' && Array.isArray(con.vars) && con.vars.length > 0) {
        const first = con.vars[0];
        if (QUEEN_VAR_RE.test(first)) return { kind: 'col', vars: con.vars };
        if (DIAG_POS_RE.test(first)) return { kind: 'diag_pos', vars: con.vars };
        if (DIAG_NEG_RE.test(first)) return { kind: 'diag_neg', vars: con.vars };
    }
    if (con.type === 'linear' && Array.isArray(con.terms)) {
        const diagTerm = con.terms.find((t) => DIAG_POS_RE.test(t.var) || DIAG_NEG_RE.test(t.var));
        const qTerm = con.terms.find((t) => QUEEN_VAR_RE.test(t.var));
        if (diagTerm && qTerm) {
            const row = Number(QUEEN_VAR_RE.exec(qTerm.var)[1]);
            const isPos = DIAG_POS_RE.test(diagTerm.var);
            return {
                kind: isPos ? 'link_diag_pos' : 'link_diag_neg',
                row,
                diagVar: diagTerm.var,
                qVar: qTerm.var
            };
        }
    }
    return null;
}

function cloneAttackMap(m) {
    const out = new Map();
    for (const [k, v] of m.entries()) out.set(k, { ...v });
    return out;
}

function findFixedQueenOnCol(domains, n, col, excludeRow = -1) {
    for (let r = 0; r < n; r++) {
        if (r === excludeRow) continue;
        const d = domains.get(`q_${r}`);
        if (d && d.size === 1 && d.has(col)) return { row: r, col };
    }
    return null;
}

function findDiagonalAttacker(domains, n, isPos, diagVal, excludeRow = -1) {
    for (let r = 0; r < n; r++) {
        if (r === excludeRow) continue;
        const d = domains.get(`q_${r}`);
        if (d && d.size === 1) {
            const c = [...d][0];
            const dv = isPos ? c + r : c - r;
            if (dv === diagVal) return { kind: 'queen', row: r, col: c };
        }
    }
    const prefix = isPos ? 'diag_pos_' : 'diag_neg_';
    for (let r = 0; r < n; r++) {
        if (r === excludeRow) continue;
        const dd = domains.get(`${prefix}${r}`);
        if (dd && dd.size === 1 && dd.has(diagVal)) {
            return { kind: 'locked_row', row: r, col: null };
        }
    }
    return null;
}

// Replay every raw N-Queens step strictly from branch and payload.pruned.
// Attacked squares and reasons are recorded only when the engine trace removes a value from q_r.
function replayNQueensRawTrace(model, rawSteps, n) {
    const initDomains = new Map();
    for (const v of model.variables || []) {
        const s = new Set();
        for (let d = v.min; d <= v.max; d++) s.add(d);
        initDomains.set(v.name, s);
    }

    const stack = [{
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        attackReasons: new Map(),
        branchVar: null,
        branchVal: null,
        branchChoices: [],
        rawIndex: -1,
        lastRawIndex: -1
    }];

    let current = {
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        attackReasons: new Map()
    };

    const frames = [];
    const exactnessIssues = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const depth = typeof p.depth === 'number' ? p.depth : current.depth;
        const domainsBefore = cloneDomainMap(current.domains);
        const prevDepth = current.depth;

        let undoInfo = null;
        let frameDomains = null;
        let frameGuesses = null;
        let frameAttacks = null;
        const prunedQueens = new Map();
        const newlyForced = [];
        const emptyVars = [];
        const conDesc = p.constraintIndex !== undefined
            ? describeNQueensConstraint(model, p.constraintIndex)
            : null;

        if (s.kind === 'branch') {
            let failedBranch = null;
            if (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                while (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                    const popped = stack.pop();
                    if (popped.depth === depth + 1) failedBranch = popped;
                }
                const restoredSnap = stack[stack.length - 1];
                const prevFrame = frames[frames.length - 1];
                const prevShownDomains = prevFrame ? prevFrame.domains : domainsBefore;
                const restoredByRow = new Map();
                for (let r = 0; r < n; r++) {
                    const vn = `q_${r}`;
                    const restDom = restoredSnap.domains.get(vn);
                    const prevDom = prevShownDomains.get(vn);
                    const restoredCols = [];
                    for (const c of restDom || []) {
                        if (!prevDom || !prevDom.has(c)) restoredCols.push(c);
                    }
                    if (restoredCols.length > 0) {
                        restoredByRow.set(r, restoredCols.sort((a, b) => a - b));
                    }
                }
                undoInfo = {
                    targetDepth: depth,
                    fromDepth: prevDepth,
                    restoredRawIndex: restoredSnap.lastRawIndex,
                    failedVar: failedBranch?.branchVar || p.variable,
                    failedVal: failedBranch?.branchVal,
                    prevKind: prevFrame?.kind || null,
                    prevEmptyRows: prevFrame ? prevFrame.emptyRows : [],
                    restoredDomains: cloneDomainMap(restoredSnap.domains),
                    restoredGuesses: new Map(restoredSnap.guesses),
                    restoredAttacks: cloneAttackMap(restoredSnap.attackReasons),
                    restoredByRow
                };
            }

            const base = stack[stack.length - 1];
            const choicesBefore = sortedVals(base.domains.get(p.variable));
            const nextDomains = cloneDomainMap(base.domains);
            const nextGuesses = new Map(base.guesses);
            const nextAttacks = cloneAttackMap(base.attackReasons);
            const qm = QUEEN_VAR_RE.exec(String(p.variable || ''));
            if (p.variable !== undefined && p.value !== undefined) {
                if (qm) {
                    const r = Number(qm[1]);
                    const prevRowDom = base.domains.get(p.variable);
                    for (const otherC of prevRowDom || []) {
                        if (otherC !== p.value) {
                            nextAttacks.set(`${r},${otherC}`, { reason: 'row', byRow: r, byCol: p.value });
                        }
                    }
                }
                nextDomains.set(p.variable, new Set([p.value]));
                nextGuesses.set(p.variable, p.value);
            }

            current = { depth: depth + 1, domains: nextDomains, guesses: nextGuesses, attackReasons: nextAttacks };
            stack.push({
                depth: depth + 1,
                domains: cloneDomainMap(nextDomains),
                guesses: new Map(nextGuesses),
                attackReasons: cloneAttackMap(nextAttacks),
                branchVar: p.variable,
                branchVal: p.value,
                branchChoices: choicesBefore,
                rawIndex: i,
                lastRawIndex: i
            });
            frameDomains = cloneDomainMap(nextDomains);
            frameGuesses = new Map(nextGuesses);
            frameAttacks = cloneAttackMap(nextAttacks);
            frames.push({
                rawIndex: i,
                rawStep: s,
                kind: s.kind,
                depth: depth + 1,
                branchDepth: depth,
                conDesc: null,
                domainsBefore: cloneDomainMap(base.domains),
                domains: frameDomains,
                guesses: frameGuesses,
                attackReasons: frameAttacks,
                prunedQueens,
                newlyForced,
                emptyVars,
                emptyRows: [],
                hasPrunedOnConflict: false,
                branchVar: p.variable,
                branchVal: p.value,
                branchChoices: choicesBefore,
                undoInfo
            });
            continue;
        }

        let hasPrunedOnConflict = false;
        if (s.kind === 'propagate') {
            if (p.prunedTruncated) {
                exactnessIssues.push({ rawIndex: i, kind: 'pruned_truncated' });
            }
            const prunedEntries = extractPrunedEntries(p);
            for (const [vn, removed] of prunedEntries.entries()) {
                const dom = current.domains.get(vn);
                if (!dom) continue;
                const beforeSize = dom.size;
                const actualRemoved = [];
                for (const val of removed) {
                    if (dom.delete(val)) actualRemoved.push(val);
                }
                const qm = QUEEN_VAR_RE.exec(vn);
                if (qm && actualRemoved.length > 0) {
                    const r = Number(qm[1]);
                    actualRemoved.sort((a, b) => a - b);
                    prunedQueens.set(r, actualRemoved);
                    if (beforeSize > 1 && dom.size === 1) {
                        newlyForced.push({ row: r, col: [...dom][0] });
                    }
                }
            }
            // Attribute each pruned square strictly from the constraint that removed it.
            for (const [r, cols] of prunedQueens.entries()) {
                for (const c of cols) {
                    if (conDesc?.kind === 'col') {
                        const att = findFixedQueenOnCol(domainsBefore, n, c, r)
                            || findFixedQueenOnCol(current.domains, n, c, r);
                        current.attackReasons.set(`${r},${c}`, {
                            reason: 'col',
                            byRow: att ? att.row : null,
                            byCol: c
                        });
                    } else if (conDesc?.kind === 'link_diag_pos' || conDesc?.kind === 'link_diag_neg') {
                        const isPos = conDesc.kind === 'link_diag_pos';
                        const diagVal = isPos ? c + r : c - r;
                        const att = findDiagonalAttacker(domainsBefore, n, isPos, diagVal, r);
                        current.attackReasons.set(`${r},${c}`, {
                            reason: isPos ? 'diag_pos' : 'diag_neg',
                            byRow: att ? att.row : null,
                            byCol: att ? att.col : null
                        });
                    }
                }
            }
            stack[stack.length - 1].domains = cloneDomainMap(current.domains);
            stack[stack.length - 1].attackReasons = cloneAttackMap(current.attackReasons);
            stack[stack.length - 1].lastRawIndex = i;
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
            frameAttacks = cloneAttackMap(current.attackReasons);
        } else if (s.kind === 'conflict') {
            const prunedEntries = extractPrunedEntries(p);
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
            frameAttacks = cloneAttackMap(current.attackReasons);
            if (prunedEntries.size > 0) {
                hasPrunedOnConflict = true;
                for (const [vn, removed] of prunedEntries.entries()) {
                    const dom = frameDomains.get(vn);
                    if (!dom) continue;
                    const actualRemoved = [];
                    for (const val of removed) {
                        if (dom.delete(val)) actualRemoved.push(val);
                    }
                    const qm = QUEEN_VAR_RE.exec(vn);
                    if (qm && actualRemoved.length > 0) {
                        const r = Number(qm[1]);
                        actualRemoved.sort((a, b) => a - b);
                        prunedQueens.set(r, actualRemoved);
                        for (const c of actualRemoved) {
                            if (conDesc?.kind === 'link_diag_pos' || conDesc?.kind === 'link_diag_neg') {
                                const isPos = conDesc.kind === 'link_diag_pos';
                                const diagVal = isPos ? c + r : c - r;
                                const att = findDiagonalAttacker(domainsBefore, n, isPos, diagVal, r);
                                frameAttacks.set(`${r},${c}`, {
                                    reason: isPos ? 'diag_pos' : 'diag_neg',
                                    byRow: att ? att.row : null,
                                    byCol: att ? att.col : null
                                });
                            }
                        }
                    }
                }
            }
            if (p.domainSizes) {
                for (const [vn, expectedSize] of Object.entries(p.domainSizes)) {
                    if (expectedSize === 0 && frameDomains.has(vn)) {
                        emptyVars.push(vn);
                    }
                }
            }
        } else {
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
            frameAttacks = cloneAttackMap(current.attackReasons);
        }

        if ((s.kind !== 'conflict' || hasPrunedOnConflict) && p.domainSizes) {
            for (const [vn, expectedSize] of Object.entries(p.domainSizes)) {
                const dom = frameDomains.get(vn);
                if (dom && dom.size !== expectedSize) {
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'domain_size_mismatch',
                        variable: vn,
                        reconstructedSize: dom.size,
                        expectedSize
                    });
                }
            }
        }

        const emptyRows = emptyVars
            .map((vn) => QUEEN_VAR_RE.exec(vn))
            .filter(Boolean)
            .map((m) => Number(m[1]));

        frames.push({
            rawIndex: i,
            rawStep: s,
            kind: s.kind,
            depth: current.depth,
            conDesc,
            domainsBefore,
            domains: frameDomains,
            guesses: frameGuesses,
            attackReasons: frameAttacks,
            prunedQueens,
            newlyForced,
            emptyVars,
            emptyRows,
            hasPrunedOnConflict,
            undoInfo: null
        });
    }

    return { initDomains, frames, exactnessIssues };
}

function formatRowNums(rows) {
    const sorted = [...rows].sort((a, b) => a - b);
    if (sorted.length === 1) return `row ${sorted[0] + 1}`;
    return `rows ${formatList(sorted.map((r) => r + 1))}`;
}

function formatColNums(cols) {
    const sorted = [...cols].sort((a, b) => a - b);
    if (sorted.length === 1) return `column ${sorted[0] + 1}`;
    return `columns ${formatList(sorted.map((c) => c + 1))}`;
}

function formatForcedQueens(entries) {
    const parts = entries.map((f) => `row ${f.row + 1} into column ${f.col + 1}`);
    return formatList(parts);
}

function buildNQueensPropagateSentence(frame, n) {
    const con = frame.conDesc;
    const prunedEntries = [...frame.prunedQueens.entries()].sort((a, b) => a[0] - b[0]);
    const causeSquares = [];
    const forcedMap = new Map(frame.newlyForced.map((f) => [f.row, f.col]));

    if (con?.kind === 'link_diag_pos' || con?.kind === 'link_diag_neg') {
        const isPos = con.kind === 'link_diag_pos';
        const diagDir = isPos ? 'up-right' : 'down-right';
        const [r, cols] = prunedEntries[0];
        const colText = formatColNums(cols);
        const attackers = [];
        const lockedRows = [];
        for (const c of cols) {
            const diagVal = isPos ? c + r : c - r;
            const att = findDiagonalAttacker(frame.domainsBefore, n, isPos, diagVal, r);
            if (att?.kind === 'queen') {
                if (!attackers.some((a) => a.row === att.row && a.col === att.col)) {
                    attackers.push(att);
                    causeSquares.push({ row: att.row, col: att.col });
                }
            } else if (att?.kind === 'locked_row') {
                if (!lockedRows.includes(att.row)) lockedRows.push(att.row);
            }
        }
        const forcedCol = forcedMap.get(r);
        const forcedTail = forcedCol !== undefined
            ? `, forcing row ${r + 1}'s queen into column ${forcedCol + 1}`
            : '';

        let sentence = '';
        if (attackers.length === 1) {
            const a = attackers[0];
            sentence = `The queen in row ${a.row + 1}, column ${a.col + 1} attacks this ${diagDir} diagonal, so row ${r + 1} cannot use ${colText}${forcedTail}.`;
        } else if (attackers.length > 1) {
            const queenList = formatList(attackers.map((a) => `row ${a.row + 1}, column ${a.col + 1}`));
            sentence = `The queens in ${queenList} attack these ${diagDir} diagonals, so row ${r + 1} cannot use ${colText}${forcedTail}.`;
        } else if (lockedRows.length > 0) {
            sentence = `${formatRowNums(lockedRows)[0].toUpperCase()}${formatRowNums(lockedRows).slice(1)} is already locked onto this ${diagDir} diagonal, so row ${r + 1} cannot use ${colText}${forcedTail}.`;
        } else {
            sentence = `Regin's ${diagDir} diagonal rule rules out ${colText} in row ${r + 1}${forcedTail}.`;
        }

        return {
            kind: frame.newlyForced.length > 0 ? 'forced' : 'narrow',
            sentence,
            causeSquares,
            attackKind: isPos ? 'diag_pos' : 'diag_neg'
        };
    }

    // Column AllDifferent propagation.
    const allRemovedCols = [...new Set(prunedEntries.flatMap(([, cols]) => cols))].sort((a, b) => a - b);
    const fixedBeforeAttackers = [];
    const fixedBeforeCols = new Set();
    for (const c of allRemovedCols) {
        const att = findFixedQueenOnCol(frame.domainsBefore, n, c);
        if (att) {
            fixedBeforeAttackers.push(att);
            fixedBeforeCols.add(c);
            causeSquares.push({ row: att.row, col: att.col });
        }
    }

    const forcedColsInStep = new Set(frame.newlyForced.map((f) => f.col));
    const cascadeCols = allRemovedCols.filter((c) => !fixedBeforeCols.has(c) && forcedColsInStep.has(c));
    const usedRegin = String(frame.rawStep?.note || '').includes('Regin');
    const isReginHall = usedRegin && allRemovedCols.some((c) => !fixedBeforeCols.has(c) && !forcedColsInStep.has(c));

    let sentence = '';
    if (isReginHall) {
        const affectedRows = prunedEntries.map(([r]) => r);
        const forcedTail = frame.newlyForced.length > 0
            ? `, forcing ${formatForcedQueens(frame.newlyForced)}`
            : '';
        sentence = `Regin's column rule spots a locked set of columns and removes ${formatColNums(allRemovedCols)} from ${formatRowNums(affectedRows)}${forcedTail}.`;
    } else if (cascadeCols.length > 0 && fixedBeforeAttackers.length > 0) {
        const a = fixedBeforeAttackers[0];
        const initialForced = frame.newlyForced.filter((f) => {
            const pruned = frame.prunedQueens.get(f.row) || [];
            return pruned.length > 0 && pruned.every((c) => fixedBeforeCols.has(c));
        });
        const initRows = new Set(initialForced.map((f) => f.row));
        const chainedForced = frame.newlyForced.filter((f) => !initRows.has(f.row));
        const lead = fixedBeforeAttackers.length === 1
            ? `The queen in row ${a.row + 1}, column ${a.col + 1} attacks column ${a.col + 1}`
            : `The queens in ${formatList(fixedBeforeAttackers.map((q) => `row ${q.row + 1}, column ${q.col + 1}`))} attack ${formatColNums([...fixedBeforeCols])}`;
        const initText = initialForced.length > 0
            ? `, forcing ${formatForcedQueens(initialForced)}`
            : '';
        const chainParts = [];
        if (chainedForced.length > 0) chainParts.push(`force ${formatForcedQueens(chainedForced)}`);
        const narrowedOnly = prunedEntries.map(([r]) => r).filter((r) => !forcedMap.has(r));
        if (narrowedOnly.length > 0) chainParts.push(`narrow ${formatRowNums(narrowedOnly)}`);
        const chainTail = chainParts.length > 0 ? `, which cascades in columns to ${chainParts.join(' and ')}` : '';
        sentence = `${lead}${initText}${chainTail}.`;
    } else if (fixedBeforeAttackers.length === 1) {
        const a = fixedBeforeAttackers[0];
        const affectedRows = prunedEntries.map(([r]) => r);
        const forcedTail = frame.newlyForced.length > 0
            ? `, forcing ${formatForcedQueens(frame.newlyForced)}`
            : '';
        sentence = `The queen in row ${a.row + 1}, column ${a.col + 1} attacks column ${a.col + 1}, so ${formatRowNums(affectedRows)} cannot use column ${a.col + 1}${forcedTail}.`;
    } else if (fixedBeforeAttackers.length > 1) {
        const qList = formatList(fixedBeforeAttackers.map((q) => `row ${q.row + 1}, column ${q.col + 1}`));
        const affectedRows = prunedEntries.map(([r]) => r);
        const forcedTail = frame.newlyForced.length > 0
            ? `, forcing ${formatForcedQueens(frame.newlyForced)}`
            : '';
        sentence = `The queens in ${qList} attack ${formatColNums([...fixedBeforeCols])}, narrowing ${formatRowNums(affectedRows)}${forcedTail}.`;
    } else {
        const affectedRows = prunedEntries.map(([r]) => r);
        const forcedTail = frame.newlyForced.length > 0
            ? `, forcing ${formatForcedQueens(frame.newlyForced)}`
            : '';
        sentence = `Column rules remove ${formatColNums(allRemovedCols)} from ${formatRowNums(affectedRows)}${forcedTail}.`;
    }

    return {
        kind: frame.newlyForced.length > 0 ? 'forced' : 'narrow',
        sentence,
        causeSquares,
        attackKind: 'col'
    };
}

function buildNQueensConflictSentence(frame, n) {
    const con = frame.conDesc;
    const causeSquares = [];
    const conflictRows = [...frame.emptyRows];

    if (con?.kind === 'link_diag_pos' || con?.kind === 'link_diag_neg') {
        const isPos = con.kind === 'link_diag_pos';
        const diagDir = isPos ? 'up-right' : 'down-right';
        const r = con.row;
        if (!conflictRows.includes(r)) conflictRows.push(r);
        const prunedCols = frame.prunedQueens.get(r) || [];
        const c = prunedCols[0];
        if (c !== undefined) {
            const diagVal = isPos ? c + r : c - r;
            const att = findDiagonalAttacker(frame.domainsBefore, n, isPos, diagVal, r);
            if (att?.kind === 'queen') {
                causeSquares.push({ row: att.row, col: att.col });
                return {
                    sentence: `Dead end: row ${r + 1} has no safe square left because the queen in row ${att.row + 1}, column ${att.col + 1} attacks column ${c + 1} along the ${diagDir} diagonal.`,
                    causeSquares,
                    conflictRows
                };
            }
        }
        return {
            sentence: `Dead end: row ${r + 1} has no safe square left along the ${diagDir} diagonal.`,
            causeSquares,
            conflictRows
        };
    }

    if (con?.kind === 'diag_pos' || con?.kind === 'diag_neg') {
        const isPos = con.kind === 'diag_pos';
        const diagDir = isPos ? 'up-right' : 'down-right';
        const byDiag = new Map();
        for (let r = 0; r < n; r++) {
            const d = frame.domainsBefore.get(`q_${r}`);
            if (d && d.size === 1) {
                const c = [...d][0];
                const dv = isPos ? c + r : c - r;
                if (!byDiag.has(dv)) byDiag.set(dv, []);
                byDiag.get(dv).push({ row: r, col: c });
            }
        }
        for (const pair of byDiag.values()) {
            if (pair.length >= 2) {
                const [a, b] = pair;
                causeSquares.push(a, b);
                if (!conflictRows.includes(a.row)) conflictRows.push(a.row);
                if (!conflictRows.includes(b.row)) conflictRows.push(b.row);
                return {
                    sentence: `Dead end on a ${diagDir} diagonal: the queens in row ${a.row + 1}, column ${a.col + 1} and row ${b.row + 1}, column ${b.col + 1} attack each other.`,
                    causeSquares,
                    conflictRows
                };
            }
        }
        const diagEmpty = frame.emptyVars
            .map((vn) => (isPos ? DIAG_POS_RE.exec(vn) : DIAG_NEG_RE.exec(vn)))
            .filter(Boolean)
            .map((m) => Number(m[1]));
        if (diagEmpty.length > 0) {
            const er = diagEmpty[0];
            if (!conflictRows.includes(er)) conflictRows.push(er);
            return {
                sentence: `Dead end: row ${er + 1} has no free ${diagDir} diagonal left.`,
                causeSquares,
                conflictRows
            };
        }
        return {
            sentence: `Dead end on ${diagDir} diagonals: not enough free ${diagDir} diagonals remain for the remaining rows.`,
            causeSquares,
            conflictRows
        };
    }

    if (frame.emptyRows.length > 0) {
        const er = frame.emptyRows[0];
        return {
            sentence: `Dead end: row ${er + 1} has no safe square left because all remaining columns are already taken.`,
            causeSquares,
            conflictRows
        };
    }
    return {
        sentence: 'Dead end: not enough free columns remain for the unplaced rows.',
        causeSquares,
        conflictRows
    };
}

export function buildNQueensLesson(model, result) {
    const geom = getNQueensGeometry(model);
    if (!geom) return null;
    const { n } = geom;

    const rawSteps = result?.trace?.steps || [];
    const { initDomains, frames, exactnessIssues } = replayNQueensRawTrace(model, rawSteps, n);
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

    const article = n === 8 ? 'an' : 'a';
    const startSentence = n === 1
        ? 'Start: place 1 queen on a 1x1 board. Row 1 already has only column 1 open.'
        : `Start: place ${n} queens on ${article} ${n}x${n} board, one per row, so no two share a column or diagonal. All ${n} squares in every row start open.`;

    pushLessonStep({
        kind: 'start',
        sentence: startSentence,
        rawRange: [-1, -1],
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        attackReasons: new Map(),
        prunedQueens: new Map(),
        newlyForced: [],
        causeSquares: [],
        conflictRows: [],
        restoredByRow: new Map(),
        activeRow: null,
        depth: 0
    });

    let solutionCounter = 0;

    for (let i = 0; i < frames.length; i++) {
        const f = frames[i];

        if (f.kind === 'propagate') {
            // Skip internal diag_pos / diag_neg bookkeeping steps that do not change any board row q_r.
            if (f.prunedQueens.size === 0) {
                rawToLessonIndex.set(f.rawIndex, Math.max(0, lessonSteps.length - 1));
                continue;
            }
            const info = buildNQueensPropagateSentence(f, n);
            pushLessonStep({
                kind: info.kind,
                rawKind: f.kind,
                sentence: info.sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                attackReasons: f.attackReasons,
                prunedQueens: f.prunedQueens,
                newlyForced: f.newlyForced,
                causeSquares: info.causeSquares,
                conflictRows: [],
                restoredByRow: new Map(),
                activeRow: f.newlyForced[0]?.row ?? [...f.prunedQueens.keys()][0] ?? null,
                depth: f.depth
            });
            continue;
        }

        if (f.kind === 'branch') {
            if (f.undoInfo) {
                const u = f.undoInfo;
                const fm = QUEEN_VAR_RE.exec(String(u.failedVar || ''));
                const fr = fm ? Number(fm[1]) : 0;
                const fc = u.failedVal;
                const queenDesc = fc !== undefined ? `row ${fr + 1}, column ${fc + 1}` : `row ${fr + 1}`;
                const restoredRows = u.restoredByRow.size;
                let undoSentence = '';
                if (u.prevKind === 'solution') {
                    undoSentence = `Solution saved. Undo the queen in ${queenDesc} to look for more solutions.`;
                } else if (u.prevEmptyRows.length > 0) {
                    undoSentence = `Row ${u.prevEmptyRows[0] + 1} has no safe square left. Undo the queen in ${queenDesc}.`;
                } else {
                    const restoreNote = restoredRows > 0
                        ? `, restoring open squares in ${restoredRows} ${restoredRows === 1 ? 'row' : 'rows'}`
                        : '';
                    undoSentence = `Undo the queen in ${queenDesc}: that choice hit a dead end${restoreNote}.`;
                }

                pushLessonStep({
                    kind: 'backtrack',
                    sentence: undoSentence,
                    rawRange: [u.restoredRawIndex, u.restoredRawIndex],
                    counterRawIndex: Math.max(0, f.rawIndex - 1),
                    domains: u.restoredDomains,
                    guesses: u.restoredGuesses,
                    attackReasons: u.restoredAttacks,
                    prunedQueens: new Map(),
                    newlyForced: [],
                    causeSquares: [],
                    conflictRows: [],
                    restoredByRow: u.restoredByRow,
                    activeRow: fr,
                    depth: u.targetDepth
                });
            }

            const qm = QUEEN_VAR_RE.exec(String(f.branchVar || ''));
            const r = qm ? Number(qm[1]) : 0;
            const c = f.branchVal;
            const colsList = formatList(f.branchChoices.map((col) => col + 1), 'or');
            let guessSentence = '';
            if (f.undoInfo) {
                guessSentence = `Try the next open square in row ${r + 1}: place a queen in column ${c + 1} (choices were columns ${colsList}).`;
            } else if (f.branchChoices.length === n) {
                guessSentence = `No row is forced yet. Place a queen in row ${r + 1}, column ${c + 1} (choices: columns ${colsList}).`;
            } else {
                guessSentence = `Stuck: no row has only one open square left. Row ${r + 1} has the fewest open squares (columns ${colsList}), so place a queen in column ${c + 1}.`;
            }

            const stepIdx = pushLessonStep({
                kind: 'guess',
                sentence: guessSentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                attackReasons: f.attackReasons,
                prunedQueens: new Map(),
                newlyForced: [],
                causeSquares: [{ row: r, col: c }],
                conflictRows: [],
                restoredByRow: new Map(),
                activeRow: r,
                depth: f.depth,
                branchVar: f.branchVar,
                branchVal: c,
                branchLabel: `R${r + 1}, C${c + 1}`,
                branchDepth: f.branchDepth
            });
            rawToLessonIndex.set(f.rawIndex, stepIdx);
            continue;
        }

        if (f.kind === 'conflict') {
            const info = buildNQueensConflictSentence(f, n);
            pushLessonStep({
                kind: 'conflict',
                sentence: info.sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                attackReasons: f.attackReasons,
                prunedQueens: f.prunedQueens,
                newlyForced: [],
                causeSquares: info.causeSquares,
                conflictRows: info.conflictRows,
                restoredByRow: new Map(),
                activeRow: info.conflictRows[0] ?? null,
                depth: f.depth,
                hasPrunedOnConflict: f.hasPrunedOnConflict
            });
            continue;
        }

        if (f.kind === 'solution') {
            solutionCounter += 1;
            const placedCols = [];
            for (let r = 0; r < n; r++) {
                const d = f.domains.get(`q_${r}`);
                if (d && d.size === 1) placedCols.push([...d][0] + 1);
            }
            const prefix = solutionCounter > 1 ? `Solution #${solutionCounter} found!` : 'Solved!';
            pushLessonStep({
                kind: 'solution',
                sentence: `${prefix} All ${n} queens are placed (columns ${placedCols.join(', ')}), with no two sharing a row, column, or diagonal.`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                attackReasons: f.attackReasons,
                prunedQueens: new Map(),
                newlyForced: [],
                causeSquares: [],
                conflictRows: [],
                restoredByRow: new Map(),
                activeRow: null,
                depth: f.depth,
                isSolution: true
            });
        }
    }

    if (result?.trace?.truncated) {
        const lastFrame = frames[frames.length - 1];
        if (lastFrame && lastFrame.kind !== 'solution') {
            const truncRaw = (lastFrame.kind === 'conflict' && !lastFrame.hasPrunedOnConflict)
                ? Math.max(-1, lastFrame.rawIndex - 1)
                : lastFrame.rawIndex;
            pushLessonStep({
                kind: 'truncated',
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. The solver finished with status ${result.status}; earlier steps show only the recorded portion of the search.`,
                rawRange: [truncRaw, truncRaw],
                counterRawIndex: lastFrame.rawIndex,
                domains: lastFrame.domains,
                guesses: lastFrame.guesses,
                attackReasons: lastFrame.attackReasons,
                prunedQueens: new Map(),
                newlyForced: [],
                causeSquares: [],
                conflictRows: lastFrame.emptyRows,
                restoredByRow: new Map(),
                activeRow: null,
                depth: lastFrame.depth
            });
        }
    } else if (result?.status === 'INFEASIBLE' && frames.length > 0) {
        const lastFrame = frames[frames.length - 1];
        const finalRaw = (lastFrame.kind === 'conflict' && !lastFrame.hasPrunedOnConflict)
            ? Math.max(-1, lastFrame.rawIndex - 1)
            : lastFrame.rawIndex;
        pushLessonStep({
            kind: 'infeasible',
            sentence: `No solution exists for ${n}-Queens: every starting column in row 1 leads to a dead end.`,
            rawRange: [finalRaw, finalRaw],
            counterRawIndex: lastFrame.rawIndex,
            domains: lastFrame.domains,
            guesses: lastFrame.guesses,
            attackReasons: lastFrame.attackReasons,
            prunedQueens: new Map(),
            newlyForced: [],
            causeSquares: [],
            conflictRows: lastFrame.emptyRows,
            restoredByRow: new Map(),
            activeRow: null,
            depth: lastFrame.depth
        });
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result?.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'nqueens';
    timeline.nQueensGeom = geom;
    return timeline;
}

// ---------- WORKER ASSIGNMENT LESSON ----------

const ASSIGN_VAR_RE = /^assign_([^_]+)_([^_]+)$/;

function capWord(word) {
    const s = String(word || '');
    return s ? s[0].toUpperCase() + s.slice(1) : '';
}

export function parseAssignVar(name) {
    const m = ASSIGN_VAR_RE.exec(String(name || ''));
    if (!m) return null;
    return { worker: m[1], task: m[2] };
}

export function getWorkerGeometry(model) {
    const workers = [];
    const tasks = [];
    const seenW = new Set();
    const seenT = new Set();
    for (const v of model?.variables || []) {
        const parsed = parseAssignVar(v.name);
        if (!parsed) return null;
        if (!seenW.has(parsed.worker)) {
            seenW.add(parsed.worker);
            workers.push(parsed.worker);
        }
        if (!seenT.has(parsed.task)) {
            seenT.add(parsed.task);
            tasks.push(parsed.task);
        }
    }
    if (workers.length === 0 || tasks.length === 0) return null;

    const costByVar = new Map();
    for (const term of model?.objective?.terms || []) {
        costByVar.set(term.var, term.coeff);
    }

    const constraints = (model.constraints || []).map((con) => {
        if (con.type === 'exactlyOne' && Array.isArray(con.literals)) {
            const vars = con.literals.map((l) => l.var);
            const parsed = vars.map(parseAssignVar).filter(Boolean);
            if (parsed.length === vars.length && parsed.length > 0) {
                if (parsed.every((p) => p.worker === parsed[0].worker)) {
                    return { kind: 'worker', worker: parsed[0].worker, vars };
                }
                if (parsed.every((p) => p.task === parsed[0].task)) {
                    return { kind: 'task', task: parsed[0].task, vars };
                }
            }
        }
        if (con.type === 'implication' && con.antecedent?.var && con.consequent?.var) {
            return {
                kind: 'implication',
                antecedentVar: con.antecedent.var,
                consequentVar: con.consequent.var
            };
        }
        return { kind: 'other' };
    });

    const implications = constraints.filter((c) => c.kind === 'implication');
    return { workers, tasks, costByVar, constraints, implications };
}

function computeChosenCost(domains, costByVar) {
    let total = 0;
    for (const [vn, dom] of domains.entries()) {
        if (dom.size === 1 && dom.has(1)) {
            total += costByVar.get(vn) ?? 0;
        }
    }
    return total;
}

function formatPlanSummary(domains, geom) {
    const parts = [];
    for (const w of geom.workers) {
        for (const t of geom.tasks) {
            const vn = `assign_${w}_${t}`;
            const dom = domains.get(vn);
            if (dom && dom.size === 1 && dom.has(1)) {
                parts.push(`${capWord(w)}: ${capWord(t)} (${geom.costByVar.get(vn) ?? '?'})`);
            }
        }
    }
    return parts.join(', ');
}

function formatBoundCrossedList(prunedEntries, geom) {
    if (prunedEntries.length <= 3) {
        return formatList(prunedEntries.map(([vn]) => {
            const p = parseAssignVar(vn);
            const cost = geom.costByVar.get(vn);
            return `${capWord(p.worker)} on ${capWord(p.task)} (cost ${cost})`;
        }));
    }
    const byWorker = new Map();
    for (const [vn] of prunedEntries) {
        const p = parseAssignVar(vn);
        if (!byWorker.has(p.worker)) byWorker.set(p.worker, []);
        byWorker.get(p.worker).push(capWord(p.task));
    }
    const groups = [];
    for (const w of geom.workers) {
        const list = byWorker.get(w);
        if (list && list.length > 0) {
            groups.push(`${capWord(w)} (${list.join(', ')})`);
        }
    }
    return formatList(groups);
}

// Replay every Worker Assignment raw step strictly from branch and payload.pruned.
function replayWorkerRawTrace(model, rawSteps, geom) {
    const initDomains = new Map();
    for (const v of model.variables || []) {
        const s = new Set();
        for (let d = v.min; d <= v.max; d++) s.add(d);
        initDomains.set(v.name, s);
    }

    const stack = [{
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        crossReasons: new Map(),
        branchVar: null,
        branchVal: null,
        rawIndex: -1,
        lastRawIndex: -1
    }];

    let current = {
        depth: 0,
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        crossReasons: new Map()
    };

    let incumbentObj = null;
    let bestIncumbentFrame = null;
    const frames = [];
    const exactnessIssues = [];

    for (let i = 0; i < rawSteps.length; i++) {
        const s = rawSteps[i];
        const p = s.payload || {};
        const depth = typeof p.depth === 'number' ? p.depth : current.depth;
        const domainsBefore = cloneDomainMap(current.domains);

        if (p.incumbentObjective !== undefined && p.incumbentObjective !== null) {
            incumbentObj = p.incumbentObjective;
        }

        let undoInfo = null;
        let frameDomains = null;
        let frameGuesses = null;
        let frameReasons = null;
        const prunedByVar = new Map();
        const newlyForced = [];
        const conDesc = p.constraintKind === 'objectiveBound'
            ? { kind: 'objectiveBound' }
            : (p.constraintIndex !== undefined ? geom.constraints[p.constraintIndex] : null);

        if (s.kind === 'branch') {
            let failedBranch = null;
            if (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                while (stack.length > 1 && stack[stack.length - 1].depth > depth) {
                    const popped = stack.pop();
                    if (popped.depth === depth + 1) failedBranch = popped;
                }
                const restoredSnap = stack[stack.length - 1];
                const prevFrame = frames[frames.length - 1];
                const prevShownDomains = prevFrame ? prevFrame.domains : domainsBefore;
                const restoredVars = [];
                for (const [vn, restDom] of restoredSnap.domains.entries()) {
                    const prevDom = prevShownDomains.get(vn);
                    if (restDom.size > (prevDom?.size ?? 0)) {
                        restoredVars.push(vn);
                    }
                }
                undoInfo = {
                    targetDepth: depth,
                    restoredRawIndex: restoredSnap.lastRawIndex,
                    failedVar: failedBranch?.branchVar || p.variable,
                    failedVal: failedBranch?.branchVal,
                    prevKind: prevFrame?.kind || null,
                    prevIncumbentVal: prevFrame?.kind === 'incumbent' ? prevFrame.incumbentValue : null,
                    incumbentAtUndo: incumbentObj,
                    restoredDomains: cloneDomainMap(restoredSnap.domains),
                    restoredGuesses: new Map(restoredSnap.guesses),
                    restoredReasons: new Map(restoredSnap.crossReasons),
                    restoredVars
                };
            }

            const base = stack[stack.length - 1];
            const nextDomains = cloneDomainMap(base.domains);
            const nextGuesses = new Map(base.guesses);
            const nextReasons = new Map(base.crossReasons);
            if (p.variable !== undefined && p.value !== undefined) {
                nextDomains.set(p.variable, new Set([p.value]));
                nextGuesses.set(p.variable, p.value);
                if (p.value === 0) nextReasons.set(p.variable, 'guess');
            }
            current = { depth: depth + 1, domains: nextDomains, guesses: nextGuesses, crossReasons: nextReasons };
            stack.push({
                depth: depth + 1,
                domains: cloneDomainMap(nextDomains),
                guesses: new Map(nextGuesses),
                crossReasons: new Map(nextReasons),
                branchVar: p.variable,
                branchVal: p.value,
                rawIndex: i,
                lastRawIndex: i
            });
            frameDomains = cloneDomainMap(nextDomains);
            frameGuesses = new Map(nextGuesses);
            frameReasons = new Map(nextReasons);

            frames.push({
                rawIndex: i,
                rawStep: s,
                kind: s.kind,
                depth: depth + 1,
                branchDepth: depth,
                conDesc: null,
                domainsBefore: cloneDomainMap(base.domains),
                domains: frameDomains,
                guesses: frameGuesses,
                crossReasons: frameReasons,
                prunedByVar,
                newlyForced,
                incumbentObj,
                chosenCost: computeChosenCost(frameDomains, geom.costByVar),
                objectiveBound: null,
                objectiveCutoff: null,
                branchVar: p.variable,
                branchVal: p.value,
                undoInfo
            });
            continue;
        }

        if (s.kind === 'propagate' || s.kind === 'prune') {
            if (p.prunedTruncated) {
                exactnessIssues.push({ rawIndex: i, kind: 'pruned_truncated' });
            }
            const prunedEntries = extractPrunedEntries(p);
            for (const [vn, removed] of prunedEntries.entries()) {
                const dom = current.domains.get(vn);
                if (!dom) continue;
                const beforeSize = dom.size;
                const actualRemoved = [];
                for (const val of removed) {
                    if (dom.delete(val)) actualRemoved.push(val);
                }
                if (actualRemoved.length > 0) {
                    prunedByVar.set(vn, actualRemoved.sort((a, b) => a - b));
                    if (beforeSize > 1 && dom.size === 1) {
                        const forcedVal = [...dom][0];
                        newlyForced.push({ varName: vn, value: forcedVal });
                        if (forcedVal === 0) {
                            const reason = conDesc?.kind === 'objectiveBound'
                                ? 'bound'
                                : (conDesc?.kind || 'rule');
                            current.crossReasons.set(vn, reason);
                        }
                    }
                }
            }
            if (s.kind === 'propagate') {
                stack[stack.length - 1].domains = cloneDomainMap(current.domains);
                stack[stack.length - 1].crossReasons = new Map(current.crossReasons);
                stack[stack.length - 1].lastRawIndex = i;
            }
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
            frameReasons = new Map(current.crossReasons);
        } else {
            frameDomains = cloneDomainMap(current.domains);
            frameGuesses = new Map(current.guesses);
            frameReasons = new Map(current.crossReasons);
        }

        if (s.kind === 'incumbent') {
            const val = p.value ?? p.incumbentObjective ?? computeChosenCost(frameDomains, geom.costByVar);
            incumbentObj = val;
        }

        if (s.kind !== 'conflict' && p.domainSizes) {
            for (const [vn, expectedSize] of Object.entries(p.domainSizes)) {
                const dom = frameDomains.get(vn);
                if (dom && dom.size !== expectedSize) {
                    exactnessIssues.push({
                        rawIndex: i,
                        kind: 'domain_size_mismatch',
                        variable: vn,
                        reconstructedSize: dom.size,
                        expectedSize
                    });
                }
            }
        }

        const frame = {
            rawIndex: i,
            rawStep: s,
            kind: s.kind,
            depth: current.depth,
            conDesc,
            domainsBefore,
            domains: frameDomains,
            guesses: frameGuesses,
            crossReasons: frameReasons,
            prunedByVar,
            newlyForced,
            incumbentObj,
            incumbentValue: s.kind === 'incumbent' ? (p.value ?? incumbentObj) : null,
            chosenCost: computeChosenCost(frameDomains, geom.costByVar),
            objectiveBound: p.objectiveBound ?? null,
            objectiveCutoff: p.objectiveCutoff ?? null,
            undoInfo: null
        };
        if (s.kind === 'incumbent' && (!bestIncumbentFrame || frame.incumbentValue < bestIncumbentFrame.incumbentValue)) {
            bestIncumbentFrame = frame;
        }
        frames.push(frame);
    }

    return { initDomains, frames, bestIncumbentFrame, exactnessIssues };
}

function buildWorkerPropagateSentence(frame, geom) {
    const con = frame.conDesc;
    const prunedEntries = [...frame.prunedByVar.entries()];
    const forcedOnes = frame.newlyForced.filter((f) => f.value === 1);
    const crossedOut = frame.newlyForced.filter((f) => f.value === 0);
    const causeVars = [];

    if (con?.kind === 'objectiveBound') {
        const lb = frame.objectiveBound ?? frame.chosenCost;
        const inc = frame.incumbentObj;
        const cutoff = frame.objectiveCutoff ?? (inc !== null ? inc - 1 : null);
        const crossedDesc = formatBoundCrossedList(prunedEntries, geom);
        const sentence = `Cost bound: current choices already cost ${lb}. To beat the best plan of ${inc} (need at most ${cutoff}), cross out ${crossedDesc}.`;
        return { kind: 'bound', sentence, causeVars, groupVars: [] };
    }

    if (con?.kind === 'implication') {
        const ant = parseAssignVar(con.antecedentVar);
        const cons = parseAssignVar(con.consequentVar);
        const consCost = geom.costByVar.get(con.consequentVar);
        if (forcedOnes.some((f) => f.varName === con.consequentVar)) {
            causeVars.push(con.antecedentVar);
            return {
                kind: 'forced',
                sentence: `Extra rule: because ${capWord(ant.worker)} took ${capWord(ant.task)}, ${capWord(cons.worker)} must take ${capWord(cons.task)} (cost ${consCost}).`,
                causeVars,
                groupVars: [con.antecedentVar, con.consequentVar]
            };
        }
        causeVars.push(con.consequentVar);
        return {
            kind: 'narrow',
            sentence: `Extra rule: because ${capWord(cons.worker)} cannot take ${capWord(cons.task)}, cross out ${capWord(ant.task)} for ${capWord(ant.worker)}.`,
            causeVars,
            groupVars: [con.antecedentVar, con.consequentVar]
        };
    }

    if (con?.kind === 'worker') {
        const workerName = capWord(con.worker);
        if (forcedOnes.length === 1) {
            const fn = forcedOnes[0].varName;
            const parsed = parseAssignVar(fn);
            const cost = geom.costByVar.get(fn);
            return {
                kind: 'forced',
                sentence: `${workerName} has only one open task left, forcing ${workerName} onto ${capWord(parsed.task)} (cost ${cost}).`,
                causeVars,
                groupVars: con.vars
            };
        }
        const chosenVar = con.vars.find((vn) => {
            const d = frame.domainsBefore.get(vn);
            return d && d.size === 1 && d.has(1);
        });
        if (chosenVar) causeVars.push(chosenVar);
        const chosenTask = chosenVar ? capWord(parseAssignVar(chosenVar).task) : 'a task';
        const crossedTasks = formatList(crossedOut.map((f) => capWord(parseAssignVar(f.varName).task)));
        return {
            kind: 'narrow',
            sentence: `${workerName} is already assigned to ${chosenTask}, crossing out ${crossedTasks} for ${workerName}.`,
            causeVars,
            groupVars: con.vars
        };
    }

    if (con?.kind === 'task') {
        const taskName = capWord(con.task);
        if (forcedOnes.length === 1) {
            const fn = forcedOnes[0].varName;
            const parsed = parseAssignVar(fn);
            const cost = geom.costByVar.get(fn);
            return {
                kind: 'forced',
                sentence: `${capWord(parsed.worker)} is the only worker left for ${taskName}, forcing ${capWord(parsed.worker)} onto ${taskName} (cost ${cost}).`,
                causeVars,
                groupVars: con.vars
            };
        }
        const chosenVar = con.vars.find((vn) => {
            const d = frame.domainsBefore.get(vn);
            return d && d.size === 1 && d.has(1);
        });
        if (chosenVar) causeVars.push(chosenVar);
        const chosenWorker = chosenVar ? capWord(parseAssignVar(chosenVar).worker) : 'Another worker';
        const crossedWorkers = formatList(crossedOut.map((f) => capWord(parseAssignVar(f.varName).worker)));
        return {
            kind: 'narrow',
            sentence: `${chosenWorker} already has ${taskName}, crossing out ${taskName} for ${crossedWorkers}.`,
            causeVars,
            groupVars: con.vars
        };
    }

    return {
        kind: forcedOnes.length > 0 ? 'forced' : 'narrow',
        sentence: `Rules narrow ${prunedEntries.length} assignment ${prunedEntries.length === 1 ? 'option' : 'options'}.`,
        causeVars,
        groupVars: []
    };
}

export function buildWorkerLesson(model, result) {
    const geom = getWorkerGeometry(model);
    if (!geom) return null;

    const rawSteps = result?.trace?.steps || [];
    const { initDomains, frames, bestIncumbentFrame, exactnessIssues } = replayWorkerRawTrace(model, rawSteps, geom);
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

    const workerList = formatList(geom.workers.map(capWord));
    const taskList = formatList(geom.tasks.map(capWord));
    let extraRuleText = '';
    if (geom.implications.length > 0) {
        const imp = geom.implications[0];
        const ant = parseAssignVar(imp.antecedentVar);
        const cons = parseAssignVar(imp.consequentVar);
        extraRuleText = ` Extra rule: if ${capWord(ant.worker)} takes ${capWord(ant.task)}, ${capWord(cons.worker)} must take ${capWord(cons.task)}.`;
    }

    pushLessonStep({
        kind: 'start',
        sentence: `Start: assign ${workerList} to ${taskList} (one task each) at minimum total cost.${extraRuleText}`,
        rawRange: [-1, -1],
        domains: cloneDomainMap(initDomains),
        guesses: new Map(),
        crossReasons: new Map(),
        prunedByVar: new Map(),
        newlyForced: [],
        causeVars: [],
        groupVars: [],
        conflictVars: [],
        restoredVars: [],
        chosenCost: 0,
        incumbentObj: null,
        objectiveCutoff: null,
        activeVar: null,
        depth: 0
    });

    let boundAtCurrentDepth = false;

    for (let i = 0; i < frames.length; i++) {
        const f = frames[i];

        if (f.kind === 'propagate') {
            if (f.prunedByVar.size === 0) {
                rawToLessonIndex.set(f.rawIndex, Math.max(0, lessonSteps.length - 1));
                continue;
            }
            if (f.conDesc?.kind === 'objectiveBound') boundAtCurrentDepth = true;
            const info = buildWorkerPropagateSentence(f, geom);
            pushLessonStep({
                kind: info.kind,
                rawKind: f.kind,
                sentence: info.sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: f.prunedByVar,
                newlyForced: f.newlyForced,
                causeVars: info.causeVars,
                groupVars: info.groupVars,
                conflictVars: [],
                restoredVars: [],
                chosenCost: f.chosenCost,
                incumbentObj: f.incumbentObj,
                objectiveCutoff: f.objectiveCutoff ?? (f.incumbentObj !== null ? f.incumbentObj - 1 : null),
                activeVar: f.newlyForced[0]?.varName || [...f.prunedByVar.keys()][0] || null,
                depth: f.depth
            });
            continue;
        }

        if (f.kind === 'prune') {
            boundAtCurrentDepth = true;
            const lb = f.objectiveBound ?? f.chosenCost;
            const inc = f.incumbentObj;
            const cutoff = f.objectiveCutoff ?? (inc !== null ? inc - 1 : null);
            pushLessonStep({
                kind: 'prune',
                rawKind: f.kind,
                sentence: `Branch cut by cost bound: current choices already cost at least ${lb}, which cannot beat the best plan of ${inc} (need at most ${cutoff}).`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: f.prunedByVar,
                newlyForced: f.newlyForced,
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                restoredVars: [],
                chosenCost: f.chosenCost,
                incumbentObj: f.incumbentObj,
                objectiveCutoff: cutoff,
                activeVar: null,
                depth: f.depth
            });
            continue;
        }

        if (f.kind === 'branch') {
            boundAtCurrentDepth = false;
            if (f.undoInfo) {
                const u = f.undoInfo;
                const fp = parseAssignVar(u.failedVar);
                const failedAction = fp
                    ? (u.failedVal === 1
                        ? `assigning ${capWord(fp.worker)} to ${capWord(fp.task)}`
                        : `ruling out ${capWord(fp.worker)} for ${capWord(fp.task)}`)
                    : 'that choice';
                const restoredCount = u.restoredVars.length;
                const restoreNote = restoredCount > 0
                    ? `, restoring ${restoredCount} ${restoredCount === 1 ? 'option' : 'options'}`
                    : '';
                let undoSentence = '';
                if (u.prevKind === 'incumbent' && u.prevIncumbentVal !== null) {
                    undoSentence = `Saved the plan costing ${u.prevIncumbentVal}. Undo ${failedAction} to search for a cheaper plan.`;
                } else if (u.prevKind === 'prune' && u.incumbentAtUndo !== null) {
                    undoSentence = `That branch could not beat ${u.incumbentAtUndo}. Undo ${failedAction}${restoreNote}.`;
                } else {
                    undoSentence = `Undo ${failedAction}: that branch hit a dead end${restoreNote}.`;
                }

                pushLessonStep({
                    kind: 'backtrack',
                    sentence: undoSentence,
                    rawRange: [u.restoredRawIndex, u.restoredRawIndex],
                    counterRawIndex: Math.max(0, f.rawIndex - 1),
                    domains: u.restoredDomains,
                    guesses: u.restoredGuesses,
                    crossReasons: u.restoredReasons,
                    prunedByVar: new Map(),
                    newlyForced: [],
                    causeVars: [],
                    groupVars: [],
                    conflictVars: [],
                    restoredVars: u.restoredVars,
                    chosenCost: computeChosenCost(u.restoredDomains, geom.costByVar),
                    incumbentObj: u.incumbentAtUndo,
                    objectiveCutoff: u.incumbentAtUndo !== null ? u.incumbentAtUndo - 1 : null,
                    activeVar: u.failedVar,
                    depth: u.targetDepth
                });
            }

            const bp = parseAssignVar(f.branchVar);
            const cost = geom.costByVar.get(f.branchVar);
            const wName = bp ? capWord(bp.worker) : f.branchVar;
            const tName = bp ? capWord(bp.task) : '';
            let guessSentence = '';
            if (f.undoInfo) {
                guessSentence = f.branchVal === 1
                    ? `Try the other choice: assign ${wName} to ${tName} (cost ${cost}).`
                    : `Try the other choice: rule out ${wName} for ${tName} (cost ${cost}).`;
            } else {
                guessSentence = f.branchVal === 1
                    ? `No assignment is forced yet. Try assigning ${wName} to ${tName} (cost ${cost}).`
                    : `No assignment is forced yet. Try ruling out ${wName} for ${tName} (cost ${cost}).`;
            }

            const stepIdx = pushLessonStep({
                kind: 'guess',
                sentence: guessSentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                restoredVars: [],
                chosenCost: f.chosenCost,
                incumbentObj: f.incumbentObj,
                objectiveCutoff: f.incumbentObj !== null ? f.incumbentObj - 1 : null,
                activeVar: f.branchVar,
                depth: f.depth,
                branchVar: f.branchVar,
                branchVal: f.branchVal,
                branchLabel: `${wName}/${tName}=${f.branchVal}`,
                branchDepth: f.branchDepth
            });
            rawToLessonIndex.set(f.rawIndex, stepIdx);
            continue;
        }

        if (f.kind === 'incumbent') {
            const val = f.incumbentValue;
            const summary = formatPlanSummary(f.domains, geom);
            pushLessonStep({
                kind: 'incumbent',
                sentence: `Found a plan costing ${val} (${summary}); from now on any branch that cannot beat ${val} (costing ${val - 1} or less) is cut.`,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                restoredVars: [],
                chosenCost: val,
                incumbentObj: val,
                incumbentValue: val,
                objectiveCutoff: val - 1,
                activeVar: null,
                depth: f.depth
            });
            continue;
        }

        if (f.kind === 'conflict') {
            const con = f.conDesc;
            const boundTail = boundAtCurrentDepth && f.incumbentObj !== null
                ? ` and beats the best cost of ${f.incumbentObj}`
                : '';
            let sentence = 'Dead end: no valid assignment fits the remaining constraints.';
            let conflictVars = [];
            if (con?.kind === 'worker') {
                conflictVars = con.vars;
                sentence = `Dead end: ${capWord(con.worker)} has no task left that fits the rules${boundTail}.`;
            } else if (con?.kind === 'task') {
                conflictVars = con.vars;
                sentence = `Dead end: ${capWord(con.task)} has no worker left that fits the rules${boundTail}.`;
            } else if (con?.kind === 'implication') {
                conflictVars = [con.antecedentVar, con.consequentVar];
                sentence = 'Dead end: the extra implication rule is violated.';
            }

            pushLessonStep({
                kind: 'conflict',
                sentence,
                rawRange: [f.rawIndex, f.rawIndex],
                domains: f.domains,
                guesses: f.guesses,
                crossReasons: f.crossReasons,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: conflictVars,
                conflictVars,
                restoredVars: [],
                chosenCost: f.chosenCost,
                incumbentObj: f.incumbentObj,
                objectiveCutoff: f.incumbentObj !== null ? f.incumbentObj - 1 : null,
                activeVar: conflictVars[0] || null,
                depth: f.depth
            });
        }
    }

    if (result?.trace?.truncated) {
        const lastFrame = frames[frames.length - 1];
        if (lastFrame && lastFrame.kind !== 'solution') {
            const truncRaw = lastFrame.kind === 'conflict'
                ? Math.max(-1, lastFrame.rawIndex - 1)
                : lastFrame.rawIndex;
            pushLessonStep({
                kind: 'truncated',
                sentence: `Trace budget reached after ${result.trace.recordedSteps} of ${result.trace.totalSteps} engine steps. The solver finished with status ${result.status}; earlier steps show only the recorded portion of the search.`,
                rawRange: [truncRaw, truncRaw],
                counterRawIndex: lastFrame.rawIndex,
                domains: lastFrame.domains,
                guesses: lastFrame.guesses,
                crossReasons: lastFrame.crossReasons,
                prunedByVar: new Map(),
                newlyForced: [],
                causeVars: [],
                groupVars: [],
                conflictVars: [],
                restoredVars: [],
                chosenCost: lastFrame.chosenCost,
                incumbentObj: lastFrame.incumbentObj,
                objectiveCutoff: lastFrame.incumbentObj !== null ? lastFrame.incumbentObj - 1 : null,
                activeVar: null,
                depth: lastFrame.depth
            });
        }
    } else if (result?.status === 'OPTIMAL' && bestIncumbentFrame) {
        // Only emit Proved Optimal once the untruncated search has exhausted every remaining branch.
        const val = bestIncumbentFrame.incumbentValue;
        const summary = formatPlanSummary(bestIncumbentFrame.domains, geom);
        pushLessonStep({
            kind: 'solution',
            sentence: `Proved optimal! Every remaining branch was cut or hit a dead end, so the cheapest valid plan costs ${val} (${summary}).`,
            rawRange: [bestIncumbentFrame.rawIndex, bestIncumbentFrame.rawIndex],
            counterRawIndex: Math.max(0, rawSteps.length - 1),
            domains: bestIncumbentFrame.domains,
            guesses: bestIncumbentFrame.guesses,
            crossReasons: bestIncumbentFrame.crossReasons,
            prunedByVar: new Map(),
            newlyForced: [],
            causeVars: [],
            groupVars: [],
            conflictVars: [],
            restoredVars: [],
            chosenCost: val,
            incumbentObj: val,
            objectiveCutoff: null,
            activeVar: null,
            depth: bestIncumbentFrame.depth,
            isSolution: true
        });
    }

    const timeline = createLessonTimeline({
        steps: lessonSteps,
        rawSteps,
        rawToLessonIndex,
        traceMeta: result?.trace,
        exactnessIssues
    });
    timeline.lessonKind = 'worker';
    timeline.workerGeom = geom;
    return timeline;
}

export function buildCpLesson(presetKey, model, result, options = {}) {
    if (presetKey === 'nqueens') return buildNQueensLesson(model, result);
    if (presetKey === 'worker_assignment') return buildWorkerLesson(model, result);
    if (presetKey === 'nurse_scheduling') return buildNurseLesson(model, result, options);
    if (presetKey === 'oven_scheduling') return buildOvenLesson(model, result, options);
    return buildSudokuLesson(model, result, options);
}
