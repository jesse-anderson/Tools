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

const OWN_ID = /^(?:id|key|code|:id)$/i;
const ODD = { people: 'person', children: 'child', movies: 'movie', series: 'series', species: 'species' };
const single = (w) => ODD[w.toLowerCase()] ?? w.replace(/ies$/i, 'y').replace(/(ss|x|ch|sh)es$/i, '$1').replace(/([^siu])s$/i, '$1');
const words = (s) => s.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const tableWords = (table) => { const w = words(table.name.replace(/\.(?:csv|tsv|txt)$/i, '')); return w.length ? [...w.slice(0, -1), single(w.at(-1))] : []; };
const small = (list) => list.map((w) => w.toLowerCase());
/** The words of a column that names another row: city_id gives ['city']. */
const stem = (name) => { const w = small(words(name)); return w.length > 1 && /^(?:id|key|code|fk)$/.test(w.at(-1)) ? w.slice(0, -1) : w; };
const ownId = (table, names) => {
    const exact = names.findIndex((x) => OWN_ID.test(x.trim()));
    const mine = small(tableWords(table)).join(' ');
    return exact >= 0 ? exact : names.findIndex((x) => stem(x).join(' ') === mine && small(words(x)).length > stem(x).length);
};

/** A first guess at what a table is: { role: 'edges' | 'nodes', ...columns }. */
export function guess(table, hasNames) {
    const names = headers(table, hasNames);
    const find = (re) => names.findIndex((x) => re.test(x));
    const [from, to] = [find(FROM), find(TO)];
    if (from >= 0 && to >= 0) return { role: 'edges', from, to, type: find(TYPE), typeName: 'LINKS' };
    const own = hasNames ? ownId(table, names) : -1;
    if (!hasNames || (names.length === 2 && own < 0)) return { role: 'edges', from: 0, to: Math.min(1, names.length - 1), type: -1, typeName: 'LINKS' };
    const name = tableWords(table).join(' ');
    return { role: 'nodes', id: own >= 0 ? own : Math.max(find(ID), 0), label: find(LABEL), labelName: name ? name[0].toUpperCase() + name.slice(1) : 'Node' };
}

const SELF = /^(?:manager|boss|supervisor|parent|reports to|reply to|replaces|mentor|lead)$/;
const key = (v) => (v === null || v === undefined || v === '' ? null : typeof v === 'object' ? `${v.float}` : String(v).trim() || null);
const rowsOf = (p) => (p.hasNames ? p.table.rows.slice(1) : p.table.rows);
const typeFrom = (list) => list.join('_').toUpperCase().slice(0, 40) || 'LINKS';

/**
 * Work out which columns name a row in another list, as a foreign key does.
 * Sets `links` on lists of nodes, [{ col, to, type }] with `to` another plan,
 * and `fromList` and `toList` on lists of relationships. A plan the reader has
 * set by hand (`fixed`) keeps its choices, less any list that is gone.
 */
