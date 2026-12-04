// Writes a PHREEQC input file for a recipe, for use with phreeqc.dat from the
// release named in mw-thermo.js. Citrate, brucite and portlandite are not in
// phreeqc.dat, so the file defines them with the constants the tool uses.

import { SPECIES, PHASES, PHREEQC_RELEASE } from './mw-thermo.js';

const DECK_ELEMENTS = [
    ['Na', 'Na'], ['K', 'K'], ['Ca', 'Ca'], ['Mg', 'Mg'], ['Cl', 'Cl'],
    ['SO4', 'S(6)'], ['C', 'C(4)'], ['Cit', 'Citrate'], ['An', 'Org'],
];

function organicAnionBlock() {
    return [
        'SOLUTION_MASTER_SPECIES',
        '    Org  Org-  0  1  1',
        'SOLUTION_SPECIES',
        '    Org- = Org-',
        '        log_k 0',
    ];
}

function fmt(v) {
    return Number(v).toPrecision(10).replace(/\.?0+(e|$)/, '$1');
}

function citrateBlock() {
    const lines = [
        'SOLUTION_MASTER_SPECIES',
        '    Citrate  Citrate-3  0  189.102  189.102',
        'SOLUTION_SPECIES',
        '    Citrate-3 = Citrate-3',
        '        log_k 0',
    ];
    for (const sp of SPECIES.filter((s) => s.comp.Cit)) {
        const left = [];
        for (const [c, n] of Object.entries(sp.comp)) {
            const name = c === 'Cit' ? 'Citrate-3' : { Ca: 'Ca+2', Mg: 'Mg+2', Na: 'Na+', K: 'K+' }[c];
            left.push(n > 1 ? `${n} ${name}` : name);
        }
        if (sp.h) left.push(sp.h > 1 ? `${sp.h} H+` : 'H+');
        lines.push(`    ${left.join(' + ')} = ${sp.name}`);
        lines.push(`        log_k ${sp.logk}`);
        lines.push(`        delta_h ${sp.dh} kJ`);
    }
    return lines;
}

function extraPhases() {
    const lines = ['PHASES'];
    for (const ph of PHASES.filter((p) => p.source === 'wateq4f.dat')) {
        const cation = ph.comp.Mg ? 'Mg' : 'Ca';
        lines.push(`    ${ph.name}`);
        lines.push(`        ${cation}(OH)2 + 2 H+ = ${cation}+2 + 2 H2O`);
        lines.push(`        log_k ${ph.logk}`);
        lines.push(`        delta_h ${fmt(ph.dh)} kJ`);
    }
    return lines;
}

/**
 * totals: mol per kg water by component. mode: 'sealed' | 'open'.
 * logP: log10 CO2 partial pressure for 'open'. title: free text comment.
 */
export function phreeqcDeck({ totals, tempC = 25, mode = 'sealed', logP = null, title = '' }) {
    const lines = [
        `# Mineral Water Tuner check file. Run with PHREEQC ${PHREEQC_RELEASE} and its phreeqc.dat.`,
    ];
    if (title) lines.push(`# ${title.replace(/[\r\n]+/g, ' ')}`);
    lines.push('TITLE Mineral Water Tuner recipe');
    if (totals.Cit > 0) lines.push(...citrateBlock());
    if (totals.An > 0) lines.push(...organicAnionBlock());
    lines.push(...extraPhases());
    lines.push('SOLUTION 1', `    temp ${fmt(tempC)}`, '    pH 7 charge', '    units mol/kgw');
    for (const [c, el] of DECK_ELEMENTS) {
        if (totals[c] > 0) lines.push(`    ${el} ${fmt(totals[c])}`);
    }
    if (mode === 'open') {
        lines.push('EQUILIBRIUM_PHASES 1', `    CO2(g) ${fmt(logP)} 10`);
    }
    lines.push(
        'SELECTED_OUTPUT 1',
        '    -file mwt_selected.tsv',
        '    -reset false',
        '    -temperature true',
        '    -pH true',
        '    -ionic_strength true',
        '    -alkalinity true',
        '    -activities H2O',
        `    -saturation_indices ${PHASES.map((p) => p.name).join(' ')} CO2(g)`,
        `    -molalities ${['H+', 'Na+', 'K+', 'Ca+2', 'Mg+2', 'Cl-', 'SO4-2', 'CO3-2', ...SPECIES.map((s) => s.name)]
            .filter((n) => totals.Cit > 0 || !n.includes('Citrate')).join(' ')}`,
        'END',
    );
    return lines.join('\n') + '\n';
}
