// Table renderers, summary views, and CSV/JSON builders for Amino Acid Lab.
//
// Displays values computed by amino-acid-day.js and amino-acid-engine.js without
// duplicating their arithmetic and distinguishes null ("no data") from measured 0.

import { SCORED_AMINO_ACIDS as ENGINE_SCORED_AA } from './amino-acid-engine.js';

import {
    AMINO_ACIDS,
    SCORED_AMINO_ACIDS,
    ENGINE_AMINO_KEYS,
    aggregate,
    sulfurAndAromatic,
    perGramProtein,
    perKgBodyWeight,
    perLbBodyWeight,
    per1000Kcal,
    per100gFood,
} from './amino-acid-day.js';

const AMINO_LABELS = Object.freeze({
    tryptophan: 'Tryptophan',
    threonine: 'Threonine',
    isoleucine: 'Isoleucine',
    leucine: 'Leucine',
    lysine: 'Lysine',
    methionine: 'Methionine',
    cystine: 'Cystine',
    phenylalanine: 'Phenylalanine',
    tyrosine: 'Tyrosine',
    valine: 'Valine',
    histidine: 'Histidine',
    arginine: 'Arginine',
    alanine: 'Alanine',
    aspartic_acid: 'Aspartic acid',
    glutamic_acid: 'Glutamic acid',
    glycine: 'Glycine',
    proline: 'Proline',
    serine: 'Serine',
    hydroxyproline: 'Hydroxyproline',
});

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

const ENGINE_KEY_TO_DAY_NAME = Object.freeze({
    His: 'histidine',
    Ile: 'isoleucine',
    Leu: 'leucine',
    Lys: 'lysine',
    Thr: 'threonine',
    Trp: 'tryptophan',
    Val: 'valine',
});

export const BASIS_DEFAULT_MASS = Object.freeze({
    perDay: 'g',
    perKg: 'mg',
    perLb: 'mg',
    perGramProtein: 'mg',
    per1000Kcal: 'g',
    per100gFood: 'g',
});

const PATTERN_AGE_LABELS = Object.freeze({
    infant: 'infant (birth to 6 months)',
    child: 'child (6 months to 3 years)',
    adult3plus: 'older children, adolescents and adults',
    '0.5y': '0.5 years',
    '1-2y': '1 to 2 years',
    '3-10y': '3 to 10 years',
    '11-14y': '11 to 14 years',
    '15-18y': '15 to 18 years',
    '>18y': 'over 18 years',
});

// Builds a reader-friendly scoring pattern label from the pattern's own source
// and ageGroup fields rather than showing its raw lookup key.
export function formatPatternName(pattern) {
    const src = pattern.source
        .replace('FAO Food and Nutrition Paper 92 (2013)', 'FAO 2013')
        .replace('WHO TRS 935 (2007)', 'WHO 2007');
    const age = PATTERN_AGE_LABELS[pattern.ageGroup] || pattern.ageGroup;
    return `${src}, ${age}`;
}

function makeEl(tag, className = '', text = null) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== null) el.textContent = text;
    return el;
}

export function formatNumeric(value, massUnit) {
    if (value === null || value === undefined) return 'no data';
    if (value === 0) return '0';
    return value.toFixed(massUnit === 'mg' ? 2 : 4);
}

function formatGrams(value, decimals = 1) {
    if (value === null || value === undefined) return 'no data';
    if (value === 0) return '0';
    return value.toFixed(decimals);
}

