// Renders SAT teaching lessons: clause list with per-step satisfied/open/unit/conflicting status,
// assignment trail by decision level, conflict implication graphs, learned clauses, and comparisons.

import { el, svgEl, clear } from './dom.js';
import { evaluateClauseStatus, formatSatLitCompact, formatSatLitPlain } from './lesson-sat.js';

function formatLit(lit, varNames) {
    return formatSatLitCompact(lit, varNames);
}

const CLAUSE_STATUS_META = {
    satisfied: { label: 'satisfied', cls: 'is-satisfied' },
    open: { label: 'open', cls: 'is-open' },
    unit: { label: 'unit', cls: 'is-unit' },
    conflicting: { label: 'conflicting', cls: 'is-conflicting' }
};

function renderImplicationGraph(graph, varNames) {
    const nodes = graph.nodes || [];
    const edges = graph.edges || [];
    if (nodes.length === 0) {
        return el('p', { className: 'cl-hint', text: 'No implication graph nodes recorded for this conflict.' });
    }

    // Group nodes by decision level, placing CONFLICT in its own rightmost column.
    const cols = new Map();
    for (const nd of nodes) {
        const colKey = nd.isConflict ? 'CONFLICT' : String(nd.level);
        if (!cols.has(colKey)) cols.set(colKey, []);
        cols.get(colKey).push(nd);
    }

    const colKeys = [...cols.keys()].sort((a, b) => {
        if (a === 'CONFLICT') return 1;
        if (b === 'CONFLICT') return -1;
        return Number(a) - Number(b);
    });

    const labelFor = (nd) => {
        if (nd.isConflict) return 'CONFLICT';
        const raw = nd.lit !== null && nd.lit !== undefined ? formatLit(nd.lit, varNames) : String(nd.id || '');
        return raw.length > 16 ? `${raw.slice(0, 15)}...` : raw;
    };
    const boxWidthFor = (nd) => (nd.isConflict ? 68 : Math.max(54, Math.round(labelFor(nd).length * 6.2 + 14)));
    const maxBoxW = Math.max(68, ...nodes.map(boxWidthFor));
    const colW = Math.max(112, maxBoxW + 38);
    const padX = Math.max(56, Math.round(maxBoxW / 2) + 18);
    const width = Math.max(420, (colKeys.length - 1) * colW + padX * 2);
    const maxColLen = Math.max(...[...cols.values()].map((l) => l.length), 1);
    const height = Math.max(190, maxColLen * 44 + 46);
    const pos = new Map();

    colKeys.forEach((key, ci) => {
        const list = cols.get(key);
        list.sort((a, b) => Number(b.isDecision) - Number(a.isDecision));
        const x = padX + ci * colW;
        list.forEach((nd, ri) => {
            const y = 38 + ((height - 56) * (ri + 0.5)) / Math.max(1, list.length);
            pos.set(nd.id, { x, y, node: nd });
        });
    });

    const svg = svgEl('svg', {
        className: 'cl-svg',
        viewBox: `0 0 ${width} ${height}`,
        role: 'img',
        'aria-label': `Implication graph for conflict clause ${(graph.conflictClauseIndex ?? 0) + 1}`
    });

    const defs = svgEl('defs', {}, [
        svgEl('marker', {
            id: 'clArrowSat',
            viewBox: '0 0 10 10',
            refX: 9, refY: 5,
            markerWidth: 6, markerHeight: 6,
            orient: 'auto'
        }, [
            svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: 'var(--cl-grid-bold)' })
        ]),
        svgEl('marker', {
            id: 'clArrowConflict',
            viewBox: '0 0 10 10',
            refX: 9, refY: 5,
            markerWidth: 6, markerHeight: 6,
            orient: 'auto'
        }, [
            svgEl('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: 'var(--cl-bad-text)' })
        ])
    ]);
    svg.appendChild(defs);

    colKeys.forEach((key, ci) => {
        svg.appendChild(svgEl('text', {
            x: padX + ci * colW,
            y: 18,
            fill: 'var(--cl-svg-sub)',
            'font-size': '10',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: key === 'CONFLICT' ? 'Conflict' : `Level ${key}`
        }));
    });

    for (const e of edges) {
        const a = pos.get(e.from);
        const b = pos.get(e.to);
        if (!a || !b) continue;
        const isConfEdge = e.to === 'CONFLICT';
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;
        const rStart = Math.round(boxWidthFor(a.node) / 2) + 2;
        const rEnd = Math.round(boxWidthFor(b.node) / 2) + 4;
        const x1 = a.x + (dx / dist) * rStart;
        const y1 = a.y + (dy / dist) * rStart;
        const x2 = b.x - (dx / dist) * rEnd;
        const y2 = b.y - (dy / dist) * rEnd;

        svg.appendChild(svgEl('line', {
            x1, y1, x2, y2,
            stroke: isConfEdge ? 'var(--cl-bad-text)' : 'var(--cl-grid-bold)',
            'stroke-width': isConfEdge ? 2 : 1.2,
            'marker-end': isConfEdge ? 'url(#clArrowConflict)' : 'url(#clArrowSat)'
        }));

        svg.appendChild(svgEl('text', {
            x: (x1 + x2) / 2,
            y: (y1 + y2) / 2 - 3,
            fill: isConfEdge ? 'var(--cl-bad-text)' : 'var(--cl-svg-sub)',
            'font-size': '8.5',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: `C${(e.clauseIndex ?? 0) + 1}`
        }));
    }

    for (const { x, y, node } of pos.values()) {
        const w = boxWidthFor(node);
        const h = 24;
        let fill = 'var(--cl-surface-alt)';
        let stroke = 'var(--cl-grid-bold)';
        let textFill = 'var(--cl-svg-label)';
        if (node.isConflict) {
            fill = 'var(--cl-bad-bg)';
            stroke = 'var(--cl-bad-text)';
            textFill = 'var(--cl-bad-text)';
        } else if (node.isDecision) {
            fill = 'var(--cl-info-bg)';
            stroke = 'var(--cl-info-text)';
            textFill = 'var(--cl-info-text)';
        }
        svg.appendChild(svgEl('rect', {
            x: x - w / 2, y: y - h / 2, width: w, height: h, rx: 6,
            fill, stroke, 'stroke-width': node.isDecision || node.isConflict ? 2 : 1.2
        }));
        svg.appendChild(svgEl('text', {
            x, y: y + 4,
            fill: textFill,
            'font-size': '9.5',
            'font-weight': node.isDecision || node.isConflict ? '700' : '500',
            'font-family': 'JetBrains Mono, monospace',
            'text-anchor': 'middle',
            text: labelFor(node)
        }));
    }

    return svg;
}

