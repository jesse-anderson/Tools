// Mineral Water Tuner page: reads the form, runs the recipe and engine
// modules, and writes results with textContent only.

import * as Thermo from './mw-thermo.js';
import * as Engine from './mw-engine.js';
import * as Catalog from './mw-catalog.js';
import * as Recipe from './mw-recipe.js';
import * as Limits from './mw-limits.js';
import { PROFILES } from './mw-profiles.js';
import { phreeqcDeck } from './mw-deck.js';

const { INGREDIENTS, findIngredient } = Catalog;
const $ = (id) => document.getElementById(id);

const SCA_PROFILE = {
    id: 'sca-coffee', name: 'Coffee brewing (SCA: alkalinity 40, calcium hardness 68 as CaCO3)',
    mgL: { Ca: 68 * 40.078 / 100.0869, Mg: 0, Na: 0, K: 0, Cl: 0, SO4: 0 }, alkCaCO3: 40,
};
const ALL_PROFILES = [...PROFILES, SCA_PROFILE];
const DEFAULT_MATCH = ['cacl2', 'mgso4', 'nahco3', 'khco3', 'caoh2', 'mgoh2'];

const EXAMPLES = {
    bicarb: [{ id: 'nahco3', amount: 84, unit: 'mg' }],
    coffee: [{ id: 'mgso4', amount: 120, unit: 'mg' }, { id: 'nahco3', amount: 70, unit: 'mg' }, { id: 'cacl2', amount: 80, unit: 'mg' }],
    electrolyte: [{ id: 'nacl', amount: 1275, unit: 'mg' }, { id: 'khco3', amount: 1050, unit: 'mg' }],
    sparkling: [{ id: 'cacl2', amount: 600, unit: 'mg' }, { id: 'mgso4', amount: 500, unit: 'mg' }, { id: 'nahco3', amount: 1200, unit: 'mg' }],
};

const ION_LABEL = { Ca: 'Calcium', Mg: 'Magnesium', Na: 'Sodium', K: 'Potassium', Cl: 'Chloride', SO4: 'Sulfate' };

let items = [{ id: 'nahco3', amount: 84, unit: 'mg' }];

function fmt(v, digits = 3) {
    if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a';
    if (v === 0) return '0';
    const a = Math.abs(v);
    if (a >= 1000) return Math.round(v).toLocaleString('en-US');
    if (a >= 0.01) return Number(v.toPrecision(digits)).toString();
    return v.toExponential(2);
}

function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else node.setAttribute(k, v);
    }
    for (const c of children) if (c !== null && c !== undefined) node.append(c);
    return node;
}

function table(headers, rows, caption) {
    const t = el('table');
    if (caption) t.append(el('caption', { class: 'visually-hidden', text: caption }));
    const thead = el('thead');
    const hr = el('tr');
    headers.forEach((h) => hr.append(el('th', { scope: 'col', text: h })));
    thead.append(hr);
    const tbody = el('tbody');
    for (const r of rows) {
        const tr = el('tr');
        r.forEach((c, i) => tr.append(i === 0 ? el('th', { scope: 'row', text: c }) : el('td', { text: c })));
        tbody.append(tr);
    }
    t.append(thead, tbody);
    return el('div', { class: 'table-scroll' }, t);
}

function fillSelect(select, options, value) {
    select.replaceChildren(...options.map((o) => el('option', { value: o.value, text: o.label })));
    if (value !== undefined) select.value = value;
}

