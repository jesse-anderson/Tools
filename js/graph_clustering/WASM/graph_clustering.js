/* @ts-self-types="./graph_clustering.d.ts" */

/**
 * @param {Uint32Array | number[]} a
 * @param {Uint32Array | number[]} b
 * @returns {number}
 */
export function adjustedRandIndex(a, b) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArray32ToWasm0(a, wasm.__wbindgen_export);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArray32ToWasm0(b, wasm.__wbindgen_export);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_export2(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_export2(ptr0, len0 * 4, 4); }
            throw e;
        }
        wasm.adjustedRandIndex(retptr, ptr0, len0, ptr1, len1);
        var r0 = getDataViewMemory0().getFloat64(retptr + 8 * 0, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        return r0;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} metric
 * @param {number} linkage
 * @param {number} resolution
 * @param {number} target_k
 * @returns {Uint32Array}
 */
export function agglomerative(n, edges, metric, linkage, resolution, target_k) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +metric;
        const val4 = +linkage;
        const val5 = +resolution;
        const val6 = +target_k;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.agglomerative(retptr, val2, ptr0, len0, val3, val4, val5, val6);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        var v7 = getArrayU32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export2(r0, r1 * 4, 4);
        return v7;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} metric
 * @param {number} linkage
 * @param {number} resolution
 * @param {number} target_k
 * @param {number} granularity
 * @param {number} max_frames
 * @returns {string}
 */
export function agglomerativeTrace(n, edges, metric, linkage, resolution, target_k, granularity, max_frames) {
    let deferred10_0;
    let deferred10_1;
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +metric;
        const val4 = +linkage;
        const val5 = +resolution;
        const val6 = +target_k;
        const val7 = +granularity;
        const val8 = +max_frames;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.agglomerativeTrace(retptr, val2, ptr0, len0, val3, val4, val5, val6, val7, val8);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        var ptr9 = r0;
        var len9 = r1;
        if (r3) {
            ptr9 = 0; len9 = 0;
            throw takeFromExternrefTable0(r2);
        }
        deferred10_0 = ptr9;
        deferred10_1 = len9;
        return getStringFromWasm0(ptr9, len9);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        wasm.__wbindgen_export2(deferred10_0, deferred10_1, 1);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {Uint32Array | number[]} membership
 * @returns {boolean}
 */
export function allCommunitiesConnected(n, edges, membership) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val3 = +n;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArray32ToWasm0(membership, wasm.__wbindgen_export);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_export2(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_export2(ptr0, len0 * 4, 4); }
            throw e;
        }
        wasm.allCommunitiesConnected(retptr, val3, ptr0, len0, ptr1, len1);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        if (r2) {
            throw takeFromExternrefTable0(r1);
        }
        return r0 !== 0;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @returns {number}
 */
export function engine_version() {
    const ret = wasm.engine_version();
    return ret >>> 0;
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} resolution
 * @returns {Uint32Array}
 */
export function girvanNewman(n, edges, resolution) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +resolution;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.girvanNewman(retptr, val2, ptr0, len0, val3);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        var v4 = getArrayU32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export2(r0, r1 * 4, 4);
        return v4;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} resolution
 * @param {number} granularity
 * @param {number} max_frames
 * @returns {string}
 */
export function girvanNewmanTrace(n, edges, resolution, granularity, max_frames) {
    let deferred7_0;
    let deferred7_1;
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +resolution;
        const val4 = +granularity;
        const val5 = +max_frames;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.girvanNewmanTrace(retptr, val2, ptr0, len0, val3, val4, val5);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        var ptr6 = r0;
        var len6 = r1;
        if (r3) {
            ptr6 = 0; len6 = 0;
            throw takeFromExternrefTable0(r2);
        }
        deferred7_0 = ptr6;
        deferred7_1 = len6;
        return getStringFromWasm0(ptr6, len6);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        wasm.__wbindgen_export2(deferred7_0, deferred7_1, 1);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} seed
 * @returns {Uint32Array}
 */
export function labelPropagation(n, edges, seed) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +seed;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.labelPropagation(retptr, val2, ptr0, len0, val3);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        var v4 = getArrayU32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export2(r0, r1 * 4, 4);
        return v4;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} seed
 * @param {number} resolution
 * @param {number} granularity
 * @param {number} max_frames
 * @returns {string}
 */