// Select clauses to render: all clauses up to 80, or a priority window for huge formulas.
function selectClausesForDisplay(visibleClauses, assignMap, activeIdx) {
    const evaluated = [];
    for (let i = 0; i < visibleClauses.length; i++) {
        const cl = visibleClauses[i];
        const ev = evaluateClauseStatus(cl.literals, assignMap);
        evaluated.push({ ...cl, status: ev.status, unitLit: ev.unitLit });
    }
    if (evaluated.length <= 80) {
        return { rows: evaluated, truncatedList: false, total: evaluated.length };
    }

    const picked = new Set();
    const rows = [];
    const add = (item) => {
        if (!item || picked.has(item.index) || rows.length >= 48) return;
        picked.add(item.index);
        rows.push(item);
    };

    if (activeIdx !== null && activeIdx !== undefined && evaluated[activeIdx]) {
        add(evaluated[activeIdx]);
    }
    for (const item of evaluated) if (item.status === 'conflicting') add(item);
    for (const item of evaluated) if (item.status === 'unit') add(item);
    for (let i = evaluated.length - 1; i >= 0; i--) {
        if (evaluated[i].isLearned) add(evaluated[i]);
    }
    for (const item of evaluated) if (item.status === 'open') add(item);
    for (const item of evaluated) add(item);

    rows.sort((a, b) => a.index - b.index);
    return { rows, truncatedList: true, total: evaluated.length };
}

