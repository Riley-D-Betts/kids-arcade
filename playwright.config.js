import { defineConfig, devices } from '@playwright/test';

// WebKit only. This project's entire risk profile is Safari-specific, and a
// Chromium pass would give false confidence about exactly the failures that
// matter. Runs against the Docker container, not `vite preview` — nginx's
// headers are half of what is under test.
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:8080',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'webkit',
      use: { ...devices['iPad (gen 7) landscape'] },
    },
  ],
});
