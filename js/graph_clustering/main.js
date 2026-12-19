// UI controller and window.GraphClustering API for the Graph Clustering tool.

import { initEngine, engine } from './engine.js';
import {
    SAMPLES,
    KARATE_PUBLISHED_SPLIT,
    DEFAULT_CUSTOM_EDGE_LIST,
    buildKarateGraph,
    buildRingOfCliquesGraph,
    buildBadlyConnectedGraph,
    buildPlantedPartitionGraph,
    parseEdgeList
} from './graphs.js';
import {
    countCommunities,
    nodeDegrees,
    findDisconnectedCommunities,
    runStabilityAnalysis,
    runNullModelComparison
} from './analysis.js';
import {
    drawGraphCanvas,
    drawModularityChart,
    drawAriHistogram,
    drawNullComparisonChart,
    hitTestNode,
    screenToWorld
} from './renderer.js';

const PHASE_INFO = {
    init: 'Every node starts in its own singleton community.',
    move: 'Local moving: testing a node move that increases modularity Q.',
    pass: 'Local moving pass finished; no single-node move improves Q further.',
    refine: 'Leiden refinement: splitting communities into connected subcommunities.',
    refine_merge: 'Leiden refinement merge: building connected subcommunities.',
    aggregate: 'Graph aggregation: collapsing communities into super-nodes for the next level.',
    done: 'Converged: no further aggregation improves modularity.'
};

const FINE_TRACE_CAP_NODE_THRESHOLD = 80;
const FINE_TRACE_MAX_FRAMES = 400;
const AUTO_COARSE_NODE_THRESHOLD = 200;

const state = {
    ready: false,
    graph: null,
    degrees: null,
    algorithm: 'leiden',
    seed: 1,
    resolution: 1.0,
    granularity: 1,
    mixing: 0.15,
    graphSeed: 7,
    stabilitySeeds: 20,
    swapsPerEdge: 10,
    trace: null,
    traceTruncated: false,
    traceMaxFrames: 0,
    frameIndex: 0,
    directMembership: null,
    directQ: 0,
    directCommunities: 0,
    connected: true,
    disconnectedList: [],
    stability: null,
    nullModel: null,
    playing: false,
    playTimer: null,
    speedMs: 550,
    hoverNode: -1,
    dragNode: -1,
    showLabels: true
};

const dom = {};

function $(id) {
    return document.getElementById(id);
}

function collectDom() {
    const ids = [
        'engineBanner', 'sampleSelect', 'sampleDescription', 'mixingControls',
        'mixingSlider', 'mixingValue', 'newPlantedBtn', 'customControls',
        'edgeListInput', 'applyCustomBtn', 'customStatus',
        'algoLouvain', 'algoLeiden', 'resolutionSlider', 'resolutionInput',
        'seedInput', 'granularitySelect', 'runBtn', 'showLabelsCheck',
        'graphCanvas', 'graphMeta', 'hoverReadout',
        'stepStartBtn', 'stepBackBtn', 'playPauseBtn', 'stepForwardBtn',
        'stepEndBtn', 'speedSelect', 'traceScrubber', 'stepCounter',
        'phaseBadge', 'phaseExplain', 'frameNote', 'frameMetric', 'traceCapNotice',
        'modularityChart',
        'metricQ', 'metricK', 'metricConnected', 'connectivityDetail',
        'plantedAriRow', 'metricPlantedAri',
        'ariSeedsInput', 'runAriBtn', 'ariMean', 'ariMin', 'ariMax',
        'ariPairs', 'ariDisconnected', 'ariVerdict', 'ariHistogram',
        'nullRealQ', 'nullRewiredQ', 'nullDeltaQ', 'nullRange', 'nullDrawsMeta',
        'nullVerdict', 'rewireAgainBtn', 'nullChart',
        'viewLicensesBtn', 'licensesDialog', 'closeLicensesBtn', 'engineBuildMeta'
    ];
    for (const id of ids) {
        dom[id] = $(id);
    }
}

function showBanner(msg, isError = false) {
    if (!dom.engineBanner) return;
    if (!msg) {
        dom.engineBanner.hidden = true;
        dom.engineBanner.textContent = '';
        dom.engineBanner.classList.remove('is-error');
        return;
    }
    dom.engineBanner.hidden = false;
    dom.engineBanner.textContent = msg;
    dom.engineBanner.classList.toggle('is-error', isError);
}

