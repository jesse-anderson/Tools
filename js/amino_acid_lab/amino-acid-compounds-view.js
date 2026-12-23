// Other-compounds fold, Sources fold, and RFC-4180 CSV parser for Amino Acid Lab.
//
// Labels every matched non-protein compound figure as an extrapolation from its
// named source, shows basisNote verbatim for basis_differs rows, and builds the
// Sources fold directly from loaded engine metadata and vendored CSV tables.

import {
    SCORING_PATTERNS,
    REQUIREMENTS,
    ADULT_SULFUR_SPLIT,
} from './amino-acid-engine.js';

import { TOTAL_FOODS, FOOD_GROUPS, DERIVATION_CODES } from './amino-acid-foods.js';

const COMPOUND_LABELS = Object.freeze({
    crude_protein: 'Crude protein (source reference, not added to USDA protein)',
    taurine: 'Taurine',
    carnosine: 'Carnosine',
    anserine: 'Anserine',
    creatine: 'Creatine',
    hydroxyproline: 'Hydroxyproline',
    beta_alanine: 'Beta-alanine',
    glycine: 'Glycine',
    coenzyme_q10: 'Coenzyme Q10',
    creatinine: 'Creatinine',
});

function makeEl(tag, className = '', text = null) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== null) el.textContent = text;
    return el;
}

// RFC-4180 CSV parser for vendored data/amino_acid_lab/*.csv tables.
export function parseCsvObjects(text) {
    const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i += 1) {
        const ch = cleaned[i];
        if (inQuotes) {
            if (ch === '"' && cleaned[i + 1] === '"') {
                field += '"';
                i += 1;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                field += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ',') {
            row.push(field);
            field = '';
        } else if (ch === '\r' || ch === '\n') {
            if (ch === '\r' && cleaned[i + 1] === '\n') i += 1;
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
        } else {
            field += ch;
        }
    }
    if (field.length > 0 || row.length > 0) {
        row.push(field);
        rows.push(row);
    }
    if (rows.length === 0) return [];
    const headers = rows[0];
    const out = [];
    for (let r = 1; r < rows.length; r += 1) {
        const cells = rows[r];
        if (cells.length === 1 && cells[0] === '') continue;
        const obj = {};
        for (let c = 0; c < headers.length; c += 1) {
            obj[headers[c]] = cells[c] !== undefined ? cells[c] : '';
        }
        out.push(obj);
    }
    return out;
}

async function fetchCsvText(relPath) {
    const response = await fetch(relPath);
    if (!response.ok) throw new Error(`HTTP ${response.status} loading ${relPath}`);
    return response.text();
}

// Fetches and parses the vendored other-compounds and tissue-class CSV tables.
export async function loadOtherCompoundTables(baseUrl = '../data/amino_acid_lab') {
    const [otherText, tissueText, joinText, factorText, reqText] = await Promise.all([
        fetchCsvText(`${baseUrl}/other_compounds.csv`),
        fetchCsvText(`${baseUrl}/tissue_classes.csv`),
        fetchCsvText(`${baseUrl}/other_compound_join.csv`),
        fetchCsvText(`${baseUrl}/other_compound_factors.csv`),
        fetchCsvText(`${baseUrl}/other_compound_requirements.csv`),
    ]);
    return {
        otherCompoundRows: parseCsvObjects(otherText),
        tissueClasses: parseCsvObjects(tissueText),
        joinRows: parseCsvObjects(joinText),
        factorRows: parseCsvObjects(factorText),
        requirementRows: parseCsvObjects(reqText),
    };
}

