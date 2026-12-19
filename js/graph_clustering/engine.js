// Loads the proprietary WASM clustering artifact and exposes Louvain, Leiden,
// Girvan-Newman, agglomerative, walktrap, spectral, label propagation, modularity,
// ARI, rewire, and connectivity.

let wasmModule = null;
let initPromise = null;

function toUint32(arr) {
    return arr instanceof Uint32Array ? arr : new Uint32Array(arr);
}

export async function initEngine() {
    if (wasmModule) return wasmModule;
    if (initPromise) return initPromise;

    initPromise = (async () => {
        const baseUrl = new URL('.', import.meta.url);
        const wrapperUrl = new URL('WASM/graph_clustering.js', baseUrl);
        const wasmUrl = new URL('WASM/graph_clustering_bg.wasm', baseUrl);

        const mod = await import(wrapperUrl.href);
        const resp = await fetch(wasmUrl.href);
        if (!resp.ok) {
            throw new Error(`Failed to fetch clustering WASM (${resp.status})`);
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

function requireWasm() {
    if (!wasmModule) {
        throw new Error('Clustering engine has not finished initializing');
    }
    return wasmModule;
}

export const engine = {
    version() {
        return requireWasm().engine_version();
    },

    louvain(n, edges, seed, resolution) {
        return requireWasm().louvain(n, toUint32(edges), seed >>> 0, Number(resolution));
    },

    leiden(n, edges, seed, resolution) {
        return requireWasm().leiden(n, toUint32(edges), seed >>> 0, Number(resolution));
    },

    girvanNewman(n, edges, resolution) {
        return requireWasm().girvanNewman(n, toUint32(edges), Number(resolution));
    },

    agglomerative(n, edges, metric, linkage, resolution, targetK = 0) {
        return requireWasm().agglomerative(
            n,
            toUint32(edges),
            metric >>> 0,
            linkage >>> 0,
            Number(resolution),
            targetK >>> 0
        );
    },

    walktrap(n, edges, steps, resolution) {
        return requireWasm().walktrap(n, toUint32(edges), steps >>> 0, Number(resolution));
    },

    spectralKmeans(n, edges, k, seed, resolution) {
        return requireWasm().spectralKmeans(
            n,
            toUint32(edges),
            (k ?? 0) >>> 0,
            seed >>> 0,
            Number(resolution)
        );
    },

    labelPropagation(n, edges, seed) {
        return requireWasm().labelPropagation(n, toUint32(edges), seed >>> 0);
    },

    runAlgorithm(algorithm, n, edges, seed, resolution, opts = {}) {
        if (algorithm === 'louvain') {
            return this.louvain(n, edges, seed, resolution);
        }
        if (algorithm === 'leiden') {
            return this.leiden(n, edges, seed, resolution);
        }
        if (algorithm === 'girvan_newman') {
            return this.girvanNewman(n, edges, resolution);
        }
        if (algorithm === 'agglomerative') {
            return this.agglomerative(
                n,
                edges,
                opts.metric ?? 0,
                opts.linkage ?? 0,
                resolution,
                opts.targetK ?? 0
            );
        }
        if (algorithm === 'walktrap') {
            return this.walktrap(n, edges, opts.steps ?? 4, resolution);
        }
        if (algorithm === 'spectral' || algorithm === 'spectral_kmeans') {
            return this.spectralKmeans(n, edges, opts.k ?? 0, seed, resolution);
        }
        if (algorithm === 'label_propagation') {
            return this.labelPropagation(n, edges, seed);
        }
        throw new Error(`Unsupported algorithm: ${algorithm}`);
    },

    modularity(n, edges, membership, resolution) {
        return requireWasm().modularity(n, toUint32(edges), toUint32(membership), Number(resolution));
    },

    adjustedRandIndex(a, b) {
        return requireWasm().adjustedRandIndex(toUint32(a), toUint32(b));
    },

    rewire(n, edges, seed, swapsPerEdge) {
        return requireWasm().rewire(n, toUint32(edges), seed >>> 0, swapsPerEdge >>> 0);
    },

    allCommunitiesConnected(n, edges, membership) {
        return Boolean(requireWasm().allCommunitiesConnected(n, toUint32(edges), toUint32(membership)));
    },

    louvainTrace(n, edges, seed, resolution, granularity = 1, maxFrames = 0) {
        const raw = requireWasm().louvainTrace(
            n,
            toUint32(edges),
            seed >>> 0,
            Number(resolution),
            granularity >>> 0,
            maxFrames >>> 0
        );
        return JSON.parse(raw);
    },

    leidenTrace(n, edges, seed, resolution, granularity = 1, maxFrames = 0) {
        const raw = requireWasm().leidenTrace(
            n,
            toUint32(edges),
            seed >>> 0,
            Number(resolution),
            granularity >>> 0,
            maxFrames >>> 0
        );
        return JSON.parse(raw);
    },

    girvanNewmanTrace(n, edges, resolution, granularity = 1, maxFrames = 0) {
        const raw = requireWasm().girvanNewmanTrace(
            n,
            toUint32(edges),
            Number(resolution),
            granularity >>> 0,
            maxFrames >>> 0
        );
        return JSON.parse(raw);
    },

    agglomerativeTrace(n, edges, metric, linkage, resolution, targetK = 0, granularity = 1, maxFrames = 0) {
        const raw = requireWasm().agglomerativeTrace(
            n,
            toUint32(edges),
            metric >>> 0,
            linkage >>> 0,
            Number(resolution),
            targetK >>> 0,
            granularity >>> 0,
            maxFrames >>> 0
        );
        return JSON.parse(raw);
    },

    walktrapTrace(n, edges, steps, resolution, granularity = 1, maxFrames = 0) {
        const raw = requireWasm().walktrapTrace(
            n,
            toUint32(edges),
            steps >>> 0,
            Number(resolution),
            granularity >>> 0,
            maxFrames >>> 0
        );
        return JSON.parse(raw);
    },

    spectralKmeansTrace(n, edges, k, seed, resolution, granularity = 1, maxFrames = 0) {
        const raw = requireWasm().spectralKmeansTrace(
            n,
            toUint32(edges),
            (k ?? 0) >>> 0,
            seed >>> 0,
            Number(resolution),
            granularity >>> 0,
            maxFrames >>> 0
        );
        return JSON.parse(raw);
    },

    labelPropagationTrace(n, edges, seed, resolution, granularity = 1, maxFrames = 0) {
        const raw = requireWasm().labelPropagationTrace(
            n,
            toUint32(edges),
            seed >>> 0,
            Number(resolution),
            granularity >>> 0,
            maxFrames >>> 0
        );
        return JSON.parse(raw);
    },

    runTrace(algorithm, n, edges, seed, resolution, granularity = 1, maxFrames = 0, opts = {}) {
        if (algorithm === 'louvain') {
            return this.louvainTrace(n, edges, seed, resolution, granularity, maxFrames);
        }
        if (algorithm === 'leiden') {
            return this.leidenTrace(n, edges, seed, resolution, granularity, maxFrames);
        }
        if (algorithm === 'girvan_newman') {
            return this.girvanNewmanTrace(n, edges, resolution, granularity, maxFrames);
        }
        if (algorithm === 'agglomerative') {
            return this.agglomerativeTrace(
                n,
                edges,
                opts.metric ?? 0,
                opts.linkage ?? 0,
                resolution,
                opts.targetK ?? 0,
                granularity,
                maxFrames
            );
        }
        if (algorithm === 'walktrap') {
            return this.walktrapTrace(n, edges, opts.steps ?? 4, resolution, granularity, maxFrames);
        }
        if (algorithm === 'spectral' || algorithm === 'spectral_kmeans') {
            return this.spectralKmeansTrace(n, edges, opts.k ?? 0, seed, resolution, granularity, maxFrames);
        }
        if (algorithm === 'label_propagation') {
            return this.labelPropagationTrace(n, edges, seed, resolution, granularity, maxFrames);
        }
        throw new Error(`Unsupported algorithm: ${algorithm}`);
    }
};
