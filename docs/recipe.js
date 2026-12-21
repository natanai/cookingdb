import { dietaryAdjustments, renderDietaryControls, renderDietaryLabels } from './features/dietary.js';
import { mountNutritionFields, renderNutritionTable } from './features/nutrition-fields.js';
import { readStoredText, writeStoredText } from './browser-storage.js';
import { setupAvailableIngredientScaling, setupPanControls } from './features/recipe-scaling.js';
import { siteBehavior } from './site-behavior.js';
import {
  restrictionsActive,
  renderConsolidatedIngredientLines,
  renderStepLines,
  groupLinesBySection,
  selectOptionForToken,
  optionMeetsRestrictions,
  getEffectiveMultiplier,
  kitchenEstimateForOption,
  unitOptionsFor,
  ingredientDisplay,
} from './recipe-utils.js';
import {
  recipeFiling,
  formatKcal,
  formatRecipeYield,
  formatNumber,
  getRecipeTitleParts,
  normalizeRecipeEntry,
  recipeHasDetails,
} from './recipe-model.js';
import { loadRecipeCollection } from './recipe-repository.js';
import {
  computeBatchTotals,
  dataLoadState,
  loadIngredientPortions,
  loadIngredientUnitFactors,
  loadNutritionCoverage,
  loadNutritionGuidelines,
  loadNutritionPolicy,
  loadNutritionSettings,
  normalizeMealFractions,
  scaleNutritionTotals,
} from './nutrition-engine.js';

async function loadRecipes() {
  return loadRecipeCollection({ label: 'Recipe box' });
}

function getRecipeIdFromQuery() {
  const params = new URLSearchParams(window.location.search);
  return params.get('id');
}

function setupAdjustments(recipe, state, adjustments, rerender) {
  const adjust = document.getElementById('adjust-summary');
  const panel = document.getElementById('adjust-details');
  const setOpen = (open) => {
    panel.hidden = !open;
    adjust.setAttribute('aria-expanded', String(open));
  };
  adjust.addEventListener('click', () => setOpen(panel.hidden));
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    setOpen(false);
    adjust.focus();
  });

  setupPanControls(recipe, state, rerender);
  // Keep explicit choices separate from automatic swaps. Turning off a
  // restriction restores the last choice, or the original recipe.
  const manualChoices = {};
  const refreshChoices = () => buildChoiceControls(recipe, state, (token, value) => {
    manualChoices[token] = value;
    rerender();
  });
  refreshChoices();
  renderDietaryControls(
    document.getElementById('dietary-adjustments'),
    adjustments,
    state.restrictions,
    (key, enabled) => {
      state.selectedOptions = { ...manualChoices };
      const url = new URL(window.location.href);
      if (enabled === recipe.compatibility_default[key]) url.searchParams.delete(key);
      else url.searchParams.set(key, enabled ? '1' : '0');
      window.history.replaceState(window.history.state, '', url);
      refreshChoices();
      rerender();
    }
  );
}

function buildChoiceControls(recipe, state, onChange) {
  const swapList = document.getElementById('swap-list');
  const choices = recipe?.choices && typeof recipe.choices === 'object' ? recipe.choices : {};
  const ingredients = recipe?.ingredients && typeof recipe.ingredients === 'object' ? recipe.ingredients : {};

  const choiceEntries = Object.entries(choices).filter(([token]) => {
    const selectable = ingredients[token]?.options?.filter((opt) => opt.option) || [];
    return selectable.length >= 2;
  });

  swapList.replaceChildren();

  const createChoiceGroup = ([token, choice]) => {
    const tokenData = ingredients[token];
    const selectable = tokenData?.options?.filter((opt) => opt.option) || [];

    const row = document.createElement('div');
    row.className = 'swap-row';

    const label = document.createElement('label');
    label.className = 'swap-label';
    label.textContent = choice?.label || token;

    const select = document.createElement('select');
    select.dataset.token = token;
    select.id = 'swap-' + token;
    label.htmlFor = select.id;
    select.title = 'Choose which ingredient to use. This updates ingredients and steps.';

    const preferred = selectOptionForToken(token, recipe, state);

    selectable.forEach((opt) => {
      const optionEl = document.createElement('option');
      optionEl.value = opt.option;
      optionEl.textContent = opt.display;
      const compatible = optionMeetsRestrictions(opt, state.restrictions);
      optionEl.disabled = restrictionsActive(state.restrictions) && !compatible;
      if (preferred?.option && preferred.option === opt.option) {
        optionEl.selected = true;
      }
      select.appendChild(optionEl);
    });

    select.addEventListener('change', () => {
      state.selectedOptions[token] = select.value;
      onChange(token, select.value);
    });

    if (preferred?.option) {
      state.selectedOptions[token] = preferred.option;
    }

    row.appendChild(label);
    row.appendChild(select);
    return row;
  };

  choiceEntries.forEach((entry) => swapList.append(createChoiceGroup(entry)));
}

