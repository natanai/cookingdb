import assert from 'node:assert/strict';
import {
  convertUnitAmount,
  formatAmountForDisplay,
  formatUnitLabel,
  formatStepText,
  renderIngredientLines,
  renderConsolidatedIngredientLines,
  ingredientDisplay,
  kitchenEstimateForOption,
  scaleMultiplierForAvailableAmount,
  renderStepLines,
  groupLinesBySection,
} from './recipe-utils.js';
import { computeBatchTotals } from './nutrition-engine.js';

function runTests() {
  const thyme = { ratio: '6', display: 'thyme sprigs', unit: 'sprig' };
  assert.equal(ingredientDisplay(thyme, 1).text, '6 thyme sprigs');
  assert.equal(ingredientDisplay(thyme, 1 / 6).text, '1 thyme sprig');

  const fracFriendly = formatAmountForDisplay(1.5);
  assert.equal(fracFriendly, '1 1/2', 'should keep simple cooking fractions');

  const gramsToOz = convertUnitAmount(100, 'g', 'oz');
  assert(gramsToOz, 'conversion for grams to ounces should succeed');
  const roundedOz = formatAmountForDisplay(gramsToOz.amount);
  assert.equal(roundedOz, '3.53', 'awkward conversions should use rounded decimals');

  const mlToCup = convertUnitAmount(500, 'ml', 'cup');
  assert(mlToCup, 'conversion for milliliters to cups should succeed');
  const decimalCup = formatAmountForDisplay(mlToCup.amount);
  assert.equal(decimalCup, '2.08', 'metric to imperial should allow decimal display');

  assert.equal(formatUnitLabel('tbsp', 1), 'tablespoon', 'singular labels stay singular');
  assert.equal(formatUnitLabel('tbsp', 2), 'tablespoons', 'plural labels switch for larger amounts');
  assert.equal(formatUnitLabel('count', 2), '', 'count units should be omitted from recipe labels');

  assert.equal(
    scaleMultiplierForAvailableAmount(1, 300, 210),
    0.7,
    'available ingredient amount should deterministically scale the current batch'
  );
  assert.equal(
    scaleMultiplierForAvailableAmount(2, 600, 300),
    1,
    'available ingredient scaling should compose from the pre-adjustment multiplier'
  );
  assert.equal(
    scaleMultiplierForAvailableAmount(1, 0, 10),
    null,
    'available ingredient scaling should reject invalid required amounts'
  );

  const carrots = { ratio: '2', unit: 'count', display: 'carrots', prep: 'sliced' };
  const carrotDisplay = ingredientDisplay(carrots, 1, null, true);
  assert.equal(carrotDisplay.text, '2 carrots, sliced', 'count ingredients should read naturally with prep');

  const carrotPortions = new Map([
    ['carrot::count', {
      ingredient_id: 'carrot',
      unit: 'count',
      grams: 61,
      source: 'USDA (medium carrot)',
      notes: '1 medium carrot ≈ 61 g.',
    }],
  ]);
  const carrotFactors = new Map([
    ['carrot', [
      {
        ingredient_id: 'carrot',
        from_unit_norm: 'cup',
        to_unit_norm: 'g',
        factor: 128,
      },
    ]],
  ]);

  const carrotWeightEstimate = kitchenEstimateForOption(
    { ratio: '240', unit: 'g', display: 'carrots', ingredient_id: 'carrot' },
    1,
    carrotPortions,
    carrotFactors
  );
  assert.equal(
    carrotWeightEstimate?.text,
    'About 4 carrots',
    'weight-based carrots should expose a practical count estimate'
  );
  assert.match(
    carrotWeightEstimate?.title || '',
    /61 g per medium carrot/,
    'kitchen estimate should preserve the portion basis'
  );

  const carrotVolumeEstimate = kitchenEstimateForOption(
    { ratio: '1 1/2', unit: 'cup', display: 'carrots', ingredient_id: 'carrot' },
    1,
    carrotPortions,
    carrotFactors
  );
  assert.equal(
    carrotVolumeEstimate?.text,
    'About 3 carrots',
    'volume-based carrots should bridge through the ingredient-specific gram factor'
  );

  const carrotScaledEstimate = kitchenEstimateForOption(
    { ratio: '240', unit: 'g', display: 'carrots', ingredient_id: 'carrot' },
    2,
    carrotPortions,
    carrotFactors
  );
  assert.equal(
    carrotScaledEstimate?.text,
    'About 8 carrots',
    'kitchen estimate should follow recipe scaling'
  );


  const twoCarrotMultiplier = scaleMultiplierForAvailableAmount(
    1,
    carrotWeightEstimate.count,
    2
  );
  const twoCarrotEstimate = kitchenEstimateForOption(
    { ratio: '240', unit: 'g', display: 'carrots', ingredient_id: 'carrot' },
    twoCarrotMultiplier,
    carrotPortions,
    carrotFactors
  );
  assert(
    Math.abs(twoCarrotEstimate.count - 2) < 1e-9,
    'count-based available scaling should deterministically round-trip through the stored portion estimate'
  );

  assert.equal(
    kitchenEstimateForOption(
      { ratio: '2', unit: 'count', display: 'carrots', ingredient_id: 'carrot' },
      1,
      carrotPortions,
      carrotFactors
    ),
    null,
    'ingredients already written as counts should not get a redundant estimate'
  );

  const sugar = { ratio: '1', unit: 'cup', display: 'sugar' };
  const sugarDisplay = ingredientDisplay(sugar, 1, 'tbsp');
  assert.equal(sugarDisplay.amountStr, '16', 'explicit unit conversions should display as clean whole numbers');
  assert.equal(sugarDisplay.convertedUnitLabel, 'tablespoons', 'converted unit label should pluralize');
  assert.equal(sugarDisplay.baseUnitLabel, 'cup', 'base unit label should stay singular');

  const oil = { ratio: '16', unit: 'tbsp', display: 'oil' };
  const oilDisplay = ingredientDisplay(oil, 1);
  assert.equal(oilDisplay.text, '1 cup oil', 'cup-sized tablespoon amounts should default to cups');
  assert.equal(oilDisplay.displayUnit, 'cup', 'default display unit should upgrade tablespoons to cups');

  const cilantro = { ratio: '2', unit: 'tbsp', display: 'fresh cilantro', ingredient_id: 'cilantro' };
  const cilantroDisplay = ingredientDisplay(cilantro, 1);
  assert.equal(cilantroDisplay.text, '1/8 cup fresh cilantro', 'cilantro should default to cups when the cup fraction is readable');

  const parsley = { ratio: '1', unit: 'tbsp', display: 'parsley', ingredient_id: 'parsley' };
  const parsleyDisplay = ingredientDisplay(parsley, 1);
  assert.equal(parsleyDisplay.text, '1 tablespoon parsley', 'tiny herb amounts should stay in tablespoons when cups would be awkward');

  const carrotNutritionRecipe = {
    token_order: ['carrots'],
    ingredients: {
      carrots: {
        token: 'carrots',
        isChoice: false,
        options: [
          {
            option: '',
            display: 'carrots',
            ratio: '2',
            unit: 'count',
            ingredient_id: 'carrot',
            prep: 'sliced',
            nutrition: [
              {
                serving_qty: 61,
                serving_unit_norm: 'g',
                calories_kcal: 25,
                protein_g: 0.6,
                total_fat_g: 0.1,
                saturated_fat_g: 0,
                total_carbs_g: 6,
                sugars_g: 2.9,
                fiber_g: 1.7,
                sodium_mg: 42,
                calcium_mg: 0,
                iron_mg: 0,
                potassium_mg: 0,
                vitamin_c_mg: 0,
              },
            ],
          },
        ],
      },
    },
    choices: {},
  };
  const carrotTotals = computeBatchTotals(carrotNutritionRecipe, {
    multiplier: 1,
    panMultiplier: 1,
    selectedOptions: {},
    unitSelections: {},
    ingredientPortions: new Map([
      ['carrot::count', { ingredient_id: 'carrot', unit: 'count', grams: 61 }],
    ]),
    ingredientUnitFactors: new Map(),
    restrictions: { gluten_free: false, egg_free: false, dairy_free: false },
  });
  assert.equal(carrotTotals.complete, true, 'count portions should bridge carrots to gram nutrition');
  assert.equal(carrotTotals.coverage.covered, 1, 'portion-backed count ingredient should be covered');
  assert.equal(carrotTotals.kcal, 50, 'two medium carrots should use the portion gram bridge');

  const recipe = {
    token_order: ['egg', 'flour_base', 'flour_adjust'],
    ingredients: {
      egg: {
        token: 'egg',
        isChoice: true,
        options: [
          { option: 'whole', display: 'egg', ratio: '1', unit: 'count' },
          { option: 'yolk', display: 'egg yolk', ratio: '1', unit: 'count' },
        ],
      },
      flour_base: {
        token: 'flour_base',
        line_group: 'flour',
        isChoice: false,
        options: [{ option: '', display: 'all-purpose flour', ratio: '2', unit: 'cup', line_group: 'flour' }],
      },
      flour_adjust: {
        token: 'flour_adjust',
        line_group: 'flour',
        isChoice: false,
        options: [
          {
            option: '',
            display: 'all-purpose flour',
            ratio: '1/4',
            unit: 'cup',
            line_group: 'flour',
            depends_on: { token: 'egg', option: 'whole' },
          },
        ],
      },
    },
    choices: { egg: { default_option: 'whole' } },
  };

  const baseState = {
    multiplier: 1,
    panMultiplier: 1,
    restrictions: { gluten_free: false, egg_free: false, dairy_free: false },
    selectedOptions: { egg: 'whole' },
    unitSelections: {},
  };

  const groupedLines = renderIngredientLines(recipe, {
    ...baseState,
    selectedOptions: { ...baseState.selectedOptions },
    unitSelections: {},
  });
  const groupedFlour = groupedLines.find((line) => line.text.includes('flour'));
  assert.equal(groupedLines.length, 2, 'grouped ingredients should collapse sibling items but keep other lines');
  assert(groupedFlour?.text.includes('1/4'), 'dependent ingredient should show when dependency is met');

  const yolkState = { ...baseState, selectedOptions: { egg: 'yolk' } };
  const yolkLines = renderIngredientLines(recipe, yolkState);
  const yolkFlour = yolkLines.find((line) => line.text.includes('flour'));
  assert.equal(yolkLines.length, 2, 'non-dependent ingredients still render alongside grouped entries');
  assert.equal(
    yolkFlour?.text.includes('1/4'),
    false,
    'dependent ingredient should be omitted when dependency fails'
  );

  const conditionalStep =
    'Mix {{flour_base}} together{{#if egg=whole}} with {{flour_adjust}} for whole-egg batches{{/if}}';
  const conditionalWhole = formatStepText(conditionalStep, recipe, {
    ...baseState,
    selectedOptions: { ...baseState.selectedOptions },
    unitSelections: {},
  });
  assert(
    conditionalWhole.includes('whole-egg batches'),
    'conditional step text should render when dependency is satisfied'
  );
  const conditionalYolk = formatStepText(conditionalStep, recipe, yolkState);
  assert.equal(
    conditionalYolk.includes('whole-egg batches'),
    false,
    'conditional step text should disappear when dependency is not met'
  );

  const sectionedStepsRecipe = {
    ...recipe,
    steps: [
      { section: 'Prep', text: 'Combine {{flour_base}} ingredients' },
      { section: 'Cook', text: 'Heat {{egg}} mixture' },
    ],
    step_sections: ['Prep', 'Cook'],
  };
  const sectionedLines = renderStepLines(sectionedStepsRecipe, {
    ...baseState,
    selectedOptions: { ...baseState.selectedOptions },
    unitSelections: {},
  });
  assert.equal(sectionedLines[0].section, 'Prep', 'step sections should be preserved');
  const groupedSections = groupLinesBySection(sectionedLines, sectionedStepsRecipe.step_sections);
  assert.equal(groupedSections.length, 2, 'grouping should keep distinct step sections');

  const repeatedSections = groupLinesBySection(
    [
      { section: 'Prep', text: 'First prep step' },
      { section: 'Dressing', text: 'Make dressing' },
      { section: 'Prep', text: 'Second prep step' },
      { section: 'Serve', text: 'Serve it' },
    ],
    ['Prep', 'Dressing', 'Serve']
  );

  assert.equal(repeatedSections.length, 3, 'repeated section names should be grouped once');
  assert.equal(repeatedSections[0].section, 'Prep', 'Prep should remain the first grouped section');
  assert.equal(repeatedSections[0].lines.length, 2, 'non-contiguous Prep lines should be grouped together');
  assert.equal(repeatedSections[1].section, 'Dressing', 'Dressing should remain after Prep');
  assert.equal(repeatedSections[2].section, 'Serve', 'Serve should remain after Dressing');

  return 'All tests passed';
}

