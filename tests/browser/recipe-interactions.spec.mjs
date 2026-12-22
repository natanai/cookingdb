import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { openDetails, userClick } from './journey-helpers.mjs';

const recipes = JSON.parse(
  fs.readFileSync(new URL('../../docs/built/recipes.json', import.meta.url), 'utf8')
);

function panArea(pan) {
  if (!pan) return null;
  const shape = String(pan.shape || 'rectangle').toLowerCase();
  const width = Number(pan.width);
  if (!Number.isFinite(width) || width <= 0) return null;
  if (shape === 'round') return Math.PI * (width / 2) ** 2;
  if (shape === 'muffin') {
    const cups = Number(pan.cups) || width;
    return Number.isFinite(cups) && cups > 0 ? cups : null;
  }
  const height = Number(pan.height) || (shape === 'square' ? width : null);
  return Number.isFinite(height) && height > 0 ? width * height : null;
}

function findBatchFixture() {
  return recipes.find((recipe) => recipe.servings_per_batch > 0 &&
    Object.values(recipe.ingredients || {}).some((entry) =>
      (entry.options || []).some((option) => option?.ratio)
    )
  );
}

function findPanFixture() {
  for (const recipe of recipes) {
    const pans = Array.isArray(recipe.pan_sizes) ? recipe.pan_sizes : [];
    if (!recipe.default_pan || pans.length < 2) continue;
    const base = pans.find((pan) => pan.id === recipe.default_pan) || pans[0];
    const baseArea = panArea(base);
    if (!baseArea) continue;
    const alternative = pans.find((pan) => {
      const area = panArea(pan);
      return pan.id !== base.id && area && Math.abs(area / baseArea - 1) >= 0.01;
    });
    if (alternative) return { recipe, base, alternative };
  }
  return null;
}

function findSwapFixture() {
  for (const recipe of recipes) {
    for (const token of Object.keys(recipe.choices || {})) {
      const options = (recipe.ingredients?.[token]?.options || []).filter((option) => option?.option);
      if (options.length >= 2) return { recipe, token, options };
    }
  }
  return null;
}

function findCarrotCountFixture() {
  for (const recipe of recipes) {
    for (const [token, ingredient] of Object.entries(recipe.ingredients || {})) {
      const option = (ingredient.options || []).find(
        (candidate) => candidate?.ingredient_id === 'carrot' && candidate?.ratio
      );
      if (option) return { recipe, token, option };
    }
  }
  return null;
}

async function openRecipe(page, recipe) {
  await page.goto(`/recipe.html?id=${encodeURIComponent(recipe.id)}`);
  await expect(page.locator('#recipe-title')).not.toHaveText('Recipe');
  await expect(page.locator('#ingredients-list li').first()).toBeVisible();
}