// Calls the matching amino-acid-day.js basis function and applies only the exact
// 1000x g/mg toggle when massUnit differs from the function's native mass unit.
export function computeDisplayBasis(totals, basis, massUnit, bodyWeight, bodyWeightUnit) {
    const scale = (val, factor) => (val === null || val === undefined ? null : val * factor);
    let rawAmino = {};
    let rawSaa = null;
    let rawAaa = null;
    let nativeMass = 'g';
    let suffix = '/day';

    if (basis === 'perDay') {
        for (const aa of AMINO_ACIDS) rawAmino[aa] = totals.amino[aa].total;
        const pairs = sulfurAndAromatic(totals);
        rawSaa = pairs.SAA;
        rawAaa = pairs.AAA;
    } else if (basis === 'perKg') {
        const res = perKgBodyWeight(totals, bodyWeight, bodyWeightUnit);
        ({ amino: rawAmino, SAA: rawSaa, AAA: rawAaa } = res);
        nativeMass = 'mg';
        suffix = '/kg/day';
    } else if (basis === 'perLb') {
        const res = perLbBodyWeight(totals, bodyWeight, bodyWeightUnit);
        ({ amino: rawAmino, SAA: rawSaa, AAA: rawAaa } = res);
        nativeMass = 'mg';
        suffix = '/lb/day';
    } else if (basis === 'perGramProtein') {
        const res = perGramProtein(totals);
        ({ amino: rawAmino, SAA: rawSaa, AAA: rawAaa } = res);
        nativeMass = 'mg';
        suffix = '/g protein';
    } else if (basis === 'per1000Kcal') {
        const res = per1000Kcal(totals);
        ({ amino: rawAmino, SAA: rawSaa, AAA: rawAaa } = res);
        suffix = '/1000 kcal';
    } else {
        const res = per100gFood(totals);
        ({ amino: rawAmino, SAA: rawSaa, AAA: rawAaa } = res);
        suffix = '/100 g food';
    }

    let factor = 1;
    if (nativeMass === 'g' && massUnit === 'mg') factor = 1000;
    if (nativeMass === 'mg' && massUnit === 'g') factor = 0.001;

    const amino = {};
    for (const aa of AMINO_ACIDS) {
        amino[aa] = scale(rawAmino[aa], factor);
    }
    return {
        basis,
        massUnit,
        unitLabel: `${massUnit}${suffix}`,
        amino,
        SAA: scale(rawSaa, factor),
        AAA: scale(rawAaa, factor),
    };
}

function makeValueCell(value, massUnit) {
    const td = document.createElement('td');
    if (value === null || value === undefined) {
        td.textContent = 'no data';
        td.className = 'num cell-nodata';
        td.dataset.valueState = 'null';
    } else if (value === 0) {
        td.textContent = '0';
        td.className = 'num cell-zero';
        td.dataset.valueState = 'zero';
    } else {
        td.textContent = formatNumeric(value, massUnit);
        td.className = 'num';
        td.dataset.valueState = 'value';
    }
    return td;
}

function addSummaryCard(parent, id, label, value, sub) {
    const card = makeEl('div', 'summary-card');
    card.dataset.card = id;
    card.append(
        makeEl('div', 'summary-card-label', label),
        makeEl('div', 'summary-card-value', value),
        makeEl('div', 'summary-card-sub', sub)
    );
    parent.appendChild(card);
}