// Renders the folded Other compounds panel, labeling every matched value as an
// extrapolation from its named source and showing basisNote verbatim when basis_differs.
export function renderOtherCompounds(containerEl, dayList, otherResult, loadError) {
    containerEl.replaceChildren();
    containerEl.appendChild(makeEl(
        'p',
        'info-banner',
        'Every figure below is an extrapolation from a named published source applied to this food by tissue, species, and state. None of these compounds were measured on the USDA SR Legacy foods on this page, and sources are never averaged or mixed into protein totals.'
    ));

    if (loadError) {
        containerEl.appendChild(makeEl('p', 'status-error', `Could not load other-compounds tables: ${loadError}`));
        return;
    }
    if (dayList.length === 0) {
        containerEl.appendChild(makeEl('p', 'field-note', 'Add foods to see extrapolated non-protein compound figures.'));
        return;
    }
    if (!otherResult) {
        containerEl.appendChild(makeEl('p', 'field-note', 'Loading vendored other-compounds and tissue tables...'));
        return;
    }

    for (const comp of Object.values(otherResult.compounds)) {
        const block = makeEl('div', 'compound-block');
        block.dataset.compound = comp.compound;
        block.appendChild(makeEl('h3', '', COMPOUND_LABELS[comp.compound] || comp.compound));
        const basesText = comp.bases.length > 0 ? ` Bases present: ${comp.bases.join(', ')}.` : '';
        block.appendChild(makeEl(
            'p',
            'compound-coverage',
            `Covered: ${comp.coveredGrams.toFixed(1)} g, no data: ${comp.missingGrams.toFixed(1)} g, extrapolated: ${comp.extrapolatedGrams.toFixed(1)} g, basis differs: ${comp.basisDiffersGrams.toFixed(1)} g.${basesText}`
        ));

        const table = makeEl('table', 'data-table');
        table.setAttribute('aria-label', `${COMPOUND_LABELS[comp.compound] || comp.compound} extrapolations`);
        const thead = document.createElement('thead');
        const hRow = document.createElement('tr');
        hRow.append(
            makeEl('th', '', 'Food in day'),
            makeEl('th', '', 'Source and extrapolation'),
            makeEl('th', 'num', 'Published value'),
            makeEl('th', 'num', 'Day amount (fresh mg)')
        );
        thead.appendChild(hRow);

        const entriesByFoodIndex = new Map();
        for (const src of Object.values(comp.sources)) {
            for (const match of src.entries) {
                if (!entriesByFoodIndex.has(match.index)) entriesByFoodIndex.set(match.index, []);
                entriesByFoodIndex.get(match.index).push({ sourceKey: src.sourceKey, match });
            }
        }

        const tbody = document.createElement('tbody');
        for (let i = 0; i < dayList.length; i += 1) {
            const food = dayList[i].food;
            const matches = entriesByFoodIndex.get(i) || [];
            if (matches.length === 0) {
                const tr = document.createElement('tr');
                tr.dataset.fdcId = String(food.fdcId);
                tr.append(
                    makeEl('td', '', food.description),
                    makeEl('td', 'cell-nodata', 'no data for this food'),
                    makeEl('td', 'num cell-nodata', 'no data'),
                    makeEl('td', 'num cell-nodata', 'no data')
                );
                tbody.appendChild(tr);
                continue;
            }

            for (const { sourceKey, match } of matches) {
                const tr = document.createElement('tr');
                tr.dataset.fdcId = String(food.fdcId);
                tr.dataset.sourceKey = sourceKey;

                const srcTd = document.createElement('td');
                const rowSpec = [match.rowFood, match.rowDetail, match.rowState].filter(Boolean).join(', ');
                srcTd.append(
                    makeEl('span', 'compound-source-tag', sourceKey),
                    makeEl('span', 'extrapolation-note', `Extrapolated from ${sourceKey} (${rowSpec}) applied to this food.`)
                );
                if (match.note) {
                    srcTd.appendChild(makeEl('span', 'extrapolation-note', `Source note: ${match.note}.`));
                }
                if (match.extrapolatedFrom && match.extrapolatedFrom.basis === 'basis_differs' && match.extrapolatedFrom.basisNote) {
                    srcTd.appendChild(makeEl('span', 'basis-differs-note', match.extrapolatedFrom.basisNote));
                }

                let pubText = 'no data';
                let pubClass = 'num cell-nodata';
                if (match.finding === 'below_detection') {
                    pubText = `not detected (${match.unit}, ${match.basis})`;
                    pubClass = 'num';
                } else if (match.finding === 'measured_zero') {
                    pubText = `0 ${match.unit} (${match.basis}, measured absence)`;
                    pubClass = 'num cell-zero';
                } else if (match.value !== null) {
                    pubText = `${match.value} ${match.unit} (${match.basis})`;
                    pubClass = 'num';
                }

                let dayAmtText = 'no data';
                let dayAmtClass = 'num cell-nodata';
                if (match.dayAmountMg !== null) {
                    dayAmtText = match.dayAmountMg === 0 ? '0' : match.dayAmountMg.toFixed(2);
                    dayAmtClass = match.dayAmountMg === 0 ? 'num cell-zero' : 'num';
                } else if (match.conversionNeeded === 'moisture') {
                    dayAmtText = 'dry basis (not converted)';
                    dayAmtClass = 'num';
                } else if (match.conversionNeeded === 'density') {
                    dayAmtText = 'per 100 ml (not converted)';
                    dayAmtClass = 'num';
                } else if (match.finding === 'below_detection') {
                    dayAmtText = 'below detection';
                    dayAmtClass = 'num';
                }

                tr.append(
                    makeEl('td', '', food.description),
                    srcTd,
                    makeEl('td', pubClass, pubText),
                    makeEl('td', dayAmtClass, dayAmtText)
                );
                tbody.appendChild(tr);
            }
        }

        table.append(thead, tbody);
        const scroll = makeEl('div', 'table-scroll');
        scroll.appendChild(table);
        block.appendChild(scroll);
        containerEl.appendChild(block);
    }
}

