// Renders the Nurse Scheduling teaching roster grid, shift coverage counters, and status strip.
// Every chip state, nurse total, and covered/needed counter is derived strictly from lessonStep.domains.

import { el } from './dom.js';
import {
    capWord,
    formatDept,
    formatDayFull,
    formatDayShort,
    formatShiftShort
} from './lesson-nurse.js';

function countNurseAssigned(domains, geom, nurse, onlyDept = null) {
    let total = 0;
    for (const [vn, dom] of domains.entries()) {
        if (!dom || dom.size !== 1 || !dom.has(1)) continue;
        const p = geom.parsedByVar.get(vn);
        if (!p || p.nurse !== nurse) continue;
        if (onlyDept !== null && p.dept !== onlyDept) continue;
        total += 1;
    }
    return total;
}

function countOpenOptions(domains) {
    let open = 0;
    for (const dom of domains.values()) {
        if (dom && dom.size === 2) open += 1;
    }
    return open;
}

function renderStatusStrip(geom, lessonStep) {
    const cards = [];
    const coveredCls = lessonStep.isInfeasible
        ? 'cl-bound-card is-conflict-card'
        : (lessonStep.coveredSlots === geom.totalSlots ? 'cl-bound-card is-best' : 'cl-bound-card');

    cards.push(el('div', { className: coveredCls }, [
        el('span', { className: 'cl-bound-label', text: 'Shifts Covered' }),
        el('span', {
            className: 'cl-bound-val',
            'data-nurse-metric': 'covered',
            text: `${lessonStep.coveredSlots ?? 0} / ${geom.totalSlots}`
        })
    ]));

    if (geom.hasObjective) {
        const incText = lessonStep.incumbentObj !== null && lessonStep.incumbentObj !== undefined
            ? `${lessonStep.incumbentObj} / ${geom.requestVars.size}`
            : 'None yet';
        const cutoffText = lessonStep.isSolution && lessonStep.incumbentObj !== null
            ? `Optimal (${lessonStep.incumbentObj})`
            : (lessonStep.incumbentObj !== null && lessonStep.incumbentObj !== undefined
                ? `>= ${lessonStep.incumbentObj + 1}`
                : 'None yet');

        cards.push(el('div', { className: 'cl-bound-card' }, [
            el('span', { className: 'cl-bound-label', text: 'Requests Met' }),
            el('span', {
                className: 'cl-bound-val',
                'data-nurse-metric': 'requests',
                text: `${lessonStep.metRequests ?? 0} / ${geom.requestVars.size}`
            })
        ]));
        cards.push(el('div', {
            className: `cl-bound-card${lessonStep.kind === 'incumbent' || lessonStep.isSolution ? ' is-best' : ''}`
        }, [
            el('span', { className: 'cl-bound-label', text: 'Best Roster So Far' }),
            el('span', {
                className: 'cl-bound-val',
                'data-nurse-metric': 'incumbent',
                text: incText
            })
        ]));
        cards.push(el('div', {
            className: `cl-bound-card${lessonStep.kind === 'bound' || lessonStep.kind === 'prune' ? ' is-cutoff' : ''}`
        }, [
            el('span', { className: 'cl-bound-label', text: 'Next Roster Cutoff' }),
            el('span', {
                className: 'cl-bound-val',
                'data-nurse-metric': 'cutoff',
                text: cutoffText
            })
        ]));
        return el('div', {
            className: 'cl-bound-strip cl-nurse-strip-4',
            'aria-label': 'Roster coverage and request bound summary'
        }, cards);
    }

    if (geom.hasDepartments) {
        const hasDana = geom.floatNurses.has('dana');
        const danaIcu = hasDana ? countNurseAssigned(lessonStep.domains, geom, 'dana', 'icu') : 0;
        const danaEr = hasDana ? countNurseAssigned(lessonStep.domains, geom, 'dana', 'er') : 0;
        const floatText = hasDana ? `${danaIcu} ICU, ${danaEr}/2 ER` : 'Unavailable';
        const outText = geom.outNurses.size > 0
            ? `${[...geom.outNurses].map(capWord).join(', ')} out`
            : 'Full staff';

        cards.push(el('div', { className: `cl-bound-card${!hasDana ? ' is-conflict-card' : ''}` }, [
            el('span', { className: 'cl-bound-label', text: 'Float Nurse (Dana)' }),
            el('span', {
                className: 'cl-bound-val',
                'data-nurse-metric': 'float',
                text: floatText
            })
        ]));
        cards.push(el('div', { className: `cl-bound-card${geom.outNurses.size > 0 ? ' is-cutoff' : ''}` }, [
            el('span', { className: 'cl-bound-label', text: 'Staffing Status' }),
            el('span', {
                className: 'cl-bound-val',
                'data-nurse-metric': 'staffing',
                text: outText
            })
        ]));
        return el('div', {
            className: 'cl-bound-strip',
            'aria-label': 'Department coverage and float nurse summary'
        }, cards);
    }

    const fair = geom.fairnessByNurse.values().next().value;
    cards.push(el('div', { className: 'cl-bound-card' }, [
        el('span', { className: 'cl-bound-label', text: 'Fairness Rule' }),
        el('span', {
            className: 'cl-bound-val',
            'data-nurse-metric': 'fairness',
            text: fair ? `${fair.lb} to ${fair.ub} shifts` : 'None'
        })
    ]));
    cards.push(el('div', { className: 'cl-bound-card' }, [
        el('span', { className: 'cl-bound-label', text: 'Open Choices' }),
        el('span', {
            className: 'cl-bound-val',
            'data-nurse-metric': 'open',
            text: String(countOpenOptions(lessonStep.domains))
        })
    ]));
    return el('div', {
        className: 'cl-bound-strip',
        'aria-label': 'Roster coverage summary'
    }, cards);
}