function stopPlayback() {
    state.playing = false;
    if (state.playTimer !== null) {
        clearInterval(state.playTimer);
        state.playTimer = null;
    }
    if (dom.playPauseBtn) {
        dom.playPauseBtn.textContent = 'Play';
        dom.playPauseBtn.setAttribute('aria-pressed', 'false');
    }
}

function startPlayback() {
    if (!state.trace || !state.trace.frames.length) return;
    if (state.frameIndex >= state.trace.frames.length - 1) {
        state.frameIndex = 0;
        renderFrame();
    }
    stopPlayback();
    state.playing = true;
    if (dom.playPauseBtn) {
        dom.playPauseBtn.textContent = 'Pause';
        dom.playPauseBtn.setAttribute('aria-pressed', 'true');
    }
    state.playTimer = setInterval(() => {
        if (!state.trace || state.frameIndex >= state.trace.frames.length - 1) {
            stopPlayback();
            return;
        }
        state.frameIndex++;
        renderFrame();
    }, state.speedMs);
}

function togglePlayback() {
    if (state.playing) stopPlayback();
    else startPlayback();
}

function setAlgorithmUi(algo) {
    state.algorithm = algo;
    if (dom.algoLouvain && dom.algoLeiden) {
        dom.algoLouvain.setAttribute('aria-pressed', String(algo === 'louvain'));
        dom.algoLeiden.setAttribute('aria-pressed', String(algo === 'leiden'));
        dom.algoLouvain.classList.toggle('is-active', algo === 'louvain');
        dom.algoLeiden.classList.toggle('is-active', algo === 'leiden');
    }
}

function syncControlsFromState() {
    setAlgorithmUi(state.algorithm);
    if (dom.resolutionSlider) dom.resolutionSlider.value = String(state.resolution);
    if (dom.resolutionInput) dom.resolutionInput.value = String(state.resolution);
    if (dom.seedInput) dom.seedInput.value = String(state.seed);
    if (dom.granularitySelect) dom.granularitySelect.value = String(state.granularity);
    if (dom.mixingSlider) dom.mixingSlider.value = String(state.mixing);
    if (dom.mixingValue) dom.mixingValue.textContent = state.mixing.toFixed(2);
    if (dom.ariSeedsInput) dom.ariSeedsInput.value = String(state.stabilitySeeds);
}

function updateSamplePanels(sampleId) {
    if (dom.mixingControls) dom.mixingControls.hidden = sampleId !== 'planted';
    if (dom.customControls) dom.customControls.hidden = sampleId !== 'custom';
}

function loadGraphObject(graph, applyRecommended = true) {
    stopPlayback();
    state.graph = graph;
    state.degrees = nodeDegrees(graph.n, graph.edges);
    state.hoverNode = -1;
    state.dragNode = -1;

    if (applyRecommended && graph.recommended) {
        state.algorithm = graph.recommended.algorithm;
        state.resolution = graph.recommended.resolution;
        state.seed = graph.recommended.seed;
    }

    // Default large custom graphs to pass-level coarse trace so they stay complete and fast.
    if (graph.n > AUTO_COARSE_NODE_THRESHOLD) {
        state.granularity = 0;
    }
    syncControlsFromState();

    if (dom.sampleDescription) {
        dom.sampleDescription.textContent = graph.description;
    }
    if (dom.graphMeta) {
        dom.graphMeta.textContent = `${graph.n} nodes, ${graph.edges.length / 2} edges`;
    }

    if (state.ready) {
        runClustering();
    }
}

