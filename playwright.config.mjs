import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import path from 'node:path';

const baseURL = process.env.HMS_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './tests/browser',
  testMatch: ['**/pharmacy-dispense.spec.mjs', '**/patient-visit-completion.spec.mjs', '**/admission-discharge-refresh.spec.mjs', '**/admission-bed-assignment-permissions.spec.mjs', '**/hospital-locations.spec.mjs', '**/facility-form.spec.mjs', '**/patient-transfer-accept.spec.mjs', '**/nursing-census-search.spec.mjs', '**/nursing-medication-administration-validation.spec.mjs', '**/radiology-schedule.spec.mjs', '**/support-assignees-errors.spec.mjs', '**/queues-workspace.spec.mjs', '**/emergency-admission-handoff.spec.mjs'],
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  outputDir: path.join(tmpdir(), 'hms-pharmacy-playwright-results'),
  use: {
    baseURL,
    browserName: 'chromium',
    channel: 'chromium',
    headless: true,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm.cmd run dev -- --hostname 127.0.0.1 --port 3000',
    url: `${baseURL}/pharmacy`,
    reuseExistingServer: true,
    timeout: 120_000,
    env: {
      DATABASE_URL: 'postgresql://pharmacy_ui_test@127.0.0.1:1/pharmacy_ui_disabled?sslmode=disable',
      SUPABASE_URL: 'http://127.0.0.1:1',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:1',
      SUPABASE_ANON_KEY: 'playwright-synthetic-context-only',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'playwright-synthetic-context-only',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
