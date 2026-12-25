// Main orchestrator for Constraint Lab: manages mode switching, model-before-solve
// inspection, off-thread WASM solves, step playback, certificates, exports, and exercises.

import { initEngine, engine } from './engine.js';
import { TracePlayer } from './player.js';
import {
    loadAnchors,
    loadSatlibFile,
    summarizeDimacs,
    GUIDED_SUDOKU_GIVENS,
    MINI_4X4_GIVENS,
    MINI_4X4_SOLUTION,
    buildMini4x4SudokuCp,
    buildMini4x4SudokuSat,
    NURSE_PRESETS,
    NURSE_WEEK_REQUESTS,
    buildNurseSchedulingCp,
    OVEN_PRESETS,
    buildOvenSchedulingCp,
    exportOvenDimacs,
    PROBLEM_MAP,
    MODE_EXERCISES,
    GLOSSARY
} from './presets.js';
import { el, clear, fmtNum } from './dom.js';
import { lessonBadgeInfo, renderRawTraceLog } from './lesson.js';
import { buildCpLesson, buildSudokuLesson, buildNQueensLesson, buildWorkerLesson } from './lesson-cp.js';
import { buildNurseLesson } from './lesson-nurse.js';
import { buildOvenLesson } from './lesson-oven.js';
import { buildSatLesson } from './lesson-sat.js';
import { buildColoringLesson } from './lesson-coloring.js';
import { buildLpMipLesson, buildLpLesson, buildMipLesson } from './lesson-lpmip.js';
import { buildFlowsLesson } from './lesson-flows.js';
import { renderCpStage, renderCpComparison, reconstructCpState } from './render-cp.js';
import { renderSatStage, renderSatComparison } from './render-sat.js';
import { renderColoringStage, renderColoringComparison } from './render-coloring.js';
import { renderLpMipStage, renderKnapsackComparison } from './render-lpmip.js';
import { renderFlowStage } from './render-flows.js';
import {
    CPSAT_PRESETS,
    CPSAT_CLOCK_BASE,
    CPSAT_DEFAULT_TRACE_BUDGET,
    CPSAT_CUSTOM_MAX_NODES,
    CPSAT_CUSTOM_MAX_CONFLICTS,
    buildCpSatScheduleModel,
    buildCpSatLcgLesson,
    buildCpSatPlainCpLesson,
    summarizeCpSatComparison,
    formatLearnedRuleSentence,
    replayLcgScheduleTrace,
    replayCpScheduleTrace
} from './lesson-cpsat.js';
import { renderCpSatStage } from './render-cpsat.js';
import {
    CPSAT_MAX_JOBS,
    validateCustomJobs,
    findPrecedenceCycle,
    serializeCustomJobs,
    createCustomOvensController
} from './cpsat-custom.js';
import {
    UNIQUENESS_NODE_LIMIT,
    CUSTOM_SOLVE_MAX_NODES,
    parseSudokuString,
    formatSudokuGivens,
    findSudokuDuplicates,
    classifyUniquenessResult,
    checkSudokuUniqueness,
    createCustomSudokuController
} from './sudoku-custom.js';

const $ = (id) => document.getElementById(id);

// Enough to record Inkala 2012 under Regin (765 steps) while keeping pairwise (13,903 steps) cut off.
const CP_TRACE_BUDGET = 1200;

const state = {
    ready: false,
    version: null,
    anchors: null,
    mode: 'cp',
    solving: false,
    solveSeq: 0,
    flowViewMode: 'flow',
    nQueensN: 6,

    // Current prepared model & solve result for the active mode
    currentModel: null,
    currentCnf: null,
    currentDimacs: null,
    customDimacsFilename: null,
    currentGraphKey: 'crown',
    currentGraphMeta: null,
    currentGreedyOrder: null,
    currentResult: null,
    currentLesson: null,
    currentExports: [],
    activeExportIdx: 0,
    secondaryData: null,
    customSudokuUniqueness: null,
    cpsatActiveSolver: 'lcg',
    cpsatBundle: null
};

let customSudoku = null;
let customOvens = null;

const player = new TracePlayer(handlePlayerUpdate);

function showBanner(msg, isError = false) {
    const b = $('engineBanner');
    if (!msg) {
        b.hidden = true;
        b.textContent = '';
        b.classList.remove('is-error');
        return;
    }
    b.hidden = false;
    b.textContent = msg;
    b.classList.toggle('is-error', isError);
}

function setStatusBadge(elNode, text, tone = '') {
    elNode.textContent = text;
    elNode.className = 'cl-status-pill';
    if (tone) elNode.classList.add(tone);
}

function statusTone(status) {
    if (status === 'OPTIMAL') return 'is-ok';
    if (status === 'FEASIBLE') return 'is-info';
    if (status === 'INFEASIBLE' || status === 'UNBOUNDED') return 'is-bad';
    if (status === 'INFEASIBLE_OR_UNBOUNDED' || status === 'UNKNOWN') return 'is-warn';
    return '';
}

function renderProblemMap() {
    const tbody = $('problemMapBody');
    clear(tbody);
    const activeCpPreset = $('cpPresetSelect')?.value || '';
    for (const row of PROBLEM_MAP) {
        const isActive = row.cpPreset
            ? (state.mode === 'cp' && (activeCpPreset === row.cpPreset || (row.cpPreset === 'nurse_scheduling' && activeCpPreset === 'oven_scheduling')))
            : (row.mode === 'cp'
                ? (state.mode === 'cp' && activeCpPreset !== 'nurse_scheduling' && activeCpPreset !== 'oven_scheduling')
                : state.mode === row.mode);
        const activateRow = async () => {
            if (row.cpPreset) {
                await switchMode('cp', false);
                $('cpPresetSelect').value = row.cpPreset;
                applyDefaultValOrderForCpPreset(row.cpPreset);
                syncCpLessonPicker(row.cpPreset);
                setSecondary(null);
                await solveCurrentMode();
            } else {
                await switchMode(row.mode);
            }
        };
        const tr = el('tr', {
            className: `cl-map-row${isActive ? ' active' : ''}`,
            tabindex: '0',
            role: 'button',
            'aria-label': `Open ${row.paradigm} mode`,
            dataset: row.cpPreset ? { mapMode: row.mode, mapPreset: row.cpPreset } : { mapMode: row.mode },
            onClick: activateRow,
            onKeydown: (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault();
                    activateRow();
                }
            }
        }, [
            el('td', { dataset: { label: 'Problem Shape' }, text: row.shape }),
            el('td', { className: 'cl-map-paradigm', dataset: { label: 'Solver Family' }, text: row.paradigm }),
            el('td', { dataset: { label: 'Worked Examples' }, text: row.example }),
            el('td', { dataset: { label: 'What You Get Back' }, text: row.output })
        ]);
        tbody.appendChild(tr);
    }
}

function renderExercises() {
    const list = $('exerciseList');
    clear(list);
    const items = MODE_EXERCISES[state.mode] || [];
    for (const ex of items) {
        list.appendChild(el('article', { className: 'cl-exercise-card' }, [
            el('h3', { className: 'cl-exercise-title', text: ex.title }),
            el('p', { className: 'cl-exercise-detail' }, [el('strong', { text: 'Change: ' }), ex.change]),
            el('p', { className: 'cl-exercise-detail' }, [el('strong', { text: 'Watch: ' }), ex.watch]),
            el('button', {
                type: 'button',
                className: 'cl-btn cl-btn-small cl-exercise-btn',
                text: 'Run exercise',
                dataset: { exerciseId: ex.id },
                onClick: () => runExercise(ex.id)
            })
        ]));
    }
}

function renderGlossary(filter = '') {
    const list = $('glossaryList');
    clear(list);
    const q = filter.trim().toLowerCase();
    for (const item of GLOSSARY) {
        if (q && !item.term.toLowerCase().includes(q) && !item.def.toLowerCase().includes(q)) continue;
        list.appendChild(el('div', { className: 'cl-glossary-item' }, [
            el('dt', { text: item.term }),
            el('dd', { text: item.def })
        ]));
    }
}

function renderIgnoredNameNote(container, ignoredLines) {
    if (!container) return;
    clear(container);
    if (!Array.isArray(ignoredLines) || ignoredLines.length === 0) {
        container.hidden = true;
        return;
    }
    container.hidden = false;
    const count = ignoredLines.length;
    container.appendChild(el('p', {
        className: 'cl-dimacs-note-title',
        text: `Ignored ${count} variable-name ${count === 1 ? 'comment' : 'comments'}:`
    }));
    const list = el('ul', { className: 'cl-dimacs-note-list' });
    for (const item of ignoredLines) {
        list.appendChild(el('li', { text: item.detail || item.text }));
    }
    container.appendChild(list);
}

function renderDimacsFileInfo(prepared) {
    const summaryEl = $('satDimacsFileSummary');
    const noteEl = $('satDimacsNameNote');
    if (!summaryEl || !noteEl) return;
    if (!prepared || prepared.dimacs === null) {
        summaryEl.hidden = true;
        summaryEl.textContent = '';
        renderIgnoredNameNote(noteEl, []);
        return;
    }
    const label = prepared.fileLabel || 'Custom DIMACS';
    const totalVars = prepared.cnf?.numVars ?? 0;
    const named = prepared.namedVarCount ?? 0;
    const unnamed = Math.max(0, totalVars - named);
    const clauseCount = prepared.cnf?.clauses?.length ?? 0;
    const namePart = named > 0
        ? ` (${named} named, ${unnamed} using x<n>)`
        : ' (no variable-name comments; using x<n>)';
    summaryEl.textContent = `${label}: ${totalVars} variables${namePart}, ${clauseCount} clauses.`;
    summaryEl.hidden = false;
    renderIgnoredNameNote(noteEl, prepared.ignoredNameLines || []);
}

function renderModelSummary({ english, variables, constraints, objective, ignoredNameLines = [] }) {
    $('modelPlainEnglish').textContent = english;
    const dl = $('modelSpecList');
    clear(dl);
    const entries = [
        ['Variables', variables],
        ['Constraints', constraints],
        ['Objective', objective || 'None (feasibility / satisfaction)']
    ];
    for (const [k, v] of entries) {
        dl.appendChild(el('dt', { text: k }));
        dl.appendChild(el('dd', { text: v }));
    }
    renderIgnoredNameNote($('modelSummaryNote'), ignoredNameLines);
}

function renderCertificate(cert) {
    const badge = $('certBadge');
    const summary = $('certSummary');
    const checksList = $('certChecksList');
    const detailsEl = $('certDetails');
    clear(checksList);
    clear(detailsEl);

    if (!cert) {
        setStatusBadge(badge, '--');
        summary.textContent = 'Run a solve to inspect the verification certificate.';
        return;
    }

    setStatusBadge(badge, cert.verified ? 'VERIFIED' : 'FAILED', cert.verified ? 'is-ok' : 'is-bad');
    summary.textContent = `${cert.kind}: ${cert.summary}`;

    for (const chk of cert.checks || []) {
        checksList.appendChild(el('li', { className: 'cl-cert-check' }, [
            el('span', {
                className: `cl-cert-mark ${chk.passed ? 'is-pass' : 'is-fail'}`,
                text: chk.passed ? 'PASS' : 'FAIL'
            }),
            el('div', {}, [
                el('strong', { text: `${chk.name}: ` }),
                el('span', { text: chk.detail })
            ])
        ]));
    }

    if (cert.details && Object.keys(cert.details).length > 0) {
        const parts = Object.entries(cert.details).map(([k, v]) => {
            const val = Array.isArray(v) || (v && typeof v === 'object') ? JSON.stringify(v) : String(v);
            return `${k}=${val}`;
        });
        detailsEl.textContent = `Certificate details: ${parts.join(' | ')}`;
    }
}

function renderExports(exportsList) {
    state.currentExports = exportsList || [];
    state.activeExportIdx = 0;
    const tabs = $('exportFormatTabs');
    clear(tabs);

    state.currentExports.forEach((item, idx) => {
        tabs.appendChild(el('button', {
            type: 'button',
            className: `cl-seg-btn${idx === 0 ? ' active' : ''}`,
            text: item.label,
            onClick: () => {
                state.activeExportIdx = idx;
                tabs.querySelectorAll('.cl-seg-btn').forEach((b, bi) => b.classList.toggle('active', bi === idx));
                $('exportCode').textContent = item.code || '';
            }
        }));
    });

    $('exportCode').textContent = state.currentExports[0]?.code || '# No export available for this model.';
}