function renderClauseListBox(lesson, step) {
    const varNames = lesson.varNames;
    const assignMap = step.assignMap || new Map();
    const visibleClauses = (lesson.allClauses || []).slice(0, step.clauseCount ?? 0);
    const counts = step.clauseCounts || { satisfied: 0, open: 0, unit: 0, conflicting: 0 };
    const { rows, truncatedList, total } = selectClausesForDisplay(visibleClauses, assignMap, step.activeClauseIndex);

    const box = el('div', { className: 'cl-subbox cl-sat-clauses-box' });
    box.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        'Clauses at This Step',
        el('span', { className: 'cl-meta', text: `${total} active` })
    ]));

    // Status count pills
    const summary = el('div', { className: 'cl-sat-status-bar', 'aria-label': 'Clause status counts' }, [
        el('span', { className: 'cl-sat-pill is-satisfied', dataset: { satCount: 'satisfied' }, text: `Satisfied: ${counts.satisfied}` }),
        el('span', { className: 'cl-sat-pill is-open', dataset: { satCount: 'open' }, text: `Open: ${counts.open}` }),
        el('span', { className: 'cl-sat-pill is-unit', dataset: { satCount: 'unit' }, text: `Unit: ${counts.unit}` }),
        el('span', { className: 'cl-sat-pill is-conflicting', dataset: { satCount: 'conflicting' }, text: `Conflicting: ${counts.conflicting}` })
    ]);
    box.appendChild(summary);

    if (truncatedList) {
        box.appendChild(el('p', {
            className: 'cl-hint',
            text: `Showing ${rows.length} of ${total} clauses (active, conflicting, unit, learned, and open clauses first).`
        }));
    }

    const list = el('div', { className: 'cl-sat-clause-list', role: 'list', 'aria-label': 'Formula clauses' });
    for (const item of rows) {
        const meta = CLAUSE_STATUS_META[item.status] || CLAUSE_STATUS_META.open;
        const isActive = item.index === step.activeClauseIndex;
        const rowCls = `cl-sat-clause-row ${meta.cls}${isActive ? ' is-active' : ''}${item.isLearned ? ' is-learned-clause' : ''}`;

        const litNodes = [];
        item.literals.forEach((lit, li) => {
            if (li > 0) {
                litNodes.push(el('span', { className: 'cl-sat-or', text: 'or' }));
            }
            const v = Math.abs(lit);
            let litCls = 'cl-sat-lit';
            if (assignMap.has(v)) {
                const isTrue = assignMap.get(v) === (lit > 0);
                litCls += isTrue ? ' is-true' : ' is-false';
            } else if (item.status === 'unit' && item.unitLit === lit) {
                litCls += ' is-unit-lit';
            }
            if (isActive && step.activeLit === lit) {
                litCls += ' is-just-forced';
            }
            litNodes.push(el('span', { className: litCls, text: formatSatLitPlain(lit, varNames) }));
        });

        list.appendChild(el('div', {
            className: rowCls,
            role: 'listitem',
            dataset: {
                clauseIndex: item.index,
                clauseStatus: item.status
            }
        }, [
            el('span', {
                className: 'cl-sat-clause-id',
                text: item.isLearned ? `C${item.index + 1}*` : `C${item.index + 1}`
            }),
            el('span', { className: 'cl-sat-clause-lits' }, litNodes),
            el('span', { className: `cl-sat-clause-badge ${meta.cls}`, text: meta.label })
        ]));
    }
    box.appendChild(list);
    return box;
}

function renderTrailBox(step) {
    const trailByLevel = step.trailByLevel || [];
    const trailBox = el('div', { className: 'cl-subbox' });
    trailBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        'Assignment Trail by Decision Level',
        el('span', { className: 'cl-meta', text: 'Blue = guess, Plain = forced' })
    ]));

    if (trailByLevel.length === 0 || trailByLevel.every((lvl) => (lvl.assignments || []).length === 0)) {
        trailBox.appendChild(el('p', { className: 'cl-hint', text: 'No variables assigned yet at this step.' }));
        return trailBox;
    }

    const cols = el('div', { className: 'cl-trail-levels' });
    for (const lvl of trailByLevel) {
        const col = el('div', { className: 'cl-level-col', dataset: { decisionLevel: lvl.level } }, [
            el('div', { className: 'cl-level-head', text: `Level ${lvl.level}` })
        ]);
        const list = lvl.assignments || [];
        if (list.length === 0) {
            col.appendChild(el('span', { className: 'cl-meta', text: '(empty)' }));
        } else {
            for (const a of list.slice(0, 24)) {
                const sign = a.lit < 0 ? '-' : '+';
                const label = a.varName ? `${sign}${a.varName}` : String(a.lit);
                const isLatest = step.activeLit === a.lit && step.decisionLevel === lvl.level;
                const chipCls = `cl-lit-chip${a.isDecision ? ' is-decision' : ''}${isLatest ? ' is-latest' : ''}`;
                col.appendChild(el('div', { className: chipCls }, [
                    el('span', { text: label }),
                    el('span', {
                        className: 'cl-lit-reason',
                        text: a.isDecision ? 'guess' : `C${(a.reasonClause ?? 0) + 1}`
                    })
                ]));
            }
            if (list.length > 24) {
                col.appendChild(el('span', { className: 'cl-meta', text: `+${list.length - 24} more` }));
            }
        }
        cols.appendChild(col);
    }
    trailBox.appendChild(cols);
    return trailBox;
}

