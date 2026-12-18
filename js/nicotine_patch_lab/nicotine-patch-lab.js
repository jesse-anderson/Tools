// UI controller and theme-aware canvas chart renderer for the Nicotine Patch PK Lab.
// Re-exports the pure multi-study engine on window.NicotinePatchLab for verification specs.

import {
    WEIBULL_ALPHA,
    WEIBULL_BETA,
    V2_REF_L,
    WEIGHT_EXPONENT,
    CL2_REF_L_PER_H,
    REFERENCE_WEIGHT_KG,
    BIOAVAILABILITY,
    HIGUCHI_REFERENCE_H,
    ASSAY_LOQ_NG_PER_ML,
    LINAKIS_COT_V3_L,
    LINAKIS_COT_CL3_L_PER_H,
    CLEARANCE_MULTIPLIERS,
    OG_CL_REF_L_PER_H,
    OG_V1_REF_L,
    OG_Q2_REF_L_PER_H,
    OG_V2_REF_L,
    OG_Q3_REF_L_PER_H,
    OG_V3_REF_L,
    OG_REFERENCE_WEIGHT_KG,
    OG_ALLOMETRIC_FLOW_EXP,
    OG_ALLOMETRIC_VOL_EXP,
    OG_BIOAVAILABILITY,
    OG_FR1_NICORETTE,
    OG_FR1_INVISIPATCH,
    OG_K_REL,
    OG_T_FO_END_H,
    OG_LAG1_NICORETTE_H,
    OG_LAG1_INVISIPATCH_H,
    OG_T_FO_END_NICORETTE_H,
    OG_T_FO_END_INVISIPATCH_H,
    OG_T_ZO_START_H,
    OG_NOMINAL_WEAR_H,
    OG_K_TR,
    OG_CLEARANCE_MULTIPLIERS,
    MW_NICOTINE,
    MW_COTININE,
    COTININE_MW_RATIO,
    BENOWITZ_FM_COTININE,
    HUKKANEN_CL_COT_REF_L_PER_H,
    HUKKANEN_V_COT_L_PER_KG,
    STEP_HOURS,
    SIM_DURATION_HOURS,
    MAX_WEAR_HOURS,
    BISECTION_TOLERANCE_HOURS,
    MODELS,
    releasedMg,
    bioavailableDoseMg,
    weibullRate,
    hoursBetweenClockTimes,
    latestRemovalHours,
    simulate
} from './nicotine-pk-engine.js';

const KG_PER_LB = 0.45359237; // exact international avoirdupois pound in kg

const state = {
    modelId: 'olsson2021_nicorette',
    patchMg: 7,
    wearHours: 4,
    applyHour: 7,
    bedtimeHour: 22,
    weightKg: 76,
    weightUnit: 'kg',
    clearanceKey: 'typical',
    showCotinine: false
};

let lastResult = null;
let lastParams = null;

function currentModel() {
    return MODELS[state.modelId] || MODELS.olsson2021_nicorette;
}

function parseTimeInput(value, fallbackHour) {
    if (typeof value !== 'string' || !value.includes(':')) return fallbackHour;
    const parts = value.split(':');
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return fallbackHour;
    return (((h + m / 60) % 24) + 24) % 24;
}

