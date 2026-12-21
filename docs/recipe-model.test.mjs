import fs from 'node:fs';
import assert from 'node:assert/strict';
import { recipeCompatibility, recipePossibleCompatibility } from './recipe-utils.js';
import {
  categoryLabel,
  getRecipeTitleParts,
  recipeFiling,
  normalizeRecipeEntry,
  normalizeTitleKey,
  splitRecipeTitle,
} from './recipe-model.js';

const recipes = JSON.parse(
  fs.readFileSync(new URL('./built/recipes.json', import.meta.url), 'utf8')
);

const summaries = new Map(JSON.parse(
  fs.readFileSync(new URL('./built/index.json', import.meta.url), 'utf8')
).map(recipe => [recipe.id, recipe]));

assert.ok(recipes.length > 0, 'built cookbook must contain recipes');

for (const recipe of recipes) {
  const normalized = normalizeRecipeEntry(recipe);
  const summary = summaries.get(recipe.id);
  assert.deepEqual(summary.compatibility_default, normalized.compatibility_default, recipe.id + ': index defaults');
  assert.deepEqual(summary.compatibility_possible, normalized.compatibility_possible, recipe.id + ': index swaps');
  assert.equal(normalized.id, recipe.id, `${recipe.id}: id changed during normalization`);
  assert.equal(normalized.title, recipe.title, `${recipe.id}: title changed during normalization`);
  assert.deepEqual(normalized.token_order, recipe.token_order, `${recipe.id}: token order changed`);
  assert.deepEqual(
    Object.keys(normalized.ingredients),
    Object.keys(recipe.ingredients),
    `${recipe.id}: ingredient token identity changed`
  );
  assert.deepEqual(
    normalized.compatibility_possible,
    recipe.compatibility_possible,
    `${recipe.id}: possible dietary compatibility changed`
  );
  assert.equal(normalized.has_details, true, `${recipe.id}: complete built recipe lost details`);
}

const stew = recipes.find(recipe => recipe.id === 'slow-cooker-beef-stew');
assert.equal(recipeCompatibility(stew).gluten_free, false);
assert.equal(recipePossibleCompatibility(stew.ingredients).gluten_free, true);
const useBlend = { selectedOptions: {}, restrictions: { gluten_free: true } };
assert.equal(recipeCompatibility(stew, useBlend).gluten_free, true);
assert.deepEqual(useBlend.selectedOptions, {}, 'reading a label must not select ingredients');
assert.equal(recipeCompatibility({ ingredients: {} }).gluten_free, false);
assert.equal(recipePossibleCompatibility({}).gluten_free, false);
const unknown = { options: [{ display: 'uncatalogued' }] };
assert.equal(recipePossibleCompatibility({ ...stew.ingredients, unknown }).gluten_free, false);
assert.equal(recipeCompatibility({ ingredients: { unknown } }).egg_free, false);
assert.equal(categoryLabel('Dairy-Free Option'), 'Dairy-free with a swap');
assert.equal(recipeFiling({ categories: ['Gluten-Free', 'Mains', 'Dairy-Free Option'], family: 'Mum' }), 'Mains · Mum');

const sample = recipes[0];
for (const envelope of [
  sample,
  { recipe: sample },
  { payload: sample },
  { payload: { title: sample.title, payload: sample } },
  { recipe: { payload: sample } },
]) {
  assert.equal(normalizeRecipeEntry(envelope).id, sample.id, 'supported inbox envelope changed recipe identity');
}

assert.equal(normalizeTitleKey("Lorene's Vegetable Soup"), 'lorene-s-vegetable-soup');
assert.deepEqual(splitRecipeTitle('Blintzes (Aubrey)'), { title: 'Blintzes', name: 'Aubrey' });
assert.deepEqual(getRecipeTitleParts({ title: 'Soup', byline: 'Nana' }), {
  title: 'Soup',
  name: 'Nana',
});

console.log(`Recipe model contract passed for ${recipes.length} built recipes.`);