export function renderSatStage(container, { cnfModel, result, lesson, stepIdx, onSeek }) {
    clear(container);
    if (!lesson || !lesson.isLesson) {
        container.appendChild(el('p', { className: 'cl-hint', text: 'Run a SAT solve to view the step-by-step lesson.' }));
        return;
    }

    const steps = lesson.steps || [];
    const clampedIdx = Math.max(0, Math.min(steps.length - 1, stepIdx));
    const step = steps[clampedIdx];
    if (!step) return;

    const varNames = lesson.varNames || cnfModel?.varNames || null;
    const conflictIndices = lesson.conflictLessonIndices || [];

    // 1. Primary lesson layout: Clause List alongside Trail by Decision Level
    const topSplit = el('div', { className: 'cl-sat-main-split' });
    topSplit.appendChild(renderClauseListBox(lesson, step));
    topSplit.appendChild(renderTrailBox(step));
    container.appendChild(topSplit);

    // 2. Secondary row: Conflict Implication Graph + Learned Clauses
    const bottomSplit = el('div', { className: 'cl-split-2' });

    const impBox = el('div', { className: 'cl-subbox' });
    const impHeader = el('h3', { className: 'cl-subbox-title' }, [
        'Conflict Implication Graph',
        conflictIndices.length > 0
            ? el('button', {
                type: 'button',
                className: 'cl-btn cl-btn-small',
                text: `Jump to Conflict (${conflictIndices.length})`,
                onClick: () => {
                    const next = conflictIndices.find((idx) => idx > clampedIdx) ?? conflictIndices[0];
                    if (typeof onSeek === 'function') onSeek(next);
                }
            })
            : el('span', { className: 'cl-meta', text: '0 conflicts in trace' })
    ]);
    impBox.appendChild(impHeader);

    if (step.implicationGraph) {
        const g = step.implicationGraph;
        const clauseNum = (g.conflictClauseIndex ?? 0) + 1;
        const clauseLits = (g.conflictClause || []).map((l) => formatSatLitPlain(l, varNames)).join(' or ');
        impBox.appendChild(el('p', {
            className: 'cl-hint',
            text: `Conflict at lesson step ${(step.conflictStepIndex ?? clampedIdx) + 1} on Clause ${clauseNum}: (${clauseLits})`
        }));
        impBox.appendChild(renderImplicationGraph(g, varNames));
    } else if (conflictIndices.length > 0) {
        impBox.appendChild(el('p', {
            className: 'cl-hint',
            text: 'Step forward to a conflict (or click Jump to Conflict) to inspect the implication graph.'
        }));
    } else {
        impBox.appendChild(el('p', {
            className: 'cl-hint',
            text: 'No conflict implication graph in this trace (DPLL does not build one, or propagation solved with zero conflicts).'
        }));
    }

    const learnedSoFar = step.learnedSoFar || [];
    const learnedBox = el('div', { className: 'cl-subbox' });
    learnedBox.appendChild(el('h3', { className: 'cl-subbox-title' }, [
        'Learned 1-UIP Clauses',
        el('span', { className: 'cl-meta', text: `${learnedSoFar.length} learned so far` })
    ]));
    if (learnedSoFar.length === 0) {
        learnedBox.appendChild(el('p', {
            className: 'cl-hint',
            text: 'No learned clauses at this step (DPLL does not learn clauses; CDCL learns a 1-UIP clause on each conflict).'
        }));
    } else {
        const list = el('ul', { className: 'cl-cert-checks' });
        for (const lc of learnedSoFar.slice(-8).reverse()) {
            const textClause = lc.clause.map((l) => formatSatLitPlain(l, varNames)).join(' or ');
            list.appendChild(el('li', { className: 'cl-cert-check' }, [
                el('span', { className: 'cl-cert-mark is-pass', text: `L${lc.backjumpLevel}` }),
                el('span', { text: `C${lc.clauseIndex + 1}*: (${textClause})` })
            ]));
        }
        learnedBox.appendChild(list);
    }

    bottomSplit.appendChild(impBox);
    bottomSplit.appendChild(learnedBox);
    container.appendChild(bottomSplit);
}