export function labelPropagationTrace(n, edges, seed, resolution, granularity, max_frames) {
    let deferred8_0;
    let deferred8_1;
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +seed;
        const val4 = +resolution;
        const val5 = +granularity;
        const val6 = +max_frames;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.labelPropagationTrace(retptr, val2, ptr0, len0, val3, val4, val5, val6);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        var ptr7 = r0;
        var len7 = r1;
        if (r3) {
            ptr7 = 0; len7 = 0;
            throw takeFromExternrefTable0(r2);
        }
        deferred8_0 = ptr7;
        deferred8_1 = len7;
        return getStringFromWasm0(ptr7, len7);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        wasm.__wbindgen_export2(deferred8_0, deferred8_1, 1);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} seed
 * @param {number} resolution
 * @returns {Uint32Array}
 */
export function leiden(n, edges, seed, resolution) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +seed;
        const val4 = +resolution;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.leiden(retptr, val2, ptr0, len0, val3, val4);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        var v5 = getArrayU32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export2(r0, r1 * 4, 4);
        return v5;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} seed
 * @param {number} resolution
 * @param {number} granularity
 * @param {number} max_frames
 * @returns {string}
 */
export function leidenTrace(n, edges, seed, resolution, granularity, max_frames) {
    let deferred8_0;
    let deferred8_1;
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +seed;
        const val4 = +resolution;
        const val5 = +granularity;
        const val6 = +max_frames;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.leidenTrace(retptr, val2, ptr0, len0, val3, val4, val5, val6);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        var ptr7 = r0;
        var len7 = r1;
        if (r3) {
            ptr7 = 0; len7 = 0;
            throw takeFromExternrefTable0(r2);
        }
        deferred8_0 = ptr7;
        deferred8_1 = len7;
        return getStringFromWasm0(ptr7, len7);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        wasm.__wbindgen_export2(deferred8_0, deferred8_1, 1);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} seed
 * @param {number} resolution
 * @returns {Uint32Array}
 */
export function louvain(n, edges, seed, resolution) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +seed;
        const val4 = +resolution;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.louvain(retptr, val2, ptr0, len0, val3, val4);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        var v5 = getArrayU32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export2(r0, r1 * 4, 4);
        return v5;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} seed
 * @param {number} resolution
 * @param {number} granularity
 * @param {number} max_frames
 * @returns {string}
 */
export function louvainTrace(n, edges, seed, resolution, granularity, max_frames) {
    let deferred8_0;
    let deferred8_1;
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +seed;
        const val4 = +resolution;
        const val5 = +granularity;
        const val6 = +max_frames;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.louvainTrace(retptr, val2, ptr0, len0, val3, val4, val5, val6);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        var ptr7 = r0;
        var len7 = r1;
        if (r3) {
            ptr7 = 0; len7 = 0;
            throw takeFromExternrefTable0(r2);
        }
        deferred8_0 = ptr7;
        deferred8_1 = len7;
        return getStringFromWasm0(ptr7, len7);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        wasm.__wbindgen_export2(deferred8_0, deferred8_1, 1);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {Uint32Array | number[]} membership
 * @param {number} resolution
 * @returns {number}
 */
export function modularity(n, edges, membership, resolution) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val3 = +n;
        const val4 = +resolution;
        let ptr0, len0, ptr1, len1;
        try {
            ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
            len0 = WASM_VECTOR_LEN;
            ptr1 = passArray32ToWasm0(membership, wasm.__wbindgen_export);
            len1 = WASM_VECTOR_LEN;
        } catch (e) {
            if (ptr1) { wasm.__wbindgen_export2(ptr1, len1 * 4, 4); }
            if (ptr0) { wasm.__wbindgen_export2(ptr0, len0 * 4, 4); }
            throw e;
        }
        wasm.modularity(retptr, val3, ptr0, len0, ptr1, len1, val4);
        var r0 = getDataViewMemory0().getFloat64(retptr + 8 * 0, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        return r0;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} seed
 * @param {number} swaps_per_edge
 * @returns {Uint32Array}
 */
export function rewire(n, edges, seed, swaps_per_edge) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +seed;
        const val4 = +swaps_per_edge;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.rewire(retptr, val2, ptr0, len0, val3, val4);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        var v5 = getArrayU32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export2(r0, r1 * 4, 4);
        return v5;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} k
 * @param {number} seed
 * @param {number} resolution
 * @returns {Uint32Array}
 */