function loadSampleById(sampleId, opts = {}) {
    const applyRecommended = opts.applyRecommended !== false;
    updateSamplePanels(sampleId);
    if (dom.sampleSelect && dom.sampleSelect.value !== sampleId) {
        dom.sampleSelect.value = sampleId;
    }

    if (sampleId === 'custom') {
        if (dom.edgeListInput && !dom.edgeListInput.value.trim()) {
            dom.edgeListInput.value = DEFAULT_CUSTOM_EDGE_LIST;
        }
        applyCustomEdgeList();
        return;
    }

    let graph;
    if (sampleId === 'karate') graph = buildKarateGraph();
    else if (sampleId === 'ring_cliques') graph = buildRingOfCliquesGraph();
    else if (sampleId === 'badly_connected') graph = buildBadlyConnectedGraph();
    else if (sampleId === 'planted') {
        const mix = opts.mixing !== undefined ? opts.mixing : state.mixing;
        const gSeed = opts.graphSeed !== undefined ? opts.graphSeed : state.graphSeed;
        state.mixing = mix;
        state.graphSeed = gSeed;
        graph = buildPlantedPartitionGraph(mix, gSeed);
    } else {
        graph = buildKarateGraph();
    }

    loadGraphObject(graph, applyRecommended);
}

function applyCustomEdgeList() {
    const text = dom.edgeListInput ? dom.edgeListInput.value : DEFAULT_CUSTOM_EDGE_LIST;
    const parsed = parseEdgeList(text);
    if (!parsed.ok) {
        if (dom.customStatus) {
            dom.customStatus.textContent = parsed.error;
            dom.customStatus.classList.add('is-error');
        }
        return false;
    }

    const warnBits = [];
    if (parsed.warnings.skippedSelfLoops) warnBits.push(`${parsed.warnings.skippedSelfLoops} self-loop(s) skipped`);
    if (parsed.warnings.skippedDuplicates) warnBits.push(`${parsed.warnings.skippedDuplicates} duplicate(s) skipped`);
    if (parsed.warnings.malformedLines) warnBits.push(`${parsed.warnings.malformedLines} malformed line(s) skipped`);

    if (dom.customStatus) {
        const base = `Loaded ${parsed.graph.n} nodes and ${parsed.graph.edges.length / 2} edges.`;
        dom.customStatus.textContent = warnBits.length ? `${base} (${warnBits.join(', ')})` : base;
        dom.customStatus.classList.remove('is-error');
    }

    loadGraphObject(parsed.graph, false);
    return true;
}

function runClustering() {
    if (!state.ready || !state.graph) return null;
    stopPlayback();

    const g = state.graph;
    const capApplied = state.granularity === 1 && g.n > FINE_TRACE_CAP_NODE_THRESHOLD;
    const maxFrames = capApplied ? FINE_TRACE_MAX_FRAMES : 0;

    // Direct WASM partition + trace WASM partition.
    state.directMembership = engine.runAlgorithm(state.algorithm, g.n, g.edges, state.seed, state.resolution);
    state.directQ = engine.modularity(g.n, g.edges, state.directMembership, state.resolution);
    state.directCommunities = countCommunities(state.directMembership);
    state.connected = engine.allCommunitiesConnected(g.n, g.edges, state.directMembership);
    state.disconnectedList = state.connected
        ? []
        : findDisconnectedCommunities(g.n, g.edges, state.directMembership);

    // Request one frame above the cap so an exact 400-frame trace is not mistaken for a truncated one.
    const requestCap = capApplied ? maxFrames + 1 : 0;
    const rawTrace = engine.runTrace(
        state.algorithm,
        g.n,
        g.edges,
        state.seed,
        state.resolution,
        state.granularity,
        requestCap
    );

    const rawFrames = rawTrace.frames || [];
    const truncated = capApplied && rawFrames.length > maxFrames;
    if (truncated) {
        // Keep the first (maxFrames - 1) steps plus the final converged done frame.
        rawTrace.frames = [...rawFrames.slice(0, maxFrames - 1), rawFrames[rawFrames.length - 1]];
    }

    state.trace = rawTrace;
    state.traceTruncated = truncated;
    state.traceMaxFrames = maxFrames;

    const frames = state.trace.frames || [];
    state.frameIndex = Math.max(0, frames.length - 1);

    if (dom.traceScrubber) {
        dom.traceScrubber.min = '0';
        dom.traceScrubber.max = String(Math.max(0, frames.length - 1));
        dom.traceScrubber.value = String(state.frameIndex);
    }

    renderSummaryMetrics();
    renderFrame();
    runStabilityAndRender();
    runNullAndRender();

    return {
        membership: state.directMembership,
        modularity: state.directQ,
        communities: state.directCommunities,
        connected: state.connected,
        trace: state.trace,
        traceTruncated: state.traceTruncated
    };
}

