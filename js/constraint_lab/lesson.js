// Reusable teaching-lesson helpers shared across Constraint Lab modes.
// Formats plain-English lists, step badges, timelines, and the folded raw-event log.

import { el, clear } from './dom.js';

const STEP_BADGES = {
    start: { label: 'Start', tone: '' },
    narrow: { label: 'Narrow', tone: 'is-prune' },
    forced: { label: 'Forced', tone: 'is-solution' },
    guess: { label: 'Guess', tone: 'is-learned' },
    conflict: { label: 'Dead end', tone: 'is-conflict' },
    learn: { label: 'Learn & jump', tone: 'is-learned' },
    backjump: { label: 'Jump back', tone: 'is-learned' },
    rule_reuse: { label: 'Rule reused', tone: 'is-learned' },
    backtrack: { label: 'Undo', tone: 'is-prune' },
    color: { label: 'Color', tone: 'is-solution' },
    try_k: { label: 'Try k', tone: 'is-learned' },
    pivot: { label: 'Pivot', tone: 'is-prune' },
    augment: { label: 'Push flow', tone: 'is-solution' },
    min_cut: { label: 'Min cut', tone: 'is-solution' },
    incumbent: { label: 'New best', tone: 'is-solution' },
    bound: { label: 'Cost bound', tone: 'is-prune' },
    prune: { label: 'Bound cut', tone: 'is-conflict' },
    infeasible: { label: 'No solution', tone: 'is-conflict' },
    unbounded: { label: 'Unbounded', tone: 'is-conflict' },
    solution: { label: 'Solved', tone: 'is-solution' },
    truncated: { label: 'Trace limit', tone: 'is-prune' }
};

export function lessonBadgeInfo(kind) {
    return STEP_BADGES[kind] || { label: String(kind || 'Step'), tone: '' };
}

export function formatList(items, conj = 'and') {
    const arr = items.map((x) => String(x));
    if (arr.length === 0) return '';
    if (arr.length === 1) return arr[0];
    if (arr.length === 2) return `${arr[0]} ${conj} ${arr[1]}`;
    return `${arr.slice(0, -1).join(', ')}, ${conj} ${arr[arr.length - 1]}`;
}

// Expand payload.pruned and payload.prunedRanges into a Map<varName, number[]>.
export function extractPrunedEntries(payload) {
    const out = new Map();
    if (Array.isArray(payload?.pruned)) {
        for (const [vn, vals] of payload.pruned) {
            if (!Array.isArray(vals)) continue;
            if (!out.has(vn)) out.set(vn, []);
            out.get(vn).push(...vals);
        }
    }
    if (Array.isArray(payload?.prunedRanges)) {
        for (const [vn, ranges] of payload.prunedRanges) {
            if (!Array.isArray(ranges)) continue;
            if (!out.has(vn)) out.set(vn, []);
            const arr = out.get(vn);
            for (const [lo, hi] of ranges) {
                for (let v = lo; v <= hi; v++) arr.push(v);
            }
        }
    }
    return out;
}

export function createLessonTimeline({
    steps,
    rawSteps,
    rawToLessonIndex,
    traceMeta,
    exactnessIssues = []
}) {
    return {
        isLesson: true,
        steps,
        rawSteps,
        rawToLessonIndex,
        totalSteps: steps.length,
        recordedSteps: steps.length,
        rawTotalSteps: traceMeta?.totalSteps ?? rawSteps.length,
        rawRecordedSteps: traceMeta?.recordedSteps ?? rawSteps.length,
        budget: traceMeta?.budget ?? 0,
        truncated: Boolean(traceMeta?.truncated),
        exactnessIssues
    };
}

// Render the raw engine trace events inside the "Under the hood" fold.
// Caps rendered rows around the active raw range so very large traces stay responsive.
export function renderRawTraceLog(container, rawSteps, activeRange, onSelectRawIndex) {
    clear(container);
    if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
        container.appendChild(el('p', { className: 'cl-hint', text: 'No raw engine events recorded yet.' }));
        return;
    }

    const [startRaw, endRaw] = Array.isArray(activeRange) ? activeRange : [-1, -1];
    const maxVisible = 160;
    let winStart = 0;
    let winEnd = rawSteps.length;
    if (rawSteps.length > maxVisible) {
        const anchor = startRaw >= 0 ? startRaw : 0;
        winStart = Math.max(0, anchor - 40);
        winEnd = Math.min(rawSteps.length, winStart + maxVisible);
        if (winEnd - winStart < maxVisible) {
            winStart = Math.max(0, winEnd - maxVisible);
        }
    }

    if (winStart > 0 || winEnd < rawSteps.length) {
        container.appendChild(el('p', {
            className: 'cl-hint',
            text: `Showing raw engine events ${winStart + 1} to ${winEnd} of ${rawSteps.length}. Click any event to jump to its lesson step.`
        }));
    }

    const list = el('ol', { className: 'cl-raw-log', start: String(winStart + 1) });
    for (let i = winStart; i < winEnd; i++) {
        const step = rawSteps[i];
        const isActive = startRaw >= 0 && i >= startRaw && i <= endRaw;
        const btn = el('button', {
            type: 'button',
            className: `cl-raw-item${isActive ? ' is-active' : ''}`,
            dataset: { rawIndex: i },
            onClick: () => {
                if (typeof onSelectRawIndex === 'function') onSelectRawIndex(i);
            }
        }, [
            el('span', { className: 'cl-raw-num', text: `#${i + 1}` }),
            el('span', { className: `cl-raw-kind is-${step.kind || 'step'}`, text: step.kind || 'step' }),
            el('span', { className: 'cl-raw-note', text: step.note || '' })
        ]);
        list.appendChild(el('li', {}, [btn]));
    }
    container.appendChild(list);
}
