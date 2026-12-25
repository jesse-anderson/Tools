// Graph Playground: the page controller. Panels for walking, searching and
// editing are in panel-*.js and reach the page through ctx.

import { createProjectStore } from '../diagram_common/projects.js';
import { downloadBlob, fileStem } from '../diagram_common/export.js';
import { $, button, count, make, onPress, propText, tabList } from './dom.js';
import { ALGO_GUIDE, buildAlgoCypher, formatOrientation, formatWeightMode, inspectWeights, parseMissingWeightEdges, pickAlgoRow, pickFarthestTarget, readAlgoSteps } from './graph-algo.js';
import { formatCutScore, scoreAlgoCut } from './graph-cut.js';
import { LIMITS, cleanState } from './graph-edit.js';
import { GraphEngine } from './graph-engine.js';
import { layout, seedLayout } from './graph-layout.js';
import { savePicture } from './graph-picture.js';
import { pickNodes, subgraph } from './graph-subset.js';
import { createPlayer } from './graph-player.js';
import { search } from './graph-search.js';
import { readSteps } from './graph-steps.js';
import { createView } from './graph-view.js';
import { literal, toCypher, ways } from './graph-walk.js';
import { formulaGraph, references } from './import-formulas.js';
import { BIG, buildGraph, guess, parseCsv, relate } from './import-tables.js';
import { algoPanel } from './panel-algo.js';
import { editPanel } from './panel-edit.js';
import { importPanel } from './panel-import.js';
import { searchPanel } from './panel-search.js';
import { walkPanel } from './panel-walk.js';
import { SAMPLES, nodeName } from './samples.js';

const MAX_EVENTS = 20000;
const MAX_ROWS = 10000;
const SHOWN_ROWS = 500;
const MAX_UNDO = 100;
const LISTED = 500;          // Rows shown of a graph's own tables.
const EDGES_PER_NODE = 3;    // Relationships drawn for each node of the drawing limit.

const projects = createProjectStore({
    storageKey: 'graphPlayground.graphs.v1',
    fileFormat: 'graph-playground-graph',
    label: 'Graph Playground',
    maxFileBytes: 2000000,
    cleanState,
    hasContent: (state) => Array.isArray(state?.graph?.nodes),
    noContentMessage: 'That file has no graph in it to open'
});

const engine = new GraphEngine();
const describe = (x) => `${x.type ?? x.label}${Object.keys(x.props ?? {}).length ? ` {${propText(x.props)}}` : ''}`;
const view = createView($('graph'), {
    name: nodeName,
    describe,
    onNode: (i) => mode.node(i),
    onEdge: (i) => mode.edge(i),
    onGround: (point) => mode.ground(point),
    onMove: moved,
    onConnect: (from, to) => mode.connect?.(from, to)
});

let store = projects.emptyStore();
let mine = null;                                   // The saved graph that is open, or null for a sample.
let loose = null;                                  // { name, about } for a graph too large to keep or edit.
let looseState = null;
let sample = SAMPLES[0];
let state = { graph: { nodes: [], edges: [] }, at: [] };
let past = [];
let future = [];
let queries = [];
let allowed = false;
let run = null;                                    // { text, result, sql, steps }
let turn = 0;                                      // Drops an answer that arrives after a newer question.

const who = (i) => nodeName(state.graph.nodes[i]);
const title = () => (loose ? loose.name : mine ? mine.name : sample.name);
const partial = () => loose !== null && state.graph.nodes.length > Number($('cap').value);

// ---------- Values ----------

function show(v) {
    if (v === null) return 'null';
    if (typeof v !== 'object') return String(v);
    if (Array.isArray(v)) return `[${v.map(show).join(', ')}]`;
    if ('node' in v) return `(${who(v.node)})`;
    if ('rel' in v) { const e = state.graph.edges[v.rel]; return `[${who(e.from)} ${e.type} ${who(e.to)}]`; }
    if ('float' in v) return Number.isInteger(v.float) ? `${v.float}.0` : String(v.float);
    return v.int;
}

function fillTable(table, columns, rows, onRow) {
    const head = make('thead', {}, make('tr', {}, ...columns.map((c) => make('th', { scope: 'col', textContent: c }))));
    const body = make('tbody', {}, ...rows.map((cells, i) => {
        const tr = make('tr', {}, ...cells.map((c) => make('td', { textContent: c, className: c === 'null' ? 'gp-null' : '' })));
        onPress(tr, () => onRow(i));
        return tr;
    }));
    table.replaceChildren(head, body);
}

// ---------- The open graph ----------

function legend() {
    const first = new Map();
    state.graph.nodes.forEach((n, i) => { if (view.drawn(i) && !first.has(n.label)) first.set(n.label, i); });
    $('legend').replaceChildren(...[...first].slice(0, 12).map(([label, i]) => {
        const drawn = $('graph').querySelector(`[data-node="${i}"]`);
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '-24 -24 48 48');
        svg.setAttribute('aria-hidden', 'true');
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.setAttribute('class', drawn.getAttribute('class'));
        g.append(drawn.querySelector('.gp-shape').cloneNode());
        svg.append(g);
        return make('span', {}, svg, label);
    }));
}

function renderLegendItem(item) {
    if (item.badge) {
        return make('span', {}, make('span', { className: 'gp-swatch-pill', textContent: item.badge }), item.label);
    }
    if (item.text) return make('span', {}, make('span', { className: 'gp-swatch-text', textContent: item.text }), item.label);
    if (item.line) {
        const line = make('span', { className: 'gp-swatch-line' });
        line.dataset.line = item.line;
        return make('span', {}, line, item.label);
    }
    const sw = make('span', { className: 'gp-swatch' });
    if (item.state && item.state !== 'plain') sw.dataset.state = item.state;
    return make('span', {}, sw, item.label);
}