function loadCookingProgress(key) {
  try {
    const saved = JSON.parse(readStoredText(key) || '{}');
    return { mode: saved.mode === true, done: new Set(Array.isArray(saved.done) ? saved.done.filter(value => typeof value === 'string') : []) };
  } catch {
    return { mode: false, done: new Set() };
  }
}

function saveCookingProgress(state) {
  writeStoredText(state.cookingStorageKey, JSON.stringify({ mode: state.cookingMode, done: [...state.cookingDone] }));
}

function attachCookingCheck(li, state, key, label) {
  if (!state.cookingMode) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'cooking-check';
  const update = () => {
    const done = state.cookingDone.has(key);
    li.classList.toggle('cooking-complete', done);
    button.textContent = done ? '✓' : '○';
    button.setAttribute('aria-pressed', String(done));
    button.setAttribute('aria-label', label);
  };
  button.addEventListener('click', () => {
    if (state.cookingDone.has(key)) state.cookingDone.delete(key);
    else state.cookingDone.add(key);
    saveCookingProgress(state);
    update();
  });
  li.prepend(button);
  update();
}

function renderIngredientsList(recipe, state, onUnitChange) {
  const list = document.getElementById('ingredients-list');
  if (!list) return;
  const focusedToken = list.contains(document.activeElement) ? document.activeElement.dataset.token : null;
  let restoreFocus;

  list.innerHTML = '';

  const lines = renderConsolidatedIngredientLines(recipe, { ...state, recipe });

  if (!lines.length) {
    const li = document.createElement('li');
    li.innerHTML = '<em>This recipe was imported without full ingredient data.</em>';
    list.appendChild(li);
    return;
  }

  const sections = groupLinesBySection(lines, recipe.ingredient_sections || []);

  sections.forEach((section) => {
    if (section.section) {
      const header = document.createElement('li');
      header.className = 'section-header';
      header.textContent = section.section;
      list.appendChild(header);
    }

    section.lines.forEach((line) => {
      const li = document.createElement('li');

      const content = document.createElement('div');
      content.className = 'ingredient-content';
      li.appendChild(content);
      const notes = [];

      line.entries.forEach((entry, idx) => {
        const { option, display, token } = entry;
        const recipeId = option?.ingredient_id;
        const linked = recipeId && state.recipeIndex?.has?.(recipeId);
        const textEl = document.createElement(linked ? 'a' : 'span');
        if (linked) {
          textEl.href = `recipe.html?id=${encodeURIComponent(recipeId)}`;
          textEl.className = 'ingredient-link';
        }

        const units = unitOptionsFor(option?.unit);
        if (units.length > 1 && display?.amountStr && display.convertedUnitLabel) {
          const measure = document.createElement('span');
          measure.className = 'ingredient-measure';
          const picker = document.createElement('span');
          picker.className = 'unit-picker';
          const label = document.createElement('span');
          label.setAttribute('aria-hidden', 'true');
          label.textContent = display.convertedUnitLabel;
          const select = document.createElement('select');
          select.className = 'unit-select';
          select.dataset.token = token;
          select.setAttribute('aria-label', 'Measurement for ' + option.display);
          for (const unit of units) {
            const preview = ingredientDisplay(option, getEffectiveMultiplier(state), unit.id);
            select.add(new Option(`${preview.amountStr} ${preview.convertedUnitLabel}`, unit.id));
          }
          select.value = display.displayUnit;
          if (focusedToken === token) restoreFocus = select;
          select.addEventListener('change', () => {
            for (const member of entry.memberTokens || [token]) state.unitSelections[member] = select.value;
            onUnitChange();
          });

          picker.append(label, select);
          measure.append(display.amountStr + ' ', picker);
          content.append(measure, ' ');
          textEl.textContent = display.description;

          if (display.displayUnit !== display.baseUnit) {
            const note = document.createElement('details');
            note.className = 'conversion-note';
            const summary = document.createElement('summary');
            summary.textContent = 'Conversion details';
            summary.setAttribute('aria-label', 'Conversion details for ' + option.display);
            const explanation = document.createElement('div');
            explanation.textContent = `${display.baseAmountStr} ${display.baseUnitLabel} → ${display.amountStr} ${display.convertedUnitLabel}`;
            note.append(summary, explanation);
            notes.push(note);
          }
        } else {
          textEl.textContent = entry.text;
        }
        content.appendChild(textEl);

        if (entry.breakdown) {
          const breakdown = document.createElement('span');
          breakdown.className = 'ingredient-breakdown';
          breakdown.textContent = entry.breakdown;
          notes.push(breakdown);
        }

        const kitchenEstimate = kitchenEstimateForOption(
          entry.option,
          getEffectiveMultiplier(state),
          state.ingredientPortions,
          state.ingredientUnitFactors
        );
        if (kitchenEstimate) {
          const estimate = document.createElement('span');
          estimate.className = 'kitchen-estimate';
          estimate.textContent = kitchenEstimate.text;
          estimate.title = kitchenEstimate.title;
          notes.push(estimate);
        }

        if (idx < line.entries.length - 1) {
          const joiner = document.createElement('span');
          joiner.className = 'ingredient-joiner';
          joiner.textContent = ' + ';
          content.appendChild(joiner);
        }
      });

      const altText = Array.from(new Set((line.alternatives || []).filter(Boolean))).join(' / ');
      if (altText) {
        const altSpan = document.createElement('span');
        altSpan.className = 'ingredient-alternatives';
        altSpan.textContent = ` (or ${altText})`;
        content.appendChild(altSpan);
      }

      content.append(...notes);
      const identity = line.entries.map(({ memberTokens, token, option }) => [
        memberTokens || [token], option?.ingredient_id, option?.display, option?.ratio, option?.unit, option?.prep,
      ]);
      attachCookingCheck(li, state, 'ingredient:' + JSON.stringify(identity), 'Mark ingredient complete: ' + line.text);
      list.appendChild(li);
    });
  });
  restoreFocus?.focus({ preventScroll: true });
}