export function relate(plans) {
    const held = new Map();
    const idsIn = (p) => { if (!held.has(p)) held.set(p, new Set(rowsOf(p).map((r) => key(r[p.id])))); return held.get(p); };
    const fits = (p, c, list) => {
        const seen = rowsOf(p).slice(0, 2000).map((r) => key(r[c])).filter((v) => v !== null);
        return seen.length > 0 && seen.filter((v) => idsIn(list).has(v)).length * 2 >= seen.length;
    };
    const lists = () => plans.filter((p) => p.role === 'nodes');
    const target = (p, name, c) => {
        const want = stem(name);
        const rank = (list) => { const is = small(tableWords(list.table)); return is.length && is.join(' ') === want.join(' ') ? 2 : is.length && is.join(' ') === want.slice(-is.length).join(' ') ? 1 : 0; };
        const named = lists().filter((x) => rank(x)).sort((a, b) => rank(b) - rank(a));
        return named.find((x) => fits(p, c, x)) ?? (p.role === 'nodes' && SELF.test(want.join(' ')) && fits(p, c, p) ? p : undefined);
    };
    for (const p of plans) {
        if (p.fixed || p.roleFixed || p.role !== 'nodes' || !p.hasNames) continue;
        // No id of its own and two columns that name rows elsewhere: a join table.
        const names = headers(p.table, true);
        if (ownId(p.table, names) >= 0) continue;
        const ends = names.map((x, c) => [c, target(p, x, c)]).filter(([, list]) => list && list !== p);
        if (ends.length === 2) Object.assign(p, { role: 'edges', from: ends[0][0], to: ends[1][0], type: names.findIndex((x) => TYPE.test(x)), typeName: typeFrom(tableWords(p.table)) });
    }
    for (const p of lists()) {
        // An id column that names a row elsewhere is not this list's own id.
        const names = p.hasNames && !p.fixed && !p.idFixed ? headers(p.table, true) : [];
        const away = (c) => { const list = target(p, names[c], c); return list && list !== p; };
        if (!names.length || ownId(p.table, names) >= 0 || !away(p.id)) continue;
        const free = names.findIndex((x, c) => c !== p.id && c !== p.label && !away(c));
        if (free >= 0) { p.id = free; held.delete(p); }
    }
    const here = (list) => (list && lists().includes(list) ? list : null);
    for (const p of plans) {
        const names = headers(p.table, p.hasNames);
        if (p.fixed) {
            if (p.links) p.links = p.links.filter((l) => here(l.to) && l.col !== p.id);
            [p.fromList, p.toList] = [here(p.fromList), here(p.toList)];
        } else if (p.role === 'nodes') {
            p.links = !p.hasNames ? [] : names.flatMap((x, c) => {
                const to = c === p.id || c === p.label ? null : target(p, x, c);
                return to ? [{ col: c, to, type: typeFrom(stem(x)) }] : [];
            });
        } else if (p.role === 'edges') [p.fromList, p.toList] = [p.from, p.to].map((c) => (p.hasNames && target(p, names[c], c)) || null);
    }
    return plans;
}

/**
 * plans: one per table, { table, hasNames, role, ... } as guess and relate
 * give, with role 'skip' to leave one out. Each list of nodes has ids of its
 * own, so two lists may both count from 1. Returns { graph, notes }.
 */
