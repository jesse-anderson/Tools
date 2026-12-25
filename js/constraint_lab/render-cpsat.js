// Renders the CP-SAT vs Plain CP oven scheduling stage: side-by-side work comparison,
// clock-time oven timeline with job bars, persistent learned rules shelf, and conflict trace.

import { el } from './dom.js';
import { CPSAT_CLOCK_BASE, formatClockOffset, formatClockSpan } from './lesson-cpsat.js';

function renderComparisonStrip(comparison, activeSolver, onSwitchSolver) {
    const wrap = el('div', {
        className: 'cl-cpsat-compare-wrap',
        'aria-label': 'Plain CP versus learning solver work comparison'
    });

    const cpCard = el('button', {
        type: 'button',
        className: `cl-cpsat-solver-card${activeSolver === 'cp' ? ' is-active' : ''}`,
        id: 'cpsatCardCp',
        'aria-pressed': activeSolver === 'cp' ? 'true' : 'false',
        dataset: { solverCard: 'cp' },
        onClick: () => { if (typeof onSwitchSolver === 'function') onSwitchSolver('cp'); }
    }, [
        el('div', { className: 'cl-cpsat-card-head' }, [
            el('span', { className: 'cl-cpsat-card-title', text: 'Plain CP (guess & undo)' }),
            el('span', { className: 'cl-cpsat-card-tag', text: activeSolver === 'cp' ? 'Watching' : 'Click to watch' })
        ]),
        el('div', { className: 'cl-cpsat-card-metrics' }, [
            el('div', { className: 'cl-cpsat-metric' }, [
                el('span', { className: 'cl-cpsat-metric-val', dataset: { metric: 'cp-nodes' }, text: String(comparison.cp.nodes) }),
                el('span', { className: 'cl-cpsat-metric-lbl', text: 'nodes visited' })
            ]),
            el('div', { className: 'cl-cpsat-metric' }, [
                el('span', { className: 'cl-cpsat-metric-val', dataset: { metric: 'cp-backtracks' }, text: String(comparison.cp.backtracks) }),
                el('span', { className: 'cl-cpsat-metric-lbl', text: 'undone' })
            ]),
            el('div', { className: 'cl-cpsat-metric' }, [
                el('span', { className: 'cl-cpsat-metric-val', dataset: { metric: 'cp-steps' }, text: String(comparison.cp.totalSteps) }),
                el('span', { className: 'cl-cpsat-metric-lbl', text: 'trace steps' })
            ])
        ]),
        comparison.cp.truncated
            ? el('span', { className: 'cl-cpsat-cutoff-pill', text: `Trace cut off at ${comparison.cp.recordedSteps} / ${comparison.cp.totalSteps}` })
            : null
    ]);

    const lcgCard = el('button', {
        type: 'button',
        className: `cl-cpsat-solver-card is-lcg${activeSolver === 'lcg' ? ' is-active' : ''}`,
        id: 'cpsatCardLcg',
        'aria-pressed': activeSolver === 'lcg' ? 'true' : 'false',
        dataset: { solverCard: 'lcg' },
        onClick: () => { if (typeof onSwitchSolver === 'function') onSwitchSolver('lcg'); }
    }, [
        el('div', { className: 'cl-cpsat-card-head' }, [
            el('span', { className: 'cl-cpsat-card-title', text: 'CP-SAT Learning (LCG)' }),
            el('span', { className: 'cl-cpsat-card-tag', text: activeSolver === 'lcg' ? 'Watching' : 'Click to watch' })
        ]),
        el('div', { className: 'cl-cpsat-card-metrics' }, [
            el('div', { className: 'cl-cpsat-metric' }, [
                el('span', { className: 'cl-cpsat-metric-val', dataset: { metric: 'lcg-conflicts' }, text: String(comparison.lcg.conflicts) }),
                el('span', { className: 'cl-cpsat-metric-lbl', text: 'conflicts' })
            ]),
            el('div', { className: 'cl-cpsat-metric' }, [
                el('span', { className: 'cl-cpsat-metric-val', dataset: { metric: 'lcg-rules' }, text: String(comparison.lcg.learnedRules) }),
                el('span', { className: 'cl-cpsat-metric-lbl', text: 'rules learned' })
            ]),
            el('div', { className: 'cl-cpsat-metric' }, [
                el('span', { className: 'cl-cpsat-metric-val', dataset: { metric: 'lcg-reuses' }, text: String(comparison.lcg.learnedRuleReuses) }),
                el('span', { className: 'cl-cpsat-metric-lbl', text: 'used again' })
            ]),
            el('div', { className: 'cl-cpsat-metric' }, [
                el('span', { className: 'cl-cpsat-metric-val', dataset: { metric: 'lcg-steps' }, text: String(comparison.lcg.totalSteps) }),
                el('span', { className: 'cl-cpsat-metric-lbl', text: 'trace steps' })
            ])
        ]),
        comparison.lcg.truncated
            ? el('span', { className: 'cl-cpsat-cutoff-pill', text: `Trace cut off at ${comparison.lcg.recordedSteps} / ${comparison.lcg.totalSteps}` })
            : null
    ]);

    const cardsGrid = el('div', { className: 'cl-cpsat-compare-grid' }, [lcgCard, cpCard]);
    const takeaway = el('p', {
        className: 'cl-cpsat-takeaway',
        id: 'cpsatComparisonTakeaway',
        text: comparison.takeaway
    });
    const unitsNote = el('p', {
        className: 'cl-cpsat-units-note',
        text: `Work done, not speed: nodes visited (plain CP) and conflicts analyzed (learning) are different units. ${comparison.honestyNote}`
    });

    wrap.append(cardsGrid, takeaway, unitsNote);
    return wrap;
}

