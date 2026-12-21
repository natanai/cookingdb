import { UNIT_CONVERSIONS, normalizeUnit, unitDefinition, convertUnitAmount } from './unit-conversions.js';
export { UNIT_ALIASES, normalizeUnit, unitDefinition, convertUnitAmount } from './unit-conversions.js';

export const DIETARY_OPTIONS = Object.freeze([
  Object.freeze({ key: 'gluten_free', name: 'Gluten-free', short: 'GF' }),
  Object.freeze({ key: 'egg_free', name: 'Egg-free', short: 'EF' }),
  Object.freeze({ key: 'dairy_free', name: 'Dairy-free', short: 'DF' }),
]);

export function restrictionsActive(prefs) {
  return prefs.gluten_free || prefs.egg_free || prefs.dairy_free;
}

export function parseRatio(str) {
  if (!str) return null;
  const trimmed = str.trim();
  if (!trimmed) return null;
  let whole = 0;
  let fracPart = trimmed;
  if (trimmed.includes(' ')) {
    const parts = trimmed.split(' ');
    whole = Number(parts[0]);
    fracPart = parts[1];
  }
  let num;
  let den;
  if (fracPart.includes('/')) {
    const [n, d] = fracPart.split('/');
    num = Number(n);
    den = Number(d);
  } else {
    num = Number(fracPart);
    den = 1;
  }
  if (!Number.isFinite(whole) || !Number.isFinite(num) || !Number.isFinite(den) || den === 0) {
    return null;
  }
  const totalNum = whole * den + num;
  return simplify({ num: totalNum, den });
}

export function simplify(frac) {
  const gcd = (a, b) => {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
    return b === 0 ? a : gcd(b, a % b);
  };
  const g = gcd(Math.abs(frac.num), Math.abs(frac.den));
  return { num: frac.num / g, den: frac.den / g };
}

export function decimalToFraction(value, options = {}) {
  const { maxDen = 16, allowedDenominators = [2, 3, 4, 6, 8] } = options;
  const denoms = allowedDenominators && allowedDenominators.length ? allowedDenominators : [maxDen];
  const startingNum = Math.round(value * maxDen);
  const startingApprox = startingNum / maxDen;
  let best = { num: startingNum, den: maxDen, error: Math.abs(value - startingApprox) };

  denoms.forEach((den) => {
    if (!Number.isFinite(den) || den <= 0 || den > maxDen) return;
    const num = Math.round(value * den);
    const approx = num / den;
    const error = Math.abs(value - approx);
    if (error < best.error) {
      best = { num, den, error };
    }
  });

  const simplified = simplify({ num: best.num, den: best.den });
  return { ...simplified, error: best.error };
}

export function multiplyFraction(frac, multiplier) {
  if (!frac) return null;
  const multFrac = decimalToFraction(multiplier);
  return simplify({ num: frac.num * multFrac.num, den: frac.den * multFrac.den });
}

export function formatFraction(frac) {
  if (!frac) return '';
  const whole = Math.trunc(frac.num / frac.den);
  const remainder = Math.abs(frac.num % frac.den);
  if (remainder === 0) return `${whole}`;
  if (whole === 0) return `${frac.num}/${frac.den}`;
  return `${whole} ${remainder}/${frac.den}`;
}

export function pluralize(display, amount, unit) {
  if (unit === 'count') {
    if (Math.abs(amount - 1) < 1e-9) return display;
    if (display.endsWith('s')) return display;
    return `${display}s`;
  }
  return display;
}

export function unitOptionsFor(unitId) {
  const def = unitDefinition(unitId);
  if (!def) return [];
  const group = UNIT_CONVERSIONS[def.group];
  return Object.entries(group.units).map(([id, meta]) => ({
    id,
    label: meta.plural || meta.label || id,
  }));
}

export function formatUnitLabel(unitId, amount) {
  const normalized = normalizeUnit(unitId);
  if (normalized === 'count') return '';
  const def = unitDefinition(unitId);
  if (!def) return unitId || '';
  if (Number.isFinite(amount) && amount > 1 + 1e-9 && def.plural) {
    return def.plural;
  }
  return def.label || unitId;
}