function renderSummaryMetrics() {
    const g = state.graph;
    if (dom.metricQ) dom.metricQ.textContent = state.directQ.toFixed(4);
    if (dom.metricK) dom.metricK.textContent = String(state.directCommunities);

    if (dom.metricConnected) {
        dom.metricConnected.textContent = state.connected ? 'All connected' : 'Disconnected';
        dom.metricConnected.classList.toggle('status-ok', state.connected);
        dom.metricConnected.classList.toggle('status-bad', !state.connected);
    }

    if (dom.connectivityDetail) {
        if (state.connected) {
            dom.connectivityDetail.textContent = state.algorithm === 'leiden'
                ? 'Every returned community is internally connected (guaranteed by Leiden refinement).'
                : 'Every returned community is internally connected for this seed and resolution.';
        } else {
            const detail = state.disconnectedList
                .map((d) => `community ${d.community} (${d.size} nodes, largest piece ${d.largestPiece})`)
                .join('; ');
            dom.connectivityDetail.textContent = `Louvain produced a disconnected community: ${detail}. Switch to Leiden to compare.`;
        }
    }

    if (dom.plantedAriRow && dom.metricPlantedAri) {
        if (g && g.planted && g.planted.length === g.n) {
            const ari = engine.adjustedRandIndex(g.planted, state.directMembership);
            dom.plantedAriRow.hidden = false;
            dom.metricPlantedAri.textContent = `${ari.toFixed(4)} vs ${g.plantedLabel}`;
        } else {
            dom.plantedAriRow.hidden = true;
        }
    }
}

function currentFrame() {
    if (!state.trace || !state.trace.frames || !state.trace.frames.length) return null;
    const idx = Math.max(0, Math.min(state.trace.frames.length - 1, state.frameIndex));
    return state.trace.frames[idx];
}

function renderFrame() {
    const g = state.graph;
    const frame = currentFrame();
    if (!g || !frame) return;

    const total = state.trace.frames.length;
    const idx = Math.max(0, Math.min(total - 1, state.frameIndex));
    state.frameIndex = idx;

    if (dom.traceScrubber) dom.traceScrubber.value = String(idx);
    if (dom.stepCounter) {
        dom.stepCounter.textContent = state.traceTruncated
            ? `Step ${idx + 1} / ${total} (capped)`
            : `Step ${idx + 1} / ${total}`;
    }
    if (dom.traceCapNotice) {
        if (state.traceTruncated) {
            dom.traceCapNotice.hidden = false;
            dom.traceCapNotice.textContent = `Fine trace capped at ${state.traceMaxFrames} frames: showing the first ${state.traceMaxFrames - 1} steps plus the final converged state (intermediate steps omitted). Switch Trace detail to Coarse (passes) for the complete pass-level trace.`;
        } else {
            dom.traceCapNotice.hidden = true;
            dom.traceCapNotice.textContent = '';
        }
    }
    if (dom.phaseBadge) {
        dom.phaseBadge.textContent = frame.phase;
        dom.phaseBadge.dataset.phase = frame.phase;
    }
    if (dom.phaseExplain) {
        dom.phaseExplain.textContent = PHASE_INFO[frame.phase] || '';
    }
    if (dom.frameNote) {
        dom.frameNote.textContent = frame.note || `Q = ${Number(frame.modularity).toFixed(4)}`;
    }
    if (dom.frameMetric) {
        const qStr = `Frame Q = ${Number(frame.modularity).toFixed(4)}, k = ${frame.num_communities}`;
        const mStr = frame.metric !== null && frame.metric !== undefined && frame.metric_label
            ? ` | ${frame.metric_label}: ${Number(frame.metric).toFixed(4)}`
            : '';
        dom.frameMetric.textContent = qStr + mStr;
    }

    if (dom.stepStartBtn) dom.stepStartBtn.disabled = idx === 0;
    if (dom.stepBackBtn) dom.stepBackBtn.disabled = idx === 0;
    if (dom.stepForwardBtn) dom.stepForwardBtn.disabled = idx >= total - 1;
    if (dom.stepEndBtn) dom.stepEndBtn.disabled = idx >= total - 1;

    const frameDiscSet = new Set();
    if (idx === total - 1 && !state.connected) {
        for (const d of state.disconnectedList) frameDiscSet.add(d.community);
    }

    if (dom.graphCanvas) {
        drawGraphCanvas(dom.graphCanvas, {
            graph: g,
            membership: frame.membership,
            focusNodes: frame.focus_nodes || [],
            focusEdges: frame.focus_edges || [],
            disconnectedCommunities: frameDiscSet,
            hoverNode: state.hoverNode,
            showLabels: state.showLabels
        });
    }

    if (dom.modularityChart) {
        drawModularityChart(dom.modularityChart, state.trace.frames, idx);
    }

    updateHoverReadout();
}

