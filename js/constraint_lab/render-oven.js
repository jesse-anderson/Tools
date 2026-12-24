// Renders the Oven Scheduling one-row timeline and per-job remaining start blocks.
// Every solid block, faint open start, and pruned highlight is derived strictly from lessonStep.domains.

import { el } from './dom.js';
import { formatClockHour } from './lesson-oven.js';

function renderStatusStrip(geom, lessonStep) {
    const placedCls = lessonStep.isInfeasible
        ? 'cl-bound-card is-conflict-card'
        : (lessonStep.placedCount === geom.jobs.length ? 'cl-bound-card is-best' : 'cl-bound-card');

    return el('div', {
        className: 'cl-bound-strip',
        'aria-label': 'Oven schedule progress'
    }, [
        el('div', { className: placedCls }, [
            el('span', { className: 'cl-bound-label', text: 'Jobs Placed' }),
            el('span', {
                className: 'cl-bound-val',
                'data-oven-metric': 'placed',
                text: `${lessonStep.placedCount ?? 0} / ${geom.jobs.length}`
            })
        ]),
        el('div', { className: 'cl-bound-card' }, [
            el('span', { className: 'cl-bound-label', text: 'Oven Hours Used' }),
            el('span', {
                className: 'cl-bound-val',
                'data-oven-metric': 'hours',
                text: `${lessonStep.usedHours ?? 0} / ${geom.totalHours} h`
            })
        ]),
        el('div', { className: 'cl-bound-card' }, [
            el('span', { className: 'cl-bound-label', text: 'Open Start Choices' }),
            el('span', {
                className: 'cl-bound-val',
                'data-oven-metric': 'open',
                text: String(lessonStep.openChoices ?? 0)
            })
        ])
    ]);
}

function buildJobMetaText(job, geom) {
    const parts = [`${job.duration} h`];
    if (job.deadline < geom.endHour) {
        parts.push(`by ${formatClockHour(job.deadline)}`);
    }
    for (const prec of geom.precedences) {
        if (prec.after === job.id) {
            const beforeName = geom.jobById.get(prec.before)?.name || prec.before;
            parts.push(`after ${beforeName}`);
        }
    }
    return parts.join(' | ');
}

