// UI controller and window.GraphClustering API for the Graph Clustering tool.

import { initEngine, engine } from './engine.js';
import {
    SAMPLES,
    KARATE_PUBLISHED_SPLIT,
    TOY_START,
    DEFAULT_CUSTOM_EDGE_LIST,
    buildKarateGraph,
    buildToyGraph,
    buildOfficeGraph,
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
    runNullModelComparison,
    formatNullVerdict,
    defaultNullDraws,
    defaultSpectralStabilitySeeds,
    GIRVAN_NEWMAN_MAX_EDGES,
    SPECTRAL_MAX_NODES,
    isGirvanNewmanAllowed,
    isSpectralAllowed,
    girvanNewmanCapReason,
    spectralCapReason,
    isHierarchicalAlgorithm,
    isDeterministicAlgorithm,
    isWorkerAlgorithm,
    formatConvergenceNotice
} from './analysis.js';
import {
    drawGraphCanvas,
    drawModularityChart,
    drawAriHistogram,
    drawNullComparisonChart,
    hitTestNode,
    screenToWorld,
    readThemeColors,
    getCommunityColor
} from './renderer.js';
import {
    drawEmbeddingCanvas,
    hitTestEmbeddingNode,
    extractSpectralStepState,
    resolveSpectralPlotData,
    normalizeColumnPair,
    computeEmbeddingBounds
} from './embedding.js';
import { buildGirvanNewmanDendrogram } from './gn-dendrogram.js';
import { buildMergeDendrogram } from './merge-dendrogram.js';
import {
    createDendrogramController,
    layoutDendrogramTree,
    cutDendrogramAtLevel
} from '../algo_viz_common/dendrogram.js';
import {
    EIGENVALUE_ZERO_TOL,
    EIGENVALUE_TIE_TOL,
    POSITION_TIE_TOL,
    edgePairsFromFlat,
    scorePartitionCut,
    canonicalizePositions,
    computeFiedlerPositions,
    computeCutSweep,
    findPositionTieGroups,
    compareCutWithKmeans,
    buildLineCutModel,
    formatKmeansDiffNote,
    formatZeroNodesNote
} from './cut-line.js';
import {
    renderPartitionCutSummary,
    createCutLineController,
    hitTestCutLineNode,
    hitTestSweepChartJ
} from './cut-line-view.js';
import {
    DEFAULT_MAX_ROUNDS,
    SETTLE_GAP_TOL,
    ZERO_SIDE_TOL,
    mulberry32,
    generateSeededStart,
    buildAdjacency,
    computeWeightedAverage,
    stretchToUnit,
    stepNeighborHalfway,
    maxAbsDiff,
    countSidesOfZero,
    computeNodeNextMove,
    computeRoundsTrace,
    formatRoundSentence,
    formatNextMoveReadout
} from './cut-rounds.js';
import {
    drawRoundsLineCanvas,
    createCutRoundsController
} from './cut-rounds-view.js';

const PHASE_INFO = {
    init: 'Every node starts in its own singleton community.',
    move: 'Local moving: testing a node move that increases modularity Q.',
    pass: 'Local moving pass finished; no single-node move improves Q further.',
    refine: 'Leiden refinement: splitting communities into connected subcommunities.',
    refine_merge: 'Leiden refinement merge: building connected subcommunities.',
    aggregate: 'Graph aggregation: collapsing communities into super-nodes for the next level.',
    remove_edge: 'Removing the remaining edge with the highest shortest-path betweenness.',
    split: 'Edge removal disconnected a component, creating a new level in the dendrogram.',
    merge: 'Merging the closest pair of clusters into a new level in the dendrogram.',
    embed: 'Computed the k smallest-eigenvalue normalized Laplacian eigenvectors (same vectors as the k largest of D^(-1/2) A D^(-1/2)) and row-normalized each node.',
    init_centroid: 'k-means++ selecting an initial centroid in the row-normalized eigenvector space.',
    assign: 'Assigning every node in the row-normalized eigenvector space to its nearest k-means centroid.',
    iterate: 'Completed one k-means iteration: centroids moved to updated positions (reported inertia was measured before the move).',
    relabel: 'Node adopts the most common label among its neighbors (ties broken randomly).',
    sweep: 'Completed one randomized asynchronous sweep across all nodes.',
    done: 'Converged: no further aggregation improves modularity.'
};

const ALGO_LABELS = {
    louvain: 'Louvain',
    leiden: 'Leiden',
    girvan_newman: 'Girvan-Newman',
    agglomerative: 'Agglomerative',
    walktrap: 'Walktrap',
    spectral: 'Spectral',
    label_propagation: 'Label Propagation'
};

const ALGO_GUIDE_IDS = {
    louvain: 'guide-louvain',
    leiden: 'guide-leiden',
    girvan_newman: 'guide-girvan-newman',
    agglomerative: 'guide-agglomerative',
    walktrap: 'guide-walktrap',
    label_propagation: 'guide-label-propagation',
    spectral: 'guide-spectral'
};

function getPhaseInfo(phase, algorithm, trace = null) {
    if (algorithm === 'girvan_newman') {
        if (phase === 'init') {
            return 'Starts with the graph\'s connected components before any edges are removed.';
        }
        if (phase === 'done') {
            return 'Finished removing edges and selected the dendrogram cut with highest modularity Q.';
        }
    }
    if (algorithm === 'agglomerative') {
        if (phase === 'merge') {
            return 'Merging the two clusters with minimum closed-neighborhood linkage distance.';
        }
        if (phase === 'done') {
            return 'Finished merging clusters and selected the dendrogram cut with highest modularity Q.';
        }
    }
    if (algorithm === 'walktrap') {
        if (phase === 'init') {
            return 'Computed t-step random-walk distributions for every node as a singleton community.';
        }
        if (phase === 'merge') {
            return 'Merging the two adjacent communities with the smallest Ward variance increase.';
        }
        if (phase === 'done') {
            return 'Finished adjacent merges and selected the dendrogram cut with highest modularity Q.';
        }
    }
    if (algorithm === 'spectral') {
        if (phase === 'init') {
            return 'Preparing normalized adjacency D^(-1/2) A D^(-1/2) for spectral embedding.';
        }
        if (phase === 'done') {
            return 'k-means converged on the normalized eigenvector embedding (best of 10 restarts by inertia).';
        }
    }
    if (algorithm === 'label_propagation') {
        if (phase === 'init') {
            return 'Every node starts with its own unique label.';
        }
        if (phase === 'done') {
            if (trace && trace.converged === false) {
                return 'Stopped at the 100-sweep cap before every node agreed with its neighborhood.';
            }
            return 'Converged: every node holds a label that is among its neighbors\' most common.';
        }
    }
    return PHASE_INFO[phase] || '';
}

function getDeterministicDetail(algorithm) {
    if (algorithm === 'agglomerative') {
        return 'Agglomerative clustering merges clusters deterministically (breaking exact distance ties by smallest cluster index), so seed-to-seed ARI is 1.0 by construction rather than an empirical stability measurement. Neighbor-overlap merges do not guarantee internal connectivity.';
    }
    if (algorithm === 'walktrap') {
        return 'Walktrap merges adjacent communities deterministically from exact t-step random-walk distances (breaking ties by smallest cluster index), so seed-to-seed ARI is 1.0 by construction rather than an empirical stability measurement. Every returned community is connected by construction.';
    }
    return 'Girvan-Newman always removes edges in the same order on a given graph, so seed-to-seed ARI is 1.0 by construction rather than an empirical stability measurement. Every returned community is also connected by construction.';
}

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
    aggMetric: 0,
    aggLinkage: 0,
    walktrapSteps: 4,
    spectralK: 0,
    spectralFixedK: 4,
    spectralPickedK: null,
    spectralView: 'kmeans',
    spectralColX: 0,
    spectralColY: 1,
    lastSpectralPlot: null,
    lastGraphRender: null,
    lastPartitionCut: null,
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
    gnAllowed: true,
    spectralAllowed: true,
    gnTraceBusy: false,
    gnStabilityBusy: false,
    gnNullBusy: false,
    pendingCapApplied: false,
    pendingMaxFrames: 0,
    dendrogram: null,
    activeCut: null,
    dendroHover: null,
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
let dendroCtrl = null;
let cutLineCtrl = null;
let cutRoundsCtrl = null;
let gnWorker = null;
let gnRunToken = 0;
let idleWaiters = [];

function checkIdle() {
    if (!state.gnTraceBusy && !state.gnStabilityBusy && !state.gnNullBusy && idleWaiters.length) {
        const waiters = idleWaiters.splice(0, idleWaiters.length);
        for (const resolve of waiters) resolve();
    }
}

function whenIdle() {
    if (!state.gnTraceBusy && !state.gnStabilityBusy && !state.gnNullBusy) {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        idleWaiters.push(resolve);
    });
}

function cancelPendingGnWorker() {
    gnRunToken++;
    if ((state.gnTraceBusy || state.gnStabilityBusy || state.gnNullBusy) && gnWorker) {
        gnWorker.terminate();
        gnWorker = null;
    }
    state.gnTraceBusy = false;
    state.gnStabilityBusy = false;
    state.gnNullBusy = false;
    if (dom.rewireAgainBtn) dom.rewireAgainBtn.disabled = false;
    if (dom.runAriBtn && !isDeterministicAlgorithm(state.algorithm)) {
        dom.runAriBtn.disabled = false;
    }
    showBanner('');
    checkIdle();
}

function ensureGnWorker() {
    if (gnWorker) return gnWorker;
    gnWorker = new Worker(new URL('./gn-worker.js', import.meta.url), { type: 'module' });
    gnWorker.addEventListener('message', handleGnWorkerMessage);
    gnWorker.addEventListener('error', (err) => {
        state.gnTraceBusy = false;
        state.gnStabilityBusy = false;
        state.gnNullBusy = false;
        if (dom.rewireAgainBtn) dom.rewireAgainBtn.disabled = false;
        if (dom.runAriBtn && !isDeterministicAlgorithm(state.algorithm)) {
            dom.runAriBtn.disabled = false;
        }
        showBanner(`Clustering worker failed: ${err.message || 'unknown error'}`, true);
        checkIdle();
    });
    return gnWorker;
}

function activeAlgoOpts() {
    if (state.algorithm === 'agglomerative') {
        return { metric: state.aggMetric, linkage: state.aggLinkage, targetK: 0 };
    }
    if (state.algorithm === 'walktrap') {
        return { steps: state.walktrapSteps };
    }
    if (state.algorithm === 'spectral') {
        return { k: state.spectralK };
    }
    return {};
}

function $(id) {
    return document.getElementById(id);
}

