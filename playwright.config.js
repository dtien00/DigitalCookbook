import { defineConfig, devices } from '@playwright/test'

// Stage 20 §3.2 — the Playwright smoke suite (refs/TESTING.md, "End-to-end
// smoke suite"). Specs drive the production build (`vite build` + `vite
// preview`, so the lazy route chunks are exercised too) against a hermetic
// Supabase stand-in: the build points VITE_SUPABASE_URL at a fake origin that
// e2e/support/supabaseStub.js answers from in-memory tables. No secrets, no
// network, no writes to the real project.
//
// Local runs: `npx playwright install chromium` once, then `npm run test:e2e`.
// PW_CHROMIUM_PATH can point at an already-installed Chrome instead.
//
// Port 4180, not vite preview's default 4173, and never reuse a running
// server: a `npm run preview` left open on 4173 serves a build pointed at the
// real Supabase project, and the suite must only ever run against its own
// stub-pointed build in dist-e2e/.
const PORT = 4180

export default defineConfig({
    testDir: './e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
    use: {
        baseURL: `http://localhost:${PORT}`,
        trace: 'retain-on-failure',
        // Top-level `use` merges into each project's, so this reaches both.
        launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH || undefined },
    },
    projects: [
        { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
        { name: 'phone', use: { ...devices['Pixel 7'] } },
    ],
    webServer: {
        // Own outDir, so a local run never overwrites dist/ with a stub-pointed build.
        command: `npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
        url: `http://localhost:${PORT}`,
        reuseExistingServer: false,
        timeout: 180_000,
        env: {
            VITE_SUPABASE_URL: 'https://stub.supabase.co',
            VITE_SUPABASE_ANON_KEY: 'stub-anon-key',
        },
    },
})