export function renderOvenLessonBoard(lesson, lessonStep) {
    const geom = lesson.ovenGeom;
    const frame = el('div', { className: 'cl-oven-frame' });
    frame.appendChild(renderStatusStrip(geom, lessonStep));

    if (geom.rulesSummary) {
        frame.appendChild(el('p', {
            className: 'cl-worker-rule-note',
            text: geom.rulesSummary
        }));
    }

    const causeSet = new Set(lessonStep.causeVars || []);
    const conflictSet = new Set(lessonStep.conflictVars || []);
    const restoredSet = new Set(lessonStep.restoredVars || []);
    const forcedSet = new Set((lessonStep.newlyForced || []).filter((f) => f.value === 1).map((f) => f.varName));

    // Collect placed jobs and detect any hour overlap during a conflict step.
    const placedItems = [];
    for (const job of geom.jobs) {
        for (const vn of geom.varsByJob.get(job.id) || []) {
            const dom = lessonStep.domains.get(vn);
            if (dom && dom.size === 1 && dom.has(1)) {
                const p = geom.parsedByVar.get(vn);
                placedItems.push({ job, varName: vn, startHour: p.hour, endHour: p.hour + job.duration });
            }
        }
    }
    placedItems.sort((a, b) => a.startHour - b.startHour);

    // Assign row 1 unless a conflict causes two placed jobs to overlap an hour.
    const row1Occupied = new Set();
    for (const item of placedItems) {
        let overlaps = false;
        for (let h = item.startHour; h < item.endHour; h++) {
            if (row1Occupied.has(h)) overlaps = true;
        }
        item.trackRow = overlaps ? 2 : 1;
        if (!overlaps) {
            for (let h = item.startHour; h < item.endHour; h++) row1Occupied.add(h);
        }
    }

    const timeline = el('div', {
        className: 'cl-oven-timeline',
        role: 'region',
        'aria-label': 'Oven schedule timeline from 8:00 to 14:00'
    });

    // Hour ruler header
    const rulerCells = geom.hours.map((h) => {
        const cls = ['cl-oven-hour-head'];
        if (lessonStep.conflictHour === h) cls.push('is-conflict');
        else if (lessonStep.activeHour === h) cls.push('is-active-hour');
        return el('div', {
            className: cls.join(' '),
            'data-oven-hour-head': String(h),
            text: formatClockHour(h)
        });
    });
    timeline.appendChild(el('div', { className: 'cl-oven-row cl-oven-ruler-row' }, [
        el('div', { className: 'cl-oven-row-label cl-oven-ruler-label', text: 'Clock' }),
        el('div', { className: 'cl-oven-grid' }, rulerCells)
    ]));

    // One-row oven track with solid blocks for chosen jobs
    const trackBg = geom.hours.map((h, idx) => {
        const cls = ['cl-oven-track-slot', `cl-oven-start-${idx}`, 'cl-oven-span-1', 'cl-oven-row-1'];
        if (lessonStep.conflictHour === h) cls.push('is-conflict');
        return el('div', {
            className: cls.join(' '),
            'data-oven-hour': String(h),
            'aria-hidden': 'true'
        });
    });

    const solidBlocks = placedItems.map((item) => {
        const startIdx = item.startHour - geom.startHour;
        const span = Math.max(1, Math.min(geom.totalHours - startIdx, item.job.duration));
        const cls = [
            'cl-oven-solid-block',
            `is-job-${item.job.colorKey}`,
            `cl-oven-start-${startIdx}`,
            `cl-oven-span-${span}`,
            `cl-oven-row-${item.trackRow}`
        ];
        if (lessonStep.guesses?.get(item.varName) === 1) cls.push('is-guess');
        if (forcedSet.has(item.varName)) cls.push('is-forced');
        if (causeSet.has(item.varName)) cls.push('is-cause');
        if (conflictSet.has(item.varName) || (lessonStep.conflictHour !== null && item.startHour <= lessonStep.conflictHour && lessonStep.conflictHour < item.endHour)) {
            cls.push('is-conflict');
        }
        return el('div', {
            className: cls.join(' '),
            'data-oven-solid': item.job.id,
            'data-var': item.varName,
            'data-start-hour': String(item.startHour),
            'data-end-hour': String(item.endHour),
            title: `${item.job.name}: ${formatClockHour(item.startHour)} to ${formatClockHour(item.endHour)}`
        }, [
            el('span', { className: 'cl-oven-solid-name', text: item.job.name }),
            el('span', { className: 'cl-oven-solid-time', text: `${item.startHour}:00-${item.endHour}:00` })
        ]);
    });

    timeline.appendChild(el('div', { className: 'cl-oven-row cl-oven-track-row' }, [
        el('div', { className: 'cl-oven-row-label cl-oven-track-label' }, [
            el('span', { className: 'cl-oven-job-name', text: 'Oven' }),
            el('span', { className: 'cl-oven-job-meta', text: '1 job at a time' })
        ]),
        el('div', { className: 'cl-oven-grid cl-oven-track-grid' }, [...trackBg, ...solidBlocks])
    ]));

    // Per-job rows showing remaining possible start hours as faint blocks that disappear as pruned
    for (const job of geom.jobs) {
        const isJobConflict = lessonStep.conflictJobId === job.id;
        const jobVars = new Map();
        for (const vn of geom.varsByJob.get(job.id) || []) {
            const p = geom.parsedByVar.get(vn);
            if (p) jobVars.set(p.hour, vn);
        }

        const cells = geom.hours.map((h) => {
            const vn = jobVars.get(h);
            if (!vn) {
                return el('div', {
                    className: 'cl-oven-opt-cell is-unavailable',
                    'data-job': job.id,
                    'data-hour': String(h),
                    'data-state': 'unavailable',
                    title: `${job.name} cannot start at ${formatClockHour(h)} (past deadline or closing)`
                });
            }

            const dom = lessonStep.domains.get(vn);
            const isPrunedNow = lessonStep.prunedByVar?.has(vn);
            const isRestored = restoredSet.has(vn);
            const isChosen = dom && dom.size === 1 && dom.has(1);
            const isOpen = dom && dom.size === 2;

            if (isChosen) {
                const cls = ['cl-oven-opt-block', 'is-chosen', `is-job-${job.colorKey}`];
                if (lessonStep.guesses?.get(vn) === 1) cls.push('is-guess');
                if (forcedSet.has(vn)) cls.push('is-forced');
                if (causeSet.has(vn)) cls.push('is-cause');
                if (conflictSet.has(vn)) cls.push('is-conflict');
                return el('div', { className: 'cl-oven-opt-cell' }, [
                    el('span', {
                        className: cls.join(' '),
                        'data-var': vn,
                        'data-job': job.id,
                        'data-hour': String(h),
                        'data-state': 'chosen',
                        text: formatClockHour(h),
                        title: `${job.name} chosen at ${formatClockHour(h)} (${h}:00 to ${h + job.duration}:00)`
                    })
                ]);
            }

            if (isOpen) {
                const cls = ['cl-oven-opt-block', 'is-open', `is-job-${job.colorKey}`];
                if (isRestored) cls.push('is-restored');
                if (isJobConflict) cls.push('is-conflict');
                return el('div', { className: 'cl-oven-opt-cell' }, [
                    el('span', {
                        className: cls.join(' '),
                        'data-var': vn,
                        'data-job': job.id,
                        'data-hour': String(h),
                        'data-state': 'open',
                        text: formatClockHour(h),
                        title: `Possible start: ${job.name} ${h}:00 to ${h + job.duration}:00`
                    })
                ]);
            }

            if (isPrunedNow) {
                return el('div', { className: 'cl-oven-opt-cell' }, [
                    el('span', {
                        className: 'cl-oven-opt-block is-pruned',
                        'data-var': vn,
                        'data-job': job.id,
                        'data-hour': String(h),
                        'data-state': 'pruned',
                        text: formatClockHour(h),
                        title: `Pruned this step: ${job.name} at ${formatClockHour(h)}`
                    })
                ]);
            }

            // Eliminated on an earlier step: block has disappeared, leaving a quiet empty slot.
            return el('div', {
                className: `cl-oven-opt-cell is-eliminated${isJobConflict ? ' is-conflict' : ''}`,
                'data-var': vn,
                'data-job': job.id,
                'data-hour': String(h),
                'data-state': 'eliminated',
                title: `Ruled out earlier: ${job.name} at ${formatClockHour(h)}`
            });
        });

        timeline.appendChild(el('div', {
            className: `cl-oven-row cl-oven-job-row${isJobConflict ? ' is-conflict' : ''}`,
            'data-oven-job-row': job.id
        }, [
            el('div', { className: 'cl-oven-row-label' }, [
                el('span', { className: 'cl-oven-job-name', text: job.name }),
                el('span', { className: 'cl-oven-job-meta', text: buildJobMetaText(job, geom) }),
                isJobConflict ? el('span', { className: 'cl-oven-conflict-tag', text: 'No start left' }) : null
            ]),
            el('div', { className: 'cl-oven-grid' }, cells)
        ]));
    }

    frame.appendChild(el('div', { className: 'cl-table-wrap' }, [timeline]));

    frame.appendChild(el('div', { className: 'cl-board-legend', 'aria-label': 'Oven timeline legend' }, [
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-legend-swatch is-forced' }), 'Solid = placed in oven']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-legend-swatch cl-oven-swatch-open' }), 'Dashed = open start hour']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-legend-swatch is-pruned' }), 'Crossed = pruned this step']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-legend-swatch is-conflict' }), 'Red = conflict / no start left'])
    ]));

    return frame;
}