/** Replace the legend with an algorithm key, or restore the node-label legend when null. */
function setLegend(spec) {
    if (!spec) { legend(); return; }
    const nodes = [];
    if (spec.kind === 'pagerank') {
        const swatches = spec.items.map((item) => {
            const s = make('span', { className: 'gp-swatch' });
            s.dataset.state = item.state;
            return s;
        });
        const scale = make('span', { className: 'gp-pr-scale' }, ...swatches);
        nodes.push(
            make('span', { textContent: `PageRank (size and shade): ${spec.min}` }),
            scale,
            make('span', { textContent: spec.max })
        );
    } else {
        // A drawing too dense for link labels gets no entry for them.
        const labeled = document.querySelector('.gp-edge[data-flow]');
        nodes.push(...spec.items.filter((item) => !item.text || labeled).map(renderLegendItem));
    }
    if (spec.orientationNote) nodes.push(renderLegendItem(spec.orientationNote));
    $('legend').replaceChildren(...nodes);
}

/** Names the query can use, as buttons that type them. */
function words() {
    const { nodes, edges } = state.graph;
    const first = (list, n) => [...new Set(list)].slice(0, n);
    const quote = (s) => (/^[A-Za-z_]\w*$/.test(s) ? s : `\`${s}\``);
    const list = [
        ...first(nodes.map((n) => `:${quote(n.label)}`), 8),
        ...first(edges.map((e) => `-[:${quote(e.type)}]->`), 8),
        ...(nodes.length ? ['count(*)'] : []),
        ...first([...nodes, ...edges].flatMap((x) => Object.keys(x.props).map((k) => `.${quote(k)}`)), 10)
    ];
    $('words').replaceChildren(...list.map((text) => button(text, () => {
        const box = $('query');
        box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end');
        box.focus();
        box.dispatchEvent(new Event('input'));
    }, '')));
}

/** Questions worth asking of a workbook, if that is what this is. */
function workbookQueries({ nodes, edges }) {
    const list = new Map();
    const reads = new Map();
    const read = new Set();
    for (const e of edges) if (e.type === 'REFERS_TO') { reads.set(e.from, (reads.get(e.from) ?? 0) + 1); read.add(e.to); }
    if (!reads.size) return list;
    // A formula that nothing else reads is a result. Take the one that reads the most.
    const [top] = [...reads].filter(([i]) => !read.has(i)).sort((a, b) => b[1] - a[1])[0] ?? [...reads][0];
    const { name } = nodes[top].props;
    if (typeof name === 'string') {
        const cell = literal(name);
        list.set(`What ${name} reads`, `MATCH (c:Cell {name: ${cell}})-[:REFERS_TO]->(input:Cell)\nRETURN input.name, input.holds, input.value, input.formula`);
        list.set(`What is behind ${name}, up to 3 steps`, `MATCH (c:Cell {name: ${cell}})-[:REFERS_TO*1..3]->(input:Cell)\nRETURN DISTINCT input.name, input.holds, input.value`);
    }
    list.set('Cells that the most formulas read', 'MATCH (f:Cell)-[:REFERS_TO]->(c:Cell)\nRETURN c.name, c.holds, count(*) AS read_by\nORDER BY read_by DESC, c.name\nLIMIT 20');
    return list;
}

/** For a graph with no starter queries of its own, one for each shape in it. */
function generalQueries({ nodes, edges }) {
    const list = workbookQueries({ nodes, edges });
    edges.forEach((e, i) => {
        const title = `${nodes[e.from].label} ${e.type} ${nodes[e.to].label}`;
        if (!list.has(title) && list.size < 5) list.set(title, toCypher({ nodes, edges }, { nodes: [e.from, e.to], edges: [i] }, false));
    });
    nodes.forEach((n, i) => { const title = `Every ${n.label}`; if (!list.has(title) && list.size < 6) list.set(title, toCypher({ nodes, edges }, { nodes: [i], edges: [] }, false)); });
    return [...list].map(([title, text]) => ({ title, text }));
}

// Small graphs lay out in a few milliseconds, so they are done at once; a larger
// one is placed roughly, then settled when the worker returns its real layout.
const quick = ({ nodes, edges }) => nodes.length <= 100 && edges.length <= 120;
let layoutToken = 0;
let layoutWorker = null;
let layoutNextId = 0;
const layoutWaiting = new Map();

function startLayoutWorker() {
    try {
        layoutWorker = new Worker(new URL('./layout-worker.js', import.meta.url), { type: 'module' });
        layoutWorker.addEventListener('message', ({ data: { id, at } }) => { const resolve = layoutWaiting.get(id); layoutWaiting.delete(id); resolve?.(at); });
        layoutWorker.addEventListener('error', () => { layoutWorker = null; for (const resolve of layoutWaiting.values()) resolve(null); layoutWaiting.clear(); });
    } catch (e) { layoutWorker = null; }
}

/** The layout off the main thread, falling back to the main thread if the worker is gone. */
function layoutAsync(graph, places = null) {
    if (!layoutWorker) startLayoutWorker();
    if (!layoutWorker) return Promise.resolve(layout(graph, places));
    const id = ++layoutNextId;
    return new Promise((resolve) => {
        layoutWaiting.set(id, resolve);
        try { layoutWorker.postMessage({ id, n: graph.nodes.length, edges: graph.edges.map((e) => [e.from, e.to]), places }); }
        catch (e) { layoutWaiting.delete(id); resolve(null); }
    }).then((at) => at ?? layout(graph, places));
}

/**
 * Lay out `graph` and hand the positions to `show`; a slow graph is shown at once
 * with a rough placement and `settle` is called with the real one when it is ready.
 * The token drops a settle whose view has since been replaced.
 */