function updateHoverReadout() {
    if (!dom.hoverReadout || !state.graph) return;
    const frame = currentFrame();
    if (state.hoverNode < 0 || !frame) {
        dom.hoverReadout.textContent = 'Hover a node to inspect its degree and community. Drag nodes to rearrange.';
        return;
    }
    const i = state.hoverNode;
    const label = state.graph.labels[i];
    const deg = state.degrees[i];
    const comm = frame.membership[i];
    dom.hoverReadout.textContent = `Node ${label} (id ${i}) | degree ${deg} | community ${comm}`;
}

function runStabilityAndRender() {
    if (!state.ready || !state.graph) return null;
    state.stability = runStabilityAnalysis(
        state.graph,
        state.algorithm,
        state.resolution,
        state.stabilitySeeds,
        1
    );

    const s = state.stability;
    if (dom.ariMean) dom.ariMean.textContent = s.mean.toFixed(4);
    if (dom.ariMin) dom.ariMin.textContent = s.min.toFixed(4);
    if (dom.ariMax) dom.ariMax.textContent = s.max.toFixed(4);
    if (dom.ariPairs) dom.ariPairs.textContent = `${s.numSeeds} seeds (${s.pairCount} pairs), k = ${s.kMin === s.kMax ? s.kMin : `${s.kMin}-${s.kMax}`}`;
    if (dom.ariDisconnected) {
        dom.ariDisconnected.textContent = `${s.disconnectedRuns} / ${s.numSeeds} runs disconnected`;
        dom.ariDisconnected.classList.toggle('status-bad', s.disconnectedRuns > 0);
        dom.ariDisconnected.classList.toggle('status-ok', s.disconnectedRuns === 0);
    }

    if (dom.ariVerdict) {
        if (s.verdict === 'high') {
            dom.ariVerdict.textContent = 'High stability: different random seeds recover nearly the same partition, suggesting consistent edge structure.';
        } else if (s.verdict === 'moderate') {
            dom.ariVerdict.textContent = 'Moderate stability: partitions shift across seeds. Treat boundary nodes and fine splits with caution.';
        } else {
            dom.ariVerdict.textContent = 'Low stability: seeds disagree substantially, so no single partition is well supported by this graph at this resolution.';
        }
    }

    if (dom.ariHistogram) {
        drawAriHistogram(dom.ariHistogram, s);
    }
    return s;
}