function renderReasonBar(lessonStep, clockBase) {
    const cls = ['cl-cpsat-reason-bar'];
    if (lessonStep.isRuleReuse) cls.push('is-rule-reuse');
    else if (lessonStep.kind === 'conflict' || lessonStep.kind === 'infeasible') cls.push('is-conflict');
    else if (lessonStep.kind === 'backjump') cls.push('is-backjump');
    else if (lessonStep.kind === 'truncated') cls.push('is-truncated');

    const pills = [
        el('span', { className: 'cl-cpsat-reason-badge', text: lessonStep.reasonLabel || 'Step' })
    ];
    if (lessonStep.reasonDetail) {
        pills.push(el('span', { className: 'cl-cpsat-reason-detail', text: lessonStep.reasonDetail }));
    }
    if (lessonStep.incumbentObjective !== null && lessonStep.incumbentObjective !== undefined) {
        pills.push(el('span', {
            className: 'cl-cpsat-meta-pill is-best',
            text: `Best finish: ${formatClockOffset(lessonStep.incumbentObjective, clockBase)}`
        }));
    }
    if (lessonStep.objectiveCutoff !== null && lessonStep.objectiveCutoff !== undefined) {
        pills.push(el('span', {
            className: 'cl-cpsat-meta-pill is-cutoff',
            text: `Target: by ${formatClockOffset(lessonStep.objectiveCutoff, clockBase)}`
        }));
    }

    return el('div', {
        className: cls.join(' '),
        id: 'cpsatReasonBar',
        dataset: {
            ruleReuse: lessonStep.isRuleReuse ? 'true' : 'false',
            activeRuleId: lessonStep.activeRuleId !== null && lessonStep.activeRuleId !== undefined
                ? String(lessonStep.activeRuleId)
                : ''
        }
    }, pills);
}

