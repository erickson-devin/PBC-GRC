import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { entryChunkBudget } from './scripts/entryChunkBudget';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), entryChunkBudget()],
  // Build identity: the git commit (BUILD_COMMIT, set by the Docker build) and build time, shown in the UI
  define: {
    __BUILD_COMMIT__: JSON.stringify(process.env.BUILD_COMMIT || 'dev'),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    open: false,
    proxy: {
      // Must match the Express server's PORT (server/index.ts defaults to 3000).
      '/api': {
        target: 'http://localhost:3000',
        // Keep the browser's Host: the API compares it with Origin when Sec-Fetch-Site is absent (server/auth/session.ts)
        changeOrigin: false,
        secure: false,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 1500, // the generated NIST SP 800-53 catalog is one 1.2 MB file by nature
    rollupOptions: {
      output: {
        manualChunks: (id: string) => {
          // ── React core runtime ──────────────────────────────────────────
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
            return 'vendor-react';
          }

          // ── Lucide icon library ─────────────────────────────────────────
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }

          // ── Animation & utility libraries ───────────────────────────────
          if (
            id.includes('node_modules/framer-motion') ||
            id.includes('node_modules/canvas-confetti') ||
            id.includes('node_modules/clsx') ||
            id.includes('node_modules/tailwind-merge')
          ) {
            return 'vendor-ui';
          }

          // The Word writer and its zip library load only when someone downloads a .docx
          if (id.includes('/src/data/reports/docxWriter') || id.includes('node_modules/jszip/')) return 'docx-writer';

          // ── PDF / HTML report compilers & exporters ─────────────────────
          if (
            id.includes('/src/data/reports/') ||
            id.includes('/src/data/stigs/scriptGenerators')
          ) {
            return 'report-compilers';
          }

          // ── Browser-safe crypto primitives (shared by audit + reports) ──
          if (id.includes('/src/data/audit/cryptoUtils')) {
            return 'crypto-utils';
          }

          // ── Static data fetched on demand (CUI Registry, Quick add catalog): each in its own file, before the broader rules ──
          if (id.includes('/src/data/cui/') && id.endsWith('.json')) return 'cui-registry';
          if (id.includes('/src/data/inventory/') && id.endsWith('.json')) return 'tool-catalog';
          if (id.includes('/src/data/releaseNotes/') && id.endsWith('.json')) return 'release-notes';
          if (id.includes('/src/data/documents/') && id.endsWith('.json')) return 'expected-documents';

          // ── Photon SCAP telemetry engine (data only: the telemetry screens are loaded on demand, in their own files) ──
          if (id.includes('/src/data/telemetry/')) {
            return 'telemetry-engine';
          }

          // ── STIG catalog data (large static asset) ──────────────────────
          if (id.includes('/src/data/stigs/stigCatalog')) {
            return 'stig-catalog';
          }

          // ── NIST SP 800-53 Rev. 5 generated data (~1,000 controls): its own file, so it is cached apart from the app ──
          if (id.includes('/src/data/frameworks/nist80053/') && id.endsWith('.json')) {
            // the SP 800-53A objectives are fetched on demand, so they must not share a file with the catalog
            return id.includes('objectives.generated') ? 'nist-80053a-objectives' : 'nist-80053-catalog';
          }

          // ── NIST SP 800-171 Rev. 3 generated data: its own file, cached apart from the app and from the other catalogs ──
          if (id.includes('/src/data/frameworks/nist171r3/') && id.endsWith('.json')) {
            return 'nist-171r3-catalog';
          }

          // ── Framework & Control Catalog definitions ─────────────────────
          if (
            id.includes('/src/data/cmmcLevel1Controls') ||
            id.includes('/src/data/frameworks/') ||
            id.includes('/src/data/cmmcGuide/')
          ) {
            return 'framework-catalogs';
          }
        },
      },
    },
  },
});
