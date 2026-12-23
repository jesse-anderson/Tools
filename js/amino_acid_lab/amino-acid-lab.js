// Page controller for Amino Acid Lab.
//
// Wires settings, lazy food search, the day list, summary recomputation,
// folded tables, lazy vendored CSV loading, and CSV/JSON import and export.
// Exposes page helpers on window.AminoAcidLabPage without touching window.AminoAcidLab.

import {
    REQUIREMENT_AGE_GROUPS,
    SCORING_PATTERNS,
    DEFAULT_PATTERN_KEY,
    SCORED_AMINO_ACIDS as ENGINE_SCORED_AA,
    resolvePattern,
    scoreProtein,
    requirements,
} from './amino-acid-engine.js';

import {
    normalizeAmount,
    normalizeBodyWeightKg,
    aggregate,
    perGramProtein,
    toScoringProfile,
    otherCompounds,
} from './amino-acid-day.js';

import { createSearchView } from './amino-acid-search-view.js';

import {
    BASIS_DEFAULT_MASS,
    formatPatternName,
    computeDisplayBasis,
    renderSummary,
    renderWholeDayTable,
    renderPerFoodTable,
    renderWhereFromTable,
    buildWholeDayCsv,
    buildDayListJson,
} from './amino-acid-tables.js';

import {
    loadOtherCompoundTables,
    renderOtherCompounds,
    renderSources,
} from './amino-acid-compounds-view.js';

import './amino-acid-combiner.js';
import { createCombinerView } from './amino-acid-combiner-view.js';

const AGE_GROUP_DEFAULT_PATTERN = Object.freeze({
    '0.5y': 'fao2013.child',
    '1-2y': 'fao2013.child',
    '3-10y': DEFAULT_PATTERN_KEY,
    '11-14y': DEFAULT_PATTERN_KEY,
    '15-18y': DEFAULT_PATTERN_KEY,
    '>18y': DEFAULT_PATTERN_KEY,
});

const state = {
    bodyWeight: 70,
    bodyWeightRaw: '70',
    bodyWeightUnit: 'kg',
    ageGroup: '>18y',
    patternKey: DEFAULT_PATTERN_KEY,
    basis: 'perDay',
    massUnit: 'g',
    dayList: [],
    nextEntryId: 1,
};

let csvTablesPromise = null;
let csvTablesData = null;
let csvTablesError = null;
let lastTotals = null;
let lastBasisView = null;
let lastOtherResult = null;

const dom = Object.fromEntries([
    'bodyWeightInput', 'bodyWeightUnitSelect', 'ageGroupSelect', 'patternSelect',
    'activePatternInfo', 'settingsError', 'foodSearchInput', 'foodGroupFilter',
    'clearSearchBtn', 'searchStatus', 'searchResults', 'dayListContainer',
    'exportCsvBtn', 'exportJsonBtn', 'importJsonBtn', 'importJsonInput',
    'clearDayBtn', 'ioStatus', 'summaryCards', 'requirementsMeta',
    'requirementsTable', 'basisSelect', 'massUnitSelect', 'activeUnitReadout',
    'perFoodNote', 'perFoodTable', 'wholeDayTable', 'whereFromTable',
    'otherCompoundsFold', 'otherCompoundsContent', 'sourcesFold', 'sourcesContent',
    'combinerFold', 'combinerModeSelect', 'runCombinerBtn', 'resetCombinerBoundsBtn',
    'combinerBoundsList', 'combinerStatus', 'combinerResultsContent',
].map((id) => [id, document.getElementById(id)]));

// Loads vendored other-compound, tissue-class, and join CSVs once on demand.
function ensureOtherCompoundTables() {
    if (!csvTablesPromise) {
        csvTablesPromise = loadOtherCompoundTables().then((data) => {
            csvTablesData = data;
            csvTablesError = null;
            renderAll();
            return csvTablesData;
        }).catch((err) => {
            csvTablesError = err.message;
            csvTablesPromise = null;
            renderAll();
            return null;
        });
    }
    return csvTablesPromise;
}

