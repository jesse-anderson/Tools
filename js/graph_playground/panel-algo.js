// Algorithms panel: builds controls from the engine's catalog (op 6),
// writes CALL gds.... into the query box, previews missing weights, and
// steps through the engine's algorithm trace using the shared player.

import { $, count, fillSelect, make } from './dom.js';
import {
    ALGO_GUIDE,
    WEIGHT_MEANING,
    buildAlgoCypher,
    defaultWeightChoice,
    describeOrientation,
    edgeWeightProps,
    formatOrientation,
    inspectWeights,
    pickFarthestTarget
} from './graph-algo.js';

export function algoPanel(ctx) {
    let catalog = [];
    let source = 0;
    let target = 1;
    let targetPinned = false;  // Keeps a reader-chosen target until the graph changes.
    let weightPinned = false;  // Keeps a reader-chosen weight until the graph changes.
    let preferredOrient = null; // Keeps a preset or reader-chosen direction across algorithm switches.
    let orientPreset = false;   // True when the open graph supplied a direction preset.
    let targetHint = '';
    let setTarget = false;     // Alternates source/target on node clicks.
    let active = false;
    let lastGraphRef = null;
    let graphLoadedRef = null;
    let farCache = new Map();
    let defaultToken = 0;
    let resolvingTarget = false;

    const currentSpec = () => catalog.find((a) => a.procedure === $('algoPick').value) ?? catalog[0] ?? null;

    function syncRunButtons() {
        $('algoRun').disabled = !ctx.allowed || resolvingTarget;
        $('algoCopy').disabled = resolvingTarget;
    }

    function selectedScope() {
        const nodeLabels = [...$('algoLabels').querySelectorAll('input:checked')].map((i) => i.value);
        const relationshipTypes = [...$('algoTypes').querySelectorAll('input:checked')].map((i) => i.value);
        return { nodeLabels, relationshipTypes };
    }

    function fillScopeChecks() {
        const { nodes, edges } = ctx.graph;
        const labels = [...new Set(nodes.map((n) => n.label))].sort();
        const types = [...new Set(edges.map((e) => e.type))].sort();
        const checkList = (items) => items.map((val) => {
            const box = make('input', { type: 'checkbox', value: val });
            box.addEventListener('change', () => { refreshWeightDefaults(!weightPinned); syncUi({ highlightMissing: true, refreshTarget: true }); });
            return make('label', { className: 'gp-check' }, box, val);
        });
        $('algoLabels').replaceChildren(...(labels.length ? checkList(labels) : [make('span', { className: 'gp-hint', textContent: 'No labels' })]));
        $('algoTypes').replaceChildren(...(types.length ? checkList(types) : [make('span', { className: 'gp-hint', textContent: 'No relationship types' })]));
    }

    function fillNodeSelects() {
        const n = ctx.graph.nodes.length;
        source = Math.min(source, Math.max(n - 1, 0));
        if (target >= n || (n > 1 && target === source)) target = n > 1 ? (source === 0 ? Math.min(3, n - 1) : 0) : 0;
        const choices = [...new Set([...ctx.choices(), ...(n ? [source, target] : [])])]
            .map((i) => [i, `${ctx.who(i)} (#${i})`])
            .sort((a, b) => a[1].localeCompare(b[1]));
        fillSelect($('algoSource'), choices, source);
        fillSelect($('algoTarget'), choices, target);
    }

    function applyFarTarget(spec, picked, scope) {
        if (!spec) return;
        if (picked) {
            target = picked.target;
            fillNodeSelects();
            targetHint = `Default target: ${ctx.who(target)} (${count(picked.hops, 'hop')} from ${ctx.who(source)}).`;
        } else {
            fillNodeSelects();
            const hasFilter = scope.nodeLabels.length > 0 || scope.relationshipTypes.length > 0;
            targetHint = `No other node is reachable from ${ctx.who(source)} with this ${hasFilter ? 'direction and filter' : 'direction'}; keeping ${ctx.who(target)}.`;
        }
        $('algoTargetHint').textContent = targetHint;
        $('algoTargetHint').hidden = !targetHint;
        $('algoCypher').textContent = buildAlgoCypher(spec, currentOptions(spec));
    }

    /** Ask the engine's single-source BFS for the farthest reachable node from source. */
    function refreshDefaultTarget() {
        const spec = currentSpec();
        const token = ++defaultToken;
        resolvingTarget = false;
        if (!spec || !(spec.needsSource && spec.needsTarget) || targetPinned || ctx.graph.nodes.length < 2) {
            targetHint = '';
            $('algoTargetHint').textContent = '';
            $('algoTargetHint').hidden = true;
            syncRunButtons();
            return;
        }
        if (!ctx.allowed || graphLoadedRef !== ctx.graph) {
            syncRunButtons();
            return;
        }
        const bfsSpec = catalog.find((a) => a.algorithm === 'bfs_all');
        if (!bfsSpec) {
            syncRunButtons();
            return;
        }
        const scope = selectedScope();
        const orientation = $('algoOrient').value || spec.defaultOrientation;
        const key = `${source}|${orientation}|${scope.nodeLabels.join(',')}|${scope.relationshipTypes.join(',')}`;
        if (farCache.has(key)) {
            applyFarTarget(spec, farCache.get(key), scope);
            syncRunButtons();
            return;
        }
        const graphAtStart = ctx.graph;
        const bfsCypher = buildAlgoCypher(bfsSpec, {
            orientation,
            sourceNode: source,
            nodeLabels: scope.nodeLabels,
            relationshipTypes: scope.relationshipTypes
        });
        resolvingTarget = true;
        syncRunButtons();
        ctx.probeEngine(bfsCypher).then((result) => {
            if (token !== defaultToken || graphAtStart !== ctx.graph) return;
            const picked = pickFarthestTarget(result, source);
            farCache.set(key, picked);
            resolvingTarget = false;
            applyFarTarget(currentSpec(), picked, scope);
            syncRunButtons();
        }).catch(() => {
            if (token !== defaultToken || graphAtStart !== ctx.graph) return;
            resolvingTarget = false;
            syncRunButtons();
        });
    }

    function refreshWeightDefaults(resetChoice) {
        const scope = selectedScope();
        const props = edgeWeightProps(ctx.graph, scope);
        $('algoWeightProps').replaceChildren(...props.map((p) => make('option', { value: p.name })));
        if (!resetChoice) return;
        const choice = defaultWeightChoice(currentSpec()?.algorithm, props);
        $('algoWeightProp').value = choice.weightProp;
        $('algoUnitWeight').checked = choice.assumeUnitWeight;
    }

    function currentOptions(spec) {
        const scope = selectedScope();
        return {
            orientation: $('algoOrient').value || spec.defaultOrientation,
            weightProp: $('algoWeightProp').value.trim(),
            assumeUnitWeight: $('algoUnitWeight').checked,
            sourceNode: ctx.graph.nodes.length ? source : null,
            targetNode: ctx.graph.nodes.length ? target : null,
            nodeLabels: scope.nodeLabels,
            relationshipTypes: scope.relationshipTypes,
            dampingFactor: $('algoDamping').value.trim(),
            maxIterations: $('algoMaxIter').value.trim(),
            tolerance: $('algoTolerance').value.trim()
        };
    }

    function updateOrientationUi(spec, resetOrientation = false) {
        const prev = $('algoOrient').value;
        const options = spec.orientations.map((o) => [o, formatOrientation(o)]);
        const chosen = preferredOrient && spec.orientations.includes(preferredOrient)
            ? preferredOrient
            : (!resetOrientation && spec.orientations.includes(prev) ? prev : spec.defaultOrientation);
        fillSelect($('algoOrient'), options, chosen);
        $('algoOrient').disabled = spec.orientations.length <= 1;
        const list = spec.orientations.map(formatOrientation).join(', ');
        $('algoOrientSupport').textContent = spec.orientations.length <= 1
            ? `Supported direction: ${list} only.`
            : `Supported directions: ${list}.`;
        $('algoOrientMeaning').textContent = describeOrientation(chosen, ctx.graph, selectedScope(), ctx.name);
    }

    function updateWeightUi(spec, { highlightMissing = false } = {}) {
        $('algoWeightBox').hidden = !spec.weighted;
        if (!spec.weighted) {
            $('algoMissingWeights').hidden = true;
            if (highlightMissing && active && !ctx.currentRun()?.algo) { ctx.view.mark(); ctx.setLegend(null); }
            return;
        }
        const meaning = WEIGHT_MEANING[spec.algorithm] ?? '';
        $('algoWeightMeaning').textContent = meaning;
        $('algoWeightMeaning').hidden = !meaning;
        const unit = $('algoUnitWeight').checked;
        $('algoWeightProp').disabled = unit;
        const scope = selectedScope();
        const props = edgeWeightProps(ctx.graph, scope);
        if (unit) {
            $('algoWeightInfo').textContent = 'Using assumed weight 1 for every relationship (assumeUnitWeight: true). Uncheck to use a relationship property.';
            $('algoMissingWeights').hidden = true;
            if (highlightMissing && active && !ctx.currentRun()?.algo) { ctx.view.mark(); ctx.setLegend(null); }
            return;
        }
        const prop = $('algoWeightProp').value.trim();
        const check = inspectWeights(ctx.graph, prop, scope);
        const propList = props.length ? ` Properties on relationships here: ${props.map((p) => `${p.name} (${p.numeric}/${p.total} numeric)`).join(', ')}.` : '';
        if (!prop) {
            $('algoWeightInfo').textContent = `Enter a numeric relationship property, or check "Assume weight 1 for every relationship".${propList}`;
            $('algoMissingWeights').hidden = true;
            if (highlightMissing && active && !ctx.currentRun()?.algo) { ctx.view.mark(); ctx.setLegend(null); }
            return;
        }
        $('algoWeightInfo').textContent = check.missing.length === 0
            ? `Every relationship in scope (${count(check.inScope.length, 'relationship')}) has a numeric '${prop}' weight.${propList}`
            : `${count(check.valid.length, 'relationship')} in scope have numeric '${prop}'; ${count(check.missing.length, 'relationship')} lack it.${propList}`;

        const warn = $('algoMissingWeights');
        if (check.missing.length > 0) {
            const lead = make('span', {
                textContent: `${count(check.missing.length, 'relationship')} in scope need weight '${prop}' (needs weight):`
            });
            const list = make('ul', {}, ...check.missing.slice(0, 12).map((edgeId) => {
                const e = ctx.graph.edges[edgeId];
                return make('li', { textContent: `#${edgeId}: ${ctx.who(e.from)} ${e.type} ${ctx.who(e.to)} (needs weight)` });
            }));
            if (check.missing.length > 12) list.append(make('li', { textContent: `and ${check.missing.length - 12} more` }));
            warn.replaceChildren(lead, list);
            warn.hidden = false;
            if (highlightMissing && active) {
                const edgeMap = new Map(check.missing.map((id) => [id, 'no']));
                const nodeMap = new Map();
                for (const id of check.missing) {
                    const e = ctx.graph.edges[id];
                    nodeMap.set(e.from, 'try');
                    nodeMap.set(e.to, 'try');
                }
                ctx.need(check.missing.slice(0, 20).flatMap((id) => [ctx.graph.edges[id].from, ctx.graph.edges[id].to]));
                ctx.view.mark({ nodes: nodeMap, edges: edgeMap, dim: true });
                ctx.setLegend({ kind: 'bridge', items: [{ state: 'no', label: `Needs weight '${prop}' (${check.missing.length})` }] });
            }
        } else if (check.negative.length > 0) {
            warn.replaceChildren(make('span', {
                textContent: `${count(check.negative.length, 'relationship')} have a negative '${prop}' value, which this algorithm refuses.`
            }));
            warn.hidden = false;
        } else {
            warn.hidden = true;
            if (highlightMissing && active && !ctx.currentRun()?.algo) { ctx.view.mark(); ctx.setLegend(null); }
        }
    }

    function syncUi({ highlightMissing = false, resetOrientation = false, refreshTarget = false } = {}) {
        const spec = currentSpec();
        $('algoUnavailable').hidden = catalog.length > 0;
        $('algoBody').hidden = catalog.length === 0;
        if (!spec) return;

        updateOrientationUi(spec, resetOrientation);
        $('algoEndsBox').hidden = !(spec.needsSource || spec.needsTarget);
        $('algoSourceBox').hidden = !spec.needsSource;
        $('algoTargetBox').hidden = !spec.needsTarget;
        $('algoClickHint').hidden = !(spec.needsSource || spec.needsTarget);
        if (spec.needsSource && spec.needsTarget) {
            $('algoClickHint').textContent = `Click a node on the drawing to set the ${setTarget ? 'target' : 'source'}.`;
        } else if (spec.needsSource) {
            $('algoClickHint').textContent = 'Click a node on the drawing to set the source.';
        }

        const opts = new Set(spec.options ?? []);
        $('algoScopeFold').hidden = !(opts.has('nodeLabels') || opts.has('relationshipTypes'));
        const hasParams = opts.has('dampingFactor') || opts.has('maxIterations') || opts.has('tolerance');
        $('algoParamsFold').hidden = !hasParams;

        updateWeightUi(spec, { highlightMissing });

        const guide = ALGO_GUIDE[spec.algorithm];
        $('algoHowText').textContent = guide?.how ?? `Runs ${spec.procedure} on the graph and returns ${spec.yieldColumns.join(', ')}.`;
        const uniqueText = guide?.uniqueness ?? '';
        $('algoUniqueText').textContent = uniqueText;
        $('algoUniqueText').hidden = !uniqueText;
        const extra = guide?.extraNote ?? '';
        $('algoExtraNote').textContent = extra;
        $('algoExtraNote').hidden = !extra;

        $('algoCypher').textContent = buildAlgoCypher(spec, currentOptions(spec));
        if (refreshTarget) {
            refreshDefaultTarget();
        } else {
            $('algoTargetHint').textContent = targetHint;
            $('algoTargetHint').hidden = !targetHint || !(spec.needsSource && spec.needsTarget);
            syncRunButtons();
        }
    }

    function runCurrent() {
        const spec = currentSpec();
        if (!spec || !ctx.allowed || resolvingTarget) return;
        const cypher = buildAlgoCypher(spec, currentOptions(spec));
        $('algoCypher').textContent = cypher;
        ctx.runAlgoQuery(cypher);
    }

    function copyCurrent() {
        const spec = currentSpec();
        if (!spec || resolvingTarget) return;
        const cypher = buildAlgoCypher(spec, currentOptions(spec));
        $('algoCypher').textContent = cypher;
        ctx.copyAlgoQuery(cypher);
    }

    $('algoPick').addEventListener('change', () => {
        setTarget = false;
        if (!weightPinned) refreshWeightDefaults(true);
        syncUi({ highlightMissing: true, resetOrientation: true, refreshTarget: true });
    });
    $('algoOrient').addEventListener('change', () => {
        if (orientPreset) preferredOrient = $('algoOrient').value;
        syncUi({ refreshTarget: true });
    });
    $('algoSource').addEventListener('change', () => {
        source = Number($('algoSource').value);
        fillNodeSelects();
        syncUi({ refreshTarget: true });
    });
    $('algoTarget').addEventListener('change', () => {
        target = Number($('algoTarget').value);
        targetPinned = true;
        targetHint = '';
        ++defaultToken;
        resolvingTarget = false;
        syncUi();
    });
    $('algoWeightProp').addEventListener('input', () => { weightPinned = true; syncUi({ highlightMissing: true }); });
    $('algoUnitWeight').addEventListener('change', () => { weightPinned = true; syncUi({ highlightMissing: true }); });
    for (const id of ['algoDamping', 'algoMaxIter', 'algoTolerance']) {
        $(id).addEventListener('input', () => syncUi());
    }
    $('algoRun').addEventListener('click', runCurrent);
    $('algoCopy').addEventListener('click', copyCurrent);

    /** Reset panel choices for a newly opened graph, applying any sample algoDefaults. */
    function resetForGraph() {
        const preset = ctx.algoDefaults;
        const n = ctx.graph.nodes.length;
        lastGraphRef = ctx.graph;
        farCache.clear();
        source = 0;
        target = 1;
        targetPinned = false;
        weightPinned = false;
        preferredOrient = null;
        orientPreset = false;
        targetHint = '';
        setTarget = false;

        if (preset) {
            if (preset.algorithm || preset.procedure) {
                const match = catalog.find((a) => a.algorithm === preset.algorithm || a.procedure === preset.procedure);
                if (match) $('algoPick').value = match.procedure;
            }
            if (Number.isInteger(preset.sourceNode) && preset.sourceNode >= 0 && preset.sourceNode < n) {
                source = preset.sourceNode;
            }
            if (Number.isInteger(preset.targetNode) && preset.targetNode >= 0 && preset.targetNode < n) {
                target = preset.targetNode;
                targetPinned = true;
            }
            if (preset.orientation) {
                preferredOrient = preset.orientation;
                orientPreset = true;
            }
        }

        fillScopeChecks();
        fillNodeSelects();
        refreshWeightDefaults(true);

        if (preset) {
            if (preset.weightProp !== undefined) {
                $('algoWeightProp').value = preset.weightProp;
                $('algoUnitWeight').checked = Boolean(preset.assumeUnitWeight);
                weightPinned = true;
            } else if (preset.assumeUnitWeight !== undefined) {
                $('algoUnitWeight').checked = Boolean(preset.assumeUnitWeight);
                weightPinned = true;
            }
        }
    }

    return {
        setCatalog(list) {
            catalog = Array.isArray(list) ? list : [];
            fillSelect($('algoPick'), catalog.map((a) => [a.procedure, a.label]), catalog[0]?.procedure);
            if (!weightPinned) refreshWeightDefaults(true);
            syncUi();
        },
        enter() {
            active = true;
            const graphChanged = lastGraphRef !== ctx.graph;
            const leftPreset = graphChanged && orientPreset;
            if (graphChanged) resetForGraph();
            const resetOrientation = leftPreset || (graphChanged && orientPreset);
            const needTarget = graphChanged || (!targetPinned && !targetHint);
            const cur = ctx.currentRun();
            if (cur?.algo) {
                syncUi({ highlightMissing: false, resetOrientation, refreshTarget: needTarget });
                ctx.showPlayer(cur.algo.steps.length);
                if (!cur.algo.steps.length) ctx.stepAlgo(-1);
            } else {
                syncUi({ highlightMissing: true, resetOrientation, refreshTarget: needTarget });
                ctx.showPlayer(0);
            }
        },
        leave() {
            active = false;
            ++defaultToken;
            resolvingTarget = false;
            syncRunButtons();
        },
        changed() {
            const graphChanged = lastGraphRef !== ctx.graph;
            const leftPreset = graphChanged && orientPreset;
            if (graphChanged) resetForGraph();
            else fillNodeSelects();
            const resetOrientation = leftPreset || (graphChanged && orientPreset);
            syncUi({ highlightMissing: active, resetOrientation, refreshTarget: active && graphLoadedRef === ctx.graph });
            if (active) ctx.showPlayer(0);
        },
        loaded() {
            graphLoadedRef = ctx.graph;
            farCache.clear();
            if (active) refreshDefaultTarget();
        },
        node(i) {
            const spec = currentSpec();
            if (spec && (spec.needsSource || spec.needsTarget)) {
                if (spec.needsTarget && setTarget) {
                    target = i;
                    setTarget = false;
                    targetPinned = true;
                    targetHint = '';
                    ++defaultToken;
                    resolvingTarget = false;
                    fillNodeSelects();
                    syncUi();
                } else {
                    source = i;
                    setTarget = spec.needsTarget;
                    fillNodeSelects();
                    syncUi({ refreshTarget: true });
                }
                return;
            }
            ctx.inspectNode(i);
        },
        edge(i) { ctx.inspectEdge(i); },
        ground() {
            const cur = ctx.currentRun();
            if (cur?.algo) ctx.stepAlgo(-1);
            else { ctx.view.mark(); ctx.setLegend(null); }
        },
        step(i) { ctx.stepAlgo(i); }
    };
}
