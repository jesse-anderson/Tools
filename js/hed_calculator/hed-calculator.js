// Page controller for the HED Calculator. All arithmetic is in hed-engine.js.
import * as Engine from './hed-engine.js';

const { SPECIES, UNITS, SOURCES, HUMAN_CONVENTIONS, GUIDANCE_TESTED_HUMAN_RANGE, findSpecies, findSource,
    convert, scaledKm, linearKm, formatSig, isReferenceWeightSpecies, SAFETY_FACTOR, EXPONENT } = Engine;

window.HedCalculator = Engine;

const $ = (id) => document.getElementById(id);
const unlocked = { src: false, tgt: false };
const FIELDS = ['srcSpecies', 'tgtSpecies', 'srcWeight', 'tgtWeight', 'srcKm', 'tgtKm', 'inputDose', 'doseUnit', 'mw', 'humanWeight'];
const SIDE_NAME = { src: 'Source', tgt: 'Target' };

function option(species) {
    const o = document.createElement('option');
    o.value = species.id;
    o.textContent = `${species.name} (${species.weight} kg)`;
    return o;
}

function cell(row, text) {
    const td = document.createElement('td');
    td.textContent = text;
    row.appendChild(td);
}

function rangeText(species) {
    return species.range ? `${species.range[0]} to ${species.range[1]}` : '---';
}

function convention() {
    return $('humanWeight').value === 'entered' ? 'entered' : 'guidance';
}

// Does either side carry a reference weight, so the convention changes anything?
function conventionApplies() {
    return ['src', 'tgt'].some((side) => isReferenceWeightSpecies(speciesOf(side)));
}

function populateConventions() {
    const select = $('humanWeight');
    for (const c of Object.values(HUMAN_CONVENTIONS)) {
        const o = document.createElement('option');
        o.value = c.id;
        o.textContent = c.label;
        select.appendChild(o);
    }
    select.value = HUMAN_CONVENTIONS.guidance.id;
}

function link(parent, href, text) {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = text;
    parent.appendChild(a);
    return a;
}

// Sources are rendered from SOURCES so the page cannot drift from the registry.
function populateSources() {
    const list = $('sourceList');
    for (const s of SOURCES) {
        const li = document.createElement('li');
        li.className = 'source-entry';
        const cite = document.createElement('p');
        cite.className = 'source-citation';
        cite.textContent = s.citation + ' ';
        link(cite, s.url, s.doi ? `doi:${s.doi}` : (s.pubmed ? `PubMed ${s.pubmed}` : 'Link'));
        li.appendChild(cite);

        const state = document.createElement('p');
        state.className = s.file ? 'source-state archived' : 'source-state missing';
        state.textContent = s.file
            ? `Archived locally as ${s.file}.`
            : `Not archived. ${s.notArchived}`;
        li.appendChild(state);

        const backs = document.createElement('ul');
        backs.className = 'source-backs';
        for (const b of s.backs) {
            const item = document.createElement('li');
            item.textContent = b;
            backs.appendChild(item);
        }
        li.appendChild(backs);
        list.appendChild(li);
    }
}

function populateConventionNotes() {
    const list = $('conventionNotes');
    for (const c of Object.values(HUMAN_CONVENTIONS)) {
        const li = document.createElement('li');
        const name = document.createElement('strong');
        name.textContent = `${c.label}. `;
        li.appendChild(name);
        li.appendChild(document.createTextNode(c.note + ' '));
        const src = findSource(c.source);
        link(li, src.url, src.citation.split(/[.,]/)[0]);
        list.appendChild(li);
    }
}

function populate() {
    for (const id of ['srcSpecies', 'tgtSpecies', 'calcSpecies']) {
        const select = $(id);
        for (const s of SPECIES) select.appendChild(option(s));
    }
    const common = ['human', 'mouse', 'rat', 'rabbit', 'dog', 'monkey', 'minipig'];
    const side = $('refTable').querySelector('tbody');
    for (const s of SPECIES.filter((x) => common.includes(x.id))) {
        const tr = document.createElement('tr');
        cell(tr, s.name);
        cell(tr, `${s.weight} kg`);
        cell(tr, String(s.km));
        side.appendChild(tr);
    }
    const edu = $('eduRefTable');
    for (const s of SPECIES) {
        const tr = document.createElement('tr');
        cell(tr, s.name);
        cell(tr, String(s.weight));
        cell(tr, rangeText(s));
        cell(tr, String(s.bsa));
        cell(tr, String(s.km));
        edu.appendChild(tr);
    }
}

