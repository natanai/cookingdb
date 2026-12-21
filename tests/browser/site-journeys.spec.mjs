import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { openDetails, userClick } from './journey-helpers.mjs';

const builtIndex = JSON.parse(fs.readFileSync(new URL('../../docs/built/index.json', import.meta.url), 'utf8'));
const savedCategory = builtIndex.flatMap((recipe) => recipe.categories || []).find(Boolean) || 'Dinner';
const DRAFT_KEY = 'cookingdb:add-recipe:draft:v2';

function collectPageErrors(page) {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function expectPageShell(page, pageName) {
  await expect(page.locator(`body[data-site-page="${pageName}"]`)).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Primary' });
  await expect(nav).toBeVisible();
  await expect(nav.locator('summary[aria-label="Cookbook settings"] svg')).toHaveCount(1);
  await expect(page.locator('[aria-label="Cookbook settings"]')).toHaveCount(1);
  await expect(page.locator('#ruffle-haptics')).toHaveCount(1);
}

test.describe('six-page browser smoke journeys', () => {
  test('Cookbook renders searchable published recipe rows and keeps inbox administration under the gear menu', async ({ page }) => {
    const errors = collectPageErrors(page);
    await page.goto('/index.html');
    await expectPageShell(page, 'home');
    await expect(page.locator('#search-input')).toBeVisible();
    await expect(page.locator('#recipe-list li').first()).toBeVisible();

    // Pending recipes are an administrative workflow, not an alternate cookbook data source.
    await expect(page.getByRole('button', { name: 'Pull inbox' })).toHaveCount(0);
    await expect(page.locator('#pull-inbox')).toHaveCount(0);

    const gear = page.locator('summary[aria-label="Cookbook settings"]');
    const haptics = page.getByRole('checkbox', { name: 'Ruffle scroll haptics' });
    const inbox = page.getByRole('link', { name: 'Recipe inbox', exact: true });
    await userClick(gear, 'Cookbook settings');
    await expect(inbox).toBeVisible();
    await expect(haptics).toBeChecked();
    await userClick(haptics, 'Ruffle scroll haptics');
    await expect(haptics).not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(inbox).toBeHidden();
    await expect(gear).toBeFocused();

    await page.reload();
    await userClick(gear, 'Cookbook settings');
    await expect(haptics).not.toBeChecked();
    await expect(inbox).toHaveAttribute('href', 'admin.html');
    await userClick(page.getByRole('searchbox', { name: 'Search recipes' }), 'Search recipes');
    await expect(inbox).toBeHidden();
    expect(errors).toEqual([]);
  });

  for (const [file, list] of [['index', '#recipe-list'], ['planner', '#planner-recipe-list']]) {
    test(file + ' has a full-width search field that filters recipes without extra controls', async ({ page }) => {
      await page.goto('/' + file + '.html');
      const search = page.getByRole('searchbox', { name: 'Search recipes' });
      const titles = page.locator(list + ' .recipe-row-title-text');
      await expect(titles.first()).toBeVisible();
      expect(Math.abs((await search.boundingBox()).width - (await page.locator(list).boundingBox()).width)).toBeLessThan(2);
      await expect(page.locator('.search-icon, .family-settings, #letter-wheel')).toHaveCount(0);
      const count = await titles.count();
      await search.fill('Apple Cider Brisket');
      await expect(titles).toHaveText(['Apple Cider Brisket']);
      await search.clear();
      await expect(titles).toHaveCount(count);
    });
  }

  test('Add Recipe opens as a blank composer, not an admin review', async ({ page }) => {
    const errors = collectPageErrors(page);
    await page.goto('/add.html');
    await expectPageShell(page, 'add');
    await expect(page.locator('#title')).toBeVisible();
    await expect(page.locator('#admin-edit-banner')).toBeHidden();
    await expect(page.locator('#ingredient-rows .ingredient-row').first()).toBeVisible();
    await expect(page.locator('#steps-list .step-row').first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Recipe page reveals a complete recipe card', async ({ page }) => {
    const errors = collectPageErrors(page);
    const recipeId = builtIndex.find((recipe) => recipe?.id)?.id;
    expect(recipeId).toBeTruthy();
    await page.goto(`/recipe.html?id=${encodeURIComponent(recipeId)}`);
    await expectPageShell(page, 'recipe');
    await expect(page.locator('#recipe-title')).not.toHaveText('Recipe');
    await expect(page.locator('#ingredients-list li').first()).toBeVisible();
    await expect(page.locator('#steps-list li').first()).toBeVisible();
    await expect(page.locator('#available-scale-toggle')).toBeHidden();
    await userClick(page.getByRole('button', { name: 'Adjust', exact: true }));
    await expect(page.locator('#available-scale-toggle')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Meal Prep loads the recipe picker', async ({ page }) => {
    const errors = collectPageErrors(page);
    await page.goto('/planner.html');
    await expectPageShell(page, 'planner');
    await expect(page.locator('#planner-search')).toBeVisible();
    await expect(page.locator('#planner-recipe-list li').first()).toBeVisible();
    await expect(page.locator('#planner-progress')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Bread Maker keeps both default recipes and the personal journal reachable', async ({ page }) => {
    const errors = collectPageErrors(page);
    await page.goto('/bread-maker.html');
    await expectPageShell(page, 'bread');
    await expect(page.locator('#bread-default-list li').first()).toBeVisible();
    await expect(page.locator('#personal-recipe-form')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Admin inbox requires authentication before exposing pending controls', async ({ page }) => {
    const errors = collectPageErrors(page);
    await page.goto('/admin.html');
    await expectPageShell(page, 'admin');
    await expect(page.locator('#admin-token')).toBeVisible();
    await expect(page.locator('#load-pending-btn')).toBeVisible();
    await expect(page.locator('#pending-section')).toBeHidden();
    expect(errors).toEqual([]);
  });
});

test.describe('Add Recipe failure resilience', () => {
  test('a saved pan and category survive helper failures while categories become usable from the first successful source', async ({ page }) => {
    await page.addInitScript(
      ({ key, category }) => {
        localStorage.setItem(
          key,
          JSON.stringify({
            title: 'Resilient draft',
            servings: '4',
            family: '',
            byline: '',
            default_base: '1',
            default_pan: 'sq_8',
            notes: '',
            categories: [category],
            ingredients: [],
            steps: [],
            saved_at: Date.now(),
          })
        );
      },
      { key: DRAFT_KEY, category: savedCategory }
    );

    await page.route('**/built/pan-sizes.json*', (route) => route.abort('failed'));
    await page.route('**/built/authoring-options.json*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await route.continue();
    });

    await page.goto('/add.html');

    await expect(page.locator('#categories')).toBeEnabled({ timeout: 1200 });
    await expect(page.locator('#category-summary')).toContainText(savedCategory, { timeout: 1200 });

    await openDetails(page, 'Batch & pan size');
    await expect(page.getByRole('button', { name: 'Retry pan sizes' })).toBeVisible();

    await page.locator('#title').fill('Resilient draft edited');
    await expect(page.locator('#draft-status')).toHaveText('Saved');

    const savedDraft = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), DRAFT_KEY);
    expect(savedDraft.default_pan).toBe('sq_8');
    expect(savedDraft.categories).toContain(savedCategory);
  });
});