function computeLiveCounters(result, stepIdx) {
    if (!result) return [];
    const steps = result.trace?.steps || [];
    const stats = result.stats || {};
    const atEnd = steps.length === 0 || stepIdx >= steps.length - 1;
    const curStep = stepIdx >= 0 && stepIdx < steps.length ? steps[stepIdx] : null;
    const p = curStep?.payload || {};
    const slice = stepIdx >= 0 ? steps.slice(0, stepIdx + 1) : [];

    if (result.mode === 'cp') {
        const nodes = atEnd ? stats.nodes : slice.filter((s) => s.kind === 'branch').length;
        const conflicts = atEnd ? stats.backtracks : slice.filter((s) => s.kind === 'conflict').length;
        const props = atEnd ? stats.propagations : slice.filter((s) => s.kind === 'propagate').length;
        const regin = atEnd ? stats.reginPrunings : slice.reduce((acc, s) => acc + (s.note?.includes('Regin') ? (s.payload?.pruned?.length || 0) : 0), 0);
        const cards = [
            { label: 'Status', val: result.status },
            { label: atEnd ? 'Nodes' : 'Branches (step)', val: String(nodes ?? 0) },
            { label: atEnd ? 'Backtracks' : 'Conflicts (step)', val: String(conflicts ?? 0) },
            { label: 'Propagations', val: String(props ?? 0) },
            { label: 'Regin Prunings', val: String(regin ?? 0) }
        ];
        if (result.solution?.objective !== undefined && result.solution?.objective !== null) {
            cards.push({ label: 'Objective', val: String(atEnd ? result.solution.objective : (p.incumbentObjective ?? '--')) });
        } else if (result.solution?.solutionCount !== undefined) {
            cards.push({ label: 'Solutions', val: String(result.solution.solutionCount) });
        }
        return cards;
    }

    if (result.mode === 'lcg') {
        const conflicts = atEnd ? stats.conflicts : slice.filter((s) => s.kind === 'conflict').length;
        const rules = atEnd ? stats.learnedRules : slice.filter((s) => s.kind === 'conflict' && typeof s.payload?.learnedRuleId === 'number').length;
        const reuses = atEnd ? stats.learnedRuleReuses : 0;
        const backjumps = atEnd ? stats.backjumps : slice.filter((s) => s.kind === 'backjump').length;
        const cards = [
            { label: 'Status', val: result.status },
            { label: 'Decisions', val: String(atEnd ? (stats.decisions ?? 0) : slice.filter((s) => s.kind === 'decide').length) },
            { label: 'Conflicts', val: String(conflicts ?? 0) },
            { label: 'Rules Learned', val: String(rules ?? 0) },
            { label: 'Rules Reused', val: String(reuses ?? 0) },
            { label: 'Jump-backs', val: String(backjumps ?? 0) }
        ];
        if (result.solution?.objective !== undefined && result.solution?.objective !== null) {
            cards.push({ label: 'Finish', val: `${CPSAT_CLOCK_BASE + result.solution.objective}:00` });
        }
        return cards;
    }

    if (result.mode === 'sat') {
        const decisions = atEnd ? stats.decisions : slice.filter((s) => s.kind === 'branch').length;
        const props = atEnd ? stats.propagations : slice.filter((s) => s.kind === 'propagate').length;
        const conflicts = atEnd ? stats.conflicts : slice.filter((s) => s.kind === 'conflict').length;
        const learned = atEnd ? stats.learnedClauses : slice.filter((s) => s.kind === 'learned_clause').length;
        return [
            { label: 'Status', val: result.status === 'OPTIMAL' ? 'SAT (OPTIMAL)' : (result.status === 'INFEASIBLE' ? 'UNSAT' : result.status) },
            { label: 'Decisions', val: String(decisions ?? 0) },
            { label: 'Propagations', val: String(props ?? 0) },
            { label: 'Conflicts', val: String(conflicts ?? 0) },
            { label: 'Learned Clauses', val: String(learned ?? 0) },
            { label: 'Vars / Clauses', val: `${stats.numVars ?? '?'} / ${stats.originalClauses ?? '?'}` }
        ];
    }

    if (result.mode === 'coloring') {
        const used = p.numColorsUsed ?? result.solution?.numColors ?? '--';
        return [
            { label: 'Status', val: result.status },
            { label: 'Colors Used', val: String(used) },
            { label: 'Nodes / Edges', val: `${stats.numNodes ?? '?'} / ${stats.numEdges ?? '?'}` },
            { label: 'Sub-solver Steps', val: String(stats.subSolverSteps ?? 0) }
        ];
    }

    if (result.mode === 'lp') {
        const obj = p.tableau?.objectiveValue ?? result.solution?.objective;
        return [
            { label: 'Status', val: result.status },
            { label: 'Phase', val: String(p.phase ?? '--') },
            { label: 'Pivots', val: String(atEnd ? (stats.totalPivots ?? 0) : (p.pivotCount ?? 0)) },
            { label: 'Objective', val: obj !== undefined ? fmtNum(obj, 4) : '--' }
        ];
    }

    if (result.mode === 'mip') {
        return [
            { label: 'Status', val: result.status },
            { label: 'Nodes Explored', val: String(atEnd ? (stats.nodesExplored ?? 0) : (p.tree?.length ?? 0)) },
            { label: 'Best Bound', val: p.bestBound !== undefined ? fmtNum(p.bestBound, 3) : '--' },
            { label: 'Incumbent', val: atEnd ? fmtNum(result.solution?.objective, 3) : fmtNum(p.incumbentObjective, 3) },
            { label: 'Pruned (Bound)', val: String(stats.nodesPrunedBound ?? 0) }
        ];
    }

    if (result.mode === 'flow' || result.mode === 'bipartite_matching') {
        const total = p.totalFlow ?? result.solution?.maxFlow ?? result.solution?.matchingSize ?? 0;
        const extra = result.mode === 'bipartite_matching'
            ? { label: 'Min Vertex Cover', val: String(result.solution?.minimumVertexCover?.length ?? '--') }
            : { label: 'Min Cut Cap', val: String(result.solution?.minCutCapacity ?? '--') };
        return [
            { label: 'Status', val: result.status },
            { label: result.mode === 'bipartite_matching' ? 'Matching Size' : 'Total Flow', val: String(total) },
            extra,
            { label: 'Augmentations', val: String(stats.augmentations ?? 0) }
        ];
    }

    if (result.mode === 'min_cost_flow' || result.mode === 'linear_sum_assignment') {
        return [
            { label: 'Status', val: result.status },
            { label: 'Total Cost', val: String(p.totalCost ?? result.solution?.totalCost ?? result.solution?.optimalCost ?? 0) },
            { label: 'Remaining Excess', val: String(p.remainingExcess ?? 0) },
            { label: 'Augmentations', val: String(stats.augmentations ?? 0) }
        ];
    }

    return [{ label: 'Status', val: result.status }];
}

function renderCounters(cards) {
    const box = $('liveCounters');
    clear(box);
    for (const c of cards) {
        box.appendChild(el('div', { className: 'cl-counter-card' }, [
            el('span', { className: 'cl-counter-label', text: c.label }),
            el('span', { className: 'cl-counter-val', text: c.val })
        ]));
    }
}

function stepKindClass(kind) {
    const k = String(kind || '').toLowerCase();
    if (k.includes('conflict') || k.includes('infeasible')) return 'is-conflict';
    if (k.includes('solution') || k.includes('optimal') || k.includes('incumbent') || k.includes('min_cut')) return 'is-solution';
    if (k.includes('learned')) return 'is-learned';
    if (k.includes('prune')) return 'is-prune';
    return '';
}

function updateLessonJumpButtons(lesson, currentIdx = 0) {
    const wrap = $('cpLessonJumps');
    if (!lesson || !lesson.isLesson) {
        wrap.hidden = true;
        return;
    }
    const forcedBtn = $('btnJumpForced');
    const guessBtn = $('btnJumpGuess');
    const conflictBtn = $('btnJumpConflict');
    const backtrackBtn = $('btnJumpBacktrack');
    const ruleReuseBtn = $('btnJumpRuleReuse');

    if (lesson.lessonKind === 'nqueens') forcedBtn.textContent = 'Jump to next forced queen';
    else if (lesson.lessonKind === 'worker') forcedBtn.textContent = 'Jump to next forced pick';
    else if (lesson.lessonKind === 'nurse') forcedBtn.textContent = 'Jump to next forced shift';
    else if (lesson.lessonKind === 'oven') forcedBtn.textContent = 'Jump to next forced job';
    else if (lesson.lessonKind === 'cpsat') forcedBtn.textContent = 'Jump to next forced bound';
    else if (lesson.lessonKind === 'sat') forcedBtn.textContent = 'Jump to next forced literal';
    else if (lesson.lessonKind === 'coloring') forcedBtn.textContent = 'Jump to next new color';
    else if (lesson.lessonKind === 'lp') forcedBtn.textContent = 'Jump to next pivot';
    else if (lesson.lessonKind === 'flows') forcedBtn.textContent = 'Jump to next path';
    else forcedBtn.textContent = 'Jump to next forced cell';

    $('btnJumpIncumbent').textContent = lesson.lessonKind === 'nurse'
        ? 'Jump to next best roster'
        : (lesson.lessonKind === 'cpsat' ? 'Jump to best finish' : 'Jump to next best plan');
    $('btnJumpBound').textContent = lesson.lessonKind === 'mip'
        ? 'Jump to next cut branch'
        : (lesson.lessonKind === 'nurse' ? 'Jump to request bound' : 'Jump to cost bound');
    guessBtn.textContent = lesson.lessonKind === 'coloring'
        ? 'Jump to valid k'
        : (lesson.lessonKind === 'mip'
            ? 'Jump to branch'
            : (lesson.lessonKind === 'flows' ? 'Jump to min cut' : 'Jump to guess'));
    conflictBtn.textContent = lesson.lessonKind === 'sat'
        ? 'Jump to conflict'
        : (lesson.lessonKind === 'coloring'
            ? 'Jump to failed k'
            : (lesson.lessonKind === 'cpsat' && lesson.solverKind === 'lcg' ? 'Jump to learn rule' : 'Jump to dead end'));
    backtrackBtn.textContent = lesson.lessonKind === 'sat'
        ? 'Jump to learn & backjump'
        : (lesson.lessonKind === 'cpsat' && lesson.solverKind === 'lcg' ? 'Jump to jump-back' : 'Jump to undo');

    const forcedMatch = lesson.lessonKind === 'coloring'
        ? (s) => Boolean(s.opensNewColor)
        : (lesson.lessonKind === 'lp'
            ? (s) => s.kind === 'pivot'
            : (lesson.lessonKind === 'flows' ? (s) => s.kind === 'augment' : (s) => s.kind === 'forced'));
    const hasForced = lesson.steps.some(forcedMatch);
    const nextForcedIdx = lesson.steps.findIndex((s, i) => i > currentIdx && forcedMatch(s));
    let anyVisible = false;
    if (hasForced) {
        forcedBtn.hidden = false;
        forcedBtn.disabled = nextForcedIdx < 0;
        forcedBtn.dataset.targetStep = String(nextForcedIdx);
        anyVisible = true;
    } else {
        forcedBtn.hidden = true;
        forcedBtn.disabled = true;
        forcedBtn.dataset.targetStep = '-1';
    }

    const stepForwardJumps = [
        { btn: $('btnJumpIncumbent'), match: (s) => s.kind === 'incumbent' },
        { btn: $('btnJumpBound'), match: (s) => s.kind === 'bound' || s.kind === 'prune' }
    ];
    for (const j of stepForwardJumps) {
        const hasAny = lesson.steps.some(j.match);
        const nextIdx = lesson.steps.findIndex((s, i) => i > currentIdx && j.match(s));
        if (hasAny) {
            j.btn.hidden = false;
            j.btn.disabled = nextIdx < 0;
            j.btn.dataset.targetStep = String(nextIdx);
            anyVisible = true;
        } else {
            j.btn.hidden = true;
            j.btn.disabled = true;
            j.btn.dataset.targetStep = '-1';
        }
    }

    const targets = [
        { btn: guessBtn, idx: lesson.steps.findIndex((s) => s.kind === 'guess' || s.kind === 'try_k' || s.kind === 'min_cut') },
        { btn: conflictBtn, idx: lesson.steps.findIndex((s) => s.kind === 'conflict' || ((lesson.lessonKind === 'nurse' || lesson.lessonKind === 'oven' || lesson.lessonKind === 'sudoku' || lesson.lessonKind === 'cpsat') && s.kind === 'infeasible')) },
        { btn: backtrackBtn, idx: lesson.steps.findIndex((s) => s.kind === 'backtrack' || s.kind === 'learn' || s.kind === 'backjump') },
        { btn: ruleReuseBtn, idx: lesson.steps.findIndex((s) => s.kind === 'rule_reuse' || s.isRuleReuse) }
    ];
    for (const t of targets) {
        if (t.idx >= 0) {
            t.btn.hidden = false;
            t.btn.dataset.targetStep = String(t.idx);
            anyVisible = true;
        } else {
            t.btn.hidden = true;
            t.btn.dataset.targetStep = '-1';
        }
    }
    wrap.hidden = !anyVisible;
}