function renderSteps(recipe, state) {
  const steps = document.getElementById('steps-list');
  if (!steps) return;

  steps.innerHTML = '';

  const stepLines = renderStepLines(recipe, { ...state, recipe });

  if (stepLines.length === 0) {
    const li = document.createElement('li');
    li.innerHTML = '<em>This recipe was imported without step text.</em>';
    steps.appendChild(li);
    return;
  }

  const sections = groupLinesBySection(stepLines, recipe.step_sections || []);
  let stepNumber = 0;

  sections.forEach((section) => {
    if (section.section) {
      const header = document.createElement('li');
      header.className = 'section-header';
      header.textContent = section.section;
      steps.appendChild(header);
    }

    section.lines.forEach((line) => {
      const li = document.createElement('li');
      li.className = 'step-item';
      li.innerHTML = `<span class="step-text">${line.text}</span>`;
      stepNumber += 1;
      attachCookingCheck(li, state, 'step:' + stepNumber, `Mark step ${stepNumber} complete`);
      steps.appendChild(li);
    });
  });
}

function htmlToPlainText(value) {
  const doc = new DOMParser().parseFromString(String(value || ''), 'text/html');
  return doc.body?.textContent || '';
}

function appendPrintSections(listEl, sections, missingText) {
  listEl.replaceChildren();

  const hasLines = Array.isArray(sections) && sections.some((section) => section.lines?.length);
  if (!hasLines && missingText) {
    const li = document.createElement('li');
    li.textContent = missingText;
    listEl.appendChild(li);
    return;
  }

  sections.forEach((section) => {
    if (section.section) {
      const sectionLi = document.createElement('li');
      sectionLi.className = 'print-section-header';
      sectionLi.textContent = section.section;
      listEl.appendChild(sectionLi);
    }

    (section.lines || []).forEach((line) => {
      const li = document.createElement('li');
      li.textContent = htmlToPlainText(line.text || '');
      listEl.appendChild(li);
    });
  });
}