// Renders the always-visible summary cards and per-amino-acid requirement table.
export function renderSummary({
    cardsEl,
    reqMetaEl,
    reqTableEl,
    totals,
    scored,
    scoreError,
    reqResult,
    patternRecord,
}) {
    cardsEl.replaceChildren();
    const hasFoods = totals.foods.length > 0;

    let maxMissingScored = 0;
    const missingScoredNames = [];
    for (const aa of SCORED_AMINO_ACIDS) {
        const m = totals.amino[aa].missing;
        if (m > maxMissingScored) maxMissingScored = m;
        if (m > 0) missingScoredNames.push(AMINO_LABELS[aa]);
    }

    const protText = totals.totalProtein === null ? 'no data' : `${totals.totalProtein.toFixed(2)} g`;
    const protSub = !hasFoods
        ? 'No foods in day list.'
        : (totals.protein.missing > 0
            ? `${totals.protein.missing.toFixed(1)} g food missing protein`
            : `${totals.protein.covered.toFixed(1)} g of ${totals.totalGrams.toFixed(1)} g covered`);
    addSummaryCard(cardsEl, 'protein', 'Total protein', protText, protSub);

    const enerText = totals.totalEnergy === null ? 'no data' : `${totals.totalEnergy.toFixed(1)} kcal`;
    const enerSub = !hasFoods
        ? 'No foods in day list.'
        : (totals.energy.missing > 0
            ? `${totals.energy.missing.toFixed(1)} g food missing energy`
            : `${totals.energy.covered.toFixed(1)} g of ${totals.totalGrams.toFixed(1)} g covered`);
    addSummaryCard(cardsEl, 'energy', 'Total energy', enerText, enerSub);

    const patternName = formatPatternName(patternRecord);
    let scoreText = 'no data';
    let scoreSub = `Add foods to score against ${patternName}.`;
    if (hasFoods && scored) {
        const pct = (scored.score * 100).toFixed(2);
        const limLabel = ENGINE_KEY_LABELS[scored.limiting] || scored.limiting;
        const tiedNote = scored.tied.length > 1 ? ` Tied: ${scored.tied.join(', ')}.` : '';
        const covNote = maxMissingScored > 0
            ? ` ${maxMissingScored.toFixed(1)} g of food lacks at least one scored amino acid.`
            : '';
        if (scored.score >= 1) {
            scoreText = `${pct}%`;
            scoreSub = `No limiting amino acid: every scored amino acid meets the pattern; lowest ratio ${limLabel}.${tiedNote} Pattern: ${patternName}.${covNote}`;
        } else {
            scoreText = `${pct}% (${scored.limiting})`;
            scoreSub = `Limiting: ${limLabel}.${tiedNote} Pattern: ${patternName}.${covNote}`;
        }
    } else if (hasFoods && scoreError) {
        scoreText = 'Cannot score';
        scoreSub = scoreError;
    }
    addSummaryCard(cardsEl, 'score', 'Raw amino acid score', scoreText, scoreSub);

    const weightSub = !hasFoods
        ? 'No foods in day list.'
        : (maxMissingScored === 0
            ? '0.0 g missing scored amino acids.'
            : `${maxMissingScored.toFixed(1)} g missing scored amino acids (${missingScoredNames.slice(0, 3).join(', ')}${missingScoredNames.length > 3 ? ', ...' : ''}).`);
    addSummaryCard(cardsEl, 'weight', 'Total food weight', `${totals.totalGrams.toFixed(1)} g`, weightSub);

    reqTableEl.replaceChildren();
    if (!reqResult) {
        reqMetaEl.textContent = 'Enter a valid positive body weight to compare daily amino acid requirements.';
        return;
    }

    reqMetaEl.textContent = `FAO FNP 92 (2013) Table 3 daily requirements for ${reqResult.bodyWeightKg.toFixed(2)} kg, age group ${reqResult.ageGroup}.`;
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    hRow.append(
        makeEl('th', '', 'Amino acid'),
        makeEl('th', 'num', 'Day intake (mg)'),
        makeEl('th', 'num', 'Requirement (mg)'),
        makeEl('th', '', 'Status')
    );
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const pairs = sulfurAndAromatic(totals);
    for (const shortKey of ENGINE_SCORED_AA) {
        const tr = document.createElement('tr');
        tr.dataset.reqAa = shortKey;

        const intakeG = shortKey === 'SAA'
            ? pairs.SAA
            : (shortKey === 'AAA' ? pairs.AAA : totals.amino[ENGINE_KEY_TO_DAY_NAME[shortKey]].total);
        const intakeMg = intakeG === null ? null : intakeG * 1000;
        const reqMg = reqResult.mgPerDay[shortKey];

        let statusText = 'no data';
        let statusClass = 'cell-nodata';
        if (intakeMg !== null && intakeMg >= reqMg) {
            statusText = 'Met';
            statusClass = 'status-met';
        } else if (intakeMg !== null) {
            statusText = `Not met (short by ${(reqMg - intakeMg).toFixed(1)} mg)`;
            statusClass = 'status-short';
        }

        const aaCell = makeEl('td', 'req-aa-cell', ENGINE_KEY_LABELS[shortKey] || shortKey);
        const intakeCell = makeValueCell(intakeMg, 'mg');
        intakeCell.dataset.label = 'Day intake (mg)';
        const reqCell = makeEl('td', 'num', reqMg.toFixed(1));
        reqCell.dataset.label = 'Requirement (mg)';
        const statusCell = makeEl('td', `${statusClass} req-status-cell`, statusText);
        statusCell.dataset.label = 'Status';

        tr.append(aaCell, intakeCell, reqCell, statusCell);
        tbody.appendChild(tr);
    }
    reqTableEl.append(thead, tbody);
}