function renderLearnedRulesShelf(lesson, lessonStep, onSeekStep) {
    const shelf = el('section', {
        className: 'cl-cpsat-rules-shelf',
        id: 'cpsatRulesShelf',
        'aria-label': 'Learned rules'
    });

    const rules = lessonStep.learnedRules || [];
    shelf.appendChild(el('div', { className: 'cl-cpsat-shelf-head' }, [
        el('h3', { className: 'cl-h3', text: `Learned Rules (${rules.length})` }),
        el('span', { className: 'cl-meta', text: 'Kept in view and lit whenever reused' })
    ]));

    if (rules.length === 0) {
        shelf.appendChild(el('p', {
            className: 'cl-cpsat-shelf-empty',
            text: 'No rules learned yet. When the solver hits a dead end, it traces the reasons back and saves a new rule here.'
        }));
        return shelf;
    }

    const list = el('div', { className: 'cl-cpsat-rule-cards' });
    for (const rule of rules) {
        const isActive = lessonStep.activeRuleId === rule.id;
        const mode = isActive ? lessonStep.activeRuleMode : null;
        const cls = ['cl-cpsat-rule-card'];
        let stateTag = null;
        let dataState = 'idle';

        if (mode === 'reused') {
            cls.push('is-reused-now');
            dataState = 'reused';
            stateTag = el('span', { className: 'cl-cpsat-rule-state is-reused', text: 'REUSED NOW!' });
        } else if (mode === 'learned') {
            cls.push('is-just-learned');
            dataState = 'learned';
            stateTag = el('span', { className: 'cl-cpsat-rule-state is-learned', text: 'NEW RULE' });
        } else if (mode === 'asserting') {
            cls.push('is-asserting-now');
            dataState = 'asserting';
            stateTag = el('span', { className: 'cl-cpsat-rule-state is-asserting', text: 'FIRING' });
        }

        const reuseIdx = lesson.ruleFirstReuseLessonIdx?.get(rule.id);
        const actions = [];
        if (typeof reuseIdx === 'number' && typeof onSeekStep === 'function') {
            actions.push(el('button', {
                type: 'button',
                className: 'cl-btn cl-btn-small cl-cpsat-rule-jump',
                text: 'Jump to reuse',
                onClick: () => onSeekStep(reuseIdx)
            }));
        }

        const reuseBadgeText = rule.reusesSoFar > 0
            ? `Reused ${rule.reusesSoFar}x so far`
            : (rule.totalReuses > 0 ? `Will fire again later (${rule.totalReuses}x)` : 'Not reused later');

        list.appendChild(el('article', {
            className: cls.join(' '),
            dataset: {
                ruleId: String(rule.id),
                ruleNumber: String(rule.number),
                ruleState: dataState
            }
        }, [
            el('div', { className: 'cl-cpsat-rule-top' }, [
                el('span', { className: 'cl-cpsat-rule-num', text: `Rule #${rule.number}` }),
                stateTag,
                el('span', { className: 'cl-cpsat-rule-reuse-meta', text: reuseBadgeText })
            ]),
            el('p', { className: 'cl-cpsat-rule-sentence', text: rule.sentence }),
            el('div', { className: 'cl-cpsat-rule-foot' }, [
                el('code', { className: 'cl-cpsat-rule-sym', text: rule.symbols }),
                ...actions
            ])
        ]));
    }
    shelf.appendChild(list);
    return shelf;
}

function renderResolutionTraceCard(trace) {
    if (!trace) return null;
    const card = el('section', {
        className: 'cl-cpsat-resolution-card',
        id: 'cpsatResolutionCard',
        'aria-label': 'How the dead end became a new rule'
    });

    card.appendChild(el('h3', {
        className: 'cl-h3',
        text: `How Dead End Became Rule #${trace.learnedRuleNumber}`
    }));

    card.appendChild(el('p', { className: 'cl-cpsat-res-intro' }, [
        el('strong', { text: 'Dead end: ' }),
        `${trace.conflictSource} hit a contradiction (${trace.conflictClauseSymbols}).`
    ]));

    if (trace.steps.length > 0) {
        const ol = el('ol', { className: 'cl-cpsat-res-steps' });
        for (const st of trace.steps) {
            ol.appendChild(el('li', { className: 'cl-cpsat-res-step' }, [
                el('span', { text: `Trace back "${st.pivotText}" via ${st.sourceLabel} -> ` }),
                el('code', { text: st.resolventSymbols })
            ]));
        }
        card.appendChild(ol);
    }

    const skipPart = trace.levelsSkipped > 0
        ? ` (skips ${trace.levelsSkipped} ${trace.levelsSkipped === 1 ? 'level' : 'levels'}!)`
        : '';
    card.appendChild(el('p', { className: 'cl-cpsat-res-result' }, [
        el('strong', { text: `New Rule #${trace.learnedRuleNumber}: ` }),
        `"${trace.learnedSentence}" `,
        el('span', {
            className: 'cl-meta',
            text: `Jump back from level ${trace.fromLevel} to level ${trace.backjumpLevel}${skipPart}.`
        })
    ]));

    return card;
}

function buildJobMeta(job, geom) {
    const parts = [
        `${job.duration} h`,
        `${formatClockOffset(job.earliest, geom.clockBase)}-${formatClockOffset(job.doneBy, geom.clockBase)}`
    ];
    for (const p of geom.precedences || []) {
        if (p.after === job.id) {
            const bName = geom.jobById.get(p.before)?.name || p.before;
            parts.push(`after ${bName}`);
        }
    }
    return parts.join(' | ');
}

