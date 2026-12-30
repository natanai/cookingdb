import { test, expect } from '@playwright/test';
import { userClick } from './journey-helpers.mjs';

test('Paige’s oatmeal can be found, customized, scaled and printed', async ({ page }) => {
  await page.goto('/index.html');
  await page.locator('#search-input').fill('Paige');
  const results = page.locator('#recipe-list');
  await expect(results.getByText('Mango Ice Cream', { exact: true })).toBeVisible();
  const oatmeal = results.locator('a[href*="paiges-oatmeal"]');
  await userClick(oatmeal, 'Paige’s Oatmeal');
  await expect(page.locator('#recipe-title')).toContainText('Oatmeal');
  await userClick(page.getByRole('button', { name: 'Adjust', exact: true }), 'Adjust');
  await page.locator('#swap-list select[data-token="seeds"]').selectOption('chia');
  await page.locator('#swap-list select[data-token="fruit"]').selectOption('strawberries');
  await page.locator('#multiplier').fill('2');
  await expect(page.locator('#print-yield')).toHaveText('2 servings');
  for (const list of ['#steps-list', '#print-steps-list']) {
    await expect(page.locator(list)).toContainText('1 tablespoon chia seeds');
    await expect(page.locator(list)).toContainText('sliced strawberries');
    await expect(page.locator(list)).not.toContainText('hemp seeds');
  }
});

test('Meal Prep keeps measured crust ingredients and unmeasured toppings together', async ({ page }) => {
  await page.goto('/planner.html');
  const pizza = page.getByRole('button', { name: 'Add Homemade Sweet Potato Pizza to your plan', exact: true });
  await userClick(pizza, 'Add Homemade Sweet Potato Pizza to your plan');
  await expect(page.locator('#ingredients-summary')).toContainText('mashed sweet potato');
  await expect(page.locator('#ingredients-summary')).toContainText('pepperoni');
  await expect(page.locator('#meals-planned')).not.toHaveText('0');
});
