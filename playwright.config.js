import { existsSync, statSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const worktree = existsSync('.git') && statSync('.git').isFile();
const port = Number(process.env.PREVIEW_PORT ?? (worktree ? 5280 : 5180));
const baseURL = process.env.BASE_URL || `http://127.0.0.1:${port}`;

export default defineConfig({
  testMatch: '**/*.spec.js',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'line',
  globalSetup: './tests/global-setup.js',
  use: {
    ...devices['Desktop Chrome'],
    channel: 'chromium',
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1,
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: process.env.CB_SWIFTSHADER === '1'
        ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
        : [],
    },
  },
  webServer: process.env.BASE_URL ? undefined : {
    command: 'node serve.js',
    env: { PORT: String(port) },
    url: baseURL,
    reuseExistingServer: true,
    timeout: 60_000,
  },
  projects: [
    { name: 'functional', testDir: './tests/e2e' },
    { name: 'visual', testDir: './tests/visual' },
  ],
});