function collectDom() {
    const ids = [
        'engineBanner', 'sampleSelect', 'sampleDescription', 'mixingControls',
        'mixingSlider', 'mixingValue', 'newPlantedBtn', 'customControls',
        'edgeListInput', 'applyCustomBtn', 'customStatus',
        'algoLouvain', 'algoLeiden', 'algoGirvanNewman', 'algoAgglomerative', 'algoWalktrap',
        'algoSpectral', 'algoLabelPropagation', 'algoHowToLink', 'algoStepGuide',
        'gnCapNotice', 'spectralCapNotice', 'spectralControls', 'spectralPickedK', 'spectralAutoCheck',
        'spectralKSlider', 'spectralKInput', 'spectralKHint',
        'agglomerativeControls', 'aggMetricSelect', 'aggLinkageSelect',
        'walktrapControls', 'walktrapStepsSlider', 'walktrapStepsValue',
        'resolutionSlider', 'resolutionInput', 'resolutionHint',
        'seedInput', 'seedHint', 'granularitySelect', 'granFineOpt', 'granCoarseOpt',
        'runBtn', 'showLabelsCheck',
        'visualGrid', 'graphCanvas', 'graphMeta', 'hoverReadout',
        'embeddingColumn', 'embeddingMeta', 'embeddingCanvasWrap', 'embeddingCanvas', 'embeddingReadout',
        'spectralViewKmeans', 'spectralViewEigen', 'spectralViewLine', 'spectralAxisControls',
        'spectralColX', 'spectralColY', 'embeddingViewNote',
        'lineStatusPanel', 'lineStatusMessage', 'lineSetK2Btn',
        'lineActiveBody', 'lineDegenerateNote', 'lineZeroNote', 'cutLineCanvas', 'cutLineReadout',
        'cutSweepControls', 'cutSweepReadout', 'cutTieNotice',
        'cutSlider', 'cutAtZeroBtn', 'cutLowestBtn', 'cutSweepChart',
        'roundsFold', 'roundsLineCanvas', 'roundsMoveReadout', 'roundsSentence',
        'roundsMotionNote', 'roundsBackBtn', 'roundsPlayBtn', 'roundsStepBtn',
        'roundsRestartBtn', 'roundsCounter', 'roundsSlider', 'roundsNormalizeCheck',
        'roundsNewStartBtn', 'roundsSeedInput', 'roundsStartMeta',
        'eigenvaluesPanel', 'eigenvaluesMeta', 'eigenvaluesExplain',
        'eigenvaluesZeroNote', 'eigenvaluesTieNote', 'eigenvaluesList',
        'eigenvaluesAllFold', 'eigenvaluesAllSummary', 'eigenvaluesAllList',
        'gnTieNotice', 'gnCoarseNotice', 'gnBetweennessFold', 'gnBetweennessSummary',
        'gnBetweennessMeta', 'gnBetweennessTableWrap', 'gnBetweennessBody',
        'stepStartBtn', 'stepBackBtn', 'playPauseBtn', 'stepForwardBtn',
        'stepEndBtn', 'speedSelect', 'traceScrubber', 'stepCounter',
        'phaseBadge', 'phaseExplain', 'frameNote', 'frameMetric', 'traceCapNotice',
        'modularityChart',
        'dendrogramPanel', 'dendrogramCanvas', 'dendroCutMeta', 'resetBestCutBtn', 'dendroReadout',
        'metricQ', 'metricK', 'metricConnected', 'connectivityDetail', 'convergenceNotice',
        'summaryCutBox', 'summaryCutNotice', 'summaryCutValues', 'summaryCutFormula', 'summaryCutDetail',
        'plantedAriRow', 'metricPlantedAri',
        'ariControls', 'ariDeterministicNote', 'ariDeterministicDetail', 'ariSweepBody',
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

function showBanner(msg, isError = false, isBusy = false) {
    if (!dom.engineBanner) return;
    if (!msg) {
        dom.engineBanner.hidden = true;
        dom.engineBanner.textContent = '';
        dom.engineBanner.classList.remove('is-error', 'is-busy');
        return;
    }
    dom.engineBanner.hidden = false;
    dom.engineBanner.textContent = msg;
    dom.engineBanner.classList.toggle('is-error', isError);
    dom.engineBanner.classList.toggle('is-busy', isBusy && !isError);
}

function updateWorkerBanner() {
    const algoLabel = ALGO_LABELS[state.algorithm] || state.algorithm;
    if (state.gnTraceBusy) {
        showBanner(`Working: running ${algoLabel} in background worker...`, false, true);
        return;
    }
    if (state.gnStabilityBusy && state.gnNullBusy) {
        showBanner(`Working: running ${algoLabel} ARI stability and null-model draws in background worker...`, false, true);
        return;
    }
    if (state.gnStabilityBusy) {
        showBanner(`Working: running ${algoLabel} ARI stability sweep in background worker...`, false, true);
        return;
    }
    if (state.gnNullBusy) {
        showBanner(`Working: running ${algoLabel} degree-matched null draws in background worker...`, false, true);
        return;
    }
    showBanner('');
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

function syncSpectralControlsUi() {
    const isAuto = state.spectralK === 0;
    if (dom.spectralAutoCheck) dom.spectralAutoCheck.checked = isAuto;
    if (dom.spectralKSlider) {
        dom.spectralKSlider.disabled = isAuto;
        dom.spectralKSlider.value = String(Math.min(15, Math.max(1, state.spectralFixedK)));
    }
    if (dom.spectralKInput) {
        dom.spectralKInput.disabled = isAuto;
        dom.spectralKInput.value = String(state.spectralFixedK);
    }
    if (dom.spectralPickedK) {
        if (isAuto) {
            dom.spectralPickedK.textContent = state.spectralPickedK
                ? `Picked k = ${state.spectralPickedK} (auto)`
                : 'Auto (k = 1..8)';
        } else {
            dom.spectralPickedK.textContent = `Fixed k = ${state.spectralK}`;
        }
    }
    if (dom.resolutionHint && state.algorithm === 'spectral') {
        dom.resolutionHint.hidden = false;
        dom.resolutionHint.textContent = isAuto
            ? 'Resolution gamma affects reported Q and which k (1 to 8) automatic mode picks.'
            : 'Resolution gamma affects reported Q only (fixed-k spectral embedding and k-means do not use it).';
    }
}

function setAlgorithmUi(algo) {
    state.algorithm = algo;
    const isGn = algo === 'girvan_newman';
    const isAgg = algo === 'agglomerative';
    const isWt = algo === 'walktrap';
    const isSpec = algo === 'spectral';
    const isLpa = algo === 'label_propagation';
    const isHier = isHierarchicalAlgorithm(algo);
    const isDet = isDeterministicAlgorithm(algo);

    if (dom.algoLouvain) {
        dom.algoLouvain.setAttribute('aria-pressed', String(algo === 'louvain'));
        dom.algoLouvain.classList.toggle('is-active', algo === 'louvain');
    }
    if (dom.algoLeiden) {
        dom.algoLeiden.setAttribute('aria-pressed', String(algo === 'leiden'));
        dom.algoLeiden.classList.toggle('is-active', algo === 'leiden');
    }
    if (dom.algoGirvanNewman) {
        dom.algoGirvanNewman.setAttribute('aria-pressed', String(isGn));
        dom.algoGirvanNewman.classList.toggle('is-active', isGn);
    }
    if (dom.algoAgglomerative) {
        dom.algoAgglomerative.setAttribute('aria-pressed', String(isAgg));
        dom.algoAgglomerative.classList.toggle('is-active', isAgg);
    }
    if (dom.algoWalktrap) {
        dom.algoWalktrap.setAttribute('aria-pressed', String(isWt));
        dom.algoWalktrap.classList.toggle('is-active', isWt);
    }
    if (dom.algoSpectral) {
        dom.algoSpectral.setAttribute('aria-pressed', String(isSpec));
        dom.algoSpectral.classList.toggle('is-active', isSpec);
    }
    if (dom.algoLabelPropagation) {
        dom.algoLabelPropagation.setAttribute('aria-pressed', String(isLpa));
        dom.algoLabelPropagation.classList.toggle('is-active', isLpa);
    }
    if (dom.algoHowToLink) {
        const targetId = ALGO_GUIDE_IDS[algo] || 'guide-leiden';
        dom.algoHowToLink.setAttribute('href', `#${targetId}`);
    }
    if (dom.spectralControls) {
        dom.spectralControls.hidden = !isSpec;
    }
    if (dom.agglomerativeControls) {
        dom.agglomerativeControls.hidden = !isAgg;
    }
    if (dom.walktrapControls) {
        dom.walktrapControls.hidden = !isWt;
    }
    if (dom.resolutionHint) {
        if (isLpa) {
            dom.resolutionHint.hidden = false;
            dom.resolutionHint.textContent = 'Label propagation optimizes no score; resolution gamma affects reported Q only.';
        } else if (isSpec) {
            syncSpectralControlsUi();
        } else {
            dom.resolutionHint.hidden = true;
            dom.resolutionHint.textContent = '';
        }
    }
    if (dom.seedInput) {
        dom.seedInput.disabled = isDet;
    }
    if (dom.seedHint) {
        dom.seedHint.hidden = !isDet;
    }
    if (dom.granFineOpt) {
        dom.granFineOpt.textContent = isGn
            ? 'Fine (edge removals)'
            : (isAgg || isWt)
                ? 'Fine (all merges)'
                : isSpec
                    ? 'Fine (centroids & assigns)'
                    : isLpa
                        ? 'Fine (node relabels)'
                        : 'Fine (node moves)';
    }
    if (dom.granCoarseOpt) {
        dom.granCoarseOpt.textContent = isGn
            ? 'Coarse (splits)'
            : (isAgg || isWt)
                ? 'Coarse (key merges)'
                : isSpec
                    ? 'Coarse (k-means iterations)'
                    : isLpa
                        ? 'Coarse (sweeps)'
                        : 'Coarse (passes)';
    }
    if (dom.embeddingColumn) {
        dom.embeddingColumn.hidden = !isSpec;
    }
    if (dom.eigenvaluesPanel) {
        dom.eigenvaluesPanel.hidden = !isSpec;
    }
    if (dom.gnBetweennessFold) {
        dom.gnBetweennessFold.hidden = !isGn;
    }
    if (!isGn) {
        if (dom.gnTieNotice) {
            dom.gnTieNotice.hidden = true;
            dom.gnTieNotice.textContent = '';
        }
        if (dom.gnCoarseNotice) {
            dom.gnCoarseNotice.hidden = true;
            dom.gnCoarseNotice.textContent = '';
        }
    }
    if (dom.visualGrid) {
        dom.visualGrid.classList.toggle('has-embedding', isSpec);
    }
    if (dom.dendrogramPanel) {
        dom.dendrogramPanel.hidden = !isHier;
    }
    if (dom.ariDeterministicNote) {
        dom.ariDeterministicNote.hidden = !isDet;
    }
    if (dom.ariDeterministicDetail && isDet) {
        dom.ariDeterministicDetail.textContent = getDeterministicDetail(algo);
    }
    if (dom.ariSweepBody) {
        dom.ariSweepBody.hidden = isDet;
    }
    if (dom.ariSeedsInput) {
        dom.ariSeedsInput.disabled = isDet;
    }
    if (dom.runAriBtn) {
        dom.runAriBtn.disabled = isDet;
    }
}

function updateGirvanNewmanCapUi() {
    const edgeCount = state.graph ? state.graph.edges.length / 2 : 0;
    const allowed = isGirvanNewmanAllowed(edgeCount);
    state.gnAllowed = allowed;

    if (dom.algoGirvanNewman) {
        dom.algoGirvanNewman.disabled = !allowed;
        dom.algoGirvanNewman.setAttribute('aria-disabled', String(!allowed));
    }
    if (dom.gnCapNotice) {
        dom.gnCapNotice.hidden = allowed;
        dom.gnCapNotice.textContent = allowed ? '' : girvanNewmanCapReason(edgeCount);
    }
    if (!allowed && state.algorithm === 'girvan_newman') {
        setAlgorithmUi('leiden');
    }
}

function updateSpectralCapUi() {
    const nodeCount = state.graph ? state.graph.n : 0;
    const allowed = isSpectralAllowed(nodeCount);
    state.spectralAllowed = allowed;

    if (dom.algoSpectral) {
        dom.algoSpectral.disabled = !allowed;
        dom.algoSpectral.setAttribute('aria-disabled', String(!allowed));
    }
    if (dom.spectralCapNotice) {
        dom.spectralCapNotice.hidden = allowed;
        dom.spectralCapNotice.textContent = allowed ? '' : spectralCapReason(nodeCount);
    }
    if (!allowed && state.algorithm === 'spectral') {
        setAlgorithmUi('leiden');
    }
}

function syncControlsFromState() {
    updateGirvanNewmanCapUi();
    updateSpectralCapUi();
    setAlgorithmUi(state.algorithm);
    if (dom.resolutionSlider) dom.resolutionSlider.value = String(state.resolution);
    if (dom.resolutionInput) dom.resolutionInput.value = String(state.resolution);
    if (dom.seedInput) dom.seedInput.value = String(state.seed);
    if (dom.granularitySelect) dom.granularitySelect.value = String(state.granularity);
    if (dom.aggMetricSelect) dom.aggMetricSelect.value = String(state.aggMetric);
    if (dom.aggLinkageSelect) dom.aggLinkageSelect.value = String(state.aggLinkage);
    if (dom.walktrapStepsSlider) dom.walktrapStepsSlider.value = String(state.walktrapSteps);
    if (dom.walktrapStepsValue) dom.walktrapStepsValue.textContent = `t = ${state.walktrapSteps}`;
    syncSpectralControlsUi();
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
        if (graph.recommended.k !== undefined) {
            const recK = Math.max(0, Math.round(Number(graph.recommended.k) || 0));
            state.spectralK = recK;
            if (recK >= 1) state.spectralFixedK = recK;
        } else {
            state.spectralK = 0;
        }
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
    else if (sampleId === 'toy') graph = buildToyGraph();
    else if (sampleId === 'office') graph = buildOfficeGraph();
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

function updateDendroReadout() {
    if (!dom.dendroCutMeta && !dom.dendroReadout) return;
    const cut = state.activeCut;
    const tree = state.dendrogram;
    if (!cut || !tree) {
        if (dom.dendroCutMeta) dom.dendroCutMeta.textContent = '--';
        if (dom.resetBestCutBtn) dom.resetBestCutBtn.disabled = true;
        return;
    }

    const bestLevel = tree.levels[cut.bestLevelIndex];
    const isBest = cut.levelIndex === cut.bestLevelIndex;
    const bestTag = isBest ? 'best Q' : `best Q = ${bestLevel.modularity.toFixed(4)} at k = ${bestLevel.k}`;

    if (dom.dendroCutMeta) {
        dom.dendroCutMeta.textContent = `k = ${cut.k}, Q = ${cut.modularity.toFixed(4)} (${bestTag})`;
    }
    if (dom.resetBestCutBtn) {
        dom.resetBestCutBtn.disabled = isBest;
    }
    if (dom.dendroReadout) {
        const clampNote = tree.clampedCount > 0
            ? ` | ${tree.clampedCount} non-monotone ${tree.clampedCount === 1 ? 'height' : 'heights'} clamped`
            : '';
        if (state.dendroHover) {
            dom.dendroReadout.textContent = `Leaf ${state.dendroHover.label} (id ${state.dendroHover.leafIndex}) | community ${state.dendroHover.community} | ${cut.level?.label || ''}${clampNote}`;
        } else {
            const lvlText = cut.level?.label ? `${cut.level.label} | ` : '';
            dom.dendroReadout.textContent = `${lvlText}Drag the cut line or press Up/Down arrows (Home/End for extremes, B for best Q).${clampNote}`;
        }
    }
}

function findDendroLevelForFrame(frameIndex) {
    const tree = state.dendrogram;
    const frames = state.trace?.frames;
    if (!tree || !frames || !frames.length) return 0;
    const frame = frames[Math.max(0, Math.min(frames.length - 1, frameIndex))];
    if (frame && frame.phase === 'done') {
        return tree.bestLevelIndex;
    }
    if (state.algorithm === 'agglomerative' || state.algorithm === 'walktrap') {
        const k = Number(frame?.num_communities);
        if (Number.isFinite(k)) {
            const idx = k - tree.roots.length;
            return Math.max(0, Math.min(tree.levels.length - 1, idx));
        }
        return tree.bestLevelIndex;
    }
    let matched = 0;
    for (let i = 0; i < tree.levels.length; i++) {
        const fi = tree.levels[i].meta?.frameIndex;
        if (fi !== null && fi !== undefined && fi <= frameIndex) {
            matched = i;
        }
    }
    return matched;
}

function onDendrogramCutChange(cut) {
    if (!state.graph || !isHierarchicalAlgorithm(state.algorithm) || !cut) return;
    stopPlayback();
    state.activeCut = cut;

    const g = state.graph;
    const connected = engine.allCommunitiesConnected(g.n, g.edges, cut.membership);
    const disconnectedList = connected ? [] : findDisconnectedCommunities(g.n, g.edges, cut.membership);

    // Update Partition Summary to reflect the cut partition selected on the dendrogram.
    renderSummaryMetrics({
        membership: cut.membership,
        modularity: cut.modularity,
        communities: cut.k,
        connected,
        disconnectedList
    });

    // Keep trace player and graph view synced to the corresponding trace frame when available.
    const fi = cut.level?.meta?.frameIndex;
    const discSet = new Set(disconnectedList.map((d) => d.community));
    if (fi !== null && fi !== undefined && state.trace && fi >= 0 && fi < state.trace.frames.length) {
        state.frameIndex = fi;
        renderFrame({
            syncDendrogram: false,
            overrideMembership: cut.membership,
            overrideRemovedEdges: cut.level.meta.removedEdges || [],
            overrideDisconnected: discSet
        });
    } else if (dom.graphCanvas) {
        drawGraphCanvas(dom.graphCanvas, {
            graph: g,
            membership: cut.membership,
            removedEdges: cut.level?.meta?.removedEdges || [],
            disconnectedCommunities: discSet,
            hoverNode: state.hoverNode,
            showLabels: state.showLabels
        });
        updateHoverReadout();
    }

    updateDendroReadout();
}

function renderNullModelResult(nm) {
    state.nullModel = nm;
    if (!nm) return;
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
        dom.nullVerdict.textContent = formatNullVerdict(nm);
    }
    if (dom.nullChart) {
        drawNullComparisonChart(dom.nullChart, nm);
    }
}

function runGnNullInWorker(token, nullSeed) {
    const g = state.graph;
    if (!g) return;
    const algo = state.algorithm;
    const algoLabel = ALGO_LABELS[algo] || algo;
    const edgeCount = g.edges.length / 2;
    const draws = defaultNullDraws(g.n, edgeCount, algo);
    state.gnNullBusy = true;
    if (dom.rewireAgainBtn) dom.rewireAgainBtn.disabled = true;
    if (dom.nullRealQ) dom.nullRealQ.textContent = state.directQ.toFixed(4);
    if (dom.nullRewiredQ) dom.nullRewiredQ.textContent = '...';
    if (dom.nullDeltaQ) dom.nullDeltaQ.textContent = '...';
    if (dom.nullRange) dom.nullRange.textContent = 'Null range: computing...';
    if (dom.nullDrawsMeta) {
        dom.nullDrawsMeta.textContent = `Computing ${draws} rewired ${draws === 1 ? 'draw' : 'draws'}...`;
    }
    if (dom.nullVerdict) {
        dom.nullVerdict.textContent = `Running ${algoLabel} on ${draws} degree-matched null ${draws === 1 ? 'graph' : 'graphs'} in background worker...`;
    }

    const worker = ensureGnWorker();
    updateWorkerBanner();
    worker.postMessage({
        type: 'runNullModel',
        requestId: token,
        algorithm: algo,
        algoOpts: activeAlgoOpts(),
        n: g.n,
        edges: g.edges,
        resolution: state.resolution,
        seed: nullSeed,
        swapsPerEdge: state.swapsPerEdge,
        draws,
        realQ: state.directQ
    });
}

function runSpectralStabilityInWorker(token, explicitSeeds = null) {
    const g = state.graph;
    if (!g) return;
    const count = explicitSeeds !== null
        ? Math.max(2, Math.min(60, Math.round(explicitSeeds)))
        : defaultSpectralStabilitySeeds(g.n, state.stabilitySeeds);

    state.gnStabilityBusy = true;
    if (dom.runAriBtn) dom.runAriBtn.disabled = true;
    if (dom.ariDeterministicNote) dom.ariDeterministicNote.hidden = true;
    if (dom.ariSweepBody) dom.ariSweepBody.hidden = false;
    if (dom.ariMean) dom.ariMean.textContent = '...';
    if (dom.ariMin) dom.ariMin.textContent = '...';
    if (dom.ariMax) dom.ariMax.textContent = '...';
    if (dom.ariPairs) dom.ariPairs.textContent = `Computing ${count} seeds in background worker...`;
    if (dom.ariVerdict) dom.ariVerdict.textContent = `Running Spectral across ${count} seeds in background worker...`;
    updateWorkerBanner();

    const worker = ensureGnWorker();
    worker.postMessage({
        type: 'runStability',
        requestId: token,
        algorithm: 'spectral',
        algoOpts: activeAlgoOpts(),
        n: g.n,
        edges: g.edges,
        resolution: state.resolution,
        numSeeds: count,
        baseSeed: 1
    });
}

function handleGnWorkerMessage(event) {
    const msg = event.data || {};
    if (msg.requestId !== gnRunToken) {
        return;
    }

    if (msg.type === 'error') {
        state.gnTraceBusy = false;
        state.gnStabilityBusy = false;
        state.gnNullBusy = false;
        if (dom.rewireAgainBtn) dom.rewireAgainBtn.disabled = false;
        if (dom.runAriBtn && !isDeterministicAlgorithm(state.algorithm)) {
            dom.runAriBtn.disabled = false;
        }
        showBanner(`${ALGO_LABELS[state.algorithm] || state.algorithm} failed: ${msg.message}`, true);
        checkIdle();
        return;
    }

    if (msg.type === 'traceResult') {
        const g = state.graph;
        const algo = msg.algorithm || state.algorithm;
        state.gnTraceBusy = false;

        const rawTrace = msg.trace;
        const rawFrames = rawTrace.frames || [];
        const capApplied = state.pendingCapApplied;
        const maxFrames = state.pendingMaxFrames;
        const truncated = capApplied && rawFrames.length > maxFrames;
        if (truncated) {
            rawTrace.frames = [...rawFrames.slice(0, maxFrames - 1), rawFrames[rawFrames.length - 1]];
        }

        const membership = new Uint32Array(rawTrace.membership || []);
        state.directMembership = membership;
        state.directQ = Number(rawTrace.modularity) || 0;
        state.directCommunities = countCommunities(membership);
        state.connected = Boolean(msg.connected);
        state.disconnectedList = state.connected
            ? []
            : findDisconnectedCommunities(g.n, g.edges, membership);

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

        if (algo === 'spectral') {
            state.dendrogram = null;
            state.activeCut = null;
            state.dendroHover = null;
            if (dendroCtrl) dendroCtrl.setTree(null);
            if (dom.dendrogramPanel) dom.dendrogramPanel.hidden = true;
            cutLineCtrl?.resetForNewTrace();
            cutRoundsCtrl?.resetForNewTrace();

            const stepState = extractSpectralStepState(rawTrace, state.frameIndex);
            state.spectralPickedK = stepState.pickedK || state.directCommunities;
            syncSpectralControlsUi();

            renderSummaryMetrics();
            renderFrame({ syncDendrogram: false });
            runSpectralStabilityInWorker(msg.requestId, null);
            runGnNullInWorker(msg.requestId, state.seed);
            return;
        }

        state.spectralPickedK = null;
        if (algo === 'girvan_newman') {
            state.dendrogram = buildGirvanNewmanDendrogram(rawTrace, g.labels);
        } else if (algo === 'agglomerative') {
            state.dendrogram = buildMergeDendrogram(rawTrace, {
                algorithm: 'agglomerative',
                metricName: state.aggMetric === 1 ? 'cosine' : 'Jaccard',
                leafLabels: g.labels
            });
        } else if (algo === 'walktrap') {
            state.dendrogram = buildMergeDendrogram(rawTrace, {
                algorithm: 'walktrap',
                leafLabels: g.labels
            });
        }

        state.dendroHover = null;
        if (dom.dendrogramPanel) dom.dendrogramPanel.hidden = false;
        if (dendroCtrl) {
            state.activeCut = dendroCtrl.setTree(state.dendrogram, { emit: false });
        }

        renderSummaryMetrics();
        renderFrame({ syncDendrogram: false });
        updateDendroReadout();
        runStabilityAndRender();
        runGnNullInWorker(msg.requestId, state.seed);
        return;
    }

    if (msg.type === 'stabilityResult') {
        state.gnStabilityBusy = false;
        if (dom.runAriBtn && !isDeterministicAlgorithm(state.algorithm)) {
            dom.runAriBtn.disabled = false;
        }
        renderStabilityResult(msg.stability);
        updateWorkerBanner();
        checkIdle();
        return;
    }

    if (msg.type === 'nullModelResult') {
        state.gnNullBusy = false;
        if (dom.rewireAgainBtn) dom.rewireAgainBtn.disabled = false;
        renderNullModelResult(msg.nullModel);
        updateWorkerBanner();
        checkIdle();
    }
}

function runClustering() {
    if (!state.ready || !state.graph) return null;
    stopPlayback();
    updateGirvanNewmanCapUi();
    updateSpectralCapUi();

    const g = state.graph;

    if (isWorkerAlgorithm(state.algorithm)) {
        cancelPendingGnWorker();
        const token = ++gnRunToken;
        const isHier = isHierarchicalAlgorithm(state.algorithm);
        const isMergeAlgo = state.algorithm === 'agglomerative' || state.algorithm === 'walktrap';
        const capApplied = isMergeAlgo && state.granularity === 1 && g.n > FINE_TRACE_CAP_NODE_THRESHOLD;
        const maxFrames = capApplied ? FINE_TRACE_MAX_FRAMES : 0;
        const requestCap = capApplied ? maxFrames + 1 : 0;

        state.pendingCapApplied = capApplied;
        state.pendingMaxFrames = maxFrames;
        state.gnTraceBusy = true;
        state.gnStabilityBusy = false;
        state.gnNullBusy = false;
        state.nullModel = null;
        if (dom.rewireAgainBtn) dom.rewireAgainBtn.disabled = true;
        if (dom.runAriBtn && state.algorithm === 'spectral') dom.runAriBtn.disabled = true;
        if (dom.dendrogramPanel) dom.dendrogramPanel.hidden = !isHier;
        if (dom.embeddingColumn) dom.embeddingColumn.hidden = state.algorithm !== 'spectral';
        if (dom.eigenvaluesPanel) dom.eigenvaluesPanel.hidden = state.algorithm !== 'spectral';
        if (dom.gnBetweennessFold) dom.gnBetweennessFold.hidden = state.algorithm !== 'girvan_newman';
        updateWorkerBanner();

        const worker = ensureGnWorker();
        worker.postMessage({
            type: 'runTrace',
            requestId: token,
            algorithm: state.algorithm,
            algoOpts: activeAlgoOpts(),
            n: g.n,
            edges: g.edges,
            seed: state.seed,
            resolution: state.resolution,
            granularity: state.granularity,
            maxFrames: requestCap
        });
        return whenIdle().then(() => ({
            membership: state.directMembership,
            modularity: state.directQ,
            communities: state.directCommunities,
            connected: state.connected,
            trace: state.trace,
            traceTruncated: state.traceTruncated,
            dendrogram: state.dendrogram,
            pickedK: state.spectralPickedK
        }));
    }

    cancelPendingGnWorker();
    state.dendrogram = null;
    state.activeCut = null;
    state.dendroHover = null;
    state.spectralPickedK = null;
    cutLineCtrl?.resetForNewTrace();
    cutRoundsCtrl?.resetForNewTrace();
    if (dendroCtrl) dendroCtrl.setTree(null);
    if (dom.dendrogramPanel) dom.dendrogramPanel.hidden = true;
    if (dom.embeddingColumn) dom.embeddingColumn.hidden = true;
    if (dom.eigenvaluesPanel) dom.eigenvaluesPanel.hidden = true;
    if (dom.gnBetweennessFold) dom.gnBetweennessFold.hidden = true;
    if (dom.gnTieNotice) {
        dom.gnTieNotice.hidden = true;
        dom.gnTieNotice.textContent = '';
    }
    if (dom.gnCoarseNotice) {
        dom.gnCoarseNotice.hidden = true;
        dom.gnCoarseNotice.textContent = '';
    }

    const capApplied = state.granularity === 1 && g.n > FINE_TRACE_CAP_NODE_THRESHOLD;
    const maxFrames = capApplied ? FINE_TRACE_MAX_FRAMES : 0;
    const opts = activeAlgoOpts();

    // Direct WASM partition + trace WASM partition.
    state.directMembership = engine.runAlgorithm(state.algorithm, g.n, g.edges, state.seed, state.resolution, opts);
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
        requestCap,
        opts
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

function renderSummaryMetrics(override = null) {
    const g = state.graph;
    const membership = override ? override.membership : state.directMembership;
    const qVal = override ? override.modularity : state.directQ;
    const kVal = override ? override.communities : state.directCommunities;
    const isConn = override ? override.connected : state.connected;
    const discList = override ? override.disconnectedList : state.disconnectedList;

    if (dom.metricQ) dom.metricQ.textContent = Number(qVal).toFixed(4);
    if (dom.metricK) dom.metricK.textContent = String(kVal);

    if (dom.metricConnected) {
        dom.metricConnected.textContent = isConn ? 'All connected' : 'Disconnected';
        dom.metricConnected.classList.toggle('status-ok', isConn);
        dom.metricConnected.classList.toggle('status-bad', !isConn);
    }

    if (dom.connectivityDetail) {
        if (isConn) {
            if (state.algorithm === 'leiden') {
                dom.connectivityDetail.textContent = 'Every returned community is internally connected (guaranteed by Leiden refinement).';
            } else if (state.algorithm === 'girvan_newman') {
                dom.connectivityDetail.textContent = 'Every community is internally connected by construction because Girvan-Newman communities are connected components.';
            } else if (state.algorithm === 'walktrap') {
                dom.connectivityDetail.textContent = 'Every community is internally connected by construction because Walktrap only merges adjacent communities.';
            } else if (state.algorithm === 'agglomerative') {
                dom.connectivityDetail.textContent = 'Every returned community is internally connected for this metric, linkage, and cut.';
            } else if (state.algorithm === 'spectral') {
                dom.connectivityDetail.textContent = 'Every returned community is internally connected for this k and seed (not guaranteed in general by spectral k-means).';
            } else if (state.algorithm === 'label_propagation') {
                dom.connectivityDetail.textContent = 'Every returned community is internally connected for this seed (not guaranteed in general by label propagation).';
            } else {
                dom.connectivityDetail.textContent = 'Every returned community is internally connected for this seed and resolution.';
            }
        } else {
            const detail = discList
                .map((d) => `community ${d.community} (${d.size} nodes, largest piece ${d.largestPiece})`)
                .join('; ');
            if (state.algorithm === 'agglomerative') {
                dom.connectivityDetail.textContent = `Agglomerative clustering produced a disconnected community: ${detail} (nodes can share neighbors without sharing a direct edge).`;
            } else if (state.algorithm === 'spectral') {
                dom.connectivityDetail.textContent = `Spectral clustering produced a disconnected community: ${detail} (k-means partitions eigenvector coordinates without enforcing graph connectivity).`;
            } else if (state.algorithm === 'label_propagation') {
                dom.connectivityDetail.textContent = `Label propagation produced a disconnected community: ${detail} (a label can survive on separate pockets after intermediate nodes relabel).`;
            } else {
                dom.connectivityDetail.textContent = `Louvain produced a disconnected community: ${detail}. Switch to Leiden to compare.`;
            }
        }
    }

    if (dom.convergenceNotice) {
        const notice = override && override.converged !== undefined
            ? formatConvergenceNotice({ converged: override.converged })
            : formatConvergenceNotice(state.trace);
        dom.convergenceNotice.hidden = !notice;
        dom.convergenceNotice.textContent = notice;
    }

    state.lastPartitionCut = renderPartitionCutSummary(dom, g, membership);

    if (dom.plantedAriRow && dom.metricPlantedAri) {
        if (g && g.planted && membership && g.planted.length === g.n) {
            const ari = engine.adjustedRandIndex(g.planted, membership);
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

function formatEigenvalue(val) {
    const num = Number(val) || 0;
    return Math.abs(num) < 1e-9 ? '0.0000' : num.toFixed(4);
}

function buildEigenvalueChip(indexZeroBased, val, isUsed, isBoundaryTie) {
    const item = document.createElement('div');
    item.className = 'gc-eig-item';
    if (isUsed) item.classList.add('is-used');
    if (isBoundaryTie) item.classList.add('is-boundary-tie');
    item.setAttribute('role', 'listitem');
    item.dataset.index = String(indexZeroBased + 1);
    item.dataset.value = String(val);
    item.dataset.used = String(isUsed);

    const idxSpan = document.createElement('span');
    idxSpan.className = 'gc-eig-idx';
    idxSpan.textContent = `L${indexZeroBased + 1}`;
    item.appendChild(idxSpan);

    const valSpan = document.createElement('span');
    valSpan.className = 'gc-eig-val';
    valSpan.textContent = formatEigenvalue(val);
    item.appendChild(valSpan);

    if (isBoundaryTie) {
        const tag = document.createElement('span');
        tag.className = 'gc-eig-tag';
        tag.textContent = isUsed ? 'used (tie)' : 'tie';
        item.appendChild(tag);
    } else if (isUsed) {
        const tag = document.createElement('span');
        tag.className = 'gc-eig-tag';
        tag.textContent = 'used';
        item.appendChild(tag);
    }
    return item;
}

function renderEigenvaluesPanel() {
    if (!dom.eigenvaluesPanel) return;
    const eigenvalues = Array.isArray(state.trace?.eigenvalues) ? state.trace.eigenvalues : [];
    if (state.algorithm !== 'spectral' || !eigenvalues.length) {
        dom.eigenvaluesPanel.hidden = true;
        return;
    }

    dom.eigenvaluesPanel.hidden = false;
    const stepState = extractSpectralStepState(state.trace, state.frameIndex);
    const pickedK = Math.max(0, Math.min(eigenvalues.length, stepState.pickedK || state.directCommunities || 0));
    const zeroCount = eigenvalues.filter((v) => Math.abs(Number(v)) < 1e-9).length;
    const hasCutoffTie = pickedK >= 1
        && pickedK < eigenvalues.length
        && Math.abs(Number(eigenvalues[pickedK - 1]) - Number(eigenvalues[pickedK])) <= 1e-6;

    if (dom.eigenvaluesMeta) {
        dom.eigenvaluesMeta.textContent = `Using smallest k = ${pickedK} of ${eigenvalues.length}`;
    }
    if (dom.eigenvaluesZeroNote) {
        dom.eigenvaluesZeroNote.textContent = `The number of zero eigenvalues is the number of connected components (${zeroCount} ${zeroCount === 1 ? 'zero' : 'zeros'}, ${zeroCount} ${zeroCount === 1 ? 'connected component' : 'connected components'}).`;
    }
    if (dom.eigenvaluesTieNote) {
        if (hasCutoffTie) {
            dom.eigenvaluesTieNote.hidden = false;
            dom.eigenvaluesTieNote.textContent = `Eigenvalues ${pickedK} and ${pickedK + 1} are equal (${formatEigenvalue(eigenvalues[pickedK - 1])} and ${formatEigenvalue(eigenvalues[pickedK])}), so the choice of eigenvectors at the k = ${pickedK} cutoff is arbitrary within that eigenspace.`;
        } else {
            dom.eigenvaluesTieNote.hidden = true;
            dom.eigenvaluesTieNote.textContent = '';
        }
    }

    const shownCount = Math.min(eigenvalues.length, Math.max(12, pickedK + 4));
    if (dom.eigenvaluesList) {
        dom.eigenvaluesList.replaceChildren();
        for (let i = 0; i < shownCount; i++) {
            const isUsed = i < pickedK;
            const isTie = hasCutoffTie && (i === pickedK - 1 || i === pickedK);
            dom.eigenvaluesList.appendChild(buildEigenvalueChip(i, eigenvalues[i], isUsed, isTie));
        }
    }

    if (dom.eigenvaluesAllFold && dom.eigenvaluesAllList) {
        if (eigenvalues.length > shownCount) {
            dom.eigenvaluesAllFold.hidden = false;
            if (dom.eigenvaluesAllSummary) {
                dom.eigenvaluesAllSummary.textContent = `Show all ${eigenvalues.length} eigenvalues`;
            }
            dom.eigenvaluesAllList.replaceChildren();
            for (let i = 0; i < eigenvalues.length; i++) {
                const isUsed = i < pickedK;
                const isTie = hasCutoffTie && (i === pickedK - 1 || i === pickedK);
                dom.eigenvaluesAllList.appendChild(buildEigenvalueChip(i, eigenvalues[i], isUsed, isTie));
            }
        } else {
            dom.eigenvaluesAllFold.hidden = true;
            dom.eigenvaluesAllFold.open = false;
            dom.eigenvaluesAllList.replaceChildren();
        }
    }
}

function syncSpectralAxisControls(kmeansDims) {
    const showPicker = state.spectralView === 'kmeans' && kmeansDims > 2;
    if (dom.spectralAxisControls) {
        dom.spectralAxisControls.hidden = !showPicker;
    }
    if (kmeansDims < 2) {
        state.spectralColX = 0;
        state.spectralColY = 0;
        return;
    }
    const pair = normalizeColumnPair(kmeansDims, state.spectralColX, state.spectralColY);
    state.spectralColX = pair.colX;
    state.spectralColY = pair.colY;

    if (!showPicker) return;

    const syncSelect = (sel, activeVal) => {
        if (!sel) return;
        if (sel.options.length !== kmeansDims) {
            sel.replaceChildren();
            for (let c = 0; c < kmeansDims; c++) {
                const opt = document.createElement('option');
                opt.value = String(c);
                opt.textContent = `Col ${c + 1} (v${c + 1})`;
                sel.appendChild(opt);
            }
        }
        sel.value = String(activeVal);
    };
    syncSelect(dom.spectralColX, state.spectralColX);
    syncSelect(dom.spectralColY, state.spectralColY);
}

function syncSpectralViewUi(resolved) {
    const isKmeans = state.spectralView === 'kmeans';
    const isEigen = state.spectralView === 'eigen';
    const isLine = state.spectralView === 'line';
    if (dom.spectralViewKmeans) {
        dom.spectralViewKmeans.classList.toggle('is-active', isKmeans);
        dom.spectralViewKmeans.setAttribute('aria-pressed', String(isKmeans));
    }
    if (dom.spectralViewEigen) {
        dom.spectralViewEigen.classList.toggle('is-active', isEigen);
        dom.spectralViewEigen.setAttribute('aria-pressed', String(isEigen));
    }
    if (dom.spectralViewLine) {
        dom.spectralViewLine.classList.toggle('is-active', isLine);
        dom.spectralViewLine.setAttribute('aria-pressed', String(isLine));
    }

    if (isLine || !resolved) return;

    const kVal = resolved.k || state.directCommunities;
    const kLabel = state.spectralK === 0
        ? `Picked k = ${kVal} (auto)`
        : `k = ${state.spectralK}`;

    if (dom.embeddingMeta) {
        if (resolved.mode === 'kmeans') {
            if (resolved.status === 'no_kmeans') {
                dom.embeddingMeta.textContent = `${kLabel} | k-means did not run`;
            } else if (resolved.status === 'k_is_1') {
                dom.embeddingMeta.textContent = `${kLabel} | 1D (single cluster)`;
            } else if (resolved.kmeansDims === 2) {
                dom.embeddingMeta.textContent = `${kLabel} | exact 2D (unit circle)`;
            } else {
                dom.embeddingMeta.textContent = `${kLabel} | cols ${resolved.colX + 1} & ${resolved.colY + 1} of ${resolved.kmeansDims}`;
            }
        } else {
            dom.embeddingMeta.textContent = resolved.n === 2
                ? `${kLabel} | eigenvectors 1 & 2 (n = 2)`
                : `${kLabel} | eigenvectors 2 & 3`;
        }
    }

    if (dom.embeddingViewNote) {
        if (resolved.mode === 'kmeans') {
            if (resolved.status === 'no_kmeans' || resolved.status === 'k_is_1') {
                dom.embeddingViewNote.textContent = resolved.statusMessage;
            } else if (resolved.kmeansDims === 2) {
                // A node that is zero in both eigenvectors cannot be scaled and stays at the center.
                const atCenter = resolved.points.filter(([x, y]) => x === 0 && y === 0).length;
                const centerNote = atCenter ? `, except ${atCenter} at the center with a value of zero in both eigenvectors` : '';
                dom.embeddingViewNote.textContent = `Exact 2D space k-means used: first 2 eigenvectors with rows scaled to unit length (points sit on the unit circle${centerNote}). Diamonds mark the engine's k-means centroids.`;
            } else {
                dom.embeddingViewNote.textContent = `2D projection of the ${resolved.kmeansDims}D row-normalized space k-means used (plotting columns ${resolved.colX + 1} and ${resolved.colY + 1} of ${resolved.kmeansDims}). Diamonds mark the engine's k-means centroids.`;
            }
        } else if (resolved.n === 2) {
            dom.embeddingViewNote.textContent = 'k-means did not use this picture; it ran on the row-normalized first k eigenvectors. With n = 2, this view plots raw eigenvectors 1 and 2, and diamonds mark each cluster\'s average position, not k-means centroids.';
        } else {
            dom.embeddingViewNote.textContent = 'k-means did not use this picture; it ran on the row-normalized first k eigenvectors. Diamonds here mark each cluster\'s average (v2, v3) position, not k-means centroids.';
        }
    }

    if (dom.embeddingCanvas) {
        const label = resolved.mode === 'kmeans'
            ? `Row-normalized k-means space plot (${resolved.xAxisLabel || 'no 2D plane'} vs ${resolved.yAxisLabel || ''})`
            : `Raw eigenvector plot (${resolved.xAxisLabel} vs ${resolved.yAxisLabel})`;
        dom.embeddingCanvas.setAttribute('aria-label', label);
    }
}

function edgeKey(u, v) {
    return `${Math.min(u, v)}:${Math.max(u, v)}`;
}

// Engine notes name nodes by position from 0. Swap in the labels on the drawing.
// Counts such as "34 nodes" and "super-node of 6 nodes" do not match.
function labelNoteNodes(note, graph) {
    return String(note ?? '').replace(/\bedge \((\d+), (\d+)\)|\bnode (\d+)\b/g, (_, u, v, id) => (
        id === undefined
            ? `edge ${formatEdgeLabel(graph, Number(u), Number(v))}`
            : `node ${graph?.labels?.[id] ?? id}`
    ));
}

function formatEdgeLabel(graph, u, v) {
    const lu = graph?.labels?.[u] ?? String(u);
    const lv = graph?.labels?.[v] ?? String(v);
    return `${lu} - ${lv}`;
}

function renderGirvanNewmanBetweenness(frame) {
    const empty = { hasScores: false, edgeList: null, edgeScores: null, lastRemovedEdge: null };
    if (state.algorithm !== 'girvan_newman') {
        if (dom.gnBetweennessFold) dom.gnBetweennessFold.hidden = true;
        if (dom.gnTieNotice) {
            dom.gnTieNotice.hidden = true;
            dom.gnTieNotice.textContent = '';
        }
        if (dom.gnCoarseNotice) {
            dom.gnCoarseNotice.hidden = true;
            dom.gnCoarseNotice.textContent = '';
        }
        return empty;
    }

    if (dom.gnBetweennessFold) dom.gnBetweennessFold.hidden = false;

    const edgeList = Array.isArray(state.trace?.edge_list) ? state.trace.edge_list : [];
    const edgeScores = Array.isArray(frame?.edge_scores) ? frame.edge_scores : [];
    const isRemovalStep = (frame.phase === 'remove_edge' || frame.phase === 'split')
        && edgeList.length > 0
        && edgeScores.length === edgeList.length;

    if (!isRemovalStep) {
        if (dom.gnTieNotice) {
            dom.gnTieNotice.hidden = true;
            dom.gnTieNotice.textContent = '';
        }
        if (dom.gnCoarseNotice) {
            dom.gnCoarseNotice.hidden = true;
            dom.gnCoarseNotice.textContent = '';
        }
        if (dom.gnBetweennessSummary) {
            dom.gnBetweennessSummary.textContent = 'Edge betweenness scores (step to a removal or split)';
        }
        if (dom.gnBetweennessMeta) {
            dom.gnBetweennessMeta.textContent = 'Step to any edge-removal or split frame to inspect every remaining edge\'s betweenness score.';
        }
        if (dom.gnBetweennessTableWrap) dom.gnBetweennessTableWrap.hidden = true;
        if (dom.gnBetweennessBody) dom.gnBetweennessBody.replaceChildren();
        return empty;
    }

    const removedEdges = Array.isArray(frame.removed_edges) ? frame.removed_edges : [];
    const lastRemoved = removedEdges.length ? removedEdges[removedEdges.length - 1] : null;
    const lastRemovedKey = lastRemoved ? edgeKey(lastRemoved[0], lastRemoved[1]) : null;
    const tiedEdges = Array.isArray(frame.tied_edges) ? frame.tied_edges : [];
    const tiedSet = new Set(tiedEdges.map((pair) => edgeKey(pair[0], pair[1])));

    const rows = [];
    for (let i = 0; i < edgeList.length; i++) {
        const raw = edgeScores[i];
        if (raw === null || raw === undefined) continue;
        const score = Number(raw);
        if (!Number.isFinite(score)) continue;
        const u = edgeList[i][0];
        const v = edgeList[i][1];
        const key = edgeKey(u, v);
        rows.push({
            edgeIndex: i,
            u,
            v,
            score,
            removed: key === lastRemovedKey,
            tied: tiedSet.has(key)
        });
    }

    // Tied scores can differ by rounding, so ties keep edge order.
    rows.sort((a, b) => {
        if (!(a.tied && b.tied) && b.score !== a.score) return b.score - a.score;
        return a.edgeIndex - b.edgeIndex;
    });

    const alreadyGone = edgeList.length - rows.length;
    const remLabel = lastRemoved ? formatEdgeLabel(state.graph, lastRemoved[0], lastRemoved[1]) : '';
    const topScore = rows.length ? rows[0].score : Number(frame.metric) || 0;

    if (dom.gnTieNotice) {
        if (tiedEdges.length > 0) {
            dom.gnTieNotice.hidden = false;
            dom.gnTieNotice.textContent = `Tie: ${tiedEdges.length} edges tied for highest betweenness (${topScore.toFixed(2)}); the engine takes the first in edge order (${remLabel}).`;
        } else {
            dom.gnTieNotice.hidden = true;
            dom.gnTieNotice.textContent = '';
        }
    }

    const focusCount = Array.isArray(frame.focus_edges) ? frame.focus_edges.length : 0;
    if (dom.gnCoarseNotice) {
        if (focusCount > 1) {
            dom.gnCoarseNotice.hidden = false;
            dom.gnCoarseNotice.textContent = `Coarse step covering ${focusCount} edge removals: the betweenness scores shown are those behind the last removal (${remLabel}).`;
        } else {
            dom.gnCoarseNotice.hidden = true;
            dom.gnCoarseNotice.textContent = '';
        }
    }

    if (dom.gnBetweennessSummary) {
        dom.gnBetweennessSummary.textContent = `Edge betweenness scores (${rows.length} remaining ${rows.length === 1 ? 'edge' : 'edges'})`;
    }
    if (dom.gnBetweennessMeta) {
        const goneText = alreadyGone > 0 ? ` (${alreadyGone} already removed earlier)` : '';
        const remText = remLabel ? ` Removed on this step: ${remLabel}.` : '';
        dom.gnBetweennessMeta.textContent = `All ${rows.length} remaining edges sorted by betweenness${goneText}.${remText}`;
    }
    if (dom.gnBetweennessTableWrap) {
        dom.gnBetweennessTableWrap.hidden = rows.length === 0;
    }

    if (dom.gnBetweennessBody) {
        const frag = document.createDocumentFragment();
        rows.forEach((row, idx) => {
            const tr = document.createElement('tr');
            tr.dataset.u = String(row.u);
            tr.dataset.v = String(row.v);
            tr.dataset.score = String(row.score);
            tr.dataset.removed = String(row.removed);
            tr.dataset.tied = String(row.tied);
            if (row.removed) tr.classList.add('is-removed');

            const tdRank = document.createElement('td');
            tdRank.textContent = String(idx + 1);
            tr.appendChild(tdRank);

            const tdEdge = document.createElement('td');
            tdEdge.textContent = formatEdgeLabel(state.graph, row.u, row.v);
            tr.appendChild(tdEdge);

            const tdScore = document.createElement('td');
            tdScore.textContent = row.score.toFixed(2);
            tr.appendChild(tdScore);

            const tdStatus = document.createElement('td');
            if (row.removed && row.tied) {
                const badge = document.createElement('span');
                badge.className = 'gc-edge-badge is-removed';
                badge.textContent = 'Removed (tied)';
                tdStatus.appendChild(badge);
            } else if (row.removed) {
                const badge = document.createElement('span');
                badge.className = 'gc-edge-badge is-removed';
                badge.textContent = 'Removed';
                tdStatus.appendChild(badge);
            } else if (row.tied) {
                const badge = document.createElement('span');
                badge.className = 'gc-edge-badge is-tied';
                badge.textContent = 'Tied';
                tdStatus.appendChild(badge);
            } else {
                tdStatus.textContent = 'Remaining';
            }
            tr.appendChild(tdStatus);
            frag.appendChild(tr);
        });
        dom.gnBetweennessBody.replaceChildren(frag);
    }

    return {
        hasScores: rows.length > 0,
        edgeList,
        edgeScores,
        lastRemovedEdge: lastRemoved
    };
}

function renderFrame(opts = {}) {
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
            const dendroNote = isHierarchicalAlgorithm(state.algorithm)
                ? ' The dendrogram below still includes all merges.'
                : '';
            const coarseLabel = isHierarchicalAlgorithm(state.algorithm)
                ? 'Coarse (key merges)'
                : state.algorithm === 'label_propagation'
                    ? 'Coarse (sweeps)'
                    : state.algorithm === 'spectral'
                        ? 'Coarse (k-means iterations)'
                        : 'Coarse (passes)';
            dom.traceCapNotice.textContent = `Fine trace capped at ${state.traceMaxFrames} frames: showing the first ${state.traceMaxFrames - 1} steps plus the final converged state (intermediate steps omitted). Switch Trace detail to ${coarseLabel} for a complete pass-level trace.${dendroNote}`;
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
        dom.phaseExplain.textContent = getPhaseInfo(frame.phase, state.algorithm, state.trace);
    }
    if (dom.frameNote) {
        let noteText = labelNoteNodes(frame.note, state.graph) || `Q = ${Number(frame.modularity).toFixed(4)}`;
        if (state.algorithm === 'spectral' && frame.phase === 'iterate') {
            if (noteText.includes('inertia=')) {
                noteText = noteText.replace('inertia=', 'inertia before move=');
            } else if (frame.metric_label === 'inertia') {
                noteText = `${noteText} (inertia measured before centroids moved)`;
            }
        }
        dom.frameNote.textContent = noteText;
    }
    if (dom.frameMetric) {
        const qStr = `Frame Q = ${Number(frame.modularity).toFixed(4)}, k = ${frame.num_communities}`;
        const rawMetric = frame.metric !== null && frame.metric !== undefined ? Number(frame.metric) : null;
        const formattedMetric = rawMetric === null
            ? ''
            : (rawMetric !== 0 && Math.abs(rawMetric) < 0.001 ? rawMetric.toExponential(3) : rawMetric.toFixed(4));
        const metricLabel = state.algorithm === 'spectral' && frame.phase === 'iterate' && frame.metric_label === 'inertia'
            ? 'inertia (before centroid move)'
            : frame.metric_label;
        const mStr = rawMetric !== null && metricLabel
            ? ` | ${metricLabel}: ${formattedMetric}`
            : '';
        dom.frameMetric.textContent = qStr + mStr;
    }

    if (dom.stepStartBtn) dom.stepStartBtn.disabled = idx === 0;
    if (dom.stepBackBtn) dom.stepBackBtn.disabled = idx === 0;
    if (dom.stepForwardBtn) dom.stepForwardBtn.disabled = idx >= total - 1;
    if (dom.stepEndBtn) dom.stepEndBtn.disabled = idx >= total - 1;

    const frameDiscSet = opts.overrideDisconnected !== undefined
        ? opts.overrideDisconnected
        : new Set(idx === total - 1 && !state.connected ? state.disconnectedList.map((d) => d.community) : []);

    const membershipToDraw = opts.overrideMembership || frame.membership;
    const removedToDraw = opts.overrideRemovedEdges !== undefined
        ? opts.overrideRemovedEdges
        : (frame.removed_edges || []);

    const gnScoresInfo = renderGirvanNewmanBetweenness(frame);
    const isSpectralLine = state.algorithm === 'spectral' && state.spectralView === 'line';

    if (state.algorithm === 'spectral' && isSpectralLine) {
        const preStep = extractSpectralStepState(state.trace, idx);
        const pickedK = preStep.pickedK || state.spectralPickedK || state.directCommunities;
        syncSpectralAxisControls(0);
        syncSpectralViewUi(null);
        state.lastSpectralPlot = null;
        const lineRes = cutLineCtrl?.render({
            active: true,
            graph: g,
            trace: state.trace,
            pickedK,
            kmeansMembership: state.directMembership || frame.membership,
            hoverNode: state.hoverNode,
            showLabels: state.showLabels
        });
        cutRoundsCtrl?.render({
            active: true,
            graph: g,
            lineModel: lineRes?.model || null,
            leftMask: cutLineCtrl?.getGraphOverlay(true)?.leftMask ?? null,
            hoverNode: state.hoverNode,
            showLabels: state.showLabels
        });
        renderEigenvaluesPanel();
    } else if (state.algorithm === 'spectral' && dom.embeddingCanvas) {
        cutLineCtrl?.render({ active: false });
        cutRoundsCtrl?.render({ active: false });
        const preStep = extractSpectralStepState(state.trace, idx);
        syncSpectralAxisControls(preStep.kmeansDims);
        const resolved = resolveSpectralPlotData(
            state.trace,
            idx,
            state.spectralView,
            state.spectralColX,
            state.spectralColY
        );
        syncSpectralViewUi(resolved);
        state.lastSpectralPlot = drawEmbeddingCanvas(dom.embeddingCanvas, {
            graph: g,
            trace: state.trace,
            frameIndex: idx,
            viewMode: state.spectralView,
            colX: state.spectralColX,
            colY: state.spectralColY,
            disconnectedCommunities: frameDiscSet,
            hoverNode: state.hoverNode,
            showLabels: state.showLabels
        });
        renderEigenvaluesPanel();
    } else {
        cutLineCtrl?.render({ active: false });
        cutRoundsCtrl?.render({ active: false });
        state.lastSpectralPlot = null;
        if (dom.eigenvaluesPanel) dom.eigenvaluesPanel.hidden = true;
    }

    if (dom.graphCanvas) {
        state.lastGraphRender = drawGraphCanvas(dom.graphCanvas, {
            graph: g,
            membership: membershipToDraw,
            focusNodes: frame.focus_nodes || [],
            focusEdges: frame.focus_edges || [],
            removedEdges: removedToDraw,
            edgeList: gnScoresInfo.hasScores ? gnScoresInfo.edgeList : null,
            edgeScores: gnScoresInfo.hasScores ? gnScoresInfo.edgeScores : null,
            lastRemovedEdge: gnScoresInfo.hasScores ? gnScoresInfo.lastRemovedEdge : null,
            disconnectedCommunities: frameDiscSet,
            hoverNode: state.hoverNode,
            showLabels: state.showLabels,
            cutOverlay: cutLineCtrl ? cutLineCtrl.getGraphOverlay(isSpectralLine) : null
        });
    }

    if (dom.modularityChart) {
        drawModularityChart(dom.modularityChart, state.trace.frames, idx);
    }

    if (opts.syncDendrogram !== false && isHierarchicalAlgorithm(state.algorithm) && dendroCtrl && state.dendrogram) {
        const matchedLevel = findDendroLevelForFrame(idx);
        state.activeCut = dendroCtrl.setCutLevel(matchedLevel, { emit: false });
        if (state.activeCut) {
            const cutConn = engine.allCommunitiesConnected(g.n, g.edges, state.activeCut.membership);
            renderSummaryMetrics({
                membership: state.activeCut.membership,
                modularity: state.activeCut.modularity,
                communities: state.activeCut.k,
                connected: cutConn,
                disconnectedList: cutConn ? [] : findDisconnectedCommunities(g.n, g.edges, state.activeCut.membership)
            });
        }
        updateDendroReadout();
    }

    updateHoverReadout();
}

function updateHoverReadout() {
    if (!dom.hoverReadout || !state.graph) return;
    const frame = currentFrame();
    const activeMembership = isHierarchicalAlgorithm(state.algorithm) && state.activeCut
        ? state.activeCut.membership
        : frame?.membership;
    const plot = state.lastSpectralPlot;
    if (state.hoverNode < 0 || !activeMembership) {
        dom.hoverReadout.textContent = 'Hover a node to inspect its degree and community. Drag nodes to rearrange.';
        if (state.algorithm === 'spectral' && state.spectralView === 'line') {
            cutLineCtrl?.updateHoverReadout(state.graph, -1, state.directMembership || frame?.membership);
        } else if (dom.embeddingReadout && state.algorithm === 'spectral') {
            if (state.spectralView === 'eigen') {
                const pairText = state.graph.n === 2 ? '(v1, v2)' : '(v2, v3)';
                dom.embeddingReadout.textContent = `Hover a node here or on the graph to highlight both views. Diamonds mark each cluster's average ${pairText} position.`;
            } else if (plot && plot.status !== 'ok') {
                dom.embeddingReadout.textContent = 'Hover a node on the graph to inspect its degree and community.';
            } else {
                dom.embeddingReadout.textContent = 'Hover a node here or on the graph to highlight both views. Diamonds mark the engine\'s k-means centroids.';
            }
        }
        return;
    }
    const i = state.hoverNode;
    const label = state.graph.labels[i];
    const deg = state.degrees[i];
    const comm = activeMembership[i];
    dom.hoverReadout.textContent = `Node ${label} (id ${i}) | degree ${deg} | community ${comm}`;

    if (state.algorithm === 'spectral' && state.spectralView === 'line') {
        cutLineCtrl?.updateHoverReadout(state.graph, i, state.directMembership || frame?.membership);
    } else if (dom.embeddingReadout && state.algorithm === 'spectral') {
        if (plot && plot.status === 'ok' && plot.points[i]) {
            const pt = plot.points[i];
            const [cxName, cyName] = plot.coordNames || ['x', 'y'];
            dom.embeddingReadout.textContent = `Node ${label} (id ${i}) | ${cxName} = ${Number(pt.x).toFixed(4)}, ${cyName} = ${Number(pt.y).toFixed(4)} | community ${comm}`;
        } else {
            dom.embeddingReadout.textContent = `Node ${label} (id ${i}) | community ${comm}`;
        }
    }
}

function renderStabilityResult(s) {
    state.stability = s;
    if (!s) return s;
    if (s.deterministic) {
        if (dom.ariDeterministicNote) dom.ariDeterministicNote.hidden = false;
        if (dom.ariSweepBody) dom.ariSweepBody.hidden = true;
        return s;
    }

    if (dom.ariDeterministicNote) dom.ariDeterministicNote.hidden = true;
    if (dom.ariSweepBody) dom.ariSweepBody.hidden = false;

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

function runStabilityAndRender(explicitSeeds = null) {
    if (!state.ready || !state.graph) return null;
    if (state.algorithm === 'spectral') {
        if (state.gnTraceBusy) return null;
        runSpectralStabilityInWorker(gnRunToken, explicitSeeds ?? state.stabilitySeeds);
        return null;
    }
    const s = runStabilityAnalysis(
        state.graph,
        state.algorithm,
        state.resolution,
        explicitSeeds ?? state.stabilitySeeds,
        1,
        activeAlgoOpts()
    );
    return renderStabilityResult(s);
}

function runNullAndRender(nullSeed = state.seed) {
    if (!state.ready || !state.graph) return null;
    if (isWorkerAlgorithm(state.algorithm)) {
        if (state.gnTraceBusy) return null;
        runGnNullInWorker(gnRunToken, nullSeed);
        return null;
    }
    const nm = runNullModelComparison(
        state.graph,
        state.algorithm,
        state.resolution,
        nullSeed,
        state.swapsPerEdge,
        state.directQ,
        null,
        activeAlgoOpts()
    );
    renderNullModelResult(nm);
    return nm;
}

function redrawAllCanvases() {
    renderFrame({ syncDendrogram: false });
    if (dendroCtrl && isHierarchicalAlgorithm(state.algorithm) && state.dendrogram) {
        dendroCtrl.redraw();
    }
    if (dom.ariHistogram && state.stability && !state.stability.deterministic) {
        drawAriHistogram(dom.ariHistogram, state.stability);
    }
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

    if (dom.embeddingCanvas) {
        dom.embeddingCanvas.addEventListener('pointermove', (e) => {
            if (state.algorithm !== 'spectral' || !state.trace) return;
            const hit = hitTestEmbeddingNode(dom.embeddingCanvas, state.trace, e.clientX, e.clientY, {
                frameIndex: state.frameIndex,
                viewMode: state.spectralView,
                colX: state.spectralColX,
                colY: state.spectralColY
            });
            if (hit !== state.hoverNode) {
                state.hoverNode = hit;
                renderFrame({ syncDendrogram: false });
            }
        });
        dom.embeddingCanvas.addEventListener('pointerleave', () => {
            if (state.dragNode < 0 && state.hoverNode !== -1) {
                state.hoverNode = -1;
                renderFrame({ syncDendrogram: false });
            }
        });
    }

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

function openGuideSectionById(sectionId) {
    const outer = dom.algoStepGuide;
    const section = sectionId ? $(sectionId) : null;
    if (!outer || !section || !outer.contains(section)) return false;
    outer.open = true;
    section.open = true;
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const summary = section.querySelector(':scope > summary');
    if (summary) summary.focus({ preventScroll: true });
    return true;
}

function openAlgorithmGuide(algo = state.algorithm) {
    return openGuideSectionById(ALGO_GUIDE_IDS[algo]);
}

function openGuideFromHash() {
    const id = window.location.hash.replace(/^#/, '');
    if (id.startsWith('guide-')) {
        openGuideSectionById(id);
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

    dom.algoGirvanNewman?.addEventListener('click', () => {
        if (!state.gnAllowed) return;
        setAlgorithmUi('girvan_newman');
        runClustering();
    });

    dom.algoAgglomerative?.addEventListener('click', () => {
        setAlgorithmUi('agglomerative');
        runClustering();
    });

    dom.algoWalktrap?.addEventListener('click', () => {
        setAlgorithmUi('walktrap');
        runClustering();
    });

    dom.algoSpectral?.addEventListener('click', () => {
        if (!state.spectralAllowed) return;
        setAlgorithmUi('spectral');
        runClustering();
    });

    dom.algoLabelPropagation?.addEventListener('click', () => {
        setAlgorithmUi('label_propagation');
        runClustering();
    });

    dom.algoHowToLink?.addEventListener('click', (e) => {
        e.preventDefault();
        openAlgorithmGuide(state.algorithm);
    });

    window.addEventListener('hashchange', openGuideFromHash);

    dom.spectralAutoCheck?.addEventListener('change', () => {
        const isAuto = Boolean(dom.spectralAutoCheck.checked);
        state.spectralK = isAuto ? 0 : state.spectralFixedK;
        syncSpectralControlsUi();
        if (state.algorithm === 'spectral') runClustering();
    });

    let spectralKTimer = null;
    const onSpectralKChange = (val, immediate = true) => {
        const maxK = Math.max(20, state.graph ? state.graph.n : 200);
        const k = Math.max(1, Math.min(maxK, Math.round(Number(val) || 4)));
        const changed = k !== state.spectralK;
        const hadPendingTimer = spectralKTimer !== null;
        state.spectralFixedK = k;
        state.spectralK = k;
        syncSpectralControlsUi();
        clearTimeout(spectralKTimer);
        spectralKTimer = null;
        if (state.algorithm !== 'spectral') return;
        if (!changed && !hadPendingTimer) return;
        if (!immediate) {
            spectralKTimer = setTimeout(() => {
                spectralKTimer = null;
                runClustering();
            }, 120);
        } else {
            runClustering();
        }
    };
    dom.spectralKSlider?.addEventListener('input', () => onSpectralKChange(dom.spectralKSlider.value, false));
    dom.spectralKSlider?.addEventListener('change', () => onSpectralKChange(dom.spectralKSlider.value, true));
    dom.spectralKInput?.addEventListener('change', () => onSpectralKChange(dom.spectralKInput.value, true));

    dom.spectralViewKmeans?.addEventListener('click', () => {
        if (state.spectralView === 'kmeans') return;
        state.spectralView = 'kmeans';
        renderFrame({ syncDendrogram: false });
    });

    dom.spectralViewEigen?.addEventListener('click', () => {
        if (state.spectralView === 'eigen') return;
        state.spectralView = 'eigen';
        renderFrame({ syncDendrogram: false });
    });

    dom.spectralViewLine?.addEventListener('click', () => {
        if (state.spectralView === 'line') return;
        state.spectralView = 'line';
        renderFrame({ syncDendrogram: false });
    });

    dom.spectralColX?.addEventListener('change', () => {
        const nextX = Number(dom.spectralColX.value);
        if (!Number.isInteger(nextX)) return;
        if (nextX === state.spectralColY) {
            state.spectralColY = state.spectralColX;
        }
        state.spectralColX = nextX;
        renderFrame({ syncDendrogram: false });
    });

    dom.spectralColY?.addEventListener('change', () => {
        const nextY = Number(dom.spectralColY.value);
        if (!Number.isInteger(nextY)) return;
        if (nextY === state.spectralColX) {
            state.spectralColX = state.spectralColY;
        }
        state.spectralColY = nextY;
        renderFrame({ syncDendrogram: false });
    });

    dom.aggMetricSelect?.addEventListener('change', () => {
        state.aggMetric = Number(dom.aggMetricSelect.value) === 1 ? 1 : 0;
        if (state.algorithm === 'agglomerative') runClustering();
    });

    dom.aggLinkageSelect?.addEventListener('change', () => {
        const val = Number(dom.aggLinkageSelect.value);
        state.aggLinkage = (val === 1 || val === 2) ? val : 0;
        if (state.algorithm === 'agglomerative') runClustering();
    });

    let wtDebounceTimer = null;
    const onWalktrapStepsChange = (val, immediate = true) => {
        const steps = Math.max(2, Math.min(8, Math.round(Number(val) || 4)));
        state.walktrapSteps = steps;
        if (dom.walktrapStepsSlider) dom.walktrapStepsSlider.value = String(steps);
        if (dom.walktrapStepsValue) dom.walktrapStepsValue.textContent = `t = ${steps}`;
        clearTimeout(wtDebounceTimer);
        if (state.algorithm !== 'walktrap') return;
        if (!immediate) {
            wtDebounceTimer = setTimeout(() => runClustering(), 100);
        } else {
            runClustering();
        }
    };
    dom.walktrapStepsSlider?.addEventListener('input', () => onWalktrapStepsChange(dom.walktrapStepsSlider.value, false));
    dom.walktrapStepsSlider?.addEventListener('change', () => onWalktrapStepsChange(dom.walktrapStepsSlider.value, true));

    dom.resetBestCutBtn?.addEventListener('click', () => {
        if (dendroCtrl && state.dendrogram) {
            dendroCtrl.resetToBest({ emit: true });
        }
    });

    let resDebounceTimer = null;
    const onResolutionChange = (val, immediate = true) => {
        const parsed = Math.max(0.05, Math.min(5.0, Number(val) || 1.0));
        state.resolution = Math.round(parsed * 100) / 100;
        if (dom.resolutionSlider) dom.resolutionSlider.value = String(Math.min(3.0, Math.max(0.05, state.resolution)));
        if (dom.resolutionInput) dom.resolutionInput.value = String(state.resolution);
        clearTimeout(resDebounceTimer);
        if (!immediate && isWorkerAlgorithm(state.algorithm)) {
            resDebounceTimer = setTimeout(() => runClustering(), 120);
        } else {
            runClustering();
        }
    };

    dom.resolutionSlider?.addEventListener('input', () => onResolutionChange(dom.resolutionSlider.value, false));
    dom.resolutionSlider?.addEventListener('change', () => onResolutionChange(dom.resolutionSlider.value, true));
    dom.resolutionInput?.addEventListener('change', () => onResolutionChange(dom.resolutionInput.value, true));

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
    whenIdle() {
        return whenIdle();
    },
    GIRVAN_NEWMAN_MAX_EDGES,
    SPECTRAL_MAX_NODES,
    engine,
    SAMPLES: {
        karate: buildKarateGraph,
        toy: buildToyGraph,
        office: buildOfficeGraph,
        ring_cliques: buildRingOfCliquesGraph,
        badly_connected: buildBadlyConnectedGraph,
        planted: buildPlantedPartitionGraph,
        KARATE_PUBLISHED_SPLIT,
        TOY_START
    },
    parseEdgeList,
    buildPlantedPartition: buildPlantedPartitionGraph,
    buildGirvanNewmanDendrogram,
    buildMergeDendrogram,
    layoutDendrogramTree,
    cutDendrogramAtLevel,
    extractSpectralStepState,
    computeEmbeddingBounds,
    hitTestEmbeddingNode,
    EIGENVALUE_ZERO_TOL,
    EIGENVALUE_TIE_TOL,
    POSITION_TIE_TOL,
    edgePairsFromFlat,
    scorePartitionCut,
    canonicalizePositions,
    computeFiedlerPositions,
    computeCutSweep,
    findPositionTieGroups,
    compareCutWithKmeans,
    buildLineCutModel,
    formatKmeansDiffNote,
    formatZeroNodesNote,
    hitTestCutLineNode,
    hitTestSweepChartJ,
    DEFAULT_MAX_ROUNDS,
    SETTLE_GAP_TOL,
    ZERO_SIDE_TOL,
    mulberry32,
    generateSeededStart,
    buildAdjacency,
    computeWeightedAverage,
    stretchToUnit,
    stepNeighborHalfway,
    maxAbsDiff,
    countSidesOfZero,
    computeNodeNextMove,
    computeRoundsTrace,
    formatRoundSentence,
    formatNextMoveReadout,
    drawRoundsLineCanvas,
    formatConvergenceNotice,
    defaultNullDraws,
    defaultSpectralStabilitySeeds,
    runStability(graph, algorithm, resolution, numSeeds = 20, baseSeed = 1, algoOpts = {}) {
        return runStabilityAnalysis(graph, algorithm, resolution, numSeeds, baseSeed, algoOpts);
    },
    runNullModel(graph, algorithm, resolution, seed = 1, swapsPerEdge = 10, numDraws = null, algoOpts = {}) {
        return runNullModelComparison(graph, algorithm, resolution, seed, swapsPerEdge, null, numDraws, algoOpts);
    },
    formatNullVerdict,
    loadSample(id, opts) {
        loadSampleById(id, opts);
        return this.getState();
    },
    loadGraph(graph, applyRecommended = false) {
        loadGraphObject(graph, applyRecommended);
        return this.getState();
    },
    setParams(opts = {}) {
        const algoOpt = opts.algorithm === 'spectral_kmeans' ? 'spectral' : opts.algorithm;
        if (
            algoOpt === 'louvain'
            || algoOpt === 'leiden'
            || algoOpt === 'agglomerative'
            || algoOpt === 'walktrap'
            || algoOpt === 'label_propagation'
        ) {
            setAlgorithmUi(algoOpt);
        } else if (algoOpt === 'girvan_newman') {
            updateGirvanNewmanCapUi();
            if (!state.gnAllowed) {
                return {
                    skipped: true,
                    reason: girvanNewmanCapReason(state.graph ? state.graph.edges.length / 2 : 0)
                };
            }
            setAlgorithmUi('girvan_newman');
        } else if (algoOpt === 'spectral') {
            updateSpectralCapUi();
            if (!state.spectralAllowed) {
                return {
                    skipped: true,
                    reason: spectralCapReason(state.graph ? state.graph.n : 0)
                };
            }
            setAlgorithmUi('spectral');
        }
        if (opts.resolution !== undefined) state.resolution = Number(opts.resolution);
        if (opts.seed !== undefined) state.seed = Math.max(1, Math.round(Number(opts.seed)));
        if (opts.granularity !== undefined) state.granularity = Number(opts.granularity) === 0 ? 0 : 1;
        if (opts.metric !== undefined) state.aggMetric = Number(opts.metric) === 1 ? 1 : 0;
        if (opts.linkage !== undefined) {
            const l = Number(opts.linkage);
            state.aggLinkage = (l === 1 || l === 2) ? l : 0;
        }
        if (opts.steps !== undefined) {
            state.walktrapSteps = Math.max(2, Math.min(8, Math.round(Number(opts.steps) || 4)));
        }
        if (opts.k !== undefined) {
            const maxK = Math.max(20, state.graph ? state.graph.n : 200);
            const parsedK = Math.max(0, Math.min(maxK, Math.round(Number(opts.k) || 0)));
            state.spectralK = parsedK;
            if (parsedK >= 1) {
                state.spectralFixedK = parsedK;
            }
        }
        if (opts.stabilitySeeds !== undefined) state.stabilitySeeds = Math.max(2, Math.min(60, Math.round(Number(opts.stabilitySeeds))));
        syncControlsFromState();
        return runClustering();
    },
    run() {
        return runClustering();
    },
    setSpectralView(mode, colX, colY) {
        state.spectralView = mode === 'eigen' ? 'eigen' : mode === 'line' ? 'line' : 'kmeans';
        if (Number.isInteger(colX)) state.spectralColX = colX;
        if (Number.isInteger(colY)) state.spectralColY = colY;
        renderFrame({ syncDendrogram: false });
        return {
            spectralView: state.spectralView,
            spectralColX: state.spectralColX,
            spectralColY: state.spectralColY
        };
    },
    setCutJ(j) {
        return cutLineCtrl ? cutLineCtrl.setCutJ(j) : null;
    },
    openRounds(shouldOpen = true) {
        return cutRoundsCtrl ? cutRoundsCtrl.openFold(shouldOpen) : null;
    },
    setRound(r) {
        return cutRoundsCtrl ? cutRoundsCtrl.setRound(r) : null;
    },
    stepRoundForward() {
        return cutRoundsCtrl ? cutRoundsCtrl.stepForward() : null;
    },
    stepRoundBack() {
        return cutRoundsCtrl ? cutRoundsCtrl.stepBack() : null;
    },
    restartRounds() {
        return cutRoundsCtrl ? cutRoundsCtrl.restart() : null;
    },
    newRoundsStart(seed = null) {
        return cutRoundsCtrl ? cutRoundsCtrl.newStart(seed) : null;
    },
    setRoundsNormalize(enabled) {
        return cutRoundsCtrl ? cutRoundsCtrl.setNormalize(enabled) : null;
    },
    selectRoundsNode(nodeIndex) {
        return cutRoundsCtrl ? cutRoundsCtrl.selectNode(nodeIndex) : null;
    },
    playRounds() {
        return cutRoundsCtrl ? cutRoundsCtrl.play() : false;
    },
    pauseRounds() {
        if (cutRoundsCtrl) cutRoundsCtrl.pause();
    },
    setHoverNode(nodeIndex) {
        const n = state.graph ? state.graph.n : 0;
        const next = Number.isInteger(nodeIndex) && nodeIndex >= 0 && nodeIndex < n ? nodeIndex : -1;
        state.hoverNode = next;
        renderFrame({ syncDendrogram: false });
        return next;
    },
    setCutLevel(levelIndex) {
        if (!dendroCtrl || !state.dendrogram) return null;
        return dendroCtrl.setCutLevel(levelIndex, { emit: true });
    },
    resetBestCut() {
        if (!dendroCtrl || !state.dendrogram) return null;
        return dendroCtrl.resetToBest({ emit: true });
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
            busy: state.gnTraceBusy || state.gnStabilityBusy || state.gnNullBusy,
            gnTraceBusy: state.gnTraceBusy,
            gnStabilityBusy: state.gnStabilityBusy,
            gnNullBusy: state.gnNullBusy,
            gnAllowed: state.gnAllowed,
            spectralAllowed: state.spectralAllowed,
            algorithm: state.algorithm,
            seed: state.seed,
            resolution: state.resolution,
            granularity: state.granularity,
            aggMetric: state.aggMetric,
            aggLinkage: state.aggLinkage,
            walktrapSteps: state.walktrapSteps,
            spectralK: state.spectralK,
            spectralPickedK: state.spectralPickedK,
            spectralView: state.spectralView,
            spectralColX: state.spectralColX,
            spectralColY: state.spectralColY,
            spectralPlot: state.lastSpectralPlot,
            graphRender: state.lastGraphRender,
            partitionCut: state.lastPartitionCut,
            cutLine: cutLineCtrl ? cutLineCtrl.getState() : null,
            cutRounds: cutRoundsCtrl ? cutRoundsCtrl.getState() : null,
            converged: state.trace ? state.trace.converged !== false : true,
            hoverNode: state.hoverNode,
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
            dendrogram: state.dendrogram,
            dendrogramCut: dendroCtrl ? dendroCtrl.getCutState() : null,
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
    if (dom.dendrogramCanvas) {
        dendroCtrl = createDendrogramController({
            canvas: dom.dendrogramCanvas,
            onCutChange: onDendrogramCutChange,
            onHover: (info) => {
                state.dendroHover = info;
                updateDendroReadout();
            },
            colorForCluster: (commId, light) => getCommunityColor(commId, light),
            getTheme: () => readThemeColors()
        });
    }
    cutLineCtrl = createCutLineController({
        dom,
        onSetK2: () => {
            state.spectralK = 2;
            state.spectralFixedK = 2;
            syncSpectralControlsUi();
            runClustering();
        },
        onCutChange: () => {
            if (!state.graph || !dom.graphCanvas) return;
            const frame = currentFrame();
            const isLine = state.algorithm === 'spectral' && state.spectralView === 'line';
            const cutOverlay = cutLineCtrl.getGraphOverlay(isLine);
            cutRoundsCtrl?.setSides?.(cutOverlay?.leftMask ?? null);
            state.lastGraphRender = drawGraphCanvas(dom.graphCanvas, {
                graph: state.graph,
                membership: frame ? frame.membership : state.directMembership,
                hoverNode: state.hoverNode,
                showLabels: state.showLabels,
                cutOverlay
            });
            updateHoverReadout();
        },
        onHoverChange: (hit) => {
            if (hit === state.hoverNode) return;
            state.hoverNode = hit;
            renderFrame({ syncDendrogram: false });
        }
    });
    cutRoundsCtrl = createCutRoundsController({
        dom,
        onHoverChange: (hit) => {
            if (hit === state.hoverNode) return;
            state.hoverNode = hit;
            renderFrame({ syncDendrogram: false });
        }
    });
    wireEvents();
    openGuideFromHash();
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