function placeThen(graph, places, show, settle) {
    const token = ++layoutToken;
    if (quick(graph)) { show(layout(graph, places)); return; }
    show(seedLayout(graph, places));
    layoutAsync(graph, places).then((at) => { if (token === layoutToken) settle(at); });
}

/** Draw all of the graph, or the part of it around focus. */
function draw({ keep = false, focus = [] } = {}) {
    const { nodes, edges } = state.graph;
    const part = partial();
    const sizes = `${count(nodes.length, 'node')}, ${count(edges.length, 'relationship')}.`;
    const how = 'Scroll or pinch to zoom, drag the background to move around, and drag a node to pull it.';
    $('capRow').hidden = !loose;
    if (!part) {
        const placeholder = nodes.length ? '' : 'This graph is empty. Add a node in the Edit tab, or open a file.';
        const desc = () => { $('graphDesc').textContent = nodes.length ? `${sizes} ${how}` : 'This graph has nothing in it yet. Open the Edit tab to add a node, or Open a file to bring one in.'; };
        if (!loose) {
            // A sample or a graph being edited already has its positions; just draw them.
            view.show(state.graph, state.at, { keep, placeholder });
            desc();
            legend();
        } else {
            placeThen(state.graph, null,
                (at) => { state = { graph: state.graph, at }; view.show(state.graph, at, { keep, placeholder }); desc(); legend(); },
                (at) => { state = { graph: state.graph, at }; view.reposition(at); });
        }
    } else {
        const cap = Number($('cap').value);
        const ids = pickNodes(state.graph, cap, focus);
        const piece = subgraph(state.graph, ids, cap * EDGES_PER_NODE);
        const toAt = (positions) => { const at = []; positions.forEach((p, i) => { at[ids[i]] = p; }); return at; };
        const left = piece.left ? ` ${count(piece.left, 'relationship')} between them ${piece.left === 1 ? 'is' : 'are'} not drawn.` : '';
        const desc = () => { $('graphDesc').textContent = `Showing ${ids.length.toLocaleString('en-US')} of ${sizes}${left} Queries use all of it, and the drawing moves to whatever you look at. ${how}`; };
        placeThen(piece.graph, null,
            (positions) => { view.show(state.graph, toAt(positions), { edges: piece.edgeIds }); desc(); legend(); },
            (positions) => view.reposition(toAt(positions)));
    }
}

/** Make sure these nodes are drawn, moving the drawing to them if not. */
function need(ids) { if (partial() && ids.some((i) => !view.drawn(i))) draw({ focus: ids }); }

/** Show state everywhere. keep holds the view still while editing. */
async function refresh({ keep = false } = {}) {
    const { graph } = state;
    const { nodes, edges } = graph;
    const asked = ++turn;
    clearAnswer();
    draw({ keep });
    words();
    const long = Math.max(nodes.length, edges.length) > LISTED;
    $('dataNote').textContent = long ? `The first ${LISTED} of each are listed.` : '';
    fillTable($('nodeTable'), ['Label', 'Name', 'Properties'], nodes.slice(0, LISTED).map((n) => [n.label, nodeName(n), propText(n.props)]), (i) => { need([i]); mode.node(i); });
    fillTable($('edgeTable'), ['From', 'Type', 'To', 'Properties'], edges.slice(0, LISTED).map((e) => [who(e.from), e.type, who(e.to), propText(e.props)]), (i) => { need([edges[i].from, edges[i].to]); mode.edge(i); });
    queries = mine || loose ? generalQueries(state.graph) : sample.queries;
    $('starters').replaceChildren(...queries.map((q, i) => {
        const b = button(q.title, () => starter(i), '');
        b.setAttribute('aria-pressed', 'false');
        return b;
    }));
    $('starters').previousElementSibling.hidden = !queries.length;
    mode.changed();
    if (!allowed) return false;
    const loaded = await engine.load(state.graph);
    if (!loaded.error && state.graph === graph) modes.modeAlgo.loaded?.();
    const tables = loaded.error ? null : await engine.export('tables');
    if (asked !== turn) return false;
    if (loaded.error) { showError(loaded.error); return false; }
    $('sqlTables').textContent = tables.text;
    return true;
}

function listGraphs() {
    const option = ([value, textContent]) => make('option', { value, textContent });
    const group = (label, list) => make('optgroup', { label }, ...list.map(option));
    $('sample').replaceChildren(group('Samples', SAMPLES.map((s) => [s.id, s.name])), ...(store.projects.length ? [group('My graphs', store.projects.map((p) => [`mine:${p.id}`, p.name]))] : []), ...(looseState ? [group('Opened for now', [['loose', looseState.name]])] : []));
    $('sample').value = loose ? 'loose' : mine ? `mine:${mine.id}` : sample.id;
    $('mineRow').hidden = !mine;
    if (mine) $('mineName').value = mine.name;
    $('sampleAbout').textContent = loose ? `Larger than ${LIMITS.nodes} nodes or ${LIMITS.edges.toLocaleString('en-US')} relationships, so it can be explored but not edited, and it is gone when you close the page.` : mine ? 'Yours. It is kept in this browser as you change it, and goes nowhere else.' : sample.about;
}

async function open(id) {
    const own = id.startsWith('mine:') ? projects.getProject(store, id.slice(5)) : null;
    mine = own;
    loose = id === 'loose' ? looseState : null;
    if (!own && !loose) sample = SAMPLES.find((s) => s.id === id) ?? SAMPLES[0];
    const from = loose ? { graph: loose.graph, at: [] } : own ? own.draft : { graph: cleanState({ graph: sample.graph }).graph, at: null };
    const places = own ? null : sample.places;
    // Saved and loose graphs already carry positions (loose lays out its drawn part
    // in draw). A sample or a fresh graph is laid out here: at once when small, or
    // placed roughly and settled off the main thread when not.
    let settle = null;
    if (from.at) state = { graph: from.graph, at: from.at };
    else if (quick(from.graph)) { state = { graph: from.graph, at: layout(from.graph, places) }; layoutToken++; }
    else {
        const token = ++layoutToken;
        state = { graph: from.graph, at: seedLayout(from.graph, places) };
        settle = () => layoutAsync(from.graph, places).then((at) => { if (token === layoutToken) { state = { graph: from.graph, at }; view.reposition(at); } });
    }
    past = [];
    future = [];
    say('');
    listGraphs();
    const ready = refresh();
    settle?.();
    $('query').value = queries[0]?.text ?? 'MATCH (a)\nRETURN a';
    if (await ready && queries.length) await starter(0);
}