// Renders the folded whole-day table in the selected unit.
export function renderWholeDayTable(tableEl, totals, basisView) {
    tableEl.replaceChildren();
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    hRow.append(
        makeEl('th', '', 'Amino acid'),
        makeEl('th', 'num', `Amount (${basisView.unitLabel})`),
        makeEl('th', 'num', 'Covered food (g)'),
        makeEl('th', 'num', 'Missing food (g)')
    );
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    for (const aa of AMINO_ACIDS) {
        const tr = document.createElement('tr');
        tr.dataset.aa = aa;
        tr.append(
            makeEl('td', '', AMINO_LABELS[aa] || aa),
            makeValueCell(basisView.amino[aa], basisView.massUnit),
            makeEl('td', 'num', formatGrams(totals.amino[aa].covered)),
            makeEl('td', 'num', formatGrams(totals.amino[aa].missing))
        );
        tbody.appendChild(tr);
    }

    const pairsCov = sulfurAndAromatic(totals).coverage;
    const pairRows = [
        ['SAA', 'SAA (methionine + cystine)', basisView.SAA, pairsCov ? pairsCov.SAA : null],
        ['AAA', 'AAA (phenylalanine + tyrosine)', basisView.AAA, pairsCov ? pairsCov.AAA : null],
    ];
    for (const [key, label, value, cov] of pairRows) {
        const tr = makeEl('tr', 'pair-row');
        tr.dataset.aa = key;
        tr.append(
            makeEl('td', '', label),
            makeValueCell(value, basisView.massUnit),
            makeEl('td', 'num', cov ? formatGrams(cov.covered) : 'no data'),
            makeEl('td', 'num', cov ? formatGrams(cov.missing) : 'no data')
        );
        tbody.appendChild(tr);
    }
    tableEl.append(thead, tbody);
}

// Renders the folded per-food table with amounts, macros, and scored amino acids.
export function renderPerFoodTable(tableEl, noteEl, dayList, totals, basis, massUnit, bodyWeight, bodyWeightUnit) {
    tableEl.replaceChildren();
    if (totals.foods.length === 0) {
        noteEl.textContent = 'Add foods to see per-food rows.';
        return;
    }

    const unitSample = computeDisplayBasis(totals, basis, massUnit, bodyWeight, bodyWeightUnit);
    noteEl.textContent = `Each row shows that food's own value in ${unitSample.unitLabel} and its share (%) of the day's total.`;

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    hRow.append(
        makeEl('th', '', 'Food'),
        makeEl('th', '', 'Amount'),
        makeEl('th', 'num', 'Grams'),
        makeEl('th', 'num', 'Protein (g)'),
        makeEl('th', 'num', 'Energy (kcal)')
    );
    for (const aa of SCORED_AMINO_ACIDS) {
        hRow.appendChild(makeEl('th', 'num', `${ENGINE_AMINO_KEYS[aa]} (${unitSample.unitLabel})`));
    }
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    for (let i = 0; i < totals.foods.length; i += 1) {
        const item = totals.foods[i];
        const entry = dayList[i];
        const singleBasis = computeDisplayBasis(aggregate([entry]), basis, massUnit, bodyWeight, bodyWeightUnit);

        const tr = document.createElement('tr');
        tr.dataset.fdcId = String(item.fdcId);
        let amountLabel = `${item.amount} ${item.unit}`;
        if (item.unit === 'portion' && entry.food.portions[item.portionIndex]) {
            const p = entry.food.portions[item.portionIndex];
            amountLabel = `${item.amount} x ${p.amount} ${p.measure}`;
        }

        const protTd = makeEl(
            'td',
            item.protein === null ? 'num cell-nodata' : (item.protein === 0 ? 'num cell-zero' : 'num'),
            item.protein === null ? 'no data' : (item.protein === 0 ? '0' : item.protein.toFixed(2))
        );
        const enerTd = makeEl(
            'td',
            item.energy === null ? 'num cell-nodata' : (item.energy === 0 ? 'num cell-zero' : 'num'),
            item.energy === null ? 'no data' : (item.energy === 0 ? '0' : item.energy.toFixed(1))
        );

        tr.append(
            makeEl('td', '', item.description),
            makeEl('td', '', amountLabel),
            makeEl('td', 'num', item.grams.toFixed(1)),
            protTd,
            enerTd
        );

        for (const aa of SCORED_AMINO_ACIDS) {
            const val = singleBasis.amino[aa];
            const share = item.shares[aa];
            const td = document.createElement('td');
            if (val === null) {
                td.textContent = 'no data';
                td.className = 'num cell-nodata';
                td.dataset.valueState = 'null';
            } else {
                const shareStr = share === null ? '' : ` (${(share * 100).toFixed(0)}%)`;
                td.textContent = `${formatNumeric(val, massUnit)}${shareStr}`;
                td.className = val === 0 ? 'num cell-zero' : 'num';
                td.dataset.valueState = val === 0 ? 'zero' : 'value';
            }
            tr.appendChild(td);
        }
        tbody.appendChild(tr);
    }
    tableEl.append(thead, tbody);
}