function runNullAndRender(nullSeed = state.seed) {
    if (!state.ready || !state.graph) return null;
    state.nullModel = runNullModelComparison(
        state.graph,
        state.algorithm,
        state.resolution,
        nullSeed,
        state.swapsPerEdge,
        state.directQ
    );

    const nm = state.nullModel;
    if (dom.nullRealQ) dom.nullRealQ.textContent = nm.realQ.toFixed(4);
    if (dom.nullRewiredQ) dom.nullRewiredQ.textContent = nm.nullQMean.toFixed(4);
    if (dom.nullDeltaQ) {
        const sign = nm.deltaQ >= 0 ? '+' : '';
        dom.nullDeltaQ.textContent = `${sign}${nm.deltaQ.toFixed(4)}`;
    }
    if (dom.nullRange) {
        dom.nullRange.textContent = `Null range: ${nm.nullQMin.toFixed(4)} to ${nm.nullQMax.toFixed(4)}`;
    }
    if (dom.nullDrawsMeta) {
        dom.nullDrawsMeta.textContent = `${nm.numDraws} rewired ${nm.numDraws === 1 ? 'draw' : 'draws'}`;
    }
    if (dom.nullVerdict) {
        const rangeText = `${nm.nullQMin.toFixed(4)} to ${nm.nullQMax.toFixed(4)} across ${nm.numDraws} draws`;
        if (nm.exceedsRange && nm.deltaQ > 0.12) {
            dom.nullVerdict.textContent = `Real Q (${nm.realQ.toFixed(4)}) exceeds the degree-matched null range (${rangeText}; mean ${nm.nullQMean.toFixed(4)}, +${nm.deltaQ.toFixed(4)}).`;
        } else if (nm.exceedsRange && nm.deltaQ > 0.03) {
            dom.nullVerdict.textContent = `Modest margin over the degree-matched null (+${nm.deltaQ.toFixed(4)} above the mean of ${nm.nullQMean.toFixed(4)}; range ${rangeText}). The partition is not much better than chance given these degrees.`;
        } else {
            dom.nullVerdict.textContent = `Real Q (${nm.realQ.toFixed(4)}) lies within or close to the degree-matched null range (${rangeText}; mean ${nm.nullQMean.toFixed(4)}). The partition is not much better than chance given these degrees.`;
        }
    }

    if (dom.nullChart) {
        drawNullComparisonChart(dom.nullChart, nm);
    }
    return nm;
}

function redrawAllCanvases() {
    renderFrame();
    if (dom.ariHistogram && state.stability) drawAriHistogram(dom.ariHistogram, state.stability);
    if (dom.nullChart && state.nullModel) drawNullComparisonChart(dom.nullChart, state.nullModel);
}

function wireCanvasInteractions() {
    if (!dom.graphCanvas) return;

    dom.graphCanvas.addEventListener('pointerdown', (e) => {
        const hit = hitTestNode(dom.graphCanvas, state.graph, e.clientX, e.clientY);
        if (hit >= 0) {
            state.dragNode = hit;
            state.hoverNode = hit;
            dom.graphCanvas.setPointerCapture(e.pointerId);
            dom.graphCanvas.classList.add('is-dragging');
            renderFrame();
        }
    });

    dom.graphCanvas.addEventListener('pointermove', (e) => {
        if (!state.graph) return;
        const rect = dom.graphCanvas.getBoundingClientRect();
        if (state.dragNode >= 0) {
            const pad = Math.max(24, Math.min(40, Math.min(rect.width, rect.height) * 0.08));
            const p = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height, pad);
            state.graph.positions[state.dragNode] = p;
            renderFrame();
            return;
        }
        const hit = hitTestNode(dom.graphCanvas, state.graph, e.clientX, e.clientY);
        if (hit !== state.hoverNode) {
            state.hoverNode = hit;
            renderFrame();
        }
    });

    const endDrag = () => {
        if (state.dragNode >= 0) {
            state.dragNode = -1;
            dom.graphCanvas.classList.remove('is-dragging');
        }
    };
    dom.graphCanvas.addEventListener('pointerup', endDrag);
    dom.graphCanvas.addEventListener('pointercancel', endDrag);
    dom.graphCanvas.addEventListener('pointerleave', () => {
        if (state.dragNode < 0 && state.hoverNode !== -1) {
            state.hoverNode = -1;
            renderFrame();
        }
    });

    if (dom.modularityChart) {
        dom.modularityChart.addEventListener('click', (e) => {
            if (!state.trace || !state.trace.frames.length) return;
            const rect = dom.modularityChart.getBoundingClientRect();
            const padL = 42;
            const padR = 12;
            const frac = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / Math.max(1, rect.width - padL - padR)));
            const idx = Math.round(frac * (state.trace.frames.length - 1));
            stopPlayback();
            state.frameIndex = idx;
            renderFrame();
        });
    }
}

