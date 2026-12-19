// Module Web Worker for hierarchical and spectral clustering traces, ARI seed
// stability sweeps, and degree-matched null-model runs so heavy jobs stay off the UI thread.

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

function runAlgorithmDirect(wasm, algorithm, n, edges, seed, resolution, opts = {}) {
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
    if (algorithm === 'spectral' || algorithm === 'spectral_kmeans') {
        return wasm.spectralKmeans(n, edges, (opts.k ?? 0) >>> 0, seed >>> 0, resolution);
    }
    return wasm.girvanNewman(n, edges, resolution);
}

function runAlgorithmTrace(wasm, algorithm, n, edges, seed, resolution, granularity, maxFrames, opts = {}) {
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
    if (algorithm === 'spectral' || algorithm === 'spectral_kmeans') {
        return wasm.spectralKmeansTrace(
            n,
            edges,
            (opts.k ?? 0) >>> 0,
            seed >>> 0,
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
            const seed = Math.max(1, Math.round(Number(msg.seed) || 1));
            const raw = runAlgorithmTrace(
                wasm,
                algorithm,
                msg.n,
                edges,
                seed,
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

        if (type === 'runStability') {
            const algorithm = msg.algorithm || 'spectral';
            const algoOpts = msg.algoOpts || {};
            const edges = msg.edges instanceof Uint32Array ? msg.edges : new Uint32Array(msg.edges);
            const n = msg.n;
            const resolution = Number(msg.resolution);
            const count = Math.max(2, Math.min(60, Math.round(msg.numSeeds || 20)));
            const start = Math.max(1, Math.round(Number(msg.baseSeed) || 1));

            const partitions = [];
            const modularities = [];
            const communityCounts = [];
            let disconnectedRuns = 0;

            for (let i = 0; i < count; i++) {
                const seed = start + i;
                const membership = runAlgorithmDirect(wasm, algorithm, n, edges, seed, resolution, algoOpts);
                partitions.push(membership);
                modularities.push(wasm.modularity(n, edges, membership, resolution));
                communityCounts.push(countUnique(membership));
                if (!wasm.allCommunitiesConnected(n, edges, membership)) {
                    disconnectedRuns++;
                }
            }

            const pairs = [];
            let sum = 0;
            let min = Infinity;
            let max = -Infinity;
            for (let i = 0; i < count; i++) {
                for (let j = i + 1; j < count; j++) {
                    const ari = wasm.adjustedRandIndex(partitions[i], partitions[j]);
                    pairs.push(ari);
                    sum += ari;
                    if (ari < min) min = ari;
                    if (ari > max) max = ari;
                }
            }

            const mean = pairs.length ? sum / pairs.length : 1;
            const binCount = 10;
            const bins = new Array(binCount).fill(0);
            for (const v of pairs) {
                const clamped = Math.max(0, Math.min(1, v));
                const idx = clamped >= 1 ? binCount - 1 : Math.floor(clamped * binCount);
                bins[idx]++;
            }

            let verdict = 'low';
            if (mean >= 0.85) verdict = 'high';
            else if (mean >= 0.55) verdict = 'moderate';

            self.postMessage({
                type: 'stabilityResult',
                requestId,
                stability: {
                    algorithm,
                    resolution,
                    numSeeds: count,
                    baseSeed: start,
                    pairCount: pairs.length,
                    mean,
                    min,
                    max,
                    bins,
                    disconnectedRuns,
                    verdict,
                    qMin: Math.min(...modularities),
                    qMax: Math.max(...modularities),
                    kMin: Math.min(...communityCounts),
                    kMax: Math.max(...communityCounts)
                }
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
                const nullMembership = runAlgorithmDirect(wasm, algorithm, n, rewiredEdges, drawSeed, resolution, algoOpts);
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