function renderOvenTimeline(geom, lessonStep) {
    const clockBase = geom.clockBase ?? CPSAT_CLOCK_BASE;
    const totalHours = Math.max(1, geom.hours.length);
    const colsClass = `cl-cpsat-cols-${Math.min(15, totalHours)}`;
    const finColsClass = `cl-cpsat-cols-${Math.min(15, totalHours + 1)}`;
    const restoredSet = new Set(lessonStep.restoredVars || []);
    const isRuleReuse = Boolean(lessonStep.isRuleReuse);

    const timeline = el('div', {
        className: 'cl-cpsat-timeline',
        role: 'region',
        'aria-label': `Oven schedule timeline from ${formatClockOffset(geom.horizonMin, clockBase)} to ${formatClockOffset(geom.horizonMax, clockBase)}`
    });

    // Clock ruler header (one cell per hour slot from horizonMin to horizonMax - 1).
    const rulerCells = geom.hours.map((h) => el('div', {
        className: 'cl-cpsat-hour-head',
        dataset: { hourHead: String(h) },
        text: formatClockOffset(h, clockBase)
    }));
    timeline.appendChild(el('div', { className: 'cl-cpsat-row cl-cpsat-ruler-row' }, [
        el('div', { className: 'cl-cpsat-row-label cl-cpsat-ruler-label', text: 'Clock' }),
        el('div', { className: `cl-cpsat-grid ${colsClass}` }, rulerCells)
    ]));

    // Render each oven group: overview track with solid placed bars + per-job start rows.
    for (const oven of geom.ovens) {
        const placedItems = [];
        for (const job of oven.jobs) {
            const dom = lessonStep.domains.get(`start_${job.id}`);
            if (dom && dom.size === 1) {
                const startOff = [...dom][0];
                placedItems.push({ job, startOff, endOff: startOff + job.duration });
            }
        }
        placedItems.sort((a, b) => a.startOff - b.startOff);

        const row1Occ = new Set();
        for (const item of placedItems) {
            let overlaps = false;
            for (let h = item.startOff; h < item.endOff; h++) {
                if (row1Occ.has(h)) overlaps = true;
            }
            item.trackRow = overlaps ? 2 : 1;
            if (!overlaps) {
                for (let h = item.startOff; h < item.endOff; h++) row1Occ.add(h);
            }
        }

        const trackBg = geom.hours.map((h, idx) => el('div', {
            className: `cl-cpsat-track-slot cl-cpsat-start-${idx} cl-cpsat-span-1 cl-cpsat-row-1`,
            'aria-hidden': 'true'
        }));

        const solidBars = placedItems.map((item) => {
            const startIdx = Math.max(0, item.startOff - geom.horizonMin);
            const span = Math.max(1, Math.min(totalHours - startIdx, item.job.duration));
            const varName = `start_${item.job.id}`;
            const cls = [
                'cl-cpsat-solid-bar',
                `is-job-${item.job.colorKey}`,
                `cl-cpsat-start-${startIdx}`,
                `cl-cpsat-span-${span}`,
                `cl-cpsat-row-${item.trackRow}`
            ];
            if (lessonStep.prunedByVar?.has(varName)) {
                cls.push(isRuleReuse ? 'is-rule-pruned' : 'is-just-fixed');
            }
            return el('div', {
                className: cls.join(' '),
                dataset: {
                    cpsatSolid: item.job.id,
                    var: varName,
                    startOffset: String(item.startOff),
                    endOffset: String(item.endOff)
                },
                title: `${item.job.name}: ${formatClockSpan(item.startOff, item.job.duration, clockBase)}`
            }, [
                el('span', { className: 'cl-cpsat-bar-name', text: item.job.name }),
                el('span', {
                    className: 'cl-cpsat-bar-time',
                    text: `${formatClockOffset(item.startOff, clockBase)}-${formatClockOffset(item.endOff, clockBase)}`
                })
            ]);
        });

        timeline.appendChild(el('div', {
            className: 'cl-cpsat-row cl-cpsat-oven-track',
            dataset: { ovenTrack: oven.name }
        }, [
            el('div', { className: 'cl-cpsat-row-label cl-cpsat-oven-label' }, [
                el('span', { className: 'cl-cpsat-job-name', text: oven.name }),
                el('span', { className: 'cl-cpsat-job-meta', text: oven.jobs.length > 1 ? '1 job at a time' : 'Single job' })
            ]),
            el('div', { className: `cl-cpsat-grid cl-cpsat-track-grid ${colsClass}` }, [...trackBg, ...solidBars])
        ]));

        // Per-job start-time rows under this oven.
        for (const job of oven.jobs) {
            const varName = `start_${job.id}`;
            const dom = lessonStep.domains.get(varName) || new Set();
            const prunedNow = new Set(lessonStep.prunedByVar?.get(varName) || []);
            const isRestored = restoredSet.has(varName);
            const isEmpty = dom.size === 0;
            const maxStart = job.doneBy - job.duration;

            const cells = geom.hours.map((h) => {
                if (h < job.earliest || h > maxStart) {
                    return el('div', {
                        className: 'cl-cpsat-opt-cell is-unavailable',
                        dataset: { var: varName, job: job.id, offset: String(h), state: 'unavailable' },
                        title: `${job.name} cannot start at ${formatClockOffset(h, clockBase)} (outside job window)`
                    });
                }

                if (dom.has(h)) {
                    const chosen = dom.size === 1;
                    const cls = ['cl-cpsat-opt-pill', chosen ? 'is-chosen' : 'is-open', `is-job-${job.colorKey}`];
                    if (isRestored) cls.push('is-restored');
                    if (chosen && lessonStep.prunedByVar?.has(varName) && isRuleReuse) cls.push('is-rule-reused');
                    return el('div', { className: 'cl-cpsat-opt-cell' }, [
                        el('span', {
                            className: cls.join(' '),
                            dataset: {
                                var: varName,
                                job: job.id,
                                offset: String(h),
                                state: chosen ? 'chosen' : 'open'
                            },
                            text: formatClockOffset(h, clockBase),
                            title: chosen
                                ? `${job.name} fixed to start at ${formatClockOffset(h, clockBase)} (${formatClockSpan(h, job.duration, clockBase)})`
                                : `Possible start: ${job.name} ${formatClockSpan(h, job.duration, clockBase)}`
                        })
                    ]);
                }

                if (prunedNow.has(h)) {
                    const cls = ['cl-cpsat-opt-pill', 'is-pruned'];
                    if (isRuleReuse) cls.push('is-rule-reused');
                    return el('div', { className: 'cl-cpsat-opt-cell' }, [
                        el('span', {
                            className: cls.join(' '),
                            dataset: {
                                var: varName,
                                job: job.id,
                                offset: String(h),
                                state: 'pruned'
                            },
                            text: formatClockOffset(h, clockBase),
                            title: isRuleReuse
                                ? `Removed by reused Learned Rule #${(lessonStep.activeRuleId ?? 0) + 1}`
                                : `Removed this step: ${job.name} at ${formatClockOffset(h, clockBase)}`
                        })
                    ]);
                }

                return el('div', {
                    className: `cl-cpsat-opt-cell is-eliminated${isEmpty ? ' is-conflict' : ''}`,
                    dataset: { var: varName, job: job.id, offset: String(h), state: 'eliminated' },
                    title: `Ruled out earlier: ${job.name} at ${formatClockOffset(h, clockBase)}`
                });
            });

            timeline.appendChild(el('div', {
                className: `cl-cpsat-row cl-cpsat-job-row${isEmpty ? ' is-conflict' : ''}`,
                dataset: { cpsatJobRow: job.id }
            }, [
                el('div', { className: 'cl-cpsat-row-label' }, [
                    el('span', { className: 'cl-cpsat-job-name', text: job.name }),
                    el('span', { className: 'cl-cpsat-job-meta', text: buildJobMeta(job, geom) }),
                    isEmpty ? el('span', { className: 'cl-oven-conflict-tag', text: 'No start left' }) : null
                ]),
                el('div', { className: `cl-cpsat-grid ${colsClass}` }, cells)
            ]));
        }
    }

    // Day finish row: shows the exact remaining domain of `finish` (from horizonMin to horizonMax inclusive).
    const finDom = lessonStep.domains.get('finish') || new Set();
    const finPruned = new Set(lessonStep.prunedByVar?.get('finish') || []);
    const finRestored = restoredSet.has('finish');
    const finishHours = [];
    for (let h = geom.horizonMin; h <= geom.horizonMax; h++) finishHours.push(h);

    const finCells = finishHours.map((h) => {
        if (finDom.has(h)) {
            const chosen = finDom.size === 1;
            const cls = ['cl-cpsat-opt-pill', chosen ? 'is-chosen is-job-ok' : 'is-open is-finish-open'];
            if (finRestored) cls.push('is-restored');
            return el('div', { className: 'cl-cpsat-opt-cell' }, [
                el('span', {
                    className: cls.join(' '),
                    dataset: { var: 'finish', offset: String(h), state: chosen ? 'chosen' : 'open' },
                    text: formatClockOffset(h, clockBase),
                    title: chosen ? `Day finish fixed at ${formatClockOffset(h, clockBase)}` : `Possible day finish: ${formatClockOffset(h, clockBase)}`
                })
            ]);
        }
        if (finPruned.has(h)) {
            const cls = ['cl-cpsat-opt-pill', 'is-pruned'];
            if (isRuleReuse) cls.push('is-rule-reused');
            return el('div', { className: 'cl-cpsat-opt-cell' }, [
                el('span', {
                    className: cls.join(' '),
                    dataset: { var: 'finish', offset: String(h), state: 'pruned' },
                    text: formatClockOffset(h, clockBase),
                    title: `Ruled out this step: finish at ${formatClockOffset(h, clockBase)}`
                })
            ]);
        }
        return el('div', {
            className: 'cl-cpsat-opt-cell is-eliminated',
            dataset: { var: 'finish', offset: String(h), state: 'eliminated' },
            title: `Ruled out earlier: finish at ${formatClockOffset(h, clockBase)}`
        });
    });

    timeline.appendChild(el('div', {
        className: 'cl-cpsat-row cl-cpsat-finish-row',
        dataset: { cpsatFinishRow: 'true' }
    }, [
        el('div', { className: 'cl-cpsat-row-label' }, [
            el('span', { className: 'cl-cpsat-job-name', text: 'Day finish' }),
            el('span', { className: 'cl-cpsat-job-meta', text: 'Minimize latest end' })
        ]),
        el('div', { className: `cl-cpsat-grid ${finColsClass}` }, finCells)
    ]));

    return timeline;
}

