import { test, expect } from '@playwright/test';
import { userClick } from './journey-helpers.mjs';

test('the first rendered header has all five icons in the same positions across pages', async ({ page }) => {
  // Delay the shared module so a header constructed by JavaScript would visibly
  // flash. Measure from the first frame in which the browser lays out the header.
  await page.route('**/site-behavior.js', async route => {
    await new Promise(resolve => setTimeout(resolve, 300));
    await route.continue();
  });
  await page.addInitScript(() => {
    window.measureMenu = () => [...document.querySelectorAll('[data-site-nav] svg')].map(icon => {
      const { x, y, width, height } = icon.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    });
    requestAnimationFrame(function firstFrame() {
      if (!document.querySelector('.site-header')?.offsetHeight) return requestAnimationFrame(firstFrame);
      window.firstMenu = window.measureMenu();
    });
  });
  let initial;
  async function check(file) {
    await expect(page).toHaveURL(new RegExp('/' + file + '[.]html'));
    await page.waitForFunction(() => window.firstMenu && document.documentElement.dataset.siteViewport);
    const { first, ready } = await page.evaluate(() => ({ first: window.firstMenu, ready: window.measureMenu() }));
    expect(first, file).toHaveLength(5);
    expect(first.every(([, , width, height]) => width > 0 && height > 0)).toBe(true);
    initial ??= first;
    expect(first, file).toEqual(initial);
    expect(ready, file).toEqual(initial);
  }
  await page.goto('/index.html');
  await check('index');
  const menu = page.getByRole('navigation', { name: 'Primary' });
  for (const [name, file] of [['Add recipe', 'add'], ['Meal prep planner', 'planner'], ['Bread maker', 'bread-maker'], ['Cookbook', 'index']]) {
    await userClick(menu.getByRole('link', { name, exact: true }), name);
    await check(file);
  }
  await userClick(page.getByRole('link', { name: /Apple Cider Brisket/ }), 'Apple Cider Brisket');
  await check('recipe');
  await userClick(menu.locator('summary[aria-label="Admin"]'), 'Admin');
  await userClick(menu.getByRole('link', { name: /recipe inbox/i }), 'Recipe inbox');
  await check('admin');
});
