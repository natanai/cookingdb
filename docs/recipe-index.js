import { buildRecipeLink, DIETARY_BADGES, getRecipeTitleParts } from './recipe-model.js';

// Both links and plan summaries use the same index entry. The caller owns
// navigation, add/remove actions, and any extra status (e.g. shared ingredients).
export function recipeRowParts(recipe) {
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

  const flags = document.createElement('span');
  flags.className = 'recipe-row-flags';
  for (const { key, short, name } of DIETARY_BADGES) {
    if (!recipe.compatibility_possible?.[key]) continue;
    const flag = document.createElement('span');
    flag.className = 'recipe-flag';
    flag.textContent = short;
    flag.title = name;
    flag.setAttribute('aria-label', name);
    flags.append(flag);
  }
  return { title, flags };
}

export function recipeRow(recipe) {
  const row = document.createElement('li');
  row.className = 'recipe-row';
  const link = document.createElement('a');
  link.className = 'recipe-row-link';
  link.href = buildRecipeLink(recipe.id);
  const { title, flags } = recipeRowParts(recipe);
  link.append(title, flags);
  row.append(link);
  return { row, link, flags };
}
