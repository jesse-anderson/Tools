// Graph Playground: the page controller. Panels for walking, searching and
// editing are in panel-*.js and reach the page through ctx.

import { createProjectStore } from '../diagram_common/projects.js';
import { downloadBlob, fileStem } from '../diagram_common/export.js';
import { $, button, count, make, onPress, propText, tabList } from './dom.js';
import { LIMITS, cleanState } from './graph-edit.js';
import { GraphEngine } from './graph-engine.js';
import { layout } from './graph-layout.js';
import { savePicture } from './graph-picture.js';
import { createPlayer } from './graph-player.js';
import { search } from './graph-search.js';
import { readSteps } from './graph-steps.js';
import { createView } from './graph-view.js';
import { toCypher, ways } from './graph-walk.js';
import { editPanel } from './panel-edit.js';
import { searchPanel } from './panel-search.js';
import { walkPanel } from './panel-walk.js';
import { SAMPLES, nodeName } from './samples.js';

const MAX_EVENTS = 20000;
const MAX_ROWS = 10000;
const SHOWN_ROWS = 500;
const MAX_UNDO = 100;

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
let sample = SAMPLES[0];
let state = { graph: { nodes: [], edges: [] }, at: [] };
let past = [];
let future = [];
let queries = [];
let allowed = false;
let run = null;                                    // { text, result, sql, steps }
let turn = 0;                                      // Drops an answer that arrives after a newer question.

const who = (i) => nodeName(state.graph.nodes[i]);

// ---------- Values ----------

