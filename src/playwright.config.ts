import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir:'../tests/browser', outputDir:'../tests/results/browser-artifacts',
  timeout:45000, workers:1, reporter:'list',
  use:{ browserName:'chromium', launchOptions:{ executablePath:process.env.BROWSER_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' }, viewport:{width:1440,height:1000} },
  webServer:[
    { command:'npm run dev:api', url:'http://127.0.0.1:4100/health', reuseExistingServer:!process.env.CI, timeout:120000, env:{ ALLOW_SANDBOX_ADAPTERS:'true', DEV_OTP_ECHO:'true' } },
    { command:'npm run dev:web', url:'http://127.0.0.1:3100', reuseExistingServer:!process.env.CI, timeout:120000 },
  ],
});
