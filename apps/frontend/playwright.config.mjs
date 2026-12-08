import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  workers: 1,
  reporter: [['list'], ['html', {open:'never'}]],
  use: { baseURL: 'http://localhost:3010', browserName: 'chromium', trace: 'retain-on-failure' },
});
