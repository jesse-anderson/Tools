// City water presets: Chicago and Oak Park as a starting water, and no more.
// Every other constituent, other years and the history are on the water site.

import { $, el, fillSelect } from './mw-dom.js';
import { TAP_PRESETS, TAP_FILES } from './mw-taps.js';

const FIELDS = { Ca: 'tapCa', Mg: 'tapMg', Na: 'tapNa', K: 'tapK', Cl: 'tapCl', SO4: 'tapSO4' };
export const WATER_SITE = 'https://water.jesse-anderson.net/';

const link = (href, text) => el('a', { href, rel: 'noopener', target: '_blank', text });

function sourceLinks(p) {
    const out = [];
    p.src.forEach((s, i) => {
        const f = TAP_FILES[s.file];
        if (i) out.push('; ');
        out.push(link(f.url, f.title), `, page${s.pages.length > 1 ? 's' : ''} ${s.pages.join(', ')}`);
    });
    return out;
}

function setFields(p) {
    for (const [ion, id] of Object.entries(FIELDS)) $(id).value = String(p.mgL[ion]);
    $('tapAlk').value = String(p.alkCaCO3);
    $('tapPH').value = String(p.pH);
    $('tapPHTemp').value = String(p.pHTempC);
}

export function initTapView(onChange) {
    fillSelect($('tapPreset'), [{ value: '', label: 'None, I will type my own' },
        ...TAP_PRESETS.map((p) => ({ value: p.id, label: `${p.name}, ${p.year}` }))], '');
    const note = $('tapPresetNote');
    $('tapPreset').addEventListener('change', () => {
        const p = TAP_PRESETS.find((x) => x.id === $('tapPreset').value);
        if (!p) {
            note.replaceChildren();
        } else {
            setFields(p);
            note.replaceChildren(
                `${p.note} pH is read at the mean water temperature of the ${p.samples} samples. Edit any field. From `,
                ...sourceLinks(p),
                '. Every other constituent, other years and the full history are at ',
                link(WATER_SITE, 'water.jesse-anderson.net'),
                '.',
            );
        }
        onChange();
    });
}