function optionAmountInGrams(option, multiplier, ingredientUnitFactors) {
  if (!option?.ratio || !option?.unit || !option?.ingredient_id) return null;
  const fraction = parseRatio(option.ratio);
  if (!fraction) return null;

  const amount = (fraction.num / fraction.den) * (Number(multiplier) || 1);
  if (!Number.isFinite(amount)) return null;

  const normalizedUnit = normalizeUnit(option.unit);
  if (!normalizedUnit) return null;

  const direct = convertUnitAmount(amount, normalizedUnit, 'g');
  if (direct && Number.isFinite(direct.amount)) return direct.amount;

  const factors = ingredientUnitFactors?.get?.(option.ingredient_id) || [];
  for (const factor of factors) {
    const fromUnit = normalizeUnit(factor.from_unit_norm);
    const toUnit = normalizeUnit(factor.to_unit_norm);
    const factorValue = Number(factor.factor);
    if (!fromUnit || !toUnit || !Number.isFinite(factorValue) || factorValue === 0) continue;

    if (toUnit === 'g') {
      if (normalizedUnit === fromUnit) return amount * factorValue;
      const converted = convertUnitAmount(amount, normalizedUnit, fromUnit);
      if (converted && Number.isFinite(converted.amount)) {
        return converted.amount * factorValue;
      }
    }

    if (fromUnit === 'g') {
      if (normalizedUnit === toUnit) return amount / factorValue;
      const converted = convertUnitAmount(amount, normalizedUnit, toUnit);
      if (converted && Number.isFinite(converted.amount)) {
        return converted.amount / factorValue;
      }
    }
  }

  return null;
}

function naturalCountName(option, plural) {
  const fallback = String(option?.ingredient_id || 'item').replace(/[-_]+/g, ' ');
  let name = String(option?.display || fallback).trim().replace(/,\s*.*$/, '');
  if (!name) name = fallback;

  if (plural) {
    if (!/s$/i.test(name)) {
      if (/(s|x|z|ch|sh)$/i.test(name)) name += 'es';
      else name += 's';
    }
    return name;
  }

  if (/ies$/i.test(name)) return name.replace(/ies$/i, 'y');
  if (/oes$/i.test(name)) return name.replace(/oes$/i, 'o');
  if (/s$/i.test(name) && !/(ss|us)$/i.test(name)) return name.slice(0, -1);
  return name;
}

function formatKitchenCount(count) {
  if (!Number.isFinite(count) || count <= 0) return null;

  const nearestWhole = Math.round(count);
  if (nearestWhole >= 1 && Math.abs(count - nearestWhole) <= 0.16) {
    return { amountText: String(nearestWhole), plural: nearestWhole !== 1 };
  }

  if (count >= 1) {
    const lower = Math.max(1, Math.floor(count));
    const upper = Math.max(lower + 1, Math.ceil(count));
    return { amountText: `${lower}–${upper}`, plural: true };
  }

  const amountText = formatAmountForDisplay(count, {
    fractionTolerance: 0.08,
    allowedDenominators: [2, 3, 4],
  });
  return { amountText, plural: false };
}

