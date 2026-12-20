import { formatKcal, formatNumber } from '../recipe-model.js';
import { normalizeMealFractions, saveNutritionSettings } from '../nutrition-engine.js';

// The planner and reader edit the same preferences. Keep IDs stable for
// existing labels and browser journeys while sharing both markup and behavior.
export function mountNutritionFields(container, prefix, settings, policy, onChange) {
  const fields = new Map();
  const fractions = normalizeMealFractions(settings.meal_fractions, policy);
  const meals = ['breakfast', 'lunch', 'dinner', 'snack'];
  container.replaceChildren();

  function addField(key, caption, value, min, step = 1, max) {
    const label = document.createElement('label');
    label.className = 'nutrition-field';
    const input = document.createElement('input');
    input.type = 'number';
    input.id = prefix + '-' + key;
    input.min = min;
    input.step = step;
    if (max !== undefined) input.max = max;
    input.value = value ?? '';
    label.append(caption, input);
    container.append(label);
    fields.set(key, input);
    input.addEventListener('input', save);
  }

  function save() {
    const daily = fields.get('daily-kcal').valueAsNumber;
    const weight = fields.get('weight-lb').valueAsNumber;
    settings.daily_kcal = daily > 0 ? daily : (policy?.default_daily_kcal || settings.daily_kcal);
    settings.weight_lb = weight > 0 ? weight : null;
    const next = { ...settings.meal_fractions };
    for (const meal of meals) {
      const value = Number(fields.get('meal-' + meal).value);
      if (Number.isFinite(value) && value >= 0) next[meal] = value / 100;
    }
    settings.meal_fractions = normalizeMealFractions(next, policy);
    saveNutritionSettings(settings);
    onChange();
  }

  addField('daily-kcal', 'Daily calories', Number.isFinite(settings.daily_kcal) ? Math.round(settings.daily_kcal) : '', 1200, 50);
  addField('weight-lb', 'Weight (lb, optional)', settings.weight_lb, 40);
  for (const meal of meals) {
    const caption = meal[0].toUpperCase() + meal.slice(1) + ' %';
    addField('meal-' + meal, caption, Math.round((fractions[meal] || 0) * 100), 0, 1, 100);
  }
}

// The reader shows one serving. Meal prep adds the total for the chosen quantity.
export function renderNutritionTable(table, perServing, total = null) {
  table.replaceChildren();
  if (!perServing) return;
  const header = table.createTHead().insertRow();
  function addHeading(row, scope, text) {
    const th = document.createElement('th');
    th.scope = scope;
    th.textContent = text;
    row.append(th);
  }
  addHeading(header, 'col', 'Nutrient');
  addHeading(header, 'col', 'Per serving');
  if (total) addHeading(header, 'col', 'Total');
  const body = table.createTBody();
  const rows = [
    ['Calories', 'kcal', 'kcal'],
    ['Protein', 'protein_g', 'g'],
    ['Fat', 'fat_g', 'g'],
    ['Sat fat', 'sat_fat_g', 'g'],
    ['Carbs', 'carbs_g', 'g'],
    ['Sugars', 'sugars_g', 'g'],
    ['Fiber', 'fiber_g', 'g'],
    ['Sodium', 'sodium_mg', 'mg'],
  ];
  for (const [label, key, unit] of rows) {
    const row = body.insertRow();
    addHeading(row, 'row', label);
    for (const values of total ? [perServing, total] : [perServing]) {
      const value = values[key];
      const text = unit === 'kcal' ? formatKcal(value)
        : formatNumber(value, { maximumFractionDigits: unit === 'mg' ? 0 : 1 });
      row.insertCell().textContent = text + ' ' + unit;
    }
  }
}
