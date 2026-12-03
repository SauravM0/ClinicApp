import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir:'../tests/browser',
  outputDir:'../tests/results/browser-artifacts',
  timeout:45000,
  workers:1,
  reporter:'list',
  use:{ browserName:'chromium', baseURL:'http://127.0.0.1:3105', launchOptions:{ executablePath:process.env.BROWSER_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' }, viewport:{width:1440,height:1000} },
  webServer:{ command:'node node_modules/next/dist/bin/next start apps/web -H 127.0.0.1 -p 3105', url:'http://127.0.0.1:3105', reuseExistingServer:false, timeout:120000 },
});