export function kitchenEstimateForOption(
  option,
  multiplier,
  ingredientPortions,
  ingredientUnitFactors
) {
  if (!option?.ingredient_id || !ingredientPortions?.values) return null;

  const normalizedUnit = normalizeUnit(option.unit);
  if (!normalizedUnit || normalizedUnit === 'count') return null;

  const portion = [...ingredientPortions.values()].find(
    (entry) =>
      entry?.ingredient_id === option.ingredient_id &&
      normalizeUnit(entry.unit) === 'count' &&
      Number.isFinite(Number(entry.grams)) &&
      Number(entry.grams) > 0
  );
  if (!portion) return null;

  const grams = optionAmountInGrams(option, multiplier, ingredientUnitFactors);
  if (!Number.isFinite(grams) || grams <= 0) return null;

  const count = grams / Number(portion.grams);
  const formatted = formatKitchenCount(count);
  if (!formatted) return null;

  const name = naturalCountName(option, formatted.plural);
  const size = String(portion.notes || '').match(/\b(small|medium|large)\b/i)?.[1]?.toLowerCase();
  const singularName = naturalCountName(option, false);
  const basis = size
    ? `${portion.grams} g per ${size} ${singularName}`
    : `${portion.grams} g per ${singularName}`;
  const source = portion.source ? ` Source: ${portion.source}.` : '';

  return {
    text: `About ${formatted.amountText} ${name}`,
    title: `Kitchen estimate based on ${basis}.${source}`,
    count,
    grams,
    portion,
  };
}

export function formatAmountForDisplay(amount, options = {}) {
  if (!Number.isFinite(amount)) return '';

  const { fractionTolerance = 0.015, decimalPrecision = 2, allowedDenominators } = options;

  const frac = decimalToFraction(amount, { allowedDenominators });
  const approx = frac.num / frac.den;
  const error = Math.abs(approx - amount);

  if (amount !== 0 && Math.abs(amount) < 0.01) return String(Number(amount.toPrecision(2)));
  if (error <= fractionTolerance && (approx !== 0 || amount === 0)) {
    return formatFraction(frac);
  }

  const fixed = amount.toFixed(decimalPrecision);
  return fixed.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
}

export function amountFormatsAsCookingFraction(amount, options = {}) {
  if (!Number.isFinite(amount)) return false;
  const { fractionTolerance = 0.015, allowedDenominators } = options;
  const frac = decimalToFraction(amount, { allowedDenominators });
  if (allowedDenominators?.length && frac.den !== 1 && !allowedDenominators.includes(frac.den)) {
    return false;
  }
  const approx = frac.num / frac.den;
  return Math.abs(approx - amount) <= fractionTolerance;
}

const CUP_PREFERRED_INGREDIENTS = new Set(['parsley', 'cilantro']);

export function defaultDisplayUnitForOption(option, baseAmount) {
  if (!option?.unit || !Number.isFinite(baseAmount)) return option?.unit || null;
  const normalizedUnit = normalizeUnit(option.unit);
  if (normalizedUnit !== 'tbsp') return normalizedUnit || option.unit;

  const cupConversion = convertUnitAmount(baseAmount, normalizedUnit, 'cup');
  if (!cupConversion || !Number.isFinite(cupConversion.amount)) return normalizedUnit;

  const isCupSizedAmount = cupConversion.amount >= 1 && amountFormatsAsCookingFraction(cupConversion.amount);
  const isCupPreferredIngredient =
    CUP_PREFERRED_INGREDIENTS.has(String(option.ingredient_id || '').toLowerCase()) &&
    amountFormatsAsCookingFraction(cupConversion.amount, { allowedDenominators: [2, 3, 4, 6, 8] });

  return isCupSizedAmount || isCupPreferredIngredient ? 'cup' : normalizedUnit;
}

export function getEffectiveMultiplier(state) {
  return (Number(state.multiplier) || 1) * (Number(state.panMultiplier) || 1);
}

export function scaleMultiplierForAvailableAmount(currentMultiplier, requiredAmount, availableAmount) {
  const current = Number(currentMultiplier);
  const required = Number(requiredAmount);
  const available = Number(availableAmount);

  if (
    !Number.isFinite(current) ||
    !Number.isFinite(required) ||
    !Number.isFinite(available) ||
    current <= 0 ||
    required <= 0 ||
    available <= 0
  ) {
    return null;
  }

  return current * (available / required);
}

export function optionMeetsRestrictions(option, restrictions) {
  if (!option || !option.dietary) return true;
  if (restrictions.gluten_free && !option.dietary.gluten_free) return false;
  if (restrictions.egg_free && !option.dietary.egg_free) return false;
  if (restrictions.dairy_free && !option.dietary.dairy_free) return false;
  return true;
}