export function renderCpSatStage({
    lesson,
    lessonStep,
    comparison,
    activeSolver,
    onSwitchSolver,
    onSeekStep
}) {
    const geom = lesson.geom;
    const clockBase = geom.clockBase ?? CPSAT_CLOCK_BASE;
    const frame = el('div', { className: 'cl-cpsat-stage' });

    if (comparison) {
        frame.appendChild(renderComparisonStrip(comparison, activeSolver, onSwitchSolver));
    }

    frame.appendChild(renderReasonBar(lessonStep, clockBase));

    const bodyCls = activeSolver === 'lcg' ? 'cl-cpsat-body has-rules' : 'cl-cpsat-body';
    const body = el('div', { className: bodyCls });

    const leftCol = el('div', { className: 'cl-cpsat-timeline-col' });
    leftCol.appendChild(el('div', { className: 'cl-table-wrap' }, [renderOvenTimeline(geom, lessonStep)]));

    leftCol.appendChild(el('div', { className: 'cl-board-legend', 'aria-label': 'Timeline legend' }, [
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-legend-swatch is-forced' }), 'Solid = placed in oven']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-legend-swatch cl-oven-swatch-open' }), 'Dashed = open start hour']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-legend-swatch is-pruned' }), 'Crossed = removed this step']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-legend-swatch cl-cpsat-swatch-reused' }), 'Violet = reused learned rule'])
    ]));

    if (lessonStep.resolutionTrace) {
        leftCol.appendChild(renderResolutionTraceCard(lessonStep.resolutionTrace));
    }

    body.appendChild(leftCol);

    if (activeSolver === 'lcg') {
        body.appendChild(renderLearnedRulesShelf(lesson, lessonStep, onSeekStep));
    }

    frame.appendChild(body);

    // Honest teaching-solver scope note.
    frame.appendChild(el('p', {
        className: 'cl-cpsat-scope-note',
        text: 'This is a small teaching Lazy Clause Generation solver built for readable traces. Production Google OR-Tools CP-SAT also adds presolve, multi-threaded portfolio search, Large Neighborhood Search (LNS) with LP relaxations and cutting planes, restarts, and learned-clause database management.'
    }));

    return frame;
}
