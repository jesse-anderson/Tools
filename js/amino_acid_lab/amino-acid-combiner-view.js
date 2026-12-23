// DOM view controller for the whole-day combiner fold in Amino Acid Lab.
//
// Renders per-food bounds beside the suggestion output, invokes the pure
// amino-acid-combiner.js engine without mutating the user's day list, and
// applies a suggestion to the day list only when the user clicks Copy.

import {
    SCORING_PATTERNS,
    resolvePattern,
} from './amino-acid-engine.js';

import {
    normalizeAmount,
    normalizeBodyWeightKg,
} from './amino-acid-day.js';

import {
    optimize,
    SOLVER_TOLERANCES,
} from './amino-acid-combiner.js';

import { formatPatternName } from './amino-acid-tables.js';

const ENGINE_KEY_LABELS = Object.freeze({
    His: 'Histidine (His)',
    Ile: 'Isoleucine (Ile)',
    Leu: 'Leucine (Leu)',
    Lys: 'Lysine (Lys)',
    SAA: 'Sulfur amino acids (Met + Cys)',
    AAA: 'Aromatic amino acids (Phe + Tyr)',
    Thr: 'Threonine (Thr)',
    Trp: 'Tryptophan (Trp)',
    Val: 'Valine (Val)',
});

function makeEl(tag, className = '', text = null) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== null) el.textContent = text;
    return el;
}

function formatGrams(v) {
    if (v === null || v === undefined) return 'no data';
    if (Math.abs(v) <= 1e-6) return '0.0';
    return v.toFixed(1);
}

function formatDelta(v) {
    if (v === null || v === undefined) return 'no data';
    if (Math.abs(v) <= 0.05) return '0.0';
    return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
}

// Rounds suggested grams for copying into day-list inputs without breaking tight
// requirement or 100%-score constraints.
function formatCopyGrams(grams, mode, minGrams, maxGrams) {
    if (grams <= 1e-6) return 0;
    let rounded = mode === 'bestScore'
        ? Math.round(grams * 100) / 100
        : Math.ceil(grams * 100) / 100;
    if (rounded < minGrams) rounded = minGrams;
    if (maxGrams !== Infinity && rounded > maxGrams) rounded = maxGrams;
    return rounded;
}

