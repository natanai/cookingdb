import { renderDietaryLabels } from './dietary.js';
import { recipeFiling, formatRecipeYield, getRecipeTitleParts } from '../recipe-model.js';
import { renderIngredientLines, renderStepLines, groupLinesBySection, recipeDefaultCompatibility } from '../recipe-utils.js';

export function renderPreview(recipe) {
  const titleEl = document.getElementById('preview-recipe-title');
  const noteSection = document.getElementById('preview-recipe-note');
  const notesEl = document.getElementById('preview-notes');
  const labels = document.getElementById('preview-dietary-labels');
  document.getElementById('preview-category').textContent = recipeFiling(recipe);
  const batchMultiplierEl = document.getElementById('preview-batch-multiplier');
  const ingredientsEl = document.getElementById('preview-ingredients');
  const stepsEl = document.getElementById('preview-steps');

  const defaultCompatibility = recipeDefaultCompatibility(recipe);
  const compatibilityPossible = recipe.compatibility_possible || {};

  const { title, name } = getRecipeTitleParts(recipe);
  if (titleEl) titleEl.textContent = name ? title + ' — ' + name : title || 'Recipe title';

  const noteText = (recipe.notes || '').trim();
  if (noteSection) {
    if (noteText) {
      noteSection.hidden = false;
      if (notesEl) notesEl.textContent = noteText;
    } else {
      noteSection.hidden = true;
      if (notesEl) notesEl.textContent = '';
    }
  }

  if (batchMultiplierEl) {
    const multiplier = Number(recipe.default_base) || 1;
    batchMultiplierEl.textContent = multiplier === 1 ? '' : '× ' + multiplier;
    document.getElementById('preview-yield').textContent = formatRecipeYield(recipe, multiplier);
  }

  const state = {
    multiplier: recipe.default_base || 1,
    panMultiplier: 1,
    selectedOptions: {},
    restrictions: {
      gluten_free: compatibilityPossible.gluten_free ? defaultCompatibility.gluten_free : false,
      egg_free: compatibilityPossible.egg_free ? defaultCompatibility.egg_free : false,
      dairy_free: compatibilityPossible.dairy_free ? defaultCompatibility.dairy_free : false,
    },
  };

  renderDietaryLabels(labels, recipe, state);
  const ingredientLines = renderIngredientLines(recipe, state);
  const ingredientSections = groupLinesBySection(ingredientLines, recipe.ingredient_sections || []);
  renderPreviewLines(ingredientsEl, ingredientSections, { showAlternatives: true });

  const steps = renderStepLines(recipe, state);
  const stepSections = groupLinesBySection(steps, recipe.step_sections || []);
  renderPreviewLines(stepsEl, stepSections, { allowHtml: true });
}

function renderPreviewLines(container, sections, options = {}) {
  if (!container) return;
  const { showAlternatives = false, allowHtml = false } = options;

  container.innerHTML = '';

  if (!sections.length) {
    const placeholder = document.createElement('li');
    placeholder.className = 'section-header';
    placeholder.textContent = 'Details will appear here.';
    container.appendChild(placeholder);
    return;
  }

  sections.forEach((section) => {
    if (section.section) {
      const header = document.createElement('li');
      header.className = 'section-header';
      header.textContent = section.section;
      container.appendChild(header);
    }

    section.lines.forEach((line) => {
      const li = document.createElement('li');
      if (allowHtml) {
        li.innerHTML = `<span class="step-text">${line.text}</span>`;
      } else {
        li.textContent = line.text;
      }
      if (showAlternatives && line.alternatives.length) {
        const span = document.createElement('span');
        span.className = 'ingredient-alternatives';
        span.textContent = ` (or ${line.alternatives.join(' / ')})`;
        li.appendChild(span);
      }
      container.appendChild(li);
    });
  });
}

