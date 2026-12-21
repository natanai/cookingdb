import {
  DIETARY_OPTIONS,
  hasNonCompliantAlternative,
  recipeCompatibility,
  recipeDefaultCompatibility,
} from '../recipe-utils.js';

// Summaries use the small index. Open recipes and meal plans describe the
// current ingredients, even when someone picked a substitute by hand.
export function renderDietaryLabels(container, recipe, state) {
  const current = state ? recipeCompatibility(recipe, state) : recipe.compatibility_default;
  const ready = [];
  const swaps = [];
  for (const { key, name } of DIETARY_OPTIONS) {
    if (current?.[key]) ready.push(name);
    else if (current?.[key] === false && recipe.compatibility_possible?.[key]) swaps.push(name);
  }

  const lines = [];
  if (ready.length) {
    const line = document.createElement('span');
    line.textContent = ready.join(' · ');
    lines.push(line);
  }
  if (swaps.length) {
    const line = document.createElement('span');
    const note = document.createElement('em');
    if (swaps.length === 1) {
      note.textContent = 'with a swap';
      line.append(swaps[0], ' ', note);
    } else {
      note.textContent = 'With swaps';
      line.className = 'dietary-swaps';
      const names = document.createElement('span');
      names.textContent = swaps.join(' · ');
      line.append(note, names);
    }
    lines.push(line);
  }
  container.replaceChildren(...lines);
}

export function dietaryAdjustments(recipe, { manualSwaps = false } = {}) {
  const defaults = recipe.compatibility_default || recipeDefaultCompatibility(recipe);
  return DIETARY_OPTIONS.filter(({ key }) =>
    recipe.compatibility_possible?.[key] && (!defaults[key] || (manualSwaps && hasNonCompliantAlternative(recipe, key)))
  );
}

export function renderDietaryControls(container, options, restrictions, onChange) {
  container.replaceChildren();
  for (const { key, name } of options) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = key;
    input.checked = !!restrictions[key];
    input.addEventListener('change', () => {
      restrictions[key] = input.checked;
      onChange(key, input.checked);
    });
    label.append(input, name);
    container.append(label);
  }
}
