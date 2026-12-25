// Custom oven schedule editor for the CP-SAT lesson.
// Validates impossible entries live, detects precedence cycles, and keeps edits safe across solves.

import { el, clear } from './dom.js';
import {
    CPSAT_CLOCK_BASE,
    CPSAT_PRESETS,
    JOB_COLOR_KEYS,
    formatClockOffset,
    slugifyJobName
} from './lesson-cpsat.js';

export const CPSAT_MAX_JOBS = 6;
export const CPSAT_MIN_OFFSET = 0;
export const CPSAT_MAX_OFFSET = 14;
export const CPSAT_OVEN_OPTIONS = ['Oven A', 'Oven B', 'Oven C'];

export const OVERBOOKED_CUSTOM_TEMPLATE = {
    label: 'Overbooked oven (no schedule)',
    jobs: [
        { id: 'bread', name: 'Bread', duration: 3, earliest: 0, doneBy: 5, oven: 'Oven A', colorKey: 'ok' },
        { id: 'roast', name: 'Roast', duration: 3, earliest: 0, doneBy: 5, oven: 'Oven A', colorKey: 'warn' }
    ],
    precedences: []
};

const CHANGED_NOTICE = {
    tone: 'is-warn',
    title: 'Jobs changed',
    message: 'The lesson below is still for the schedule you solved last. Press Solve both to update it.'
};

// Detect any directed cycle in precedence edges before -> after.
export function findPrecedenceCycle(jobs, precedences) {
    const idToName = new Map(jobs.map((j) => [j.id, j.name || j.id]));
    const adj = new Map();
    for (const j of jobs) adj.set(j.id, []);
    for (const p of precedences) {
        if (adj.has(p.before) && adj.has(p.after)) {
            adj.get(p.before).push(p.after);
        }
    }

    const color = new Map();
    const stack = [];
    const onStack = new Map();

    const dfs = (u) => {
        color.set(u, 1);
        onStack.set(u, stack.length);
        stack.push(u);
        for (const v of adj.get(u) || []) {
            if (color.get(v) === 1) {
                const startIdx = onStack.get(v);
                const cycleIds = [...stack.slice(startIdx), v];
                return cycleIds.map((id) => idToName.get(id) || id);
            }
            if (!color.get(v)) {
                const found = dfs(v);
                if (found) return found;
            }
        }
        stack.pop();
        onStack.delete(u);
        color.set(u, 2);
        return null;
    };

    for (const j of jobs) {
        if (!color.get(j.id)) {
            const cycle = dfs(j.id);
            if (cycle) return cycle;
        }
    }
    return null;
}

// Validate a custom job list and precedence list, returning structured errors.
export function validateCustomJobs({ jobs = [], precedences = [] } = {}) {
    const errors = [];
    const badJobIds = new Set();

    if (!Array.isArray(jobs) || jobs.length === 0) {
        errors.push('Add at least 1 job to schedule.');
        return { ok: false, errors, badJobIds };
    }
    if (jobs.length > CPSAT_MAX_JOBS) {
        errors.push(`Limit is ${CPSAT_MAX_JOBS} jobs so step traces stay readable.`);
    }

    const seenNames = new Map();
    for (let i = 0; i < jobs.length; i++) {
        const j = jobs[i];
        const rawName = String(j.name ?? '').trim();
        const label = rawName || `Job #${i + 1}`;
        if (!rawName) {
            errors.push(`Job #${i + 1} needs a name.`);
            badJobIds.add(j.id);
        } else {
            const lower = rawName.toLowerCase();
            if (seenNames.has(lower)) {
                errors.push(`Duplicate job name "${rawName}". Give each job a distinct name.`);
                badJobIds.add(j.id);
                badJobIds.add(seenNames.get(lower));
            } else {
                seenNames.set(lower, j.id);
            }
        }

        const dur = Number(j.duration);
        const early = Number(j.earliest);
        const done = Number(j.doneBy);

        if (!Number.isInteger(dur) || dur < 1 || dur > 12) {
            errors.push(`${label}: length must be a whole number from 1 to 12 hours.`);
            badJobIds.add(j.id);
        }
        if (!Number.isInteger(early) || early < CPSAT_MIN_OFFSET || early >= CPSAT_MAX_OFFSET) {
            errors.push(`${label}: earliest start must be between ${formatClockOffset(CPSAT_MIN_OFFSET)} and ${formatClockOffset(CPSAT_MAX_OFFSET - 1)}.`);
            badJobIds.add(j.id);
        }
        if (!Number.isInteger(done) || done <= CPSAT_MIN_OFFSET || done > CPSAT_MAX_OFFSET) {
            errors.push(`${label}: must-be-done-by time must be between ${formatClockOffset(CPSAT_MIN_OFFSET + 1)} and ${formatClockOffset(CPSAT_MAX_OFFSET)}.`);
            badJobIds.add(j.id);
        }
        if (Number.isInteger(early) && Number.isInteger(done)) {
            if (done <= early) {
                errors.push(`${label}: must be done by (${formatClockOffset(done)}) cannot be at or before earliest start (${formatClockOffset(early)}).`);
                badJobIds.add(j.id);
            } else if (Number.isInteger(dur) && dur >= 1 && dur > done - early) {
                const win = done - early;
                errors.push(`${label} takes ${dur} h, which is longer than its ${win} h window (${formatClockOffset(early)} to ${formatClockOffset(done)}).`);
                badJobIds.add(j.id);
            }
        }
    }

    const jobById = new Map(jobs.map((j) => [j.id, j]));
    for (const p of precedences || []) {
        if (!jobById.has(p.before) || !jobById.has(p.after)) {
            errors.push('One of the "before" rules refers to a removed job.');
            continue;
        }
        if (p.before === p.after) {
            const nm = jobById.get(p.before)?.name || p.before;
            errors.push(`${nm} cannot come before itself.`);
            badJobIds.add(p.before);
        }
    }

    const cycle = findPrecedenceCycle(jobs, precedences || []);
    if (cycle) {
        errors.push(`Circular "before" rule: ${cycle.join(' -> ')} cannot all finish before each other.`);
    }

    return {
        ok: errors.length === 0,
        errors,
        badJobIds
    };
}

