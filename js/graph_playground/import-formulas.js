// A workbook as a graph: a node for each cell that takes part in a formula, and
// REFERS_TO from a formula to each cell it reads. Pure.

import { BIG } from './import-tables.js';

export const colNumber = (letters) => [...letters.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export const colName = (n) => (n > 26 ? colName(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);

const MAX_ROW = 1048576;
const MAX_COL = 16384;
const SHEET = "(?:'((?:[^']|'')+)'|([\\p{L}_][\\p{L}\\p{N}_.]*))!";
const CELL = '\\$?([A-Z]{1,3})\\$?(\\d{1,7})';
// Text in quotes, then references from the most to the least specific, then names.
const TOKENS = new RegExp([
    '"(?:[^"]|"")*"',
    `(?:${SHEET})?${CELL}(?::${CELL})?(?![\\p{L}\\p{N}_(.])`,
    `(?:${SHEET})?\\$?([A-Z]{1,3}):\\$?([A-Z]{1,3})(?![\\p{L}\\p{N}_(.])`,
    `(?:${SHEET})?\\$?(\\d{1,7}):\\$?(\\d{1,7})(?![\\p{L}\\p{N}_(.])`,
    `(?:${SHEET})?([\\p{L}_\\\\][\\p{L}\\p{N}_.]*)(\\[|\\()?`
].join('|'), 'giu');

/**
 * What a formula reads: { ranges: [{ sheet, r1, c1, r2, c2 }], unread }. sheet is
 * null for the formula's own. names maps a lower-case defined name to the text
 * it stands for. unread counts parts that cannot be followed.
 */
export function references(formula, names = new Map(), depth = 0) {
    const ranges = [];
    let unread = 0;
    const add = (sheet, r1, c1, r2, c2) => {
        // [Book.xlsx]Sheet1 is another file.
        if (sheet?.includes('[') || sheet?.includes(':')) { unread++; return; }
        const [a, b, c, d] = [Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2)];
        if (a < 1 || c > MAX_ROW || d > MAX_COL) return;
        ranges.push({ sheet, r1: a, c1: b, r2: c, c2: d });
    };
    // Another file without quotes, as in [1]Sheet1!A1.
    const text = formula.replace(/\[\d+\][\p{L}\p{N}_.]*!\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?/giu, () => { unread++; return '0'; })
        // A table column, as in Sales[Total].
        .replace(/[\p{L}_][\p{L}\p{N}_.]*\[(?:[^[\]]|\[[^\]]*\])*\]/gu, () => { unread++; return '0'; });
    for (const m of text.matchAll(TOKENS)) {
        const sheet = (k) => (m[k] !== undefined ? m[k].replace(/''/g, "'") : m[k + 1] ?? null);
        if (m[4] !== undefined) add(sheet(1), Number(m[4]), colNumber(m[3]), Number(m[6] ?? m[4]), colNumber(m[5] ?? m[3]));
        else if (m[9] !== undefined) add(sheet(7), 1, colNumber(m[9]), MAX_ROW, colNumber(m[10]));
        else if (m[13] !== undefined) add(sheet(11), Number(m[13]), 1, Number(m[14]), MAX_COL);
        // These work out where to look while the sheet is calculated.
        else if (m[18] === '(') { if (/^(?:indirect|offset)$/i.test(m[17])) unread++; }
        else if (m[17] !== undefined) {
            if (/^(?:true|false)$/i.test(m[17])) continue;
            const meaning = m[18] === '[' ? null : names.get(m[17].toLowerCase());
            if (!meaning || depth > 5) { unread++; continue; }
            const inner = references(meaning, names, depth + 1);
            ranges.push(...inner.ranges);
            unread += inner.unread;
        }
    }
    return { ranges, unread };
}

/**
 * book is { sheets: [{ name, cells: [[row, column, value, formula], ...] }],
 * names: [[name, text], ...] }, rows and columns from 1, formula null if none.
 * withSheets adds a node for each sheet, which ties every cell on it together.
 */