function wireEvents() {
    dom.sampleSelect?.addEventListener('change', () => {
        loadSampleById(dom.sampleSelect.value, { applyRecommended: true });
    });

    dom.mixingSlider?.addEventListener('input', () => {
        state.mixing = parseFloat(dom.mixingSlider.value);
        if (dom.mixingValue) dom.mixingValue.textContent = state.mixing.toFixed(2);
        loadSampleById('planted', { applyRecommended: false, mixing: state.mixing, graphSeed: state.graphSeed });
    });

    dom.newPlantedBtn?.addEventListener('click', () => {
        state.graphSeed++;
        loadSampleById('planted', { applyRecommended: false, mixing: state.mixing, graphSeed: state.graphSeed });
    });

    dom.applyCustomBtn?.addEventListener('click', () => {
        applyCustomEdgeList();
    });

    dom.algoLouvain?.addEventListener('click', () => {
        setAlgorithmUi('louvain');
        runClustering();
    });

    dom.algoLeiden?.addEventListener('click', () => {
        setAlgorithmUi('leiden');
        runClustering();
    });

    const onResolutionChange = (val) => {
        const parsed = Math.max(0.05, Math.min(5.0, Number(val) || 1.0));
        state.resolution = Math.round(parsed * 100) / 100;
        if (dom.resolutionSlider) dom.resolutionSlider.value = String(Math.min(3.0, Math.max(0.05, state.resolution)));
        if (dom.resolutionInput) dom.resolutionInput.value = String(state.resolution);
        runClustering();
    };

    dom.resolutionSlider?.addEventListener('input', () => onResolutionChange(dom.resolutionSlider.value));
    dom.resolutionInput?.addEventListener('change', () => onResolutionChange(dom.resolutionInput.value));

    dom.seedInput?.addEventListener('change', () => {
        state.seed = Math.max(1, Math.round(Number(dom.seedInput.value) || 1));
        dom.seedInput.value = String(state.seed);
        runClustering();
    });

    dom.granularitySelect?.addEventListener('change', () => {
        state.granularity = Number(dom.granularitySelect.value) === 0 ? 0 : 1;
        runClustering();
    });

    dom.runBtn?.addEventListener('click', () => runClustering());

    dom.showLabelsCheck?.addEventListener('change', () => {
        state.showLabels = Boolean(dom.showLabelsCheck.checked);
        renderFrame();
    });

    // Trace player controls.
    dom.stepStartBtn?.addEventListener('click', () => {
        stopPlayback();
        state.frameIndex = 0;
        renderFrame();
    });
    dom.stepBackBtn?.addEventListener('click', () => {
        stopPlayback();
        if (state.frameIndex > 0) {
            state.frameIndex--;
            renderFrame();
        }
    });
    dom.playPauseBtn?.addEventListener('click', () => togglePlayback());
    dom.stepForwardBtn?.addEventListener('click', () => {
        stopPlayback();
        if (state.trace && state.frameIndex < state.trace.frames.length - 1) {
            state.frameIndex++;
            renderFrame();
        }
    });
    dom.stepEndBtn?.addEventListener('click', () => {
        stopPlayback();
        if (state.trace && state.trace.frames.length) {
            state.frameIndex = state.trace.frames.length - 1;
            renderFrame();
        }
    });
    dom.speedSelect?.addEventListener('change', () => {
        state.speedMs = Number(dom.speedSelect.value) || 550;
        if (state.playing) startPlayback();
    });
    dom.traceScrubber?.addEventListener('input', () => {
        stopPlayback();
        state.frameIndex = Number(dom.traceScrubber.value) || 0;
        renderFrame();
    });

    // ARI and null model controls.
    dom.ariSeedsInput?.addEventListener('change', () => {
        state.stabilitySeeds = Math.max(2, Math.min(60, Math.round(Number(dom.ariSeedsInput.value) || 20)));
        dom.ariSeedsInput.value = String(state.stabilitySeeds);
        runStabilityAndRender();
    });
    dom.runAriBtn?.addEventListener('click', () => {
        state.stabilitySeeds = Math.max(2, Math.min(60, Math.round(Number(dom.ariSeedsInput?.value) || 20)));
        runStabilityAndRender();
    });

    let nullRewireBump = 0;
    dom.rewireAgainBtn?.addEventListener('click', () => {
        nullRewireBump++;
        runNullAndRender(state.seed + nullRewireBump * 97);
    });

    // Licenses dialog.
    dom.viewLicensesBtn?.addEventListener('click', () => {
        dom.licensesDialog?.showModal();
    });
    dom.closeLicensesBtn?.addEventListener('click', () => {
        dom.licensesDialog?.close();
    });
    dom.licensesDialog?.addEventListener('click', (e) => {
        if (e.target === dom.licensesDialog) dom.licensesDialog.close();
    });

    // Theme and resize observers keep all canvases crisp and theme-matched.
    const themeObserver = new MutationObserver(() => redrawAllCanvases());
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(redrawAllCanvases, 60);
    });

    wireCanvasInteractions();
}