function testConsolidatedAmounts() {
  const option = (ratio, unit, prep = '') => ({ ingredient_id: 'butter', display: 'butter', ratio, unit, prep });
  const recipe = {
    token_order: ['a', 'b', 'c', 'd'],
    ingredients: {
      a: { options: [option('2', 'tbsp')] },
      b: { options: [option('9', 'tsp')] },
      c: { options: [option('1', 'tbsp', 'melted')] },
      d: { section: 'Sauce', options: [option('1', 'tbsp')] },
    },
    choices: {},
    steps: [{ text: 'Add {{a}}.' }, { text: 'Add {{b}}.' }],
  };
  const state = { multiplier: 1, panMultiplier: 1, restrictions: {}, selectedOptions: {}, unitSelections: { a: 'tbsp', b: 'tbsp' } };
  const lines = renderConsolidatedIngredientLines(recipe, state);
  assert.equal(lines.length, 3);
  const total = lines[0].entries[0];
  assert.equal(total.display.displayAmount, 5);
  assert.deepEqual(total.memberTokens, ['a', 'b']);
  assert.equal(total.breakdown, '2 + 3 = 5 tablespoons');
  assert.equal(lines[2].section, 'Sauce');
  assert.equal(renderIngredientLines(recipe, state).length, 4);
  assert.match(renderStepLines(recipe, state)[0].text, /2 tablespoons/);
  assert.match(renderStepLines(recipe, state)[1].text, /3 tablespoons/);

  state.multiplier = scaleMultiplierForAvailableAmount(1, total.display.displayAmount, 4);
  assert.equal(state.multiplier, 0.8);
  const scaled = renderConsolidatedIngredientLines(recipe, state)[0].entries[0];
  assert.equal(scaled.text, '4 tablespoons butter');
  assert.equal(scaled.breakdown, '1.6 + 2.4 = 4 tablespoons');
  assert.match(renderStepLines(recipe, state)[1].text, /2.4 tablespoons/);
  assert.equal(formatAmountForDisplay(0.0025), '0.0025');
  state.multiplier = 1;
  state.unitSelections.a = 'l';
  assert.match(renderConsolidatedIngredientLines(recipe, state)[0].entries[0].breakdown, /≈/);
}

testConsolidatedAmounts();
console.log(runTests());
