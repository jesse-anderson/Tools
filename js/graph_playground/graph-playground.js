// Graph Playground: the page controller.

import { downloadBlob } from '../diagram_common/export.js';
import { GraphEngine } from './graph-engine.js';
import { layout } from './graph-layout.js';
import { readSteps } from './graph-steps.js';
import { createView } from './graph-view.js';
import { SAMPLES, nodeName } from './samples.js';

const MAX_EVENTS = 20000;
const MAX_ROWS = 10000;
const SHOWN_ROWS = 500;

const $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const count = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

const engine = new GraphEngine();
const view = createView($('graph'), { name: nodeName, onNode: pickNode });

let sample = SAMPLES[0];
let allowed = false;
let run = null;      // { text, result, sql, steps }
let step = -1;
let timer = null;
let turn = 0;        // Guards against an answer that arrives after a newer question.

// ---------- Values ----------

const nodeText = (i) => nodeName(sample.graph.nodes[i]);

function show(v) {
    if (v === null) return 'null';
    if (typeof v !== 'object') return String(v);
    if ('node' in v) return `(${nodeText(v.node)})`;
    if ('rel' in v) { const e = sample.graph.edges[v.rel]; return `[${nodeText(e.from)} ${e.type} ${nodeText(e.to)}]`; }
    if ('float' in v) return Number.isInteger(v.float) ? `${v.float}.0` : String(v.float);
    return v.int;
}

const propText = (props = {}) => Object.entries(props).map(([k, v]) => `${k}: ${typeof v === 'string' ? `'${v}'` : v}`).join(', ');

function onPress(e, act) {
    e.tabIndex = 0;
    e.addEventListener('click', act);
    e.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); act(); } });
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

// ---------- Graph ----------

