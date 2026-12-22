import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
import { mkdirSync, readdirSync, renameSync, statSync } from 'node:fs'
import type { Plugin } from 'vite'

function getFrontendCommit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 12)
  try {
    return execSync('git rev-parse --short=12 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return 'unknown'
  }
}

const frontendCommit = getFrontendCommit()
const frontendBuildTime = new Date().toISOString()

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

/**
 * DD-15 (#888) follow-up: 'hidden' maps carry no sourceMappingURL, but the
 * .map files themselves were still deployed and fetchable by guessing the URL
 * (`/assets/<chunk>.js.map`). After the bundle is written, move every map out
 * of `dist/` into `sourcemaps/` (gitignored, same relative layout) so nothing
 * that ships can serve them; CI can upload that folder to an error tracker.
 * This runs inside `vite build`, so every build path (CI, Pages Git builds,
 * local deploys) gets it.
 */
function privateSourcemaps(): Plugin {
  const outDir = path.resolve(__dirname, 'dist')
  const mapsDir = path.resolve(__dirname, 'sourcemaps')
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name)
      return statSync(full).isDirectory() ? walk(full) : [full]
    })
  return {
    name: 'qesto-private-sourcemaps',
    apply: 'build',
    closeBundle() {
      for (const file of walk(outDir)) {
        if (!file.endsWith('.map')) continue
        const dest = path.join(mapsDir, path.relative(outDir, file))
        mkdirSync(path.dirname(dest), { recursive: true })
        renameSync(file, dest)
      }
    },
  }
}

export default defineConfig(() => {
  // VITE_API_BASE_URL is optional: empty string means relative URLs (co-located Pages + Functions).
  // Set it explicitly only when the API lives on a different origin.

  return {
    plugins: [react(), tailwindcss(), privateSourcemaps()],
    define: {
      __QESTO_FRONTEND_COMMIT__: JSON.stringify(frontendCommit),
      __QESTO_FRONTEND_BUILD_TIME__: JSON.stringify(frontendBuildTime),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@api': path.resolve(__dirname, './functions/api'),
      },
    },
    build: {
      outDir: 'dist',
      // DD-15: 'hidden' still EMITS .map files (upload them to an error tracker)
      // but omits the //# sourceMappingURL comment, so the browser never requests
      // them. Previously `true` published unminified source — comments, feature
      // flag names, plan-gating logic, unshipped functionality — to anyone, cached
      // `immutable` for a year via public/_headers.
      sourcemap: 'hidden',
      target: 'es2022',
      // Performance budget: warn in the build log when any chunk exceeds ~250 kB
      // (pre-gzip). Large chunks on the critical path delay LCP, so a visible
      // signal in CI keeps bundle growth honest.
      chunkSizeWarningLimit: 250,
      rollupOptions: {
        output: {
          // Code-split vendor libraries for caching (Phase 10 Step 1)
          manualChunks: (id) => {
            // Split vendor libraries into separate chunks
            if (id.includes('node_modules')) {
              // Match the package directory, not any path containing "react"
              // (which also caught react-router-dom, react-qr-code, and anything
              // else with the substring).
              if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
                return 'react-vendor'
              }
              if (id.includes('@tailwindcss') || id.includes('tailwindcss')) {
                return 'tailwind'
              }
              // ADR-0042: Capacitor core and Preferences are dynamically
              // imported (through src/lib/native-keychain.ts and
              // src/lib/native-session-vault.ts) and only in the iOS shell.
              // Leave them to Rollup's automatic splitting (a named manual chunk
              // would also receive Vite's preload helper and become eager) so
              // browsers never load them.
              if (/[\\/]node_modules[\\/]@capacitor[\\/](core|preferences)[\\/]/.test(id)) {
                return undefined
              }
              return 'vendor'
            }
          },
          // Versioned, content-hashed chunk names for immutable long-term caching.
          // Entry lives under chunks/ so public/_headers `/chunks/*` immutable
          // rule applies (root entry previously got the shell max-age=14400) (#1080).
          chunkFileNames: 'chunks/[name]-[hash].js',
          entryFileNames: 'chunks/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:8787',
          changeOrigin: false,
          ws: true,
        },
      },
    },
    test: {
      globals: true,
      environment: 'node',
      include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
      setupFiles: ['tests/setup/rtl.ts'],
      environmentMatchGlobs: [
        // a11y tests run in jsdom so axe-core can access a real DOM API
        ['tests/a11y/**', 'jsdom'],
        // Component tests render real React trees (hooks, effects, events),
        // which needs a DOM. Everything else stays on `node` — it is faster,
        // and the API/unit tests have no use for one.
        ['tests/component/**', 'jsdom'],
      ],
      coverage: {
        provider: 'v8',
        reporter: ['json', 'text', 'html'],
        reportsDirectory: './coverage',
        // Measure the whole shipped surface. `src/**/*.ts` was missing until
        // RT-2026-09: 75 files / ~6.5k lines — including the WebSocket client
        // `src/hooks/useLiveSession.ts` — were excluded from the denominator,
        // so the headline number flattered the least-tested part of the app.
        include: ['functions/**/*.ts', 'src/**/*.ts', 'src/**/*.tsx'],
        exclude: ['dist/**', 'node_modules/**', 'scripts/**', 'tests/**', '**/*.test.ts', '**/*.test.tsx'],
        skipFull: true,
        // Regression FLOOR — set just below current project coverage so the
        // numbers can only ratchet UP. The long-term target is 85/85/75/85;
        // raise these as coverage grows.
        // NOTE: under vitest v4 thresholds MUST live here, inside `thresholds`.
        // The previous top-level `lines: 85` keys were in the v3 location and
        // were silently ignored (coverage was ~31% with a green build).
        // Measured 2026-09 under the corrected `include` above, after the
        // component lane landed: 42.51 stmt / 31.07 branch / 38.18 func /
        // 43.87 line. Each floor sits one point under the measurement, so
        // today's slack cannot be spent silently. Long-term target is
        // 85/85/75/85; raise these as coverage grows — never lower one to
        // make a build pass.
        thresholds: {
          // Re-measured 2026-10 (DD-18, #891): 43.42 / 32.22 / 39.22 / 44.70.
          statements: 42,
          branches: 31,
          functions: 38,
          lines: 43,
          // DD-18: the global number averages security-critical code with UI.
          // Ratchet the small files where a regression is a breach, each group
          // set just under its measured aggregate (2026-10) — raise, never lower.
          // Measured: auth libs 98.1 L / 83.7 B; middleware 91.9 L / 78.2 B;
          // vote path 67.4 L / 64.0 B.
          'functions/api/lib/{jwt,password,authz,embed-token,session-token,impersonation,breached-password}.ts': {
            lines: 97,
            branches: 82,
            functions: 97,
            statements: 91,
          },
          'functions/api/middleware/{auth,csrf,admin,rbac,plan,rate-limit,public-api-auth,widget-token,security-headers}.ts': {
            lines: 90,
            branches: 77,
            functions: 89,
            statements: 89,
          },
          'functions/api/lib/session-room-vote*.ts': {
            lines: 66,
            branches: 63,
            functions: 76,
            statements: 63,
          },
        },
      },
    },
  }
})