export function alternativeOptions(tokenData, state, selectedOption, recipe = null) {
  if (!tokenData?.isChoice) return [];
  const choiceOptions = tokenData.options.filter((opt) => opt.option);
  const dependencyAllowed = (opt) =>
    recipe ? optionAllowedByDependency(opt, recipe, state) : true;
  const compatible = restrictionsActive(state.restrictions)
    ? choiceOptions.filter((opt) => optionMeetsRestrictions(opt, state.restrictions))
    : choiceOptions;
  return compatible.filter((opt) => dependencyAllowed(opt) && opt.option !== selectedOption?.option);
}

export function defaultOptionForToken(token, recipe) {
  const tokenData = recipe.ingredients[token];
  if (!tokenData) return null;
  if (!tokenData.isChoice) return tokenData.options[0] || null;

  const options = tokenData.options.filter((opt) => opt.option);
  const preferred = recipe.choices?.[token]?.default_option;
  return (
    options.find((opt) => opt.option === preferred) || options[0] || tokenData.options[0] || null
  );
}

// The index and Add Recipe both use the catalog flags on actual ingredient options.
// A substitute for one ingredient cannot compensate for another required ingredient.
export function recipePossibleCompatibility(ingredients) {
  const entries = Object.values(ingredients || {});
  return Object.fromEntries(DIETARY_OPTIONS.map(({ key }) => [
    key,
    entries.length > 0 && entries.every(entry =>
      entry.options.some(option => option.dietary?.[key] === true)
    ),
  ]));
}

export function recipeCompatibility(recipe, state) {
  // Selection resolves dependencies and can write defaults. Keep that work local
  // to the description so reading a label never changes the cook's choices.
  const view = {
    selectedOptions: { ...state?.selectedOptions },
    restrictions: state?.restrictions || {},
  };
  const options = Object.keys(recipe.ingredients || {})
    .filter(token => tokenAllowedByDependency(recipe.ingredients[token], recipe, view))
    .map(token => selectOptionForToken(token, recipe, view));
  return Object.fromEntries(DIETARY_OPTIONS.map(({ key }) => [
    key, options.length > 0 && options.every(option => option?.dietary?.[key] === true),
  ]));
}

export function recipeDefaultCompatibility(recipe) {
  return recipeCompatibility(recipe);
}

export function dependencySatisfied(dependency, recipe, state) {
  if (!dependency || !dependency.token) return true;
  const selected = selectOptionForToken(dependency.token, recipe, state);
  if (!selected) return false;
  if (dependency.option) {
    return selected.option === dependency.option;
  }
  return true;
}

function optionAllowedByDependency(option, recipe, state) {
  if (!option) return false;
  return dependencySatisfied(option.depends_on || null, recipe, state);
}

function tokenAllowedByDependency(tokenData, recipe, state) {
  if (!tokenData) return false;
  return dependencySatisfied(tokenData.depends_on || null, recipe, state);
}

export function hasNonCompliantAlternative(recipe, restriction) {
  return Object.values(recipe.ingredients || {}).some((tokenData) => {
    if (!tokenData.isChoice) return false;
    return tokenData.options.some((opt) => opt.option && opt.dietary && opt.dietary[restriction] === false);
  });
}

export function selectOptionForToken(token, recipe, state) {
  const tokenData = recipe.ingredients[token];
  if (!tokenData || !tokenAllowedByDependency(tokenData, recipe, state)) return null;
  if (!tokenData.isChoice) return tokenData.options[0];

  const selectedKey = state.selectedOptions[token] || recipe.choices?.[token]?.default_option;
  const options = tokenData.options.filter(
    (opt) => opt.option && optionAllowedByDependency(opt, recipe, state)
  );
  if (!options.length) return null;
  let selected = options.find((opt) => opt.option === selectedKey) || options[0];

  const compatibleOptions = options.filter(
    (opt) => optionMeetsRestrictions(opt, state.restrictions) && optionAllowedByDependency(opt, recipe, state)
  );
  if (restrictionsActive(state.restrictions) && compatibleOptions.length > 0) {
    if (!optionMeetsRestrictions(selected, state.restrictions)) {
      selected =
        compatibleOptions.find((opt) => opt.option === state.selectedOptions[token]) ||
        compatibleOptions.find((opt) => opt.option === recipe.choices?.[token]?.default_option) ||
        compatibleOptions[0];
    }
  }

  if (selected && selected.option && state.selectedOptions[token] !== selected.option) {
    state.selectedOptions[token] = selected.option;
  }

  return selected || tokenData.options[0];
}

