import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests: the real built site in a real browser, at a laptop size
 * and a phone size. They cover what unit tests cannot: the page loading with
 * no errors, the whole game from the first click to the score, Studio mode,
 * bad files, and the engine recovering from a dropped connection.
 */
export default defineConfig({
  testDir: 'e2e',
  // The full game plays real audio for every question, so it takes a while.
  timeout: 240_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:4173/',
    // A custom Chromium (for example on a machine without Playwright's own
    // download) can be used by setting CHROMIUM_PATH.
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || undefined,
      // Audio must start without a real user gesture in headless runs.
      args: ['--autoplay-policy=no-user-gesture-required'],
    },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    // Tests run against the production build, exactly as it is deployed.
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173/',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
