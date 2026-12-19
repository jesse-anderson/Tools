// Module Web Worker for hierarchical clustering traces (Girvan-Newman, agglomerative,
// and walktrap) and degree-matched null-model runs so heavy jobs do not block the UI thread.

let wasmModule = null;
let initPromise = null;

async function ensureWasm() {
    if (wasmModule) return wasmModule;
    if (initPromise) return initPromise;

    initPromise = (async () => {
        const baseUrl = new URL('.', import.meta.url);
        const wrapperUrl = new URL('WASM/graph_clustering.js', baseUrl);
        const wasmUrl = new URL('WASM/graph_clustering_bg.wasm', baseUrl);

        const mod = await import(wrapperUrl.href);
        const resp = await fetch(wasmUrl.href);
        if (!resp.ok) {
            throw new Error(`Failed to fetch clustering WASM in worker (${resp.status})`);
        }
        const bytes = await resp.arrayBuffer();
        await mod.default({ module_or_path: bytes });
        wasmModule = mod;
        return wasmModule;
    })();

    try {
        return await initPromise;
    } catch (err) {
        initPromise = null;
        throw err;
    }
}

function countUnique(arr) {
    const seen = new Set();
    for (let i = 0; i < arr.length; i++) seen.add(arr[i]);
    return seen.size;
}

function runAlgorithmDirect(wasm, algorithm, n, edges, resolution, opts = {}) {
    if (algorithm === 'agglomerative') {
        return wasm.agglomerative(
            n,
            edges,
            (opts.metric ?? 0) >>> 0,
            (opts.linkage ?? 0) >>> 0,
            resolution,
            (opts.targetK ?? 0) >>> 0
        );
    }
    if (algorithm === 'walktrap') {
        return wasm.walktrap(n, edges, (opts.steps ?? 4) >>> 0, resolution);
    }
    return wasm.girvanNewman(n, edges, resolution);
}

function runAlgorithmTrace(wasm, algorithm, n, edges, resolution, granularity, maxFrames, opts = {}) {
    if (algorithm === 'agglomerative') {
        return wasm.agglomerativeTrace(
            n,
            edges,
            (opts.metric ?? 0) >>> 0,
            (opts.linkage ?? 0) >>> 0,
            resolution,
            (opts.targetK ?? 0) >>> 0,
            granularity >>> 0,
            maxFrames >>> 0
        );
    }
    if (algorithm === 'walktrap') {
        return wasm.walktrapTrace(
            n,
            edges,
            (opts.steps ?? 4) >>> 0,
            resolution,
            granularity >>> 0,
            maxFrames >>> 0
        );
    }
    return wasm.girvanNewmanTrace(n, edges, resolution, granularity >>> 0, maxFrames >>> 0);
}

self.addEventListener('message', async (event) => {
    const msg = event.data || {};
    const { type, requestId } = msg;

    try {
        const wasm = await ensureWasm();

        if (type === 'runTrace') {
            const algorithm = msg.algorithm || 'girvan_newman';
            const edges = msg.edges instanceof Uint32Array ? msg.edges : new Uint32Array(msg.edges);
            const raw = runAlgorithmTrace(
                wasm,
                algorithm,
                msg.n,
                edges,
                Number(msg.resolution),
                msg.granularity >>> 0,
                (msg.maxFrames || 0) >>> 0,
                msg.algoOpts || {}
            );
            const trace = JSON.parse(raw);
            const membership = new Uint32Array(trace.membership || []);
            const connected = Boolean(wasm.allCommunitiesConnected(msg.n, edges, membership));
            self.postMessage({
                type: 'traceResult',
                requestId,
                algorithm,
                trace,
                connected
            });
            return;
        }

        if (type === 'runNullModel') {
            const algorithm = msg.algorithm || 'girvan_newman';
            const algoOpts = msg.algoOpts || {};
            const edges = msg.edges instanceof Uint32Array ? msg.edges : new Uint32Array(msg.edges);
            const n = msg.n;
            const resolution = Number(msg.resolution);
            const draws = Math.max(1, Math.min(20, Math.round(msg.draws || 1)));
            const startSeed = Math.max(1, Math.round(Number(msg.seed) || 1));
            const swapsPerEdge = Math.max(1, Math.round(Number(msg.swapsPerEdge) || 10));
            const realQ = Number(msg.realQ);

            const nullQs = [];
            const nullCommunities = [];
            let sumQ = 0;
            let minQ = Infinity;
            let maxQ = -Infinity;

            for (let i = 0; i < draws; i++) {
                const drawSeed = startSeed + i;
                const rewiredEdges = wasm.rewire(n, edges, drawSeed >>> 0, swapsPerEdge >>> 0);
                const nullMembership = runAlgorithmDirect(wasm, algorithm, n, rewiredEdges, resolution, algoOpts);
                const q = wasm.modularity(n, rewiredEdges, nullMembership, resolution);
                nullQs.push(q);
                nullCommunities.push(countUnique(nullMembership));
                sumQ += q;
                if (q < minQ) minQ = q;
                if (q > maxQ) maxQ = q;
            }

            const nullQMean = sumQ / draws;
            self.postMessage({
                type: 'nullModelResult',
                requestId,
                nullModel: {
                    algorithm,
                    resolution,
                    seed: startSeed,
                    swapsPerEdge,
                    numDraws: draws,
                    draws: nullQs,
                    realQ,
                    nullQ: nullQMean,
                    nullQMean,
                    nullQMin: minQ,
                    nullQMax: maxQ,
                    deltaQ: realQ - nullQMean,
                    marginAboveMax: realQ - maxQ,
                    exceedsRange: realQ > maxQ,
                    nullCommunities,
                    edgeCount: edges.length / 2
                }
            });
            return;
        }

        self.postMessage({
            type: 'error',
            requestId,
            message: `Unknown worker message type: ${type}`
        });
    } catch (err) {
        self.postMessage({
            type: 'error',
            requestId,
            message: err && err.message ? err.message : String(err)
        });
    }
});