function say(problem) {
    $('mineProblem').textContent = problem;
    $('mineProblem').hidden = !problem;
}

function keep() {
    if (!mine) return;
    projects.setDraft(mine, state, Date.now());
    if (!projects.persistStore(localStorage, store)) say('This browser did not save the graph. Use Save file to keep it.');
}

/** Start a graph of the reader's own. Returns false when the list is full. */
function adopt(name, next) {
    const made = projects.addProject(store, projects.uniqueName(store, projects.cleanName(name)), next, Date.now());
    if (!made) { say(`This browser holds ${projects.MAX_PROJECTS} graphs at most. Delete one first.`); return false; }
    mine = made;
    return true;
}

/** Every edit comes through here. Editing a sample makes a copy first. */
function change(next) {
    if (loose) return false;
    if (!mine && !adopt(`My ${sample.name.toLowerCase()}`, next)) return false;
    past = [...past.slice(1 - MAX_UNDO), { graph: state.graph, at: view.positions() }];
    future = [];
    apply({ graph: next.graph, at: merge(next) });
    return true;
}

/** Nodes may have been dragged since the state was made. */
function merge(next) {
    const now = view.positions();
    return next.at.length >= now.length && next.graph.nodes.length >= now.length ? [...now, ...next.at.slice(now.length)] : next.at;
}

function apply(next) {
    layoutToken++;   // A change cancels any layout still settling, so it cannot clobber this.
    state = next;
    keep();
    listGraphs();
    refresh({ keep: true });
}

function moved() {
    if (loose) return;
    layoutToken++;
    state = { graph: state.graph, at: view.positions() };
    keep();
}

function travel(from, to) {
    const next = from.pop();
    if (!next) return;
    to.push({ graph: state.graph, at: view.positions() });
    apply(next);
}

// ---------- Asking ----------

async function starter(i) {
    const q = queries[i];
    $('query').value = q.text;
    [...$('starters').children].forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
    if (!(await ask()) || !q.notice) return;
    $('starterNotice').textContent = q.notice;
    $('starterNotice').hidden = false;
}

function clearAnswer() {
    run = null;
    for (const id of ['queryError', 'starterNotice', 'sqlPair', 'patternText', 'algoResultMeta', 'algoCutScore', 'stepCutScore', 'algoSwRow']) $(id).hidden = true;
    for (const id of ['queryNotes', 'results', 'sqlNotes', 'algoResultMeta', 'algoCutScore', 'stepCutScore']) $(id).replaceChildren();
    $('picked').textContent = '';
    $('resultSummary').textContent = 'Run a query to see its rows.';
    $('sqlSummary').textContent = 'Run a query to see it as SQL.';
    if (mode === modes.modeSteps || mode === modes.modeAlgo) { showPlayer(0); view.mark(); legend(); }
}

function renderCutScore(box, score) {
    const formatted = formatCutScore(score);
    if (!formatted) {
        box.hidden = true;
        box.replaceChildren();
        return;
    }
    const parts = [make('div', { className: 'gp-cut-score-items' }, ...formatted.items.map((textContent) => make('span', { textContent })))];
    if (formatted.explain) parts.push(make('p', { className: 'gp-cut-score-note', textContent: formatted.explain }));
    box.replaceChildren(...parts);
    box.hidden = false;
}

function showError({ message, at, end }) {
    $('queryError').textContent = message;
    $('queryError').hidden = false;
    $('resultSummary').textContent = 'The query did not run.';
    const missing = parseMissingWeightEdges(message).filter((id) => state.graph.edges[id]);
    if (missing.length) {
        const edgeMap = new Map(missing.map((id) => [id, 'no']));
        const nodeMap = new Map();
        for (const id of missing) {
            const e = state.graph.edges[id];
            nodeMap.set(e.from, 'try');
            nodeMap.set(e.to, 'try');
        }
        need(missing.slice(0, 20).flatMap((id) => [state.graph.edges[id].from, state.graph.edges[id].to]));
        view.mark({ nodes: nodeMap, edges: edgeMap, dim: true });
        setLegend({ kind: 'bridge', items: [{ state: 'no', label: `Needs weight (${missing.length})` }] });
        $('queryNotes').replaceChildren(...missing.slice(0, 12).map((id) => {
            const e = state.graph.edges[id];
            return make('li', { textContent: `#${id}: ${who(e.from)} ${e.type} ${who(e.to)} (needs weight)` });
        }));
    }
    const text = $('query').value;
    // An error about the whole query has nothing to point at.
    if (at === undefined || (at === 0 && end === text.length)) return;
    $('query').focus();
    $('query').setSelectionRange(at, Math.max(end, at));
}