// Ingredient rows
function renderItems() {
    const list = $('itemList');
    list.replaceChildren();
    items.forEach((it, i) => {
        const ing = findIngredient(it.id);
        const units = Recipe.DOSE_UNITS.filter((u) => u.grams || ing.tspGrams);
        if (!units.some((u) => u.id === it.unit)) it.unit = 'mg';
        const sel = el('select', { id: `item${i}`, 'data-i': i, 'data-field': 'id' });
        fillSelect(sel, INGREDIENTS.map((x) => ({ value: x.id, label: x.name })), it.id);
        const amt = el('input', { type: 'number', id: `amt${i}`, min: '0', step: 'any', inputmode: 'decimal', 'data-i': i, 'data-field': 'amount' });
        amt.value = String(it.amount);
        const unit = el('select', { id: `unit${i}`, 'data-i': i, 'data-field': 'unit' });
        fillSelect(unit, units.map((u) => ({ value: u.id, label: u.label })), it.unit);
        const remove = el('button', { type: 'button', class: 'tool-btn small remove', 'data-remove': i, text: 'Remove' });
        remove.setAttribute('aria-label', `Remove ingredient ${i + 1}`);
        const fs = el('fieldset', { class: 'ingredient' },
            el('legend', { text: `Ingredient ${i + 1}` }),
            el('div', { class: 'ingredient-head' },
                el('div', { class: 'input-group grow' }, el('label', { for: `item${i}`, text: 'Salt or acid' }), sel),
                remove),
            el('div', { class: 'field-grid' },
                el('div', { class: 'input-group' }, el('label', { for: `amt${i}`, text: 'Amount' }), amt),
                el('div', { class: 'input-group' }, el('label', { for: `unit${i}`, text: 'Unit' }), unit)));
        if (ing.caustic) fs.append(el('p', { class: 'hint', text: 'Caustic as a solid: keep off skin and eyes, and away from children.' }));
        if (ing.slow) fs.append(el('p', { class: 'hint', text: 'Dissolves slowly or only with CO2; the tool assumes all of it dissolved.' }));
        if (ing.tspGrams && it.unit !== 'mg' && it.unit !== 'g') {
            fs.append(el('p', { class: 'hint', text: `1 level tsp taken as ${ing.tspGrams} g (${ing.tspSource}).` }));
        }
        list.append(fs);
    });
}

function readNumber(id) {
    const v = Number($(id).value);
    return Number.isFinite(v) ? v : NaN;
}

function readRecipe() {
    const unit = Recipe.findUnit(Recipe.WATER_UNITS, $('waterUnit').value);
    const liters = readNumber('waterAmount') * unit.liters;
    const tempC = readNumber('tempC');
    const start = $('startKind').value === 'tap'
        ? { kind: 'tap', mgL: { Ca: readNumber('tapCa'), Mg: readNumber('tapMg'), Na: readNumber('tapNa'), K: readNumber('tapK'),
            Cl: readNumber('tapCl'), SO4: readNumber('tapSO4') }, alkCaCO3: readNumber('tapAlk'), pH: readNumber('tapPH') }
        : { kind: 'pure' };
    return {
        liters, tempC, start,
        co2Volumes: readNumber('co2Volumes'),
        items: items.map((it) => ({ id: it.id, grams: Recipe.gramsOf(it.id, Number(it.amount), it.unit) })),
    };
}

function phCards(r, carbonated) {
    const card = (label, value, note) => el('div', { class: 'ph-card' },
        el('p', { class: 'label', text: label }), el('p', { class: 'value', text: fmt(value, 3) }),
        note ? el('p', { class: 'hint', text: note }) : null);
    return el('div', { class: 'ph-cards' },
        card(carbonated ? 'pH, carbonated and sealed' : 'pH, sealed (just mixed)', r.sealed.pH,
            carbonated ? 'In the bottle, under its CO2.' : 'Keeps the CO2 it was made with.'),
        card(carbonated ? 'pH once flat' : 'pH, open to air', r.open.pH,
            `After trading CO2 with air at ${Recipe.ATM_CO2_PPM} ppm, which takes hours.`));
}