// Produce a canonical serialization key so stale-lesson checks catch any edit.
export function serializeCustomJobs({ jobs = [], precedences = [] } = {}) {
    const jPart = jobs.map((j) => [
        String(j.name ?? '').trim(),
        Number(j.duration),
        Number(j.earliest),
        Number(j.doneBy),
        String(j.oven || 'Oven A')
    ]);
    const pPart = (precedences || []).map((p) => {
        const b = jobs.find((j) => j.id === p.before)?.name || p.before;
        const a = jobs.find((j) => j.id === p.after)?.name || p.after;
        return [String(b).trim(), String(a).trim()];
    });
    return JSON.stringify({ j: jPart, p: pPart });
}

// Convert current editor state into a clean spec ready for buildCpSatScheduleModel.
export function buildSpecFromCustomJobs({ jobs = [], precedences = [] } = {}) {
    const usedIds = new Set();
    const rowIdToSlug = new Map();
    const cleanJobs = jobs.map((j, idx) => {
        const slug = slugifyJobName(j.name || `job_${idx + 1}`, usedIds);
        rowIdToSlug.set(j.id, slug);
        return {
            id: slug,
            name: String(j.name || slug).trim(),
            duration: Number(j.duration),
            earliest: Number(j.earliest),
            doneBy: Number(j.doneBy),
            oven: String(j.oven || 'Oven A'),
            colorKey: JOB_COLOR_KEYS[idx % JOB_COLOR_KEYS.length]
        };
    });
    const cleanPrecs = [];
    const seenEdge = new Set();
    for (const p of precedences || []) {
        const b = rowIdToSlug.get(p.before);
        const a = rowIdToSlug.get(p.after);
        if (!b || !a || b === a) continue;
        const edgeKey = `${b}->${a}`;
        if (seenEdge.has(edgeKey)) continue;
        seenEdge.add(edgeKey);
        cleanPrecs.push({ before: b, after: a });
    }
    return {
        key: 'custom',
        label: 'Your own ovens',
        isCustom: true,
        clockBase: CPSAT_CLOCK_BASE,
        jobs: cleanJobs,
        precedences: cleanPrecs
    };
}

function buildHourOptions(minOff, maxOff, selected) {
    const opts = [];
    for (let h = minOff; h <= maxOff; h++) {
        opts.push(el('option', {
            value: String(h),
            selected: h === selected,
            text: formatClockOffset(h)
        }));
    }
    return opts;
}