function populateSettingsControls() {
    for (const age of REQUIREMENT_AGE_GROUPS) {
        const opt = document.createElement('option');
        opt.value = age;
        opt.textContent = age;
        dom.ageGroupSelect.appendChild(opt);
    }
    dom.ageGroupSelect.value = state.ageGroup;

    for (const pattern of Object.values(SCORING_PATTERNS)) {
        const opt = document.createElement('option');
        opt.value = pattern.key;
        opt.title = pattern.key;
        const suffix = pattern.supersededBy ? ' (superseded; resolves to FAO Table 3)' : '';
        opt.textContent = `${formatPatternName(pattern)}${suffix}`;
        dom.patternSelect.appendChild(opt);
    }
    dom.patternSelect.value = state.patternKey;
}

function renderPatternBanner() {
    const resolved = resolvePattern(state.patternKey);
    const active = SCORING_PATTERNS[resolved.patternKey];
    const requested = SCORING_PATTERNS[resolved.requestedPattern];
    dom.activePatternInfo.replaceChildren();

    const label = document.createElement('strong');
    label.textContent = `Active scoring pattern: ${formatPatternName(active)}`;
    dom.activePatternInfo.appendChild(label);

    const keyCode = document.createElement('code');
    keyCode.className = 'pattern-key-code';
    keyCode.textContent = active.key;
    dom.activePatternInfo.append(' ', keyCode);

    const parts = [];
    if (resolved.superseded && requested) {
        parts.push(` (resolved from superseded ${formatPatternName(requested)}).`);
    } else {
        parts.push('.');
    }
    if (active.key === DEFAULT_PATTERN_KEY) {
        parts.push(' Uses the 3-10y reference row recommended by FAO Table 5 for older children, adolescents and adults.');
    } else if (active.key === 'who2007.>18y' || active.key === 'fao2013.t3.>18y') {
        parts.push(' Scoring an adult against >18y gives a higher score than FAO Table 5 recommends (older children, adolescents and adults).');
    }
    if (resolved.correctionNote) {
        parts.push(` ${resolved.correctionNote}`);
    }
    dom.activePatternInfo.appendChild(document.createTextNode(parts.join('')));
}

function setIoStatus(message, hasWarning = false) {
    dom.ioStatus.hidden = !message;
    dom.ioStatus.textContent = message || '';
    dom.ioStatus.classList.toggle('has-warning', Boolean(message && hasWarning));
}

function unitSelectValue(entry) {
    return entry.unit === 'portion' ? `portion:${entry.portionIndex}` : entry.unit;
}

function renderDayList() {
    dom.dayListContainer.replaceChildren();
    if (state.dayList.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'day-empty';
        empty.textContent = 'No foods added yet. Use the search box above to add foods from USDA SR Legacy.';
        dom.dayListContainer.appendChild(empty);
        return;
    }

    const frag = document.createDocumentFragment();
    for (const entry of state.dayList) {
        const row = document.createElement('div');
        row.className = 'day-entry';
        row.dataset.entryId = String(entry.id);
        row.dataset.fdcId = String(entry.food.fdcId);

        const titleWrap = document.createElement('div');
        titleWrap.className = 'day-entry-title';
        const nameEl = document.createElement('div');
        nameEl.className = 'day-entry-name';
        nameEl.textContent = entry.food.description;
        const subEl = document.createElement('div');
        subEl.className = 'day-entry-sub';
        const protStr = entry.food.protein === null ? 'no data' : `${entry.food.protein} g/100 g`;
        subEl.textContent = `FDC ${entry.food.fdcId} | protein: ${protStr}`;
        titleWrap.append(nameEl, subEl);

        const amountInput = document.createElement('input');
        amountInput.type = 'number';
        amountInput.min = '0';
        amountInput.step = 'any';
        amountInput.inputMode = 'decimal';
        amountInput.value = entry.amountRaw;
        amountInput.dataset.role = 'amount';
        amountInput.setAttribute('aria-label', `Amount for ${entry.food.description}`);

        const unitSelect = document.createElement('select');
        unitSelect.dataset.role = 'unit';
        unitSelect.setAttribute('aria-label', `Unit for ${entry.food.description}`);
        for (const [val, text] of [['g', 'g (grams)'], ['oz', 'oz (ounces)'], ['lb', 'lb (pounds)']]) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = text;
            unitSelect.appendChild(opt);
        }
        for (let p = 0; p < entry.food.portions.length; p += 1) {
            const portion = entry.food.portions[p];
            const opt = document.createElement('option');
            opt.value = `portion:${p}`;
            opt.textContent = `${portion.amount} ${portion.measure} (${portion.grams} g)`;
            unitSelect.appendChild(opt);
        }
        unitSelect.value = unitSelectValue(entry);

        const gramsEl = document.createElement('span');
        gramsEl.className = 'day-entry-grams';
        gramsEl.dataset.role = 'grams';
        gramsEl.textContent = entry.error
            ? 'invalid'
            : `${normalizeAmount(entry.food, entry.amount, entry.unit, entry.portionIndex).toFixed(1)} g`;

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'day-entry-remove';
        removeBtn.dataset.role = 'remove';
        removeBtn.textContent = 'Remove';
        removeBtn.setAttribute('aria-label', `Remove ${entry.food.description}`);

        row.append(titleWrap, amountInput, unitSelect, gramsEl, removeBtn);
        if (entry.error) {
            const errP = document.createElement('p');
            errP.className = 'day-entry-error';
            errP.textContent = entry.error;
            row.appendChild(errP);
        }
        frag.appendChild(row);
    }
    dom.dayListContainer.appendChild(frag);
}

