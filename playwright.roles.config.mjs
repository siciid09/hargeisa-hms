// Live role walkthrough against the real backend (TEST- logins from .env.local).
// Start the app first (npm run build && npm start), then: npm run test:roles-ui
import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import path from 'node:path';

export default defineConfig({
  testDir: './tests/browser-live',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 15 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['json', { outputFile: path.join(tmpdir(), 'hms-roles-playwright.json') }]],
  outputDir: path.join(tmpdir(), 'hms-roles-playwright-results'),
  use: {
    baseURL: process.env.HMS_BASE_URL ?? 'http://localhost:3000',
    browserName: 'chromium',
    channel: 'chromium', // full Chromium build (headless shell is not installed)
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
  },
});