export function createCustomOvensController({ container, onSolve }) {
    let nextRowId = 1;
    let jobs = [];
    let precedences = [];
    let editorOpen = true;
    let solved = null;
    let currentNotice = null;
    let validation = { ok: true, errors: [], badJobIds: new Set() };

    clear(container);

    const summaryText = el('span', { className: 'cl-custom-summary-text', id: 'customOvensSummaryText' });
    const toggleBtn = el('button', {
        type: 'button',
        className: 'cl-btn cl-btn-small',
        id: 'customOvensToggleBtn',
        'aria-expanded': 'true',
        'aria-controls': 'customOvensEditorBody',
        text: 'Hide editor'
    });
    const summaryBar = el('div', { className: 'cl-custom-summary-bar', id: 'customOvensSummaryBar' }, [
        summaryText,
        el('div', { className: 'cl-row cl-row-tight cl-custom-summary-actions' }, [toggleBtn])
    ]);

    const noticeBox = el('div', {
        className: 'cl-callout cl-custom-notice',
        id: 'cpsatCustomNotice',
        role: 'status',
        'aria-live': 'polite',
        hidden: true
    });

    const editorBody = el('div', { className: 'cl-custom-editor-body', id: 'customOvensEditorBody' });

    const startFromBar = el('div', {
        className: 'cl-custom-start-bar',
        id: 'customOvensStartFrom',
        role: 'group',
        'aria-label': 'Load a starting schedule template'
    }, [
        el('span', { className: 'cl-nurse-subbar-label', text: 'Start from:' }),
        el('button', { type: 'button', className: 'cl-btn cl-btn-small', dataset: { loadTemplate: 'three_jobs' }, text: '3 jobs (1 oven)' }),
        el('button', { type: 'button', className: 'cl-btn cl-btn-small', dataset: { loadTemplate: 'five_jobs' }, text: '5 jobs (2 ovens)' }),
        el('button', { type: 'button', className: 'cl-btn cl-btn-small', dataset: { loadTemplate: 'ordered_chain' }, text: 'Ordered chain' }),
        el('button', { type: 'button', className: 'cl-btn cl-btn-small', dataset: { loadTemplate: 'overbooked' }, text: 'Overbooked (no schedule)' })
    ]);

    const limitNote = el('p', {
        className: 'cl-hint cl-cpsat-limit-note',
        text: `Up to ${CPSAT_MAX_JOBS} jobs between 8:00 and 22:00 keeps step traces readable. Your jobs stay in this browser.`
    });

    const jobsListEl = el('div', { className: 'cl-cpsat-job-list', id: 'customOvensJobList' });

    const addJobBtn = el('button', {
        type: 'button',
        className: 'cl-btn cl-btn-small',
        id: 'customOvensAddJobBtn',
        text: '+ Add job'
    });

    // Precedence ("before") rules controls
    const precListEl = el('ul', { className: 'cl-cpsat-prec-list', id: 'customOvensPrecList' });
    const precBeforeSelect = el('select', {
        className: 'cl-select cl-select-compact',
        id: 'customOvensPrecBefore',
        'aria-label': 'Job that must finish first'
    });
    const precAfterSelect = el('select', {
        className: 'cl-select cl-select-compact',
        id: 'customOvensPrecAfter',
        'aria-label': 'Job that must start after'
    });
    const addPrecBtn = el('button', {
        type: 'button',
        className: 'cl-btn cl-btn-small',
        id: 'customOvensAddPrecBtn',
        text: 'Add before rule'
    });
    const precSection = el('div', { className: 'cl-cpsat-prec-section' }, [
        el('h3', { className: 'cl-h3', text: 'Order ("before") rules (optional)' }),
        el('div', { className: 'cl-cpsat-prec-add-row' }, [
            precBeforeSelect,
            el('span', { className: 'cl-meta', text: 'must finish before' }),
            precAfterSelect,
            el('span', { className: 'cl-meta', text: 'starts' }),
            addPrecBtn
        ]),
        precListEl
    ]);

    const errorsBox = el('div', {
        className: 'cl-callout cl-callout-bad cl-cpsat-errors',
        id: 'customOvensErrors',
        role: 'alert',
        hidden: true
    });

    const solveBtn = el('button', {
        type: 'button',
        className: 'cl-btn cl-btn-primary',
        id: 'customOvensSolveBtn',
        text: 'Solve both (Plain CP & Learning)'
    });

    const actionRow = el('div', { className: 'cl-btn-row cl-cpsat-editor-actions' }, [
        addJobBtn,
        solveBtn
    ]);

    editorBody.append(startFromBar, limitNote, jobsListEl, precSection, errorsBox, actionRow);
    container.append(summaryBar, noticeBox, editorBody);

    function currentKey() {
        return serializeCustomJobs({ jobs, precedences });
    }

    function setResultNotice(info) {
        currentNotice = info || null;
        clear(noticeBox);
        noticeBox.className = 'cl-callout cl-custom-notice';
        if (!currentNotice) {
            noticeBox.hidden = true;
            return;
        }
        noticeBox.hidden = false;
        if (currentNotice.tone) noticeBox.classList.add(currentNotice.tone);
        noticeBox.append(
            el('strong', { text: `${currentNotice.title}: ` }),
            document.createTextNode(currentNotice.message)
        );
    }

    function refreshNotice() {
        if (!solved) setResultNotice(null);
        else if (currentKey() === solved.key) setResultNotice(solved.info);
        else setResultNotice(CHANGED_NOTICE);
    }

    function syncValidationAndSummary() {
        validation = validateCustomJobs({ jobs, precedences });
        const ovensUsed = new Set(jobs.map((j) => j.oven)).size;
        const rulePart = precedences.length > 0
            ? `, ${precedences.length} before ${precedences.length === 1 ? 'rule' : 'rules'}`
            : '';
        summaryText.textContent = `Your own ovens: ${jobs.length} / ${CPSAT_MAX_JOBS} ${jobs.length === 1 ? 'job' : 'jobs'}, ${ovensUsed} ${ovensUsed === 1 ? 'oven' : 'ovens'}${rulePart}`;

        clear(errorsBox);
        if (validation.ok) {
            errorsBox.hidden = true;
        } else {
            errorsBox.hidden = false;
            errorsBox.appendChild(el('strong', { text: 'Fix before solving:' }));
            const ul = el('ul', { className: 'cl-cpsat-error-list' });
            for (const msg of validation.errors) {
                ul.appendChild(el('li', { text: msg }));
            }
            errorsBox.appendChild(ul);
        }

        solveBtn.disabled = !validation.ok;
        addJobBtn.disabled = jobs.length >= CPSAT_MAX_JOBS;
        addJobBtn.textContent = jobs.length >= CPSAT_MAX_JOBS
            ? `Job limit reached (${CPSAT_MAX_JOBS} max)`
            : '+ Add job';

        // Highlight invalid rows without re-rendering focused inputs.
        jobsListEl.querySelectorAll('[data-job-row]').forEach((rowEl) => {
            rowEl.classList.toggle('is-invalid', validation.badJobIds.has(rowEl.dataset.jobRow));
        });
    }

    function syncPrecedenceDropdowns() {
        const prevBefore = precBeforeSelect.value;
        const prevAfter = precAfterSelect.value;
        clear(precBeforeSelect);
        clear(precAfterSelect);

        for (const j of jobs) {
            const label = String(j.name || '').trim() || j.id;
            precBeforeSelect.appendChild(el('option', { value: j.id, text: label }));
            precAfterSelect.appendChild(el('option', { value: j.id, text: label }));
        }

        if (jobs.some((j) => j.id === prevBefore)) precBeforeSelect.value = prevBefore;
        else if (jobs[0]) precBeforeSelect.value = jobs[0].id;

        if (jobs.some((j) => j.id === prevAfter)) precAfterSelect.value = prevAfter;
        else if (jobs[1]) precAfterSelect.value = jobs[1].id;
        else if (jobs[0]) precAfterSelect.value = jobs[0].id;

        addPrecBtn.disabled = jobs.length < 2;
    }

    function renderPrecedenceList() {
        clear(precListEl);
        if (precedences.length === 0) {
            precListEl.appendChild(el('li', {
                className: 'cl-cpsat-prec-empty',
                text: 'No "before" rules yet.'
            }));
            return;
        }
        const byId = new Map(jobs.map((j) => [j.id, j]));
        precedences.forEach((p, idx) => {
            const bName = byId.get(p.before)?.name || p.before;
            const aName = byId.get(p.after)?.name || p.after;
            precListEl.appendChild(el('li', { className: 'cl-cpsat-prec-item' }, [
                el('span', { text: `${bName} must finish before ${aName} starts` }),
                el('button', {
                    type: 'button',
                    className: 'cl-btn cl-btn-small',
                    'aria-label': `Remove rule ${bName} before ${aName}`,
                    text: 'Remove',
                    onClick: () => {
                        precedences.splice(idx, 1);
                        renderPrecedenceList();
                        syncValidationAndSummary();
                        refreshNotice();
                    }
                })
            ]));
        });
    }

    function renderJobRows() {
        clear(jobsListEl);
        jobs.forEach((job, idx) => {
            const rowId = job.id;
            const nameInput = el('input', {
                type: 'text',
                className: 'cl-input cl-cpsat-in-name',
                value: job.name,
                maxlength: '24',
                'aria-label': `Job ${idx + 1} name`,
                placeholder: 'e.g. Bread'
            });
            const durInput = el('input', {
                type: 'number',
                className: 'cl-input cl-cpsat-in-num',
                value: String(job.duration),
                min: '1',
                max: '12',
                step: '1',
                'aria-label': `${job.name || `Job ${idx + 1}`} length in hours`
            });
            const earlySelect = el('select', {
                className: 'cl-select cl-select-compact',
                'aria-label': `${job.name || `Job ${idx + 1}`} earliest start`
            }, buildHourOptions(CPSAT_MIN_OFFSET, CPSAT_MAX_OFFSET - 1, job.earliest));
            const doneSelect = el('select', {
                className: 'cl-select cl-select-compact',
                'aria-label': `${job.name || `Job ${idx + 1}`} must be done by`
            }, buildHourOptions(CPSAT_MIN_OFFSET + 1, CPSAT_MAX_OFFSET, job.doneBy));
            const ovenSelect = el('select', {
                className: 'cl-select cl-select-compact',
                'aria-label': `${job.name || `Job ${idx + 1}`} oven`
            }, CPSAT_OVEN_OPTIONS.map((ov) => el('option', {
                value: ov,
                selected: ov === job.oven,
                text: ov
            })));
            const removeBtn = el('button', {
                type: 'button',
                className: 'cl-btn cl-btn-small cl-cpsat-remove-btn',
                disabled: jobs.length <= 1,
                'aria-label': `Remove ${job.name || `Job ${idx + 1}`}`,
                text: 'Remove'
            });

            nameInput.addEventListener('input', () => {
                job.name = nameInput.value;
                syncPrecedenceDropdowns();
                renderPrecedenceList();
                syncValidationAndSummary();
                refreshNotice();
            });
            durInput.addEventListener('input', () => {
                job.duration = Number(durInput.value);
                syncValidationAndSummary();
                refreshNotice();
            });
            earlySelect.addEventListener('change', () => {
                job.earliest = Number(earlySelect.value);
                syncValidationAndSummary();
                refreshNotice();
            });
            doneSelect.addEventListener('change', () => {
                job.doneBy = Number(doneSelect.value);
                syncValidationAndSummary();
                refreshNotice();
            });
            ovenSelect.addEventListener('change', () => {
                job.oven = ovenSelect.value;
                syncValidationAndSummary();
                refreshNotice();
            });
            removeBtn.addEventListener('click', () => {
                if (jobs.length <= 1) return;
                jobs = jobs.filter((x) => x.id !== rowId);
                precedences = precedences.filter((p) => p.before !== rowId && p.after !== rowId);
                renderAll();
                refreshNotice();
            });

            const rowEl = el('div', {
                className: 'cl-cpsat-editor-row',
                dataset: { jobRow: rowId }
            }, [
                el('label', { className: 'cl-cpsat-field cl-cpsat-field-name' }, [
                    el('span', { className: 'cl-cpsat-field-lbl', text: 'Job name' }),
                    nameInput
                ]),
                el('label', { className: 'cl-cpsat-field cl-cpsat-field-dur' }, [
                    el('span', { className: 'cl-cpsat-field-lbl', text: 'Hours' }),
                    durInput
                ]),
                el('label', { className: 'cl-cpsat-field' }, [
                    el('span', { className: 'cl-cpsat-field-lbl', text: 'Earliest' }),
                    earlySelect
                ]),
                el('label', { className: 'cl-cpsat-field' }, [
                    el('span', { className: 'cl-cpsat-field-lbl', text: 'Done by' }),
                    doneSelect
                ]),
                el('label', { className: 'cl-cpsat-field' }, [
                    el('span', { className: 'cl-cpsat-field-lbl', text: 'Oven' }),
                    ovenSelect
                ]),
                el('div', { className: 'cl-cpsat-field cl-cpsat-field-remove' }, [
                    el('span', { className: 'cl-cpsat-field-lbl cl-cpsat-field-lbl-spacer', 'aria-hidden': 'true', text: 'Action' }),
                    removeBtn
                ])
            ]);
            jobsListEl.appendChild(rowEl);
        });
    }

    function renderAll() {
        renderJobRows();
        syncPrecedenceDropdowns();
        renderPrecedenceList();
        syncValidationAndSummary();
    }

    function loadSpec(spec, { openEditor = true, clearSolved = false } = {}) {
        const oldToRow = new Map();
        jobs = (spec.jobs || []).slice(0, CPSAT_MAX_JOBS).map((j) => {
            const rid = `row_${nextRowId++}`;
            oldToRow.set(j.id, rid);
            return {
                id: rid,
                name: j.name || j.id,
                duration: Number(j.duration),
                earliest: Number(j.earliest),
                doneBy: Number(j.doneBy),
                oven: CPSAT_OVEN_OPTIONS.includes(j.oven) ? j.oven : 'Oven A'
            };
        });
        precedences = (spec.precedences || [])
            .map((p) => ({
                before: oldToRow.get(p.before) || p.before,
                after: oldToRow.get(p.after) || p.after
            }))
            .filter((p) => jobs.some((j) => j.id === p.before) && jobs.some((j) => j.id === p.after));
        if (clearSolved) solved = null;
        setEditorOpen(openEditor);
        renderAll();
        refreshNotice();
    }

    function setEditorOpen(open) {
        editorOpen = Boolean(open);
        editorBody.hidden = !editorOpen;
        toggleBtn.setAttribute('aria-expanded', editorOpen ? 'true' : 'false');
        toggleBtn.textContent = editorOpen ? 'Hide editor' : 'Edit jobs';
    }

    function markSolved(specKey, info) {
        solved = { key: specKey, info };
        refreshNotice();
    }

    // Wire editor controls.
    toggleBtn.addEventListener('click', () => setEditorOpen(!editorOpen));

    addJobBtn.addEventListener('click', () => {
        if (jobs.length >= CPSAT_MAX_JOBS) return;
        const usedNames = new Set(jobs.map((j) => String(j.name).trim().toLowerCase()));
        const defaults = ['Sourdough', 'Cookies', 'Pie', 'Cake', 'Roast', 'Tart'];
        let picked = defaults.find((d) => !usedNames.has(d.toLowerCase())) || `Job ${jobs.length + 1}`;
        if (usedNames.has(picked.toLowerCase())) picked = `Job ${nextRowId}`;
        jobs.push({
            id: `row_${nextRowId++}`,
            name: picked,
            duration: 2,
            earliest: 0,
            doneBy: 6,
            oven: 'Oven A'
        });
        renderAll();
        refreshNotice();
    });

    addPrecBtn.addEventListener('click', () => {
        const b = precBeforeSelect.value;
        const a = precAfterSelect.value;
        if (!b || !a) return;
        const exists = precedences.some((p) => p.before === b && p.after === a);
        if (!exists) {
            precedences.push({ before: b, after: a });
            renderPrecedenceList();
            syncValidationAndSummary();
            refreshNotice();
        }
    });

    startFromBar.querySelectorAll('[data-load-template]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const key = btn.dataset.loadTemplate;
            const tpl = key === 'overbooked' ? OVERBOOKED_CUSTOM_TEMPLATE : CPSAT_PRESETS[key];
            if (!tpl) return;
            loadSpec(tpl, { openEditor: true, clearSolved: false });
        });
    });

    solveBtn.addEventListener('click', () => {
        syncValidationAndSummary();
        if (!validation.ok) return;
        if (typeof onSolve === 'function') {
            onSolve(buildSpecFromCustomJobs({ jobs, precedences }), currentKey());
        }
    });

    // Initialize with the 3-job schedule as a friendly starting point.
    loadSpec(CPSAT_PRESETS.three_jobs, { openEditor: true, clearSolved: true });

    return {
        getSpec() { return buildSpecFromCustomJobs({ jobs, precedences }); },
        getRawState() {
            return {
                jobs: jobs.map((j) => ({ ...j })),
                precedences: precedences.map((p) => ({ ...p }))
            };
        },
        getSpecKey: currentKey,
        getValidation() { return validation; },
        getNotice() { return currentNotice; },
        hasSolved() { return Boolean(solved); },
        forgetSolved() { solved = null; refreshNotice(); },
        markSolved,
        isEditorOpen() { return editorOpen; },
        setEditorOpen,
        setResultNotice,
        loadSpec
    };
}