function renderDeptTable(geom, lessonStep, dept, highlights) {
    const nurses = geom.deptNurses.get(dept) || [];
    const deptKey = dept || 'all';
    const block = el('div', {
        className: 'cl-nurse-dept-block',
        'data-dept-section': deptKey
    });

    if (geom.hasDepartments) {
        const deptName = formatDept(dept);
        const subtitle = dept === 'er' && geom.floatNurses.has('dana')
            ? '1 nurse per shift (Dana max 2 ER shifts)'
            : '1 nurse per shift';
        block.appendChild(el('div', { className: 'cl-nurse-dept-head' }, [
            el('h4', { className: 'cl-nurse-dept-title', text: `${deptName} Roster` }),
            el('span', { className: 'cl-meta', text: subtitle })
        ]));
    }

    const table = el('table', {
        className: `cl-matrix-table cl-nurse-table${geom.days.length >= 7 ? ' is-wide' : ''}`,
        'data-dept-table': deptKey,
        'aria-label': geom.hasDepartments
            ? `${formatDept(dept)} nurse roster grid`
            : 'Nurse scheduling roster grid'
    });

    table.appendChild(el('thead', {}, el('tr', {}, [
        el('th', { scope: 'col', className: 'cl-nurse-col-name', text: 'Nurse' }),
        ...geom.days.map((d) => el('th', { scope: 'col', text: formatDayShort(d) })),
        el('th', { scope: 'col', className: 'cl-nurse-col-total', text: 'Shifts' })
    ])));

    const tbody = el('tbody');
    for (const n of nurses) {
        const isFloat = geom.floatNurses.has(n);
        const isOut = geom.outNurses.has(n);
        const tr = el('tr', {
            className: isOut ? 'is-out-row' : (isFloat ? 'is-float-row' : ''),
            'data-nurse-row': n,
            'data-dept-row': deptKey
        });

        const nameChildren = [el('span', { className: 'cl-nurse-name', text: capWord(n) })];
        if (isFloat) {
            nameChildren.push(el('span', { className: 'cl-nurse-role-tag is-float', text: 'Float' }));
        } else if (isOut) {
            nameChildren.push(el('span', { className: 'cl-nurse-role-tag is-out', text: 'Out' }));
        }
        tr.appendChild(el('th', { scope: 'row', className: 'cl-nurse-name-cell' }, nameChildren));

        for (const day of geom.days) {
            const chips = [];
            for (const shift of geom.shifts) {
                const vn = geom.varByKey.get(`${dept || ''}|${n}|${day}|${shift}`);
                if (!vn) continue;
                const dom = lessonStep.domains.get(vn) || new Set();
                const isOpen = dom.size === 2;
                const isChosen = dom.size === 1 && dom.has(1);
                const isCrossed = !isOut && dom.size === 1 && dom.has(0);
                const isRequested = geom.requestVars.has(vn);
                const isGuessed = lessonStep.guesses.has(vn);
                const isForcedNow = highlights.forcedOneSet.has(vn);
                const isCause = highlights.causeSet.has(vn);
                const isPrunedNow = lessonStep.prunedByVar.has(vn);
                const isRestoredNow = highlights.restoredSet.has(vn);
                const isConflict = highlights.conflictSet.has(vn);

                const stateStr = isOut ? 'out' : (isChosen ? 'chosen' : (isCrossed ? 'crossed' : 'open'));
                const cls = ['cl-nurse-chip', `is-${stateStr}`];
                if (isRequested) cls.push('is-requested');
                if (isChosen && isGuessed) cls.push('is-guess');
                if (isForcedNow) cls.push('is-forced');
                if (isCause) cls.push('is-cause');
                if (isPrunedNow) cls.push('is-pruned');
                if (isRestoredNow) cls.push('is-restored');
                if (isConflict) cls.push('is-conflict');

                const shortShift = formatShiftShort(shift, geom.twoShift);
                const labelParts = [
                    capWord(n),
                    dept ? formatDept(dept) : null,
                    formatDayFull(day),
                    shift,
                    isRequested ? '(requested)' : null
                ].filter(Boolean);
                const stateDesc = isOut
                    ? 'out sick'
                    : (isChosen
                        ? (isGuessed ? 'guessed shift' : 'assigned')
                        : (isCrossed ? 'crossed out' : 'still possible'));

                const chipChildren = [el('span', { className: 'cl-nurse-chip-lbl', text: shortShift })];
                if (isRequested) {
                    chipChildren.push(el('span', { className: 'cl-req-mark', 'aria-hidden': 'true', text: '*' }));
                }
                if (isChosen && isGuessed) {
                    chipChildren.push(el('span', { className: 'cl-guess-mark', 'aria-hidden': 'true', text: '?' }));
                }

                chips.push(el('span', {
                    className: cls.join(' '),
                    'data-var': vn,
                    'data-nurse': n,
                    'data-day': day,
                    'data-shift': shift,
                    'data-dept': dept || '',
                    'data-state': stateStr,
                    'data-requested': isRequested ? 'true' : 'false',
                    title: `${labelParts.join(' ')}: ${stateDesc}`,
                    'aria-label': `${labelParts.join(' ')}: ${stateDesc}`
                }, chipChildren));
            }
            tr.appendChild(el('td', {
                className: 'cl-nurse-day-cell',
                'data-cell-nurse': n,
                'data-cell-day': day,
                'data-cell-dept': dept || ''
            }, [el('div', { className: 'cl-nurse-chips' }, chips)]));
        }

        const totalAssigned = countNurseAssigned(lessonStep.domains, geom, n);
        const fair = geom.fairnessByNurse.get(n);
        let totalText = String(totalAssigned);
        if (isOut) {
            totalText = 'Out';
        } else if (isFloat && dept === 'er') {
            const erCount = countNurseAssigned(lessonStep.domains, geom, n, 'er');
            totalText = `${erCount}/2 ER (${totalAssigned} all)`;
        } else if (isFloat && dept === 'icu') {
            const icuCount = countNurseAssigned(lessonStep.domains, geom, n, 'icu');
            totalText = `${icuCount} ICU (${totalAssigned} all)`;
        } else if (fair) {
            totalText = `${totalAssigned} / ${fair.lb}-${fair.ub}`;
        }
        tr.appendChild(el('td', {
            className: `cl-nurse-total-cell${isOut ? ' is-out' : ''}`,
            'data-nurse-total': n,
            'data-nurse-assigned': String(totalAssigned),
            text: totalText
        }));

        tbody.appendChild(tr);
    }
    table.appendChild(tbody);

    // Shift coverage footer: covered / needed per shift on each day.
    const tfoot = el('tfoot');
    const covRow = el('tr', { className: 'cl-nurse-cov-row' });
    covRow.appendChild(el('th', { scope: 'row', className: 'cl-nurse-cov-label', text: 'Covered' }));

    let deptCovered = 0;
    const deptTotal = geom.days.length * geom.shifts.length;
    for (const day of geom.days) {
        const covChips = [];
        for (const shift of geom.shifts) {
            let covered = 0;
            let openNurses = 0;
            let slotConflict = false;
            for (const n of nurses) {
                const vn = geom.varByKey.get(`${dept || ''}|${n}|${day}|${shift}`);
                if (!vn) continue;
                const dom = lessonStep.domains.get(vn);
                if (dom && dom.size === 1 && dom.has(1)) covered += 1;
                if (dom && dom.has(1)) openNurses += 1;
                if (highlights.conflictSet.has(vn)) slotConflict = true;
            }
            const needed = 1;
            if (covered >= needed) deptCovered += 1;
            const isDead = covered < needed && openNurses === 0;
            const cls = ['cl-cov-chip'];
            if (covered >= needed) cls.push('is-covered');
            else if (isDead || slotConflict) cls.push('is-conflict');
            const shortShift = formatShiftShort(shift, geom.twoShift);
            covChips.push(el('span', {
                className: cls.join(' '),
                'data-cov-dept': dept || '',
                'data-cov-day': day,
                'data-cov-shift': shift,
                'data-covered': String(covered),
                'data-needed': String(needed),
                'data-open-nurses': String(openNurses),
                title: `${dept ? formatDept(dept) + ' ' : ''}${formatDayFull(day)} ${shift}: ${covered} of ${needed} covered (${openNurses} eligible)`,
                text: `${shortShift} ${covered}/${needed}`
            }));
        }
        covRow.appendChild(el('td', { className: 'cl-nurse-cov-cell' }, [
            el('div', { className: 'cl-cov-chips' }, covChips)
        ]));
    }
    covRow.appendChild(el('td', {
        className: 'cl-nurse-total-cell cl-cov-total',
        'data-dept-covered': `${deptCovered}/${deptTotal}`,
        text: `${deptCovered}/${deptTotal}`
    }));
    tfoot.appendChild(covRow);
    table.appendChild(tfoot);

    block.appendChild(el('div', { className: 'cl-table-wrap' }, [table]));
    return block;
}