/** Run what is in the box. True if this answer is the one now on screen. */
async function ask({ stayInMode = false } = {}) {
    if (!allowed) return false;
    const asked = ++turn;
    clearAnswer();
    const text = $('query').value;
    const { graph } = state;
    $('run').disabled = true;
    // Only a slow query needs a way out.
    const slow = setTimeout(() => { $('cancel').hidden = false; $('resultSummary').textContent = 'Running.'; }, 300);
    try {
        // Let the engine apply its own 2,000-event algorithm trace cap on CALL gds.* queries
        // while keeping MAX_EVENTS (20,000) for compact MATCH search event streams.
        const isAlgoQuery = /^\s*(?:\/\/[^\n]*\n\s*)*CALL\s+gds\./i.test(text);
        const result = await engine.query(text, {
            start: $('startEnd').value,
            maxEvents: isAlgoQuery ? 0 : MAX_EVENTS,
            maxRows: MAX_ROWS
        });
        const sql = result.error ? null : await engine.sql(text);
        if (asked !== turn) return false;
        if (result.error) { showError(result.error); return false; }
        const algo = result.trace ? readAlgoSteps(result, graph, nodeName, { showAdditions: $('algoShowAdditions').checked }) : null;
        run = { text, result, sql, steps: algo ? [] : readSteps(result, text, graph, nodeName), algo };
        showResults();
        showSql();
        if (mode === modes.modeSteps || (stayInMode && mode === modes.modeAlgo)) mode.enter();
        return true;
    } catch (e) {
        if (asked === turn) showError({ message: e.message });
        return false;
    } finally {
        clearTimeout(slow);
        if (asked === turn || !$('run').disabled) $('cancel').hidden = true;
        if (asked === turn) $('run').disabled = false;
    }
}

const STOPPED = { rows: `Stopped at ${count(MAX_ROWS, 'row')}, so this list is not complete.`, steps: 'Stopped at the step limit, so this list is not complete.' };

function showResults() {
    const { columns, rows, matches, stop: why, notices, nodesChecked, edgesTried } = run.result;
    const shown = rows.slice(0, SHOWN_ROWS);
    if (run.algo) {
        const { meta } = run.algo;
        const guide = ALGO_GUIDE[meta.algorithm];
        $('resultSummary').textContent = [
            `${count(rows.length, 'row')}.`,
            `${meta.summary}.`,
            STOPPED[why] ?? '',
            rows.length > shown.length ? `The first ${SHOWN_ROWS} are listed.` : '',
            rows.length ? 'Choose a row to highlight it on the drawing.' : ''
        ].filter(Boolean).join(' ');
        const metaParts = [
            `Direction: ${formatOrientation(meta.orientation)}`,
            `Weights: ${formatWeightMode(meta)}`,
            `Scope: ${count(meta.nodesInScope, 'node')}, ${count(meta.edgesInScope, 'relationship')}`
        ];
        const hasConflict = run.result.trace.steps.some((s) => s.kind === 'conflict')
            || (columns.includes('isBipartite') && rows[0]?.[columns.indexOf('isBipartite')] === false);
        if (meta.algorithm === 'bipartite' && hasConflict && guide?.conflictUniqueness) metaParts.push(guide.conflictUniqueness);
        else if (guide?.uniqueness) metaParts.push(guide.uniqueness);
        if (guide?.extraNote) metaParts.push(guide.extraNote);
        $('algoResultMeta').replaceChildren(...metaParts.map((textContent) => make('span', { textContent })));
        $('algoResultMeta').hidden = false;
        renderCutScore($('algoCutScore'), run.algo.cutScore);
        $('queryNotes').replaceChildren(...notices.map((n) => make('li', { textContent: n })));
        fillTable($('results'), columns, shown.map((r) => r.map(show)), pickRow);
        return;
    }
    const behind = matches.reduce((a, b) => a + b, 0);
    $('resultSummary').textContent = [
        `${count(rows.length, 'row')}${behind === rows.length ? '' : ` from ${count(behind, 'match', 'matches')}`}, after checking ${count(nodesChecked, 'node')} and trying ${count(edgesTried, 'relationship')}.`,
        STOPPED[why] ?? '', rows.length > shown.length ? `The first ${SHOWN_ROWS} are listed.` : '', behind ? 'Choose a row to see its path.' : ''
    ].filter(Boolean).join(' ');
    $('algoResultMeta').hidden = true;
    renderCutScore($('algoCutScore'), null);
    $('queryNotes').replaceChildren(...notices.map((n) => make('li', { textContent: n })));
    fillTable($('results'), columns, shown.map((r) => r.map(show)), pickRow);
}

/** A match is its nodes and then its relationships, one fewer. */
function split(path) { const n = (path.length + 1) / 2; return { nodes: path.slice(0, n), edges: path.slice(n) }; }

function unmarkRows() { for (const tr of $('results').querySelectorAll('tr.on')) tr.classList.remove('on'); }

function pickRow(i) {
    player.pause();
    unmarkRows();
    $('results').tBodies[0].rows[i].classList.add('on');
    if (run.algo) {
        const picked = pickAlgoRow(run.result, i, state.graph, nodeName);
        if (!picked) return;
        need(picked.focus.slice(0, 60));
        view.mark(picked.mark);
        setLegend(picked.legend ?? run.algo.opening.legend);
        $('picked').textContent = picked.text;
        return;
    }
    const paths = run.result.paths[i].map(split);
    const behind = run.result.matches[i];
    const [nodes, edges] = [paths.flatMap((p) => p.nodes), paths.flatMap((p) => p.edges)];
    need(nodes.slice(0, 60));
    view.mark({ nodes: new Map(nodes.map((n) => [n, 'path'])), edges: new Map(edges.map((e) => [e, 'path'])), dim: true });
    if (behind !== 1) {
        $('picked').textContent = behind ? `${count(behind, 'match', 'matches')} behind this row.${behind > paths.length ? ` The first ${paths.length} are drawn.` : ''}` : 'Nothing matched, and this row says so.';
        return;
    }
    $('picked').textContent = nodes.map((n, k) => {
        if (k === edges.length) return who(n);
        const e = state.graph.edges[edges[k]];
        return `${who(n)} ${e.from === n ? `-${e.type}->` : `<-${e.type}-`} `;
    }).join('');
}

