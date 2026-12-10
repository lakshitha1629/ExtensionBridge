import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  use: { baseURL: 'http://127.0.0.1:4318', ...(process.env.PLAYWRIGHT_CHROME === '1' ? { channel: 'chrome' } : {}) },
  webServer: {
    command: 'npm start',
    url: 'http://127.0.0.1:4318/api/health',
    env: { PORT: '4318', EXTENSIONBRIDGE_DATA_DIR: 'data/e2e', GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' },
  },
});
