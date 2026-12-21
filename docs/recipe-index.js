import { renderDietaryLabels, renderDietaryMarkers } from './features/dietary.js';
import { buildRecipeLink, getRecipeTitleParts } from './recipe-model.js';

// Both links and plan summaries use the same index entry. The caller owns
// navigation, add/remove actions, and any extra status (e.g. shared ingredients).
export function recipeRowParts(recipe, state, { compact = false } = {}) {
  const title = document.createElement('span');
  title.className = 'recipe-row-title';
  const parts = getRecipeTitleParts(recipe);
  const text = document.createElement('span');
  text.className = 'recipe-row-title-text';
  text.textContent = parts.title;
  title.append(text);
  if (parts.name) {
    const name = document.createElement('span');
    name.className = 'recipe-row-title-name';
    name.textContent = ' — ' + parts.name;
    title.append(name);
  }

  const labels = document.createElement('span');
  labels.className = compact ? 'dietary-markers' : 'dietary-labels';
  if (compact) renderDietaryMarkers(labels, recipe);
  else renderDietaryLabels(labels, recipe, state);
  const description = document.createElement('span');
  description.className = 'recipe-row-description';
  description.append(title, labels);
  return { description, labels };
}

export function recipeRow(recipe, options) {
  const row = document.createElement('li');
  row.className = 'recipe-row';
  const link = document.createElement('a');
  link.className = 'recipe-row-link';
  link.href = buildRecipeLink(recipe.id);
  const { description, labels } = recipeRowParts(recipe, undefined, options);
  link.append(description);
  row.append(link);
  return { row, link, labels };
}