function syncSatLessonPicker(presetKey) {
    document.querySelectorAll('#satLessonPicker .cl-pick-btn').forEach((btn) => {
        const active = btn.dataset.satPreset === presetKey;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (state.mode === 'sat') {
        if (presetKey === 'sudoku_4x4') {
            $('lessonHeading').textContent = 'How a SAT Solver Solves 4x4 Sudoku';
            const lead = $('lessonLead');
            clear(lead);
            lead.append(
                'This is the same 4x4 Sudoku puzzle from the CP tab, encoded as 64 true/false variables like r1c2=3 and CNF clauses for cells, rows, columns, and 2x2 boxes. Step forward to watch unit propagation solve the board, or ',
                el('a', {
                    href: '#cp-sudoku-4x4',
                    className: 'cl-inline-link',
                    id: 'satToCpSudoku4x4Link',
                    text: 'open this same puzzle in the CP tab',
                    onClick: (ev) => {
                        ev.preventDefault();
                        $('cpPresetSelect').value = 'sudoku_4x4';
                        applyDefaultValOrderForCpPreset('sudoku_4x4');
                        syncCpLessonPicker('sudoku_4x4');
                        setSecondary(null);
                        switchMode('cp');
                    }
                }),
                '.'
            );
            return;
        }
        if (presetKey === 'sudoku_custom') {
            $('lessonHeading').textContent = 'How a SAT Solver Solves Your 9x9 Sudoku';
            const lead = $('lessonLead');
            clear(lead);
            lead.append(
                'This is your custom 9x9 Sudoku from the CP tab encoded as 729 Boolean variables and CNF clauses for cells, rows, columns, and 3x3 boxes. Step forward to watch unit propagation and conflict learning, or ',
                el('a', {
                    href: '#cp-sudoku-custom',
                    className: 'cl-inline-link',
                    id: 'satToCpSudokuCustomLink',
                    text: 'edit this puzzle in the CP tab',
                    onClick: (ev) => {
                        ev.preventDefault();
                        $('cpPresetSelect').value = 'sudoku_custom';
                        applyDefaultValOrderForCpPreset('sudoku_custom');
                        syncCpLessonPicker('sudoku_custom');
                        setSecondary(null);
                        if (customSudoku) customSudoku.setEditorOpen(true);
                        switchMode('cp', false);
                    }
                }),
                '.'
            );
            return;
        }
        $('lessonHeading').textContent = 'How a SAT Solver Learns from Conflicts';
        $('lessonLead').textContent = 'Each clause is an OR of Boolean literals that must stay true. Step forward to watch unit clauses force literals, guesses open new decision levels, all-false clauses trigger conflicts, and CDCL learn a new clause to jump back past the dead end.';
    }
}

function syncColoringLessonPicker(graphKey, methodKey) {
    document.querySelectorAll('#coloringLessonPicker .cl-pick-btn').forEach((btn) => {
        const active = btn.dataset.colGraph === graphKey && btn.dataset.colMethod === methodKey;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (state.mode === 'coloring') {
        if (methodKey === 'cp' || methodKey === 'sat') {
            $('lessonHeading').textContent = 'How Exact Search Proves the Smallest Coloring';
            $('lessonLead').textContent = 'A fast heuristic can miss a smaller coloring, so exact CP and SAT solvers test k = 1, 2, ... in order. Step forward to see each k fail until the smallest valid coloring succeeds and proves k - 1 impossible.';
        } else if (methodKey === 'greedy') {
            $('lessonHeading').textContent = 'How Greedy Graph Coloring Picks Colors';
            $('lessonLead').textContent = 'Greedy visits nodes in a fixed order and gives each node the smallest color not used by its neighbors. Step forward to see why a bad order can waste extra colors even on a 2-colorable graph.';
        } else {
            $('lessonHeading').textContent = 'How DSATUR Picks the Tightest Node Next';
            $('lessonLead').textContent = 'DSATUR always colors whichever uncolored node already touches the most distinct neighbor colors, then assigns the smallest color not used by a neighbor. Step forward to watch each node and its neighbors.';
        }
    }
}

function syncLpMipLessonPicker(presetKey) {
    document.querySelectorAll('#lpmipLessonPicker .cl-pick-btn').forEach((btn) => {
        const active = btn.dataset.lpPreset === presetKey;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (state.mode === 'lpmip') {
        if (presetKey === 'knapsack_mip' || presetKey === 'mip_iou') {
            $('lessonHeading').textContent = 'How Branch-and-Bound Solves Integer Programs';
            $('lessonLead').textContent = 'Branch-and-Bound relaxes integer rules to compute an LP upper bound, splits on fractional variables, records whole-number incumbents, and cuts any branch whose LP bound cannot beat the best plan already found.';
        } else {
            $('lessonHeading').textContent = 'How the Simplex Method Walks Corner to Corner';
            $('lessonLead').textContent = 'Every basic feasible solution is a corner of the feasible region. Step forward to watch each pivot bring in a variable with positive reduced cost, run the ratio test to see which constraint runs out first, and slide the objective line toward the optimum.';
        }
    }
}

function syncFlowsLessonPicker(presetKey) {
    document.querySelectorAll('#flowsLessonPicker .cl-pick-btn').forEach((btn) => {
        const active = btn.dataset.flowPreset === presetKey;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (state.mode === 'flows') {
        if (presetKey === 'min_cost_flow' || presetKey === 'linear_assignment') {
            $('lessonHeading').textContent = 'How Successive Shortest Paths Minimize Flow Cost';
            $('lessonLead').textContent = 'Each round finds the cheapest residual path from supply to demand and pushes as much flow as the tightest arc or remaining demand allows. Node potentials stay in sync to certify optimality when all supply is shipped.';
        } else if (presetKey === 'bipartite') {
            $('lessonHeading').textContent = 'How Augmenting Paths Find a Maximum Matching';
            $('lessonLead').textContent = 'Bipartite matching reduces to unit-capacity max flow from S to T. Step forward to watch augmenting paths pair nodes and reroute earlier pairs until no path remains, exposing a matching-size vertex cover.';
        } else {
            $('lessonHeading').textContent = 'How Augmenting Paths Reach Max Flow and Min Cut';
            $('lessonLead').textContent = 'Each step finds a path with spare residual capacity from source to sink, pushes flow up to the tightest arc, and saturates bottlenecks. When no residual path remains, the reachable nodes form the minimum cut.';
        }
    }
}

function applyDefaultValOrderForCpPreset(presetKey) {
    if (presetKey === 'nurse_scheduling') {
        const scenario = $('cpNurseScenario').value;
        $('cpValOrder').value = NURSE_PRESETS[scenario]?.defaultValOrdering || 'minValue';
    } else if (presetKey === 'oven_scheduling') {
        $('cpValOrder').value = 'maxValue';
    } else {
        $('cpValOrder').value = 'minValue';
    }
}

function setNQueensSize(rawN) {
    const parsed = Math.round(Number(rawN));
    const n = Number.isFinite(parsed) ? Math.max(1, Math.min(10, parsed)) : 6;
    state.nQueensN = n;
    const str = String(n);
    $('cpNQueensN').value = str;
    $('cpNQueensNVal').textContent = `N = ${n}`;
    $('nqueensSizeRange').value = str;
    $('nqueensSizeVal').textContent = `N = ${n}`;
    document.querySelectorAll('#nqueensSizeBar [data-nq-size]').forEach((btn) => {
        const active = Number(btn.dataset.nqSize) === n;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    return n;
}

function syncNQueensSubbar() {
    const isNq = state.mode === 'cp' && $('cpPresetSelect').value === 'nqueens';
    $('nqueensSizeBar').hidden = !isNq;
}

function syncNurseSubbar() {
    const isNurse = state.mode === 'cp' && $('cpPresetSelect').value === 'nurse_scheduling';
    const scenario = $('cpNurseScenario').value;
    $('nursePresetBar').hidden = !isNurse;
    $('nurseFloatToggleWrap').hidden = !(isNurse && scenario === 'sick_call');
    document.querySelectorAll('#nursePresetBar .cl-pick-btn').forEach((btn) => {
        const active = btn.dataset.nursePreset === scenario;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

function syncOvenSubbar() {
    const isOven = state.mode === 'cp' && $('cpPresetSelect').value === 'oven_scheduling';
    const scenario = $('cpOvenScenario').value;
    $('ovenPresetBar').hidden = !isOven;
    document.querySelectorAll('#ovenPresetBar .cl-pick-btn').forEach((btn) => {
        const active = btn.dataset.ovenPreset === scenario;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}

function syncCpLessonCopy(presetKey) {
    if (presetKey === 'nqueens') {
        $('lessonHeading').textContent = 'How a Constraint Solver Solves N-Queens';
        $('lessonLead').textContent = 'Each row needs one queen, and no two queens may share a column or diagonal. Step forward to watch each queen shade the squares it attacks, narrow the open squares in other rows, force rows with one safe square left, and undo dead ends.';
    } else if (presetKey === 'worker_assignment') {
        $('lessonHeading').textContent = 'How a Constraint Solver Solves Worker Assignment';
        $('lessonLead').textContent = 'Assign each worker to one distinct task at the lowest total cost, while keeping the extra rule that Alice on Backend requires Dave on Docs. Step forward to watch choices cross out conflicting options, tighten the best total found so far, and cut branches that cannot beat it.';
    } else if (presetKey === 'nurse_scheduling') {
        const scenario = $('cpNurseScenario').value;
        const floatAvail = $('nurseFloatAvail').checked;
        $('lessonHeading').textContent = 'How a Constraint Solver Schedules Nurses';
        if (scenario === 'requests') {
            $('lessonLead').textContent = 'Five nurses cover 21 shifts across a 7-day week (4 to 5 shifts each, at most one shift a day) while trying to honor 20 shift requests. Step forward to watch conflicting requests get resolved, best rosters tighten, and weaker branches get cut.';
        } else if (scenario === 'float') {
            $('lessonLead').textContent = 'ICU (Ana, Raj) and ER (Ben, Kim) each need one nurse per day and night shift across 3 days, with float nurse Dana able to cover either department (at most 2 ER shifts, one place per day). Step forward to watch rules narrow both departments together.';
        } else if (scenario === 'sick_call') {
            $('lessonLead').textContent = floatAvail
                ? 'Raj called in sick from ICU for all 3 days, and float nurse Dana is available to cover. Step forward to watch propagation lock Dana and Ana onto ICU while Ben and Kim cover ER.'
                : 'Raj called in sick from ICU for all 3 days, and float nurse Dana is unavailable. Step forward to watch propagation prove in three steps that ICU night on Day 1 has nobody left, then toggle Float nurse available to rescue the roster.';
        } else {
            $('lessonLead').textContent = 'Four nurses cover morning, evening, and night shifts across 3 days (one nurse per shift, at most one shift a day, 2 to 3 shifts each). Step forward to watch shift coverage, daily limits, and fairness rules cross off options, force shifts, and undo dead ends.';
        }
    } else if (presetKey === 'oven_scheduling') {
        const scenario = $('cpOvenScenario').value;
        $('lessonHeading').textContent = 'How a Constraint Solver Schedules an Oven';
        $('lessonLead').textContent = scenario === 'overbooked'
            ? 'Four bakery jobs compete for one oven from 8:00 to 14:00, with tight morning deadlines (Bread and Pie by 12:00, Cookies by 11:00, and Pie after Bread). Step forward to watch non-overlap and dough-order rules exhaust every option and prove no schedule fits.'
            : 'Four bakery jobs (Bread 2 h, Cookies 1 h, Pie 2 h, Cake 1 h) share one oven from 8:00 to 14:00, with Pie after Bread (shared dough) and Cookies finished by 10:00. Step forward to watch faint possible starts disappear until every job lands cleanly on the timeline.';
    } else if (presetKey === 'sudoku_custom') {
        $('lessonHeading').textContent = 'Solve Your Own 9x9 Sudoku';
        $('lessonLead').textContent = 'Type digits into the grid (arrow keys move between cells) or paste an 81-character puzzle, then press Solve puzzle to step through the same pencil marks, plain sentences, guesses, and dead ends.';
    } else {
        $('lessonHeading').textContent = 'How a Constraint Solver Solves Sudoku';
        $('lessonLead').textContent = 'Every empty cell starts with pencil marks for the digits still possible. Step forward to watch simple row, column, and box rules cross off impossible digits, make a guess when stuck, hit a dead end, and undo back to try the other choice.';
    }
    const isCp = state.mode === 'cp';
    const isSudokuPreset = presetKey !== 'nqueens'
        && presetKey !== 'worker_assignment'
        && presetKey !== 'nurse_scheduling'
        && presetKey !== 'oven_scheduling';
    const isFixed9x9Sudoku = presetKey === 'sudoku_guided'
        || presetKey === 'sudoku_wiki'
        || presetKey === 'sudoku_inkala';
    $('cpDemoNote').hidden = !(isCp && isSudokuPreset);
    $('cpReginCallout').hidden = !(isCp && presetKey !== 'worker_assignment' && presetKey !== 'nurse_scheduling' && presetKey !== 'oven_scheduling');
    $('sudokuCopyBar').hidden = !(isCp && isFixed9x9Sudoku);
    $('customSudokuPanel').hidden = !(isCp && presetKey === 'sudoku_custom');
    syncNQueensSubbar();
    syncNurseSubbar();
    syncOvenSubbar();
}

function syncCpLessonPicker(presetKey) {
    document.querySelectorAll('#cpLessonPicker .cl-pick-btn').forEach((btn) => {
        const active = btn.dataset.cpPreset === presetKey;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    syncCpLessonCopy(presetKey);
    renderProblemMap();
}

function handlePlayerUpdate({ step, index, count, playing, meta }) {
    const scrubber = $('traceScrubber');
    scrubber.max = String(Math.max(0, count - 1));
    scrubber.value = String(Math.max(0, index));
    scrubber.disabled = count === 0;

    $('btnPlayPause').textContent = playing ? 'Pause' : 'Play';
    $('btnPlayPause').disabled = count === 0;
    $('btnStepStart').disabled = count === 0 || index <= 0;
    $('btnStepBack').disabled = count === 0 || index <= 0;
    $('btnStepFwd').disabled = count === 0 || index >= count - 1;
    $('btnStepEnd').disabled = count === 0 || index >= count - 1;

    const lesson = state.currentLesson;
    const rawSteps = state.currentResult?.trace?.steps || [];
    let counterStepIdx = index;

    if (count === 0) {
        $('traceStepMeta').textContent = 'No trace steps';
        $('traceStepKind').textContent = 'ready';
        $('traceStepKind').className = 'cl-step-kind';
        $('traceCaptionText').textContent = 'Choose a puzzle and step through how the solver narrows candidates.';
        $('rawTraceMeta').textContent = '--';
        renderRawTraceLog($('rawTraceList'), [], [-1, -1], null);
    } else if (lesson && lesson.isLesson) {
        const truncNote = lesson.truncated
            ? ` (trace budget: ${lesson.rawRecordedSteps} of ${lesson.rawTotalSteps} engine steps)`
            : '';
        $('traceStepMeta').textContent = `Step ${index + 1} / ${count}${truncNote}`;
        const badge = lessonBadgeInfo(step?.kind);
        $('traceStepKind').textContent = badge.label;
        $('traceStepKind').className = badge.tone ? `cl-step-kind ${badge.tone}` : 'cl-step-kind';
        $('traceCaptionText').textContent = step?.sentence || '';

        if (index >= count - 1) {
            counterStepIdx = rawSteps.length - 1;
        } else if (typeof step?.counterRawIndex === 'number') {
            counterStepIdx = step.counterRawIndex;
        } else if (Array.isArray(step?.rawRange)) {
            counterStepIdx = step.rawRange[1];
        } else {
            counterStepIdx = -1;
        }

        $('rawTraceMeta').textContent = `${lesson.rawSteps.length} raw events (${lesson.steps.length} lesson steps)`;
        updateLessonJumpButtons(lesson, index);
        renderRawTraceLog($('rawTraceList'), lesson.rawSteps, step?.rawRange, (rawIdx) => {
            const target = lesson.rawToLessonIndex.get(rawIdx);
            if (target !== undefined) {
                player.pause();
                player.seek(target);
            }
        });
    } else {
        const truncNote = meta.truncated
            ? ` (recorded ${meta.recordedSteps} of ${meta.totalSteps} steps; trace budget ${meta.budget})`
            : '';
        $('traceStepMeta').textContent = `Step ${index + 1} / ${count}${truncNote}`;
        const kind = step?.kind || 'step';
        if (kind === 'truncated') {
            const badge = lessonBadgeInfo('truncated');
            $('traceStepKind').textContent = badge.label;
            $('traceStepKind').className = badge.tone ? `cl-step-kind ${badge.tone}` : 'cl-step-kind';
            counterStepIdx = Math.max(0, rawSteps.length - 1);
        } else {
            $('traceStepKind').textContent = kind;
            $('traceStepKind').className = `cl-step-kind ${stepKindClass(kind)}`;
        }
        $('traceCaptionText').textContent = step?.note || '';

        const rawHighlightIdx = Math.min(index, rawSteps.length - 1);
        $('rawTraceMeta').textContent = `${rawSteps.length} raw engine events`;
        renderRawTraceLog($('rawTraceList'), rawSteps, [rawHighlightIdx, rawHighlightIdx], (rawIdx) => {
            player.pause();
            player.seek(rawIdx);
        });
    }

    renderCounters(computeLiveCounters(state.currentResult, counterStepIdx));
    renderActiveStage(index);
}

function renderActiveStage(stepIdx) {
    const stage = $('visualStage');
    const res = state.currentResult;
    const msText = res?.elapsedMs !== undefined ? `Worker solve: ${res.elapsedMs.toFixed(1)} ms` : '--';
    $('visualSubMeta').textContent = msText;
    let visualTitle = 'Solver State';
    if (state.mode === 'cp' && state.currentLesson?.isLesson) {
        if (state.currentLesson.lessonKind === 'nqueens') visualTitle = 'N-Queens Board & Search Tree';
        else if (state.currentLesson.lessonKind === 'worker') visualTitle = 'Cost Matrix & Search Tree';
        else if (state.currentLesson.lessonKind === 'nurse') visualTitle = 'Nurse Roster & Search Tree';
        else if (state.currentLesson.lessonKind === 'oven') visualTitle = 'Oven Timeline & Search Tree';
        else visualTitle = 'Sudoku Board & Search Tree';
    } else if (state.mode === 'sat' && state.currentLesson?.isLesson) {
        visualTitle = 'Clauses, Decision Trail & Implication Graph';
    } else if (state.mode === 'coloring' && state.currentLesson?.isLesson) {
        const m = state.currentLesson.method;
        visualTitle = (m === 'cp' || m === 'sat') ? 'Graph Coloring & Exact-k Search' : 'Graph Coloring & Neighbor Colors';
    } else if (state.mode === 'lpmip' && state.currentLesson?.isLesson) {
        visualTitle = state.currentLesson.lessonKind === 'mip'
            ? 'Branch-and-Bound Tree & Bounds'
            : (state.currentLesson.isTwoVar ? 'Feasible Region & Simplex Tableau' : 'Simplex Tableau');
    } else if (state.mode === 'flows' && state.currentLesson?.isLesson) {
        visualTitle = state.flowViewMode === 'residual' && $('flowPresetSelect').value !== 'linear_assignment'
            ? 'Residual Network & Augmenting Paths'
            : 'Flow Network, Bottlenecks & Cut';
    } else if (state.mode === 'cpsat' && state.currentLesson?.isLesson) {
        visualTitle = state.cpsatActiveSolver === 'lcg'
            ? 'CP-SAT Oven Timeline & Learned Rules'
            : 'Plain CP Oven Timeline (Guess & Undo)';
        const cmp = state.cpsatBundle?.comparison;
        if (cmp) {
            const c = cmp.lcg.conflicts;
            const r = cmp.lcg.learnedRules;
            const n = cmp.cp.nodes;
            $('visualSubMeta').textContent = state.cpsatActiveSolver === 'lcg'
                ? `Learning: ${c} ${c === 1 ? 'conflict' : 'conflicts'}, ${r} ${r === 1 ? 'rule' : 'rules'}, ${cmp.lcg.learnedRuleReuses} reused`
                : `Plain CP: ${n} ${n === 1 ? 'node' : 'nodes'}, ${cmp.cp.backtracks} undone`;
        }
    }
    $('visualHeading').textContent = visualTitle;

    if (state.mode === 'cp') {
        renderCpStage(stage, {
            presetKey: $('cpPresetSelect').value,
            model: state.currentModel,
            result: res,
            lesson: state.currentLesson,
            traceSteps: player.steps,
            stepIdx,
            onSeek: (idx) => {
                player.pause();
                player.seek(idx);
            }
        });
    } else if (state.mode === 'sat') {
        renderSatStage(stage, {
            cnfModel: state.currentCnf,
            result: res,
            lesson: state.currentLesson,
            stepIdx,
            onSeek: (idx) => {
                player.pause();
                player.seek(idx);
            }
        });
    } else if (state.mode === 'coloring') {
        renderColoringStage(stage, {
            graphKey: state.currentGraphKey,
            graphMeta: state.currentGraphMeta,
            method: $('colMethodSelect').value,
            greedyOrder: state.currentGreedyOrder,
            result: res,
            lesson: state.currentLesson,
            stepIdx
        });
    } else if (state.mode === 'lpmip') {
        renderLpMipStage(stage, {
            presetKey: $('lpPresetSelect').value,
            model: state.currentModel,
            result: res,
            lesson: state.currentLesson,
            stepIdx,
            onSeek: (idx) => {
                player.pause();
                player.seek(idx);
            }
        });
    } else if (state.mode === 'flows') {
        renderFlowStage(stage, {
            presetKey: $('flowPresetSelect').value,
            model: state.currentModel,
            result: res,
            lesson: state.currentLesson,
            stepIdx,
            flowViewMode: state.flowViewMode,
            onToggleFlowView: (mode) => {
                state.flowViewMode = mode;
                document.querySelectorAll('[data-flow-view]').forEach((b) => {
                    b.classList.toggle('active', b.dataset.flowView === mode);
                });
                renderActiveStage(player.index);
            }
        });
    } else if (state.mode === 'cpsat' && state.currentLesson?.isLesson) {
        clear(stage);
        const lessonStep = state.currentLesson.steps[Math.max(0, Math.min(stepIdx, state.currentLesson.steps.length - 1))];
        stage.appendChild(renderCpSatStage({
            lesson: state.currentLesson,
            lessonStep,
            comparison: state.cpsatBundle?.comparison || null,
            activeSolver: state.cpsatActiveSolver,
            onSwitchSolver: (solverKind) => switchCpSatSolver(solverKind),
            onSeekStep: (idx) => {
                player.pause();
                player.seek(idx);
            }
        }));
    }
}

function setSecondary(title, meta, renderFn) {
    const panel = $('secondaryPanel');
    if (!title) {
        panel.hidden = true;
        clear($('secondaryContent'));
        state.secondaryData = null;
        return;
    }
    panel.hidden = false;
    $('secondaryHeading').textContent = title;
    $('secondaryMeta').textContent = meta || '';
    renderFn($('secondaryContent'));
}

// ---------- MODE BUILDERS & SOLVERS ----------

async function buildCpPreset(preset, n) {
    if (preset === 'sudoku_guided') {
        const built = await engine.buildSudokuCp(GUIDED_SUDOKU_GIVENS);
        return {
            built,
            isSudoku: true,
            english: 'Fill the Starter 9x9 Sudoku grid with digits 1..9 so every row, column, and 3x3 box contains all nine digits. Under simple row/column/box rules, propagation hits one guess and one dead end before solving.'
        };
    }
    if (preset === 'sudoku_4x4') {
        return {
            built: buildMini4x4SudokuCp(),
            isSudoku: true,
            english: 'Fill the Mini 4x4 Sudoku warm-up with digits 1..4 so every row, column, and 2x2 box contains all four digits.'
        };
    }
    if (preset === 'sudoku_inkala') {
        const built = await engine.buildInkala2012SudokuCp();
        return {
            built,
            isSudoku: true,
            english: 'Fill the 9x9 Inkala 2012 Sudoku grid with digits 1..9 so every row, column, and 3x3 box contains all nine digits.'
        };
    }
    if (preset === 'sudoku_4x4') {
        const c = buildMini4x4SudokuSat(MINI_4X4_GIVENS, amo);
        return {
            cnf: c.cnf,
            dimacs: null,
            english: `Boolean CNF encoding of the same Mini 4x4 Sudoku puzzle from the CP tab (one Boolean per cell-digit pair like r1c2=3) with ${amo} At-Most-One clauses.`
        };
    }
    if (preset === 'sudoku_wiki') {
        const built = await engine.buildSudokuCp(state.anchors.sudoku[0].givens);
        return {
            built,
            isSudoku: true,
            english: 'Fill the Wikipedia 9x9 Sudoku example so every row, column, and 3x3 box contains digits 1..9 without repetition.'
        };
    }
    if (preset === 'sudoku_custom') {
        const givens = customSudoku ? customSudoku.getGivens() : '.'.repeat(81);
        const clues = customSudoku ? customSudoku.getClueCount() : 0;
        const built = await engine.buildSudokuCp(givens);
        return {
            built,
            isSudoku: true,
            english: `Fill your custom 9x9 Sudoku (${clues} ${clues === 1 ? 'clue' : 'clues'}) with digits 1..9 so every row, column, and 3x3 box contains all nine digits.`
        };
    }
    if (preset === 'nqueens') {
        const built = await engine.buildNQueensCp(n);
        return {
            built,
            isSudoku: false,
            english: `Place ${n} queens on an ${n}x${n} board, one per row, so no two queens share a column or diagonal.`
        };
    }
    if (preset === 'nurse_scheduling') {
        const scenario = $('cpNurseScenario').value;
        const floatAvailable = $('nurseFloatAvail').checked;
        const built = buildNurseSchedulingCp(scenario, { floatAvailable });
        return {
            built,
            isSudoku: false,
            english: built.english,
            lessonOptions: { scenarioKey: scenario, floatAvailable }
        };
    }
    if (preset === 'oven_scheduling') {
        const scenario = $('cpOvenScenario').value;
        const built = buildOvenSchedulingCp(scenario);
        return {
            built,
            isSudoku: false,
            english: built.english,
            lessonOptions: { scenarioKey: scenario },
            extraExports: [
                { label: 'DIMACS CNF', ext: 'cnf', code: exportOvenDimacs(built.model, built.preset) }
            ]
        };
    }
    const built = await engine.buildWorkerAssignmentCp();
    return {
        built,
        isSudoku: false,
        english: 'Assign four workers (alice, bob, carol, dave) to four tasks (design, backend, testing, docs), one task per worker, minimizing total cost.'
    };
}

// Append a plain "trace budget reached" step to a cut-off non-lesson CP trace
// so the final step explains the cutoff instead of jumping to the solved state.
function buildCpTraceForPlayer(res) {
    const trace = res?.trace;
    if (!trace || !trace.truncated) return trace;
    const rawSteps = Array.isArray(trace.steps) ? trace.steps : [];
    const lastRaw = rawSteps[rawSteps.length - 1];
    if (lastRaw && (lastRaw.kind === 'solution' || lastRaw.kind === 'truncated')) {
        return trace;
    }
    const truncStep = {
        index: rawSteps.length,
        kind: 'truncated',
        note: `Trace budget reached after ${trace.recordedSteps} of ${trace.totalSteps} engine steps. The solver finished with status ${res.status}; earlier steps show only the recorded portion of the search.`,
        payload: {
            depth: lastRaw?.payload?.depth ?? 0,
            incumbentObjective: lastRaw?.payload?.incumbentObjective
        }
    };
    return { ...trace, steps: [...rawSteps, truncStep] };
}

function loadCpResultIntoPlayer(presetKey, model, res, lessonOptions = {}) {
    const lesson = buildCpLesson(presetKey, model, res, lessonOptions);
    if (lesson) {
        state.currentLesson = lesson;
        updateLessonJumpButtons(lesson, 0);
        player.load(lesson, false);
        return;
    }
    state.currentLesson = null;
    updateLessonJumpButtons(null);
    player.load(buildCpTraceForPlayer(res), true);
}

async function getFixedSudokuGivens(presetKey) {
    if (presetKey === 'sudoku_guided') return GUIDED_SUDOKU_GIVENS;
    if (presetKey === 'sudoku_wiki') return state.anchors?.sudoku?.[0]?.givens || null;
    if (presetKey === 'sudoku_inkala') return engine.inkala2012SudokuGivens();
    return null;
}

function showCustomSudokuWaitingState() {
    player.pause();
    state.currentModel = null;
    state.currentResult = null;
    state.currentLesson = null;
    state.customSudokuUniqueness = null;
    setStatusBadge($('solveStatusBadge'), 'READY');
    renderCertificate(null);
    renderExports([]);
    updateLessonJumpButtons(null);
    player.load({ steps: [], totalSteps: 0, recordedSteps: 0, budget: 0, truncated: false }, true);
}

async function solveCpMode() {
    const seq = ++state.solveSeq;
    const preset = $('cpPresetSelect').value;
    syncCpLessonPicker(preset);
    if (preset === 'sudoku_custom' && customSudoku?.getValidation().hasDuplicates) {
        customSudoku.setEditorOpen(true);
        setStatusBadge($('solveStatusBadge'), 'DUPLICATE', 'is-bad');
        return;
    }
    const n = state.nQueensN;
    const findAll = $('cpFindAll').checked && preset === 'nqueens';
    const allDifferentMode = $('cpAllDiffMode').value;
    const varOrdering = $('cpVarOrder').value;
    const valOrdering = $('cpValOrder').value;

    // Fold the editor away now, so a finishing solve never closes one the reader has reopened.
    const customGivens = preset === 'sudoku_custom' && customSudoku ? customSudoku.getGivens() : null;
    if (customGivens !== null) {
        customSudoku.setResultNotice(null);
        customSudoku.setEditorOpen(false);
    }
    setStatusBadge($('solveStatusBadge'), 'SOLVING', 'is-info');
    const { built, english, lessonOptions, extraExports } = await buildCpPreset(preset, n);
    if (seq !== state.solveSeq) return;

    state.currentModel = built.model;
    const m = built.model;
    const conTypes = {};
    for (const c of m.constraints || []) conTypes[c.type] = (conTypes[c.type] || 0) + 1;
    renderModelSummary({
        english,
        variables: `${m.variables.length} integer/bool vars (e.g. ${m.variables.slice(0, 4).map((v) => `${v.name} in [${v.min}..${v.max}]`).join(', ')})`,
        constraints: `${m.constraints.length} constraints (${Object.entries(conTypes).map(([k, v]) => `${v} ${k}`).join(', ')})`,
        objective: m.objective ? `${m.objective.sense} sum of ${m.objective.terms.length} linear terms` : null
    });

    const opts = {
        allDifferentMode,
        varOrdering,
        valOrdering,
        findAllSolutions: findAll,
        maxSolutions: findAll ? 1000 : 1,
        traceBudget: findAll ? 150 : CP_TRACE_BUDGET,
        ...(preset === 'sudoku_custom' ? { maxNodes: CUSTOM_SOLVE_MAX_NODES } : {})
    };
    const [res, pyCode] = await Promise.all([
        engine.solveCp(built.json, opts),
        engine.exportCpOrtools(built.json)
    ]);
    if (seq !== state.solveSeq) return;

    let finalLessonOptions = lessonOptions || {};
    if (preset === 'sudoku_custom') {
        const uniqueness = await checkSudokuUniqueness(engine, built.json, res);
        if (seq !== state.solveSeq) return;
        state.customSudokuUniqueness = uniqueness;
        finalLessonOptions = { ...finalLessonOptions, uniqueness };
        if (customSudoku) customSudoku.markSolved(customGivens, uniqueness);
        const satCustomBtn = document.querySelector('#satLessonPicker [data-sat-preset="sudoku_custom"]');
        if (satCustomBtn) satCustomBtn.hidden = false;
    } else {
        state.customSudokuUniqueness = null;
    }

    state.currentResult = res;
    setStatusBadge($('solveStatusBadge'), res.status, statusTone(res.status));
    renderCertificate(res.certificate);
    renderExports([{ label: 'OR-Tools Python', ext: 'py', code: pyCode }, ...(extraExports || [])]);
    loadCpResultIntoPlayer(preset, built.model, res, finalLessonOptions);
}

async function runCpComparison(kind) {
    const seq = ++state.solveSeq;
    const preset = $('cpPresetSelect').value;
    syncCpLessonPicker(preset);
    if (preset === 'sudoku_custom' && customSudoku?.getValidation().hasDuplicates) {
        customSudoku.setEditorOpen(true);
        return;
    }
    const n = state.nQueensN;
    const { built, lessonOptions } = await buildCpPreset(preset, n);
    if (seq !== state.solveSeq) return;

    setStatusBadge($('solveStatusBadge'), 'COMPARING', 'is-info');
    let rows = [];
    let title = '';
    let takeaway = '';

    if (kind === 'alldiff') {
        const [regin, pairwise] = await Promise.all([
            engine.solveCp(built.json, { allDifferentMode: 'globalRegin', varOrdering: $('cpVarOrder').value, traceBudget: CP_TRACE_BUDGET }),
            engine.solveCp(built.json, { allDifferentMode: 'pairwise', varOrdering: $('cpVarOrder').value, traceBudget: CP_TRACE_BUDGET })
        ]);
        if (seq !== state.solveSeq) return;
        rows = [
            { label: 'Global AllDifferent (Regin matching)', ...regin },
            { label: 'Pairwise AllDifferent (x_i != x_j)', ...pairwise }
        ];
        title = `AllDifferent Propagation Comparison (${built.model.name})`;
        takeaway = `Global Regin matching explored ${regin.stats.nodes} nodes (${regin.stats.reginPrunings} Regin prunings, ${regin.elapsedMs.toFixed(1)} ms) vs ${pairwise.stats.nodes} nodes (${pairwise.elapsedMs.toFixed(1)} ms) for pairwise decomposition. Fewer nodes does not guarantee lower wall time when per-node matching costs more on a small instance.`;
        state.currentModel = built.model;
        state.currentResult = regin;
        setStatusBadge($('solveStatusBadge'), regin.status, statusTone(regin.status));
        renderCertificate(regin.certificate);
        const pyCode = await engine.exportCpOrtools(built.json);
        renderExports([{ label: 'OR-Tools Python', ext: 'py', code: pyCode }]);
        loadCpResultIntoPlayer(preset, built.model, regin, lessonOptions);
    } else {
        const [ff, inp] = await Promise.all([
            engine.solveCp(built.json, { allDifferentMode: $('cpAllDiffMode').value, varOrdering: 'firstFail', valOrdering: $('cpValOrder').value, traceBudget: CP_TRACE_BUDGET }),
            engine.solveCp(built.json, { allDifferentMode: $('cpAllDiffMode').value, varOrdering: 'inputOrder', valOrdering: $('cpValOrder').value, traceBudget: CP_TRACE_BUDGET })
        ]);
        if (seq !== state.solveSeq) return;
        rows = [
            { label: 'First-Fail (smallest domain first)', ...ff },
            { label: 'Input Order (fixed variable order)', ...inp }
        ];
        title = `Variable Ordering Comparison (${built.model.name})`;
        takeaway = `First-Fail explored ${ff.stats.nodes} nodes (${ff.stats.backtracks} backtracks, ${ff.elapsedMs.toFixed(1)} ms) vs ${inp.stats.nodes} nodes (${inp.stats.backtracks} backtracks, ${inp.elapsedMs.toFixed(1)} ms) for Input Order.`;
        state.currentModel = built.model;
        state.currentResult = ff;
        setStatusBadge($('solveStatusBadge'), ff.status, statusTone(ff.status));
        renderCertificate(ff.certificate);
        loadCpResultIntoPlayer(preset, built.model, ff, lessonOptions);
    }

    state.secondaryData = { kind, title, rows, takeaway };
    setSecondary(title, 'Same model, one solver setting changed', (box) => renderCpComparison(box, state.secondaryData));
}

async function prepareSatModel() {
    const preset = $('satPresetSelect').value;
    const amo = $('satAmoSelect').value;

    if (preset === 'php43') {
        const c = await engine.compilePigeonholeSat(4, 3, amo);
        return {
            cnf: c.cnf,
            dimacs: null,
            english: 'Place 4 pigeons into 3 holes so every pigeon gets a hole and no hole holds more than one pigeon (unsatisfiable by the Pigeonhole Principle).'
        };
    }
    if (preset === 'php54') {
        const c = await engine.compilePigeonholeSat(5, 4, amo);
        return {
            cnf: c.cnf,
            dimacs: null,
            english: 'Place 5 pigeons into 4 holes so every pigeon gets a hole and at most one pigeon occupies each hole (unsatisfiable).'
        };
    }
    if (preset === 'nqueens4' || preset === 'nqueens8') {
        const n = preset === 'nqueens4' ? 4 : 8;
        const c = await engine.compileNQueensSat(n, amo);
        return {
            cnf: c.cnf,
            dimacs: null,
            english: `Boolean CNF encoding of ${n}-Queens using ${amo} At-Most-One constraints across rows, columns, and diagonals.`
        };
    }
    if (preset === 'sudoku_4x4') {
        const c = buildMini4x4SudokuSat(MINI_4X4_GIVENS, amo);
        return {
            cnf: c.cnf,
            dimacs: null,
            english: `Boolean CNF encoding of the same Mini 4x4 Sudoku puzzle from the CP tab (one Boolean per cell-digit pair like r1c2=3) with ${amo} At-Most-One clauses.`
        };
    }
    if (preset === 'sudoku_wiki') {
        const c = await engine.compileSudokuSat(state.anchors.sudoku[0].givens, amo);
        return {
            cnf: c.cnf,
            dimacs: null,
            english: `Boolean CNF encoding of the Wikipedia 9x9 Sudoku (one Boolean per cell-digit pair) with ${amo} At-Most-One clauses.`
        };
    }
    if (preset === 'sudoku_custom') {
        const givens = customSudoku ? customSudoku.getGivens() : GUIDED_SUDOKU_GIVENS;
        const c = await engine.compileSudokuSat(givens, amo);
        return {
            cnf: c.cnf,
            dimacs: null,
            english: `Boolean CNF encoding of your custom 9x9 Sudoku (one Boolean per cell-digit pair) with ${amo} At-Most-One clauses.`
        };
    }
    if (preset === 'satlib_uf20' || preset === 'satlib_uuf50') {
        const file = preset === 'satlib_uf20' ? 'uf20-01.cnf' : 'uuf50-01.cnf';
        const dimacs = await loadSatlibFile(file);
        const parsed = summarizeDimacs(dimacs);
        return {
            cnf: {
                name: `SATLIB ${file}`,
                numVars: parsed.numVars,
                clauses: parsed.clauses,
                ...(parsed.varNames ? { varNames: parsed.varNames } : {})
            },
            dimacs,
            fileLabel: file,
            namedVarCount: parsed.namedVarCount,
            ignoredNameLines: parsed.ignoredNameLines,
            english: `Verbatim SATLIB uniform random 3-SAT benchmark ${file} (${preset === 'satlib_uf20' ? 'known SAT' : 'known UNSAT'}), including its '%' trailer.`
        };
    }
    // Custom DIMACS
    const dimacs = $('satDimacsInput').value.trim() || 'p cnf 3 2\n1 -2 3 0\n-1 2 0\n';
    const parsed = summarizeDimacs(dimacs);
    const fileLabel = state.customDimacsFilename || 'Custom DIMACS';
    return {
        cnf: {
            name: state.customDimacsFilename ? `DIMACS (${state.customDimacsFilename})` : 'Custom DIMACS CNF',
            numVars: parsed.numVars,
            clauses: parsed.clauses,
            ...(parsed.varNames ? { varNames: parsed.varNames } : {})
        },
        dimacs,
        fileLabel,
        namedVarCount: parsed.namedVarCount,
        ignoredNameLines: parsed.ignoredNameLines,
        english: 'User-supplied DIMACS CNF Boolean formula (parser stops at % trailer if present; reads optional c var <n> <name> or c <n> <name> comments).'
    };
}

function loadSatResultIntoPlayer(cnf, res, algorithm) {
    const lesson = buildSatLesson(cnf, res, { algorithm });
    if (lesson) {
        state.currentLesson = lesson;
        updateLessonJumpButtons(lesson, 0);
        player.load(lesson, false);
        return;
    }
    state.currentLesson = null;
    updateLessonJumpButtons(null);
    player.load(res.trace, true);
}

async function solveSatMode() {
    const seq = ++state.solveSeq;
    const algorithm = $('satAlgoSelect').value;
    syncSatLessonPicker($('satPresetSelect').value);
    setStatusBadge($('solveStatusBadge'), 'SOLVING', 'is-info');

    const prepared = await prepareSatModel();
    if (seq !== state.solveSeq) return;
    state.currentCnf = prepared.cnf;
    state.currentDimacs = prepared.dimacs;

    const namedNote = prepared.namedVarCount > 0
        ? ` (${prepared.namedVarCount} named from DIMACS comments)`
        : '';
    renderDimacsFileInfo(prepared);
    renderModelSummary({
        english: prepared.english,
        variables: `${prepared.cnf.numVars} Boolean variables${namedNote}`,
        constraints: `${prepared.cnf.clauses.length} CNF clauses (algorithm: ${algorithm.toUpperCase()})`,
        objective: 'None (Boolean satisfiability: SAT model or UNSAT RUP proof)',
        ignoredNameLines: prepared.ignoredNameLines || []
    });

    const opts = { algorithm, traceBudget: 400, maxConflicts: 5000 };
    const solvePromise = prepared.dimacs !== null
        ? engine.solveDimacs(prepared.dimacs, opts)
        : engine.solveSat(prepared.cnf, opts);

    const [res, pyCode, dimacsOut] = await Promise.all([
        solvePromise,
        engine.exportSatOrtools(prepared.cnf),
        prepared.dimacs !== null ? Promise.resolve(prepared.dimacs) : engine.exportSatDimacs(prepared.cnf)
    ]);
    if (seq !== state.solveSeq) return;

    state.currentResult = res;
    setStatusBadge($('solveStatusBadge'), res.status === 'OPTIMAL' ? 'SAT (OPTIMAL)' : (res.status === 'INFEASIBLE' ? 'UNSAT (INFEASIBLE)' : res.status), statusTone(res.status));
    renderCertificate(res.certificate);
    renderExports([
        { label: 'OR-Tools Python', ext: 'py', code: pyCode },
        { label: 'DIMACS CNF', ext: 'cnf', code: dimacsOut }
    ]);
    loadSatResultIntoPlayer(prepared.cnf, res, algorithm);
}

async function runSatComparison(kind) {
    const seq = ++state.solveSeq;
    setStatusBadge($('solveStatusBadge'), 'COMPARING', 'is-info');

    if (kind === 'cdcl_dpll') {
        const prepared = await prepareSatModel();
        if (seq !== state.solveSeq) return;
        const runOne = (algo) => prepared.dimacs !== null
            ? engine.solveDimacs(prepared.dimacs, { algorithm: algo, traceBudget: 400, maxConflicts: 5000 })
            : engine.solveSat(prepared.cnf, { algorithm: algo, traceBudget: 400, maxConflicts: 5000 });
        const [cdcl, dpll] = await Promise.all([runOne('cdcl'), runOne('dpll')]);
        if (seq !== state.solveSeq) return;

        state.currentCnf = prepared.cnf;
        state.currentDimacs = prepared.dimacs;
        renderDimacsFileInfo(prepared);
        state.currentResult = cdcl;
        setStatusBadge($('solveStatusBadge'), cdcl.status === 'OPTIMAL' ? 'SAT (OPTIMAL)' : 'UNSAT (INFEASIBLE)', statusTone(cdcl.status));
        renderCertificate(cdcl.certificate);
        const [pyCode, dimacsOut] = await Promise.all([
            engine.exportSatOrtools(prepared.cnf),
            prepared.dimacs !== null ? Promise.resolve(prepared.dimacs) : engine.exportSatDimacs(prepared.cnf)
        ]);
        renderExports([
            { label: 'OR-Tools Python', ext: 'py', code: pyCode },
            { label: 'DIMACS CNF', ext: 'cnf', code: dimacsOut }
        ]);
        loadSatResultIntoPlayer(prepared.cnf, cdcl, 'cdcl');

        const data = {
            kind: 'cdcl_dpll',
            rows: [
                { label: 'CDCL (1-UIP learning)', ...cdcl },
                { label: 'DPLL (chronological)', ...dpll }
            ]
        };
        state.secondaryData = data;
        setSecondary(`CDCL vs DPLL (${prepared.cnf.name})`, 'Same CNF formula', (box) => renderSatComparison(box, data));
        return;
    }

    if (kind === 'amo') {
        const encs = [
            { id: 'pairwise', label: 'Pairwise' },
            { id: 'sequentialCounter', label: 'Sequential Counter (Sinz 2005)' },
            { id: 'bitwise', label: 'Bitwise' }
        ];
        const rows = [];
        for (const enc of encs) {
            const [n8, n100, compiled] = await Promise.all([
                engine.benchmarkAmo(8, enc.id),
                engine.benchmarkAmo(100, enc.id),
                engine.compileNQueensSat(8, enc.id)
            ]);
            const solved = await engine.solveSat(compiled.cnf, { algorithm: 'cdcl', traceBudget: 0 });
            rows.push({
                label: enc.label,
                n8,
                n100,
                numVars: compiled.cnf.numVars,
                numClauses: compiled.cnf.clauses.length,
                stats: solved.stats
            });
        }
        if (seq !== state.solveSeq) return;
        const data = { kind: 'amo', rows };
        state.secondaryData = data;
        setSecondary('At-Most-One (AMO) Encodings Benchmark', 'Sizes at n=8, n=100 + 8-Queens CDCL effort', (box) => renderSatComparison(box, data));
        setStatusBadge($('solveStatusBadge'), state.currentResult?.status || 'READY', statusTone(state.currentResult?.status));
    }
}

function getColoringGraphMeta(graphKey) {
    const graphs = state.anchors.graphs;
    if (graphKey === 'crown') return graphs.find((g) => g.name.toLowerCase().includes('crown'));
    if (graphKey === 'grotzsch') return graphs.find((g) => g.name.toLowerCase().includes('grotzsch'));
    if (graphKey === 'petersen') return graphs.find((g) => g.name.toLowerCase().includes('petersen'));
    return graphs.find((g) => g.name.toLowerCase().includes('mycielski 5'));
}

function getColoringGreedyOrder(graphKey, graphMeta) {
    const mode = $('colGreedyOrderSelect').value;
    if (mode === 'interleaved' && graphKey === 'crown' && Array.isArray(graphMeta.greedyInterleavedOrder)) {
        return graphMeta.greedyInterleavedOrder;
    }
    return Array.from({ length: graphMeta.nodes }, (_, i) => i);
}

function loadColoringResultIntoPlayer(graphModel, graphMeta, res, methodKey, greedyOrder) {
    const lesson = buildColoringLesson(graphModel, res, {
        method: methodKey,
        greedyOrder,
        triangles: graphMeta?.triangles
    });
    if (lesson) {
        state.currentLesson = lesson;
        updateLessonJumpButtons(lesson, 0);
        player.load(lesson, false);
        return;
    }
    state.currentLesson = null;
    updateLessonJumpButtons(null);
    player.load(res.trace, true);
}

async function solveColoringMode(runAll = false) {
    const seq = ++state.solveSeq;
    const graphKey = $('colPresetSelect').value;
    const methodKey = $('colMethodSelect').value;
    syncColoringLessonPicker(graphKey, methodKey);
    const graphMeta = getColoringGraphMeta(graphKey);
    const graphModel = { name: graphMeta.name, numNodes: graphMeta.nodes, edges: graphMeta.edges };
    const greedyOrder = getColoringGreedyOrder(graphKey, graphMeta);

    state.currentGraphKey = graphKey;
    state.currentGraphMeta = graphMeta;
    state.currentGreedyOrder = greedyOrder;
    state.currentModel = graphModel;

    renderModelSummary({
        english: `Assign a color to each of the ${graphMeta.nodes} vertices of ${graphMeta.name} (${graphMeta.triangles} triangles) so no edge connects two vertices of the same color.`,
        variables: `${graphMeta.nodes} vertex colors c_0 .. c_${graphMeta.nodes - 1}`,
        constraints: `${graphMeta.edges.length} edge inequalities c_u != c_v`,
        objective: 'Minimize the number of colors used (exact methods CP/SAT prove chromatic number; Greedy/DSATUR give upper bounds)'
    });

    setStatusBadge($('solveStatusBadge'), runAll ? 'COMPARING' : 'SOLVING', 'is-info');

    const methodOpt = (mk) => {
        if (mk === 'greedy') return { method: { type: 'greedy', order: greedyOrder }, traceBudget: 200 };
        if (mk === 'dsatur') return { method: { type: 'dsatur' }, traceBudget: 200 };
        if (mk === 'cp') return { method: { type: 'cp', minimize: true }, traceBudget: 200 };
        return { method: { type: 'sat', minimize: true }, traceBudget: 200 };
    };

    const pyPromise = engine.exportColoringOrtools(graphModel, Math.min(graphMeta.nodes, 6), true);

    if (runAll) {
        // On Mycielski 5 (23 nodes), CP exact search can be slow; SAT proves 5 colors in ~0.8s.
        const methodsToRun = graphKey === 'mycielski5'
            ? [
                { key: 'greedy', label: 'Greedy' },
                { key: 'dsatur', label: 'DSATUR' },
                { key: 'sat', label: 'SAT (exact)' }
            ]
            : [
                { key: 'greedy', label: `Greedy (${$('colGreedyOrderSelect').value})` },
                { key: 'dsatur', label: 'DSATUR' },
                { key: 'cp', label: 'CP (exact)' },
                { key: 'sat', label: 'SAT (exact)' }
            ];

        const results = await Promise.all(methodsToRun.map((m) => engine.solveColoring(graphModel, methodOpt(m.key))));
        const pyCode = await pyPromise;
        if (seq !== state.solveSeq) return;

        const rows = methodsToRun.map((m, i) => ({
            methodKey: m.key,
            label: m.label,
            status: results[i].status,
            numColors: results[i].solution?.numColors,
            stats: results[i].stats,
            elapsedMs: results[i].elapsedMs,
            result: results[i]
        }));

        const activeIdx = Math.max(0, rows.findIndex((r) => r.methodKey === methodKey));
        const active = rows[activeIdx].result;
        const activeMethod = rows[activeIdx].methodKey;
        state.currentResult = active;
        setStatusBadge($('solveStatusBadge'), active.status, statusTone(active.status));
        renderCertificate(active.certificate);
        renderExports([{ label: 'OR-Tools Python (CP-SAT)', ext: 'py', code: pyCode }]);
        loadColoringResultIntoPlayer(graphModel, graphMeta, active, activeMethod, greedyOrder);

        state.secondaryData = rows;
        setSecondary(`Coloring Comparison (${graphMeta.name})`, 'Click Inspect to view any method trace on the shared graph', (box) => {
            renderColoringComparison(box, rows, (mk) => {
                $('colMethodSelect').value = mk;
                syncColoringLessonPicker(graphKey, mk);
                const found = rows.find((r) => r.methodKey === mk);
                if (found) {
                    state.currentResult = found.result;
                    setStatusBadge($('solveStatusBadge'), found.result.status, statusTone(found.result.status));
                    renderCertificate(found.result.certificate);
                    loadColoringResultIntoPlayer(graphModel, graphMeta, found.result, mk, greedyOrder);
                }
            });
        });
        return;
    }

    const [res, pyCode] = await Promise.all([
        engine.solveColoring(graphModel, methodOpt(methodKey)),
        pyPromise
    ]);
    if (seq !== state.solveSeq) return;

    state.currentResult = res;
    setStatusBadge($('solveStatusBadge'), res.status, statusTone(res.status));
    renderCertificate(res.certificate);
    renderExports([{ label: 'OR-Tools Python (CP-SAT)', ext: 'py', code: pyCode }]);
    loadColoringResultIntoPlayer(graphModel, graphMeta, res, methodKey, greedyOrder);
}

function loadLpMipResultIntoPlayer(model, res) {
    const lesson = buildLpMipLesson(model, res);
    if (lesson) {
        state.currentLesson = lesson;
        updateLessonJumpButtons(lesson, 0);
        player.load(lesson, false);
        return;
    }
    state.currentLesson = null;
    updateLessonJumpButtons(null);
    player.load(res.trace, true);
}

async function solveLpMipMode() {
    const seq = ++state.solveSeq;
    const preset = $('lpPresetSelect').value;
    syncLpMipLessonPicker(preset);
    setStatusBadge($('solveStatusBadge'), 'SOLVING', 'is-info');

    let model;
    let isMip = false;
    let english = '';

    if (preset === 'wyndor') {
        const cx = Number($('wyndorObjX').value);
        const cy = Number($('wyndorObjY').value);
        const r1 = Number($('wyndorRhs1').value);
        const r2 = Number($('wyndorRhs2').value);
        const r3 = Number($('wyndorRhs3').value);
        model = {
            name: 'Two-variable LP (Wyndor)',
            variables: [
                { name: 'x', lb: 0, ub: null, integer: false },
                { name: 'y', lb: 0, ub: null, integer: false }
            ],
            constraints: [
                { name: 'plant_1', terms: [['x', 1]], lb: null, ub: r1 },
                { name: 'plant_2', terms: [['y', 2]], lb: null, ub: r2 },
                { name: 'plant_3', terms: [['x', 3], ['y', 2]], lb: null, ub: r3 }
            ],
            objective: { sense: 'maximize', terms: [['x', cx], ['y', cy]], constant: 0 }
        };
        english = 'Choose continuous production rates x (doors) and y (windows) to maximize profit subject to weekly hour limits across three plants.';
    } else if (preset === 'knapsack_mip') {
        isMip = true;
        const knap = state.anchors.knapsack;
        const cap = Number($('knapCapacity').value) || knap.capacity;
        const builtMip = await engine.buildKnapsackMip(knap.values, knap.weights, cap, true);
        if (seq !== state.solveSeq) return;
        model = builtMip.model;
        english = `Pick 0-1 items from values [${knap.values.join(', ')}] and weights [${knap.weights.join(', ')}] within capacity ${cap} to maximize total value.`;
    } else if (preset === 'lp_infeasible') {
        model = {
            name: 'Infeasible LP',
            variables: [{ name: 'x', lb: 0, ub: null, integer: false }],
            constraints: [
                { name: 'upper_cap', terms: [['x', 1]], lb: null, ub: 1 },
                { name: 'lower_req', terms: [['x', 1]], lb: 3, ub: null }
            ],
            objective: { sense: 'maximize', terms: [['x', 1]], constant: 0 }
        };
        english = 'Contradictory bounds require x <= 1 and x >= 3 simultaneously. Phase I Simplex proves infeasibility with a Farkas certificate.';
    } else if (preset === 'lp_unbounded') {
        model = {
            name: 'Unbounded LP',
            variables: [
                { name: 'x', lb: 0, ub: null, integer: false },
                { name: 'y', lb: 0, ub: null, integer: false }
            ],
            constraints: [
                { name: 'min_diff', terms: [['x', 1], ['y', -1]], lb: 0, ub: null }
            ],
            objective: { sense: 'maximize', terms: [['x', 1], ['y', 1]], constant: 0 }
        };
        english = 'Maximize x + y with x >= y >= 0 and no upper bound. Simplex certifies unboundedness via a feasible recession ray.';
    } else {
        isMip = true;
        model = {
            name: 'Unbounded LP Relaxation / Infeasible Integer Band',
            variables: [
                { name: 'x', lb: 0, ub: null, integer: true },
                { name: 'y', lb: 0, ub: null, integer: true }
            ],
            constraints: [
                { name: 'band_upper', terms: [['x', 2], ['y', -2]], lb: null, ub: 1.5 },
                { name: 'band_lower', terms: [['x', 2], ['y', -2]], lb: 0.5, ub: null }
            ],
            objective: { sense: 'maximize', terms: [['x', 1]], constant: 0 }
        };
        english = 'Integer x, y >= 0 with 0.5 <= 2x - 2y <= 1.5: no integer pair can satisfy an even value strictly between 0.5 and 1.5, yet its LP relaxation is unbounded along ray (1, 1).';
    }

    state.currentModel = model;
    renderModelSummary({
        english,
        variables: model.variables.map((v) => `${v.name} in [${v.lb}, ${v.ub ?? 'inf'}]${v.integer ? ' (int)' : ''}`).join(', '),
        constraints: model.constraints.map((c) => `${c.name}: ${c.terms.map(([vn, cf]) => `${cf}*${vn}`).join(' + ')} ${c.lb !== null ? `>= ${c.lb} ` : ''}${c.ub !== null ? `<= ${c.ub}` : ''}`).join(' ; '),
        objective: `${model.objective.sense} ${model.objective.terms.map(([vn, cf]) => `${cf}*${vn}`).join(' + ')}`
    });

    const solvePromise = isMip
        ? engine.solveMip(model, { maxNodes: 200, traceBudget: 200 })
        : engine.solveLp(model, { maxPivots: 100, traceBudget: 200 });

    const [res, pyWrap, pyMathOpt] = await Promise.all([
        solvePromise,
        engine.exportLpOrtools(model),
        engine.exportLpMathopt(model)
    ]);
    if (seq !== state.solveSeq) return;

    state.currentResult = res;
    setStatusBadge($('solveStatusBadge'), res.status, statusTone(res.status));
    renderCertificate(res.certificate);
    renderExports([
        { label: 'OR-Tools pywraplp', ext: 'py', code: pyWrap },
        { label: 'OR-Tools MathOpt', ext: 'py', code: pyMathOpt }
    ]);

    if (preset === 'knapsack_mip') {
        const knap = state.anchors.knapsack;
        const cap = Number($('knapCapacity').value) || knap.capacity;
        const builtLp = await engine.buildKnapsackMip(knap.values, knap.weights, cap, false);
        const lpRes = await engine.solveLp(builtLp.model, { traceBudget: 50 });
        if (seq !== state.solveSeq) return;
        const lpVals = lpRes.solution?.values || {};
        const roundDownItems = [];
        let roundDownValue = 0;
        let roundDownWeight = 0;
        knap.values.forEach((v, i) => {
            if (Math.floor((lpVals[`x_${i}`] ?? 0) + 1e-9) >= 1) {
                roundDownItems.push(i);
                roundDownValue += v;
                roundDownWeight += knap.weights[i];
            }
        });
        const summary = {
            lpRes,
            mipRes: res,
            roundDownItems,
            roundDownValue,
            roundDownWeight,
            values: knap.values,
            weights: knap.weights,
            capacity: cap
        };
        state.secondaryData = summary;
        setSecondary('LP Relaxation vs Naive Round-Down vs Integer MIP', `Capacity = ${cap}`, (box) => renderKnapsackComparison(box, summary));
    } else {
        setSecondary(null);
    }

    loadLpMipResultIntoPlayer(model, res);
}

function loadFlowsResultIntoPlayer(model, res, presetKey) {
    const lesson = buildFlowsLesson(model, res, { presetKey });
    if (lesson) {
        state.currentLesson = lesson;
        updateLessonJumpButtons(lesson, 0);
        player.load(lesson, false);
        return;
    }
    state.currentLesson = null;
    updateLessonJumpButtons(null);
    player.load(res.trace, true);
}

async function solveFlowsMode() {
    const seq = ++state.solveSeq;
    const preset = $('flowPresetSelect').value;
    syncFlowsLessonPicker(preset);
    setStatusBadge($('solveStatusBadge'), 'SOLVING', 'is-info');
    setSecondary(null);

    let model;
    let res;
    let pyCode;
    let english = '';
    let varsDesc = '';
    let consDesc = '';
    let objDesc = '';

    if (preset === 'maxflow_clrs') {
        const mf = state.anchors.maxFlow;
        model = {
            name: mf.name,
            source: mf.source,
            sink: mf.sink,
            arcs: mf.edges.map(([from, to, capacity]) => ({ from, to, capacity }))
        };
        english = 'Route maximum flow from source s to sink t in the CLRS Fig. 26.1 network without exceeding directed arc capacities.';
        varsDesc = `${model.arcs.length} arc flows 0 <= f(u,v) <= cap(u,v)`;
        consDesc = 'Flow conservation at v1, v2, v3, v4 and arc capacity limits';
        objDesc = 'Maximize net outflow from source s (proved equal to min s-t cut capacity)';
        [res, pyCode] = await Promise.all([
            engine.solveMaxFlow(model, { traceBudget: 100 }),
            engine.exportFlowOrtools(model)
        ]);
    } else if (preset === 'bipartite') {
        const bm = state.anchors.bipartiteMatching;
        model = { name: 'Bipartite Matching (5x5)', left: bm.left, right: bm.right, edges: bm.edges };
        english = 'Pair as many left vertices L0..L4 with right vertices R0..R4 as possible using each vertex at most once.';
        varsDesc = `${bm.edges.length} candidate bipartite edges (unit-capacity max-flow reduction)`;
        consDesc = 'At most 1 matched edge incident to each left and right node';
        objDesc = 'Maximize matching cardinality (equals minimum vertex cover by Konig theorem)';
        [res, pyCode] = await Promise.all([
            engine.solveBipartiteMatching(model, { traceBudget: 100 }),
            engine.exportBipartiteMatchingOrtools(model)
        ]);
    } else if (preset === 'min_cost_flow') {
        const built = await engine.buildMinCostFlowPreset();
        model = built.model;
        english = 'Ship 20 units of supply from n0 to demand sinks n3 (-5) and n4 (-15) across capacitated arcs at minimum total shipping cost.';
        varsDesc = `${model.arcs.length} arc flows across ${Object.keys(model.supplies || {}).length} nodes`;
        consDesc = 'Node supply/demand balance and arc capacity limits';
        objDesc = 'Minimize sum of unitCost * flow (certified by node potentials and reduced costs)';
        [res, pyCode] = await Promise.all([
            engine.solveMinCostFlow(built.json, { traceBudget: 100 }),
            engine.exportMinCostFlowOrtools(built.json)
        ]);
    } else {
        const built = await engine.buildLinearSumAssignmentPreset();
        model = built.model;
        english = 'Assign four workers (alice, bob, carol, dave) to four distinct tasks (design, backend, testing, docs) minimizing total assignment cost.';
        varsDesc = `${(model.arcs || []).length} worker-task pairs`;
        consDesc = 'Exact one-to-one bijection between 4 workers and 4 tasks';
        objDesc = 'Minimize total assignment cost (certified by worker/task dual potentials)';
        [res, pyCode] = await Promise.all([
            engine.solveLinearSumAssignment(built.json, { traceBudget: 100 }),
            engine.exportLinearSumAssignmentOrtools(built.json)
        ]);
    }

    if (seq !== state.solveSeq) return;
    state.currentModel = model;
    state.currentResult = res;

    renderModelSummary({ english, variables: varsDesc, constraints: consDesc, objective: objDesc });
    setStatusBadge($('solveStatusBadge'), res.status, statusTone(res.status));
    renderCertificate(res.certificate);
    renderExports([{ label: 'OR-Tools Python', ext: 'py', code: pyCode }]);
    loadFlowsResultIntoPlayer(model, res, preset);
}

// ---------- CP-SAT (LEARNING VS PLAIN CP) MODE ----------

function syncCpSatLessonPicker(presetKey) {
    document.querySelectorAll('#cpsatLessonPicker .cl-pick-btn').forEach((btn) => {
        const active = btn.dataset.cpsatPreset === presetKey;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const isCpSat = state.mode === 'cpsat';
    const isCustom = presetKey === 'custom';
    $('cpsatCopyBar').hidden = !(isCpSat && !isCustom);
    $('customOvensPanel').hidden = !(isCpSat && isCustom);

    if (isCpSat) {
        if (isCustom) {
            $('lessonHeading').textContent = 'Schedule Your Own Ovens (Plain CP vs CP-SAT Learning)';
            $('lessonLead').textContent = 'Type your own jobs, windows, ovens, and "before" rules, then watch both solvers run on them. See when clause learning pays off and when no rule is used again.';
        } else {
            const preset = CPSAT_PRESETS[presetKey] || CPSAT_PRESETS.three_jobs;
            $('lessonHeading').textContent = `How CP-SAT Thinks: ${preset.label}`;
            $('lessonLead').textContent = preset.lead;
        }
    }
}

function showCustomOvensWaitingState() {
    player.pause();
    player.load({ steps: [], totalSteps: 0, recordedSteps: 0, budget: 0, truncated: false });
    state.currentModel = null;
    state.currentResult = null;
    state.currentLesson = null;
    state.cpsatBundle = null;
    setStatusBadge($('solveStatusBadge'), 'READY');
    $('visualHeading').textContent = 'CP-SAT Oven Timeline & Learned Rules';
    $('visualSubMeta').textContent = 'Enter jobs and press Solve both';
    $('traceStepMeta').textContent = 'Ready to solve';
    $('traceStepKind').textContent = 'ready';
    $('traceStepKind').className = 'cl-step-kind';
    $('traceCaptionText').textContent = 'Set up your jobs above and press Solve both (Plain CP & Learning).';
    clear($('visualStage'));
    $('visualStage').appendChild(el('p', {
        className: 'cl-hint',
        text: 'Add up to 6 jobs with their lengths, time windows, ovens, and optional "before" rules, then press Solve both.'
    }));
}

function switchCpSatSolver(solverKind) {
    if (solverKind !== 'lcg' && solverKind !== 'cp') return;
    state.cpsatActiveSolver = solverKind;
    const sel = $('cpsatSolverSelect');
    if (sel) sel.value = solverKind;
    const bundle = state.cpsatBundle;
    if (!bundle) return;
    const activeResult = solverKind === 'lcg' ? bundle.lcgResult : bundle.cpResult;
    const activeLesson = solverKind === 'lcg' ? bundle.lcgLesson : bundle.cpLesson;
    state.currentResult = activeResult;
    state.currentLesson = activeLesson;
    setStatusBadge($('solveStatusBadge'), activeResult.status, statusTone(activeResult.status));
    renderCertificate(activeResult.certificate);
    player.load(activeLesson);
}

async function solveCpSatMode({ traceBudget } = {}) {
    const seq = ++state.solveSeq;
    const presetKey = $('cpsatPresetSelect').value;
    syncCpSatLessonPicker(presetKey);

    let spec;
    let customSpecKey = null;
    if (presetKey === 'custom') {
        if (!customOvens) return;
        const v = customOvens.getValidation();
        if (!v.ok) {
            customOvens.setEditorOpen(true);
            setStatusBadge($('solveStatusBadge'), 'INVALID', 'is-bad');
            return;
        }
        spec = customOvens.getSpec();
        customSpecKey = customOvens.getSpecKey();
        // Fold editor before starting the async solve so a finishing solve never closes one the reader reopened.
        customOvens.setResultNotice(null);
        customOvens.setEditorOpen(false);
    } else {
        spec = CPSAT_PRESETS[presetKey] || CPSAT_PRESETS.three_jobs;
    }

    const budget = Number.isInteger(traceBudget)
        ? traceBudget
        : Number($('cpsatTraceBudgetSelect')?.value || CPSAT_DEFAULT_TRACE_BUDGET);

    setStatusBadge($('solveStatusBadge'), 'SOLVING', 'is-info');
    const built = buildCpSatScheduleModel(spec);
    const m = built.model;
    state.currentModel = m;

    const conTypes = {};
    for (const c of m.constraints || []) conTypes[c.type] = (conTypes[c.type] || 0) + 1;
    renderModelSummary({
        english: `Schedule ${built.geom.jobs.length} jobs across ${built.geom.ovens.length} ${built.geom.ovens.length === 1 ? 'oven' : 'ovens'} without overlap to finish as early as possible.`,
        variables: `${m.variables.length} integer vars (${built.geom.jobs.length} start/end pairs + finish)`,
        constraints: `${m.constraints.length} constraints (${Object.entries(conTypes).map(([k, v]) => `${v} ${k}`).join(', ')})`,
        objective: 'Minimize day finish time'
    });

    const cpOpts = {
        traceBudget: budget,
        ...(presetKey === 'custom' ? { maxNodes: CPSAT_CUSTOM_MAX_NODES } : {})
    };
    const lcgOpts = {
        traceBudget: budget,
        ...(presetKey === 'custom' ? { maxConflicts: CPSAT_CUSTOM_MAX_CONFLICTS } : {})
    };

    const [cpResult, lcgResult, pyCode] = await Promise.all([
        engine.solveCp(built.json, cpOpts),
        engine.solveLcg(built.json, lcgOpts),
        engine.exportCpOrtools(built.json)
    ]);
    if (seq !== state.solveSeq) return;

    const cpLesson = buildCpSatPlainCpLesson(m, cpResult, built.geom);
    const lcgLesson = buildCpSatLcgLesson(m, lcgResult, built.geom);
    const comparison = summarizeCpSatComparison(cpResult, lcgResult, built.geom);

    state.cpsatBundle = {
        spec,
        model: m,
        json: built.json,
        geom: built.geom,
        cpResult,
        lcgResult,
        cpLesson,
        lcgLesson,
        comparison,
        pyCode
    };

    if (presetKey === 'custom' && customOvens && customSpecKey !== null) {
        const noticeInfo = comparison.status === 'INFEASIBLE'
            ? { tone: 'is-bad', title: 'No valid schedule', message: comparison.takeaway }
            : (comparison.status === 'UNKNOWN'
                ? { tone: 'is-warn', title: 'Search limit reached', message: comparison.takeaway }
                : { tone: 'is-ok', title: `Earliest finish: ${comparison.bestFinishClock}`, message: comparison.takeaway });
        customOvens.markSolved(customSpecKey, noticeInfo);
    }

    renderExports([{ label: 'OR-Tools Python (CP-SAT)', ext: 'py', code: pyCode }]);
    switchCpSatSolver(state.cpsatActiveSolver);
}

// ---------- MODE SWITCHING & UI SYNC ----------

function syncModeControlVisibility() {
    const cpPreset = $('cpPresetSelect').value;
    $('cpNQueensRow').hidden = cpPreset !== 'nqueens';
    $('cpNurseRow').hidden = cpPreset !== 'nurse_scheduling';
    $('cpOvenRow').hidden = cpPreset !== 'oven_scheduling';
    syncNQueensSubbar();
    syncNurseSubbar();
    syncOvenSubbar();

    const satPreset = $('satPresetSelect').value;
    const isDimacsPreset = satPreset === 'custom_dimacs' || satPreset === 'satlib_uf20' || satPreset === 'satlib_uuf50';
    $('satDimacsControls').hidden = satPreset !== 'custom_dimacs';
    $('satAmoWrap').hidden = isDimacsPreset;

    const colMethod = $('colMethodSelect').value;
    $('colOrderWrap').hidden = colMethod !== 'greedy';

    const lpPreset = $('lpPresetSelect').value;
    $('lpWyndorControls').hidden = lpPreset !== 'wyndor';
    $('lpKnapsackControls').hidden = lpPreset !== 'knapsack_mip';

    const flowPreset = $('flowPresetSelect').value;
    $('flowViewToggleWrap').hidden = flowPreset === 'linear_assignment';
}

async function solveCurrentMode() {
    if (!state.ready) return;
    try {
        showBanner('');
        syncModeControlVisibility();
        if (state.mode === 'cp') await solveCpMode();
        else if (state.mode === 'sat') await solveSatMode();
        else if (state.mode === 'coloring') await solveColoringMode(false);
        else if (state.mode === 'lpmip') await solveLpMipMode();
        else if (state.mode === 'flows') await solveFlowsMode();
        else if (state.mode === 'cpsat') await solveCpSatMode();
    } catch (err) {
        showBanner(err instanceof Error ? err.message : String(err), true);
        setStatusBadge($('solveStatusBadge'), 'ERROR', 'is-bad');
    }
}

async function switchMode(mode, autoSolve = true) {
    if (!['cp', 'sat', 'coloring', 'lpmip', 'flows', 'cpsat'].includes(mode)) return;
    player.pause();
    state.mode = mode;

    // Update tabs and map highlight
    document.querySelectorAll('.cl-tab').forEach((tab) => {
        const active = tab.dataset.mode === mode;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $('workspaceRegion').setAttribute('aria-labelledby', `tab-${mode}`);
    document.querySelectorAll('.cl-mode-controls').forEach((box) => {
        box.hidden = box.dataset.controls !== mode;
    });
    $('cpSatBridgePanel').hidden = mode !== 'sat';
    $('cpLessonHeader').hidden = false;
    $('cpLessonPicker').hidden = mode !== 'cp';
    $('satLessonPicker').hidden = mode !== 'sat';
    $('coloringLessonPicker').hidden = mode !== 'coloring';
    $('lpmipLessonPicker').hidden = mode !== 'lpmip';
    $('flowsLessonPicker').hidden = mode !== 'flows';
    $('cpsatLessonPicker').hidden = mode !== 'cpsat';
    if (mode !== 'cpsat') {
        $('cpsatCopyBar').hidden = true;
        $('customOvensPanel').hidden = true;
    }
    if (mode === 'cp') syncCpLessonCopy($('cpPresetSelect').value);
    else if (mode === 'sat') {
        $('cpDemoNote').hidden = true;
        $('cpReginCallout').hidden = true;
        $('sudokuCopyBar').hidden = true;
        $('customSudokuPanel').hidden = true;
        $('nqueensSizeBar').hidden = true;
        $('nursePresetBar').hidden = true;
        $('ovenPresetBar').hidden = true;
        syncSatLessonPicker($('satPresetSelect').value);
    } else if (mode === 'coloring') {
        $('cpDemoNote').hidden = true;
        $('cpReginCallout').hidden = true;
        $('sudokuCopyBar').hidden = true;
        $('customSudokuPanel').hidden = true;
        $('nqueensSizeBar').hidden = true;
        $('nursePresetBar').hidden = true;
        $('ovenPresetBar').hidden = true;
        syncColoringLessonPicker($('colPresetSelect').value, $('colMethodSelect').value);
    } else if (mode === 'lpmip') {
        $('cpDemoNote').hidden = true;
        $('cpReginCallout').hidden = true;
        $('sudokuCopyBar').hidden = true;
        $('customSudokuPanel').hidden = true;
        $('nqueensSizeBar').hidden = true;
        $('nursePresetBar').hidden = true;
        $('ovenPresetBar').hidden = true;
        syncLpMipLessonPicker($('lpPresetSelect').value);
    } else if (mode === 'flows') {
        $('cpDemoNote').hidden = true;
        $('cpReginCallout').hidden = true;
        $('sudokuCopyBar').hidden = true;
        $('customSudokuPanel').hidden = true;
        $('nqueensSizeBar').hidden = true;
        $('nursePresetBar').hidden = true;
        $('ovenPresetBar').hidden = true;
        syncFlowsLessonPicker($('flowPresetSelect').value);
    } else if (mode === 'cpsat') {
        $('cpDemoNote').hidden = true;
        $('cpReginCallout').hidden = true;
        $('sudokuCopyBar').hidden = true;
        $('customSudokuPanel').hidden = true;
        $('nqueensSizeBar').hidden = true;
        $('nursePresetBar').hidden = true;
        $('ovenPresetBar').hidden = true;
        syncCpSatLessonPicker($('cpsatPresetSelect').value);
    }
    $('modeHowToLink').setAttribute('href', `#guide-${mode}`);
    $('foldUnderHood').open = false;
    setSecondary(null);
    renderProblemMap();
    renderExercises();
    syncModeControlVisibility();

    if (autoSolve && state.ready) {
        await solveCurrentMode();
    }
}

async function runExercise(exerciseId) {
    const all = Object.values(MODE_EXERCISES).flat();
    const ex = all.find((x) => x.id === exerciseId);
    if (!ex) return;
    const act = ex.action;

    await switchMode(act.mode, false);
    if (act.mode === 'cp') {
        $('cpPresetSelect').value = act.preset;
        if (act.n) {
            setNQueensSize(act.n);
        }
        if (act.nurseScenario) {
            $('cpNurseScenario').value = act.nurseScenario;
            $('nurseFloatAvail').checked = Boolean(act.floatAvailable);
        }
        if (act.ovenScenario) {
            $('cpOvenScenario').value = act.ovenScenario;
        }
        applyDefaultValOrderForCpPreset(act.preset);
        $('cpFindAll').checked = false;
        syncModeControlVisibility();
        if (act.compare) await runCpComparison(act.compare);
        else await solveCpMode();
    } else if (act.mode === 'sat') {
        $('satPresetSelect').value = act.preset;
        if (act.algorithm) $('satAlgoSelect').value = act.algorithm;
        syncModeControlVisibility();
        if (act.compare) await runSatComparison(act.compare);
        else await solveSatMode();
    } else if (act.mode === 'coloring') {
        $('colPresetSelect').value = act.preset;
        if (act.greedyOrder) $('colGreedyOrderSelect').value = act.greedyOrder;
        $('colMethodSelect').value = act.greedyOrder ? 'greedy' : 'cp';
        syncModeControlVisibility();
        await solveColoringMode(Boolean(act.runAll));
    } else if (act.mode === 'lpmip') {
        $('lpPresetSelect').value = act.preset;
        syncModeControlVisibility();
        await solveLpMipMode();
    } else if (act.mode === 'flows') {
        $('flowPresetSelect').value = act.preset;
        syncModeControlVisibility();
        await solveFlowsMode();
    } else if (act.mode === 'cpsat') {
        $('cpsatPresetSelect').value = act.preset;
        state.cpsatActiveSolver = 'lcg';
        $('cpsatSolverSelect').value = 'lcg';
        syncCpSatLessonPicker(act.preset);
        await solveCpSatMode();
    }
}

function wireEvents() {
    // Mode tabs with arrow-key support
    const tabs = [...document.querySelectorAll('.cl-tab')];
    tabs.forEach((tab, idx) => {
        tab.addEventListener('click', () => switchMode(tab.dataset.mode));
        tab.addEventListener('keydown', (ev) => {
            if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
                ev.preventDefault();
                const next = tabs[(idx + (ev.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
                next.focus();
                switchMode(next.dataset.mode);
            }
        });
    });

    // How-to link opens the algorithm guide fold and the matching mode section
    $('modeHowToLink').addEventListener('click', () => {
        $('algoStepGuide').open = true;
        const target = document.getElementById(`guide-${state.mode}`);
        if (target && target.tagName === 'DETAILS') target.open = true;
    });

    // CP lesson puzzle picker and quick jump buttons
    document.querySelectorAll('#cpLessonPicker .cl-pick-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const preset = btn.dataset.cpPreset;
            $('cpPresetSelect').value = preset;
            applyDefaultValOrderForCpPreset(preset);
            syncCpLessonPicker(preset);
            setSecondary(null);
            if (preset === 'sudoku_custom' && customSudoku && !customSudoku.hasSolved()) {
                customSudoku.setEditorOpen(true);
                showCustomSudokuWaitingState();
                return;
            }
            solveCurrentMode();
        });
    });

    // Copy any fixed 9x9 Sudoku preset into the custom Sudoku editor.
    $('btnEditPresetCopy').addEventListener('click', async () => {
        const curPreset = $('cpPresetSelect').value;
        const givens = await getFixedSudokuGivens(curPreset);
        if (!givens || !customSudoku) return;
        customSudoku.forgetSolved();
        customSudoku.setGivens(givens, {
            openEditor: true,
            clearNotice: true,
            statusMsg: 'Copied into your own 9x9 editor. Change any cells and press Solve puzzle.'
        });
        $('cpPresetSelect').value = 'sudoku_custom';
        applyDefaultValOrderForCpPreset('sudoku_custom');
        syncCpLessonPicker('sudoku_custom');
        setSecondary(null);
        showCustomSudokuWaitingState();
        customSudoku.focusFirstCell();
    });

    // N-Queens top size bar (buttons + slider) mirrored with the fold slider
    document.querySelectorAll('#nqueensSizeBar [data-nq-size]').forEach((btn) => {
        btn.addEventListener('click', () => {
            setNQueensSize(btn.dataset.nqSize);
            setSecondary(null);
            solveCurrentMode();
        });
    });
    $('nqueensSizeRange').addEventListener('input', () => {
        setNQueensSize($('nqueensSizeRange').value);
    });
    $('nqueensSizeRange').addEventListener('change', () => {
        setNQueensSize($('nqueensSizeRange').value);
        setSecondary(null);
        solveCurrentMode();
    });

    // Nurse Scheduling scenario sub-picker and float availability toggle
    document.querySelectorAll('#nursePresetBar .cl-pick-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const scenario = btn.dataset.nursePreset;
            $('cpNurseScenario').value = scenario;
            applyDefaultValOrderForCpPreset('nurse_scheduling');
            syncCpLessonPicker('nurse_scheduling');
            setSecondary(null);
            solveCurrentMode();
        });
    });
    $('nurseFloatAvail').addEventListener('change', () => {
        syncCpLessonCopy($('cpPresetSelect').value);
        setSecondary(null);
        solveCurrentMode();
    });

    // Oven Scheduling scenario sub-picker
    document.querySelectorAll('#ovenPresetBar .cl-pick-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            $('cpOvenScenario').value = btn.dataset.ovenPreset;
            applyDefaultValOrderForCpPreset('oven_scheduling');
            syncCpLessonPicker('oven_scheduling');
            setSecondary(null);
            solveCurrentMode();
        });
    });

    // SAT lesson formula picker
    document.querySelectorAll('#satLessonPicker .cl-pick-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            $('satPresetSelect').value = btn.dataset.satPreset;
            syncSatLessonPicker(btn.dataset.satPreset);
            setSecondary(null);
            solveCurrentMode();
        });
    });

    // Coloring lesson graph/method picker
    document.querySelectorAll('#coloringLessonPicker .cl-pick-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            $('colPresetSelect').value = btn.dataset.colGraph;
            $('colMethodSelect').value = btn.dataset.colMethod;
            if (btn.dataset.colOrder) $('colGreedyOrderSelect').value = btn.dataset.colOrder;
            syncColoringLessonPicker(btn.dataset.colGraph, btn.dataset.colMethod);
            setSecondary(null);
            solveCurrentMode();
        });
    });

    // LP / MIP lesson picker
    document.querySelectorAll('#lpmipLessonPicker .cl-pick-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            $('lpPresetSelect').value = btn.dataset.lpPreset;
            syncLpMipLessonPicker(btn.dataset.lpPreset);
            setSecondary(null);
            solveCurrentMode();
        });
    });

    // Flows lesson picker
    document.querySelectorAll('#flowsLessonPicker .cl-pick-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            $('flowPresetSelect').value = btn.dataset.flowPreset;
            syncFlowsLessonPicker(btn.dataset.flowPreset);
            setSecondary(null);
            solveCurrentMode();
        });
    });

    // CP-SAT lesson picker & copy-to-custom & SAT bridge launch
    document.querySelectorAll('#cpsatLessonPicker .cl-pick-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const preset = btn.dataset.cpsatPreset;
            $('cpsatPresetSelect').value = preset;
            syncCpSatLessonPicker(preset);
            setSecondary(null);
            if (preset === 'custom' && customOvens && !customOvens.hasSolved()) {
                customOvens.setEditorOpen(true);
                showCustomOvensWaitingState();
                return;
            }
            solveCpSatMode();
        });
    });
    $('btnEditCpSatCopy').addEventListener('click', () => {
        if (!customOvens) return;
        const curKey = $('cpsatPresetSelect').value;
        const tpl = CPSAT_PRESETS[curKey] || CPSAT_PRESETS.three_jobs;
        customOvens.loadSpec(tpl, { openEditor: true, clearSolved: true });
        $('cpsatPresetSelect').value = 'custom';
        syncCpSatLessonPicker('custom');
        setSecondary(null);
        showCustomOvensWaitingState();
    });
    $('btnOpenCpSatFromSat').addEventListener('click', () => {
        switchMode('cpsat');
    });
    $('cpsatPresetSelect').addEventListener('change', () => {
        const preset = $('cpsatPresetSelect').value;
        syncCpSatLessonPicker(preset);
        setSecondary(null);
        if (preset === 'custom' && customOvens && !customOvens.hasSolved()) {
            customOvens.setEditorOpen(true);
            showCustomOvensWaitingState();
            return;
        }
        solveCpSatMode();
    });
    $('cpsatSolverSelect').addEventListener('change', () => {
        switchCpSatSolver($('cpsatSolverSelect').value);
    });
    $('cpsatTraceBudgetSelect').addEventListener('change', () => solveCpSatMode());
    $('cpsatSolveBtn').addEventListener('click', () => solveCpSatMode());

    for (const id of ['btnJumpForced', 'btnJumpIncumbent', 'btnJumpBound', 'btnJumpGuess', 'btnJumpConflict', 'btnJumpBacktrack', 'btnJumpRuleReuse']) {
        $(id).addEventListener('click', () => {
            const idx = Number($(id).dataset.targetStep);
            if (Number.isInteger(idx) && idx >= 0) {
                player.pause();
                player.seek(idx);
            }
        });
    }

    $('cpReginCompareQuickBtn').addEventListener('click', () => runCpComparison('alldiff'));

    // CP controls
    $('cpPresetSelect').addEventListener('change', () => {
        const preset = $('cpPresetSelect').value;
        applyDefaultValOrderForCpPreset(preset);
        syncCpLessonPicker(preset);
        setSecondary(null);
        if (preset === 'sudoku_custom' && customSudoku && !customSudoku.hasSolved()) {
            customSudoku.setEditorOpen(true);
            showCustomSudokuWaitingState();
            return;
        }
        solveCurrentMode();
    });
    $('cpNurseScenario').addEventListener('change', () => {
        applyDefaultValOrderForCpPreset('nurse_scheduling');
        syncCpLessonPicker($('cpPresetSelect').value);
        setSecondary(null);
        solveCurrentMode();
    });
    $('cpOvenScenario').addEventListener('change', () => {
        applyDefaultValOrderForCpPreset('oven_scheduling');
        syncCpLessonPicker($('cpPresetSelect').value);
        setSecondary(null);
        solveCurrentMode();
    });
    $('cpNQueensN').addEventListener('input', () => {
        setNQueensSize($('cpNQueensN').value);
    });
    $('cpNQueensN').addEventListener('change', () => {
        setNQueensSize($('cpNQueensN').value);
        solveCurrentMode();
    });
    $('cpFindAll').addEventListener('change', () => solveCurrentMode());
    $('cpAllDiffMode').addEventListener('change', () => solveCurrentMode());
    $('cpVarOrder').addEventListener('change', () => solveCurrentMode());
    $('cpValOrder').addEventListener('change', () => solveCurrentMode());
    $('cpSolveBtn').addEventListener('click', () => solveCurrentMode());
    $('cpCompareAllDiffBtn').addEventListener('click', () => runCpComparison('alldiff'));
    $('cpCompareOrderBtn').addEventListener('click', () => runCpComparison('ordering'));

    // SAT controls
    $('satPresetSelect').addEventListener('change', () => { setSecondary(null); solveCurrentMode(); });
    $('satAlgoSelect').addEventListener('change', () => solveCurrentMode());
    $('satAmoSelect').addEventListener('change', () => solveCurrentMode());
    $('satSolveBtn').addEventListener('click', () => solveCurrentMode());
    $('satCompareAlgoBtn').addEventListener('click', () => runSatComparison('cdcl_dpll'));
    $('satCompareAmoBtn').addEventListener('click', () => runSatComparison('amo'));
    $('satLoadUf20Btn').addEventListener('click', async () => {
        state.customDimacsFilename = 'uf20-01.cnf';
        $('satDimacsInput').value = await loadSatlibFile('uf20-01.cnf');
        await solveCurrentMode();
    });
    $('satLoadUuf50Btn').addEventListener('click', async () => {
        state.customDimacsFilename = 'uuf50-01.cnf';
        $('satDimacsInput').value = await loadSatlibFile('uuf50-01.cnf');
        await solveCurrentMode();
    });
    $('satDimacsInput').addEventListener('input', () => {
        state.customDimacsFilename = null;
    });
    $('satDimacsFile').addEventListener('change', async (ev) => {
        const file = ev.target.files?.[0];
        if (!file) return;
        state.customDimacsFilename = file.name;
        $('satDimacsInput').value = await file.text();
        $('satPresetSelect').value = 'custom_dimacs';
        syncModeControlVisibility();
        await solveCurrentMode();
    });

    // Coloring controls
    $('colPresetSelect').addEventListener('change', () => { setSecondary(null); solveCurrentMode(); });
    $('colMethodSelect').addEventListener('change', () => solveCurrentMode());
    $('colGreedyOrderSelect').addEventListener('change', () => solveCurrentMode());
    $('colSolveBtn').addEventListener('click', () => solveColoringMode(false));
    $('colRunAllBtn').addEventListener('click', () => solveColoringMode(true));

    // LP & MIP controls
    $('lpPresetSelect').addEventListener('change', () => { setSecondary(null); solveCurrentMode(); });
    $('knapCapacity').addEventListener('input', () => {
        $('knapCapVal').textContent = $('knapCapacity').value;
    });
    $('knapCapacity').addEventListener('change', () => solveCurrentMode());
    $('lpSolveBtn').addEventListener('click', () => solveCurrentMode());
    $('lpResetBtn').addEventListener('click', () => {
        $('wyndorObjX').value = '3';
        $('wyndorObjY').value = '5';
        $('wyndorRhs1').value = '4';
        $('wyndorRhs2').value = '12';
        $('wyndorRhs3').value = '18';
        $('knapCapacity').value = '14';
        $('knapCapVal').textContent = '14';
        solveCurrentMode();
    });

    // Flows controls
    $('flowPresetSelect').addEventListener('change', () => solveCurrentMode());
    $('flowSolveBtn').addEventListener('click', () => solveCurrentMode());
    document.querySelectorAll('[data-flow-view]').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.flowViewMode = btn.dataset.flowView;
            document.querySelectorAll('[data-flow-view]').forEach((b) => b.classList.toggle('active', b === btn));
            renderActiveStage(player.index);
        });
    });

    // Step player controls
    $('btnStepStart').addEventListener('click', () => player.jumpStart());
    $('btnStepBack').addEventListener('click', () => player.stepBack());
    $('btnPlayPause').addEventListener('click', () => player.togglePlay());
    $('btnStepFwd').addEventListener('click', () => player.stepForward());
    $('btnStepEnd').addEventListener('click', () => player.jumpEnd());
    $('traceScrubber').addEventListener('input', (ev) => {
        player.pause();
        player.seek(Number(ev.target.value));
    });
    $('traceSpeed').addEventListener('change', (ev) => player.setSpeed(Number(ev.target.value)));

    // Export Copy & Download
    $('btnCopyExport').addEventListener('click', async () => {
        const item = state.currentExports[state.activeExportIdx];
        if (!item?.code) return;
        try {
            await navigator.clipboard.writeText(item.code);
            $('btnCopyExport').textContent = 'Copied';
            setTimeout(() => { $('btnCopyExport').textContent = 'Copy'; }, 1400);
        } catch {
            showBanner('Clipboard write blocked by browser permissions.', true);
        }
    });
    $('btnDownloadExport').addEventListener('click', () => {
        const item = state.currentExports[state.activeExportIdx];
        if (!item?.code) return;
        const blob = new Blob([item.code], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = el('a', { href: url, download: `constraint_lab_${state.mode}.${item.ext || 'txt'}` });
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    });

    // Glossary filter
    $('glossaryFilter').addEventListener('input', (ev) => renderGlossary(ev.target.value));

    // Licenses dialog
    const dlg = $('licensesDialog');
    $('viewLicensesBtn').addEventListener('click', () => dlg.showModal());
    $('closeLicensesBtn').addEventListener('click', () => dlg.close());

    wireExternalLinkNotice();
}