export function buildGraph(plans) {
    const nodes = [];
    const edges = [];
    const spaces = new Map();   // One map of ids for each list of nodes.
    const strangers = new Map();   // Ids that no list holds, by the list they should be in.
    const tally = { repeats: 0, unknown: 0, blank: 0, cut: 0, nodesOver: 0, edgesOver: 0, either: 0 };
    const value = (v) => { if (typeof v === 'string' && v.length > BIG.text) { tally.cut++; return v.slice(0, BIG.text); } return v; };
    const body = (p) => {
        const names = headers(p.table, p.hasNames);
        const rows = rowsOf(p);
        const read = columnReaders({ ...p.table, rows }, names.length);
        return { names, rows: rows.map((r) => names.map((_, c) => read[c](r[c] ?? (p.table.typed ? null : '')))) };
    };
    const props = (names, row, skip) => Object.fromEntries(names.flatMap((x, c) => (skip.includes(c) || row[c] === null || row[c] === undefined ? [] : [[x, value(row[c])]])));

    const links = [];
    for (const p of plans.filter((x) => x.role === 'nodes')) {
        const { names, rows } = body(p);
        const ids = new Map();
        spaces.set(p, ids);
        const out = p.links ?? [];
        const skip = [...(p.label >= 0 ? [p.label] : []), ...out.map((l) => l.col).filter((c) => c !== p.id)];
        for (const row of rows) {
            const id = key(row[p.id]);
            if (id === null) { tally.blank++; continue; }
            if (ids.has(id)) { tally.repeats++; continue; }
            if (nodes.length >= BIG.nodes) { tally.nodesOver++; continue; }
            const label = p.label >= 0 ? key(row[p.label]) : null;
            for (const l of out) { const end = key(row[l.col]); if (end !== null) links.push([nodes.length, end, l]); }
            ids.set(id, nodes.length);
            nodes.push({ label: (label ?? p.labelName).slice(0, 40) || 'Node', props: props(names, row, skip) });
        }
    }
    const listed = nodes.length > 0;
    const find = (id, list) => {
        if (spaces.has(list)) return spaces.get(list).get(id) ?? strangers.get(list)?.get(id);
        const held = [...spaces.values()].filter((ids) => ids.has(id));
        if (held.length > 1) tally.either++;
        return held.length ? held[0].get(id) : strangers.get(null)?.get(id);
    };
    /** Add a relationship, and a node for an end that no list holds. */
    const join = (ends, type, own) => {
        if (edges.length >= BIG.edges) { tally.edgesOver++; return; }
        const at = ends.map(([id, list]) => (typeof id === 'number' ? id : find(id, list)));
        const fresh = new Map(ends.flatMap(([id, list], k) => (at[k] === undefined ? [[`${plans.indexOf(list)} ${id}`, [id, list ?? null]]] : [])));
        if (nodes.length + fresh.size > BIG.nodes) { tally.nodesOver += fresh.size; tally.edgesOver++; return; }
        for (const [id, list] of fresh.values()) {
            if (listed) tally.unknown++;
            if (!strangers.has(list)) strangers.set(list, new Map());
            strangers.get(list).set(id, nodes.length);
            nodes.push({ label: listed ? 'Unlisted' : 'Node', props: { name: value(id) } });
        }
        const [from, to] = ends.map(([id, list], k) => at[k] ?? strangers.get(list ?? null).get(id));
        edges.push({ from, to, type: type.slice(0, 40) || 'LINKS', props: own });
    };
    for (const [from, end, l] of links) join([[from], [end, l.to]], l.type, {});
    for (const p of plans.filter((x) => x.role === 'edges')) {
        const { names, rows } = body(p);
        for (const row of rows) {
            const ends = [key(row[p.from]), key(row[p.to])];
            if (ends.includes(null)) { tally.blank++; continue; }
            const type = p.type >= 0 ? key(row[p.type]) : null;
            join([[ends[0], p.fromList ?? null], [ends[1], p.toList ?? null]], type ?? p.typeName, props(names, row, [p.from, p.to, p.type]));
        }
    }
    return { graph: { nodes, edges }, notes: notes(tally) };
}

const n = (x, one, many = `${one}s`) => `${x.toLocaleString('en-US')} ${x === 1 ? one : many}`;
function notes(t) {
    return [
        t.repeats && `${n(t.repeats, 'row')} repeated an id already used in the same list. The first row was kept.`,
        t.either && `${n(t.either, 'end')} of relationships named an id that more than one list holds, and the first list was used. Choose the list above to change that.`,
        t.unknown && `${n(t.unknown, 'end')} of relationships named an id that is not in the list it should be in. They were added with the label Unlisted.`,
        t.blank && `${n(t.blank, 'row')} had an empty id and ${t.blank === 1 ? 'was' : 'were'} left out.`,
        t.cut && `${n(t.cut, 'text')} longer than ${BIG.text.toLocaleString('en-US')} characters ${t.cut === 1 ? 'was' : 'were'} cut.`,
        t.nodesOver && `A graph here holds ${BIG.nodes.toLocaleString('en-US')} nodes, so ${n(t.nodesOver, 'was', 'were')} left out.`,
        t.edgesOver && `${n(t.edgesOver, 'relationship')} did not fit and ${t.edgesOver === 1 ? 'was' : 'were'} left out.`
    ].filter(Boolean);
}