function getValidDayList() {
    return state.dayList
        .filter((entry) => !entry.error)
        .map((entry) => ({
            food: entry.food,
            amount: entry.amount,
            unit: entry.unit,
            portionIndex: entry.portionIndex,
        }));
}

function computeScoreIfComplete(totals, patternKey) {
    if (totals.foods.length === 0) return { scored: null, scoreError: null };
    if (totals.totalProtein === null || totals.totalProtein <= 0) {
        return { scored: null, scoreError: 'Cannot score: day protein is 0 g or missing.' };
    }
    const profile = toScoringProfile(perGramProtein(totals));
    const missingKeys = ENGINE_SCORED_AA.filter((k) => profile[k] === null || profile[k] === undefined);
    if (missingKeys.length > 0) {
        return { scored: null, scoreError: `Cannot score: no data for ${missingKeys.join(', ')}.` };
    }
    return { scored: scoreProtein(profile, patternKey), scoreError: null };
}

function renderAll() {
    renderPatternBanner();

    let weightKg = null;
    try {
        weightKg = normalizeBodyWeightKg(state.bodyWeight, state.bodyWeightUnit);
        dom.settingsError.hidden = true;
        dom.settingsError.textContent = '';
    } catch (err) {
        dom.settingsError.hidden = false;
        dom.settingsError.textContent = err.message;
    }

    const validDay = getValidDayList();
    const totals = aggregate(validDay);
    lastTotals = totals;

    const { scored, scoreError } = computeScoreIfComplete(totals, state.patternKey);
    const reqResult = weightKg !== null ? requirements(weightKg, state.ageGroup, 'fao2013') : null;
    const resolvedPattern = resolvePattern(state.patternKey);
    const patternRecord = SCORING_PATTERNS[resolvedPattern.patternKey];

    renderSummary({
        cardsEl: dom.summaryCards,
        reqMetaEl: dom.requirementsMeta,
        reqTableEl: dom.requirementsTable,
        totals,
        scored,
        scoreError,
        reqResult,
        patternRecord,
    });

    const needsBodyWeight = state.basis === 'perKg' || state.basis === 'perLb';
    let basisView = null;
    if (needsBodyWeight && weightKg === null) {
        dom.activeUnitReadout.textContent = 'Enter a valid positive body weight to view per-body-weight tables.';
        dom.wholeDayTable.replaceChildren();
        dom.perFoodTable.replaceChildren();
        dom.perFoodNote.textContent = 'Enter a valid positive body weight to view per-food body-weight figures.';
    } else {
        basisView = computeDisplayBasis(totals, state.basis, state.massUnit, state.bodyWeight, state.bodyWeightUnit);
        dom.activeUnitReadout.textContent = `Showing whole-day table, per-food table, and CSV export in: ${basisView.unitLabel}.`;
        renderWholeDayTable(dom.wholeDayTable, totals, basisView);
        renderPerFoodTable(
            dom.perFoodTable,
            dom.perFoodNote,
            validDay,
            totals,
            state.basis,
            state.massUnit,
            state.bodyWeight,
            state.bodyWeightUnit
        );
    }
    lastBasisView = basisView;

    renderWhereFromTable(dom.whereFromTable, totals);
    lastOtherResult = (csvTablesData && validDay.length > 0)
        ? otherCompounds(validDay, csvTablesData.otherCompoundRows, {
            tissueClasses: csvTablesData.tissueClasses,
            joinRows: csvTablesData.joinRows,
        })
        : null;

    renderOtherCompounds(dom.otherCompoundsContent, validDay, lastOtherResult, csvTablesError);
    renderSources(dom.sourcesContent, csvTablesData);
    dom.exportCsvBtn.disabled = !lastBasisView;
}