// Creates the combiner fold view controller.
export function createCombinerView({
    modeSelect,
    runBtn,
    resetBoundsBtn,
    boundsListEl,
    statusEl,
    resultsEl,
    getState,
    onApplySuggestion,
}) {
    // Per-entry bounds keyed by state.dayList entry.id so edits to other foods
    // preserve the user's lock, min, and max settings.
    const boundsById = new Map();
    let lastResult = null;
    let lastRunIds = null;
    let isStale = false;

    function getBoundState(entryId) {
        let rec = boundsById.get(entryId);
        if (!rec) {
            rec = { locked: false, minRaw: '0', maxRaw: '' };
            boundsById.set(entryId, rec);
        }
        return rec;
    }

    function pruneBoundsMap(dayList) {
        const activeIds = new Set(dayList.map((e) => e.id));
        for (const id of boundsById.keys()) {
            if (!activeIds.has(id)) boundsById.delete(id);
        }
    }

    function setStatus(message, isError = false) {
        if (!message) {
            statusEl.hidden = true;
            statusEl.textContent = '';
            statusEl.className = 'combiner-status';
            return;
        }
        statusEl.hidden = false;
        statusEl.textContent = message;
        statusEl.className = isError ? 'combiner-status status-error' : 'combiner-status info-banner';
    }

    function renderIdlePrompt() {
        resultsEl.replaceChildren();
        const p = makeEl(
            'p',
            'field-note',
            'Choose a mode and press Run combiner. Suggestions will appear here beside your current list and will not overwrite your list unless you press Copy suggestion to day list.'
        );
        resultsEl.appendChild(p);
    }

    function renderBoundsList() {
        const { dayList } = getState();
        pruneBoundsMap(dayList);
        boundsListEl.replaceChildren();

        if (dayList.length === 0) {
            const empty = makeEl(
                'p',
                'day-empty',
                'Add foods to your day list above to set bounds and run the whole-day combiner.'
            );
            boundsListEl.appendChild(empty);
            return;
        }

        const frag = document.createDocumentFragment();
        for (const entry of dayList) {
            const rec = getBoundState(entry.id);
            const row = makeEl('div', 'combiner-bound-row');
            row.dataset.entryId = String(entry.id);
            row.dataset.fdcId = String(entry.food.fdcId);

            const titleWrap = makeEl('div', 'combiner-bound-title');
            titleWrap.append(
                makeEl('div', 'combiner-bound-name', entry.food.description),
                makeEl(
                    'div',
                    'combiner-bound-current',
                    entry.error
                        ? 'Current: invalid amount'
                        : `Current: ${normalizeAmount(entry.food, entry.amount, entry.unit, entry.portionIndex).toFixed(1)} g`
                )
            );

            const controls = makeEl('div', 'combiner-bound-controls');

            const lockLabel = makeEl('label', 'combiner-lock-label');
            const lockInput = document.createElement('input');
            lockInput.type = 'checkbox';
            lockInput.checked = rec.locked;
            lockInput.dataset.role = 'lock';
            lockInput.setAttribute('aria-label', `Lock ${entry.food.description} at current amount`);
            lockLabel.append(lockInput, document.createTextNode(' Lock'));

            const minWrap = makeEl('div', 'combiner-bound-field');
            const minLbl = makeEl('span', 'combiner-field-tag', 'Min (g)');
            const minInput = document.createElement('input');
            minInput.type = 'number';
            minInput.min = '0';
            minInput.step = 'any';
            minInput.inputMode = 'decimal';
            minInput.value = rec.minRaw;
            minInput.disabled = rec.locked;
            minInput.dataset.role = 'min';
            minInput.setAttribute('aria-label', `Minimum grams for ${entry.food.description}`);
            minWrap.append(minLbl, minInput);

            const maxWrap = makeEl('div', 'combiner-bound-field');
            const maxLbl = makeEl('span', 'combiner-field-tag', 'Max (g)');
            const maxInput = document.createElement('input');
            maxInput.type = 'number';
            maxInput.min = '0';
            maxInput.step = 'any';
            maxInput.inputMode = 'decimal';
            maxInput.placeholder = 'no limit';
            maxInput.value = rec.maxRaw;
            maxInput.disabled = rec.locked;
            maxInput.dataset.role = 'max';
            maxInput.setAttribute('aria-label', `Maximum grams for ${entry.food.description}`);
            maxWrap.append(maxLbl, maxInput);

            controls.append(lockLabel, minWrap, maxWrap);
            row.append(titleWrap, controls);
            frag.appendChild(row);
        }
        boundsListEl.appendChild(frag);
    }

    function parseBoundsForDay(dayList) {
        const bounds = [];
        for (const entry of dayList) {
            const rec = getBoundState(entry.id);
            if (rec.locked) {
                bounds.push({ locked: true });
                continue;
            }
            const minStr = rec.minRaw.trim();
            const maxStr = rec.maxRaw.trim();
            const minVal = minStr === '' ? 0 : Number(minStr);
            const maxVal = maxStr === '' ? Infinity : Number(maxStr);
            if (!Number.isFinite(minVal) || minVal < 0) {
                return { error: `Minimum grams for "${entry.food.description}" must be a non-negative number.` };
            }
            if (maxVal !== Infinity && (!Number.isFinite(maxVal) || maxVal < 0)) {
                return { error: `Maximum grams for "${entry.food.description}" must be a non-negative number or blank.` };
            }
            bounds.push({ locked: false, min: minVal, max: maxVal });
        }
        return { bounds, error: null };
    }

    function buildComparisonTable(rows) {
        const wrap = makeEl('div', 'table-scroll');
        const table = makeEl('table', 'data-table combiner-table');
        table.setAttribute('aria-label', 'Current versus suggested food amounts');

        const thead = document.createElement('thead');
        const hRow = document.createElement('tr');
        hRow.append(
            makeEl('th', '', 'Food'),
            makeEl('th', 'num', 'Current (g)'),
            makeEl('th', 'num', 'Suggested (g)'),
            makeEl('th', 'num', 'Change (g)')
        );
        thead.appendChild(hRow);

        const tbody = document.createElement('tbody');
        for (const r of rows) {
            const tr = document.createElement('tr');
            tr.dataset.fdcId = String(r.fdcId);
            tr.dataset.rowIndex = String(r.index);

            const nameTd = makeEl('td', '');
            nameTd.textContent = r.description;
            if (r.locked) {
                nameTd.append(' ', makeEl('span', 'combiner-tag', 'locked'));
            }
            tr.append(
                nameTd,
                makeEl('td', 'num', formatGrams(r.currentGrams)),
                makeEl('td', 'num', formatGrams(r.suggestedGrams)),
                makeEl('td', 'num', r.locked ? '0.0' : formatDelta(r.deltaGrams))
            );
            tbody.appendChild(tr);
        }
        table.append(thead, tbody);
        wrap.appendChild(table);
        return wrap;
    }

    function buildCopyActionBar(amounts, mode, label = 'Copy suggestion to day list', onlyIndex = null) {
        const bar = makeEl('div', 'combiner-actions');
        const btn = makeEl('button', 'tool-btn small combiner-copy-btn', label);
        btn.type = 'button';
        btn.id = 'copySuggestionBtn';
        btn.disabled = isStale;
        btn.addEventListener('click', () => {
            applyAmounts(amounts, mode, onlyIndex);
        });
        bar.appendChild(btn);
        return bar;
    }

    function applyAmounts(amounts, mode, onlyIndex = null) {
        if (isStale || !lastRunIds) return;
        const updates = [];
        for (const row of amounts) {
            if (row.locked) continue;
            if (onlyIndex !== null && row.index !== onlyIndex) continue;
            const entryId = lastRunIds[row.index];
            if (entryId === undefined) continue;
            updates.push({
                entryId,
                grams: formatCopyGrams(row.suggestedGrams, mode, row.minGrams, row.maxGrams),
            });
        }
        onApplySuggestion(updates);
        setStatus('Copied suggested amounts into your day list.', false);
    }

    function renderBestScoreResult(result) {
        const resolved = resolvePattern(result.patternKey);
        const patternRec = SCORING_PATTERNS[resolved.patternKey];
        const patternName = patternRec ? formatPatternName(patternRec) : result.patternKey;

        const summary = makeEl('div', 'combiner-summary');
        const curPct = result.currentScore !== null ? `${(result.currentScore * 100).toFixed(2)}%` : 'no data';
        const optPct = `${(result.score * 100).toFixed(2)}%`;
        const limLabel = ENGINE_KEY_LABELS[result.limiting] || result.limiting;
        const scoreLine = result.score >= 1 - SOLVER_TOLERANCES.feasibility
            ? `Every scored amino acid meets ${patternName} (lowest ratio: ${limLabel}).`
            : `Limiting: ${limLabel} against ${patternName}.`;

        summary.append(
            makeEl('p', 'combiner-metric', `Fixed protein: ${result.targetProteinG.toFixed(2)} g | Raw amino acid score: ${curPct} -> ${optPct}`),
            makeEl('p', 'field-note', scoreLine)
        );
        if (result.note) {
            summary.appendChild(makeEl('p', 'field-note', result.note));
        }

        resultsEl.append(
            summary,
            buildComparisonTable(result.amounts),
            buildCopyActionBar(result.amounts, 'bestScore')
        );
    }

    function renderLeastEnergyResult(result) {
        const summary = makeEl('div', 'combiner-summary');
        const curE = result.currentEnergyKcal !== null ? `${result.currentEnergyKcal.toFixed(1)} kcal` : 'no data';
        const optE = `${result.totalEnergyKcal.toFixed(1)} kcal`;
        const protStr = result.totals.totalProtein !== null ? `${result.totals.totalProtein.toFixed(2)} g protein` : 'protein: no data';
        summary.append(
            makeEl('p', 'combiner-metric', `Minimum energy: ${optE} (current: ${curE}) | ${protStr}`),
            makeEl('p', 'field-note', `Meets all 9 FAO FNP 92 (2013) Table 3 daily requirements for ${result.bodyWeightKg.toFixed(2)} kg, age group ${result.ageGroup}.`)
        );

        resultsEl.append(
            summary,
            buildComparisonTable(result.amounts),
            buildCopyActionBar(result.amounts, 'leastEnergy')
        );
    }

    function renderFixLimitingResult(result) {
        const resolved = resolvePattern(result.patternKey);
        const patternRec = SCORING_PATTERNS[resolved.patternKey];
        const patternName = patternRec ? formatPatternName(patternRec) : result.patternKey;

        const summary = makeEl('div', 'combiner-summary');
        const curPct = `${(result.currentScore * 100).toFixed(2)}%`;
        const limLabel = ENGINE_KEY_LABELS[result.currentLimiting] || result.currentLimiting;
        const headline = result.alreadyComplete
            ? `Current score is ${curPct} against ${patternName}. Every scored amino acid already meets 100% (0 extra g needed).`
            : `Current score: ${curPct} (limiting: ${limLabel}) against ${patternName}. Ranked by fewest extra grams of a single food to reach 100%:`;
        summary.appendChild(makeEl('p', 'combiner-metric', headline));
        resultsEl.appendChild(summary);

        const wrap = makeEl('div', 'table-scroll');
        const table = makeEl('table', 'data-table combiner-table');
        table.setAttribute('aria-label', 'Ranked single-food additions to reach 100% score');

        const thead = document.createElement('thead');
        const hRow = document.createElement('tr');
        hRow.append(
            makeEl('th', 'num', 'Rank'),
            makeEl('th', '', 'Food'),
            makeEl('th', 'num', 'Extra (g)'),
            makeEl('th', 'num', 'New total (g)'),
            makeEl('th', '', 'Result')
        );
        thead.appendChild(hRow);

        const tbody = document.createElement('tbody');
        result.candidates.forEach((cand, idx) => {
            const tr = document.createElement('tr');
            tr.dataset.fdcId = String(cand.fdcId);
            tr.dataset.canFix = cand.canFix ? 'true' : 'false';

            tr.append(
                makeEl('td', 'num', cand.canFix ? String(idx + 1) : '-'),
                makeEl('td', '', cand.description),
                makeEl('td', 'num', cand.canFix ? `+${formatGrams(cand.extraGrams)}` : 'cannot'),
                makeEl('td', 'num', cand.canFix ? formatGrams(cand.suggestedGrams) : formatGrams(cand.currentGrams))
            );

            const resTd = makeEl('td', '');
            if (cand.canFix) {
                const detailText = result.alreadyComplete
                    ? cand.reason
                    : `Reaches ${(cand.resultingScore * 100).toFixed(1)}% (${cand.resultingProteinG.toFixed(1)} g protein)`;
                resTd.appendChild(makeEl('span', 'status-met', detailText));
                if (!result.alreadyComplete) {
                    const rowBtn = makeEl('button', 'tool-btn small combiner-row-copy-btn', 'Copy');
                    rowBtn.type = 'button';
                    rowBtn.disabled = isStale;
                    rowBtn.setAttribute('aria-label', `Copy +${formatGrams(cand.extraGrams)} g of ${cand.description} to day list`);
                    rowBtn.addEventListener('click', () => {
                        applyAmounts(cand.amounts, 'fixLimiting', cand.index);
                    });
                    resTd.append(' ', rowBtn);
                }
            } else {
                resTd.appendChild(makeEl('span', 'status-short', cand.reason));
            }
            tr.appendChild(resTd);
            tbody.appendChild(tr);
        });
        table.append(thead, tbody);
        wrap.appendChild(table);
        resultsEl.appendChild(wrap);

        if (result.feasible && result.best && !result.alreadyComplete) {
            resultsEl.appendChild(
                buildCopyActionBar(
                    result.best.amounts,
                    'fixLimiting',
                    'Copy suggestion to day list',
                    result.best.index
                )
            );
        }
    }

    function runCombiner() {
        const st = getState();
        const mode = modeSelect.value;
        resultsEl.replaceChildren();
        isStale = false;
        lastResult = null;
        lastRunIds = null;

        if (st.dayList.length === 0) {
            setStatus('Add at least one food to the day list before running the combiner.', true);
            return null;
        }

        const invalidEntry = st.dayList.find((e) => e.error);
        if (invalidEntry) {
            setStatus(`Fix the invalid amount for "${invalidEntry.food.description}" before running the combiner.`, true);
            return null;
        }

        const parsedBounds = parseBoundsForDay(st.dayList);
        if (parsedBounds.error) {
            setStatus(parsedBounds.error, true);
            return null;
        }

        let bodyWeightKg = null;
        if (mode === 'leastEnergy') {
            try {
                bodyWeightKg = normalizeBodyWeightKg(st.bodyWeight, st.bodyWeightUnit);
            } catch (err) {
                setStatus(`Enter a valid positive body weight before running Meet daily requirements: ${err.message}`, true);
                return null;
            }
        }

        const dayEntries = st.dayList.map((e) => ({
            food: e.food,
            amount: e.amount,
            unit: e.unit,
            portionIndex: e.portionIndex,
        }));

        const result = optimize({
            mode,
            dayList: dayEntries,
            bounds: parsedBounds.bounds,
            patternKey: st.patternKey,
            bodyWeightKg,
            ageGroup: st.ageGroup,
        });

        lastResult = result;
        lastRunIds = st.dayList.map((e) => e.id);

        if (!result.feasible) {
            setStatus(result.reason || 'Could not find a feasible combination.', true);
            if (mode === 'fixLimiting' && Array.isArray(result.candidates) && result.candidates.length > 0) {
                renderFixLimitingResult(result);
            }
            return result;
        }

        setStatus('', false);
        if (mode === 'bestScore') {
            renderBestScoreResult(result);
        } else if (mode === 'leastEnergy') {
            renderLeastEnergyResult(result);
        } else {
            renderFixLimitingResult(result);
        }
        return result;
    }

    function markStale(message) {
        if (!lastResult) return;
        isStale = true;
        const copyBtns = resultsEl.querySelectorAll('.combiner-copy-btn, .combiner-row-copy-btn');
        for (const btn of copyBtns) btn.disabled = true;
        if (message) setStatus(message, false);
    }

    function onDayOrSettingsChanged({ structureChanged = false } = {}) {
        renderBoundsList();
        if (lastResult) {
            if (structureChanged) {
                lastResult = null;
                lastRunIds = null;
                isStale = false;
                setStatus('Day list changed; press Run combiner for updated suggestions.', false);
                renderIdlePrompt();
            } else {
                markStale('Inputs changed since the last run; press Run combiner to refresh suggestions.');
            }
        }
    }

    boundsListEl.addEventListener('input', (event) => {
        const row = event.target.closest('.combiner-bound-row');
        if (!row) return;
        const id = Number(row.dataset.entryId);
        const rec = getBoundState(id);
        const role = event.target.dataset.role;
        if (role === 'min') rec.minRaw = event.target.value;
        if (role === 'max') rec.maxRaw = event.target.value;
        markStale('Bounds changed; press Run combiner to refresh suggestions.');
    });

    boundsListEl.addEventListener('change', (event) => {
        const row = event.target.closest('.combiner-bound-row');
        if (!row) return;
        const id = Number(row.dataset.entryId);
        const rec = getBoundState(id);
        if (event.target.dataset.role === 'lock') {
            rec.locked = event.target.checked;
            const minInput = row.querySelector('input[data-role="min"]');
            const maxInput = row.querySelector('input[data-role="max"]');
            if (minInput) minInput.disabled = rec.locked;
            if (maxInput) maxInput.disabled = rec.locked;
            markStale('Bounds changed; press Run combiner to refresh suggestions.');
        }
    });

    runBtn.addEventListener('click', () => {
        runCombiner();
    });

    resetBoundsBtn.addEventListener('click', () => {
        boundsById.clear();
        renderBoundsList();
        markStale('Bounds reset to defaults (0 g min, no max, unlocked); press Run combiner to refresh.');
    });

    renderBoundsList();
    renderIdlePrompt();

    return {
        runCombiner,
        onDayOrSettingsChanged,
        getLastResult: () => lastResult,
    };
}