// External-link notice dialog copied from tools.html (js/external-link-notice.js)
// so separate *.jesse-anderson.net demos warn visitors before leaving Tools Hub.
const EXTERNAL_SKIP_KEY = 'toolsHub.externalNotice.skip';
let externalNoticeParts = null;

function skipExternalNotice() {
    try { return localStorage.getItem(EXTERNAL_SKIP_KEY) === '1'; } catch { return false; }
}

function rememberExternalSkip() {
    try { localStorage.setItem(EXTERNAL_SKIP_KEY, '1'); } catch { /* storage unavailable */ }
}

function buildExternalNoticeDialog() {
    const dialog = el('dialog', {
        className: 'cl-external-notice',
        id: 'externalNotice',
        'aria-labelledby': 'externalNoticeTitle',
        'aria-describedby': 'externalNoticeBack'
    });
    const title = el('h2', { id: 'externalNoticeTitle' });
    const back = el('p', { id: 'externalNoticeBack' });
    const terms = el('p', {
        className: 'cl-external-notice-terms',
        text: "It is a separate site with its own terms, and this site's disclaimer does not cover it. It may load analytics or other third-party resources that Tools Hub pages do not."
    });
    const skip = el('input', { type: 'checkbox', id: 'externalNoticeSkip' });
    const skipLabel = el('label', { className: 'cl-external-notice-skip' }, [skip, " Don't show this again"]);
    const cancel = el('button', { type: 'button', text: 'Stay here' });
    const go = el('button', { type: 'button', className: 'cl-external-notice-go' });
    const actions = el('div', { className: 'cl-external-notice-actions' }, [cancel, go]);

    dialog.append(title, back, terms, skipLabel, actions);
    document.body.appendChild(dialog);

    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    cancel.addEventListener('click', () => dialog.close());
    go.addEventListener('click', () => {
        if (skip.checked) rememberExternalSkip();
        const href = dialog.dataset.href;
        dialog.close();
        if (href) window.location.assign(href);
    });
    return { dialog, title, back, skip, go };
}

