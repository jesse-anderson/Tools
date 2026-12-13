// The window for bringing in lists and workbooks.

import { $, button, count, fillSelect, make } from './dom.js';
import { formulaGraph } from './import-formulas.js';
import { buildGraph, guess, headers, parseCsv, relate } from './import-tables.js';

const MAX_BYTES = 20 * 1024 * 1024;
const WAIT = 60000;

/** Text in UTF-8, or failing that in the encoding older Excel exports use. */
async function readText(file) {
    const bytes = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { return new TextDecoder('windows-1252').decode(bytes); }
}

function readWorkbook(bytes) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./workbook-worker.js', import.meta.url));
        const stop = (act, value) => { clearTimeout(timer); worker.terminate(); act(value); };
        const timer = setTimeout(() => stop(reject, new Error('This workbook took too long to read.')), WAIT);
        worker.addEventListener('message', ({ data }) => (data.failed ? stop(reject, new Error(data.failed)) : stop(resolve, data)));
        worker.addEventListener('error', () => stop(reject, new Error('This workbook could not be read.')));
        worker.postMessage(bytes, [bytes]);
    });
}

/** Rows of a sheet from the top left of what it holds. */
function sheetRows({ cells }) {
    if (!cells.length) return [];
    const top = cells[0][0];
    const left = cells.reduce((least, c) => Math.min(least, c[1]), Infinity);
    const rows = [];
    for (const [r, c, v] of cells) (rows[r - top] ??= [])[c - left] = v;
    return Array.from(rows, (r) => Array.from(r ?? [], (v) => v ?? null)).filter((r) => r.some((v) => v !== null));
}

