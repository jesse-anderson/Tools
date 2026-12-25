// Async client for the Constraint Lab WASM engine worker.
// Keeps heavy solves off the UI thread and parses JSON responses consistently.

let worker = null;
let nextId = 1;
const pending = new Map();
let versionCache = null;

function startWorker() {
    if (worker) return worker;
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.addEventListener('message', (event) => {
        const { id, result, elapsedMs, error } = event.data || {};
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        if (error) {
            entry.reject(new Error(error));
        } else {
            entry.resolve({ raw: result, elapsedMs: elapsedMs ?? 0 });
        }
    });
    w.addEventListener('error', (event) => {
        const msg = event?.message || 'Constraint engine worker stopped unexpectedly.';
        dropWorker(msg);
    });
    worker = w;
    return worker;
}

function dropWorker(reason) {
    if (worker) {
        worker.terminate();
        worker = null;
    }
    for (const entry of pending.values()) {
        entry.reject(new Error(reason));
    }
    pending.clear();
}

function callRaw(fn, args = []) {
    const w = startWorker();
    const id = nextId++;
    return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        w.postMessage({ id, fn, args });
    });
}

async function callJson(fn, args = []) {
    const { raw, elapsedMs } = await callRaw(fn, args);
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.error) {
        throw new Error(parsed.error);
    }
    return { data: parsed, raw, elapsedMs };
}

function stringifyArg(val) {
    return typeof val === 'string' ? val : JSON.stringify(val);
}

export async function initEngine() {
    const { raw } = await callRaw('__init__', []);
    versionCache = raw.version;
    return versionCache;
}

export function cancelPending() {
    dropWorker('Solve canceled.');
}