function speciesOf(side) {
    return findSpecies($(`${side}Species`).value);
}

function weightNote(side) {
    const s = speciesOf(side);
    const note = $(`${side}WeightNote`);
    if (!isReferenceWeightSpecies(s)) {
        note.textContent = `Working range ${rangeText(s)} kg.`;
        return;
    }
    const ref = `${s.name} km is ${s.km} at the guidance's ${s.weight} kg reference.`;
    if (convention() === 'entered') {
        note.textContent = `${ref} The weight entered is scaled into km, so it changes the dose per kg.`;
    } else if (side === 'tgt') {
        note.textContent = `${ref} This weight sets only the total, not the dose per kg.`;
    } else {
        note.textContent = `${ref} This weight only converts a total dose into mg/kg.`;
    }
}

function conventionNote() {
    const c = HUMAN_CONVENTIONS[convention()];
    const box = $('conventionNote');
    box.textContent = conventionApplies()
        ? c.note
        : 'Neither side is a human or a child, so this setting changes nothing for the species chosen.';
}

function onSpeciesChange(side) {
    const s = speciesOf(side);
    // A species change always loads that species' own weight and km, locked or not.
    $(`${side}Weight`).value = s.weight;
    $(`${side}Km`).value = s.km;
    refreshNotes();
    calculate();
}

function refreshNotes() {
    for (const side of ['src', 'tgt']) weightNote(side);
    conventionNote();
    // The guidance prints the child km "for reference only", so say so whenever
    // either side is the child, not just the target.
    $('childNote').hidden = !['src', 'tgt'].some((side) => speciesOf(side).id === 'child');
}

function setLock(side, open) {
    unlocked[side] = open;
    const input = $(`${side}Km`);
    const btn = $(`${side}Lock`);
    input.readOnly = !open;
    btn.setAttribute('aria-pressed', String(open));
    btn.title = open ? 'Lock to the table value' : 'Unlock to edit';
    btn.querySelector('.shackle').setAttribute('d', open ? 'M7 11V7a5 5 0 0 1 9.9-1' : 'M7 11V7a5 5 0 0 1 10 0v4');
    $(`${side}CalcBtn`).hidden = !open;
    if (!open) input.value = speciesOf(side).km;
    calculate();
}

function fillScaledKm(side) {
    const weight = parseFloat($(`${side}Weight`).value);
    if (!(weight > 0)) return;
    $(`${side}Km`).value = Number(scaledKm(speciesOf(side), weight).toPrecision(4));
    calculate();
}

function readNumber(id) {
    const raw = $(id).value.trim();
    return raw === '' ? NaN : Number(raw);
}

function sig() {
    return parseInt($('precision').value, 10);
}

function clearErrors() {
    for (const id of FIELDS) $(id).removeAttribute('aria-invalid');
    $('formError').hidden = true;
    $('formError').textContent = '';
}

function blankResults(message) {
    for (const id of ['resNorm', 'resHED', 'resTotal']) $(id).textContent = '-';
    $('ledgerText').textContent = message;
}

function paragraph(parent, text) {
    const p = document.createElement('p');
    p.textContent = text;
    parent.appendChild(p);
    return p;
}

function rangeSentence(side, species, weight) {
    return `${SIDE_NAME[side]} weight ${weight} kg is outside the ${species.name.toLowerCase()} working range (${rangeText(species)} kg).`;
}

