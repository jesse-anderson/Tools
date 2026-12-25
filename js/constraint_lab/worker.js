// Runs the Constraint Lab WASM engine off the main thread.
// Receives RPC messages { id, fn, args } and posts back { id, result, elapsedMs } or { id, error }.

let wasmMod = null;
let initPromise = null;

async function ensureInit() {
    if (wasmMod) return wasmMod;
    if (initPromise) return initPromise;

    initPromise = (async () => {
        const baseUrl = new URL('.', import.meta.url);
        const wrapperUrl = new URL('WASM/constraint_engine.js', baseUrl);
        const wasmUrl = new URL('WASM/constraint_engine_bg.wasm', baseUrl);

        const mod = await import(wrapperUrl.href);
        const resp = await fetch(wasmUrl.href);
        if (!resp.ok) {
            throw new Error(`Failed to fetch constraint engine WASM (${resp.status})`);
        }
        const bytes = await resp.arrayBuffer();
        await mod.default({ module_or_path: bytes });
        wasmMod = mod;
        return wasmMod;
    })();

    try {
        return await initPromise;
    } catch (err) {
        initPromise = null;
        throw err;
    }
}

const ALLOWED_FNS = new Set([
    'engineVersion',
    'inkala2012SudokuGivens',
    'benchmarkAmoJson',
    'buildBakeryScheduleCpJson',
    'buildInkala2012SudokuCpJson',
    'buildKnapsackMipJson',
    'buildLinearSumAssignmentPresetJson',
    'buildMinCostFlowPresetJson',
    'buildNQueensCpJson',
    'buildSudokuCpJson',
    'buildWorkerAssignmentCpJson',
    'buildWyndorLpJson',
    'compileNQueensSatJson',
    'compilePigeonholeSatJson',
    'compileSudokuSatJson',
    'exportBipartiteMatchingOrtools',
    'exportColoringOrtools',
    'exportCpOrtools',
    'exportFlowOrtools',
    'exportLinearSumAssignmentOrtools',
    'exportLpMathopt',
    'exportLpOrtools',
    'exportMinCostFlowOrtools',
    'exportSatDimacs',
    'exportSatOrtools',
    'solveBipartiteMatchingJson',
    'solveColoringJson',
    'solveCpJson',
    'solveDimacs',
    'solveLcgJson',
    'solveLinearSumAssignmentJson',
    'solveLpJson',
    'solveMaxFlowJson',
    'solveMinCostFlowJson',
    'solveMipJson',
    'solveSatJson'
]);

self.addEventListener('message', async (event) => {
    const { id, fn, args } = event.data || {};
    try {
        const mod = await ensureInit();
        if (fn === '__init__') {
            self.postMessage({ id, result: { version: mod.engineVersion() }, elapsedMs: 0 });
            return;
        }
        if (!ALLOWED_FNS.has(fn) || typeof mod[fn] !== 'function') {
            throw new Error(`Unknown engine function: ${fn}`);
        }
        const t0 = performance.now();
        const result = mod[fn](...(args || []));
        const elapsedMs = performance.now() - t0;
        self.postMessage({ id, result, elapsedMs });
    } catch (err) {
        self.postMessage({
            id,
            error: err instanceof Error ? err.message : String(err)
        });
    }
});
