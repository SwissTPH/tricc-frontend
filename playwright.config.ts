import { defineConfig, devices } from '@playwright/test'

/**
 * E2E runs against the built app in a real browser — the File System Access API and
 * IndexedDB cannot be exercised in jsdom, and neither can the storage-mode split that
 * separates Chrome and Edge (File System Access API, a project can be bound to a folder)
 * from Safari (no File System Access API, browser storage and downloads only).
 *
 * The matrix is the three most used desktop browsers, each in its stable channel: Google
 * Chrome, Microsoft Edge and Safari (Playwright's WebKit). Firefox is not in the matrix.
 * Chrome and Edge report `browserName` 'chromium', Safari 'webkit'.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // Each worker runs a full React Flow application; too many at once starves the machine
  // and surfaces as context-teardown timeouts rather than as real failures.
  workers: process.env.CI ? 2 : 3,
  timeout: 45_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    // The app's service worker (offline, feature/20261223-offline-building-blocks.md) would
    // answer requests before page.route mocks see them (GitHub, the platform). Only
    // offline.spec.ts lets it run.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
    { name: 'msedge', use: { ...devices['Desktop Edge'], channel: 'msedge' } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'pnpm --filter @tricc/app-local preview',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
})
