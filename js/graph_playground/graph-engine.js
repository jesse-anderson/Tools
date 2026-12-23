// The page's side of the graph engine. Each call returns a promise.
// The engine is a closed binary under its own terms: see WASM/LICENSE.txt.

export class GraphEngine {
    #worker = null;
    #waiting = new Map();
    #next = 1;
    #graph = null;

    #start() {
        const worker = new Worker(new URL('./graph-worker.js', import.meta.url), { type: 'module' });
        worker.addEventListener('message', ({ data }) => {
            const call = this.#waiting.get(data.id);
            this.#waiting.delete(data.id);
            if (data.broken) this.#drop('The graph engine stopped and was restarted.');
            if (data.failed) call?.reject(new Error(data.failed)); else call?.resolve(data.result);
        });
        worker.addEventListener('error', () => this.#drop('The graph engine could not start.'));
        this.#worker = worker;
        if (this.#graph) this.#send('load', this.#graph).catch(() => {});
    }

    #drop(reason) {
        this.#worker?.terminate();
        this.#worker = null;
        const waiting = [...this.#waiting.values()];
        this.#waiting.clear();
        for (const call of waiting) call.reject(new Error(reason));
    }

    #send(op, data) {
        if (!this.#worker) this.#start();
        const id = this.#next++;
        return new Promise((resolve, reject) => {
            this.#waiting.set(id, { resolve, reject });
            // The worker reads the address itself; only whether this is the top window comes from here.
            this.#worker.postMessage({ id, op, data, top: self.top === self.self });
        });
    }

    /** nodes: [{ label, props }], edges: [{ from, to, type, props }], ends by position in nodes. */
    async load(graph) {
        const result = await this.#send('load', graph);
        if (!result.error) this.#graph = graph;
        return result;
    }

    query(text, options = {}) { return this.#send('query', { ...options, text }); }
    walk(kind, start, options = {}) { return this.#send('walk', { ...options, kind, start }); }
    /** The same question in SQL: { sql, parts, once, notes }, or { untranslated } with the reason. */
    sql(text) { return this.#send('sql', { text }); }
    /** kind: 'tables' for the definitions, 'sql' or 'cypher' for the whole graph as a script. */
    export(kind) { return this.#send('export', { kind }); }
    /** Catalog of graph algorithms supported by the engine. */
    algorithms() { return this.#send('algorithms'); }
    info() { return this.#send('info'); }

    /** Stop whatever is running. The graph is loaded again on the next call. */
    cancel() { this.#drop('Canceled.'); }
}