function showAlert(result, ws, wt) {
    const box = $('methodAlert');
    const body = $('alertText');
    body.textContent = '';
    const deviation = !result.sourceInRange || !result.targetInRange;
    $('forceStdWrapper').hidden = !deviation || result.method === 'manual';
    let level = 'alert-auto';
    let shown = false;

    if (result.method === 'manual') {
        level = 'alert-manual';
        paragraph(body, `Your own km is in use (source ${formatSig(result.kmSource, 4)}, target ${formatSig(result.kmTarget, 4)}). The standard factors and the working-range check are bypassed.`);
        shown = true;
    } else if (deviation) {
        if (!result.sourceInRange) paragraph(body, rangeSentence('src', result.source, ws));
        if (!result.targetInRange) paragraph(body, rangeSentence('tgt', result.target, wt));
        const alt = `${formatSig(result.alternative.perKg, sig())} mg/kg`;
        if (result.method === 'formula') {
            paragraph(body, `Using the guidance's formula for out-of-range weights. The standard km factor would give ${alt}.`);
        } else {
            level = 'alert-forced';
            paragraph(body, `Using the standard km factor, as you asked. The guidance's formula for this weight would give ${alt}.`);
        }
        shown = true;
    }

    // Where the guidance stopped checking its own factors. No effect on the math.
    if (result.outsideTestedHumanRange) {
        const [low, high] = GUIDANCE_TESTED_HUMAN_RANGE;
        paragraph(body, `The guidance checked human weights of ${low} to ${high} kg (Tables 4 and 5), and sets no working range for people. At ${wt} kg the per-kg figure is still the guidance's, but the total is beyond the weights it examined.`);
        shown = true;
    }

    if (result.convention === 'entered' && conventionApplies()) {
        paragraph(body, 'Human weight is being scaled into km, which departs from the guidance. Its own tables assume 60 kg.');
        shown = true;
    }

    box.className = `method-alert ${level}`;
    box.hidden = !shown;
}

function labelResults(result, wt) {
    const t = result.target;
    let name = 'Target equivalent dose';
    if (t.id === 'human') name = 'Human equivalent dose (HED)';
    else if (t.id === 'child') name = 'Child equivalent dose';
    $('resHEDLabel').textContent = result.safety ? `Starting dose (${t.id === 'human' ? 'MRSD, HED' : 'equivalent dose'} / ${SAFETY_FACTOR})` : name;
    $('resTotalLabel').textContent = `Total for ${wt} kg`;
}

function ledgerLines(result, input) {
    const n = sig();
    const lines = [];
    const unit = UNITS[input.unit];
    if (input.unit !== 'mg_kg') {
        let text = `${input.dose} ${unit.label}`;
        if (unit.molar) text += ` × ${input.mw} g/mol`;
        if (!unit.perKg) text += ` / ${input.sourceWeightKg} kg`;
        lines.push(`${text} = ${formatSig(result.mgKg, n)} mg/kg`);
    }
    let expr = result.method === 'formula'
        ? `${formatSig(result.mgKg, n)} × (${formatSig(result.formulaWeights[0], 4)} / ${formatSig(result.formulaWeights[1], 4)})^${EXPONENT}`
        : `${formatSig(result.mgKg, n)} × (${formatSig(result.kmSource, 4)} / ${formatSig(result.kmTarget, 4)})`;
    if (result.safety) expr += ` / ${SAFETY_FACTOR}`;
    lines.push(`${expr} = ${formatSig(result.perKg, n)} mg/kg`);
    lines.push(`${formatSig(result.perKg, n)} mg/kg × ${input.targetWeightKg} kg = ${formatSig(result.total, n)} mg`);
    return lines;
}

// A locked km field is display only, so keep it on the value the math uses.
// Under the entered convention a human or child km moves with the weight.
function syncLockedKm() {
    for (const side of ['src', 'tgt']) {
        if (unlocked[side]) continue;
        const weight = readNumber(`${side}Weight`);
        const s = speciesOf(side);
        const km = weight > 0 ? Engine.effectiveKm(s, weight, convention()) : s.km;
        $(`${side}Km`).value = Number(km.toPrecision(4));
    }
}

function calculate() {
    clearErrors();
    $('mwGroup').hidden = !UNITS[$('doseUnit').value].molar;
    syncLockedKm();

    const input = {
        sourceId: $('srcSpecies').value,
        targetId: $('tgtSpecies').value,
        sourceWeightKg: readNumber('srcWeight'),
        targetWeightKg: readNumber('tgtWeight'),
        dose: readNumber('inputDose'),
        unit: $('doseUnit').value,
        mw: readNumber('mw'),
        safety: $('safetyFactor').checked,
        forceStandard: $('forceStd').checked,
        humanWeight: convention(),
        sourceKm: unlocked.src ? readNumber('srcKm') : null,
        targetKm: unlocked.tgt ? readNumber('tgtKm') : null
    };

    if ($('inputDose').value.trim() === '') {
        $('methodAlert').hidden = true;
        blankResults('Enter a dose to see the calculation.');
        return null;
    }

    const result = convert(input);
    if (!result.ok) {
        $('methodAlert').hidden = true;
        $(result.error.field).setAttribute('aria-invalid', 'true');
        $('formError').textContent = result.error.message;
        $('formError').hidden = false;
        blankResults('Fix the highlighted field to see the calculation.');
        return result;
    }

    const n = sig();
    showAlert(result, input.sourceWeightKg, input.targetWeightKg);
    labelResults(result, input.targetWeightKg);
    $('resNorm').textContent = formatSig(result.mgKg, n);
    $('resHED').textContent = formatSig(result.perKg, n);
    $('resTotal').textContent = formatSig(result.total, n);

    const ledger = $('ledgerText');
    ledger.textContent = '';
    for (const line of ledgerLines(result, input)) {
        const row = document.createElement('div');
        row.className = 'ledger-row';
        row.textContent = line;
        ledger.appendChild(row);
    }
    return result;
}