// ---------- SQL ----------

/** Text with some ranges wrapped. ranges: [{ from, to, key, className }], not overlapping. */
function marked(text, ranges) {
    const out = [];
    let at = 0;
    for (const r of [...ranges].sort((a, b) => a.from - b.from)) {
        const e = make('span', { className: r.className ?? 'gp-part', textContent: text.slice(r.from, r.to) });
        if (r.key) e.dataset.part = r.key;
        out.push(text.slice(at, r.from), e);
        at = r.to;
    }
    return [...out, text.slice(at)];
}

function showSql() {
    const { sql, text } = run;
    if (sql.untranslated || sql.error) {
        $('sqlSummary').textContent = sql.untranslated ?? sql.error.message;
        return;
    }
    const sqlParts = sql.parts ?? [];
    const sqlOnce = sql.once ?? [];
    const sqlNotes = sql.notes ?? [];
    $('sqlSummary').textContent = sqlParts.length ? 'Point at a part of either one to see its counterpart.' : 'Equivalent SQLite query for this algorithm.';
    // A walk has two pieces of SQL and one place in the query.
    const once = sqlParts.filter((p, i) => sqlParts.findIndex((x) => x.kind === p.kind && x.index === p.index) === i);
    $('sqlCypher').replaceChildren(...marked(text, once.map((p) => ({ from: p.query[0], to: p.query[1], key: p.kind + p.index }))));
    $('sqlText').replaceChildren(...marked(sql.sql, [
        ...sqlParts.map((p) => ({ from: p.sql[0], to: p.sql[1], key: p.kind + p.index })),
        ...sqlOnce.map(([from, to]) => ({ from, to, className: 'gp-once' }))
    ]));
    $('sqlNotes').replaceChildren(...sqlNotes.map((n) => make('li', { textContent: n })));
    $('sqlPair').hidden = false;

    const parts = [...$('sqlPair').querySelectorAll('[data-part]')];
    for (const e of parts) {
        const light = () => { for (const other of parts) other.classList.toggle('on', other.dataset.part === e.dataset.part); };
        e.setAttribute('role', 'button');
        onPress(e, light);
        e.addEventListener('pointerenter', light);
        e.addEventListener('focus', light);
    }
}

// ---------- Modes ----------

const player = createPlayer((i) => mode.step(i));

function syncSwToggle() {
    $('algoSwRow').hidden = !(run?.algo?.meta?.algorithm === 'stoer_wagner' && (mode === modes.modeAlgo || mode === modes.modeSteps));
}

function showPlayer(length, stops = null) {
    $('player').hidden = length === 0 && mode !== modes.modeSearch;
    syncSwToggle();
    player.load(length, stops);
}

function opening() {
    const { nodeSpans, startedLast } = run.result;
    if (nodeSpans.length === 1) return 'The search will look at every node. Press Step or Play.';
    const why = $('startEnd').value !== 'auto' ? '' : startedLast ? ', because fewer nodes fit that end' : ', because the other end is no smaller';
    return `The search will start from the ${startedLast ? 'last' : 'first'} node in the pattern${why}. Press Step or Play.`;
}

function rowHasNode(val, target) {
    if (Array.isArray(val)) return val.some((x) => rowHasNode(x, target));
    return Boolean(val && typeof val === 'object' && val.node === target);
}

function stepAlgo(i) {
    if (!run?.algo) return;
    const { algo } = run;
    const recorded = algo.recordedSteps ?? algo.steps.length;
    unmarkRows();
    $('picked').textContent = '';
    if (i < 0) {
        $('counts').textContent = recorded
            ? algo.cut
                ? `Result view (${count(recorded, 'step')} recorded before the trace limit; results are complete).`
                : `Result view (${count(recorded, 'step')} recorded).`
            : 'Complete.';
        $('sentence').textContent = algo.opening.text;
        renderCutScore($('stepCutScore'), algo.opening.cutScore);
        need([...(algo.opening.mark.nodes?.keys() ?? [])].slice(0, 60));
        view.mark(algo.opening.mark);
        setLegend(algo.opening.legend);
        return;
    }
    const s = algo.steps[i];
    $('counts').textContent = s.cutNotice
        ? `Stopped after ${count(recorded, 'step')} (trace limit). Results are complete.`
        : algo.cut
            ? `Step ${i + 1} of ${recorded} recorded. Trace stopped at the limit; results are complete.`
            : `Step ${i + 1} of ${recorded}.`;
    $('sentence').textContent = s.text;
    renderCutScore($('stepCutScore'), s.cutScore ?? null);
    need(s.focus ?? []);
    view.mark(s.mark);
    setLegend(s.legend ?? null);
}