async function openAdjust(page) {
  const toggle = page.getByRole('button', { name: 'Adjust', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await userClick(toggle, 'Adjust');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#adjust-details')).toBeVisible();
}

test('batch multiplier updates the visible recipe and the print document together', async ({ page }) => {
  const recipe = findBatchFixture();
  expect(recipe, 'browser fixtures need a scalable published recipe').toBeTruthy();
  await openRecipe(page, recipe);

  const liveIngredient = page.locator('#ingredients-list li:not(.section-header)').first();
  const printIngredient = page.locator('#print-ingredients-list li:not(.print-section-header)').first();
  const beforeLive = await liveIngredient.textContent();
  const beforePrint = await printIngredient.textContent();
  await openAdjust(page);
  const multiplier = page.locator('#multiplier');
  const initial = Number(await multiplier.inputValue()) || 1;

  await multiplier.fill(String(initial * 2));
  const doubled = recipe.servings_per_batch * initial * 2;
  await expect(page.locator('#recipe-yield')).toHaveText(doubled + ' servings');
  await expect(page.locator('#print-yield')).toHaveText(doubled + ' servings');

  await expect(page.locator('#multiplier-helper')).toBeVisible();
  await expect(page.locator('#multiplier-helper')).toContainText('batch multiplier');
  await expect(liveIngredient).not.toHaveText(beforeLive || '');
  await expect(printIngredient).not.toHaveText(beforePrint || '');
});

test('Use what I have exposes the carrot count estimate and scales deterministically', async ({ page }) => {
  const fixture = findCarrotCountFixture();
  expect(fixture, 'browser fixtures need a published recipe containing carrots').toBeTruthy();
  await openRecipe(page, fixture.recipe);

  await openAdjust(page);
  const multiplier = page.locator('#multiplier');
  const initial = await multiplier.inputValue();

  await userClick(page.locator('#available-scale-toggle'), 'Use what I have');
  await expect(page.locator('#available-scale-panel')).toBeVisible();

  await page.locator('#available-scale-ingredient').selectOption(fixture.token);
  await expect(page.locator('#available-scale-unit option[value="count"]')).toHaveCount(1);
  await page.locator('#available-scale-unit').selectOption('count');
  await expect(page.locator('#available-scale-note')).toContainText('Count uses the stored kitchen estimate.');

  await page.locator('#available-scale-amount').fill('2');
  await userClick(page.getByRole('button', { name: 'Scale recipe', exact: true }), 'Scale recipe');

  await expect(page.locator('#available-scale-panel')).toBeHidden();
  await expect(page.locator('#available-scale-active')).toBeVisible();
  await expect(page.locator('#available-scale-active-text')).toContainText('carrot');
  await expect(multiplier).not.toHaveValue(initial);

  await userClick(page.getByRole('button', { name: 'Adjust', exact: true }), 'Close Adjust');
  await expect(page.locator('#ingredients-heading')).toContainText('×');
  await userClick(page.getByRole('button', { name: 'Reset', exact: true }), 'Reset available-ingredient scaling');
  await expect(page.locator('#adjust-summary')).toBeFocused();
  await expect(page.locator('#ingredients-heading')).toHaveText('Ingredients');
  await expect(page.locator('#available-scale-active')).toBeHidden();
  await expect(multiplier).toHaveValue(initial);
});

test('pan scaling is reachable through Adjust and propagates to print', async ({ page }) => {
  const fixture = findPanFixture();
  expect(fixture, 'browser fixtures need a recipe with at least two meaningfully different pans').toBeTruthy();

  await page.addInitScript(() => {
    window.__cookingdbPrintCalls = 0;
    window.print = () => {
      window.__cookingdbPrintCalls += 1;
    };
  });
  await openRecipe(page, fixture.recipe);

  const liveIngredient = page.locator('#ingredients-list li:not(.section-header)').first();
  const printIngredient = page.locator('#print-ingredients-list li:not(.print-section-header)').first();
  const beforeLive = await liveIngredient.textContent();
  const beforePrint = await printIngredient.textContent();

  await openAdjust(page);
  await expect(page.locator('#pan-controls')).toBeVisible();
  await expect(page.locator('#pan-select')).toHaveValue(fixture.base.id);
  await page.locator('#pan-select').selectOption(fixture.alternative.id);

  await expect(page.locator('#pan-note')).toContainText('Scaling from');
  await expect(page.locator('#multiplier-helper')).toContainText('pan scaling');
  await expect(liveIngredient).not.toHaveText(beforeLive || '');
  await expect(printIngredient).not.toHaveText(beforePrint || '');

  await userClick(page.getByRole('button', { name: 'Print recipe', exact: true }), 'Print recipe');
  await expect
    .poll(() => page.evaluate(() => window.__cookingdbPrintCalls))
    .toBe(1);
});

test('published substitution choices can be reached and change the rendered ingredient', async ({ page }) => {
  const fixture = findSwapFixture();
  expect(fixture, 'browser fixtures need a published recipe with a multi-option substitution').toBeTruthy();
  await openRecipe(page, fixture.recipe);

  await openAdjust(page);
  const select = page.locator(`#swap-list select[data-token="${fixture.token}"]`);
  await expect(select).toBeVisible();

  const initial = await select.inputValue();
  const alternativeValue = await select
    .locator('option:not(:checked):not(:disabled)')
    .first()
    .getAttribute('value');
  expect(alternativeValue, 'substitution control needs another enabled option').toBeTruthy();

  const before = await page.locator('#ingredients-list').textContent();
  await select.selectOption(alternativeValue);

  await expect(select).toHaveValue(alternativeValue);
  await expect(page.locator('#ingredients-list')).not.toHaveText(before || '');

  const chosen = fixture.options.find((option) => option.option === alternativeValue);
  if (chosen?.display) {
    await expect(page.locator('#ingredients-list')).toContainText(chosen.display);
  }
  expect(initial).not.toBe(alternativeValue);
});

test('cooking checks survive a revisit, stay per recipe and reset without affecting print', async ({ page }) => {
  const brisket = { id: 'apple-cider-brisket' };
  await openRecipe(page, brisket);
  const mode = page.getByRole('checkbox', { name: 'Cooking mode' });
  const ingredient = page.getByRole('button', { name: /Mark ingredient complete: .*beef brisket/ });
  const step = page.getByRole('button', { name: 'Mark step 1 complete', exact: true });
  const reset = page.getByRole('button', { name: 'Reset progress' });
  await expect(mode).not.toBeChecked();
  await expect(ingredient).toHaveCount(0);
  await userClick(mode);
  await userClick(ingredient);
  await userClick(step);
  await expect(page.locator('.cooking-complete')).toHaveCount(2);
  const checkBox = await step.boundingBox();
  const stepBox = await page.locator('.step-text').first().boundingBox();
  expect(Math.abs(checkBox.y - stepBox.y)).toBeLessThan(10);
  await userClick(step);
  await expect(step).toHaveAttribute('aria-pressed', 'false');
  await userClick(step);
  await userClick(mode);
  await expect(reset).toBeHidden();
  await expect(page.locator('.cooking-complete')).toHaveCount(0);
  await userClick(mode);
  await expect(step).toHaveAttribute('aria-pressed', 'true');
  await openRecipe(page, { id: 'lemon-cake' });
  await expect(mode).not.toBeChecked();
  await openRecipe(page, brisket);
  await expect(mode).toBeChecked();
  await expect(ingredient).toHaveAttribute('aria-pressed', 'true');
  await expect(step).toHaveAttribute('aria-pressed', 'true');
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#print-ingredients-list')).toBeVisible();
  await expect(page.locator('#print-recipe')).toContainText('beef brisket');
  await expect(page.locator('#print-recipe .cooking-check, #print-recipe .cooking-complete')).toHaveCount(0);
  await expect(mode).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await userClick(reset);
  await page.reload();
  await expect(mode).toBeChecked();
  await expect(page.locator('.cooking-complete')).toHaveCount(0);
});

test('changing a combined unit updates individual steps, scaling and print together', async ({ page }) => {
  await openRecipe(page, { id: 'lemon-cake' });
  await userClick(page.getByRole('checkbox', { name: 'Cooking mode' }));
  const select = page.getByRole('combobox', { name: 'Measurement for fresh lemon juice' });
  const row = page.locator('#ingredients-list li').filter({ has: select });
  const breakdown = row.locator('.ingredient-breakdown');
  await expect(breakdown).toHaveText('2 1/2 + 1 = 3 1/2 tablespoons');
  await expect(select.locator('option[value="ml"]')).toHaveText('52 1/2 mL');
  await select.focus();
  await select.selectOption('ml');
  await expect(select).toBeFocused();
  await expect(breakdown).toHaveText('37 1/2 + 15 = 52 1/2 mL');
  await expect(page.locator('#steps-list')).toContainText('37 1/2 mL fresh lemon juice');
  await expect(page.locator('#steps-list')).toContainText('15 mL fresh lemon juice');
  await expect(row.locator('details')).not.toHaveAttribute('open', '');
  await userClick(row.locator('summary'), 'Conversion details');
  await expect(row.locator('details div')).toBeVisible();
  await expect(row.locator('.cooking-check')).toHaveAttribute('aria-pressed', 'false');
  await openAdjust(page);
  await userClick(page.getByRole('button', { name: 'Use what I have' }));
  await page.locator('#available-scale-ingredient').selectOption('lemon_juice');
  await expect(page.locator('#available-scale-ingredient option[value="lemon_juice_glaze"]')).toHaveCount(0);
  await page.locator('#available-scale-unit').selectOption('ml');
  await page.locator('#available-scale-amount').fill('42');
  await userClick(page.getByRole('button', { name: 'Scale recipe', exact: true }));
  await expect(breakdown).toHaveText('30 + 12 = 42 mL');
  await expect(page.locator('#print-ingredients-list')).toContainText('42 mL fresh lemon juice (30 + 12 = 42 mL)');
  await expect(page.locator('#print-steps-list')).toContainText('30 mL fresh lemon juice');
  await expect(page.locator('#print-steps-list')).toContainText('12 mL fresh lemon juice');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('a broth substitution does not inherit a check or claim the old ingredient is on hand', async ({ page }) => {
  await openRecipe(page, { id: 'apple-cider-brisket' });
  await userClick(page.getByRole('checkbox', { name: 'Cooking mode' }));
  const row = page.locator('#ingredients-list li').filter({ has: page.locator('[data-token="broth_choice"]') });
  await userClick(row.locator('.cooking-check'));
  await openAdjust(page);
  await userClick(page.getByRole('button', { name: 'Use what I have' }));
  await page.locator('#available-scale-ingredient').selectOption('broth_choice');
  await page.locator('#available-scale-unit').selectOption('cup');
  await page.locator('#available-scale-amount').fill('3');
  await userClick(page.getByRole('button', { name: 'Scale recipe', exact: true }));
  await expect(page.locator('#available-scale-active')).toBeVisible();
  await page.locator('#swap-list select[data-token="broth_choice"]').selectOption({ index: 1 });
  await expect(row.locator('.cooking-check')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#available-scale-active')).toBeHidden();
  await expect(page.locator('#print-steps-list')).toContainText('chicken broth');
});

test('taco nutrition includes the cheese and stays the same when display units change', async ({ page }) => {
  await openRecipe(page, { id: 'weeknight-cheesy-baked-chipotle-chicken-tacos' });
  await openDetails(page, 'Nutrition & servings');
  const coverage = page.locator('#recipe-nutrition-coverage');
  const metrics = page.locator('#recipe-nutrition-metrics');
  await expect(coverage).toContainText('(100%)');
  await expect(metrics).toBeVisible();
  const before = await metrics.innerText();

  const cheese = page.getByRole('combobox', { name: 'Measurement for shredded Mexican cheese' });
  await expect(cheese).toHaveValue('cup');
  await cheese.selectOption('ml');
  await expect(cheese).toHaveValue('ml');
  await expect(coverage).toContainText('(100%)');
  await expect(metrics).toHaveText(before, { useInnerText: true });
});

test('the turkey skillet tab leaves room for its category and joins the ingredients', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await openRecipe(page, { id: 'anti-histamine-turkey-kale-sweet-potato-skillet' });
  const title = page.locator('#recipe-title');
  const tab = await page.locator('.recipe-title-tab').boundingBox();
  const category = page.locator('#category-inline');
  await expect(category).toHaveText('Main Dishes');
  const label = await category.boundingBox();
  expect(label.x).toBeGreaterThanOrEqual(tab.x + tab.width);
  expect(label.y + label.height).toBeLessThanOrEqual(tab.y + tab.height);
  await expect(title).toHaveCSS('font-size', '17px');
  await expect(page.locator('#ingredients-list')).toHaveCSS('font-size', '18px');

  const ingredients = page.locator('.ingredients-section');
  async function expectJoined(row) {
    const above = await row.boundingBox();
    const below = await ingredients.boundingBox();
    expect(below.x).toBe(above.x);
    expect(below.width).toBe(above.width);
    expect(Math.abs(above.y + above.height - below.y)).toBeLessThan(1);
    await expect(ingredients).toHaveCSS('border-top-width', '0px');
    await expect(ingredients).toHaveCSS('border-left-width', '1px');
    await expect(ingredients).toHaveCSS('background-color', await row.evaluate(el => getComputedStyle(el).backgroundColor));
  }
  await expectJoined(page.locator('.recipe-meta-primary'));
  await openAdjust(page);
  await expectJoined(page.locator('#adjust-details'));
});

test('the printer stays beside a wrapped recipe name inside the title tab', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openRecipe(page, { id: 'anti-histamine-turkey-kale-sweet-potato-skillet' });
  const tab = page.locator('.recipe-title-tab');
  const title = tab.getByRole('heading', { level: 1 });
  const print = tab.getByRole('button', { name: 'Print recipe', exact: true });
  await expect(print).toBeInViewport({ ratio: 1 });
  const name = await title.boundingBox();
  const button = await print.boundingBox();
  const edge = await tab.boundingBox();
  expect(name.height).toBeGreaterThan(button.height);
  expect(button.x).toBeGreaterThanOrEqual(name.x + name.width);
  expect(button.x + button.width).toBeLessThanOrEqual(edge.x + edge.width);
  expect(Math.abs(button.y + button.height / 2 - name.y - name.height / 2)).toBeLessThan(1);
});

test('print and notes are visible before opening nutrition, with shared preferences across pages', async ({page}) => {
  await page.goto('/recipe.html?id=blintzes');
  const tab = page.locator('.recipe-title-tab');
  const print = tab.getByRole('button', {name: 'Print recipe', exact: true});
  await expect(print).toBeInViewport();
  await expect(print).toHaveText('');
  await expect(print.locator('svg[aria-hidden="true"]')).toBeVisible();
  const target = await print.boundingBox();
  const title = await tab.getByRole('heading', { level: 1 }).boundingBox();
  expect(Math.abs(target.x - title.x - title.width)).toBeLessThan(1);
  expect(target.width).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);
  await expect(page.locator('#notes')).toBeVisible();
  await expect(page.locator('#recipe-nutrition')).toHaveJSProperty('open', false);
  await openDetails(page, 'Nutrition & servings');
  await openDetails(page, 'Nutrition settings');
  await page.getByLabel('Daily calories').fill('2450');
  await page.goto('/planner.html');
  await openDetails(page, 'Nutrition & settings');
  await expect(page.getByLabel('Daily calories')).toHaveValue('2450');
});

test('the home list loads the original title font and sizes on both sides of 700px', async ({ page }) => {
  await page.goto('/index.html');
  const title = page.locator('#recipe-list .recipe-row-title-text').first();
  const name = page.locator('#recipe-list .recipe-row-title-name').first();
  await expect(title).toBeVisible();
  await expect(title).toHaveCSS('font-family', /^"?Source Sans 3"?[,]/);
  await expect(title).toHaveCSS('font-weight', '500');
  await expect(name).toHaveCSS('font-weight', '400');
  expect(await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(face => face.family.includes('Source Sans 3') && face.status === 'loaded');
  })).toBe(true);

  for (const [width, size] of [[393, 16], [700, 16], [701, 16.32], [1280, 16.32]]) {
    await page.setViewportSize({ width, height: 655 });
    expect(await title.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(size, 1);
    expect(await name.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(size * .9, 1);
  }
});

test('the cookbook keeps dietary markers beside the title on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 655 });
  await page.goto('/index.html');
  const row = id => page.locator(`#recipe-list a[href="recipe.html?id=${id}"]`);
  const codes = id => row(id).locator('.dietary-markers [aria-hidden="true"]');
  await expect(codes('apple-cider-brisket')).toHaveText('GF · EF · DF');
  await expect(codes('baked-sweet-potatoes')).toHaveText('EF');
  await expect(codes('basic-roll-dough')).toHaveText('GF* · EF* · DF*');
  await expect(row('apple-cider-brisket')).toHaveAccessibleName('Apple Cider Brisket Gluten-free · Egg-free · Dairy-free');
  await expect(page.locator('#recipe-list .dietary-labels')).toHaveCount(0);
  expect((await row('apple-cider-brisket').boundingBox()).height).toBeLessThanOrEqual(40);

  for (const width of [393, 320]) {
    await page.setViewportSize({ width, height: 655 });
    const overlaps = await page.locator('#recipe-list .dietary-markers:not(:empty)').evaluateAll(markers =>
      markers.filter(marker => {
        const title = marker.previousElementSibling.getBoundingClientRect();
        const box = marker.getBoundingClientRect();
        return box.left < title.right || box.right > innerWidth ||
          box.top >= title.bottom || box.bottom <= title.top;
      }).map(marker => marker.previousElementSibling.textContent)
    );
    expect(overlaps).toEqual([]);
  }
});

test('dietary text distinguishes a possible swap from the selected stew in the reader and print', async ({ page }) => {
  await page.goto('/index.html');
  const recipe = page.locator('#recipe-list a[href*="id=slow-cooker-beef-stew"]');
  await expect(recipe.locator('.dietary-markers [aria-hidden="true"]')).toHaveText('GF* · EF · DF');
  await expect(recipe).toHaveAccessibleName(/Gluten-free with a swap/);
  const filters = page.locator('#refine-panel summary').first();
  await userClick(filters, 'Filters');
  await expect(page.getByText('* Requires an ingredient swap', { exact: true })).toBeVisible();
  await userClick(page.getByRole('checkbox', { name: 'Gluten-free', exact: true }));
  await expect(recipe).toBeVisible();
  await expect(page.locator('a[href*="id=baked-sweet-potatoes"]')).toHaveCount(0);
  await userClick(filters, 'Filters');
  await expect(page.locator('#refine-summary-state')).toHaveText('Gluten-free');
  await userClick(recipe, 'Slow Cooker Beef Stew');
  const status = page.locator('#dietary-labels');
  await expect(status).toContainText('Gluten-free with a swap');
  await expect(status.locator('input, button')).toHaveCount(0);
  await openAdjust(page);
  const sauce = page.locator('#swap-worcestershire');
  await sauce.selectOption('omit');
  const gluten = page.getByRole('checkbox', { name: 'Gluten-free', exact: true });
  await userClick(gluten);
  await expect(status).toHaveText('Gluten-free · Egg-free · Dairy-free');
  await expect(sauce).toHaveValue('omit');
  await expect(page.locator('#swap-flour')).toHaveValue('gf');
  for (const list of ['#ingredients-list', '#steps-list', '#print-ingredients-list', '#print-steps-list']) {
    await expect(page.locator(list)).toContainText('gluten-free flour blend');
    await expect(page.locator(list)).not.toContainText('all-purpose flour');
  }
  await expect(page).toHaveURL(/gluten_free=1/);
  await userClick(gluten);
  await expect(page.locator('#swap-flour')).toHaveValue('wheat');
  await expect(sauce).toHaveValue('omit');
  await expect(status).toContainText('Gluten-free with a swap');
  await page.locator('#swap-flour').selectOption('gf');
  await expect(status).toHaveText('Gluten-free · Egg-free · Dairy-free');
  await userClick(gluten);
  await userClick(gluten);
  await expect(page.locator('#swap-flour')).toHaveValue('gf');
  await page.locator('#multiplier').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#adjust-details')).toBeHidden();
  await expect(page.locator('#adjust-summary')).toBeFocused();
});

test('plain labels and Adjust fit beside a short tab and below a long one', async ({ page }) => {
  await openRecipe(page, { id: 'apple-cider-brisket' });
  await expect(page.locator('#dietary-labels')).toHaveText('Gluten-free · Egg-free · Dairy-free');
  await expect(page.locator('#category-inline')).toHaveText('Mains · Family');
  const filing = await page.locator('#category-inline').boundingBox();
  const tab = await page.locator('.recipe-title-tab').boundingBox();
  if (filing.x >= tab.x + tab.width) expect(filing.y).toBeLessThan(tab.y + tab.height);
  else expect(filing.y).toBeGreaterThanOrEqual(tab.y + tab.height);
  await openAdjust(page);
  await expect(page.locator('#dietary-adjustments input')).toHaveCount(0);
  await expect(page.locator('#available-scale-toggle')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 680 });
  await openRecipe(page, { id: 'weeknight-cheesy-baked-chipotle-chicken-tacos' });
  const longTab = await page.locator('.recipe-title-tab').boundingBox();
  expect((await page.locator('#category-inline').boundingBox()).y).toBeGreaterThanOrEqual(longTab.y + longTab.height);
  await expect(page.locator('#category-inline')).toHaveText('Main Dishes · Tacos');
  await expect(page.locator('#dietary-labels')).toContainText('Dairy-free with a swap');
  await openAdjust(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('multiple long substitutions stay within a narrow recipe card', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await openRecipe(page, { id: 'basic-roll-dough' });
  await expect(page.locator('#adjust-summary')).toHaveCSS('white-space', 'nowrap');
  await openAdjust(page);
  for (const name of ['Gluten-free', 'Egg-free', 'Dairy-free']) {
    await userClick(page.getByRole('checkbox', { name, exact: true }), name);
  }
  await expect(page.locator('#dietary-labels')).toHaveText('Gluten-free · Egg-free · Dairy-free');
  await expect(page.locator('#ingredients-list')).toContainText('flax egg');
  await expect(page.locator('#print-ingredients-list')).toContainText('xanthan gum');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