// Renders the folded Sources list directly from loaded modules and vendored CSVs.
export function renderSources(containerEl, csvData) {
    containerEl.replaceChildren();
    const list = makeEl('ul', 'source-list');
    const addItem = (fileLabel, detail) => {
        const li = document.createElement('li');
        li.append(makeEl('code', '', fileLabel), document.createTextNode(`: ${detail}`));
        list.appendChild(li);
    };

    const patternSources = [...new Set(Object.values(SCORING_PATTERNS).map((p) => p.source))];
    addItem(
        'js/amino_acid_lab/amino-acid-engine.js',
        `Scoring patterns (${Object.keys(SCORING_PATTERNS).length} keys) and requirements (${Object.keys(REQUIREMENTS).join(', ')}) from ${patternSources.join('; ')}; adult sulfur split from ${ADULT_SULFUR_SPLIT.source}.`
    );
    addItem(
        'data/amino_acid_lab/foods.csv & portions.csv',
        `${TOTAL_FOODS} USDA SR Legacy foods across ${FOOD_GROUPS.length} food groups, with ${Object.keys(DERIVATION_CODES).length} derivation codes from data/amino_acid_lab/derivation_codes.csv.`
    );

    if (csvData && csvData.otherCompoundRows) {
        const bySource = new Map();
        for (const r of csvData.otherCompoundRows) {
            if (!bySource.has(r.source_key)) {
                bySource.set(r.source_key, { count: 0, bases: new Set(), units: new Set() });
            }
            const info = bySource.get(r.source_key);
            info.count += 1;
            if (r.basis) info.bases.add(r.basis);
            if (r.unit) info.units.add(r.unit);
        }
        const sourceSummary = [...bySource.entries()]
            .map(([key, info]) => `${key} (${info.count} rows, ${[...info.units].join('/')} ${[...info.bases].join('/')})`)
            .join('; ');
        addItem(
            'data/amino_acid_lab/other_compounds.csv',
            `${csvData.otherCompoundRows.length} rows across source keys: ${sourceSummary}.`
        );
        addItem(
            'data/amino_acid_lab/tissue_classes.csv & other_compound_join.csv',
            `${csvData.tissueClasses.length} tissue classification rows and ${csvData.joinRows.length} join rules governing automatic extrapolation.`
        );
        if (csvData.factorRows) {
            const factorSources = [...new Set(csvData.factorRows.map((r) => r.source_key))];
            addItem(
                'data/amino_acid_lab/other_compound_factors.csv',
                `${csvData.factorRows.length} cooking retention and yield rows (source keys: ${factorSources.join(', ')}; not applied automatically on this page).`
            );
        }
        if (csvData.requirementRows) {
            const reqSources = [...new Set(csvData.requirementRows.map((r) => r.source_key))];
            addItem(
                'data/amino_acid_lab/other_compound_requirements.csv',
                `${csvData.requirementRows.length} author-estimated reference rows (source keys: ${reqSources.join(', ')}; not WHO or FAO requirements).`
            );
        }
    } else {
        addItem(
            'data/amino_acid_lab/other_compounds.csv',
            'Vendored other-compounds, tissue-class, and join tables load on demand when foods are added or this fold opens.'
        );
    }
    containerEl.appendChild(list);
}