export function ingredientDisplay(option, multiplier, selectedUnit, includePrep = false) {
  if (!option) {
    return {
      text: '',
      amountStr: '',
      baseAmountStr: '',
      baseUnitLabel: '',
      convertedUnitLabel: '',
      baseAmount: null,
      baseUnit: null,
      displayAmount: null,
      displayUnit: null,
      conversionFactor: null,
    };
  }

  if (!option.ratio) {
    return {
      text: option.display,
      amountStr: '',
      baseAmountStr: '',
      baseUnitLabel: option.unit ? formatUnitLabel(option.unit) : '',
      convertedUnitLabel: option.unit ? formatUnitLabel(option.unit) : '',
      baseAmount: null,
      baseUnit: option.unit || null,
      displayAmount: null,
      displayUnit: option.unit || null,
      conversionFactor: null,
    };
  }

  const baseFraction = parseRatio(option.ratio);
  if (!baseFraction) {
    return {
      text: option.display,
      amountStr: '',
      baseAmountStr: '',
      baseUnitLabel: option.unit ? formatUnitLabel(option.unit) : '',
      convertedUnitLabel: option.unit ? formatUnitLabel(option.unit) : '',
      baseAmount: null,
      baseUnit: option.unit || null,
      displayAmount: null,
      displayUnit: option.unit || null,
      conversionFactor: null,
    };
  }

  // Round only the final display, never the scaling factor supplied by the cook.
  const baseAmount = (baseFraction.num / baseFraction.den) * multiplier;

  const defaultUnit = defaultDisplayUnitForOption(option, baseAmount);
  const targetUnit = selectedUnit || defaultUnit || option.unit;
  let displayAmount = baseAmount;
  let displayUnit = option.unit;
  let conversionFactor = null;

  if (baseAmount !== null && targetUnit && option.unit) {
    const converted = convertUnitAmount(baseAmount, option.unit, targetUnit);
    if (converted) {
      displayAmount = converted.amount;
      displayUnit = converted.unit;
      conversionFactor = baseAmount !== 0 ? converted.amount / baseAmount : null;
    } else {
      displayUnit = option.unit;
    }
  } else {
    displayUnit = targetUnit || option.unit;
  }

  const amountStr = displayAmount !== null ? formatAmountForDisplay(displayAmount) : '';
  const baseAmountStr = baseAmount !== null ? formatAmountForDisplay(baseAmount) : '';
  const formattedUnitLabel = displayUnit ? formatUnitLabel(displayUnit, displayAmount) : '';
  // Some count nouns are already part of the ingredient name, e.g. "thyme sprigs".
  const lastWord = option.display?.trim().toLowerCase().split(/\s+/).pop();
  const namedUnit = ['sprig', 'cube', 'clove'].includes(displayUnit) &&
    (lastWord === displayUnit || lastWord === displayUnit + 's');
  const unitLabel = formattedUnitLabel && !namedUnit ? ` ${formattedUnitLabel}` : '';
  const baseUnitLabel = option.unit ? formatUnitLabel(option.unit, baseAmount) : '';
  const convertedUnitLabel = displayUnit ? formatUnitLabel(displayUnit, displayAmount) : '';
  const displayName = namedUnit
    ? naturalCountName(option, displayAmount > 1)
    : pluralize(option.display, displayAmount ?? 0, option.unit);
  const prepSuffix = includePrep && option.prep ? `, ${option.prep}` : '';
  const description = displayName + prepSuffix;
  const text = `${amountStr}${unitLabel} ${description}`.trim();

  return {
    text,
    description,
    amountStr,
    baseAmountStr,
    baseUnitLabel,
    convertedUnitLabel,
    baseAmount,
    baseUnit: option.unit || null,
    displayAmount,
    displayUnit,
    conversionFactor,
  };
}