function formatClockTime(decimalHour) {
    const wrapped = ((decimalHour % 24) + 24) % 24;
    const totalMinutes = Math.round(wrapped * 60) % (24 * 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function formatHours(hours) {
    const rounded = Math.round(hours * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded} h` : `${rounded.toFixed(1)} h`;
}

function formatConc(value) {
    if (!(value > 0)) return '0.00';
    if (value < 0.1) return value.toFixed(3);
    return value.toFixed(2);
}

function readThemePalette() {
    const styles = getComputedStyle(document.body);
    const readVar = (name) => styles.getPropertyValue(name).trim();
    return {
        bg: readVar('--npl-chart-bg'),
        grid: readVar('--npl-grid'),
        axis: readVar('--npl-axis'),
        text: readVar('--npl-chart-text'),
        textStrong: readVar('--npl-chart-text-strong'),
        nicotine: readVar('--npl-nicotine'),
        cotinine: readVar('--npl-cotinine'),
        wear: readVar('--npl-wear'),
        removed: readVar('--npl-removed'),
        bedtime: readVar('--npl-bedtime'),
        refLoq: readVar('--npl-ref-loq')
    };
}

function niceYMax(rawMax, floorVal) {
    const floorMax = Math.max(rawMax, floorVal);
    if (!(floorMax > 0)) return 10;
    const magnitude = Math.pow(10, Math.floor(Math.log10(floorMax)));
    const normalized = floorMax / magnitude;
    let step;
    if (normalized <= 1.5) step = 1.5;
    else if (normalized <= 2) step = 2;
    else if (normalized <= 3) step = 3;
    else if (normalized <= 5) step = 5;
    else if (normalized <= 8) step = 8;
    else step = 10;
    return step * magnitude;
}

function drawChart(canvas, params, result, showCotinine) {
    if (!canvas || !result) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = Math.max(320, Math.round(canvas.clientWidth || 800));
    const cssHeight = Math.max(260, Math.round(cssWidth * 0.48));
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const palette = readThemePalette();
    const pad = { top: 28, right: showCotinine ? 62 : 24, bottom: 52, left: 58 };
    const plotW = cssWidth - pad.left - pad.right;
    const plotH = cssHeight - pad.top - pad.bottom;

    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    const yMax = niceYMax(result.metrics.peakNgPerMl * 1.15, ASSAY_LOQ_NG_PER_ML * 1.25);
    const cotYMax = niceYMax(result.metrics.cotininePeakNgPerMl * 1.15, 10);
    const xScale = (t) => pad.left + (t / SIM_DURATION_HOURS) * plotW;
    const yScale = (c) => pad.top + plotH - (c / yMax) * plotH;
    const cotYScale = (c) => pad.top + plotH - (c / cotYMax) * plotH;

    // Shaded wear band from application to removal.
    if (params.wearHours > 0) {
        const wearX1 = xScale(Math.min(params.wearHours, SIM_DURATION_HOURS));
        ctx.fillStyle = palette.wear;
        ctx.fillRect(pad.left, pad.top, wearX1 - pad.left, plotH);
    }

    // Horizontal grid lines and Y-axis ticks (left = nicotine, optional right = cotinine).
    const yTickCount = 5;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= yTickCount; i++) {
        const val = (yMax * i) / yTickCount;
        const y = yScale(val);

        ctx.strokeStyle = palette.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.stroke();

        ctx.textAlign = 'right';
        ctx.fillStyle = palette.text;
        ctx.fillText(val >= 10 ? val.toFixed(0) : val.toFixed(1), pad.left - 8, y);

        if (showCotinine) {
            const cotVal = (cotYMax * i) / yTickCount;
            ctx.textAlign = 'left';
            ctx.fillStyle = palette.cotinine;
            ctx.fillText(cotVal >= 10 ? cotVal.toFixed(0) : cotVal.toFixed(1), pad.left + plotW + 8, y);
        }
    }

    // Vertical grid lines and X-axis ticks (elapsed hours plus clock time).
    // Widen spacing to 12 h on narrow viewports so clock labels do not overlap.
    const xTickStep = plotW < 300 ? 12 : 6;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let t = 0; t <= SIM_DURATION_HOURS; t += xTickStep) {
        const x = xScale(t);
        ctx.strokeStyle = palette.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, pad.top);
        ctx.lineTo(x, pad.top + plotH);
        ctx.stroke();

        ctx.fillStyle = palette.text;
        ctx.fillText(`${t}h`, x, pad.top + plotH + 8);
        ctx.fillText(formatClockTime(params.applyHour + t), x, pad.top + plotH + 23);
    }

    // Axes lines.
    ctx.strokeStyle = palette.axis;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(pad.left, pad.top);
    ctx.lineTo(pad.left, pad.top + plotH);
    ctx.lineTo(pad.left + plotW, pad.top + plotH);
    if (showCotinine) {
        ctx.moveTo(pad.left + plotW, pad.top);
        ctx.lineTo(pad.left + plotW, pad.top + plotH);
    }
    ctx.stroke();

    // Left Y-axis title.
    ctx.save();
    ctx.translate(16, pad.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '12px "Space Grotesk", sans-serif';
    ctx.fillStyle = palette.text;
    ctx.fillText('Plasma nicotine (ng/mL)', 0, 0);
    ctx.restore();

    // Optional right Y-axis title for cotinine.
    if (showCotinine) {
        ctx.save();
        ctx.translate(cssWidth - 14, pad.top + plotH / 2);
        ctx.rotate(Math.PI / 2);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '12px "Space Grotesk", sans-serif';
        ctx.fillStyle = palette.cotinine;
        ctx.fillText('Plasma cotinine (ng/mL)', 0, 0);
        ctx.restore();
    }

    // Horizontal reference line at ASSAY_LOQ_NG_PER_ML (2.5 ng/mL).
    const loqY = yScale(ASSAY_LOQ_NG_PER_ML);
    ctx.save();
    ctx.strokeStyle = palette.refLoq;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pad.left, loqY);
    ctx.lineTo(pad.left + plotW, loqY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '11px "Space Grotesk", sans-serif';
    ctx.fillStyle = palette.refLoq;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`Assay limit (${ASSAY_LOQ_NG_PER_ML.toFixed(1)} ng/mL)`, pad.left + plotW - 4, loqY - 4);
    ctx.restore();

    // Vertical markers for patch removal and bedtime.
    const bedtimeOffset = hoursBetweenClockTimes(params.applyHour, params.bedtimeHour);
    const removalX = xScale(Math.min(params.wearHours, SIM_DURATION_HOURS));
    const bedtimeX = xScale(Math.min(bedtimeOffset, SIM_DURATION_HOURS));
    const markersClose = Math.abs(removalX - bedtimeX) < 70;

    if (params.wearHours > 0) {
        ctx.save();
        ctx.strokeStyle = palette.removed;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(removalX, pad.top);
        ctx.lineTo(removalX, pad.top + plotH);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '11px "Space Grotesk", sans-serif';
        ctx.fillStyle = palette.removed;
        ctx.textAlign = removalX > pad.left + plotW - 60 ? 'right' : 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('Removed', removalX + (removalX > pad.left + plotW - 60 ? -4 : 4), pad.top + 4);
        ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = palette.bedtime;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(bedtimeX, pad.top);
    ctx.lineTo(bedtimeX, pad.top + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '11px "Space Grotesk", sans-serif';
    ctx.fillStyle = palette.bedtime;
    ctx.textAlign = bedtimeX > pad.left + plotW - 60 ? 'right' : 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
        'Bedtime',
        bedtimeX + (bedtimeX > pad.left + plotW - 60 ? -4 : 4),
        pad.top + (markersClose ? 18 : 4)
    );
    ctx.restore();

    // Optional cotinine curve on secondary right axis.
    if (showCotinine) {
        ctx.save();
        ctx.strokeStyle = palette.cotinine;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 3]);
        ctx.lineJoin = 'round';
        ctx.beginPath();
        result.points.forEach((pt, idx) => {
            const x = xScale(pt.timeHours);
            const y = cotYScale(pt.cotinineNgPerMl);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
    }

    // Plasma nicotine curve.
    ctx.save();
    ctx.strokeStyle = palette.nicotine;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    result.points.forEach((pt, idx) => {
        const x = xScale(pt.timeHours);
        const y = yScale(pt.concNgPerMl);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Highlight dots at peak and bedtime.
    if (result.metrics.peakNgPerMl > 0) {
        ctx.fillStyle = palette.nicotine;
        ctx.beginPath();
        ctx.arc(xScale(result.metrics.timeToPeakHours), yScale(result.metrics.peakNgPerMl), 4, 0, Math.PI * 2);
        ctx.fill();
    }

    ctx.fillStyle = palette.bedtime;
    ctx.beginPath();
    ctx.arc(bedtimeX, yScale(result.metrics.bedtimeNgPerMl), 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function updateWeightReadout() {
    const out = document.getElementById('bodyWeightValue');
    if (!out) return;
    if (state.weightUnit === 'lb') {
        const lbs = Math.round(state.weightKg / KG_PER_LB);
        out.textContent = `${lbs} lb`;
    } else {
        out.textContent = `${state.weightKg} kg`;
    }
}

function renderAll() {
    const model = currentModel();
    const clearanceMultiplier = model.clearanceMultipliers[state.clearanceKey] ?? 1.0;

    const params = {
        modelId: state.modelId,
        patchMg: state.patchMg,
        wearHours: state.wearHours,
        weightKg: state.weightKg,
        clearanceMultiplier,
        applyHour: state.applyHour,
        bedtimeHour: state.bedtimeHour
    };

    const result = simulate(params);
    lastParams = params;
    lastResult = result;
    window.NicotinePatchLab.lastResult = result;

    // Model source and clearance spread notes.
    const modelNoteEl = document.getElementById('modelSourceNote');
    if (modelNoteEl) modelNoteEl.textContent = model.citation;

    const clearanceNoteEl = document.getElementById('clearanceNote');
    if (clearanceNoteEl) {
        const m = model.clearanceMultipliers;
        clearanceNoteEl.textContent =
            `Slower (${m.slower.toFixed(3)}x), Typical (${m.typical.toFixed(3)}x), and Faster (${m.faster.toFixed(3)}x) ` +
            `span one between-subject standard deviation from ${model.shortName} (${model.clearanceCvPct} %CV on clearance), not a genotype test.`;
    }

    // Live control readouts and warnings.
    const wearOut = document.getElementById('wearDurationValue');
    if (wearOut) wearOut.textContent = formatHours(state.wearHours);

    const warn = document.getElementById('wearExtrapolationWarning');
    if (warn) {
        warn.hidden = !(model.extrapolationWarnHours !== null && state.wearHours > model.extrapolationWarnHours);
    }

    const elapsedOut = document.getElementById('hoursToBedtime');
    const elapsedHours = hoursBetweenClockTimes(state.applyHour, state.bedtimeHour);
    if (elapsedOut) elapsedOut.textContent = formatHours(elapsedHours);

    updateWeightReadout();

    // Legend toggle for cotinine.
    const cotLegend = document.getElementById('legendCotinine');
    if (cotLegend) cotLegend.hidden = !state.showCotinine;

    // Summary cards.
    const bedtimeEl = document.getElementById('metricBedtimePlasma');
    const peakEl = document.getElementById('metricPeakPlasma');
    const depotEl = document.getElementById('metricSkinDepot');
    const latestEl = document.getElementById('metricLatestRemoval');
    const latestUnitEl = document.getElementById('metricLatestRemovalUnit');

    if (bedtimeEl) bedtimeEl.textContent = formatConc(result.metrics.bedtimeNgPerMl);
    if (peakEl) peakEl.textContent = formatConc(result.metrics.peakNgPerMl);
    if (depotEl) depotEl.textContent = result.metrics.depotAtRemovalMg.toFixed(2);

    if (latestEl && latestUnitEl) {
        const latestClock = result.metrics.latestRemovalClockHour;
        if (latestClock !== null) {
            const latestHours = (((latestClock - params.applyHour) % 24) + 24) % 24;
            latestEl.textContent = formatClockTime(latestClock);
            latestUnitEl.textContent = `local time (${formatHours(latestHours)} wear)`;
        } else if (ASSAY_LOQ_NG_PER_ML < 0) {
            latestEl.textContent = 'Not reachable';
            latestUnitEl.textContent = `above ${ASSAY_LOQ_NG_PER_ML.toFixed(1)} ng/mL even at 0 h`;
        } else if (result.metrics.bedtimeNgPerMl > ASSAY_LOQ_NG_PER_ML) {
            latestEl.textContent = `Up to ${MAX_WEAR_HOURS} h`;
            latestUnitEl.textContent = `<= ${ASSAY_LOQ_NG_PER_ML.toFixed(1)} ng/mL at ${MAX_WEAR_HOURS} h; above at current wear`;
        } else {
            latestEl.textContent = `Up to ${MAX_WEAR_HOURS} h`;
            latestUnitEl.textContent = `already <= ${ASSAY_LOQ_NG_PER_ML.toFixed(1)} ng/mL across 0-${MAX_WEAR_HOURS} h`;
        }
    }

    const depotBalanceEl = document.getElementById('depotBalanceNote');
    if (depotBalanceEl) {
        const endDepot = result.points[result.points.length - 1].depotMg;
        const totalDose = result.metrics.doseMg;
        const strandedPct = totalDose > 0 ? (endDepot / totalDose) * 100 : 0;
        depotBalanceEl.textContent =
            `Current run (${model.label}, ${formatHours(state.wearHours)} wear): ` +
            `${endDepot.toFixed(2)} mg of ${totalDose.toFixed(2)} mg bioavailable dose ` +
            `remains in the skin depot at ${SIM_DURATION_HOURS} h (${strandedPct.toFixed(1)}% unabsorbed).`;
    }

    drawChart(document.getElementById('pkChart'), params, result, state.showCotinine);
}

function wireSegmentedGroup(containerId, onSelect) {
    const group = document.getElementById(containerId);
    if (!group) return;
    const buttons = Array.from(group.querySelectorAll('.seg-btn'));
    buttons.forEach((btn) => {
        btn.addEventListener('click', () => {
            buttons.forEach((other) => {
                const active = other === btn;
                other.classList.toggle('active', active);
                other.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            onSelect(btn);
            renderAll();
        });
    });
}

function initTool() {
    const modelSelect = document.getElementById('pkModel');
    const wearInput = document.getElementById('wearDuration');
    const applyInput = document.getElementById('applyTime');
    const bedtimeInput = document.getElementById('bedtime');
    const weightInput = document.getElementById('bodyWeight');
    const cotinineCheck = document.getElementById('showCotinine');

    if (modelSelect) {
        state.modelId = MODELS[modelSelect.value] ? modelSelect.value : 'olsson2021_nicorette';
        modelSelect.addEventListener('change', () => {
            if (MODELS[modelSelect.value]) {
                state.modelId = modelSelect.value;
                renderAll();
            }
        });
    }

    if (wearInput) {
        state.wearHours = Number(wearInput.value) || 4;
        wearInput.addEventListener('input', () => {
            state.wearHours = Number(wearInput.value);
            renderAll();
        });
    }

    if (applyInput) {
        state.applyHour = parseTimeInput(applyInput.value, 7);
        const onApplyChange = () => {
            state.applyHour = parseTimeInput(applyInput.value, 7);
            renderAll();
        };
        applyInput.addEventListener('input', onApplyChange);
        applyInput.addEventListener('change', onApplyChange);
    }

    if (bedtimeInput) {
        state.bedtimeHour = parseTimeInput(bedtimeInput.value, 22);
        const onBedtimeChange = () => {
            state.bedtimeHour = parseTimeInput(bedtimeInput.value, 22);
            renderAll();
        };
        bedtimeInput.addEventListener('input', onBedtimeChange);
        bedtimeInput.addEventListener('change', onBedtimeChange);
    }

    if (weightInput) {
        state.weightKg = Number(weightInput.value) || 76;
        weightInput.addEventListener('input', () => {
            state.weightKg = Number(weightInput.value);
            renderAll();
        });
    }

    if (cotinineCheck) {
        state.showCotinine = Boolean(cotinineCheck.checked);
        cotinineCheck.addEventListener('change', () => {
            state.showCotinine = Boolean(cotinineCheck.checked);
            renderAll();
        });
    }

    wireSegmentedGroup('patchStrength', (btn) => {
        state.patchMg = Number(btn.dataset.value);
    });

    wireSegmentedGroup('weightUnitToggle', (btn) => {
        state.weightUnit = btn.dataset.unit === 'lb' ? 'lb' : 'kg';
    });

    wireSegmentedGroup('clearanceLevel', (btn) => {
        state.clearanceKey = btn.dataset.value;
    });

    // Redraw canvas when theme or viewport changes.
    const themeObserver = new MutationObserver(() => {
        drawChart(document.getElementById('pkChart'), lastParams, lastResult, state.showCotinine);
    });
    themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
    });

    window.addEventListener('resize', () => {
        drawChart(document.getElementById('pkChart'), lastParams, lastResult, state.showCotinine);
    });

    renderAll();
    window.NicotinePatchLab.ready = true;
}

window.NicotinePatchLab = {
    WEIBULL_ALPHA,
    WEIBULL_BETA,
    V2_REF_L,
    WEIGHT_EXPONENT,
    CL2_REF_L_PER_H,
    REFERENCE_WEIGHT_KG,
    BIOAVAILABILITY,
    HIGUCHI_REFERENCE_H,
    ASSAY_LOQ_NG_PER_ML,
    LINAKIS_COT_V3_L,
    LINAKIS_COT_CL3_L_PER_H,
    CLEARANCE_MULTIPLIERS,
    OG_CL_REF_L_PER_H,
    OG_V1_REF_L,
    OG_Q2_REF_L_PER_H,
    OG_V2_REF_L,
    OG_Q3_REF_L_PER_H,
    OG_V3_REF_L,
    OG_REFERENCE_WEIGHT_KG,
    OG_ALLOMETRIC_FLOW_EXP,
    OG_ALLOMETRIC_VOL_EXP,
    OG_BIOAVAILABILITY,
    OG_FR1_NICORETTE,
    OG_FR1_INVISIPATCH,
    OG_K_REL,
    OG_T_FO_END_H,
    OG_LAG1_NICORETTE_H,
    OG_LAG1_INVISIPATCH_H,
    OG_T_FO_END_NICORETTE_H,
    OG_T_FO_END_INVISIPATCH_H,
    OG_T_ZO_START_H,
    OG_NOMINAL_WEAR_H,
    OG_K_TR,
    OG_CLEARANCE_MULTIPLIERS,
    MW_NICOTINE,
    MW_COTININE,
    COTININE_MW_RATIO,
    BENOWITZ_FM_COTININE,
    HUKKANEN_CL_COT_REF_L_PER_H,
    HUKKANEN_V_COT_L_PER_KG,
    STEP_HOURS,
    SIM_DURATION_HOURS,
    MAX_WEAR_HOURS,
    BISECTION_TOLERANCE_HOURS,
    MODELS,
    releasedMg,
    bioavailableDoseMg,
    weibullRate,
    hoursBetweenClockTimes,
    latestRemovalHours,
    simulate,
    ready: false,
    lastResult: null
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTool);
} else {
    initTool();
}
