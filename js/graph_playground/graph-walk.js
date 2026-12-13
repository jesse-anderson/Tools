// Walking by hand, and the walk written as Cypher. Pure.
// A trail is { nodes: [...], edges: [...] }, one more node than edges.

export const MAX_HOPS = 5;

const SAFE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const word = (s) => (SAFE.test(s) ? s : `\`${s}\``);
// A name with a backquote in it cannot be written in this subset.
const writable = (s) => !s.includes('`');

export function literal(v) {
    if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
    return typeof v === 'object' && v ? `${v.float}.0` : String(v);
}

/** Every relationship of a node, as { edge, to, out }. One to itself is listed once. */
export function ways(graph, node) {
    const list = [];
    graph.edges.forEach((e, i) => {
        if (e.from === node) list.push({ edge: i, to: e.to, out: true });
        else if (e.to === node) list.push({ edge: i, to: e.from, out: false });
    });
    return list;
}

/** A property that singles the node out, preferring its name. */
function pin(graph, node) {
    const { props = {} } = graph.nodes[node];
    const key = props.name !== undefined ? 'name' : Object.keys(props).find(writable);
    return key === undefined ? '' : ` {${word(key)}: ${literal(props[key])}}`;
}

/**
 * The trail as a query. pinned keeps the first node as the one that was chosen;
 * otherwise the query asks for the same shape anywhere.
 */
export function toCypher(graph, trail, pinned) {
    const names = new Map();
    const part = (n) => {
        if (names.has(n)) return `(${names.get(n)})`;
        const v = String.fromCharCode(97 + names.size);
        names.set(n, v);
        const { label } = graph.nodes[n];
        return `(${v}${writable(label) ? `:${word(label)}` : ''}${pinned && names.size === 1 ? pin(graph, n) : ''})`;
    };
    let text = `MATCH ${part(trail.nodes[0])}`;
    trail.edges.forEach((id, i) => {
        const e = graph.edges[id];
        const type = writable(e.type) ? `[:${word(e.type)}]` : '[]';
        const out = e.from === trail.nodes[i];
        text += `${out ? `-${type}->` : `<-${type}-`}${part(trail.nodes[i + 1])}`;
    });
    const named = (n) => graph.nodes[n].props?.name !== undefined;
    return `${text}\nRETURN ${[...names].map(([n, v]) => (named(n) ? `${v}.name` : v)).join(', ')}`;
}