export function renderIngredientEntry(option, multiplier, selectedUnit, includePrep = false) {
  return ingredientDisplay(option, multiplier, selectedUnit, includePrep).text;
}

export function normalizeSteps(recipe) {
  if (Array.isArray(recipe?.steps)) {
    return recipe.steps.map((step) => ({ section: step.section || null, text: step.text || '' }));
  }

  const stepsRaw = recipe?.steps_raw || '';
  return stepsRaw
    .split(/\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => ({ section: null, text: line.replace(/^\d+\.\s*/, '') }));
}

export function groupLinesBySection(lines, sectionOrder = []) {
  const orderMap = new Map((sectionOrder || []).map((name, idx) => [name || null, idx]));
  const sections = [];

  const findOrCreate = (key) => {
    const normalizedKey = key || null;
    let section = sections.find((entry) => entry.section === normalizedKey);
    if (!section) {
      const orderIdx = orderMap.has(normalizedKey)
        ? orderMap.get(normalizedKey)
        : sectionOrder.length + sections.length;
      section = { section: normalizedKey, orderIdx, lines: [] };
      sections.push(section);
    }
    return section;
  };

  lines.forEach((line) => {
    const target = findOrCreate(line.section || null);
    target.lines.push(line);
  });

  return sections.sort((a, b) => a.orderIdx - b.orderIdx);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return char;
    }
  });
}

export function formatStepText(stepText, recipe, state) {
  const multiplier = getEffectiveMultiplier(state);
  const evaluatedConditions = stepText.replace(/{{#if\s+([^}]+)}}([\s\S]*?){{\/if}}/g, (match, condition, inner) => {
    const [token, expected] = condition.split('=').map((part) => part.trim());
    const dependency = token ? { token, option: expected || null } : null;
    return dependencySatisfied(dependency, recipe, state) ? inner : '';
  });

  const escaped = escapeHtml(evaluatedConditions);

  return escaped.replace(/{{\s*([a-zA-Z0-9_-]+)\s*}}/g, (match, token) => {
    const option = selectOptionForToken(token, recipe, state);
    const selectedUnit = state?.unitSelections?.[token];
    const ingredientText = renderIngredientEntry(option, multiplier, selectedUnit, false);
    const ingredientHtml = `<strong class="step-ingredient">${escapeHtml(ingredientText)}</strong>`;
    const recipeId = option?.ingredient_id;
    const recipeIndex = state?.recipeIndex;
    if (recipeId && recipeIndex?.has?.(recipeId)) {
      const href = `recipe.html?id=${encodeURIComponent(recipeId)}`;
      return `<a class="step-ingredient-link" href="${href}">${ingredientHtml}</a>`;
    }
    return ingredientHtml;
  });
}

export function renderIngredientLines(recipe, state) {
  const lines = [];
  const multiplier = getEffectiveMultiplier(state);
  state.selectedOptions = state.selectedOptions || {};
  const unitSelections = state?.unitSelections || (state.unitSelections = {});
  const groupMap = new Map();

  const addLine = (groupKey, entry, orderIdx, section) => {
    if (!groupKey) {
      lines.push({
        entries: [entry],
        alternatives: entry.alternatives,
        text: entry.text,
        orderIdx,
        section,
      });
      return;
    }

    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, { entries: [], alternatives: [], orderIdx, section });
    }
    const group = groupMap.get(groupKey);
    group.section = group.section || section;
    group.entries.push(entry);
    group.alternatives.push(...entry.alternatives);
  };

  (recipe.token_order || []).forEach((token, orderIdx) => {
    const tokenData = recipe.ingredients[token];
    if (!tokenData || !tokenAllowedByDependency(tokenData, recipe, state)) return;
    const option = selectOptionForToken(token, recipe, state);
    if (!option || !optionAllowedByDependency(option, recipe, state)) return;
    const selectedUnit = unitSelections[token];

    const display = ingredientDisplay(option, multiplier, selectedUnit, true);
    const text = display.text;
    const alternatives = (alternativeOptions(tokenData, state, option, recipe) || [])
      .filter((opt) => optionAllowedByDependency(opt, recipe, state))
      .map((opt) => renderIngredientEntry(opt, multiplier, selectedUnit, true));

    const section = tokenData.section ?? option.section ?? null;
    const entry = { token, text, option, selectedUnit, alternatives, display, section };
    const groupKey = tokenData.line_group ?? option.line_group ?? null;
    addLine(groupKey, entry, orderIdx, section);
  });

  const grouped = [...groupMap.values()].sort((a, b) => a.orderIdx - b.orderIdx);
  grouped.forEach((group) => {
    const text = group.entries.map((entry) => entry.text).join(' + ');
    lines.push({ ...group, text });
  });

  return lines.sort((a, b) => a.orderIdx - b.orderIdx);
}