export function formulaGraph(book, { withSheets = false } = {}) {
    const names = new Map(book.names.map(([k, v]) => [k.toLowerCase(), v]));
    const nodes = [];
    const edges = [];
    const tally = { formulas: 0, typed: 0, unread: 0, gone: 0, over: 0 };
    const sheets = new Map();
    for (const { name, cells } of book.sheets) {
        const at = new Map(cells.map((c) => [c[0] * (MAX_COL + 1) + c[1], c]));
        sheets.set(name.toLowerCase(), { name, cells, at, node: null });
    }
    const places = new Map();

    function sheetNode(s) {
        if (s.node === null) { s.node = nodes.length; nodes.push({ label: 'Sheet', props: { name: s.name } }); }
        return s.node;
    }
    function cellNode(s, r, c) {
        const name = `${/^[\p{L}_][\p{L}\p{N}_]*$/u.test(s.name) ? s.name : `'${s.name.replace(/'/g, "''")}'`}!${colName(c)}${r}`;
        if (places.has(name)) return places.get(name);
        if (nodes.length + 1 >= BIG.nodes) { tally.over++; return null; }
        const on = withSheets ? sheetNode(s) : null;
        const [, , value = null, formula = null] = s.at.get(r * (MAX_COL + 1) + c) ?? [];
        const beside = s.at.get(r * (MAX_COL + 1) + c - 1);
        const props = { name, sheet: s.name };
        if (beside && typeof beside[2] === 'string' && beside[3] === null && beside[2].trim()) props.holds = beside[2].trim().slice(0, 80);
        if (value !== null) props.value = typeof value === 'string' ? value.slice(0, BIG.text) : value;
        if (formula !== null) props.formula = `=${formula}`.slice(0, BIG.text);
        const id = nodes.length;
        places.set(name, id);
        nodes.push({ label: 'Cell', props });
        if (on !== null) link(id, on, 'ON_SHEET');
        return id;
    }
    function link(from, to, type) { if (edges.length >= BIG.edges) { tally.over++; return false; } edges.push({ from, to, type, props: {} }); return true; }

    for (const s of sheets.values()) for (const [r, c, , formula] of s.cells) {
        if (formula === null) { tally.typed++; continue; }
        tally.formulas++;
        const from = cellNode(s, r, c);
        if (from === null) continue;
        const { ranges, unread } = references(formula, names);
        tally.unread += unread;
        const seen = new Set();
        for (const g of ranges) {
            const target = g.sheet === null ? s : sheets.get(g.sheet.toLowerCase());
            if (!target) { tally.gone++; continue; }
            const reach = (row, col) => { const to = cellNode(target, row, col); if (to !== null && !seen.has(to)) { seen.add(to); link(from, to, 'REFERS_TO'); } };
            const area = (g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1);
            // One cell counts even if it is empty. A range reaches the cells in it that are not.
            if (area === 1) reach(g.r1, g.c1);
            else if (area <= target.cells.length) { for (let y = g.r1; y <= g.r2; y++) for (let x = g.c1; x <= g.c2; x++) if (target.at.has(y * (MAX_COL + 1) + x)) reach(y, x); }
            else for (const [y, x] of target.cells) if (y >= g.r1 && y <= g.r2 && x >= g.c1 && x <= g.c2) reach(y, x);
            if (edges.length >= BIG.edges) break;
        }
    }
    const used = nodes.filter((x) => x.label === 'Cell' && x.props.formula === undefined && x.props.value !== undefined).length;
    const say = (x) => x.toLocaleString('en-US');
    return {
        graph: { nodes, edges },
        formulas: tally.formulas,
        notes: [
            tally.typed > used && `${say(tally.typed - used)} cells that no formula reads were left out.`,
            tally.unread && `${say(tally.unread)} parts of formulas could not be followed: other files, tables, INDIRECT or OFFSET, or names this page does not resolve.`,
            tally.gone && `${say(tally.gone)} references point to a sheet that is not in the file.`,
            tally.over && `The workbook is larger than a graph here can be (${say(BIG.nodes)} nodes and ${say(BIG.edges)} relationships), so part of it was left out.`
        ].filter(Boolean)
    };
}