function addFoodToDay(food, groupIndex) {
    state.dayList.push({
        id: state.nextEntryId++,
        food,
        groupIndex,
        amount: 100,
        amountRaw: '100',
        unit: 'g',
        portionIndex: null,
        error: null,
    });
    setIoStatus('');
    renderDayList();
    renderAll();
    combinerView.onDayOrSettingsChanged({ structureChanged: true });
    ensureOtherCompoundTables();
}

function updateEntryFromRow(rowEl) {
    const id = Number(rowEl.dataset.entryId);
    const entry = state.dayList.find((item) => item.id === id);
    if (!entry) return;

    const amountInput = rowEl.querySelector('[data-role="amount"]');
    const unitSelect = rowEl.querySelector('[data-role="unit"]');
    const gramsEl = rowEl.querySelector('[data-role="grams"]');

    entry.amountRaw = amountInput.value;
    const rawVal = amountInput.value.trim();
    const parsedAmount = rawVal === '' ? NaN : Number(rawVal);

    const unitVal = unitSelect.value;
    const isPortion = unitVal.startsWith('portion:');
    entry.unit = isPortion ? 'portion' : unitVal;
    entry.portionIndex = isPortion ? Number(unitVal.slice('portion:'.length)) : null;

    let existingErr = rowEl.querySelector('.day-entry-error');
    try {
        const grams = normalizeAmount(entry.food, parsedAmount, entry.unit, entry.portionIndex);
        entry.amount = parsedAmount;
        entry.error = null;
        gramsEl.textContent = `${grams.toFixed(1)} g`;
        if (existingErr) existingErr.remove();
    } catch (err) {
        entry.error = err.message;
        gramsEl.textContent = 'invalid';
        if (!existingErr) {
            existingErr = document.createElement('p');
            existingErr.className = 'day-entry-error';
            rowEl.appendChild(existingErr);
        }
        existingErr.textContent = err.message;
    }
    renderAll();
    combinerView.onDayOrSettingsChanged({ structureChanged: false });
}

function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const searchView = createSearchView({
    searchInput: dom.foodSearchInput,
    groupSelect: dom.foodGroupFilter,
    clearBtn: dom.clearSearchBtn,
    statusEl: dom.searchStatus,
    resultsEl: dom.searchResults,
    onSelectFood: addFoodToDay,
});

function applyCombinerSuggestion(updates) {
    for (const { entryId, grams } of updates) {
        const entry = state.dayList.find((item) => item.id === entryId);
        if (!entry) continue;
        entry.amount = grams;
        entry.amountRaw = String(grams);
        entry.unit = 'g';
        entry.portionIndex = null;
        entry.error = null;
    }
    renderDayList();
    renderAll();
    combinerView.onDayOrSettingsChanged({ structureChanged: false });
}

const combinerView = createCombinerView({
    modeSelect: dom.combinerModeSelect,
    runBtn: dom.runCombinerBtn,
    resetBoundsBtn: dom.resetCombinerBoundsBtn,
    boundsListEl: dom.combinerBoundsList,
    statusEl: dom.combinerStatus,
    resultsEl: dom.combinerResultsContent,
    getState: () => state,
    onApplySuggestion: applyCombinerSuggestion,
});