/** Watching a query run. The other modes are in panel-*.js. */
const stepsMode = {
    enter() {
        if (run?.algo) {
            $('startEndRow').hidden = true;
            $('patternText').hidden = true;
            showPlayer(run.algo.steps.length);
            if (!run.algo.steps.length) stepAlgo(-1);
            return;
        }
        $('startEndRow').hidden = false;
        $('patternText').hidden = !run;
        if (!run) { showPlayer(0); view.mark(); legend(); return; }
        const { steps, result, text } = run;
        $('patternText').replaceChildren(...marked(text, [
            ...result.nodeSpans.map(([from, to], i) => ({ from, to, key: `node${i}` })),
            ...result.relSpans.map(([from, to], i) => ({ from, to, key: `rel${i}` }))
        ]));
        showPlayer(steps.length, steps.flatMap((s, i) => (s.kind === 'row' ? [i] : [])));
    },
    changed() {},
    ground() {
        player.pause();
        unmarkRows();
        $('picked').textContent = '';
        if (run?.algo) { stepAlgo(-1); return; }
        view.mark();
        legend();
    },
    edge(i) {
        player.pause();
        unmarkRows();
        const e = state.graph.edges[i];
        const p = propText(e.props);
        $('picked').textContent = `${who(e.from)} ${e.type} ${who(e.to)}${p ? `, ${p}` : ''}`;
        const orientation = run?.algo?.meta?.orientation ?? null;
        view.mark({ nodes: new Map([[e.from, 'path'], [e.to, 'path']]), edges: new Map([[i, 'path']]), orientation, dim: true });
    },
    node(i) {
        player.pause();
        unmarkRows();
        need([i]);
        const near = ways(state.graph, i);
        const orientation = run?.algo?.meta?.orientation ?? null;
        view.mark({ nodes: new Map([...near.map((w) => [w.to, 'try']), [i, 'path']]), edges: new Map(near.map((w) => [w.edge, 'try'])), orientation, dim: true });
        let used = '';
        if (run) {
            const rows = run.algo
                ? run.result.rows.flatMap((r, idx) => (rowHasNode(r, i) ? [idx] : []))
                : run.result.paths.flatMap((list, r) => (list.some((p) => split(p).nodes.includes(i)) ? [r] : []));
            for (const r of rows) $('results').tBodies[0]?.rows[r]?.classList.add('on');
            used = `, and is in ${count(rows.length, 'row')} of the results`;
        }
        $('picked').textContent = `(:${describe(state.graph.nodes[i])}) has ${count(near.length, 'relationship')}${used}.`;
    },
    step(i) {
        if (run?.algo) { stepAlgo(i); return; }
        renderCutScore($('stepCutScore'), null);
        const { steps, result } = run;
        unmarkRows();
        $('picked').textContent = '';
        const s = steps[i];
        for (const e of $('patternText').children) e.classList.toggle('on', Boolean(s?.part) && e.dataset.part === s.part.kind + s.part.index);
        const seen = steps.slice(0, i + 1);
        $('counts').textContent = `Step ${i + 1} of ${steps.length}. ${count(seen.filter((x) => x.edge !== null).length, 'relationship')} tried, `
            + `${count(seen.filter((x) => x.kind === 'row').length, 'match', 'matches')} found.${result.eventsCut ? ' The recording is cut short. The results are not.' : ''}`;
        $('sentence').textContent = s ? s.text : opening();
        if (!s) { view.mark(); return; }
        need([...s.path.nodes, ...(s.also ? [] : [s.node])].filter((n) => n !== null));
        const nodes = new Map(s.path.nodes.map((n) => [n, 'path']));
        const edges = new Map(s.path.edges.map((e) => [e, 'path']));
        if (s.kind === 'no') {
            // A rejected node may already be on the path, as when a circle fails to close.
            for (const n of s.also ?? [s.node]) if (!nodes.has(n)) nodes.set(n, 'no');
            if (s.edge !== null) edges.set(s.edge, 'no');
        } else if (s.kind === 'yes') {
            nodes.set(s.node, 'try');
            if (s.edge !== null) edges.set(s.edge, 'try');
        }
        view.mark({ nodes, edges, dim: true });
    }
};

const ctx = {
    view, name: nodeName, who, change, showPlayer, need, setLegend, stepAlgo,
    /** Nodes to offer in a list: all of them, or the ones drawn. */
    choices: () => state.graph.nodes.flatMap((_, i) => (partial() && !view.drawn(i) ? [] : [i])),
    get allowed() { return allowed; },
    get fixed() { return loose !== null; },
    get algoDefaults() { return (!mine && !loose) ? (sample.algoDefaults ?? null) : null; },
    get graph() { return state.graph; },
    get state() { return state; },
    currentRun: () => run,
    probeEngine: (text) => engine.query(text, { maxEvents: 1, maxRows: MAX_ROWS }),
    inspectNode: (i) => stepsMode.node(i),
    inspectEdge: (i) => stepsMode.edge(i),
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    undo: () => travel(past, future),
    redo: () => travel(future, past),
    useQuery(text) {
        $('query').value = text;
        for (const b of $('starters').children) b.setAttribute('aria-pressed', 'false');
        chooseMode($('modeSteps'));
        ask();
    },
    runAlgoQuery(text) {
        $('query').value = text;
        for (const b of $('starters').children) b.setAttribute('aria-pressed', 'false');
        ask({ stayInMode: true });
    },
    copyAlgoQuery(text) {
        $('query').value = text;
        for (const b of $('starters').children) b.setAttribute('aria-pressed', 'false');
        $('query').focus();
    }
};
const modes = { modeSteps: stepsMode, modeAlgo: algoPanel(ctx), modeWalk: walkPanel(ctx), modeSearch: searchPanel(ctx), modeEdit: editPanel(ctx) };
let mode = stepsMode;
const chooseMode = tabList($('modes'), (tab) => {
    mode.leave?.();
    mode = modes[tab.id];
    player.pause();
    unmarkRows();
    $('picked').textContent = '';
    $('player').hidden = true;
    $('algoSwRow').hidden = true;
    renderCutScore($('stepCutScore'), null);
    $('frontierBox').hidden = mode !== modes.modeSearch;
    if (mode !== modes.modeAlgo && mode !== modes.modeSteps) legend();
    mode.enter();
});

// ---------- Files ----------

function keepStore() { if (!projects.persistStore(localStorage, store)) say('This browser did not save the graph. Use Save file to keep it.'); }

const stem = () => fileStem(title(), 'graph');

const small = ({ nodes, edges }) => nodes.length <= LIMITS.nodes && edges.length <= LIMITS.edges;

/** Open a graph that was brought in: kept if it is small enough, held otherwise. */
async function take(name, next) {
    const clean = cleanState(next, BIG);
    if (small(clean.graph)) {
        if (!adopt(name, clean)) return;
        keepStore();
        await open(`mine:${mine.id}`);
        return;
    }
    looseState = { name: projects.cleanName(name), graph: clean.graph };
    await open('loose');
}

