import { recipeRow, recipeRowParts } from './recipe-index.js';
import { mountNutritionFields, renderNutritionTable } from './features/nutrition-fields.js';
import { siteBehavior } from './site-behavior.js';
import {
  renderIngredientLines,
  renderStepLines,
  formatAmountForDisplay,
  formatUnitLabel,
  pluralize,
  groupLinesBySection,
  convertUnitAmount,
  recipeDefaultCompatibility,
} from './recipe-utils.js';
import {
  DIETARY_BADGES,
  formatKcal,
  formatNumber,
  getRecipeTitleParts,
} from './recipe-model.js';
import { loadRecipeCollection } from './recipe-repository.js';
import {
  computeBatchTotals,
  dataLoadState,
  deriveDailyTargets,
  loadIngredientPortions,
  loadIngredientUnitFactors,
  loadNutritionCoverage,
  loadNutritionGuidelines,
  loadNutritionPolicy,
  loadNutritionSettings,
  scaleNutritionTotals,
  suggestServings,
} from './nutrition-engine.js';

function formatPercentDV(value, total) {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return '—';
  return `${Math.round((value / total) * 100)}% DV`;
}

const state = {
  recipes: [],
  recipeIndex: new Map(),
  selections: new Map(),
  nutritionPolicy: null,
  nutritionGuidelines: null,
  nutritionSettings: null,
  ingredientPortions: null,
  ingredientUnitFactors: null,
  nutritionCoverage: null,
  plan: {
    weeks: 1,
    useCustom: false,
    days: 7,
    mealsPerDay: 3,
  },
};

const DEFAULT_MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'];

function getMealTypes() {
  const mealTypes = Object.keys(state.nutritionPolicy?.meal_fractions_default || {});
  return mealTypes.length ? mealTypes : DEFAULT_MEAL_TYPES;
}

async function loadRecipes() {
  return loadRecipeCollection({ label: 'Meal prep recipes' });
}

