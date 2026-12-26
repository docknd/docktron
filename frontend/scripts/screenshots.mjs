// Playwright CI screenshots: idle HUD + 2-pane browsing at phone/tablet sizes.
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
mkdirSync('screenshots', { recursive: true });
const views = [[360,800],[412,915],[768,1024],[1200,800],[600,960]];
const browser = await chromium.launch();
for (const [w,h] of views) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.addInitScript(() => localStorage.setItem('docktron.onboarded','1'));
  await page.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `screenshots/idle-${w}x${h}.png` });
  // 2-pane: type a search, browser pane opens beside/above core
  await page.getByText('⌨ Type').click();
  await page.getByPlaceholder('Type to Docktron…').fill('search for docktron');
  await page.getByText('Send').click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `screenshots/browse-${w}x${h}.png` });
  await page.close();
}
await browser.close();
console.log('screenshots done');