function wireExternalLinkNotice() {
    document.addEventListener('click', (e) => {
        const link = e.target.closest('a[data-external]');
        if (!link) return;
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (skipExternalNotice()) return;
        e.preventDefault();
        externalNoticeParts = externalNoticeParts || buildExternalNoticeDialog();
        const url = new URL(link.href);
        const name = link.dataset.externalName || url.host;
        externalNoticeParts.dialog.dataset.href = link.href;
        externalNoticeParts.title.textContent = `Leaving Tools Hub for ${name}`;
        externalNoticeParts.back.textContent = `${url.host} has no link back to Tools Hub. It opens in this tab: use your browser's Back button to return here.`;
        externalNoticeParts.go.textContent = `Continue to ${url.host}`;
        externalNoticeParts.skip.checked = false;
        externalNoticeParts.dialog.showModal();
        externalNoticeParts.go.focus();
    });
}

async function loadBuildMeta() {
    try {
        const url = new URL('./WASM/build.json', import.meta.url);
        const resp = await fetch(url.href);
        if (!resp.ok) return;
        const meta = await resp.json();
        $('engineBuildMeta').textContent = `Engine version ${meta.version} (build ${meta.build}, SHA-256 ${meta.sha256.slice(0, 16)}...)`;
    } catch {
        // Ignore missing build metadata display.
    }
}