function recipeMatchesQuery(recipe, query) {
  if (!query) return true;
  const ingredientText = Object.values(recipe.ingredients || {})
    .flatMap((tokenData) => tokenData?.options || [])
    .map((opt) => [opt.display, opt.ingredient_id].filter(Boolean).join(' '))
    .join(' ');
  const haystack = [recipe.title, recipe.byline, ...(recipe.categories || []), recipe.family, ingredientText]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

function buildIngredientKey(value) {
  const key = String(value || '').trim().toLowerCase();
  return key || null;
}

function collectRecipeIngredientKeys(recipe) {
  const keys = new Set();
  Object.values(recipe.ingredients || {}).forEach((tokenData) => {
    (tokenData?.options || []).forEach((option) => {
      const key = buildIngredientKey(option?.ingredient_id || option?.display || option?.token);
      if (key) keys.add(key);
    });
  });
  return keys;
}

function collectSelectedIngredientKeys() {
  const keys = new Set();
  state.selections.forEach((selection) => {
    const recipeState = selection.state;
    const recipeId = selection.recipe?.id;
    recipeState.multiplier = selection.batchSize;
    recipeState.restrictions = selection.restrictions;
    const lines = renderIngredientLines(selection.recipe, recipeState);
    lines.forEach((line) => {
      line.entries.forEach((entry) => {
        const key = buildIngredientKey(entry.option?.ingredient_id || entry.option?.display || entry.text);
        if (key) keys.add(key);
      });
    });
  });
  return keys;
}

function recipeSharesIngredients(recipe, selectedIngredients) {
  if (!selectedIngredients.size) return false;
  const keys = collectRecipeIngredientKeys(recipe);
  for (const key of keys) {
    if (selectedIngredients.has(key)) return true;
  }
  return false;
}

function totalMealsNeeded() {
  if (state.plan.useCustom) {
    return Math.max(0, Math.round(state.plan.days * state.plan.mealsPerDay));
  }
  return Math.max(0, Math.round(state.plan.weeks * 7 * 3));
}

function totalMealsPlanned() {
  let total = 0;
  state.selections.forEach((selection) => {
    total += Number(selection.totalServings) || 0;
  });
  return total;
}

function updatePlanSummary() {
  const needed = totalMealsNeeded();
  const planned = totalMealsPlanned();
  const remaining = needed - planned;

  const neededEl = document.getElementById('meals-needed');
  const plannedEl = document.getElementById('meals-planned');
  const remainingEl = document.getElementById('meals-remaining');
  const progress = document.getElementById('planner-progress');
  const progressFill = document.getElementById('planner-progress-fill');

  neededEl.textContent = needed.toLocaleString();
  plannedEl.textContent = planned.toLocaleString();

  if (remaining >= 0) {
    remainingEl.textContent = remaining.toLocaleString();
    remainingEl.classList.remove('is-over');
  } else {
    remainingEl.textContent = `+${Math.abs(remaining).toLocaleString()}`;
    remainingEl.classList.add('is-over');
  }

  const boundedPlanned = Math.min(Math.max(planned, 0), Math.max(needed, 1));
  const progressPercent = needed > 0 ? Math.min(100, (boundedPlanned / needed) * 100) : 0;
  if (progressFill) progressFill.style.width = `${progressPercent}%`;
  if (progress) {
    progress.setAttribute('aria-valuemax', String(Math.max(needed, 1)));
    progress.setAttribute('aria-valuenow', String(Math.min(Math.max(planned, 0), Math.max(needed, 1))));
  }
}

function updateMealLabels() {
  const mealsPerDayLabel = document.getElementById('meals-per-day-label');
  if (!mealsPerDayLabel) return;
  mealsPerDayLabel.textContent = state.plan.useCustom
    ? state.plan.mealsPerDay
    : 3;
}

function updateIngredientsSummary() {
  const container = document.getElementById('ingredients-summary');
  const section = document.getElementById('planner-ingredients-section');
  container.innerHTML = '';

  if (section) section.hidden = state.selections.size === 0;

  if (state.selections.size === 0) {
    const empty = document.createElement('li');
    empty.className = 'planner-empty';
    empty.textContent = 'Select recipes to see your grocery list.';
    container.appendChild(empty);
    return;
  }

  const combined = new Map();
  const extras = new Map();

  state.selections.forEach((selection) => {
    const recipeState = selection.state;
    const recipeId = selection.recipe?.id;
    recipeState.multiplier = selection.batchSize;
    recipeState.restrictions = selection.restrictions;
    const lines = renderIngredientLines(selection.recipe, recipeState);

    lines.forEach((line) => {
      line.entries.forEach((entry) => {
        const display = entry.option?.display || entry.text;
        const ingredientId = entry.option?.ingredient_id || display;
        const baseAmount = entry.display?.baseAmount;
        const baseUnit = entry.display?.baseUnit || 'count';

        if (baseAmount === null || baseAmount === undefined) {
          const key = entry.text.trim();
          if (!key) return;
          extras.set(key, (extras.get(key) || 0) + 1);
          return;
        }

        const ingredientKey = String(ingredientId).toLowerCase();
        let targetKey = `${ingredientKey}::${baseUnit}`;
        if (!combined.has(targetKey)) {
          const existing = [...combined.values()].find((item) => item.ingredientKey === ingredientKey);
          if (existing && existing.unit && baseUnit) {
            const conversion = convertUnitAmount(baseAmount, baseUnit, existing.unit);
            if (conversion) {
              existing.amount += conversion.amount;
              if (recipeId) existing.recipeIds.add(recipeId);
              return;
            }
          }
          combined.set(targetKey, {
            ingredientId,
            ingredientKey,
            display,
            unit: baseUnit,
            amount: 0,
            recipeIds: new Set(recipeId ? [recipeId] : []),
          });
        }
        combined.get(targetKey).amount += baseAmount;
        if (recipeId) combined.get(targetKey).recipeIds.add(recipeId);
      });
    });
  });

  const sorted = [...combined.values()].sort((a, b) => a.display.localeCompare(b.display));
  sorted.forEach((entry) => {
    const li = document.createElement('li');
    const amountStr = formatAmountForDisplay(entry.amount);
    const unitLabel = entry.unit ? ` ${formatUnitLabel(entry.unit, entry.amount)}` : '';
    const displayName = pluralize(entry.display, entry.amount, entry.unit || 'count');
    const main = document.createElement('span');
    main.textContent = `${amountStr}${unitLabel} ${displayName}`.trim();
    li.appendChild(main);
    const recipeCount = entry.recipeIds?.size || 0;
    if (recipeCount > 1) {
      const note = document.createElement('span');
      note.className = 'ingredients-note';
      note.textContent = `combined total — used in ${recipeCount} recipes`;
      li.appendChild(note);
    }
    container.appendChild(li);
  });

  if (extras.size) {
    const divider = document.createElement('li');
    divider.className = 'ingredients-divider';
    divider.textContent = 'Additional items:';
    container.appendChild(divider);

    [...extras.keys()].sort().forEach((item) => {
      const li = document.createElement('li');
      li.textContent = item;
      container.appendChild(li);
    });
  }
}

function computeSelectionNutrition(selection) {
  if (!state.nutritionPolicy || !state.nutritionSettings || !state.nutritionGuidelines) return null;
  const recipeState = selection.state;
  recipeState.multiplier = selection.batchSize;
  recipeState.restrictions = selection.restrictions;
  recipeState.ingredientPortions = state.ingredientPortions;
  recipeState.ingredientUnitFactors = state.ingredientUnitFactors;
  const totals = computeBatchTotals(selection.recipe, recipeState);
  if (!totals.complete) {
    return { totals, estimate: null, perServing: null };
  }
  const estimate = suggestServings(totals, state.nutritionSettings, state.nutritionGuidelines);
  // computeBatchTotals already includes the selected multiplier.
  const totalServings = Number(selection.totalServings);
  const perServing = Number.isFinite(totalServings) && totalServings > 0
    ? scaleNutritionTotals(totals, 1 / totalServings)
    : estimate?.perServing || null;
  return { totals, estimate, perServing };
}

function updateNutritionSummary() {
  const list = document.getElementById('planner-nutrition-metrics');
  if (!list || !state.nutritionPolicy || !state.nutritionSettings) return;
  list.innerHTML = '';

  const dailyTargets = deriveDailyTargets(state.nutritionSettings, state.nutritionPolicy);
  const totals = {
    kcal: 0,
    sodium_mg: 0,
    sat_fat_g: 0,
    sugars_g: 0,
    fiber_g: 0,
  };

  state.selections.forEach((selection) => {
    if (!selection.nutrition?.totals) return;
    totals.kcal += selection.nutrition.totals.kcal;
    totals.sodium_mg += selection.nutrition.totals.sodium_mg;
    totals.sat_fat_g += selection.nutrition.totals.sat_fat_g;
    totals.sugars_g += selection.nutrition.totals.sugars_g;
    totals.fiber_g += selection.nutrition.totals.fiber_g;
  });

  const rows = [
    ['Calories', `${formatKcal(totals.kcal)} kcal`, `Target ${formatKcal(dailyTargets.kcal)} kcal`],
    [
      'Sodium',
      `${formatNumber(totals.sodium_mg, { maximumFractionDigits: 0 })} mg`,
      `≤ ${formatNumber(dailyTargets.sodium_mg, { maximumFractionDigits: 0 })} mg (${formatPercentDV(totals.sodium_mg, dailyTargets.sodium_mg)})`,
    ],
    [
      'Sat fat',
      `${formatNumber(totals.sat_fat_g)} g`,
      `≤ ${formatNumber(dailyTargets.sat_fat_g)} g (${formatPercentDV(totals.sat_fat_g, dailyTargets.sat_fat_g)})`,
    ],
    ['Sugars', `${formatNumber(totals.sugars_g)} g`, `≤ ${formatNumber(dailyTargets.added_sugar_g)} g`],
    ['Fiber', `${formatNumber(totals.fiber_g)} g`, `≥ ${formatNumber(dailyTargets.fiber_g)} g`],
  ];

  rows.forEach(([label, value, target]) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${label}</span><strong>${value}</strong><em>${target}</em>`;
    list.appendChild(li);
  });
}

function setupNutritionSettings() {
  mountNutritionFields(document.getElementById('planner-fields'), 'planner',
    state.nutritionSettings, state.nutritionPolicy, () => {
      renderSelections();
      updateNutritionSummary();
    });
}

function renderRecipeList() {
  const list = document.getElementById('planner-recipe-list');
  const query = document.getElementById('planner-search')?.value.trim().toLowerCase() || '';
  const selectedIngredients = collectSelectedIngredientKeys();

  list.innerHTML = '';

  const available = state.recipes
    .filter((recipe) => recipe.has_details)
    .filter((recipe) => recipeMatchesQuery(recipe, query))
    .sort((a, b) => {
      const aTitle = getRecipeTitleParts(a).title;
      const bTitle = getRecipeTitleParts(b).title;
      return aTitle.localeCompare(bTitle, undefined, { sensitivity: 'base' });
    });

  if (available.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'planner-empty';
    empty.textContent = 'No recipes match that search.';
    list.appendChild(empty);
    return;
  }

  available.forEach((recipe) => {
    const { row: li, flags: flagContainer } = recipeRow(recipe);
    li.classList.add('planner-recipe-row');
    const alreadySelected = state.selections.has(recipe.id);
    const sharesIngredients = !alreadySelected && recipeSharesIngredients(recipe, selectedIngredients);
    if (sharesIngredients) {
      li.classList.add('is-shared-ingredient');
      const sharedBadge = document.createElement('span');
      sharedBadge.className = 'recipe-flag planner-ingredient-flag';
      sharedBadge.textContent = 'Shared';
      sharedBadge.title = 'Shares ingredients with your selected recipes';
      sharedBadge.setAttribute('aria-label', sharedBadge.title);
      flagContainer.prepend(sharedBadge);
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'planner-add-button';
    button.textContent = alreadySelected ? '✓' : '+';
    button.disabled = alreadySelected;
    button.setAttribute(
      'aria-label',
      alreadySelected ? `${recipe.title} is already in your plan` : `Add ${recipe.title} to your plan`
    );
    button.title = alreadySelected ? 'Already added' : 'Add to plan';
    if (!alreadySelected) {
      button.addEventListener('click', () => {
        addRecipeSelection(recipe);
      });
    }

    li.appendChild(button);
    list.appendChild(li);
  });
}

function addRecipeSelection(recipe) {
  if (state.selections.has(recipe.id)) return;
  const servingsFromRecipe = Number(recipe.servings_per_batch);
  const servingsFromEstimate = Number(recipe.nutrition_estimate?.servings_estimate);
  const servingsPerBatch =
    (Number.isFinite(servingsFromRecipe) && servingsFromRecipe > 0 ? servingsFromRecipe : null) ||
    (Number.isFinite(servingsFromEstimate) && servingsFromEstimate > 0 ? servingsFromEstimate : null) ||
    4;
  const nutritionDefaults = state.nutritionPolicy && state.nutritionSettings && state.nutritionGuidelines
    ? (() => {
        const recipeState = {
          multiplier: 1,
          panMultiplier: 1,
          restrictions: recipe.compatibility_default || recipeDefaultCompatibility(recipe),
          selectedOptions: {},
          unitSelections: {},
          ingredientPortions: state.ingredientPortions,
          ingredientUnitFactors: state.ingredientUnitFactors,
          recipeIndex: state.recipeIndex,
        };
        const totals = computeBatchTotals(recipe, recipeState);
        if (!totals.complete) return null;
        return suggestServings(totals, state.nutritionSettings, state.nutritionGuidelines);
      })()
    : null;
  const defaultServingsPerBatch = nutritionDefaults?.suggested_servings || servingsPerBatch;
  const batchSize = 1;
  const defaultCompatibility = recipe.compatibility_default || recipeDefaultCompatibility(recipe);
  const selection = {
    recipe,
    batchSize,
    servingsPerBatch: defaultServingsPerBatch,
    totalServings: batchSize * defaultServingsPerBatch,
    nutrition: null,
    mealType: getMealTypes()[0] || DEFAULT_MEAL_TYPES[0],
    defaultCompatibility,
    restrictions: { ...defaultCompatibility },
    state: {
      multiplier: batchSize,
      panMultiplier: 1,
      restrictions: { ...defaultCompatibility },
      selectedOptions: {},
      unitSelections: {},
      ingredientUnitFactors: state.ingredientUnitFactors,
      recipeIndex: state.recipeIndex,
    },
  };
  state.selections.set(recipe.id, selection);
  renderSelections();
  renderRecipeList();
  updatePlanSummary();
  updateIngredientsSummary();
  updateNutritionSummary();
}

function removeRecipeSelection(recipeId) {
  state.selections.delete(recipeId);
  renderSelections();
  renderRecipeList();
  updatePlanSummary();
  updateIngredientsSummary();
  updateNutritionSummary();
}

function renderSelections() {
  const container = document.getElementById('selected-recipes');
  const section = document.getElementById('planner-selected-section');
  const startHint = document.getElementById('planner-start-hint');
  container.innerHTML = '';

  if (section) section.hidden = state.selections.size === 0;
  if (startHint) startHint.hidden = state.selections.size > 0;

  if (state.selections.size === 0) {
    const empty = document.createElement('li');
    empty.className = 'planner-empty-card';
    empty.textContent = 'No recipes selected yet. Add recipes from the list to start planning.';
    container.appendChild(empty);
    updateNutritionSummary();
    return;
  }

  state.selections.forEach((selection) => {
    const row = document.createElement('li');
    row.className = 'planner-selected-row';

    const details = document.createElement('details');
    details.className = 'planner-selected-details';

    const header = document.createElement('summary');
    header.className = 'recipe-row-link planner-selected-summary';

    const { title, flags: flagContainer } = recipeRowParts(selection.recipe);
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'icon-button remove-button';
    removeBtn.textContent = '✕';
    removeBtn.setAttribute('aria-label', `Remove ${selection.recipe.title}`);
    removeBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      removeRecipeSelection(selection.recipe.id);
    });

    const actionWrap = document.createElement('span');
    actionWrap.className = 'planner-selected-actions';
    actionWrap.appendChild(flagContainer);
    actionWrap.appendChild(removeBtn);

    header.appendChild(title);
    header.appendChild(actionWrap);

    const body = document.createElement('div');
    body.className = 'planner-selected-body';

    if (selection.recipe.byline) {
      const byline = document.createElement('p');
      byline.className = 'planner-selected-byline';
      byline.textContent = selection.recipe.byline;
      body.appendChild(byline);
    }

    const mealTypeLabel = document.createElement('label');
    mealTypeLabel.className = 'nutrition-field nutrition-field-inline';
    mealTypeLabel.textContent = 'Meal type';
    const mealTypeSelect = document.createElement('select');
    const mealTypes = getMealTypes();
    mealTypes.forEach((mealType) => {
      const option = document.createElement('option');
      option.value = mealType;
      option.textContent = mealType.charAt(0).toUpperCase() + mealType.slice(1);
      mealTypeSelect.appendChild(option);
    });
    const selectedMealType = mealTypes.includes(selection.mealType) ? selection.mealType : mealTypes[0];
    selection.mealType = selectedMealType;
    mealTypeSelect.value = selectedMealType;
    mealTypeSelect.addEventListener('change', () => {
      selection.mealType = mealTypeSelect.value;
      updatePlanSummary();
      updateNutritionSummary();
    });
    mealTypeLabel.appendChild(mealTypeSelect);

    const controls = document.createElement('div');
    controls.className = 'planner-selected-controls';

    const batchLabel = document.createElement('label');
    batchLabel.className = 'planner-field';
    batchLabel.textContent = 'Batch size';
    const batchInput = document.createElement('input');
    batchInput.type = 'number';
    batchInput.min = '0.25';
    batchInput.step = '0.25';
    batchInput.value = selection.batchSize;
    batchLabel.appendChild(batchInput);

    const servingsPerBatchLabel = document.createElement('label');
    servingsPerBatchLabel.className = 'planner-field';
    servingsPerBatchLabel.textContent = 'Servings per batch';
    const servingsPerBatchInput = document.createElement('input');
    servingsPerBatchInput.type = 'number';
    servingsPerBatchInput.min = '1';
    servingsPerBatchInput.step = '0.5';
    servingsPerBatchInput.value = selection.servingsPerBatch;
    servingsPerBatchLabel.appendChild(servingsPerBatchInput);

    const servingsLabel = document.createElement('label');
    servingsLabel.className = 'planner-field';
    servingsLabel.textContent = 'Total servings';
    const servingsInput = document.createElement('input');
    servingsInput.type = 'number';
    servingsInput.min = '0.25';
    servingsInput.step = '0.25';
    servingsInput.value = selection.totalServings;
    servingsLabel.appendChild(servingsInput);

    batchInput.addEventListener('input', () => {
      const value = Number(batchInput.value) || selection.servingsPerBatch;
      selection.batchSize = Math.max(0.25, value);
      selection.totalServings = selection.batchSize * selection.servingsPerBatch;
      servingsInput.value = selection.totalServings.toFixed(2).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
      updatePlanSummary();
      updateIngredientsSummary();
      updateNutritionDisplay();
    });

    servingsPerBatchInput.addEventListener('input', () => {
      const value = Number(servingsPerBatchInput.value) || selection.servingsPerBatch;
      selection.servingsPerBatch = Math.max(0.25, value);
      selection.totalServings = selection.batchSize * selection.servingsPerBatch;
      servingsInput.value = selection.totalServings.toFixed(2).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
      updatePlanSummary();
      updateIngredientsSummary();
      updateNutritionDisplay();
    });

    servingsInput.addEventListener('input', () => {
      const value = Number(servingsInput.value) || selection.servingsPerBatch;
      selection.totalServings = Math.max(0.25, value);
      selection.batchSize = selection.servingsPerBatch ? selection.totalServings / selection.servingsPerBatch : 1;
      batchInput.value = selection.batchSize.toFixed(2).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
      updatePlanSummary();
      updateIngredientsSummary();
      updateNutritionDisplay();
    });

    controls.appendChild(mealTypeLabel);
    controls.appendChild(batchLabel);
    controls.appendChild(servingsPerBatchLabel);
    controls.appendChild(servingsLabel);

    const nutritionBlock = document.createElement('div');
    nutritionBlock.className = 'planner-nutrition-block';

    const nutritionWarning = document.createElement('p');
    nutritionWarning.className = 'planner-note planner-nutrition-warning';

    const estimateLine = document.createElement('p');
    estimateLine.className = 'planner-note';

    const metrics = document.createElement('table');
    metrics.className = 'nutrition-table';
    metrics.setAttribute('aria-label', 'Nutrition for ' + selection.recipe.title);

    const updateNutritionDisplay = () => {
      selection.nutrition = computeSelectionNutrition(selection);
      const nutrition = selection.nutrition;
      if (!nutrition || !nutrition.totals?.complete) {
        const coverage = nutrition?.totals?.coverage?.total
          ? Math.round((nutrition.totals.coverage.covered / nutrition.totals.coverage.total) * 100)
          : 0;
        const missingSummary = (nutrition?.totals?.missing_details || [])
          .map((entry) => `${entry.ingredient_id}${entry.unit ? ` (${entry.unit})` : ''}`)
          .filter(Boolean);
        const uniqueMissing = [...new Set(missingSummary)];
        nutritionWarning.textContent =
          `Nutrition incomplete: ${nutrition?.totals?.coverage?.covered || 0}/${nutrition?.totals?.coverage?.total || 0} ingredients (${coverage}%) have nutrition data.` +
          (uniqueMissing.length ? ` Missing: ${uniqueMissing.join(', ')}.` : '');
        nutritionWarning.style.display = '';
        estimateLine.textContent = 'Nutrition estimate unavailable for this recipe.';
        renderNutritionTable(metrics, null);
        updateNutritionSummary();
        return;
      }

      nutritionWarning.style.display = 'none';
      estimateLine.textContent = `Suggested servings for this quantity: ${nutrition.estimate.suggested_servings}`;
      renderNutritionTable(metrics, nutrition.perServing, nutrition.totals);
      updateNutritionSummary();
    };

    const dietary = document.createElement('div');
    dietary.className = 'planner-dietary';
    const dietaryLabel = document.createElement('p');
    dietaryLabel.className = 'planner-note';
    dietaryLabel.textContent = 'Dietary adjustments';
    dietary.appendChild(dietaryLabel);

    const defaultCompatibility = selection.defaultCompatibility || {};
    const defaultNotes = DIETARY_BADGES.filter((tag) => defaultCompatibility[tag.key]);
    if (defaultNotes.length) {
      const note = document.createElement('p');
      note.className = 'planner-note';
      note.textContent = defaultNotes
        .map((tag) => tag.name)
        .join(' • ');
      note.textContent = 'By default: ' + note.textContent;
      dietary.appendChild(note);
    }

    const dietaryOptions = document.createElement('div');
    dietaryOptions.className = 'planner-dietary-options';

    DIETARY_BADGES.forEach((tag) => {
      const label = document.createElement('label');
      label.className = 'planner-dietary-pill';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = selection.restrictions[tag.key];
      const compatibility = selection.recipe.compatibility_possible?.[tag.key];
      if (compatibility === false) {
        input.disabled = true;
        label.classList.add('is-disabled');
        label.title = 'No alternative available for this restriction.';
      }
      input.addEventListener('change', () => {
        selection.restrictions[tag.key] = input.checked;
        selection.state.restrictions = selection.restrictions;
        selection.state.selectedOptions = {};
        updateIngredientsSummary();
        renderRecipeList();
        updateNutritionDisplay();
      });
      label.appendChild(input);
      const span = document.createElement('span');
      span.textContent = tag.short;
      label.appendChild(span);
      dietaryOptions.appendChild(label);
    });

    dietary.appendChild(dietaryOptions);

    nutritionBlock.appendChild(nutritionWarning);
    nutritionBlock.appendChild(estimateLine);
    nutritionBlock.appendChild(metrics);

    updateNutritionDisplay();

    body.appendChild(controls);
    body.appendChild(dietary);
    body.appendChild(nutritionBlock);

    details.appendChild(header);
    details.appendChild(body);
    row.appendChild(details);
    container.appendChild(row);
  });
}

function updateCustomFieldsVisibility() {
  const fields = document.getElementById('custom-fields');
  if (fields) {
    fields.hidden = !state.plan.useCustom;
  }
}

function setupPlanControls() {
  const weeksInput = document.getElementById('weeks-input');
  const daysInput = document.getElementById('days-input');
  const mealsInput = document.getElementById('meals-per-day-input');
  const toggle = document.getElementById('customize-toggle');

  weeksInput.addEventListener('input', () => {
    state.plan.weeks = Math.max(1, Number(weeksInput.value) || 1);
    weeksInput.value = state.plan.weeks;
    if (!state.plan.useCustom) {
      state.plan.days = state.plan.weeks * 7;
      daysInput.value = state.plan.days;
    }
    updatePlanSummary();
  });

  daysInput.addEventListener('input', () => {
    state.plan.days = Math.max(1, Number(daysInput.value) || state.plan.days);
    daysInput.value = state.plan.days;
    updatePlanSummary();
  });

  mealsInput.addEventListener('input', () => {
    state.plan.mealsPerDay = Math.max(1, Number(mealsInput.value) || state.plan.mealsPerDay);
    mealsInput.value = state.plan.mealsPerDay;
    updateMealLabels();
    updatePlanSummary();
  });

  toggle.addEventListener('change', () => {
    state.plan.useCustom = toggle.checked;
    updateMealLabels();
    updateCustomFieldsVisibility();
    updatePlanSummary();
  });
}

function setupSearch() {
  const input = document.getElementById('planner-search');
  input.addEventListener('input', () => {
    renderRecipeList();
  });
}

function buildIngredientListForPrint() {
  const combined = new Map();
  const extras = new Map();

  state.selections.forEach((selection) => {
    const recipeState = selection.state;
    const recipeId = selection.recipe?.id;
    recipeState.multiplier = selection.batchSize;
    recipeState.restrictions = selection.restrictions;
    const lines = renderIngredientLines(selection.recipe, recipeState);
    lines.forEach((line) => {
      line.entries.forEach((entry) => {
        const display = entry.option?.display || entry.text;
        const ingredientId = entry.option?.ingredient_id || display;
        const baseAmount = entry.display?.baseAmount;
        const baseUnit = entry.display?.baseUnit || 'count';

        if (baseAmount === null || baseAmount === undefined) {
          const key = entry.text.trim();
          if (!key) return;
          extras.set(key, (extras.get(key) || 0) + 1);
          return;
        }

        const ingredientKey = String(ingredientId).toLowerCase();
        let targetKey = `${ingredientKey}::${baseUnit}`;
        if (!combined.has(targetKey)) {
          const existing = [...combined.values()].find((item) => item.ingredientKey === ingredientKey);
          if (existing && existing.unit && baseUnit) {
            const conversion = convertUnitAmount(baseAmount, baseUnit, existing.unit);
            if (conversion) {
              existing.amount += conversion.amount;
              if (recipeId) existing.recipeIds.add(recipeId);
              return;
            }
          }
          combined.set(targetKey, {
            ingredientId,
            ingredientKey,
            display,
            unit: baseUnit,
            amount: 0,
            recipeIds: new Set(recipeId ? [recipeId] : []),
          });
        }
        combined.get(targetKey).amount += baseAmount;
        if (recipeId) combined.get(targetKey).recipeIds.add(recipeId);
      });
    });
  });

  const sorted = [...combined.values()].sort((a, b) => a.display.localeCompare(b.display));
  const lines = sorted.map((entry) => {
    const amountStr = formatAmountForDisplay(entry.amount);
    const unitLabel = entry.unit ? ` ${formatUnitLabel(entry.unit, entry.amount)}` : '';
    const displayName = pluralize(entry.display, entry.amount, entry.unit || 'count');
    const combinedNote = entry.recipeIds?.size > 1
      ? ` (combined total — used in ${entry.recipeIds.size} recipes)`
      : '';
    return `${amountStr}${unitLabel} ${displayName}${combinedNote}`.trim();
  });

  if (extras.size) {
    lines.push('');
    lines.push('Additional items:');
    [...extras.keys()].sort().forEach((item) => lines.push(`• ${item}`));
  }

  return lines.join('\n');
}

function buildRecipesForPrint() {
  const sections = [];

  state.selections.forEach((selection) => {
    const recipeState = selection.state;
    recipeState.multiplier = selection.batchSize;
    recipeState.restrictions = selection.restrictions;

    const ingredientLines = renderIngredientLines(selection.recipe, recipeState)
      .map((line) => ({ section: line.section || null, text: line.text }));
    const groupedIngredients = groupLinesBySection(
      ingredientLines,
      selection.recipe.ingredient_sections || []
    );

    const stepLines = renderStepLines(selection.recipe, recipeState);
    const groupedSteps = groupLinesBySection(
      stepLines,
      selection.recipe.step_sections || []
    );

    const servingsLine = `Batch size: ${selection.batchSize} • Servings: ${selection.totalServings}`;

    let ingredientsHtml = '';
    groupedIngredients.forEach((group) => {
      const heading = group.section ? `<h4>${group.section}</h4>` : '';
      const list = group.lines
        .map((line) => `<li>${line.text}</li>`)
        .join('');
      ingredientsHtml += `${heading}<ul>${list}</ul>`;
    });

    let stepsHtml = '';
    groupedSteps.forEach((group) => {
      const heading = group.section ? `<h4>${group.section}</h4>` : '';
      const list = group.lines
        .map((line) => `<li>${line.text}</li>`)
        .join('');
      stepsHtml += `${heading}<ol>${list}</ol>`;
    });

    sections.push(`
      <section>
        <h3>${selection.recipe.title}</h3>
        <p class="print-subtitle">${servingsLine}</p>
        <div class="print-block">
          <h4>Ingredients</h4>
          ${ingredientsHtml}
        </div>
        <div class="print-block">
          <h4>Steps</h4>
          ${stepsHtml}
        </div>
      </section>
    `);
  });

  return sections.join('');
}

function openPrintWindow(title, bodyHtml) {
  const win = window.open('', '_blank', 'width=960,height=720');
  if (!win) return;

  win.document.write(`
    <!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>${title}</title>
        <style>
          body { font: 12pt/1.35 Arial, Helvetica, sans-serif; color: #251c14; }
          h1, h3, h4 { font-family: "Courier New", Courier, monospace; break-after: avoid; }
          h1 { margin-top: 0; }
          h3 { margin-top: 2rem; }
          h4 { margin-top: 1.4rem; }
          ul, ol { margin: 0.4rem 0 0.8rem 1.2rem; }
          .print-subtitle { margin: 0.4rem 0 1rem; color: #5e5147; }
          .print-block { margin-bottom: 1rem; }
          pre { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
          li { break-inside: avoid; }
        </style>
      </head>
      <body>
        <h1>${title}</h1>
        ${bodyHtml}
      </body>
    </html>
  `);
  win.document.close();
  win.focus();
  win.print();
}

function setupPrintButtons() {
  const ingredientsBtn = document.getElementById('print-ingredients');
  const recipesBtn = document.getElementById('print-recipes');

  ingredientsBtn.addEventListener('click', () => {
    const content = buildIngredientListForPrint();
    if (!content.trim()) return;
    openPrintWindow('Meal prep ingredients', `<pre>${content}</pre>`);
  });

  recipesBtn.addEventListener('click', () => {
    if (state.selections.size === 0) return;
    const content = buildRecipesForPrint();
    openPrintWindow('Meal prep recipes', content);
  });
}

async function startPlanner() {
  const [
    recipesPayload,
    nutritionPolicy,
    nutritionGuidelines,
    ingredientPortions,
    ingredientUnitFactors,
    nutritionCoverage,
  ] = await Promise.all([
    loadRecipes(),
    loadNutritionPolicy(),
    loadNutritionGuidelines(),
    loadIngredientPortions(),
    loadIngredientUnitFactors(),
    loadNutritionCoverage(),
  ]);
  const { recipes, recipeIndex } = recipesPayload;
  state.recipes = recipes;
  state.recipeIndex = recipeIndex;
  state.nutritionPolicy = nutritionPolicy;
  state.nutritionGuidelines = nutritionGuidelines;
  state.nutritionSettings = loadNutritionSettings(nutritionPolicy);
  state.ingredientPortions = ingredientPortions;
  state.ingredientUnitFactors = ingredientUnitFactors;
  state.nutritionCoverage = nutritionCoverage;

  const nutritionBanner = document.getElementById('planner-nutrition-banner');
  if (nutritionBanner) {
    const warnings = [];
    if (
      dataLoadState(ingredientPortions) === 'failed' ||
      dataLoadState(ingredientUnitFactors) === 'failed'
    ) {
      warnings.push(
        'Kitchen count estimates and some unit conversions could not load. Refresh the page to retry.'
      );
    }
    if (
      [dataLoadState(nutritionPolicy), dataLoadState(nutritionGuidelines), dataLoadState(nutritionCoverage)]
        .some((value) => value === 'failed' || value === 'degraded')
    ) {
      warnings.push(
        'Some nutrition reference data could not load, so nutrition estimates may use fallback defaults.'
      );
    }
    if (nutritionCoverage?.missing_count) {
      warnings.push(
        `Nutrition data is still filling in (${nutritionCoverage.missing_count} missing unit matches). Totals are estimates until coverage is complete.`
      );
    }
    nutritionBanner.textContent = warnings.join(' ');
    nutritionBanner.hidden = warnings.length === 0;
  }

  setupPlanControls();
  setupSearch();
  setupPrintButtons();
  setupNutritionSettings();
  updateCustomFieldsVisibility();
  updateMealLabels();
  updatePlanSummary();
  renderRecipeList();
  renderSelections();
  updateIngredientsSummary();
  updateNutritionSummary();
}

function showPlannerLoadError(err) {
  console.error(err);
  const list = document.getElementById('planner-recipe-list');
  if (list) {
    list.innerHTML = '';
    const item = document.createElement('li');
    item.className = 'empty-state';
    item.textContent = 'Meal prep recipes could not load. Refresh the page to retry.';
    list.appendChild(item);
  }
  const hint = document.getElementById('planner-start-hint');
  if (hint) {
    hint.textContent = 'Meal prep is temporarily unavailable because the recipe box did not load.';
  }
}

startPlanner().catch(showPlannerLoadError);
