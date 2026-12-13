// Lists of nodes and relationships, made into a graph. Pure.
// A table is { name, rows: [[...]], typed }. Cells from a text file are text;
// cells from a workbook keep their kind, and typed is true.

export const BIG = Object.freeze({ nodes: 20000, edges: 50000, text: 1000, columns: 60, keys: 60 });

/** Rows of a comma, semicolon or tab separated file, with quotes as in RFC 4180. */
export function parseCsv(text) {
    const s = text.replace(/^\uFEFF/, '');
    const mark = separator(s);
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    let was = false;   // The cell was quoted, so an empty one is empty text on purpose.
    const endCell = () => { row.push(was ? cell : cell.trim()); cell = ''; was = false; };
    const endRow = () => { endCell(); if (row.length > 1 || row[0] !== '') rows.push(row); row = []; };
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quoted) {
            if (c !== '"') cell += c;
            else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
        } else if (c === '"' && cell.trim() === '' && !was) { cell = ''; quoted = was = true; }
        else if (c === mark) endCell();
        else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; endRow(); }
        else if (!was || c.trim()) cell += c;
    }
    if (cell !== '' || was || row.length) endRow();
    return { rows, separator: mark, unclosed: quoted };
}

/** The mark that splits the first lines most evenly. */
function separator(s) {
    const lines = s.slice(0, 20000).split(/\r\n|\n|\r/).filter(Boolean).slice(0, 10).map((l) => l.replace(/"(?:[^"]|"")*"/g, ''));
    let best = [',', 0];
    for (const mark of ['\t', ';', ',', '|']) {
        const counts = lines.map((l) => l.split(mark).length - 1);
        const low = Math.min(...counts);
        if (counts.length && low > best[1]) best = [mark, low];
    }
    return best[0];
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const isNumber = (s) => NUMBER.test(s) && (s.includes('.') || Number.isSafeInteger(Number(s)));
const isTruth = (s) => /^(?:true|false)$/i.test(s);

/**
 * How to read each column of a text table. A column becomes numbers, or true
 * and false, only if every value in it is one.
 */
export function columnReaders(table, width) {
    return Array.from({ length: width }, (_, c) => {
        if (table.typed) return (v) => v;
        const seen = table.rows.map((r) => r[c] ?? '').filter((v) => v !== '');
        if (seen.length && seen.every(isNumber)) return (v) => (v === '' ? null : v.includes('.') && Number.isInteger(Number(v)) ? { float: Number(v) } : Number(v));
        if (seen.length && seen.every(isTruth)) return (v) => (v === '' ? null : /^true$/i.test(v));
        return (v) => (v === '' ? null : v);
    });
}

const tidy = (h) => String(h ?? '').trim();
/** Column names, made up where they are missing or repeated. */
export function headers(table, hasNames) {
    const width = Math.min(Math.max(0, ...table.rows.slice(0, 1000).map((r) => r.length)), BIG.columns);
    const used = new Set();
    return Array.from({ length: width }, (_, c) => {
        const base = (hasNames && tidy(table.rows[0]?.[c]).slice(0, 40)) || `column ${c + 1}`;
        let name = base;
        for (let k = 2; used.has(name); k++) name = `${base} ${k}`;
        used.add(name);
        return name;
    });
}

const FROM = /^(?:from|source|src|start|parent|caller|:?start_id)(?:[ _-]?(?:id|node|name))?$/i;
const TO = /^(?:to|target|dst|dest|destination|end|child|callee|:?end_id)(?:[ _-]?(?:id|node|name))?$/i;
const TYPE = /^(?:type|relationship|relation|rel|kind|:type)$/i;
const LABEL = /^(?:label|labels|type|kind|category|:label)$/i;
const ID = /^(?:id|key|code|:?id|.*[ _]id)$/i;

/** A first guess at what a table is: { role: 'edges' | 'nodes', ...columns }. */
export function guess(table, hasNames) {
    const names = headers(table, hasNames);
    const find = (re) => names.findIndex((n) => re.test(n));
    const [from, to] = [find(FROM), find(TO)];
    const word = table.name.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9]+/g, ' ').trim();
    if (from >= 0 && to >= 0) return { role: 'edges', from, to, type: find(TYPE), typeName: 'LINKS' };
    if (!hasNames || names.length === 2) return { role: 'edges', from: 0, to: Math.min(1, names.length - 1), type: -1, typeName: 'LINKS' };
    const single = word.replace(/ies$/i, 'y').replace(/([^s])s$/i, '$1');
    return { role: 'nodes', id: Math.max(find(ID), 0), label: find(LABEL), labelName: single ? single[0].toUpperCase() + single.slice(1) : 'Node' };
}