export const engine = {
    version() {
        return versionCache;
    },

    async engineVersion() {
        const { raw } = await callRaw('engineVersion', []);
        versionCache = raw;
        return raw;
    },

    async inkala2012SudokuGivens() {
        const { raw } = await callRaw('inkala2012SudokuGivens', []);
        return raw;
    },

    async benchmarkAmo(n, amoEncoding) {
        const { data } = await callJson('benchmarkAmoJson', [n, amoEncoding]);
        return data;
    },

    async buildNQueensCp(n) {
        const { data, raw } = await callJson('buildNQueensCpJson', [n]);
        return { model: data, json: raw };
    },

    async buildSudokuCp(givens) {
        const { data, raw } = await callJson('buildSudokuCpJson', [givens]);
        return { model: data, json: raw };
    },

    async buildInkala2012SudokuCp() {
        const { data, raw } = await callJson('buildInkala2012SudokuCpJson', []);
        return { model: data, json: raw };
    },

    async buildWorkerAssignmentCp() {
        const { data, raw } = await callJson('buildWorkerAssignmentCpJson', []);
        return { model: data, json: raw };
    },

    async buildBakeryScheduleCp() {
        const { data, raw } = await callJson('buildBakeryScheduleCpJson', []);
        return { model: data, json: raw };
    },

    async buildWyndorLp() {
        const { data, raw } = await callJson('buildWyndorLpJson', []);
        return { model: data, json: raw };
    },

    async buildKnapsackMip(values, weights, capacity, integer) {
        const { data, raw } = await callJson('buildKnapsackMipJson', [
            stringifyArg(values),
            stringifyArg(weights),
            Number(capacity),
            Boolean(integer)
        ]);
        return { model: data, json: raw };
    },

    async buildMinCostFlowPreset() {
        const { data, raw } = await callJson('buildMinCostFlowPresetJson', []);
        return { model: data, json: raw };
    },

    async buildLinearSumAssignmentPreset() {
        const { data, raw } = await callJson('buildLinearSumAssignmentPresetJson', []);
        return { model: data, json: raw };
    },

    async compileNQueensSat(n, amoEncoding = 'pairwise') {
        const { data } = await callJson('compileNQueensSatJson', [n, amoEncoding]);
        return data;
    },

    async compilePigeonholeSat(pigeons, holes, amoEncoding = 'pairwise') {
        const { data } = await callJson('compilePigeonholeSatJson', [pigeons, holes, amoEncoding]);
        return data;
    },

    async compileSudokuSat(givens, amoEncoding = 'pairwise') {
        const { data } = await callJson('compileSudokuSatJson', [givens, amoEncoding]);
        return data;
    },

    async solveCp(model, options = {}) {
        const { data, elapsedMs } = await callJson('solveCpJson', [stringifyArg(model), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveLcg(model, options = {}) {
        const { data, elapsedMs } = await callJson('solveLcgJson', [stringifyArg(model), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveSat(cnfModel, options = {}) {
        const { data, elapsedMs } = await callJson('solveSatJson', [stringifyArg(cnfModel), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveDimacs(dimacsText, options = {}) {
        const { data, elapsedMs } = await callJson('solveDimacs', [dimacsText, stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveColoring(graphModel, options = {}) {
        const { data, elapsedMs } = await callJson('solveColoringJson', [stringifyArg(graphModel), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveLp(lpModel, options = {}) {
        const { data, elapsedMs } = await callJson('solveLpJson', [stringifyArg(lpModel), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveMip(mipModel, options = {}) {
        const { data, elapsedMs } = await callJson('solveMipJson', [stringifyArg(mipModel), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveMaxFlow(flowModel, options = {}) {
        const { data, elapsedMs } = await callJson('solveMaxFlowJson', [stringifyArg(flowModel), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveBipartiteMatching(matchingModel, options = {}) {
        const { data, elapsedMs } = await callJson('solveBipartiteMatchingJson', [stringifyArg(matchingModel), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveMinCostFlow(mcfModel, options = {}) {
        const { data, elapsedMs } = await callJson('solveMinCostFlowJson', [stringifyArg(mcfModel), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async solveLinearSumAssignment(lsaModel, options = {}) {
        const { data, elapsedMs } = await callJson('solveLinearSumAssignmentJson', [stringifyArg(lsaModel), stringifyArg(options)]);
        return { ...data, elapsedMs };
    },

    async exportCpOrtools(model) {
        const { raw } = await callRaw('exportCpOrtools', [stringifyArg(model)]);
        return raw;
    },

    async exportSatOrtools(cnfModel) {
        const { raw } = await callRaw('exportSatOrtools', [stringifyArg(cnfModel)]);
        return raw;
    },

    async exportSatDimacs(cnfModel) {
        const { raw } = await callRaw('exportSatDimacs', [stringifyArg(cnfModel)]);
        return raw;
    },

    async exportColoringOrtools(graphModel, maxColors, minimize) {
        const { raw } = await callRaw('exportColoringOrtools', [
            stringifyArg(graphModel),
            Number(maxColors),
            Boolean(minimize)
        ]);
        return raw;
    },

    async exportLpOrtools(lpModel) {
        const { raw } = await callRaw('exportLpOrtools', [stringifyArg(lpModel)]);
        return raw;
    },

    async exportLpMathopt(lpModel) {
        const { raw } = await callRaw('exportLpMathopt', [stringifyArg(lpModel)]);
        return raw;
    },

    async exportFlowOrtools(flowModel) {
        const { raw } = await callRaw('exportFlowOrtools', [stringifyArg(flowModel)]);
        return raw;
    },

    async exportBipartiteMatchingOrtools(matchingModel) {
        const { raw } = await callRaw('exportBipartiteMatchingOrtools', [stringifyArg(matchingModel)]);
        return raw;
    },

    async exportMinCostFlowOrtools(mcfModel) {
        const { raw } = await callRaw('exportMinCostFlowOrtools', [stringifyArg(mcfModel)]);
        return raw;
    },

    async exportLinearSumAssignmentOrtools(lsaModel) {
        const { raw } = await callRaw('exportLinearSumAssignmentOrtools', [stringifyArg(lsaModel)]);
        return raw;
    }
};
