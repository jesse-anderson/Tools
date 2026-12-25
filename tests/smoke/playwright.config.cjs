const { defineConfig } = require('@playwright/test');

const PORT = Number(process.env.PORT || 4173);

module.exports = defineConfig({
  testDir: '.',
  // `meeting-planner-smoke.spec.cjs` is intentionally excluded: it requires
  // the dev-mode flips described at the top of that file (local wrangler dev,
  // local-worker URL in config.js, CSP relaxed). Add it back to this array
  // before running it.
  testMatch: [
    'tools-hub.spec.cjs',
    'tool-pages-load.spec.cjs',
    'creatine-lab.spec.cjs',
    'seed-storage-lab.spec.cjs',
    'stoichiometry-calculator.spec.cjs',
    'graph-paper-generator.spec.cjs',
    'battery-capacity.spec.cjs',
    'visual-integration.spec.cjs',
    'workweek-planner.spec.cjs',
    'excel-formula-extractor.spec.cjs',
    'hormone-data.spec.cjs',
    'uncertainty-engine.spec.cjs',
    'psychrometric.spec.cjs',
    'steam-tables.spec.cjs',
    'parquet-viewer.spec.cjs',
    'species-doubling.spec.cjs',
    'excel-engine.spec.cjs',
    'moody-chart.spec.cjs',
    'csv-profiler.spec.cjs',
    'encoding.spec.cjs',
    'scientific-graph-digitizer.spec.cjs',
    'markdown-exporter.spec.cjs',
    'lamport-timestamps.spec.cjs',
    'graph-playground.spec.cjs',
    'graph-playground-algo.spec.cjs',
    'graph-playground-cuts.spec.cjs',
    'graph-playground-tools.spec.cjs',
    'graph-playground-import.spec.cjs',
    'graph-playground-samples.spec.cjs',
    'graph-clustering.spec.cjs',
    'graph-clustering-gn.spec.cjs',
    'graph-clustering-hier.spec.cjs',
    'graph-clustering-spectral-lpa.spec.cjs',
    'graph-clustering-guide.spec.cjs',
    'graph-clustering-cut.spec.cjs',
    'graph-clustering-rounds.spec.cjs',
    'constraint-lab.spec.cjs',
    'constraint-lab-lesson.spec.cjs',
    'constraint-lab-modes.spec.cjs',
    'constraint-lab-sat.spec.cjs',
    'constraint-lab-coloring.spec.cjs',
    'constraint-lab-lpmip.spec.cjs',
    'constraint-lab-flows.spec.cjs',
    'constraint-lab-nurse.spec.cjs',
    'constraint-lab-oven.spec.cjs',
    'constraint-lab-own-sudoku.spec.cjs',
    'constraint-lab-cpsat.spec.cjs',
    'constraint-lab-cpsat-custom.spec.cjs',
    'pdf-diff.spec.cjs',
    'ai-image-detector.spec.cjs',
    'toxicology-body-burden.spec.cjs',
    'oral-multidose.spec.cjs',
    'simple-unit-converter.spec.cjs',
    'ohms-law.spec.cjs',
    'sensors-reference.spec.cjs',
    'beam-deflection.spec.cjs',
    'control-valve-sizing.spec.cjs',
    'pid-playground.spec.cjs',
    'face-blur.spec.cjs',
    'hed-calculator.spec.cjs',
    'linear-thermal-expansion.spec.cjs',
    'pinout-references.spec.cjs',
    'yogurt-cfu-estimator.spec.cjs',
    'yogurt-cfu-model.spec.cjs',
    'linear-regression.spec.cjs',
    'crypto-lab.spec.cjs',
    'meeting-planner-disclaimer.spec.cjs',
    'sqlite-viewer.spec.cjs',
    'duckdb-playground.spec.cjs',
    'screenshot-tool.spec.cjs',
    'dbscan-visualizer.spec.cjs',
    'local-llm-opex.spec.cjs',
    'sankey-diagram.spec.cjs',
    'sankey-diagram-page.spec.cjs',
    'sankey-diagram-trace.spec.cjs',
    'sankey-diagram-accuracy.spec.cjs',
    'process-flow-mapper.spec.cjs',
    'process-flow-mapper-layout.spec.cjs',
    'process-flow-mapper-page.spec.cjs',
    'process-flow-mapper-sim.spec.cjs',
    'process-flow-mapper-spread.spec.cjs',
    'process-flow-mapper-views.spec.cjs',
    'ocr-text-extractor.spec.cjs',
    'ocr-text-extractor-page.spec.cjs',
    'ocr-text-extractor-pdf.spec.cjs',
    'ocr-text-extractor-photo.spec.cjs',
    'ocr-text-extractor-layout.spec.cjs',
    'ocr-text-extractor-second.spec.cjs',
    'wfh-calculator.spec.cjs',
    'dataset-diff.spec.cjs',
    'dataset-diff-import.spec.cjs',
    'dataset-diff-page.spec.cjs',
    'milk-fat-calculator.spec.cjs',
    'mineral-water-tuner.spec.cjs',
    'beta-alanine-lab.spec.cjs',
    'amino-acid-lab.spec.cjs',
    'amino-acid-foods.spec.cjs',
    'amino-acid-day.spec.cjs',
    'amino-acid-combiner.spec.cjs',
    'amino-acid-lab-page.spec.cjs',
    'nicotine-patch-lab.spec.cjs',
    'fishbone-diagram.spec.cjs',
    'fishbone-diagram-page.spec.cjs',
    'legal-clauses.spec.cjs',
    'p3-short-notices.spec.cjs',
    'tool-surface-conformance.spec.cjs',
    'disclaimer-contrast.spec.cjs'
  ],
  timeout: 60_000,
  // A test.only left in a spec would make CI run that test alone and pass.
  forbidOnly: !!process.env.CI,
  // The specs are independent (each navigates its own page or drives a pure
  // window.* engine), so run every test in parallel across workers. The static
  // file server is owned once by `webServer` below instead of per-spec, so
  // workers share it and no longer collide on the fixed port.
  //
  // Default to 8 workers locally (the full suite runs in ~75s here) and one
  // worker per core on CI to avoid oversubscribing the runner on the heavier
  // WASM/DOCX specs. Override anywhere with PW_WORKERS.
  fullyParallel: true,
  workers: process.env.PW_WORKERS
    ? Number(process.env.PW_WORKERS)
    : (process.env.CI ? 4 : 8),
  outputDir: 'test-results',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }]
  ],
  // One static server for the whole run. Locally it reuses an already-running
  // server on the port; in CI it always starts a fresh one and tears it down.
  webServer: {
    command: 'node server.cjs',
    url: `http://127.0.0.1:${PORT}/tools.html`,
    cwd: __dirname,
    env: { PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
    timeout: 30_000
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off'
  }
});