function show(v) {
    if (v === null) return 'null';
    if (typeof v !== 'object') return String(v);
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
    const labels = [...new Set(state.graph.nodes.map((n) => n.label))];
    $('legend').replaceChildren(...labels.map((label) => {
        const drawn = $('graph').querySelector(`[data-node="${state.graph.nodes.findIndex((n) => n.label === label)}"]`);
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

/** For a graph with no starter queries of its own, one for each shape in it. */
function generalQueries({ nodes, edges }) {
    const list = new Map();
    edges.forEach((e, i) => {
        const title = `${nodes[e.from].label} ${e.type} ${nodes[e.to].label}`;
        if (!list.has(title) && list.size < 4) list.set(title, toCypher({ nodes, edges }, { nodes: [e.from, e.to], edges: [i] }, false));
    });
    nodes.forEach((n, i) => { const title = `Every ${n.label}`; if (!list.has(title) && list.size < 6) list.set(title, toCypher({ nodes, edges }, { nodes: [i], edges: [] }, false)); });
    return [...list].map(([title, text]) => ({ title, text }));
}

/** Show state everywhere. keep holds the view still while editing. */
async function refresh({ keep = false } = {}) {
    const { nodes, edges } = state.graph;
    const asked = ++turn;
    clearAnswer();
    view.show(state.graph, state.at, { keep });
    legend();
    words();
    $('graphDesc').textContent = `${count(nodes.length, 'node')}, ${count(edges.length, 'relationship')}. Scroll or pinch to zoom, drag the background to move around, and drag a node to pull it.`;
    fillTable($('nodeTable'), ['Label', 'Name', 'Properties'], nodes.map((n) => [n.label, nodeName(n), propText(n.props)]), (i) => mode.node(i));
    fillTable($('edgeTable'), ['From', 'Type', 'To', 'Properties'], edges.map((e) => [who(e.from), e.type, who(e.to), propText(e.props)]), (i) => mode.edge(i));
    queries = mine ? generalQueries(state.graph) : sample.queries;
    $('starters').replaceChildren(...queries.map((q, i) => {
        const b = button(q.title, () => starter(i), '');
        b.setAttribute('aria-pressed', 'false');
        return b;
    }));
    $('starters').previousElementSibling.hidden = !queries.length;
    mode.changed();
    if (!allowed) return false;
    const loaded = await engine.load(state.graph);
    const tables = loaded.error ? null : await engine.export('tables');
    if (asked !== turn) return false;
    if (loaded.error) { showError(loaded.error); return false; }
    $('sqlTables').textContent = tables.text;
    return true;
}

function listGraphs() {
    const option = ([value, textContent]) => make('option', { value, textContent });
    const group = (label, list) => make('optgroup', { label }, ...list.map(option));
    $('sample').replaceChildren(group('Samples', SAMPLES.map((s) => [s.id, s.name])), ...(store.projects.length ? [group('My graphs', store.projects.map((p) => [`mine:${p.id}`, p.name]))] : []));
    $('sample').value = mine ? `mine:${mine.id}` : sample.id;
    $('mineRow').hidden = !mine;
    if (mine) $('mineName').value = mine.name;
    $('sampleAbout').textContent = mine ? 'Yours. It is kept in this browser as you change it, and goes nowhere else.' : sample.about;
}

async function open(id) {
    const own = id.startsWith('mine:') ? projects.getProject(store, id.slice(5)) : null;
    mine = own;
    if (!own) sample = SAMPLES.find((s) => s.id === id) ?? SAMPLES[0];
    const from = own ? own.draft : { graph: cleanState({ graph: sample.graph }).graph, at: null };
    state = { graph: from.graph, at: from.at ?? layout(from.graph, own ? null : sample.places) };
    past = [];
    future = [];
    say('');
    listGraphs();
    const ready = refresh();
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
    state = next;
    keep();
    listGraphs();
    refresh({ keep: true });
}

function moved() {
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
    for (const id of ['queryError', 'starterNotice', 'sqlPair', 'patternText']) $(id).hidden = true;
    for (const id of ['queryNotes', 'results', 'sqlNotes']) $(id).replaceChildren();
    $('picked').textContent = '';
    $('resultSummary').textContent = 'Run a query to see its rows.';
    $('sqlSummary').textContent = 'Run a query to see it as SQL.';
    if (mode === modes.modeSteps) { showPlayer(0); view.mark(); }
}

function showError({ message, at, end }) {
    $('queryError').textContent = message;
    $('queryError').hidden = false;
    $('resultSummary').textContent = 'The query did not run.';
    const text = $('query').value;
    // An error about the whole query has nothing to point at.
    if (at === undefined || (at === 0 && end === text.length)) return;
    $('query').focus();
    $('query').setSelectionRange(at, Math.max(end, at));
}

/** Run what is in the box. True if this answer is the one now on screen. */
async function ask() {
    if (!allowed) return false;
    const asked = ++turn;
    clearAnswer();
    const text = $('query').value;
    const { graph } = state;
    $('run').disabled = true;
    // Only a slow query needs a way out.
    const slow = setTimeout(() => { $('cancel').hidden = false; $('resultSummary').textContent = 'Running.'; }, 300);
    try {
        const result = await engine.query(text, { start: $('startEnd').value, maxEvents: MAX_EVENTS, maxRows: MAX_ROWS });
        const sql = result.error ? null : await engine.sql(text);
        if (asked !== turn) return false;
        if (result.error) { showError(result.error); return false; }
        run = { text, result, sql, steps: readSteps(result, text, graph, nodeName) };
        showResults();
        showSql();
        if (mode === modes.modeSteps) mode.enter();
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
    const behind = matches.reduce((a, b) => a + b, 0);
    $('resultSummary').textContent = [
        `${count(rows.length, 'row')}${behind === rows.length ? '' : ` from ${count(behind, 'match', 'matches')}`}, after checking ${count(nodesChecked, 'node')} and trying ${count(edgesTried, 'relationship')}.`,
        STOPPED[why] ?? '', rows.length > shown.length ? `The first ${SHOWN_ROWS} are listed.` : '', behind ? 'Choose a row to see its path.' : ''
    ].filter(Boolean).join(' ');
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
    const paths = run.result.paths[i].map(split);
    const behind = run.result.matches[i];
    const [nodes, edges] = [paths.flatMap((p) => p.nodes), paths.flatMap((p) => p.edges)];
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
    $('sqlSummary').textContent = 'Point at a part of either one to see its counterpart.';
    // A walk has two pieces of SQL and one place in the query.
    const once = sql.parts.filter((p, i) => sql.parts.findIndex((x) => x.kind === p.kind && x.index === p.index) === i);
    $('sqlCypher').replaceChildren(...marked(text, once.map((p) => ({ from: p.query[0], to: p.query[1], key: p.kind + p.index }))));
    $('sqlText').replaceChildren(...marked(sql.sql, [
        ...sql.parts.map((p) => ({ from: p.sql[0], to: p.sql[1], key: p.kind + p.index })),
        ...sql.once.map(([from, to]) => ({ from, to, className: 'gp-once' }))
    ]));
    $('sqlNotes').replaceChildren(...sql.notes.map((n) => make('li', { textContent: n })));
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

function showPlayer(length, stops = null) {
    $('player').hidden = length === 0 && mode !== modes.modeSearch;
    player.load(length, stops);
}

function opening() {
    const { nodeSpans, startedLast } = run.result;
    if (nodeSpans.length === 1) return 'The search will look at every node. Press Step or Play.';
    const why = $('startEnd').value !== 'auto' ? '' : startedLast ? ', because fewer nodes fit that end' : ', because the other end is no smaller';
    return `The search will start from the ${startedLast ? 'last' : 'first'} node in the pattern${why}. Press Step or Play.`;
}

/** Watching a query run. The other modes are in panel-*.js. */
const stepsMode = {
    enter() {
        $('patternText').hidden = !run;
        if (!run) { showPlayer(0); view.mark(); return; }
        const { steps, result, text } = run;
        $('patternText').replaceChildren(...marked(text, [
            ...result.nodeSpans.map(([from, to], i) => ({ from, to, key: `node${i}` })),
            ...result.relSpans.map(([from, to], i) => ({ from, to, key: `rel${i}` }))
        ]));
        showPlayer(steps.length, steps.flatMap((s, i) => (s.kind === 'row' ? [i] : [])));
    },
    changed() {},
    ground() { player.pause(); unmarkRows(); $('picked').textContent = ''; view.mark(); },
    edge(i) {
        player.pause();
        unmarkRows();
        const e = state.graph.edges[i];
        const p = propText(e.props);
        $('picked').textContent = `${who(e.from)} ${e.type} ${who(e.to)}${p ? `, ${p}` : ''}`;
        view.mark({ nodes: new Map([[e.from, 'path'], [e.to, 'path']]), edges: new Map([[i, 'path']]), dim: true });
    },
    node(i) {
        player.pause();
        unmarkRows();
        const near = ways(state.graph, i);
        view.mark({ nodes: new Map([...near.map((w) => [w.to, 'try']), [i, 'path']]), edges: new Map(near.map((w) => [w.edge, 'try'])), dim: true });
        let used = '';
        if (run) {
            const rows = run.result.paths.flatMap((list, r) => (list.some((p) => split(p).nodes.includes(i)) ? [r] : []));
            for (const r of rows) $('results').tBodies[0]?.rows[r]?.classList.add('on');
            used = `, and is in ${count(rows.length, 'row')} of the results`;
        }
        $('picked').textContent = `(:${describe(state.graph.nodes[i])}) has ${count(near.length, 'relationship')}${used}.`;
    },
    step(i) {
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
    view, name: nodeName, who, change, showPlayer,
    get graph() { return state.graph; },
    get state() { return state; },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    undo: () => travel(past, future),
    redo: () => travel(future, past),
    useQuery(text) {
        $('query').value = text;
        for (const b of $('starters').children) b.setAttribute('aria-pressed', 'false');
        chooseMode($('modeSteps'));
        ask();
    }
};
const modes = { modeSteps: stepsMode, modeWalk: walkPanel(ctx), modeSearch: searchPanel(ctx), modeEdit: editPanel(ctx) };
let mode = stepsMode;
const chooseMode = tabList($('modes'), (tab) => {
    mode.leave?.();
    mode = modes[tab.id];
    player.pause();
    unmarkRows();
    $('picked').textContent = '';
    $('player').hidden = true;
    $('frontierBox').hidden = mode !== modes.modeSearch;
    mode.enter();
});

// ---------- Files ----------

async function openFile(file) {
    if (!file) return;
    if (file.size > projects.MAX_FILE_BYTES) { say('That file is too large to be a graph from this page.'); return; }
    const read = projects.projectFromFile(await file.text());
    if (!read.ok) { say(read.message); return; }
    if (!adopt(read.name, read.state)) return;
    keepStore();
    await open(`mine:${mine.id}`);
}

function keepStore() { if (!projects.persistStore(localStorage, store)) say('This browser did not save the graph. Use Save file to keep it.'); }

const stem = () => fileStem(mine ? mine.name : sample.name, 'graph');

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
    $('mineOpen').addEventListener('click', () => $('mineFile').click());
    $('mineFile').addEventListener('change', async () => { const [file] = $('mineFile').files; await openFile(file); $('mineFile').value = ''; });
    $('mineSave').addEventListener('click', () => {
        const name = mine ? mine.name : sample.name;
        downloadBlob(new Blob([projects.projectToFile({ name, draft: { graph: state.graph, at: view.positions() } })], { type: 'application/json' }), `${stem()}.graph.json`);
    });

    $('run').addEventListener('click', () => { chooseMode($('modeSteps')); ask(); });
    $('cancel').addEventListener('click', () => engine.cancel());
    $('query').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); chooseMode($('modeSteps')); ask(); } });
    $('query').addEventListener('input', () => { for (const b of $('starters').children) b.setAttribute('aria-pressed', 'false'); });
    $('startEnd').addEventListener('change', ask);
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
        if (!allowed) problem = 'The query engine is licensed to run on tools.jesse-anderson.net only, so queries are off at this address. You can still look around, walk, search and edit.';
    } catch (e) { problem = `${e.message} Queries are off. You can still look around, walk, search and edit.`; }
    if (problem) {
        $('banner').textContent = problem;
        $('banner').hidden = false;
        for (const id of ['run', 'saveSql', 'saveCypher', 'walkUse']) $(id).disabled = true;
    }
    await open(SAMPLES[0].id);
    if (loaded.problem === 'corrupt') say('The graphs saved in this browser could not be read.');
    document.documentElement.dataset.ready = 'true';
}

window.GraphPlayground = { SAMPLES, LIMITS, engine, layout, nodeName, readSteps, search, toCypher, ways, view, cleanState, current: () => state };

init();