/**
 * plans: one per table, { table, hasNames, role, ... } as guess gives, with
 * role 'skip' to leave one out. Returns { graph, notes }.
 */
export function buildGraph(plans) {
    const nodes = [];
    const edges = [];
    const ids = new Map();
    const tally = { repeats: 0, unknown: 0, blank: 0, cut: 0, nodesOver: 0, edgesOver: 0 };
    const idOf = (v) => (v === null || v === undefined || v === '' ? null : typeof v === 'object' ? `${v.float}` : String(v).trim());
    const value = (v) => { if (typeof v === 'string' && v.length > BIG.text) { tally.cut++; return v.slice(0, BIG.text); } return v; };
    const body = (p) => {
        const names = headers(p.table, p.hasNames);
        const rows = p.hasNames ? p.table.rows.slice(1) : p.table.rows;
        const read = columnReaders({ ...p.table, rows }, names.length);
        return { names, rows: rows.map((r) => names.map((_, c) => read[c](r[c] ?? (p.table.typed ? null : '')))) };
    };
    const props = (names, row, skip) => Object.fromEntries(names.flatMap((n, c) => (skip.includes(c) || row[c] === null || row[c] === undefined ? [] : [[n, value(row[c])]])));

    for (const p of plans.filter((x) => x.role === 'nodes')) {
        const { names, rows } = body(p);
        for (const row of rows) {
            const id = idOf(row[p.id]);
            if (id === null) { tally.blank++; continue; }
            if (ids.has(id)) { tally.repeats++; continue; }
            if (nodes.length >= BIG.nodes) { tally.nodesOver++; continue; }
            const label = p.label >= 0 ? idOf(row[p.label]) : null;
            ids.set(id, nodes.length);
            nodes.push({ label: (label ?? p.labelName).slice(0, 40) || 'Node', props: props(names, row, p.label >= 0 ? [p.label] : []) });
        }
    }
    const listed = nodes.length > 0;
    for (const p of plans.filter((x) => x.role === 'edges')) {
        const { names, rows } = body(p);
        for (const row of rows) {
            const ends = [idOf(row[p.from]), idOf(row[p.to])];
            if (ends.includes(null)) { tally.blank++; continue; }
            if (edges.length >= BIG.edges) { tally.edgesOver++; continue; }
            const fresh = [...new Set(ends)].filter((id) => !ids.has(id));
            if (nodes.length + fresh.length > BIG.nodes) { tally.nodesOver += fresh.length; tally.edgesOver++; continue; }
            for (const id of fresh) {
                if (listed) tally.unknown++;
                ids.set(id, nodes.length);
                nodes.push({ label: listed ? 'Unlisted' : 'Node', props: { name: value(id) } });
            }
            const type = p.type >= 0 ? idOf(row[p.type]) : null;
            edges.push({ from: ids.get(ends[0]), to: ids.get(ends[1]), type: (type ?? p.typeName).slice(0, 40) || 'LINKS', props: props(names, row, [p.from, p.to, p.type]) });
        }
    }
    return { graph: { nodes, edges }, notes: notes(tally) };
}

const n = (x, one, many = `${one}s`) => `${x.toLocaleString('en-US')} ${x === 1 ? one : many}`;
function notes(t) {
    return [
        t.repeats && `${n(t.repeats, 'row')} repeated an id that was already used. The first row was kept.`,
        t.unknown && `${n(t.unknown, 'end')} of relationships named an id that is not in your list of nodes. They were added with the label Unlisted.`,
        t.blank && `${n(t.blank, 'row')} had an empty id and ${t.blank === 1 ? 'was' : 'were'} left out.`,
        t.cut && `${n(t.cut, 'text')} longer than ${BIG.text.toLocaleString('en-US')} characters ${t.cut === 1 ? 'was' : 'were'} cut.`,
        t.nodesOver && `A graph here holds ${BIG.nodes.toLocaleString('en-US')} nodes, so ${n(t.nodesOver, 'was', 'were')} left out.`,
        t.edgesOver && `${n(t.edgesOver, 'relationship')} did not fit and ${t.edgesOver === 1 ? 'was' : 'were'} left out.`
    ].filter(Boolean);
}
