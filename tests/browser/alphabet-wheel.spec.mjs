import { test, expect } from '@playwright/test';
import { userClick } from './journey-helpers.mjs';

async function cookbook(page) {
  await page.goto('/index.html');
  const wheel = page.getByRole('button', { name: /^Jump to letter/ });
  await expect(wheel).toBeEnabled();
  const titles = await page.locator('#recipe-list .recipe-row-title-text').allTextContents();
  const initials = [...new Set(titles.map(title => title[0].toUpperCase()))];
  return {
    wheel, initials,
    picker: page.getByRole('listbox', { name: 'Recipe initials' }),
    landing: page.locator('#recipe-list [data-landed]'),
  };
}

test('the letter tracks the list and a tap lands at the start of a section', async ({ page, isMobile }) => {
  const { wheel, initials, picker, landing } = await cookbook(page);
  await expect(wheel).toHaveText(initials[0]);
  await page.evaluate(() => window.scrollBy(0, 340));
  await expect(wheel).not.toHaveText(initials[0]);
  await expect(wheel).toBeInViewport();
  if (isMobile) await wheel.tap();
  else await userClick(wheel, 'Jump to letter');
  await expect(picker.getByRole('option')).toHaveCount(5);
  const letter = picker.getByRole('option', { name: 'C', exact: true });
  if (isMobile) await letter.tap();
  else await userClick(letter, 'C');
  await expect(picker).toBeHidden();
  await expect(wheel).toHaveText('C');
  await expect(landing.locator('.recipe-row-title-text')).toHaveText(/^C/);
  await expect(landing).toBeInViewport({ ratio: 1 });
  expect(Math.abs((await landing.boundingBox()).y - (await page.locator('.index-heading').boundingBox()).height)).toBeLessThan(2);
});

test('press, drag through initials and release without following a recipe link', async ({ page }) => {
  const { wheel, initials, picker, landing } = await cookbook(page);
  const box = await wheel.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height / 2);
  await page.mouse.down();
  await expect(picker).toBeVisible();
  await page.mouse.move(x, box.y + 120, { steps: 6 });
  await expect(wheel).not.toHaveText(initials[0]);
  await expect(picker.getByRole('option', { selected: true })).toHaveText(await wheel.textContent());
  await page.mouse.move(x, page.viewportSize().height - 60, { steps: 12 });
  await page.mouse.up();
  await expect(picker).toBeHidden();
  await expect(wheel).toHaveText(initials.at(-1));
  await expect(landing).toBeInViewport();
  await expect(landing.locator('.recipe-row-title-text')).toHaveText(new RegExp('^' + initials.at(-1)));
  const top = await wheel.boundingBox();
  await page.mouse.move(x, top.y + top.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, 3);
  await expect(wheel).toHaveText(initials[0]);
  await page.mouse.up();
  await expect(picker).toBeHidden();
  await expect(page).toHaveURL(/index.html$/);
});

test('keyboard skips missing letters, cancels or focuses the selected recipe', async ({ page, isMobile }) => {
  const { wheel, picker, initials, landing } = await cookbook(page);
  await userClick(wheel, 'Jump to letter');
  await page.keyboard.press('End');
  await expect(wheel).toHaveText(initials.at(-1));
  await page.keyboard.press('Escape');
  await expect(wheel).toHaveText(initials[0]);
  await expect(wheel).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('c');
  await page.keyboard.press('ArrowDown');
  await expect(wheel).toHaveText(initials[initials.indexOf('C') + 1]);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();
  await expect(landing.getByRole('link')).toBeFocused();
  if (!isMobile) {
    await page.keyboard.press('Control+Home');
    await expect(wheel).toHaveText(initials[0]);
    await wheel.hover();
    await page.mouse.wheel(0, 100);
    await expect(wheel).toHaveText(initials[1]);
    await page.mouse.wheel(0, 100);
    await expect(wheel).toHaveText(initials[2]);
    await expect(picker).toBeHidden();
  }
});

test('the wheel only offers matching recipes and handles single and empty searches', async ({ page }) => {
  const { wheel, picker } = await cookbook(page);
  await userClick(page.locator('#refine-panel'), 'Filters');
  await userClick(page.getByRole('checkbox', { name: 'Gluten-free', exact: true }), 'Gluten-free');
  const titles = await page.locator('#recipe-list .recipe-row-title-text').allTextContents();
  const initials = [...new Set(titles.map(title => title[0].toUpperCase()))];
  await userClick(wheel, 'Jump to letter');
  await expect(picker.getByRole('option')).toHaveText(initials.slice(0, 5));
  const input = page.getByRole('searchbox', { name: 'Search recipes' });
  await userClick(input, 'Search recipes');
  await input.fill('Apple Cider Brisket');
  await expect(wheel).toHaveText('A');
  await expect(wheel).toBeDisabled();
  await input.fill('nothing-matches-here');
  await expect(wheel).toBeHidden();
  await expect(page.getByText(/No matches/)).toBeVisible();
  await input.clear();
  await expect(wheel).toBeEnabled();
});
