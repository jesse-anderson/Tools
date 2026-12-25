/* tslint:disable */
/* eslint-disable */

export function benchmarkAmoJson(n: number, amo_encoding: string): string;

export function buildBakeryScheduleCpJson(): string;

export function buildInkala2012SudokuCpJson(): string;

export function buildKnapsackMipJson(values_json: string, weights_json: string, capacity: number, integer: boolean): string;

export function buildLinearSumAssignmentPresetJson(): string;

export function buildMinCostFlowPresetJson(): string;

export function buildNQueensCpJson(n: number): string;

export function buildSudokuCpJson(givens: string): string;

export function buildWorkerAssignmentCpJson(): string;

export function buildWyndorLpJson(): string;

export function compileNQueensSatJson(n: number, amo_encoding: string): string;

export function compilePigeonholeSatJson(pigeons: number, holes: number, amo_encoding: string): string;

export function compileSudokuSatJson(givens: string, amo_encoding: string): string;

/**
 * Engine version, for the page's build stamp.
 */
export function engineVersion(): string;

export function exportBipartiteMatchingOrtools(model_json: string): string;

export function exportColoringOrtools(graph_json: string, max_colors: number, minimize: boolean): string;

export function exportCpOrtools(model_json: string): string;

export function exportFlowOrtools(model_json: string): string;

export function exportLinearSumAssignmentOrtools(model_json: string): string;

export function exportLpMathopt(model_json: string): string;

export function exportLpOrtools(model_json: string): string;

export function exportMinCostFlowOrtools(model_json: string): string;

export function exportSatDimacs(model_json: string): string;

export function exportSatOrtools(model_json: string): string;

export function inkala2012SudokuGivens(): string;

export function solveBipartiteMatchingJson(model_json: string, options_json: string): string;

export function solveColoringJson(graph_json: string, options_json: string): string;

export function solveCpJson(model_json: string, options_json: string): string;

export function solveDimacs(dimacs_text: string, options_json: string): string;

export function solveLcgJson(model_json: string, options_json: string): string;

export function solveLinearSumAssignmentJson(model_json: string, options_json: string): string;

export function solveLpJson(model_json: string, options_json: string): string;

export function solveMaxFlowJson(model_json: string, options_json: string): string;

export function solveMinCostFlowJson(model_json: string, options_json: string): string;

export function solveMipJson(model_json: string, options_json: string): string;

export function solveSatJson(model_json: string, options_json: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly benchmarkAmoJson: (a: number, b: number, c: number, d: number) => void;
    readonly buildBakeryScheduleCpJson: (a: number) => void;
    readonly buildInkala2012SudokuCpJson: (a: number) => void;
    readonly buildKnapsackMipJson: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly buildLinearSumAssignmentPresetJson: (a: number) => void;
    readonly buildMinCostFlowPresetJson: (a: number) => void;
    readonly buildNQueensCpJson: (a: number, b: number) => void;
    readonly buildSudokuCpJson: (a: number, b: number, c: number) => void;
    readonly buildWorkerAssignmentCpJson: (a: number) => void;
    readonly buildWyndorLpJson: (a: number) => void;
    readonly compileNQueensSatJson: (a: number, b: number, c: number, d: number) => void;
    readonly compilePigeonholeSatJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly compileSudokuSatJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly engineVersion: (a: number) => void;
    readonly exportBipartiteMatchingOrtools: (a: number, b: number, c: number) => void;
    readonly exportColoringOrtools: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly exportCpOrtools: (a: number, b: number, c: number) => void;
    readonly exportFlowOrtools: (a: number, b: number, c: number) => void;
    readonly exportLinearSumAssignmentOrtools: (a: number, b: number, c: number) => void;
    readonly exportLpMathopt: (a: number, b: number, c: number) => void;
    readonly exportLpOrtools: (a: number, b: number, c: number) => void;
    readonly exportMinCostFlowOrtools: (a: number, b: number, c: number) => void;
    readonly exportSatDimacs: (a: number, b: number, c: number) => void;
    readonly exportSatOrtools: (a: number, b: number, c: number) => void;
    readonly inkala2012SudokuGivens: (a: number) => void;
    readonly solveBipartiteMatchingJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveColoringJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveCpJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveDimacs: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveLcgJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveLinearSumAssignmentJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveLpJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveMaxFlowJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveMinCostFlowJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveMipJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly solveSatJson: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