export function importPanel({ take, openGraphFile }) {
    let plans = [];
    let book = null;
    let name = 'Graph';
    let made = null;

    const say = (text) => { $('importProblem').textContent = text; $('importProblem').hidden = !text; };
    const addTable = (table) => { const hasNames = true; plans.push({ table, hasNames, ...guess(table, hasNames) }); };

    function reset() {
        [plans, book, made] = [[], null, null];
        $('importPaste').value = '';
        say('');
        draw();
    }

    async function addFiles(files) {
        say('');
        for (const file of files) {
            if (file.size > MAX_BYTES) { say(`${file.name} is larger than 20 MB, the most this page will open.`); continue; }
            const stem = file.name.replace(/\.[^.]*$/, '');
            try {
                if (/\.json$/i.test(file.name)) { if (await openGraphFile(await file.text())) { $('importDialog').close(); return; } say(`${file.name} is not a graph saved from this page.`); continue; }
                if (/\.(xlsx|xlsm|xlsb|xls|ods)$/i.test(file.name)) {
                    $('importState').textContent = `Reading ${file.name}.`;
                    book = await readWorkbook(await file.arrayBuffer());
                    plans = [];
                    for (const s of book.sheets) { const rows = sheetRows(s); if (rows.length) addTable({ name: s.name, rows, typed: true }); }
                    $('importAs').value = book.sheets.some((s) => s.cells.some((c) => c[3] !== null)) ? 'formulas' : 'lists';
                } else {
                    const { rows, unclosed } = parseCsv(await readText(file));
                    if (unclosed) { say(`${file.name} has a quote that is never closed, so its rows cannot be told apart.`); continue; }
                    if (!rows.length) { say(`${file.name} has no rows.`); continue; }
                    if (book) { book = null; plans = []; }
                    addTable({ name: file.name, rows, typed: false });
                }
                name = stem;
            } catch (e) { say(`${file.name}: ${e.message}`); }
        }
        draw();
    }

    function plan(p, i) {
        const names = headers(p.table, p.hasNames);
        const cols = names.map((n, c) => [c, n]);
        const pick = (label, key, options, after = '') => {
            const s = make('select', { id: `plan${i}${key}` });
            fillSelect(s, options, p[key]);
            s.addEventListener('change', () => { p[key] = key === 'role' ? s.value : Number(s.value); if (key === 'role') Object.assign(p, { roleFixed: true, fixed: false, links: [], fromList: null, toList: null, from: 0, to: Math.min(1, names.length - 1), type: -1, typeName: 'LINKS', id: 0, label: -1, labelName: 'Node', ...guess(p.table, p.hasNames), role: s.value }); if (key === 'id') p.idFixed = true; if (key === 'from' || key === 'to') p[`${key}List`] = null; draw(); });
            return make('div', {}, make('label', { className: 'gp-label', htmlFor: s.id, textContent: label }), s, after);
        };
        const typed = (label, key) => {
            const t = make('input', { type: 'text', id: `plan${i}${key}`, value: p[key], maxLength: 40 });
            t.addEventListener('change', () => { p[key] = t.value.trim() || (key === 'typeName' ? 'LINKS' : 'Node'); draw(); });
            return make('div', {}, make('label', { className: 'gp-label', htmlFor: t.id, textContent: label }), t);
        };
        const lists = plans.filter((x) => x.role === 'nodes');
        // A choice of list, kept as the plan itself so removing one moves nothing.
        const listPick = (label, id, holder, key, any) => {
            const s = make('select', { id: `plan${i}${id}` });
            fillSelect(s, [...(any ? [[-1, 'any list']] : []), ...lists.map((x, k) => [k, x.table.name])], lists.indexOf(holder[key]));
            s.addEventListener('change', () => { holder[key] = lists[Number(s.value)] ?? null; p.fixed = true; draw(); });
            return make('div', {}, make('label', { className: 'gp-label', htmlFor: s.id, textContent: label }), s);
        };
        const linkRow = (l, k) => {
            const col = make('select', { id: `plan${i}link${k}col` });
            fillSelect(col, cols.filter(([c]) => c !== p.id), l.col);
            col.addEventListener('change', () => { l.col = Number(col.value); p.fixed = true; draw(); });
            const type = make('input', { type: 'text', id: `plan${i}link${k}type`, value: l.type, maxLength: 40 });
            type.addEventListener('change', () => { l.type = type.value.trim() || 'LINKS'; p.fixed = true; draw(); });
            const away = button('Remove', () => { p.links.splice(k, 1); p.fixed = true; draw(); });
            away.setAttribute('aria-label', `Stop reading ${names[l.col]} as a relationship`);
            return make('div', { className: 'gp-fields gp-link' },
                make('div', {}, make('label', { className: 'gp-label', htmlFor: col.id, textContent: 'Column' }), col),
                listPick('Holds an id from', `link${k}to`, l, 'to'),
                make('div', {}, make('label', { className: 'gp-label', htmlFor: type.id, textContent: 'Relationship' }), type), away);
        };
        const fields = make('div', { className: 'gp-fields' }, pick('This is a list of', 'role', [['nodes', 'nodes'], ['edges', 'relationships'], ['skip', 'nothing I need']]));
        if (p.role === 'edges') {
            fields.append(pick('From', 'from', cols), pick('To', 'to', cols), pick('Type', 'type', [[-1, 'the same for all'], ...cols]));
            if (p.type < 0) fields.append(typed('Which is', 'typeName'));
            if (lists.length > 1) fields.append(listPick('From is in', 'fromList', p, 'fromList', true), listPick('To is in', 'toList', p, 'toList', true));
        } else if (p.role === 'nodes') {
            fields.append(pick('Id', 'id', cols), pick('Label', 'label', [[-1, 'the same for all'], ...cols]));
            if (p.label < 0) fields.append(typed('Which is', 'labelName'));
        }
        const links = [];
        const free = cols.filter(([c]) => c !== p.id && c !== p.label && !p.links?.some((l) => l.col === c));
        if (p.role === 'nodes') {
            links.push(...p.links.map(linkRow));
            if (free.length) links.push(button('Read a column as a relationship', () => { p.links.push({ col: free[0][0], to: lists.find((x) => x !== p) ?? p, type: 'LINKS' }); p.fixed = true; draw(); }));
        }
        const first = make('input', { type: 'checkbox', checked: p.hasNames });
        first.addEventListener('change', () => { Object.assign(p, { hasNames: first.checked, fixed: false, roleFixed: false, idFixed: false }, guess(p.table, first.checked)); draw(); });
        const away = button('Remove', () => { plans.splice(i, 1); draw(); });
        away.setAttribute('aria-label', `Remove ${p.table.name}`);
        return make('section', { className: 'gp-plan' },
            make('div', { className: 'gp-row gp-between' }, make('h3', { className: 'gp-h3', textContent: `${p.table.name}, ${count(p.table.rows.length - (p.hasNames ? 1 : 0), 'row')}` }), away),
            make('label', { className: 'gp-check' }, first, ' The first row holds the column names'), fields, ...links);
    }

    function draw() {
        const formulas = book && $('importAs').value === 'formulas';
        $('importAsBox').hidden = !book;
        $('importSheets').parentElement.hidden = !formulas;
        relate(plans);
        $('importPlans').replaceChildren(...(formulas ? [] : plans.map(plan)));
        made = null;
        if (formulas) {
            made = formulaGraph(book, { withSheets: $('importSheets').checked });
            if (!made.formulas) made = { graph: { nodes: [], edges: [] }, notes: ['This workbook has no formulas.'] };
        } else if (plans.length) made = buildGraph(plans);
        const size = made?.graph.nodes.length ?? 0;
        $('importState').textContent = made ? `${count(size, 'node')} and ${count(made.graph.edges.length, 'relationship')}.` : '';
        $('importNotes').replaceChildren(...(made?.notes ?? []).map((textContent) => make('li', { textContent })));
        $('importMake').disabled = !size;
    }

    $('importFiles').addEventListener('change', async () => { const files = [...$('importFiles').files]; $('importFiles').value = ''; await addFiles(files); });
    $('importPick').addEventListener('click', () => $('importFiles').click());
    $('importPasteAdd').addEventListener('click', () => {
        const { rows, unclosed } = parseCsv($('importPaste').value);
        if (!rows.length || unclosed) { say(unclosed ? 'A quote in that text is never closed.' : 'Paste some rows first.'); return; }
        say('');
        if (book) { book = null; plans = []; }
        addTable({ name: `Pasted ${plans.length + 1}`, rows, typed: false });
        $('importPaste').value = '';
        draw();
    });
    for (const id of ['importAs', 'importSheets']) $(id).addEventListener('change', draw);
    $('importClose').addEventListener('click', () => $('importDialog').close());
    $('importMake').addEventListener('click', () => { $('importDialog').close(); take(name, made.graph); });

    return { open() { reset(); $('importDialog').showModal(); } };
}
