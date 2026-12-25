// Canvas renderer and interaction controller for "Watch the rounds" inside the Line view.
// Reuses the 1D axis, frame, node-radius scaling, vertical stacking layout, and hit-testing
// exported from cut-line-view.js.

import { TOY_START } from '../algo_viz_common/small-graphs.js';
import { readThemeColors, getCommunityColor } from './renderer.js';
import {
    LINE_PAD,
    prepareCanvas,
    computeLineNodeRadius,
    drawLineAxisAndFrame,
    layoutLineNodes,
    hitTestCutLineNode
} from './cut-line-view.js';
import {
    DEFAULT_MAX_ROUNDS,
    generateSeededStart,
    computeNodeNextMove,
    computeRoundsTrace,
    formatRoundSentence,
    formatNextMoveReadout
} from './cut-rounds.js';

const ROUNDS_PLAY_MS = 280;
const FIXED_AXIS_TICKS = [-1, -0.5, 0, 0.5, 1];

function orderFromPositions(positions) {
    return Array.from({ length: positions.length }, (_, i) => i)
        .sort((a, b) => (positions[a] - positions[b]) || (a - b));
}

export function drawRoundsLineCanvas(canvas, options) {
    const {
        graph,
        trace,
        round = 0,
        leftMask = null,
        inspectNode = -1,
        showLabels = true
    } = options;

    const { ctx, width, height } = prepareCanvas(canvas);
    const theme = readThemeColors();

    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, width, height);

    if (!graph || !trace || !trace.rounds || !trace.rounds.length) {
        return null;
    }

    const r = Math.max(0, Math.min(trace.rounds.length - 1, Math.round(Number(round) || 0)));
    const positions = trace.rounds[r];
    const n = trace.n;

    const plot = {
        x: LINE_PAD.left,
        y: LINE_PAD.top,
        w: Math.max(20, width - LINE_PAD.left - LINE_PAD.right),
        h: Math.max(20, height - LINE_PAD.top - LINE_PAD.bottom)
    };

    let maxAbs = 1;
    for (let i = 0; i < n; i++) {
        const a = Math.abs(positions[i]);
        if (a > maxAbs) maxAbs = a;
    }
    const padExtent = maxAbs * 1.12;
    const bounds = { minX: -padExtent, maxX: padExtent };

    const baseRadius = computeLineNodeRadius(n, plot);
    const order = orderFromPositions(positions);
    const layout = layoutLineNodes({ n, order, positions }, bounds, plot, baseRadius);
    const { xOf, points } = layout;

    const showAverageLine = !trace.normalize;
    const averageScreenX = showAverageLine ? xOf(trace.weightedAverage) : null;
    const showZeroLine = trace.normalize || Math.abs(trace.weightedAverage) > 0.08;

    const ticks = drawLineAxisAndFrame(ctx, {
        width,
        height,
        plot,
        bounds,
        xOf,
        theme,
        axisLabel: 'Position (-1 to 1)',
        showZeroLine,
        ticks: maxAbs <= 1.0001 ? FIXED_AXIS_TICKS : null
    });

    // Top captions on the plot border.
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = theme.textSecondary;
    ctx.textAlign = 'left';
    const leftCaption = trace.normalize ? `Round ${r}` : `Round ${r} (plain rule)`;
    ctx.fillText(leftCaption, plot.x + 2, plot.y - 6);

    const showSolved = trace.normalize && !trace.degenerateSecond && Boolean(trace.solvedStretched);
    ctx.textAlign = 'right';
    if (showSolved) {
        ctx.fillText('Hollow: solved line', plot.x + plot.w - 2, plot.y - 6);
    } else if (!trace.normalize) {
        ctx.fillText(`Avg: ${trace.weightedAverage.toFixed(3)}`, plot.x + plot.w - 2, plot.y - 6);
    }

    // Mark the degree-weighted average pileup spot in plain-rule mode.
    if (showAverageLine && averageScreenX !== null) {
        ctx.save();
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(averageScreenX, plot.y - 2);
        ctx.lineTo(averageScreenX, plot.y + plot.h + 2);
        ctx.stroke();
        ctx.setLineDash([]);

        const tag = 'avg';
        const tagW = ctx.measureText(tag).width;
        const tagX = Math.max(plot.x + 90, Math.min(plot.x + plot.w - 75, averageScreenX));
        if (tagX - tagW / 2 > plot.x + 84 && tagX + tagW / 2 < plot.x + plot.w - 68) {
            ctx.fillStyle = theme.accent;
            ctx.font = '700 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(tag, tagX, plot.y - 6);
        }
        ctx.restore();
    }

    // Hollow target marks for the solved line (stretched to [-1, 1]).
    let solvedPoints = null;
    if (showSolved) {
        const solvedOrder = orderFromPositions(trace.solvedStretched);
        const solvedLayout = layoutLineNodes(
            { n, order: solvedOrder, positions: trace.solvedStretched },
            bounds,
            plot,
            baseRadius
        );
        solvedPoints = new Array(n);
        const ringRadius = baseRadius + 2.2;
        ctx.save();
        for (let idx = 0; idx < n; idx++) {
            const id = solvedOrder[idx];
            const sp = solvedLayout.points[id];
            const side = leftMask && leftMask[id] ? 0 : 1;
            const color = getCommunityColor(side, theme.light);
            ctx.beginPath();
            ctx.arc(sp.sx, sp.sy, ringRadius, 0, Math.PI * 2);
            ctx.strokeStyle = color;
            ctx.globalAlpha = id === inspectNode ? 1 : 0.78;
            ctx.lineWidth = id === inspectNode ? 2.4 : 1.7;
            ctx.stroke();
            solvedPoints[id] = {
                id,
                pos: trace.solvedStretched[id],
                sx: sp.sx,
                sy: sp.sy,
                cutSide: side,
                color
            };
        }
        ctx.restore();
    }

    // Next-move guide and neighbor highlights when a node is hovered or chosen by keyboard.
    const nextRoundPos = r + 1 < trace.rounds.length ? trace.rounds[r + 1] : null;
    const move = inspectNode >= 0 && inspectNode < n
        ? computeNodeNextMove(trace.adj, positions, inspectNode, nextRoundPos)
        : null;
    const neighborSet = new Set(move ? move.neighbors.map((nb) => nb.id) : []);

    if (move && points[inspectNode]) {
        const hp = points[inspectNode];
        const avgX = xOf(move.neighborAverage);
        const halfX = xOf(move.halfway);

        ctx.save();
        // Faint guide to the node's hollow solved target when visible.
        if (solvedPoints && solvedPoints[inspectNode]) {
            const sp = solvedPoints[inspectNode];
            ctx.strokeStyle = theme.textSecondary;
            ctx.globalAlpha = 0.45;
            ctx.lineWidth = 1.2;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(hp.sx, hp.sy);
            ctx.lineTo(sp.sx, sp.sy);
            ctx.stroke();
        }

        // Line from current position toward neighbor average, with arrow at halfway.
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = theme.focus;
        ctx.lineWidth = 1.8;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(hp.sx, hp.sy);
        ctx.lineTo(avgX, hp.sy);
        ctx.stroke();
        ctx.setLineDash([]);

        // Diamond at neighbor average.
        ctx.fillStyle = theme.canvasBg;
        ctx.strokeStyle = theme.focus;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(avgX, hp.sy - 4.5);
        ctx.lineTo(avgX + 4.5, hp.sy);
        ctx.lineTo(avgX, hp.sy + 4.5);
        ctx.lineTo(avgX - 4.5, hp.sy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Solid circle marker at the halfway move position.
        ctx.beginPath();
        ctx.arc(halfX, hp.sy, 4, 0, Math.PI * 2);
        ctx.fillStyle = theme.focus;
        ctx.fill();
        ctx.restore();
    }

    // Filled nodes at the current round, colored by side of the cut chosen above.
    const drawTextLabels = showLabels && n <= 45;
    ctx.font = `${Math.max(8, Math.round(baseRadius * 0.9))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const renderedPoints = new Array(n);
    for (let idx = 0; idx < n; idx++) {
        const id = order[idx];
        const pt = points[id];
        const side = leftMask && leftMask[id] ? 0 : 1;
        const fill = getCommunityColor(side, theme.light);
        const isInspect = id === inspectNode;
        const isNeighbor = neighborSet.has(id);
        const radius = isInspect ? baseRadius * 1.28 : baseRadius;

        if (isInspect) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(pt.sx, pt.sy, radius + 5, 0, Math.PI * 2);
            ctx.fillStyle = theme.light ? 'rgba(180, 83, 9, 0.18)' : 'rgba(251, 191, 36, 0.24)';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = theme.focus;
            ctx.stroke();
            ctx.restore();
        } else if (isNeighbor) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(pt.sx, pt.sy, radius + 3.2, 0, Math.PI * 2);
            ctx.lineWidth = 1.6;
            ctx.strokeStyle = theme.focus;
            ctx.stroke();
            ctx.restore();
        }

        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, radius, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = isInspect ? 2.2 : 1.3;
        ctx.strokeStyle = isInspect ? theme.focus : theme.canvasBg;
        ctx.stroke();

        if (drawTextLabels) {
            const label = graph.labels[id] ?? String(id);
            const shortLabel = label.length > 3 ? label.slice(0, 3) : label;
            const brightFill = !theme.light && side === 1;
            ctx.fillStyle = brightFill ? theme.nodeTextOnFillLight : theme.nodeTextOnFill;
            ctx.fillText(shortLabel, pt.sx, pt.sy + 0.5);
        }

        renderedPoints[id] = {
            id,
            rank: idx,
            pos: pt.pos,
            sx: pt.sx,
            sy: pt.sy,
            cutSide: side,
            color: fill
        };
    }

    return {
        status: 'ok',
        round: r,
        bounds,
        plot,
        baseRadius,
        ticks,
        points: renderedPoints,
        solvedPoints,
        averageScreenX,
        inspectNode,
        move
    };
}

// Manages the lazy, on-demand "Watch the rounds" fold inside the Line view.
export function createCutRoundsController(hooks) {
    const { dom, onHoverChange } = hooks;

    const motionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    let open = Boolean(dom.roundsFold?.open);
    let normalize = dom.roundsNormalizeCheck ? Boolean(dom.roundsNormalizeCheck.checked) : true;
    let useToyStart = false;
    let startSeed = 1;
    let currentRound = 0;
    let selectedNode = -1;
    let trace = null;
    let traceGraphRef = null;
    let traceLineModelRef = null;
    let computeCount = 0;
    let playing = false;
    let playTimer = null;
    let lastRender = null;
    let lastContext = null;
    let lastSentence = '';
    let lastMoveReadout = '';

    function isReducedMotion() {
        return Boolean(motionQuery && motionQuery.matches);
    }

    function stopPlay() {
        playing = false;
        if (playTimer !== null) {
            clearInterval(playTimer);
            playTimer = null;
        }
        syncPlayButtonUi();
    }

    function syncPlayButtonUi() {
        const reduced = isReducedMotion();
        if (dom.roundsPlayBtn) {
            dom.roundsPlayBtn.textContent = playing ? 'Pause' : 'Play';
            dom.roundsPlayBtn.setAttribute('aria-pressed', String(playing));
            dom.roundsPlayBtn.disabled = reduced || !trace || trace.lastRound <= 0;
        }
        if (dom.roundsMotionNote) {
            dom.roundsMotionNote.hidden = !reduced;
            dom.roundsMotionNote.textContent = reduced
                ? 'Reduced motion is enabled: autoplay is off; use Step, Back, or the slider.'
                : '';
        }
    }

    function syncSeedUi() {
        if (dom.roundsSeedInput) {
            dom.roundsSeedInput.value = String(startSeed);
        }
        if (dom.roundsStartMeta) {
            if (useToyStart) {
                dom.roundsStartMeta.textContent = 'Start: built-in toy positions';
            } else {
                const mirrorTag = trace && trace.mirrored ? ' (mirrored to match line)' : '';
                dom.roundsStartMeta.textContent = `Start seed ${startSeed}${mirrorTag}`;
            }
        }
    }

    function computeCurrentTrace() {
        if (!lastContext || !lastContext.graph || !lastContext.lineModel || lastContext.lineModel.status !== 'ok') {
            trace = null;
            return null;
        }
        const g = lastContext.graph;
        const lm = lastContext.lineModel;
        const useFixedToy = useToyStart && g.id === 'toy' && TOY_START.length === g.n;
        const start = useFixedToy ? TOY_START.slice() : generateSeededStart(g.n, startSeed);
        const allowMirror = !useFixedToy && !lm.degenerateSecond;

        trace = computeRoundsTrace({
            n: g.n,
            edges: g.edges,
            start,
            solvedPositions: lm.positions,
            normalize,
            maxRounds: DEFAULT_MAX_ROUNDS,
            degenerateSecond: lm.degenerateSecond,
            allowMirror,
            stopAfterSettled: true
        });
        traceGraphRef = g;
        traceLineModelRef = lm;
        computeCount++;
        return trace;
    }

    function activeInspectNode() {
        const g = lastContext?.graph;
        const n = g ? g.n : 0;
        const hover = lastContext?.hoverNode ?? -1;
        if (hover >= 0 && hover < n) return hover;
        if (selectedNode >= 0 && selectedNode < n) return selectedNode;
        return -1;
    }

    function drawCurrent() {
        if (!open || !lastContext || !lastContext.active || !lastContext.lineModel || lastContext.lineModel.status !== 'ok') {
            lastRender = null;
            return null;
        }
        if (!trace) {
            computeCurrentTrace();
        }
        if (!trace) return null;

        currentRound = Math.max(0, Math.min(trace.lastRound, currentRound));
        const g = lastContext.graph;
        const inspect = activeInspectNode();

        lastSentence = formatRoundSentence(trace, currentRound);
        if (dom.roundsSentence) {
            dom.roundsSentence.textContent = lastSentence;
        }

        if (dom.roundsSlider) {
            dom.roundsSlider.min = '0';
            dom.roundsSlider.max = String(trace.lastRound);
            dom.roundsSlider.value = String(currentRound);
            dom.roundsSlider.setAttribute('aria-valuetext', `Round ${currentRound} of ${trace.lastRound}`);
            dom.roundsSlider.disabled = trace.lastRound <= 0;
        }
        if (dom.roundsCounter) {
            dom.roundsCounter.textContent = `Round ${currentRound} / ${trace.lastRound}`;
        }
        if (dom.roundsBackBtn) dom.roundsBackBtn.disabled = currentRound <= 0;
        if (dom.roundsStepBtn) dom.roundsStepBtn.disabled = currentRound >= trace.lastRound;
        if (dom.roundsRestartBtn) dom.roundsRestartBtn.disabled = currentRound <= 0 && !playing;
        if (dom.roundsNormalizeCheck) dom.roundsNormalizeCheck.checked = normalize;

        syncPlayButtonUi();
        syncSeedUi();

        if (dom.roundsLineCanvas) {
            lastRender = drawRoundsLineCanvas(dom.roundsLineCanvas, {
                graph: g,
                trace,
                round: currentRound,
                leftMask: lastContext.leftMask,
                inspectNode: inspect,
                showLabels: lastContext.showLabels !== false
            });
        }

        const nextRoundPos = currentRound + 1 < trace.rounds.length ? trace.rounds[currentRound + 1] : null;
        const move = inspect >= 0
            ? computeNodeNextMove(trace.adj, trace.rounds[currentRound], inspect, nextRoundPos)
            : null;
        lastMoveReadout = formatNextMoveReadout(move, g.labels, trace.normalize);
        if (dom.roundsMoveReadout) {
            dom.roundsMoveReadout.textContent = lastMoveReadout;
        }

        return lastRender;
    }

    function render(ctx) {
        lastContext = ctx;
        const usable = Boolean(ctx && ctx.active && ctx.graph && ctx.lineModel && ctx.lineModel.status === 'ok');

        if (!usable) {
            stopPlay();
            lastRender = null;
            return null;
        }

        const graphChanged = ctx.graph !== traceGraphRef;
        const modelChanged = ctx.lineModel !== traceLineModelRef;
        if (graphChanged || modelChanged) {
            stopPlay();
            trace = null;
            traceGraphRef = ctx.graph;
            traceLineModelRef = ctx.lineModel;
            currentRound = 0;
            selectedNode = -1;
            if (graphChanged) {
                useToyStart = ctx.graph.id === 'toy';
                startSeed = 1;
            }
        }

        open = Boolean(dom.roundsFold?.open);
        if (!open) {
            stopPlay();
            lastRender = null;
            return null;
        }

        return drawCurrent();
    }

    // Recolors the current round when the cut above moves.
    function setSides(leftMask) {
        if (!lastContext) return;
        lastContext.leftMask = leftMask;
        drawCurrent();
    }

    function openFold(shouldOpen = true) {
        open = Boolean(shouldOpen);
        if (dom.roundsFold) {
            dom.roundsFold.open = open;
        }
        if (!open) {
            stopPlay();
            lastRender = null;
            return null;
        }
        return drawCurrent();
    }

    function setRound(nextRound) {
        stopPlay();
        if (!open) return null;
        if (!trace) computeCurrentTrace();
        if (!trace) return null;
        currentRound = Math.max(0, Math.min(trace.lastRound, Math.round(Number(nextRound) || 0)));
        return drawCurrent();
    }

    function stepForward() {
        return setRound(currentRound + 1);
    }

    function stepBack() {
        return setRound(currentRound - 1);
    }

    function restart() {
        return setRound(0);
    }

    function newStart(explicitSeed = null) {
        stopPlay();
        if (explicitSeed !== null && explicitSeed !== undefined) {
            startSeed = Math.max(1, Math.round(Number(explicitSeed) || 1));
        } else if (useToyStart) {
            startSeed = 1;
        } else {
            startSeed++;
        }
        useToyStart = false;
        currentRound = 0;
        trace = null;
        if (open) {
            return drawCurrent();
        }
        syncSeedUi();
        return null;
    }

    function setNormalize(enabled) {
        stopPlay();
        normalize = Boolean(enabled);
        if (dom.roundsNormalizeCheck) dom.roundsNormalizeCheck.checked = normalize;
        trace = null;
        if (open) {
            return drawCurrent();
        }
        return null;
    }

    function selectNode(nodeIndex) {
        const n = lastContext?.graph ? lastContext.graph.n : 0;
        selectedNode = Number.isInteger(nodeIndex) && nodeIndex >= 0 && nodeIndex < n ? nodeIndex : -1;
        if (open) {
            return drawCurrent();
        }
        return null;
    }

    function play() {
        if (!open) return false;
        if (isReducedMotion()) {
            stopPlay();
            return false;
        }
        if (!trace) computeCurrentTrace();
        if (!trace || trace.lastRound <= 0) return false;
        if (currentRound >= trace.lastRound) {
            currentRound = 0;
            drawCurrent();
        }
        stopPlay();
        playing = true;
        syncPlayButtonUi();
        playTimer = setInterval(() => {
            if (!open || isReducedMotion() || !trace || currentRound >= trace.lastRound) {
                stopPlay();
                return;
            }
            currentRound++;
            drawCurrent();
            if (currentRound >= trace.lastRound) {
                stopPlay();
            }
        }, ROUNDS_PLAY_MS);
        return true;
    }

    function togglePlay() {
        if (playing) {
            stopPlay();
            return false;
        }
        return play();
    }

    function resetForNewTrace() {
        stopPlay();
        trace = null;
        traceLineModelRef = null;
        currentRound = 0;
        selectedNode = -1;
        lastRender = null;
    }

    function handleCanvasKeyDown(e) {
        if (!open || !trace || !trace.rounds.length) return;
        const pos = trace.rounds[currentRound];
        const order = orderFromPositions(pos);
        if (!order.length) return;

        const cur = selectedNode >= 0 ? selectedNode : activeInspectNode();
        const curIdx = order.indexOf(cur);

        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault();
            const nextIdx = curIdx < 0 ? 0 : Math.min(order.length - 1, curIdx + 1);
            selectNode(order[nextIdx]);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault();
            const prevIdx = curIdx < 0 ? order.length - 1 : Math.max(0, curIdx - 1);
            selectNode(order[prevIdx]);
        } else if (e.key === 'Home') {
            e.preventDefault();
            selectNode(order[0]);
        } else if (e.key === 'End') {
            e.preventDefault();
            selectNode(order[order.length - 1]);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            selectNode(-1);
        }
    }

    function wireEvents() {
        dom.roundsFold?.addEventListener('toggle', () => {
            open = Boolean(dom.roundsFold.open);
            if (!open) {
                stopPlay();
                lastRender = null;
            } else {
                drawCurrent();
            }
        });

        dom.roundsBackBtn?.addEventListener('click', () => stepBack());
        dom.roundsStepBtn?.addEventListener('click', () => stepForward());
        dom.roundsPlayBtn?.addEventListener('click', () => togglePlay());
        dom.roundsRestartBtn?.addEventListener('click', () => restart());
        dom.roundsNewStartBtn?.addEventListener('click', () => newStart(null));

        dom.roundsSeedInput?.addEventListener('change', () => {
            const parsed = Math.max(1, Math.round(Number(dom.roundsSeedInput.value) || 1));
            newStart(parsed);
        });

        dom.roundsSlider?.addEventListener('input', () => {
            setRound(dom.roundsSlider.value);
        });

        dom.roundsNormalizeCheck?.addEventListener('change', () => {
            setNormalize(dom.roundsNormalizeCheck.checked);
        });

        if (dom.roundsLineCanvas) {
            dom.roundsLineCanvas.addEventListener('pointermove', (e) => {
                if (!lastRender) return;
                const hit = hitTestCutLineNode(dom.roundsLineCanvas, lastRender, e.clientX, e.clientY);
                if (onHoverChange) onHoverChange(hit);
            });
            dom.roundsLineCanvas.addEventListener('pointerleave', () => {
                if (onHoverChange) onHoverChange(-1);
            });
            dom.roundsLineCanvas.addEventListener('click', (e) => {
                if (!lastRender) return;
                const hit = hitTestCutLineNode(dom.roundsLineCanvas, lastRender, e.clientX, e.clientY);
                if (hit >= 0) {
                    selectNode(hit);
                }
            });
            dom.roundsLineCanvas.addEventListener('keydown', handleCanvasKeyDown);
        }

        if (motionQuery && typeof motionQuery.addEventListener === 'function') {
            motionQuery.addEventListener('change', () => {
                if (isReducedMotion()) stopPlay();
                else syncPlayButtonUi();
            });
        }
    }

    wireEvents();

    return {
        render,
        setSides,
        openFold,
        setRound,
        stepForward,
        stepBack,
        restart,
        newStart,
        setNormalize,
        selectNode,
        play,
        pause: stopPlay,
        togglePlay,
        resetForNewTrace,
        getState() {
            return {
                open,
                computed: Boolean(trace),
                computeCount,
                round: currentRound,
                maxRound: trace ? trace.lastRound : 0,
                normalize,
                useToyStart,
                startSeed,
                playing,
                reducedMotion: isReducedMotion(),
                selectedNode,
                inspectNode: activeInspectNode(),
                trace,
                render: lastRender,
                sentence: lastSentence,
                moveReadout: lastMoveReadout
            };
        }
    };
}
