import { defineConfig, devices } from '@playwright/test';

// Browser tests run against the production build (`pnpm build`), served by `vite preview`.
// Media tests need Google Chrome (proprietary codecs for H.264/AAC); they skip without it.
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5191/',
    trace: 'retain-on-failure',
    acceptDownloads: true,
    actionTimeout: 15_000,
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /media|offline/ },
    {
      name: 'chrome',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
      testMatch: /media/,
    },
    {
      name: 'offline',
      use: { ...devices['Desktop Chrome'], serviceWorkers: 'allow' },
      testMatch: /offline/,
    },
    // The tool tests again in Firefox and in WebKit, Safari's engine.
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testIgnore: /media|offline|app/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testIgnore: /media|offline|app/ },
  ],
  webServer: {
    command: 'npx vite preview --port 5191 --strictPort',
    url: 'http://localhost:5191/',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