function applyImportedSettings(s) {
    if (!s || typeof s !== 'object') return;
    if (typeof s.bodyWeight === 'number' && Number.isFinite(s.bodyWeight) && s.bodyWeight > 0) {
        state.bodyWeight = s.bodyWeight;
        state.bodyWeightRaw = String(s.bodyWeight);
        dom.bodyWeightInput.value = state.bodyWeightRaw;
    }
    if (s.bodyWeightUnit === 'kg' || s.bodyWeightUnit === 'lb') {
        state.bodyWeightUnit = s.bodyWeightUnit;
        dom.bodyWeightUnitSelect.value = s.bodyWeightUnit;
    }
    if (REQUIREMENT_AGE_GROUPS.includes(s.ageGroup)) {
        state.ageGroup = s.ageGroup;
        dom.ageGroupSelect.value = s.ageGroup;
    }
    if (typeof s.patternKey === 'string' && Object.prototype.hasOwnProperty.call(SCORING_PATTERNS, s.patternKey)) {
        state.patternKey = s.patternKey;
        dom.patternSelect.value = s.patternKey;
    }
    if (typeof s.basis === 'string' && Object.prototype.hasOwnProperty.call(BASIS_DEFAULT_MASS, s.basis)) {
        state.basis = s.basis;
        dom.basisSelect.value = s.basis;
    }
    if (s.massUnit === 'g' || s.massUnit === 'mg') {
        state.massUnit = s.massUnit;
        dom.massUnitSelect.value = s.massUnit;
    }
}

// Restores a day list from JSON text and reports any unresolved entries visibly.
async function importDayJson(text) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (err) {
        setIoStatus(`Could not parse JSON file: ${err.message}`, true);
        return { loaded: 0, unresolved: [{ reason: 'invalid JSON' }] };
    }
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.dayList)) {
        setIoStatus('Invalid day JSON: expected an object with a dayList array.', true);
        return { loaded: 0, unresolved: [{ reason: 'missing dayList array' }] };
    }

    applyImportedSettings(parsed.settings);
    const resolvedEntries = [];
    const unresolved = [];

    for (let i = 0; i < parsed.dayList.length; i += 1) {
        const item = parsed.dayList[i];
        if (!item || typeof item !== 'object') {
            unresolved.push({ index: i, fdcId: null, reason: 'entry is not an object' });
            continue;
        }
        const loaded = await searchView.loadFoodByFdcId(item.fdcId);
        if (!loaded) {
            unresolved.push({
                index: i,
                fdcId: item.fdcId,
                description: item.description || '',
                reason: `unknown fdcId ${item.fdcId}`,
            });
            continue;
        }
        try {
            normalizeAmount(loaded.food, item.amount, item.unit, item.portionIndex);
        } catch (err) {
            unresolved.push({
                index: i,
                fdcId: item.fdcId,
                description: loaded.food.description,
                reason: err.message,
            });
            continue;
        }
        resolvedEntries.push({
            id: state.nextEntryId++,
            food: loaded.food,
            groupIndex: loaded.groupIndex,
            amount: item.amount,
            amountRaw: String(item.amount),
            unit: item.unit,
            portionIndex: item.unit === 'portion' ? item.portionIndex : null,
            error: null,
        });
    }

    state.dayList = resolvedEntries;
    renderDayList();
    renderAll();
    combinerView.onDayOrSettingsChanged({ structureChanged: true });
    if (resolvedEntries.length > 0) await ensureOtherCompoundTables();

    if (unresolved.length > 0) {
        const details = unresolved.map((u) => `entry ${u.index + 1} (${u.reason})`).join('; ');
        setIoStatus(
            `Loaded ${resolvedEntries.length} food${resolvedEntries.length === 1 ? '' : 's'}. Could not resolve ${unresolved.length} entr${unresolved.length === 1 ? 'y' : 'ies'}: ${details}.`,
            true
        );
    } else {
        setIoStatus(`Loaded ${resolvedEntries.length} food${resolvedEntries.length === 1 ? '' : 's'} from JSON.`, false);
    }
    return { loaded: resolvedEntries.length, unresolved };
}

