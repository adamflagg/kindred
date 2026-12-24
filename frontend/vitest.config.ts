import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// pdfkit's export map is { node: pdfkit.node.mjs, default: pdfkit.browser.mjs },
// and only the browser build exports registerStdFonts. Conditions in an export
// map are matched in the map's OWN key order, so while Vitest keeps `node` in the
// active set -- it does, for the SSR-ish environment tests run in -- `node` wins
// no matter where 'browser' sits in resolve.conditions. The condition list cannot
// fix this; only bypassing the map can. Hence an exact-match alias.
//
// It must be exact (/^pdfkit$/): @react-pdf/font also imports
// 'pdfkit/standard-fonts/*', and a bare string alias rewrites those subpaths too
// and breaks the import.
const pdfkitBrowserBuild = fileURLToPath(
  new URL('./node_modules/pdfkit/js/pdfkit.browser.mjs', import.meta.url)
)

// Files that cannot run in a vm context (see frontend/CLAUDE.md "Vitest pools").
// Keep this list short, and give each entry a reason.
const vmIncompatible = [
  // These five redefine window.location, which a vm-context jsdom forbids.
  'src/components/ErrorBoundary.test.tsx',
  'src/utils/autoReload.test.ts',
  'src/components/ViewAsSwitcher.test.tsx',
  'src/hooks/useApiWithAuth.test.ts',
  'src/utils/loginRedirect.test.ts',
  // Runs rolldown inside the test, which fails to bind in a vm context.
  'src/pages/WeekendRosterPage.chunkGraph.test.ts',
]

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    css: true,
    projects: [
      {
        // Everything except the PDF render test.
        extends: true,
        test: {
          name: 'unit',
          // vmForks, NOT vmThreads: each file still gets a fresh jsdom, vm context and
          // module graph, but a worker process (and its loaded jsdom/node_modules code)
          // is reused across files instead of spawned per file, which roughly halves the
          // suite. Workers are real child processes, so assigning process.env.TZ works.
          // worker_threads (threads, vmThreads) ignore that assignment and silently
          // void the DrillDownModal date regressions; src/test/processEnvTz.test.ts guards it.
          pool: 'vmForks',
          // vm contexts leak without a cap (about 6 GiB at 4 workers uncapped).
          vmMemoryLimit: '512MB',
          exclude: [
            '**/node_modules/**',
            '**/PdfExport/BunkPlanReport.test.tsx',
            ...vmIncompatible,
          ],
        },
      },
      {
        // The vm-incompatible files, on plain forks. Same jsdom environment and setup.
        extends: true,
        test: {
          name: 'unit-forks',
          pool: 'forks',
          include: vmIncompatible,
        },
      },
      {
        // @react-pdf/renderer ships two builds. Vite picks the BROWSER one for
        // the app bundle; plain Node resolution picks the node one, which no
        // user ever runs. Resolving this file the way the app is bundled means
        // the PDF assertions cover the code that actually ships -- and avoids
        // the node build's Buffer/Uint8Array realm bug under jsdom (the old
        // @react-pdf/pdfkit fork corrupted every FlateDecode stream when
        // globalThis.Uint8Array came from jsdom's realm). @react-pdf/renderer
        // 4.9.0 dropped that fork for upstream pdfkit, which does not have the
        // bug -- verified by round-tripping text back out through pdf-parse in
        // BunkPlanReport.test.tsx, which is what those assertions are for.
        extends: true,
        resolve: {
          conditions: ['browser', 'import', 'module', 'default'],
          mainFields: ['browser', 'module', 'main'],
          alias: [{ find: /^pdfkit$/, replacement: pdfkitBrowserBuild }],
        },
        test: {
          name: 'pdf',
          pool: 'forks',
          include: ['**/PdfExport/BunkPlanReport.test.tsx'],
          // Force Vite (not Node) to resolve these, so the conditions above apply.
          server: { deps: { inline: [/@react-pdf/, /^pdfkit$/] } },
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: ['**/node_modules/**', 'src/test/**', '**/*.d.ts', '**/*.config.*'],
      thresholds: {
        lines: 20,
        functions: 20,
        branches: 14,
        statements: 20,
      },
    },
  },
})