export function spectralKmeans(n, edges, k, seed, resolution) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +k;
        const val4 = +seed;
        const val5 = +resolution;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.spectralKmeans(retptr, val2, ptr0, len0, val3, val4, val5);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        var v6 = getArrayU32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export2(r0, r1 * 4, 4);
        return v6;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} k
 * @param {number} seed
 * @param {number} resolution
 * @param {number} granularity
 * @param {number} max_frames
 * @returns {string}
 */
export function spectralKmeansTrace(n, edges, k, seed, resolution, granularity, max_frames) {
    let deferred9_0;
    let deferred9_1;
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +k;
        const val4 = +seed;
        const val5 = +resolution;
        const val6 = +granularity;
        const val7 = +max_frames;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.spectralKmeansTrace(retptr, val2, ptr0, len0, val3, val4, val5, val6, val7);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        var ptr8 = r0;
        var len8 = r1;
        if (r3) {
            ptr8 = 0; len8 = 0;
            throw takeFromExternrefTable0(r2);
        }
        deferred9_0 = ptr8;
        deferred9_1 = len8;
        return getStringFromWasm0(ptr8, len8);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        wasm.__wbindgen_export2(deferred9_0, deferred9_1, 1);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} steps
 * @param {number} resolution
 * @returns {Uint32Array}
 */
export function walktrap(n, edges, steps, resolution) {
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +steps;
        const val4 = +resolution;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.walktrap(retptr, val2, ptr0, len0, val3, val4);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        if (r3) {
            throw takeFromExternrefTable0(r2);
        }
        var v5 = getArrayU32FromWasm0(r0, r1).slice();
        wasm.__wbindgen_export2(r0, r1 * 4, 4);
        return v5;
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
    }
}

/**
 * @param {number} n
 * @param {Uint32Array | number[]} edges
 * @param {number} steps
 * @param {number} resolution
 * @param {number} granularity
 * @param {number} max_frames
 * @returns {string}
 */
export function walktrapTrace(n, edges, steps, resolution, granularity, max_frames) {
    let deferred8_0;
    let deferred8_1;
    try {
        const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
        const val2 = +n;
        const val3 = +steps;
        const val4 = +resolution;
        const val5 = +granularity;
        const val6 = +max_frames;
        const ptr0 = passArray32ToWasm0(edges, wasm.__wbindgen_export);
        const len0 = WASM_VECTOR_LEN;
        wasm.walktrapTrace(retptr, val2, ptr0, len0, val3, val4, val5, val6);
        var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
        var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
        var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
        var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
        var ptr7 = r0;
        var len7 = r1;
        if (r3) {
            ptr7 = 0; len7 = 0;
            throw takeFromExternrefTable0(r2);
        }
        deferred8_0 = ptr7;
        deferred8_1 = len7;
        return getStringFromWasm0(ptr7, len7);
    } finally {
        wasm.__wbindgen_add_to_stack_pointer(16);
        wasm.__wbindgen_export2(deferred8_0, deferred8_1, 1);
    }
}
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbindgen_generic_0000000000000001: function(arg0, arg1) {
            // Cast intrinsic for `Ref(String) -> Externref`.
            const ret = getStringFromWasm0(arg0, arg1);
            return ret;
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./graph_clustering_bg.js": import0,
    };
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    if (len <= 12) {
        const mem = getUint8ArrayMemory0();
        const end = ptr + len;
        let str = '';
        let i = ptr;
        for (; i + 4 <= end; i += 4) {
            const a = mem[i], b = mem[i + 1], c = mem[i + 2], d = mem[i + 3];
            if ((a | b | c | d) > 0x7F) break;
            str += String.fromCharCode(a, b, c, d);
        }
        for (; i < end; i++) {
            if (mem[i] > 0x7F) break;
            str += String.fromCharCode(mem[i]);
        }
        if (i === end) return str;
    }
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passArray32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getUint32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__wbindgen_export3(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('graph_clustering_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