// Renders the folded "Where it comes from" table of per-food amino acid shares.
export function renderWhereFromTable(tableEl, totals) {
    tableEl.replaceChildren();
    if (totals.foods.length === 0) return;

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    hRow.appendChild(makeEl('th', '', 'Amino acid'));
    for (const item of totals.foods) {
        hRow.appendChild(makeEl('th', 'num', item.description));
    }
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    for (const aa of AMINO_ACIDS) {
        const tr = document.createElement('tr');
        tr.dataset.whereAa = aa;
        tr.appendChild(makeEl('td', '', AMINO_LABELS[aa] || aa));
        for (const item of totals.foods) {
            const contrib = item.amino[aa];
            const share = item.shares[aa];
            const td = document.createElement('td');
            if (contrib === null) {
                td.textContent = 'no data';
                td.className = 'num cell-nodata';
                td.dataset.valueState = 'null';
            } else if (share === null) {
                td.textContent = '0 (day total is 0)';
                td.className = 'num cell-zero';
                td.dataset.valueState = 'zero';
            } else {
                td.textContent = `${(share * 100).toFixed(1)}%`;
                td.className = contrib === 0 ? 'num cell-zero' : 'num';
                td.dataset.valueState = contrib === 0 ? 'zero' : 'value';
            }
            tr.appendChild(td);
        }
        tbody.appendChild(tr);
    }
    tableEl.append(thead, tbody);
}

function csvCell(value) {
    const str = String(value);
    return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

// Builds RFC-4180 CSV of the whole-day table with the active unit in the header.
export function buildWholeDayCsv(totals, basisView) {
    const lines = [[
        'amino_acid',
        `amount (${basisView.unitLabel})`,
        'covered_food_g',
        'missing_food_g',
    ].map(csvCell).join(',')];

    for (const aa of AMINO_ACIDS) {
        const val = basisView.amino[aa];
        const formatted = val === null ? 'no data' : (val === 0 ? '0' : String(val));
        lines.push([AMINO_LABELS[aa] || aa, formatted, totals.amino[aa].covered, totals.amino[aa].missing].map(csvCell).join(','));
    }

    const pairsCov = sulfurAndAromatic(totals).coverage;
    const pairEntries = [
        ['SAA (methionine + cystine)', basisView.SAA, pairsCov ? pairsCov.SAA : null],
        ['AAA (phenylalanine + tyrosine)', basisView.AAA, pairsCov ? pairsCov.AAA : null],
    ];
    for (const [label, val, cov] of pairEntries) {
        const formatted = val === null ? 'no data' : (val === 0 ? '0' : String(val));
        lines.push([label, formatted, cov ? cov.covered : 'no data', cov ? cov.missing : 'no data'].map(csvCell).join(','));
    }
    return `${lines.join('\r\n')}\r\n`;
}

// Serializes the current day list and settings to reloadable JSON.
export function buildDayListJson(state) {
    return JSON.stringify({
        schema: 'amino-acid-lab-day-v1',
        settings: {
            bodyWeight: state.bodyWeight,
            bodyWeightUnit: state.bodyWeightUnit,
            ageGroup: state.ageGroup,
            patternKey: state.patternKey,
            basis: state.basis,
            massUnit: state.massUnit,
        },
        dayList: state.dayList.map((entry) => ({
            fdcId: entry.food.fdcId,
            description: entry.food.description,
            groupIndex: entry.groupIndex,
            amount: entry.amount,
            unit: entry.unit,
            portionIndex: entry.unit === 'portion' ? entry.portionIndex : null,
        })),
    }, null, 2);
}