export function renderSatComparison(container, data) {
    clear(container);
    if (!data) return;

    if (data.kind === 'cdcl_dpll') {
        const table = el('table', { className: 'cl-data-table', 'aria-label': 'CDCL versus DPLL comparison' });
        table.appendChild(el('thead', {}, el('tr', {}, [
            el('th', { text: 'Solver' }),
            el('th', { text: 'Status' }),
            el('th', { text: 'Decisions' }),
            el('th', { text: 'Propagations' }),
            el('th', { text: 'Conflicts' }),
            el('th', { text: 'Learned Clauses' }),
            el('th', { text: 'Backjumps' }),
            el('th', { text: 'Solve (ms)' })
        ])));
        const tbody = el('tbody');
        const conflicts = data.rows.map((r) => r.stats?.conflicts ?? Infinity);
        const minConf = Math.min(...conflicts);
        const maxConf = Math.max(...conflicts);
        const hasUniqueMin = data.rows.length > 1 && minConf < maxConf;
        for (const r of data.rows) {
            const isFewestConf = hasUniqueMin && (r.stats?.conflicts ?? Infinity) === minConf;
            tbody.appendChild(el('tr', { className: isFewestConf ? 'cl-highlight-row' : '' }, [
                el('td', { text: r.label }),
                el('td', { text: r.status }),
                el('td', { text: String(r.stats?.decisions ?? '--') }),
                el('td', { text: String(r.stats?.propagations ?? '--') }),
                el('td', {}, [
                    String(r.stats?.conflicts ?? '--'),
                    isFewestConf ? el('span', { className: 'cl-row-tag', text: 'fewest conflicts' }) : null
                ]),
                el('td', { text: String(r.stats?.learnedClauses ?? 0) }),
                el('td', { text: String(r.stats?.backjumps ?? 0) }),
                el('td', { text: r.elapsedMs !== undefined ? r.elapsedMs.toFixed(1) : '--' })
            ]));
        }
        table.appendChild(tbody);
        container.appendChild(el('div', { className: 'cl-table-wrap' }, [table]));
        container.appendChild(el('p', {
            className: 'cl-hint',
            text: 'Highlight marks fewest conflicts, not fastest wall time. CDCL learns 1-UIP clauses and backjumps to cut search conflicts, while DPLL does less bookkeeping per step and can finish in fewer milliseconds on tiny instances.'
        }));
        return;
    }

    if (data.kind === 'amo') {
        const table = el('table', { className: 'cl-data-table', 'aria-label': 'At-Most-One encoding sizes and solve effort' });
        table.appendChild(el('thead', {}, el('tr', {}, [
            el('th', { text: 'Encoding' }),
            el('th', { text: 'n=8 (Clauses / Aux)' }),
            el('th', { text: 'n=100 (Clauses / Aux)' }),
            el('th', { text: 'Instance Vars' }),
            el('th', { text: 'Instance Clauses' }),
            el('th', { text: 'Decisions' }),
            el('th', { text: 'Propagations' }),
            el('th', { text: 'Conflicts' })
        ])));
        const tbody = el('tbody');
        for (const r of data.rows) {
            tbody.appendChild(el('tr', {}, [
                el('td', { text: r.label }),
                el('td', { text: `${r.n8.clausesAdded} / ${r.n8.auxVars}` }),
                el('td', { text: `${r.n100.clausesAdded} / ${r.n100.auxVars}` }),
                el('td', { text: String(r.numVars ?? '--') }),
                el('td', { text: String(r.numClauses ?? '--') }),
                el('td', { text: String(r.stats?.decisions ?? '--') }),
                el('td', { text: String(r.stats?.propagations ?? '--') }),
                el('td', { text: String(r.stats?.conflicts ?? '--') })
            ]));
        }
        table.appendChild(tbody);
        container.appendChild(el('div', { className: 'cl-table-wrap' }, [table]));
        container.appendChild(el('p', {
            className: 'cl-hint',
            text: 'Pairwise uses n(n-1)/2 clauses with 0 auxiliary variables; Sinz sequential counter uses 3n-4 clauses and n-1 auxiliary variables; Bitwise uses n*ceil(log2 n) clauses and ceil(log2 n) auxiliary variables. Smaller clause counts trade off against auxiliary variables and propagation work, so no single encoding is fastest on every formula.'
        }));
    }
}