function renderPrintRecipe(recipe, state) {
  const titleEl = document.getElementById('print-recipe-title');
  const ingredientsEl = document.getElementById('print-ingredients-list');
  const stepsEl = document.getElementById('print-steps-list');
  const notesSection = document.getElementById('print-notes-section');
  const notesEl = document.getElementById('print-notes');

  if (!titleEl || !ingredientsEl || !stepsEl) return;

  const { title, name } = getRecipeTitleParts(recipe);
  titleEl.textContent = name ? `${title || 'Recipe'} — ${name}` : title || 'Recipe';

  document.getElementById('print-yield').textContent = formatRecipeYield(recipe, getEffectiveMultiplier(state));
  const printState = { ...state, recipe };

  const ingredientLines = renderConsolidatedIngredientLines(recipe, printState);
  const ingredientSections = groupLinesBySection(ingredientLines, recipe.ingredient_sections || []);
  appendPrintSections(
    ingredientsEl,
    ingredientSections,
    'This recipe was imported without full ingredient data.'
  );

  const stepLines = renderStepLines(recipe, printState);
  const stepSections = groupLinesBySection(stepLines, recipe.step_sections || []);
  appendPrintSections(
    stepsEl,
    stepSections,
    'This recipe was imported without step text.'
  );

  const notes = String(recipe.notes || '').trim();
  if (notes && notesSection && notesEl) {
    notesEl.textContent = notes;
    notesSection.hidden = false;
  } else if (notesSection) {
    if (notesEl) notesEl.textContent = '';
    notesSection.hidden = true;
  }
}