function legend() {
    const labels = [...new Set(sample.graph.nodes.map((n) => n.label))];
    $('legend').replaceChildren(...labels.map((label) => {
        const drawn = $('graph').querySelector(`[data-node="${sample.graph.nodes.findIndex((n) => n.label === label)}"]`);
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

async function openSample(id) {
    const mine = ++turn;
    clearAnswer();
    sample = SAMPLES.find((s) => s.id === id) ?? SAMPLES[0];
    const { nodes, edges } = sample.graph;
    $('sampleAbout').textContent = sample.about;
    $('graphDesc').textContent = `${count(nodes.length, 'node')}, ${count(edges.length, 'relationship')}. Drag a node to move it, or the background to look around. Ctrl and scroll zooms.`;
    view.show(sample.graph, layout(sample.graph, sample.places));
    legend();
    fillTable($('nodeTable'), ['Label', 'Name', 'Properties'], nodes.map((n) => [n.label, nodeName(n), propText(n.props)]), pickNode);
    fillTable($('edgeTable'), ['From', 'Type', 'To', 'Properties'], edges.map((e) => [nodeText(e.from), e.type, nodeText(e.to), propText(e.props)]), pickEdge);
    $('starters').replaceChildren(...sample.queries.map((q, i) => {
        const b = make('button', { type: 'button', textContent: q.title });
        b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', () => starter(i));
        return b;
    }));
    $('query').value = sample.queries[0].text;
    if (!allowed) return;
    const loaded = await engine.load(sample.graph);
    const tables = loaded.error ? null : await engine.export('tables');
    if (mine !== turn) return;
    if (loaded.error) { showError(loaded.error); return; }
    $('sqlTables').textContent = tables.text;
    await starter(0);
}

function unmarkRows() { for (const tr of $('results').querySelectorAll('tr.on')) tr.classList.remove('on'); }

function pickEdge(i) {
    stop();
    unmarkRows();
    const e = sample.graph.edges[i];
    const p = propText(e.props);
    $('picked').textContent = `${nodeText(e.from)} ${e.type} ${nodeText(e.to)}${p ? `, ${p}` : ''}`;
    view.mark({ nodes: new Map([[e.from, 'path'], [e.to, 'path']]), edges: new Map([[i, 'path']]), dim: true });
}

/** A click on a node, or on the background with null. */
function pickNode(i) {
    stop();
    unmarkRows();
    if (i === null) { $('picked').textContent = ''; view.mark(); return; }
    const n = sample.graph.nodes[i];
    const near = { nodes: new Map([[i, 'path']]), edges: new Map(), dim: true };
    sample.graph.edges.forEach((e, k) => {
        if (e.from !== i && e.to !== i) return;
        near.edges.set(k, 'try');
        for (const other of [e.from, e.to]) if (other !== i) near.nodes.set(other, 'try');
    });
    view.mark(near);
    let used = '';
    if (run) {
        const places = run.result.nodeSpans.length;
        const rows = run.result.paths.flatMap((p, r) => (p.slice(0, places).includes(i) ? [r] : []));
        for (const r of rows) $('results').tBodies[0]?.rows[r]?.classList.add('on');
        used = `, and is in ${count(rows.length, 'row')} of the results`;
    }
    $('picked').textContent = `(:${n.label} {${propText(n.props)}}) has ${count(near.edges.size, 'relationship')}${used}.`;
}

// ---------- Asking ----------

async function starter(i) {
    const q = sample.queries[i];
    $('query').value = q.text;
    [...$('starters').children].forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
    if (!(await ask())) return;
    $('starterNotice').textContent = q.notice;
    $('starterNotice').hidden = false;
}

function clearAnswer() {
    stop();
    run = null;
    step = -1;
    for (const id of ['queryError', 'starterNotice', 'player', 'sqlPair']) $(id).hidden = true;
    for (const id of ['queryNotes', 'results', 'sqlNotes']) $(id).replaceChildren();
    $('picked').textContent = '';
    $('resultSummary').textContent = 'Run a query to see its rows.';
    $('sqlSummary').textContent = 'Run a query to see it as SQL.';
    view.mark();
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
    const mine = ++turn;
    clearAnswer();
    const text = $('query').value;
    $('run').disabled = true;
    // Only a slow query needs a way out.
    const slow = setTimeout(() => { $('cancel').hidden = false; $('resultSummary').textContent = 'Running.'; }, 300);
    try {
        const result = await engine.query(text, { start: $('startEnd').value, maxEvents: MAX_EVENTS, maxRows: MAX_ROWS });
        const sql = result.error ? null : await engine.sql(text);
        if (mine !== turn) return false;
        if (result.error) { showError(result.error); return false; }
        run = { text, result, sql, steps: readSteps(result, text, sample.graph, nodeName) };
        showResults();
        showSql();
        showPlayer();
        return true;
    } catch (e) {
        if (mine === turn) showError({ message: e.message });
        return false;
    } finally {
        clearTimeout(slow);
        if (mine === turn) { $('run').disabled = false; $('cancel').hidden = true; }
    }
}

const STOPPED = { rows: `Stopped at ${count(MAX_ROWS, 'row')}, so this list is not complete.`, steps: 'Stopped at the step limit, so this list is not complete.' };

function showResults() {
    const { columns, rows, stop: why, notices, nodesChecked, edgesTried } = run.result;
    const shown = rows.slice(0, SHOWN_ROWS);
    $('resultSummary').textContent = [
        `${count(rows.length, 'row')}, after checking ${count(nodesChecked, 'node')} and trying ${count(edgesTried, 'relationship')}.`,
        STOPPED[why] ?? '', rows.length > shown.length ? `The first ${SHOWN_ROWS} are listed.` : '', rows.length ? 'Choose a row to see its path.' : ''
    ].filter(Boolean).join(' ');
    $('queryNotes').replaceChildren(...notices.map((n) => make('li', { textContent: n })));
    fillTable($('results'), columns, shown.map((r) => r.map(show)), pickRow);
}

function pickRow(i) {
    stop();
    unmarkRows();
    $('results').tBodies[0].rows[i].classList.add('on');
    const places = run.result.nodeSpans.length;
    const path = run.result.paths[i];
    const [nodes, edges] = [path.slice(0, places), path.slice(places)];
    view.mark({ nodes: new Map(nodes.map((n) => [n, 'path'])), edges: new Map(edges.map((e) => [e, 'path'])), dim: true });
    $('picked').textContent = nodes.map((n, k) => {
        if (k === edges.length) return nodeText(n);
        const e = sample.graph.edges[edges[k]];
        return `${nodeText(n)} ${e.from === n ? `-${e.type}->` : `<-${e.type}-`} `;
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
    $('sqlCypher').replaceChildren(...marked(text, sql.parts.map((p) => ({ from: p.query[0], to: p.query[1], key: p.kind + p.index }))));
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

// ---------- Steps ----------

function showPlayer() {
    const { steps, result, text } = run;
    $('player').hidden = steps.length === 0;
    if (!steps.length) return;
    $('seek').max = String(steps.length);
    $('patternText').replaceChildren(...marked(text, [
        ...result.nodeSpans.map(([from, to], i) => ({ from, to, key: `node${i}` })),
        ...result.relSpans.map(([from, to], i) => ({ from, to, key: `rel${i}` }))
    ]));
    goTo(-1);
}

function opening() {
    const { nodeSpans, startedLast } = run.result;
    if (nodeSpans.length === 1) return 'The search will look at every node. Press Step or Play.';
    const why = $('startEnd').value !== 'auto' ? '' : startedLast ? ', because fewer nodes fit that end' : ', because the other end is no smaller';
    return `The search will start from the ${startedLast ? 'last' : 'first'} node in the pattern${why}. Press Step or Play.`;
}

function goTo(next) {
    const { steps, result } = run;
    step = Math.max(-1, Math.min(next, steps.length - 1));
    const done = step === steps.length - 1;
    $('seek').value = String(step + 1);
    $('stepBack').disabled = $('toStart').disabled = step < 0;
    $('stepOn').disabled = $('nextRow').disabled = done;
    if (done) stop();
    unmarkRows();
    $('picked').textContent = '';

    const s = steps[step];
    for (const e of $('patternText').children) e.classList.toggle('on', Boolean(s?.part) && e.dataset.part === s.part.kind + s.part.index);
    const seen = steps.slice(0, step + 1);
    $('counts').textContent = `Step ${step + 1} of ${steps.length}. ${count(seen.filter((x) => x.edge !== null).length, 'relationship')} tried, `
        + `${count(seen.filter((x) => x.kind === 'row').length, 'match', 'matches')} found.${result.eventsCut ? ' The recording is cut short. The results are not.' : ''}`;
    if (!s) {
        $('sentence').textContent = opening();
        view.mark();
        return;
    }
    $('sentence').textContent = s.text;
    const nodes = new Map(s.path.nodes.map((n) => [n, 'path']));
    const edges = new Map(s.path.edges.map((e) => [e, 'path']));
    if (s.kind === 'no') {
        // A rejected node may already be on the path, as when a circle fails to close.
        if (!nodes.has(s.node)) nodes.set(s.node, 'no');
        if (s.edge !== null) edges.set(s.edge, 'no');
    } else if (s.kind === 'yes') {
        nodes.set(s.node, 'try');
        if (s.edge !== null) edges.set(s.edge, 'try');
    }
    view.mark({ nodes, edges, dim: true });
}

function stop() {
    clearInterval(timer);
    timer = null;
    $('play').textContent = 'Play';
}

function play() {
    if (timer) { stop(); return; }
    if (step === run.steps.length - 1) goTo(-1);
    $('play').textContent = 'Pause';
    timer = setInterval(() => goTo(step + 1), Number($('speed').value));
    goTo(step + 1);
}

function nextMatch() {
    stop();
    const k = run.steps.findIndex((s, i) => i > step && s.kind === 'row');
    goTo(k < 0 ? run.steps.length - 1 : k);
}

// ---------- Wiring ----------

function tabs() {
    const list = [...document.querySelectorAll('.gp-tabs [role="tab"]')];
    const choose = (tab) => {
        for (const t of list) {
            t.setAttribute('aria-selected', String(t === tab));
            t.tabIndex = t === tab ? 0 : -1;
            $(t.getAttribute('aria-controls')).hidden = t !== tab;
        }
    };
    list.forEach((t, i) => {
        t.addEventListener('click', () => choose(t));
        t.addEventListener('keydown', (ev) => {
            const move = { ArrowRight: 1, ArrowLeft: -1 }[ev.key];
            if (!move) return;
            const next = list[(i + move + list.length) % list.length];
            choose(next);
            next.focus();
        });
    });
}

async function save(kind, name, type) { downloadBlob(new Blob([(await engine.export(kind)).text], { type }), name); }

async function init() {
    $('sample').append(...SAMPLES.map((s) => make('option', { value: s.id, textContent: s.name })));
    tabs();
    $('sample').addEventListener('change', () => openSample($('sample').value));
    $('run').addEventListener('click', ask);
    $('cancel').addEventListener('click', () => engine.cancel());
    $('query').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); ask(); } });
    $('query').addEventListener('input', () => { for (const b of $('starters').children) b.setAttribute('aria-pressed', 'false'); });
    $('startEnd').addEventListener('change', ask);
    $('speed').addEventListener('change', () => { if (timer) { stop(); play(); } });
    $('play').addEventListener('click', play);
    $('toStart').addEventListener('click', () => { stop(); goTo(-1); });
    $('stepBack').addEventListener('click', () => { stop(); goTo(step - 1); });
    $('stepOn').addEventListener('click', () => { stop(); goTo(step + 1); });
    $('nextRow').addEventListener('click', nextMatch);
    $('seek').addEventListener('input', () => { stop(); goTo(Number($('seek').value) - 1); });
    $('zoomIn').addEventListener('click', () => view.zoom(0.8));
    $('zoomOut').addEventListener('click', () => view.zoom(1.25));
    $('zoomFit').addEventListener('click', () => view.fit());
    $('copySql').addEventListener('click', () => Clipboard.copy(run.sql.sql, $('copySql')));
    $('saveSql').addEventListener('click', () => save('sql', `${sample.id}.sql`, 'application/sql'));
    $('saveCypher').addEventListener('click', () => save('cypher', `${sample.id}.cypher`, 'text/plain'));
    $('viewLicenses').addEventListener('click', () => $('licenseDialog').showModal());
    $('closeLicenses').addEventListener('click', () => $('licenseDialog').close());

    let problem = null;
    try {
        const info = await engine.info();
        allowed = info.allowed;
        $('engineBuild').textContent = `Engine ${info.version}, build ${info.build}.`;
        if (!allowed) problem = 'The query engine is licensed to run on tools.jesse-anderson.net only, so queries are off at this address. You can still look around the sample graphs.';
    } catch (e) { problem = `${e.message} Queries are off, and the sample graphs can still be viewed.`; }
    if (problem) {
        $('banner').textContent = problem;
        $('banner').hidden = false;
        for (const id of ['run', 'saveSql', 'saveCypher']) $(id).disabled = true;
    }
    await openSample(SAMPLES[0].id);
    document.documentElement.dataset.ready = 'true';
}

window.GraphPlayground = { SAMPLES, engine, layout, nodeName, readSteps };

init();