function resultView(recipe, r) {
    const carbonated = recipe.co2Volumes > 0;
    const out = [phCards(r, carbonated)];
    const rows = Object.keys(ION_LABEL).map((k) => [ION_LABEL[k], fmt(r.mgL[k]), fmt(r.addedMgL[k])]);
    if (r.citricMgL > 0) rows.push(['Citric acid (as added)', fmt(r.citricMgL), fmt(r.citricMgL)]);
    const left = el('div', {},
        el('h3', { text: 'Minerals, mg/L' }),
        table(['Mineral', 'In water', 'Added'], rows, 'Minerals in the finished water'),
        el('dl', { class: 'stats' },
            el('dt', { text: 'Alkalinity, sealed' }), el('dd', { text: `${fmt(r.alkalinityCaCO3.sealed)} mg/L as CaCO3` }),
            el('dt', { text: 'Alkalinity, open' }), el('dd', { text: `${fmt(r.alkalinityCaCO3.open)} mg/L as CaCO3` }),
            el('dt', { text: 'Hardness' }), el('dd', { text: `${fmt(r.hardnessCaCO3)} mg/L as CaCO3` }),
            el('dt', { text: 'Dissolved ions' }), el('dd', { text: `${fmt(r.tdsMgL)} mg/L (sum, open)` }),
            ...(r.sealed.saturationIndex.Calcite === null ? [] : [el('dt', { text: 'Calcite saturation' }),
                el('dd', { text: `${fmt(r.sealed.saturationIndex.Calcite, 2)} sealed, ${fmt(r.open.saturationIndex.Calcite, 2)} open` })])));
    const flags = el('ul', { class: 'flags' });
    const si = r.open.saturationIndex;
    if (si.Calcite !== null && si.Calcite > 0) {
        flags.append(el('li', { class: 'warn', text: `Past calcite saturation (index ${fmt(si.Calcite, 2)}): chalk may cloud the water or coat the glass, which lowers calcium and alkalinity from what is shown.` }));
    }
    if (si.Brucite !== null && si.Brucite > 0) flags.append(el('li', { class: 'warn', text: 'Past brucite saturation: magnesium hydroxide may not stay dissolved.' }));
    if (si.Gypsum !== null && si.Gypsum > 0) flags.append(el('li', { class: 'warn', text: 'Past gypsum saturation: calcium sulfate will not all dissolve.' }));
    for (const f of Recipe.tasteFlags(r)) {
        const li = el('li', { class: f.level === 'object' ? 'warn' : '' });
        const what = f.ion === 'pH' ? `pH ${fmt(f.value, 3)}` : f.ion === 'citric' ? `${fmt(f.value)} mg/L citric acid`
            : `${f.ion === 'TDS' ? 'Dissolved solids' : ION_LABEL[f.ion]} ${fmt(f.value)} mg/L`;
        li.append(`${what}: at or past ${fmt(f.mgL)} ${f.ion === 'pH' ? '' : 'mg/L '}where ${f.level === 'object' ? 'people object' : 'many people can taste it'} (${f.when}).`,
            el('span', { class: 'src', text: Limits.SOURCES[f.src] }));
        flags.append(li);
    }
    if (!flags.children.length) flags.append(el('li', { text: 'No sourced taste or saturation level is reached.' }));
    const lpd = readNumber('litersPerDay');
    const load = Recipe.dailyLoad(r, lpd);
    const loadRows = load.rows.map((x) => [ION_LABEL[x.ion], `${fmt(x.mg)} mg`, `${fmt(x.dvPercent, 2)}%`]);
    const right = el('div', {},
        el('h3', { text: 'Taste and saturation' }), flags,
        el('h3', { text: `Drinking ${fmt(lpd)} L a day` }),
        table(['Mineral', 'Per day', 'Daily Value'], loadRows, 'Daily mineral intake from this water'));
    const warn = el('ul', { class: 'flags' });
    const k = load.rows.find((x) => x.ion === 'K');
    if (k.addedMg > 0) {
        warn.append(el('li', { class: 'warn', text: `Adds ${fmt(k.addedMg)} mg potassium a day. With kidney disease, or with ACE inhibitors, ARBs, potassium-sparing diuretics or similar medicines, added potassium can cause dangerous hyperkalemia. Ask a clinician first.${load.potassiumOverOtc ? ' This is past the 975 mg a day at which OTC drug labels must carry a kidney warning (21 CFR 201.72).' : ''}` }));
    }
    const mg = load.rows.find((x) => x.ion === 'Mg');
    if (mg.overUl) warn.append(el('li', { class: 'warn', text: `Adds ${fmt(mg.addedMg)} mg magnesium a day from salts, past the 350 mg upper limit for supplemental magnesium (diarrhea).` }));
    if (load.antacid.over60) {
        warn.append(el('li', { class: 'warn', text: `${fmt(load.sodiumMeq)} mEq sodium a day: past the OTC antacid ceiling of 100 mEq for people 60 and over${load.antacid.overUnder60 ? ' and 200 mEq for everyone else' : ''}.` }));
    }
    if (warn.children.length) right.append(el('h3', { text: 'Health notes' }), warn);
    out.push(el('div', { class: 'result-grid' }, left, right));
    if (r.adjust) {
        out.push(el('p', { class: 'hint', text: `The tap report did not balance; ${fmt(r.adjust.meqPerKg, 2)} meq/L of ${r.adjust.ion === 'Na' ? 'sodium' : 'chloride'} was added to close it (${fmt(r.adjust.percent, 2)}% of the ions). Large gaps mean a figure is missing.` }));
    }
    for (const it of recipe.items) {
        const ing = findIngredient(it.id);
        if (ing.tspGrams && it.grams > 0 && it.grams < ing.tspGrams * Recipe.SMALLEST_SPOON_TSP) {
            out.push(el('p', { class: 'hint', text: `${ing.name}: ${fmt(it.grams * 1000)} mg is less than 1/8 tsp, too small to measure by spoon. Weigh it or use the concentrate below.` }));
        }
    }
    return out;
}