function renderRecipe(recipeInput, nutritionPolicy, nutritionGuidelines, ingredientPortions, ingredientUnitFactors, nutritionCoverage) {
  const recipe = normalizeRecipeEntry(recipeInput) || recipeInput;
  recipe.nutritionPolicy = nutritionPolicy;

  const titleEl = document.getElementById('recipe-title');
  const notesEl = document.getElementById('notes');
  const labels = document.getElementById('dietary-labels');
  document.getElementById('category-inline').textContent = recipeFiling(recipe);
  const multiplierInput = document.getElementById('multiplier');
  const multiplierHelper = document.getElementById('multiplier-helper');
  const recipeDataWarning = document.getElementById('recipe-data-warning');
  const ingredientsHeading = document.getElementById('ingredients-heading');
  const heading = document.querySelector('.recipe-heading');
  const noteSection = document.querySelector('.recipe-note');
  const nutritionEl = document.getElementById('recipe-nutrition');
  const yieldLabel = document.getElementById('recipe-yield');
  const nutritionWarning = document.getElementById('recipe-nutrition-warning');
  const nutritionDetails = document.getElementById('recipe-nutrition-details');
  const nutritionMetrics = document.getElementById('recipe-nutrition-metrics');
  const nutritionTargets = document.getElementById('recipe-nutrition-targets');
  const nutritionCoverageBadge = document.getElementById('recipe-nutrition-coverage');
  const nutritionCoverageBanner = document.getElementById('nutrition-coverage-banner');
  const nutritionServingsInput = document.getElementById('nutrition-servings-input');
  const nutritionMealTypeSelect = document.getElementById('nutrition-meal-type');

  const hasDetails = recipeHasDetails(recipe);
  const params = new URLSearchParams(window.location.search);
  const restrictions = { ...recipe.compatibility_default };
  const adjustments = dietaryAdjustments(recipe, { manualSwaps: true });
  for (const { key } of adjustments) {
    if (params.has(key)) restrictions[key] = params.get(key) === '1';
  }

  const dataWarnings = [];
  const portionState = dataLoadState(ingredientPortions);
  const factorState = dataLoadState(ingredientUnitFactors);
  if (portionState === 'failed' || factorState === 'failed') {
    dataWarnings.push(
      'Kitchen count estimates and some unit conversions could not load. Refresh the page to retry.'
    );
  }

  const nutritionReferenceState = [
    dataLoadState(nutritionPolicy),
    dataLoadState(nutritionGuidelines),
    dataLoadState(nutritionCoverage),
  ];
  if (nutritionReferenceState.some((value) => value === 'failed' || value === 'degraded')) {
    dataWarnings.push(
      'Some nutrition reference data could not load, so nutrition estimates may use fallback defaults.'
    );
  }

  if (recipeDataWarning) {
    recipeDataWarning.textContent = dataWarnings.join(' ');
    recipeDataWarning.hidden = dataWarnings.length === 0;
  }

  const cookingStorageKey = 'cookingdb:cooking:v1:' + encodeURIComponent(getRecipeIdFromQuery() || '');
  const savedCooking = loadCookingProgress(cookingStorageKey);
  const state = {
    multiplier: Number(recipe.default_base) || 1,
    panMultiplier: 1,
    selectedPanId: recipe.default_pan || null,
    selectedOptions: {},
    unitSelections: {},
    availableScale: null,
    cookingStorageKey,
    cookingMode: savedCooking.mode,
    cookingDone: savedCooking.done,
    recipeIndex: recipe.recipeIndex || null,
    ingredientPortions,
    ingredientUnitFactors,
    restrictions,
  };

  if (nutritionCoverageBanner && nutritionCoverage?.missing_count) {
    nutritionCoverageBanner.hidden = false;
    nutritionCoverageBanner.textContent =
      `Cookbook nutrition data is incomplete (${nutritionCoverage.missing_count} unmatched units).`;
  }

  if (multiplierInput) multiplierInput.value = state.multiplier;

  const noteText = typeof recipe.notes === 'string' ? recipe.notes.trim() : '';
  if (noteSection) noteSection.hidden = !noteText;
  if (notesEl) notesEl.textContent = noteText;

  if (!hasDetails && heading) {
    const warning = document.createElement('div');
    warning.className = 'callout warning';
    warning.textContent =
      'This inbox recipe is missing ingredients or steps. Pull the inbox again later to load the full details.';
    heading.append(warning);
  }

  const nutritionSettings = loadNutritionSettings(recipe.nutritionPolicy);
  const mealTypes = Object.keys(recipe.nutritionPolicy?.meal_fractions_default || {});
  const defaultMealType = mealTypes.includes('dinner') ? 'dinner' : (mealTypes[0] || 'dinner');
  const nutritionState = {
    settings: nutritionSettings,
    mealType: defaultMealType,
    servingsOverride: null,
  };

  if (nutritionEl) {
    nutritionEl.hidden = false;
  }

  if (nutritionMealTypeSelect) {
    nutritionMealTypeSelect.value = nutritionState.mealType;
    nutritionMealTypeSelect.addEventListener('change', (event) => {
      const next = event.target?.value;
      nutritionState.mealType = next || nutritionState.mealType;
      updateNutritionEstimate();
    });
  }

  const updateServingsFromInput = () => {
    if (!nutritionServingsInput) return;
    const value = Number(nutritionServingsInput.value);
    nutritionState.servingsOverride = Number.isFinite(value) && value > 0 ? value : null;
    updateNutritionEstimate();
  };

  if (nutritionServingsInput) nutritionServingsInput.addEventListener('input', updateServingsFromInput);

  const coerceNumber = (value) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  };

  const deriveMealTargets = () => {
    const dailyCalories = coerceNumber(nutritionState.settings?.daily_kcal)
      || coerceNumber(recipe.nutritionPolicy?.default_daily_kcal)
      || coerceNumber(nutritionGuidelines?.daily_calories_default)
      || 2000;
    const sodiumDaily = coerceNumber(nutritionGuidelines?.daily_sodium_mg_default) || 2300;
    const satFatDaily = coerceNumber(nutritionGuidelines?.daily_saturated_fat_g_default) || 20;
    const mealsPerDay = coerceNumber(recipe.nutritionPolicy?.default_meals_per_day)
      || coerceNumber(nutritionGuidelines?.meals_per_day_default)
      || 3;
    const fractions = normalizeMealFractions(nutritionState.settings.meal_fractions, recipe.nutritionPolicy);
    const fraction = coerceNumber(fractions?.[nutritionState.mealType]);
    const mealFraction = Number.isFinite(fraction) && fraction > 0 ? fraction : 1 / mealsPerDay;
    return {
      calories_kcal: dailyCalories * mealFraction,
      sodium_mg: sodiumDaily * mealFraction,
      saturated_fat_g: satFatDaily * mealFraction,
    };
  };

  const suggestServingsForMeal = (totals) => {
    if (!totals || !totals.complete) {
      return { suggested_servings: null, perServing: null, batchTotals: totals, targets: null };
    }
    const targets = deriveMealTargets();
    const candidates = [];
    if (Number.isFinite(totals.kcal) && Number.isFinite(targets.calories_kcal)) {
      candidates.push(Math.ceil(totals.kcal / targets.calories_kcal));
    }
    if (Number.isFinite(totals.sodium_mg) && totals.sodium_mg > 0 && Number.isFinite(targets.sodium_mg)) {
      candidates.push(Math.ceil(totals.sodium_mg / targets.sodium_mg));
    }
    if (Number.isFinite(totals.sat_fat_g) && totals.sat_fat_g > 0 && Number.isFinite(targets.saturated_fat_g)) {
      candidates.push(Math.ceil(totals.sat_fat_g / targets.saturated_fat_g));
    }
    const servings = Math.max(1, ...candidates.filter((value) => Number.isFinite(value) && value > 0));
    return {
      suggested_servings: servings,
      perServing: scaleNutritionTotals(totals, 1 / servings),
      batchTotals: totals,
      targets,
    };
  };

  const updateNutritionEstimate = () => {
    if (!nutritionEl) return;
    const totals = computeBatchTotals(recipe, state);
    const coverage = totals.coverage.total
      ? Math.round((totals.coverage.covered / totals.coverage.total) * 100)
      : 0;
    if (nutritionCoverageBadge) {
      nutritionCoverageBadge.textContent =
        totals.coverage.total > 0
          ? `Nutrition coverage: ${totals.coverage.covered}/${totals.coverage.total} (${coverage}%)`
          : 'Nutrition coverage: —';
    }
    if (!totals.complete) {
      if (nutritionWarning) {
        const missingSummary = (totals.missing_details || [])
          .map((entry) => `${entry.ingredient_id}${entry.unit ? ` (${entry.unit})` : ''}`)
          .filter(Boolean);
        const uniqueMissing = [...new Set(missingSummary)];
        nutritionWarning.textContent = uniqueMissing.length
          ? `Missing nutrition data for ${uniqueMissing.join(', ')}.`
          : 'Some ingredients lack nutrition data.';
        nutritionWarning.hidden = false;
      }
      if (nutritionDetails) nutritionDetails.textContent = 'Per-serving estimates unavailable.';
      if (nutritionServingsInput) nutritionServingsInput.value = '';
      renderNutritionTable(nutritionMetrics, null);
      if (nutritionTargets) nutritionTargets.textContent = '';
      return;
    }

    if (nutritionWarning) nutritionWarning.hidden = true;

    const suggestion = suggestServingsForMeal(totals);
    if (!suggestion?.perServing) {
      return;
    }
    const suggestedServings = suggestion.suggested_servings;
    const servingsPerBatch = Number.isFinite(nutritionState.servingsOverride)
      ? nutritionState.servingsOverride
      : suggestedServings;
    const perServingTotals = Number.isFinite(servingsPerBatch) && servingsPerBatch > 0
      ? scaleNutritionTotals(totals, 1 / servingsPerBatch)
      : suggestion.perServing;
    const mealLabel = nutritionState.mealType
      ? nutritionState.mealType.charAt(0).toUpperCase() + nutritionState.mealType.slice(1)
      : 'Meal';

    if (nutritionServingsInput && !Number.isFinite(nutritionState.servingsOverride)) {
      nutritionServingsInput.value = Number.isFinite(suggestedServings) ? suggestedServings : '';
    }

    if (nutritionDetails) {
      nutritionDetails.textContent =
        `Your ${mealLabel.toLowerCase()} target suggests ${suggestedServings} ${suggestedServings === 1 ? 'serving' : 'servings'}.`;
    }

    renderNutritionTable(nutritionMetrics, perServingTotals);

    if (nutritionTargets) {
      const targets = suggestion.targets || deriveMealTargets();
      nutritionTargets.textContent =
        `Based on ${mealLabel.toLowerCase()} targets: ~${formatKcal(targets.calories_kcal)} kcal, ` +
        `sodium ≤ ${formatNumber(targets.sodium_mg, { maximumFractionDigits: 0 })} mg, ` +
        `sat fat ≤ ${formatNumber(targets.saturated_fat_g)} g.`;
    }
  };

  mountNutritionFields(document.getElementById('nutrition-fields'), 'nutrition',
    nutritionState.settings, recipe.nutritionPolicy, updateNutritionEstimate);

  const updateMultiplierHelper = () => {
    if (!multiplierHelper) return;
    const effective = getEffectiveMultiplier(state);
    const panActive = Math.abs(state.panMultiplier - 1) > 1e-3;
    const baseActive = Math.abs(Number(state.multiplier) - (Number(recipe.default_base) || 1)) > 1e-3;
    const parts = [];
    if (panActive) parts.push(`pan scaling ×${state.panMultiplier.toFixed(2)}`);
    if (baseActive) parts.push(`batch multiplier ×${Number(state.multiplier).toFixed(2)}`);

    multiplierHelper.hidden = parts.length === 0;
    multiplierHelper.textContent = parts.length
      ? `Total scaling ×${effective.toFixed(2)} (${parts.join(' · ')}).`
      : '';
  };

  let refreshAvailableScaling = () => {};

  const rerender = () => {
    const base = Number(recipe.default_base) || 1;
    state.multiplier = multiplierInput ? Number(multiplierInput.value) || base : base;
    const effective = getEffectiveMultiplier(state);
    yieldLabel.textContent = formatRecipeYield(recipe, effective);
    const scaled = Math.abs(effective - 1) > 0.0001;
    ingredientsHeading.textContent = hasDetails
      ? 'Ingredients' + (scaled ? ' · ' + formatNumber(effective, { maximumFractionDigits: 4 }) + '×' : '')
      : 'Ingredients (pending)';
    renderDietaryLabels(labels, recipe, state);
    renderIngredientsList(recipe, state, rerender);
    renderSteps(recipe, state);
    renderPrintRecipe(recipe, state);
    updateMultiplierHelper();
    updateNutritionEstimate();
    refreshAvailableScaling();
  };

  const cookingToggle = document.getElementById('cooking-mode-toggle');
  const cookingReset = document.getElementById('cooking-mode-reset');
  cookingToggle.checked = state.cookingMode;
  if (cookingReset) cookingReset.hidden = !state.cookingMode;
  cookingToggle.addEventListener('change', () => {
    state.cookingMode = cookingToggle.checked;
    saveCookingProgress(state);
    if (cookingReset) cookingReset.hidden = !state.cookingMode;
    renderIngredientsList(recipe, state, rerender);
    renderSteps(recipe, state);
  });
  cookingReset?.addEventListener('click', () => {
    state.cookingDone.clear();
    saveCookingProgress(state);
    renderIngredientsList(recipe, state, rerender);
    renderSteps(recipe, state);
  });

  setupAdjustments(recipe, state, adjustments, rerender);
  refreshAvailableScaling = setupAvailableIngredientScaling(
    recipe,
    state,
    multiplierInput,
    rerender
  );

  if (multiplierInput) {
    multiplierInput.addEventListener('input', () => {
      if (state.availableScale) state.availableScale = null;
      rerender();
    });
  }

  rerender();

  if (titleEl) {
    const { title, name } = getRecipeTitleParts(recipe);
    const fullTitle = name ? `${title || 'Recipe'} — ${name}` : title || 'Recipe';
    document.title = `${fullTitle} · CookingDB`;
    titleEl.textContent = '';
    const titleText = document.createElement('span');
    titleText.textContent = title || 'Recipe';
    titleEl.appendChild(titleText);
    if (name) {
      const nameEl = document.createElement('span');
      nameEl.className = 'recipe-row-title-name';
      nameEl.textContent = ` — ${name}`;
      titleEl.appendChild(nameEl);
    }
  }

  const printBtn = document.getElementById('print-btn');
  if (printBtn) {
    printBtn.addEventListener('click', () => window.print());
  }

  document.body.classList.remove('recipe-is-loading');
}

async function main() {
  const recipeId = getRecipeIdFromQuery();
  if (!recipeId) {
    document.body.innerHTML = '<p>Missing recipe id.</p>';
    return;
  }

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

  const recipe = recipes.find((r) => String(r?.id) === String(recipeId));
  if (!recipe) {
    document.body.innerHTML = '<p>Recipe not found</p>';
    return;
  }

  recipe.recipeIndex = recipeIndex;
  renderRecipe(
    recipe,
    nutritionPolicy,
    nutritionGuidelines,
    ingredientPortions,
    ingredientUnitFactors,
    nutritionCoverage
  );
}

main().catch((err) => {
  console.error(err);
  document.body.innerHTML = `<p>${err?.message || 'Failed to load recipe'}</p>`;
});