// Derived shopping/cooking totals; original token lines remain the source for steps and nutrition.
export function renderConsolidatedIngredientLines(recipe, state) {
  const lines = renderIngredientLines(recipe, state);
  const groups = new Map();
  const result = [];
  for (const line of lines) {
    const entry = line.entries.length === 1 ? line.entries[0] : null;
    const option = entry?.option;
    const fraction = parseRatio(option?.ratio);
    const definition = unitDefinition(option?.unit);
    // Preserve explicit line groups, choices, alternatives and distinct preparations.
    if (!entry || !option?.ingredient_id || !fraction || !definition ||
        recipe.ingredients[entry.token]?.isChoice || recipe.choices?.[entry.token] || line.alternatives?.length ||
        recipe.ingredients[entry.token]?.line_group || option.line_group) {
      result.push(line);
      continue;
    }
    const key = JSON.stringify([entry.section, option.ingredient_id, option.display, option.prep || '', definition.group]);
    let group = groups.get(key);
    if (!group) {
      group = { line, members: [entry], amount: fraction.num / fraction.den };
      groups.set(key, group);
      result.push(group);
    } else {
      const converted = convertUnitAmount(fraction.num / fraction.den, option.unit, group.members[0].option.unit);
      if (!converted || !Number.isFinite(converted.amount)) { result.push(line); continue; }
      group.amount += converted.amount;
      group.members.push(entry);
    }
  }
  return result.map(item => {
    if (!item.members) return item;
    if (item.members.length === 1) return item.line;
    const first = item.members[0];
    const option = { ...first.option, ratio: String(item.amount) };
    const multiplier = getEffectiveMultiplier(state);
    const display = ingredientDisplay(option, multiplier, state.unitSelections?.[first.token], true);
    const parts = item.members.map(member => ingredientDisplay(member.option, multiplier, display.displayUnit).amountStr);
    const asNumber = value => {
      const { num, den } = parseRatio(value);
      return num / den;
    };
    const displayedSum = parts.reduce((sum, part) => sum + asNumber(part), 0);
    const relation = Math.abs(displayedSum - asNumber(display.amountStr)) < 1e-9 ? '=' : '≈';
    const breakdown = `${parts.join(' + ')} ${relation} ${display.amountStr} ${display.convertedUnitLabel}`.trim();
    const entry = { ...first, option, display, text: display.text, memberTokens: item.members.map(member => member.token), breakdown };
    return { ...item.line, entries: [entry], text: display.text + ' (' + breakdown + ')' };
  });
}

export function renderStepLines(recipe, state) {
  const steps = normalizeSteps(recipe);
  return steps.map((step) => ({ section: step.section || null, text: formatStepText(step.text, recipe, state) }));
}