function updateTheoreticalBSA() {
    const s = findSpecies($('calcSpecies').value);
    const w = readNumber('calcWeight');
    $('calcBsaInput').value = w > 0 ? formatSig(w / scaledKm(s, w), 4) : '';
}

function runKmCalc() {
    const s = findSpecies($('calcSpecies').value);
    const w = readNumber('calcWeight');
    if (!(w > 0)) return;
    const power = scaledKm(s, w);
    const linear = linearKm(s, w);
    $('calcValPower').textContent = formatSig(power, 3);
    $('calcValLinear').textContent = formatSig(linear, 3);
    const ledger = $('kmCalcLedger');
    ledger.textContent = '';
    for (const line of [
        `Scaled: ${s.km} × (${w} / ${s.weight})^${EXPONENT} = ${formatSig(power, 4)}`,
        `Linear: ${w} / ${s.bsa} = ${formatSig(linear, 4)}`
    ]) {
        const row = document.createElement('div');
        row.className = 'ledger-row';
        row.textContent = line;
        ledger.appendChild(row);
    }
    ledger.hidden = false;
    $('calcResult').hidden = false;
}

// The methodology and sources read as the record behind a printed figure, so
// they print open. A fold the reader opened themselves stays open afterward.
// The disclaimer is left alone: it prints from its own summary.
const PRINT_OPEN = '#eduFold, #kmCalcFold, #sourcesFold';

function wirePrint() {
    let opened = [];
    window.addEventListener('beforeprint', () => {
        opened = [...document.querySelectorAll(PRINT_OPEN)].filter((d) => !d.open);
        for (const d of opened) d.open = true;
    });
    window.addEventListener('afterprint', () => {
        for (const d of opened) d.open = false;
        opened = [];
    });
}

function wire() {
    wirePrint();
    $('srcSpecies').addEventListener('change', () => onSpeciesChange('src'));
    $('tgtSpecies').addEventListener('change', () => onSpeciesChange('tgt'));
    for (const id of ['srcKm', 'tgtKm', 'inputDose', 'mw']) $(id).addEventListener('input', calculate);
    for (const id of ['srcWeight', 'tgtWeight']) {
        $(id).addEventListener('input', () => { refreshNotes(); calculate(); });
    }
    for (const id of ['doseUnit', 'safetyFactor', 'forceStd', 'precision']) $(id).addEventListener('change', calculate);
    $('humanWeight').addEventListener('change', () => { refreshNotes(); calculate(); });
    for (const side of ['src', 'tgt']) {
        $(`${side}Lock`).addEventListener('click', () => setLock(side, !unlocked[side]));
        $(`${side}CalcBtn`).addEventListener('click', () => fillScaledKm(side));
    }
    $('calcSpecies').addEventListener('change', updateTheoreticalBSA);
    $('calcWeight').addEventListener('input', updateTheoreticalBSA);
    $('calcAck').addEventListener('change', () => { $('doCalcBtn').disabled = !$('calcAck').checked; });
    $('doCalcBtn').addEventListener('click', runKmCalc);
}

function init() {
    populate();
    populateConventions();
    populateConventionNotes();
    populateSources();
    wire();
    $('srcSpecies').value = 'rat';
    $('tgtSpecies').value = 'human';
    for (const side of ['src', 'tgt']) {
        const s = speciesOf(side);
        $(`${side}Weight`).value = s.weight;
        $(`${side}Km`).value = s.km;
    }
    refreshNotes();
    calculate();
    document.body.dataset.ready = 'true';
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