/** A graph saved from this page. Returns false if it is something else. */
async function openGraphFile(text) {
    let raw;
    try { raw = JSON.parse(text); } catch (e) { return false; }
    if (raw?.format !== projects.FILE_FORMAT || raw.version !== 1 || !Array.isArray(raw.state?.graph?.nodes)) return false;
    await take(raw.name, raw.state);
    return true;
}

async function save(kind, ending, type) { downloadBlob(new Blob([(await engine.export(kind)).text], { type }), `${stem()}.${ending}`); }

async function picture(kind) {
    try { await savePicture($('graph'), kind, stem()); } catch (e) { say(e.message); }
}

// ---------- Wiring ----------

async function init() {
    tabList(document.querySelector('[aria-label="Answers"][role="tablist"]'));
    $('sample').addEventListener('change', () => open($('sample').value));
    $('mineNew').addEventListener('click', async () => {
        if (!adopt(projects.nextName(store, 'Graph'), { graph: { nodes: [], edges: [] }, at: [] })) return;
        keepStore();
        await open(`mine:${mine.id}`);
        chooseMode($('modeEdit'));
    });
    $('mineName').addEventListener('change', () => { mine.name = projects.cleanName($('mineName').value, mine.name); keepStore(); listGraphs(); });
    $('mineDelete').addEventListener('click', () => {
        // The first press arms it, since a deleted graph cannot be brought back.
        if ($('mineDelete').dataset.armed !== mine.id) { $('mineDelete').dataset.armed = mine.id; $('mineDelete').textContent = 'Delete for good'; return; }
        projects.removeProject(store, mine.id);
        keepStore();
        open(sample.id);
    });
    $('mineDelete').addEventListener('blur', () => { delete $('mineDelete').dataset.armed; $('mineDelete').textContent = 'Delete'; });
    const bring = importPanel({ take: (name, graph) => take(name, { graph, at: null }), openGraphFile });
    $('mineOpen').addEventListener('click', bring.open);
    $('cap').addEventListener('change', () => { draw(); mode.changed(); });
    $('mineSave').addEventListener('click', () => {
        const at = loose ? null : view.positions();
        const file = { format: projects.FILE_FORMAT, version: 1, name: title(), state: { graph: state.graph, at } };
        downloadBlob(new Blob([JSON.stringify(file, null, loose ? 0 : 1)], { type: 'application/json' }), `${stem()}.graph.json`);
    });

    $('run').addEventListener('click', () => { chooseMode($('modeSteps')); ask(); });
    $('cancel').addEventListener('click', () => engine.cancel());
    $('query').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); chooseMode($('modeSteps')); ask(); } });
    $('query').addEventListener('input', () => { for (const b of $('starters').children) b.setAttribute('aria-pressed', 'false'); });
    $('startEnd').addEventListener('change', ask);
    $('algoShowAdditions').addEventListener('change', () => {
        if (!run?.algo || run.algo.meta.algorithm !== 'stoer_wagner') return;
        run.algo = readAlgoSteps(run.result, state.graph, nodeName, { showAdditions: $('algoShowAdditions').checked });
        showPlayer(run.algo.steps.length);
        if (!run.algo.steps.length) stepAlgo(-1);
    });
    $('zoomIn').addEventListener('click', () => view.zoom(0.8));
    $('zoomOut').addEventListener('click', () => view.zoom(1.25));
    $('zoomFit').addEventListener('click', () => view.fit());
    $('followOn').addEventListener('change', () => { view.mode.follow = $('followOn').checked; });
    $('saveSvg').addEventListener('click', () => picture('svg'));
    $('savePng').addEventListener('click', () => picture('png'));
    $('copySql').addEventListener('click', () => Clipboard.copy(run.sql.sql, $('copySql')));
    $('saveSql').addEventListener('click', () => save('sql', 'sql', 'application/sql'));
    $('saveCypher').addEventListener('click', () => save('cypher', 'cypher', 'text/plain'));
    $('viewLicenses').addEventListener('click', () => $('licenseDialog').showModal());
    $('closeLicenses').addEventListener('click', () => $('licenseDialog').close());

    const loaded = projects.loadStore(localStorage);
    store = loaded.store;
    let problem = null;
    try {
        const info = await engine.info();
        allowed = info.allowed;
        $('engineBuild').textContent = `Engine ${info.version}, build ${info.build}.`;
        if (allowed) {
            const cat = await engine.algorithms();
            modes.modeAlgo.setCatalog(cat.algorithms ?? []);
        } else {
            modes.modeAlgo.setCatalog([]);
            problem = 'The query engine is licensed to run on tools.jesse-anderson.net only, so queries are off at this address. You can still look around, walk, search and edit.';
        }
    } catch (e) {
        modes.modeAlgo.setCatalog([]);
        problem = `${e.message} Queries are off. You can still look around, walk, search and edit.`;
    }
    if (problem) {
        $('banner').textContent = problem;
        $('banner').hidden = false;
        for (const id of ['run', 'saveSql', 'saveCypher', 'walkUse', 'algoRun']) $(id).disabled = true;
    }
    await open(SAMPLES[0].id);
    if (loaded.problem === 'corrupt') say('The graphs saved in this browser could not be read.');
    document.documentElement.dataset.ready = 'true';
}

window.GraphPlayground = { subgraph, parseCsv, guess, relate, buildGraph, references, formulaGraph, pickNodes, SAMPLES, LIMITS, engine, layout, nodeName, readSteps, readAlgoSteps, scoreAlgoCut, formatCutScore, buildAlgoCypher, inspectWeights, pickFarthestTarget, search, toCypher, ways, view, cleanState, take, current: () => state };

init();
