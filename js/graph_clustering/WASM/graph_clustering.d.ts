/* tslint:disable */
/* eslint-disable */

export function adjustedRandIndex(a: Uint32Array | number[], b: Uint32Array | number[]): number;

export function agglomerative(n: number, edges: Uint32Array | number[], metric: number, linkage: number, resolution: number, target_k: number): Uint32Array;

export function agglomerativeTrace(n: number, edges: Uint32Array | number[], metric: number, linkage: number, resolution: number, target_k: number, granularity: number, max_frames: number): string;

export function allCommunitiesConnected(n: number, edges: Uint32Array | number[], membership: Uint32Array | number[]): boolean;

export function engine_version(): number;

export function girvanNewman(n: number, edges: Uint32Array | number[], resolution: number): Uint32Array;

export function girvanNewmanTrace(n: number, edges: Uint32Array | number[], resolution: number, granularity: number, max_frames: number): string;

export function labelPropagation(n: number, edges: Uint32Array | number[], seed: number): Uint32Array;

export function labelPropagationTrace(n: number, edges: Uint32Array | number[], seed: number, resolution: number, granularity: number, max_frames: number): string;

export function leiden(n: number, edges: Uint32Array | number[], seed: number, resolution: number): Uint32Array;

export function leidenTrace(n: number, edges: Uint32Array | number[], seed: number, resolution: number, granularity: number, max_frames: number): string;

export function louvain(n: number, edges: Uint32Array | number[], seed: number, resolution: number): Uint32Array;

export function louvainTrace(n: number, edges: Uint32Array | number[], seed: number, resolution: number, granularity: number, max_frames: number): string;

export function modularity(n: number, edges: Uint32Array | number[], membership: Uint32Array | number[], resolution: number): number;

export function rewire(n: number, edges: Uint32Array | number[], seed: number, swaps_per_edge: number): Uint32Array;

export function spectralKmeans(n: number, edges: Uint32Array | number[], k: number, seed: number, resolution: number): Uint32Array;

export function spectralKmeansTrace(n: number, edges: Uint32Array | number[], k: number, seed: number, resolution: number, granularity: number, max_frames: number): string;

export function walktrap(n: number, edges: Uint32Array | number[], steps: number, resolution: number): Uint32Array;

export function walktrapTrace(n: number, edges: Uint32Array | number[], steps: number, resolution: number, granularity: number, max_frames: number): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly adjustedRandIndex: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly agglomerative: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly agglomerativeTrace: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly allCommunitiesConnected: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly engine_version: () => number;
    readonly girvanNewman: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly girvanNewmanTrace: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly labelPropagation: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly labelPropagationTrace: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly leiden: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly leidenTrace: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly louvain: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly louvainTrace: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly modularity: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly rewire: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly spectralKmeans: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly spectralKmeansTrace: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly walktrap: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly walktrapTrace: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export3: (a: number) => void;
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