async function boot() {
    customSudoku = createCustomSudokuController({
        container: $('customSudokuPanel'),
        getPresetGivens: getFixedSudokuGivens,
        onSolve: () => {
            $('cpPresetSelect').value = 'sudoku_custom';
            syncCpLessonPicker('sudoku_custom');
            setSecondary(null);
            solveCurrentMode();
        },
        onTryInSat: async () => {
            const satCustomBtn = document.querySelector('#satLessonPicker [data-sat-preset="sudoku_custom"]');
            if (satCustomBtn) satCustomBtn.hidden = false;
            $('satPresetSelect').value = 'sudoku_custom';
            await switchMode('sat', true);
        }
    });
    customOvens = createCustomOvensController({
        container: $('customOvensPanel'),
        onSolve: () => {
            $('cpsatPresetSelect').value = 'custom';
            syncCpSatLessonPicker('custom');
            setSecondary(null);
            solveCpSatMode();
        }
    });
    renderProblemMap();
    renderExercises();
    renderGlossary();
    syncCpLessonPicker($('cpPresetSelect').value);
    syncModeControlVisibility();
    wireEvents();

    try {
        const [ver, anchors] = await Promise.all([initEngine(), loadAnchors()]);
        state.version = ver;
        state.anchors = anchors;
        state.ready = true;
        setStatusBadge($('engineReadyBadge'), `WASM v${ver} ready`, 'is-ok');
        loadBuildMeta();
        await solveCurrentMode();
    } catch (err) {
        setStatusBadge($('engineReadyBadge'), 'Engine error', 'is-bad');
        showBanner(err instanceof Error ? err.message : String(err), true);
    }
}

