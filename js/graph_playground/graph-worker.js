// Runs the graph engine off the page thread. One message in, one reply out.

const KINDS = ['checkNode', 'tryEdge', 'alreadyUsed', 'wrongEdge', 'wrongNode', 'whereFails', 'bound', 'back', 'row'];
const START = { auto: 0, first: 1, last: 2 };
const WALK = { bfs: 0, dfs: 1, fewestHops: 2 };
const FOLLOW = { out: 0, in: 1, both: 2 };
const OP = { load: 0, query: 1, walk: 2, info: 3, sql: 4, export: 5, algorithms: 6 };
const EXPORT = { tables: 0, sql: 1, cypher: 2 };

const utf8 = new TextEncoder();
let engine = null;
// The page says whether it is the top window; the three address readings below
// come straight from this worker's own location, which shares the page's origin.
let topWindow = false;

async function start() {
    const response = await fetch(new URL('./WASM/graph_engine.wasm', import.meta.url));
    if (!response.ok) throw new Error(`The graph engine did not load (${response.status}).`);
    const page = {
        reading(which, ptr, room) {
            const text = utf8.encode([self.location.protocol, self.location.hostname, self.location.href][which] ?? '');
            if (text.length > room) return 0;
            new Uint8Array(engine.memory.buffer, ptr, text.length).set(text);
            return text.length;
        },
        at_top: () => (topWindow ? 1 : 0)
    };
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), { page });
    engine = instance.exports;
}

// Little-endian request bytes, matching wire.rs in the engine.
class Writer {
    constructor() { this.bytes = new Uint8Array(1024); this.view = new DataView(this.bytes.buffer); this.at = 0; }
    room(n) {
        if (this.at + n <= this.bytes.length) return;
        const next = new Uint8Array(Math.max(this.bytes.length * 2, this.at + n));
        next.set(this.bytes);
        this.bytes = next;
        this.view = new DataView(next.buffer);
    }
    u32(n) { this.room(4); this.view.setUint32(this.at, n, true); this.at += 4; }
    f64(n) { this.room(8); this.view.setFloat64(this.at, n, true); this.at += 8; }
    text(s) { const b = utf8.encode(s); this.u32(b.length); this.room(b.length); this.bytes.set(b, this.at); this.at += b.length; }
}

// A whole number is an integer. Write { float: 1 } for 1.0.
function writeValue(w, v, name) {
    if (v === null || v === undefined) w.u32(0);
    else if (typeof v === 'boolean') { w.u32(1); w.u32(v ? 1 : 0); }
    else if (typeof v === 'string') { w.u32(4); w.u32(name(v)); }
    else if (typeof v === 'number' && Number.isSafeInteger(v)) { w.u32(2); w.f64(v); }
    else if (typeof v === 'number' && Number.isFinite(v) && !Number.isInteger(v)) { w.u32(3); w.f64(v); }
    else if (typeof v === 'object' && Number.isFinite(v.float)) { w.u32(3); w.f64(v.float); }
    else throw new Error('A property must be text, true or false, or a number the engine can hold exactly.');
}

function encodeGraph({ nodes, edges }) {
    const names = new Map();
    const name = (s) => { if (!names.has(s)) names.set(s, names.size); return names.get(s); };
    const body = new Writer();
    const props = (p = {}) => {
        const list = Object.entries(p);
        body.u32(list.length);
        for (const [k, v] of list) { body.u32(name(k)); writeValue(body, v, name); }
    };
    body.u32(nodes.length);
    for (const n of nodes) { body.u32(name(n.label)); props(n.props); }
    body.u32(edges.length);
    for (const e of edges) {
        for (const end of [e.from, e.to]) if (!(Number.isInteger(end) && end >= 0 && end < nodes.length)) throw new Error('A relationship points to a node that does not exist.');
        body.u32(e.from); body.u32(name(e.type)); body.u32(e.to); props(e.props);
    }
    const w = new Writer();
    w.u32(names.size);
    for (const s of names.keys()) w.text(s);
    w.room(body.at);
    w.bytes.set(body.bytes.subarray(0, body.at), w.at);
    w.at += body.at;
    return w;
}

function call(op, w) {
    const ptr = engine.alloc(w.at);
    new Uint8Array(engine.memory.buffer, ptr, w.at).set(w.bytes.subarray(0, w.at));
    const reply = engine.call(op, ptr, w.at) >>> 0;
    const [total, jsonLength, eventCount] = new Uint32Array(engine.memory.buffer.slice(reply, reply + 12));
    const bytes = engine.memory.buffer.slice(reply + 12, reply + total);
    engine.release(reply, total);
    const result = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 0, jsonLength)));
    // Three words an event: kind, depth and path length packed, node, relationship.
    if (eventCount) result.events = new Uint32Array(bytes.slice(jsonLength));
    return result;
}

function request(op, data) {
    if (op === 'load') return call(OP.load, encodeGraph(data));
    const w = new Writer();
    if (op === 'query') {
        w.u32(START[data.start ?? 'auto']);
        w.u32(data.maxRows ?? 100_000);
        w.f64(data.maxSteps ?? 100_000_000);
        w.u32(data.maxEvents ?? 0);
        w.text(data.text);
    } else if (op === 'walk') {
        w.u32(WALK[data.kind]); w.u32(data.start); w.u32(data.end ?? 0); w.u32(FOLLOW[data.follow ?? 'out']);
    } else if (op === 'sql') w.text(data.text);
    else if (op === 'export') w.u32(EXPORT[data.kind]);
    const result = call(OP[op], w);
    if (op === 'info') result.kinds = KINDS;
    return result;
}

const ready = start();

self.addEventListener('message', async ({ data: { id, op, data, top } }) => {
    try {
        topWindow = top === true;
        await ready;
        const result = request(op, data);
        self.postMessage({ id, result }, result.events ? [result.events.buffer] : []);
    } catch (e) {
        // A trap leaves the engine unusable, so the page must start a new worker.
        self.postMessage({ id, failed: e.message, broken: !engine || e instanceof WebAssembly.RuntimeError });
    }
});