let resolveReady;
const readyPromise = new Promise((resolve) => {
    resolveReady = resolve;
});

const publicApi = {
    get ready() {
        return state.ready;
    },
    whenReady() {
        return readyPromise;
    },
    engine,
    SAMPLES: {
        karate: buildKarateGraph,
        ring_cliques: buildRingOfCliquesGraph,
        badly_connected: buildBadlyConnectedGraph,
        planted: buildPlantedPartitionGraph,
        KARATE_PUBLISHED_SPLIT
    },
    parseEdgeList,
    buildPlantedPartition: buildPlantedPartitionGraph,
    runStability(graph, algorithm, resolution, numSeeds = 20, baseSeed = 1) {
        return runStabilityAnalysis(graph, algorithm, resolution, numSeeds, baseSeed);
    },
    runNullModel(graph, algorithm, resolution, seed = 1, swapsPerEdge = 10, numDraws = null) {
        return runNullModelComparison(graph, algorithm, resolution, seed, swapsPerEdge, null, numDraws);
    },
    loadSample(id, opts) {
        loadSampleById(id, opts);
        return this.getState();
    },
    setParams(opts = {}) {
        if (opts.algorithm === 'louvain' || opts.algorithm === 'leiden') setAlgorithmUi(opts.algorithm);
        if (opts.resolution !== undefined) state.resolution = Number(opts.resolution);
        if (opts.seed !== undefined) state.seed = Math.max(1, Math.round(Number(opts.seed)));
        if (opts.granularity !== undefined) state.granularity = Number(opts.granularity) === 0 ? 0 : 1;
        if (opts.stabilitySeeds !== undefined) state.stabilitySeeds = Math.max(2, Math.min(60, Math.round(Number(opts.stabilitySeeds))));
        syncControlsFromState();
        return runClustering();
    },
    run() {
        return runClustering();
    },
    stepTo(index) {
        if (!state.trace || !state.trace.frames.length) return null;
        stopPlayback();
        state.frameIndex = Math.max(0, Math.min(state.trace.frames.length - 1, Math.round(index)));
        renderFrame();
        return currentFrame();
    },
    stepForward() {
        return this.stepTo(state.frameIndex + 1);
    },
    stepBack() {
        return this.stepTo(state.frameIndex - 1);
    },
    getState() {
        return {
            ready: state.ready,
            algorithm: state.algorithm,
            seed: state.seed,
            resolution: state.resolution,
            granularity: state.granularity,
            graph: state.graph,
            frameIndex: state.frameIndex,
            frameCount: state.trace ? state.trace.frames.length : 0,
            traceTruncated: state.traceTruncated,
            traceMaxFrames: state.traceMaxFrames,
            currentFrame: currentFrame(),
            trace: state.trace,
            directMembership: state.directMembership ? Array.from(state.directMembership) : null,
            directQ: state.directQ,
            directCommunities: state.directCommunities,
            connected: state.connected,
            disconnectedList: state.disconnectedList,
            stability: state.stability,
            nullModel: state.nullModel
        };
    }
};

window.GraphClustering = publicApi;

async function bootstrap() {
    collectDom();
    if (dom.edgeListInput) {
        dom.edgeListInput.value = DEFAULT_CUSTOM_EDGE_LIST;
    }
    wireEvents();
    showBanner('Loading WebAssembly clustering engine...');

    try {
        await initEngine();
        state.ready = true;
        const ver = engine.version();
        if (dom.engineBuildMeta) {
            dom.engineBuildMeta.textContent = `Loaded graph_clustering_bg.wasm (engine API v${ver}).`;
        }
        showBanner('');
        loadSampleById('karate', { applyRecommended: true });
        resolveReady(publicApi);
    } catch (err) {
        showBanner(`Could not load clustering engine: ${err.message}`, true);
        resolveReady(publicApi);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
} else {
    bootstrap();
}