window.ConstraintLab = {
    get ready() { return state.ready; },
    get version() { return state.version; },
    engine,
    player,
    buildCpLesson,
    buildSudokuLesson,
    buildNQueensLesson,
    buildWorkerLesson,
    buildNurseLesson,
    buildNurseSchedulingCp,
    NURSE_PRESETS,
    NURSE_WEEK_REQUESTS,
    buildOvenLesson,
    buildOvenSchedulingCp,
    exportOvenDimacs,
    OVEN_PRESETS,
    buildSatLesson,
    buildColoringLesson,
    buildLpMipLesson,
    buildLpLesson,
    buildMipLesson,
    buildFlowsLesson,
    buildCpTraceForPlayer,
    reconstructCpState,
    loadAnchors,
    loadSatlibFile,
    summarizeDimacs,
    MINI_4X4_GIVENS,
    MINI_4X4_SOLUTION,
    buildMini4x4SudokuSat,
    UNIQUENESS_NODE_LIMIT,
    parseSudokuString,
    formatSudokuGivens,
    findSudokuDuplicates,
    classifyUniquenessResult,
    checkSudokuUniqueness,
    getCustomSudoku: () => customSudoku,
    CPSAT_PRESETS,
    CPSAT_CLOCK_BASE,
    CPSAT_MAX_JOBS,
    buildCpSatScheduleModel,
    buildCpSatLcgLesson,
    buildCpSatPlainCpLesson,
    summarizeCpSatComparison,
    formatLearnedRuleSentence,
    replayLcgScheduleTrace,
    replayCpScheduleTrace,
    validateCustomJobs,
    findPrecedenceCycle,
    serializeCustomJobs,
    getCustomOvens: () => customOvens,
    solveCpSatMode,
    switchCpSatSolver,
    getState() {
        return {
            ready: state.ready,
            version: state.version,
            mode: state.mode,
            status: state.currentResult?.status ?? null,
            result: state.currentResult,
            lesson: state.currentLesson,
            model: state.currentModel,
            secondaryData: state.secondaryData,
            customSudokuUniqueness: state.customSudokuUniqueness,
            cpsatActiveSolver: state.cpsatActiveSolver,
            cpsatBundle: state.cpsatBundle,
            exportCount: state.currentExports.length,
            activeExport: state.currentExports[state.activeExportIdx]?.code ?? ''
        };
    },
    switchMode,
    solveCurrentMode,
    runExercise,
    runCpComparison,
    runSatComparison,
    solveColoringMode
};

boot();