function workingsView(recipe, r) {
    const body = [];
    body.push(el('p', { text: `Water: ${fmt(recipe.liters)} L at ${fmt(recipe.tempC)} C weighs ${fmt(r.kg, 5)} kg (pure water density, Wagner and Pruss 2002 as in PHREEQC). Concentrations below are mol per kg of water, as PHREEQC uses.` }));
    const ingRows = recipe.items.map((it) => {
        const ing = findIngredient(it.id);
        const mol = it.grams / ing.fw;
        return [ing.formula, `${fmt(it.grams * 1000)} mg`, fmt(ing.fw, 6), fmt(mol / r.kg, 4),
            Object.entries(ing.adds).map(([c, n]) => `${n} ${c}`).join(', ')];
    });
    body.push(el('h3', { text: '1. Ingredients to moles' }),
        table(['Formula', 'Amount', 'g/mol', 'mol/kg water', 'Adds per mole'], ingRows, 'Ingredients converted to moles'));
    body.push(el('h3', { text: '2. Totals' }),
        table(['Component', 'mol/kg water'], Object.entries(r.totals).filter(([, v]) => v > 0).map(([c, v]) => [c, fmt(v, 5)]), 'Component totals'));
    const tk = recipe.tempC + 273.15;
    const kRows = Thermo.SPECIES.filter((s) => Object.keys(s.comp).every((c) => (r.totals[c] || 0) > 0))
        .map((s) => [s.name, s.via ? `${s.via.map(([b, n]) => (n > 1 ? `${n} ${b}` : b)).join(' + ')} + ...` : 'master species',
            fmt(s.logk, 5), fmt(Thermo.logKAt(s, tk), 5), s.analytic ? 'analytic' : 'enthalpy']);
    body.push(el('h3', { text: '3. Equilibrium constants' }),
        el('p', { text: 'Each species forms from the master species (Na+, K+, Ca+2, Mg+2, Cl-, SO4-2, CO3-2, Citrate-3), H+ and water, or from another species as phreeqc.dat writes it; the engine adds those log K values together. log K as written, at 25 C and at your temperature, from the file’s analytic expression or its enthalpy (van ’t Hoff).' }),
        table(['Species', 'Written from', 'log K, 25 C', `log K, ${fmt(recipe.tempC)} C`, 'Temperature from'], kRows, 'Equilibrium constants'));
    const show = (res) => {
        const names = Object.entries(res.molality).filter(([, v]) => v > 1e-9).sort((a, b) => b[1] - a[1]).slice(0, 14);
        return table(['Species', 'mol/kg', 'log gamma'], names.map(([n, v]) => [n, fmt(v, 4), fmt(res.logGamma[n], 3)]), 'Species');
    };
    body.push(el('h3', { text: '4. Solution, sealed' }),
        el('p', { text: `Debye-Huckel A ${fmt(r.sealed.A, 5)}, B ${fmt(r.sealed.B, 5)} per Angstrom; ionic strength ${fmt(r.sealed.ionicStrength, 4)} mol/kg; water activity log ${fmt(r.sealed.logActivityWater, 3)}. Charged species use log gamma = -A z² √I / (1 + a B √I) + b I with phreeqc.dat’s a and b, or the Davies form without them; neutral species use b I.` }),
        show(r.sealed),
        el('p', { text: `Mass and charge balances closed to ${fmt(r.sealed.residual, 2)} (log ratio) in ${r.sealed.iterations} Newton steps (across the activity-coefficient updates). pH = -log a(H+) = ${fmt(r.sealed.pH, 5)}.` }));
    body.push(el('h3', { text: '5. Open to air' }),
        el('p', { text: `CO2(aq) activity is held at K(CO2 gas) × ${Recipe.ATM_CO2_PPM}e-6 atm and carbon is no longer conserved. pH ${fmt(r.open.pH, 5)}, ionic strength ${fmt(r.open.ionicStrength, 4)}.` }),
        show(r.open));
    body.push(el('h3', { text: '6. Derived figures' }),
        el('ul', {},
            el('li', { text: `Alkalinity = sum of each species’ alkalinity (HCO3- 1, CO3-2 2, OH- 1, H+ -1, citrate 0) × 50.04 g/eq = ${fmt(r.alkalinityCaCO3.open)} mg/L as CaCO3 (open).` }),
            el('li', { text: `Hardness = (Ca + Mg) mol × 100.09 g/mol = ${fmt(r.hardnessCaCO3)} mg/L as CaCO3.` }),
            el('li', { text: 'Saturation index = log(ion activity product) - log K; above 0 the mineral can form.' })));
    const dl = (mode) => {
        const b = el('button', { type: 'button', class: 'tool-btn small', text: `Download PHREEQC file (${mode})` });
        b.addEventListener('click', () => {
            const deck = phreeqcDeck({ totals: r.totals, tempC: recipe.tempC, mode, logP: Math.log10(Recipe.ATM_CO2_PPM * 1e-6), title: 'Recipe from the Mineral Water Tuner' });
            const url = URL.createObjectURL(new Blob([deck], { type: 'text/plain' }));
            const a = el('a', { href: url, download: `mineral-water-${mode}.pqi` });
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
        return b;
    };
    body.push(el('h3', { text: '7. Check it yourself' }),
        el('p', { text: `Run the file in PHREEQC ${Thermo.PHREEQC_RELEASE} (USGS, free) with the phreeqc.dat that ships with it. Citrate and the hydroxide minerals are defined inside the file because phreeqc.dat lacks them.` }),
        el('div', { class: 'button-row' }, dl('sealed'), dl('open')));
    return body;
}

function targetView(recipe) {
    const box = $('phResult');
    try {
        const res = Recipe.doseForPH(recipe, $('phIngredient').value, readNumber('phTarget'), $('phMode').value);
        const ing = findIngredient($('phIngredient').value);
        if (res.status === 'already') {
            box.replaceChildren(el('p', { class: 'answer', text: `Already there: pH ${fmt(res.basePH, 3)} without it.` }));
            return;
        }
        if (res.status === 'unreachable') {
            box.replaceChildren(el('p', { class: 'answer', text: 'Out of reach' }),
                el('p', { class: 'hint', text: `Even 20 g per liter only reaches pH ${fmt(res.limitPH, 3)}. ${ing.role === 'raiser' && ing.adds.C ? 'Bicarbonate tops out near 8.3 sealed; use a carbonate, or measure open to air.' : 'Try another ingredient.'}` }));
            return;
        }
        const mgPerL = (res.grams * 1000) / recipe.liters;
        const add = el('button', { type: 'button', class: 'tool-btn small', text: 'Add to the recipe' });
        add.addEventListener('click', () => {
            items.push({ id: ing.id, amount: Number((res.grams * 1000).toPrecision(3)), unit: 'mg' });
            renderItems();
            update();
        });
        box.replaceChildren(el('p', { class: 'answer', text: `${fmt(res.grams * 1000)} mg ${ing.name.split(' (')[0].toLowerCase()}` }),
            el('p', { class: 'hint', text: `${fmt(mgPerL)} mg per liter, from pH ${fmt(res.basePH, 3)} to ${fmt(res.reachedPH, 3)} ${$('phMode').value === 'open' ? 'open to air' : 'sealed'}.` }),
            add);
    } catch (e) {
        box.replaceChildren(el('p', { class: 'error', text: e.message }));
    }
}

function matchView(recipe) {
    const box = $('matchResult');
    const ids = [...$('matchSalts').querySelectorAll('input:checked')].map((x) => x.value);
    const prof = ALL_PROFILES.find((p) => p.id === $('profileSelect').value);
    try {
        const m = Recipe.matchProfile({ ...recipe, items: recipe.items }, prof, ids);
        const used = m.items.filter((x) => x.grams > 1e-7);
        const rows = used.map((x) => [findIngredient(x.id).name, `${fmt(x.grams * 1000)} mg`]);
        const off = Object.entries(m.residualMeqPerL).filter(([, v]) => Math.abs(v) > 0.02)
            .map(([k, v]) => `${k === 'alk' ? 'alkalinity' : ION_LABEL[k].toLowerCase()} ${v > 0 ? 'over' : 'under'} by ${fmt(Math.abs(v), 2)} meq/L`);
        const apply = el('button', { type: 'button', class: 'tool-btn small', text: 'Use these amounts' });
        apply.addEventListener('click', () => {
            items = [...items, ...used.map((x) => ({ id: x.id, amount: Number((x.grams * 1000).toPrecision(3)), unit: 'mg' }))];
            renderItems();
            update();
        });
        box.replaceChildren(
            rows.length ? table(['Add', 'Amount'], rows, 'Salts that match the profile') : el('p', { text: 'Nothing to add: the water already meets or passes the target.' }),
            el('p', { class: 'hint', text: off.length ? `Closest these salts can get: ${off.join('; ')}. Calcium and magnesium as bicarbonate need hydroxides or carbonates, which take up CO2 from the air.` : 'Matches every ion to within 0.02 meq/L.' }),
            rows.length ? apply : '');
    } catch (e) {
        box.replaceChildren(el('p', { class: 'error', text: e.message }));
    }
}

function concentrateView(recipe) {
    const box = $('concResult');
    try {
        const c = Recipe.concentrate(recipe.items, recipe.liters, readNumber('bottleMl'), readNumber('doseMl'));
        if (!c.rows.length) { box.replaceChildren(el('p', { class: 'hint', text: 'Add ingredients above first.' })); return; }
        const rows = c.rows.map((r) => [r.name, `${fmt(r.grams)} g`, r.limitGrams === null ? 'does not dissolve enough' : r.dissolves ? `yes (limit ${fmt(r.limitGrams)} g)` : `no, limit ${fmt(r.limitGrams)} g`]);
        const notes = el('ul', { class: 'flags' });
        if (!c.allDissolve) notes.append(el('li', { class: 'warn', text: 'Something will not dissolve: use a bigger bottle or a larger dose, or leave that salt out of the concentrate. Limits are for each salt alone in water at 20 C.' }));
        if (c.calciumWithCarbonate) notes.append(el('li', { class: 'warn', text: 'Calcium and bicarbonate or carbonate in one bottle make chalk. Keep a separate buffer bottle (bicarbonates) and hardness bottle (calcium and magnesium salts).' }));
        notes.append(el('li', { text: `Label it: "Mineral concentrate, do not drink. ${fmt(readNumber('doseMl'))} mL per liter of water." Store it away from children.` }));
        box.replaceChildren(table(['Dissolve', 'In the bottle', 'Dissolves'], rows, 'Concentrate recipe'), notes);
    } catch (e) {
        box.replaceChildren(el('p', { class: 'error', text: e.message }));
    }
}

let timer = null;
function update() {
    clearTimeout(timer);
    timer = setTimeout(run, 120);
}

function run() {
    $('tapFields').hidden = $('startKind').value !== 'tap';
    let recipe;
    try {
        recipe = readRecipe();
        const r = Recipe.evaluate(recipe);
        $('result').replaceChildren(...resultView(recipe, r));
        $('workingsBody').replaceChildren(...workingsView(recipe, r));
    } catch (e) {
        $('result').replaceChildren(el('p', { class: 'error', text: e.message }));
        $('workingsBody').replaceChildren();
        return;
    }
    targetView(recipe);
    matchView(recipe);
    concentrateView(recipe);
}

function sources() {
    const list = [
        ['PHREEQC 3.9.0 and phreeqc.dat, minteq.v4.dat, wateq4f.dat (U.S. Geological Survey, public domain)', 'https://www.usgs.gov/software/phreeqc-version-3'],
        ['Solubilities: CRC Handbook of Chemistry and Physics, 91st ed., aqueous solubility of inorganic compounds', null],
        ['Spoon weights: USDA FoodData Central 175040 (baking soda); UC ANR (table salt)', null],
        ['Atmospheric CO2: NOAA Global Monitoring Laboratory, Mauna Loa 2025 annual mean', 'https://gml.noaa.gov/ccgg/trends/'],
        ['Carbonation volumes: UF/IFAS FS379', 'https://edis.ifas.ufl.edu/publication/FS379'],
        ...Object.values(Limits.SOURCES).map((s) => [s, null]),
        ['Generic profiles: bottlers’ published water quality reports (2025 and 2026), each figure moved 1 to 5% and charge-balanced; not any product', null],
    ];
    $('sourceList').replaceChildren(...list.map(([t, href]) => el('li', {}, href ? el('a', { href, rel: 'noopener', target: '_blank', text: t }) : t)));
}

function init() {
    fillSelect($('waterUnit'), Recipe.WATER_UNITS.map((u) => ({ value: u.id, label: u.label })), 'L');
    fillSelect($('phIngredient'), INGREDIENTS.filter((i) => i.role === 'raiser' || i.role === 'acid').map((x) => ({ value: x.id, label: x.name })), 'nahco3');
    fillSelect($('profileSelect'), ALL_PROFILES.map((p) => ({ value: p.id, label: p.name })), ALL_PROFILES[0].id);
    const checks = $('matchSalts');
    for (const ing of INGREDIENTS.filter((i) => i.role !== 'acid')) {
        const box = el('input', { type: 'checkbox', value: ing.id, id: `m_${ing.id}` });
        box.checked = DEFAULT_MATCH.includes(ing.id);
        checks.append(el('label', { for: `m_${ing.id}` }, box, ing.name));
    }
    renderItems();
    sources();
    $('itemList').addEventListener('input', (e) => {
        const i = Number(e.target.dataset.i);
        const f = e.target.dataset.field;
        if (!f) return;
        items[i][f] = e.target.value;
        if (f !== 'amount') renderItems();
        update();
    });
    $('itemList').addEventListener('click', (e) => {
        const i = e.target.dataset.remove;
        if (i === undefined) return;
        items.splice(Number(i), 1);
        renderItems();
        update();
    });
    $('addItem').addEventListener('click', () => {
        items.push({ id: 'nahco3', amount: 0, unit: 'mg' });
        renderItems();
        $(`item${items.length - 1}`).focus();
        update();
    });
    document.querySelectorAll('[data-example]').forEach((b) => b.addEventListener('click', () => {
        items = EXAMPLES[b.dataset.example].map((x) => ({ ...x }));
        $('startKind').value = 'pure';
        $('waterAmount').value = '1';
        $('waterUnit').value = 'L';
        $('co2Volumes').value = b.dataset.example === 'sparkling' ? '3' : '0';
        renderItems();
        update();
    }));
    for (const id of ['startKind', 'waterAmount', 'waterUnit', 'tempC', 'co2Volumes', 'litersPerDay', 'phIngredient', 'phTarget', 'phMode',
        'profileSelect', 'bottleMl', 'doseMl', 'tapCa', 'tapMg', 'tapNa', 'tapK', 'tapCl', 'tapSO4', 'tapAlk', 'tapPH']) {
        $(id).addEventListener('input', update);
    }
    $('matchSalts').addEventListener('change', update);
    run();
}

window.MineralWater = { Thermo, Engine, Catalog, Recipe, Limits, PROFILES, phreeqcDeck, run };
init();