export function renderNurseLessonBoard(lesson, lessonStep) {
    const geom = lesson.nurseGeom;
    const highlights = {
        causeSet: new Set(lessonStep.causeVars || []),
        conflictSet: new Set(lessonStep.conflictVars || []),
        restoredSet: new Set(lessonStep.restoredVars || []),
        forcedOneSet: new Set((lessonStep.newlyForced || []).filter((f) => f.value === 1).map((f) => f.varName))
    };

    const wrap = el('div', { className: 'cl-nurse-frame' });
    wrap.appendChild(renderStatusStrip(geom, lessonStep));

    for (const dept of geom.departments) {
        wrap.appendChild(renderDeptTable(geom, lessonStep, dept, highlights));
    }

    const legendItems = [
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-forced' }), 'Assigned']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-guess' }), 'Guess (?)']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-cause' }), 'Cause']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-pruned' }), 'Just crossed out']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-attacked' }), 'Crossed out']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-conflict' }), 'Dead end']),
        el('span', { className: 'cl-legend-item' }, [el('span', { className: 'cl-swatch is-restored' }), 'Restored'])
    ];
    if (geom.hasObjective) {
        legendItems.splice(2, 0, el('span', { className: 'cl-legend-item' }, [
            el('span', { className: 'cl-swatch is-req-swatch' }),
            'Requested (*)'
        ]));
    }
    wrap.appendChild(el('div', { className: 'cl-sudoku-legend', 'aria-label': 'Nurse roster key' }, legendItems));

    return wrap;
}