function wireEvents() {
    dom.bodyWeightInput.addEventListener('input', () => {
        state.bodyWeightRaw = dom.bodyWeightInput.value;
        const raw = dom.bodyWeightInput.value.trim();
        state.bodyWeight = raw === '' ? NaN : Number(raw);
        renderAll();
        combinerView.onDayOrSettingsChanged({ structureChanged: false });
    });
    dom.bodyWeightUnitSelect.addEventListener('change', () => {
        state.bodyWeightUnit = dom.bodyWeightUnitSelect.value;
        renderAll();
        combinerView.onDayOrSettingsChanged({ structureChanged: false });
    });
    dom.ageGroupSelect.addEventListener('change', () => {
        state.ageGroup = dom.ageGroupSelect.value;
        state.patternKey = AGE_GROUP_DEFAULT_PATTERN[state.ageGroup] || DEFAULT_PATTERN_KEY;
        dom.patternSelect.value = state.patternKey;
        renderAll();
        combinerView.onDayOrSettingsChanged({ structureChanged: false });
    });
    dom.patternSelect.addEventListener('change', () => {
        state.patternKey = dom.patternSelect.value;
        renderAll();
        combinerView.onDayOrSettingsChanged({ structureChanged: false });
    });
    dom.basisSelect.addEventListener('change', () => {
        state.basis = dom.basisSelect.value;
        state.massUnit = BASIS_DEFAULT_MASS[state.basis] || 'g';
        dom.massUnitSelect.value = state.massUnit;
        renderAll();
    });
    dom.massUnitSelect.addEventListener('change', () => {
        state.massUnit = dom.massUnitSelect.value;
        renderAll();
    });

    const onDayRowEdit = (event) => {
        const row = event.target.closest('.day-entry');
        if (row) updateEntryFromRow(row);
    };
    dom.dayListContainer.addEventListener('input', onDayRowEdit);
    dom.dayListContainer.addEventListener('change', onDayRowEdit);
    dom.dayListContainer.addEventListener('click', (event) => {
        const removeBtn = event.target.closest('button[data-role="remove"]');
        if (!removeBtn) return;
        const row = removeBtn.closest('.day-entry');
        if (!row) return;
        const id = Number(row.dataset.entryId);
        state.dayList = state.dayList.filter((item) => item.id !== id);
        renderDayList();
        renderAll();
        combinerView.onDayOrSettingsChanged({ structureChanged: true });
    });

    dom.clearDayBtn.addEventListener('click', () => {
        state.dayList = [];
        setIoStatus('');
        renderDayList();
        renderAll();
        combinerView.onDayOrSettingsChanged({ structureChanged: true });
    });
    dom.exportCsvBtn.addEventListener('click', () => {
        if (!lastTotals || !lastBasisView) return;
        triggerDownload('amino-acid-day.csv', buildWholeDayCsv(lastTotals, lastBasisView), 'text/csv;charset=utf-8');
        setIoStatus(`Exported whole day table as CSV (${lastBasisView.unitLabel}).`, false);
    });
    dom.exportJsonBtn.addEventListener('click', () => {
        triggerDownload('amino-acid-day.json', buildDayListJson(state), 'application/json;charset=utf-8');
        setIoStatus(`Exported day list (${state.dayList.length} food${state.dayList.length === 1 ? '' : 's'}) as JSON.`, false);
    });
    dom.importJsonBtn.addEventListener('click', () => {
        dom.importJsonInput.click();
    });
    dom.importJsonInput.addEventListener('change', async () => {
        const file = dom.importJsonInput.files && dom.importJsonInput.files[0];
        if (!file) return;
        const text = await file.text();
        dom.importJsonInput.value = '';
        await importDayJson(text);
    });

    dom.otherCompoundsFold.addEventListener('toggle', () => {
        if (dom.otherCompoundsFold.open) ensureOtherCompoundTables();
    });
    dom.sourcesFold.addEventListener('toggle', () => {
        if (dom.sourcesFold.open) ensureOtherCompoundTables();
    });
}

populateSettingsControls();
wireEvents();
renderDayList();
renderAll();

const AminoAcidLabPage = Object.freeze({
    getState: () => ({
        bodyWeight: state.bodyWeight,
        bodyWeightUnit: state.bodyWeightUnit,
        ageGroup: state.ageGroup,
        patternKey: state.patternKey,
        basis: state.basis,
        massUnit: state.massUnit,
        dayList: state.dayList.map((e) => ({
            fdcId: e.food.fdcId,
            description: e.food.description,
            amount: e.amount,
            unit: e.unit,
            portionIndex: e.portionIndex,
        })),
    }),
    getTotals: () => lastTotals,
    getBasisView: () => lastBasisView,
    getOtherCompounds: () => lastOtherResult,
    getExportCsv: () => (lastTotals && lastBasisView ? buildWholeDayCsv(lastTotals, lastBasisView) : ''),
    getExportJson: () => buildDayListJson(state),
    importDayJson,
    getLoadedGroupSlugs: () => searchView.getLoadedGroupSlugs(),
    ensureOtherCompoundTables,
    getCombinerResult: () => combinerView.getLastResult(),
});

if (typeof window !== 'undefined') {
    window.AminoAcidLabPage = AminoAcidLabPage;
}

export default AminoAcidLabPage;
