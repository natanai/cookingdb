# CookingDB architecture

This document describes the target architecture for the unified CookingDB application. It is the contract for the `refactor/unified-cooking-app` consolidation branch.

## Purpose

CookingDB began as a static recipe site and now includes a cookbook, recipe reader, authoring, pending-recipe review, automated publishing, meal planning, nutrition, dietary compatibility, ingredient/unit conversions, pan scaling, bread-machine tooling, mobile behavior, local settings, generated data, and a Cloudflare/D1 inbox.

The consolidation goal is behavior preservation: current features should continue to work while the internals are reorganized so that each concept has one owner and future features can extend the application without copying logic across pages.

## Architectural rule: one concept, one owner

A feature may consume shared concepts, but it should not redefine them.

- Recipe identity, title/source metadata, ingredients, choices, dependencies, steps, categories, yield, pan metadata, and compatibility belong to the recipe domain.
- Units, aliases, conversion, normalization, and display belong to the unit domain.
- Ingredient identity and canonical dietary/nutrition metadata belong to the ingredient catalog.
- Built JSON loading, versioning, retry, and cache policy belong to the data-access layer.
- Pending recipe submission/review/update/delete belongs to the inbox repository.
- Local user settings/drafts belong to explicit storage modules.
- Navigation, viewport behavior, focus/keyboard behavior, and common status/loading UI belong to shared application/UI services.
- Pages/features orchestrate shared services; they do not own duplicate domain rules.

## Layers

### 1. Canonical data and domain

Canonical repository sources remain the durable authority:

- `data/ingredient_catalog.csv`
- `data/pan-sizes.json`
- `data/nutrition_policy.json`
- `data/nutrition_guidelines.json`
- `recipes/<id>/meta.csv`
- `recipes/<id>/ingredients.csv`
- optional `recipes/<id>/choices.csv`
- `recipes/<id>/steps.csv`

`docs/unit-conversions.js` owns unit aliases, canonical definitions, normalization, and
same-dimension conversion for the browser, builder, validator, and coverage reporter.
`recipe-utils.js` retains compatible re-exports and owns display helpers. Ingredient-specific
density and portion factors remain separate. Consolidation preserves existing conversion
constants and legacy count/dash/drop aliases; it does not redefine their measurement meaning.
The validator now recognizes the same fluid-ounce and dash/drop aliases as the other consumers.

Pure shared domain modules define how those concepts are interpreted. Browser code, build code, validation, reporting, and inbox import should use the same semantics rather than keeping copies.

### 2. Build and boundary validation

`scripts/lib/csv.mjs` owns strict CSV parsing and serialization for build, validation,
import, and reporting. Quoted multiline fields round-trip intact; malformed rows
fail with a source label instead of using a lossy fallback. The required parser
version is pinned in the lockfile. `scripts/lib/nutrition-coverage.mjs` owns build/report
catalog normalization and coverage calculations. The standalone reporter now uses
the builder's portion fallback, removing its erroneous missing-factor warning for
counted carrots; built recipe and nutrition output are unchanged.

The build pipeline converts canonical sources to versioned generated data under `docs/built/`.

Boundary rules:

- canonical source -> validated domain representation
- pending recipe -> same validated recipe-draft contract -> canonical source
- generated JSON -> browser repositories/services

Validation should happen at boundaries. Page code should not need to rediscover whether a recipe object is valid.

### 3. Application services/repositories

Browser features obtain data through shared repositories/services rather than direct `fetch('./built/...')` calls or ad-hoc storage access.

Target services include:

- built-data client: versioned URL, caching, retry, failure state
- recipe repository: published index/list/detail access from generated data
- authoring catalog: categories, ingredient autocomplete, units, sections, pans
- inbox repository: family submit and admin review/update/delete/export
- settings/draft stores: explicit keys and schema/version handling

The recipe repository and inbox repository are intentionally separate. Pending recipes are not a second Cookbook source and are not copied into local browser storage for preview. A recipe becomes part of Cookbook, Recipe, and Meal Prep data only after the publish flow has integrated it into canonical repository sources and rebuilt generated data.

The built-data client owns a 10-second deadline per request attempt, covering both
response headers and JSON body consumption. It retries once with cache reload and
the same versioned URL, then reports failure to the feature's existing retry/error
UI. Add Recipe updates an active ingredient menu when lookup state changes without
requiring the user to retype. Cookbook preloading is opportunistic: a cold recipe
click waits at most 250 ms for it, while an already-warm click proceeds immediately.

### 4. Features/pages

Current feature boundaries include `features/recipe-scaling.js` (pan and available-ingredient
scaling) and `features/authoring-preview.js` (recipe preview rendering). The page passes
recipe/state and rerender callbacks explicitly. `features/draft-store.js` owns persisted
v2 draft shape recovery; `browser-storage.js` owns the retained storage keys and guarded
browser access. Unavailable storage cannot prevent editing; authoring and Bread Maker
report when work was not saved. Remaining page orchestration is still substantial and
can be extracted by feature as it changes; this is not a claim that every controller
has already become small.

Top-level page scripts should be thin composition roots. Feature modules own focused behavior such as recipe scaling, authoring ingredients, authoring steps, planner aggregation, or bread-journal editing.

A future feature should normally add or extend a feature module and consume existing services. Needing to edit every page is an architecture warning.

### 5. Presentation system

All six templates use the shared header and one paper column in `styles.css`.
Use local Palatino for recipe text and titles, with Arial for controls.
Only the home recipe list uses [Source Sans 3](https://github.com/adobe-fonts/source-sans/tree/release/WOFF2/VF)
from `docs/fonts`. Titles use weight 500 at 1rem through 700px and 1.02rem
above that width. The name after the dash uses weight 400 at 90% of the title size.
The planner's print window inherits the reading font from the page.
Keep controls square, use thin rules for section boundaries,
and reserve the warm paper surface for lists and the actual recipe. Keep the
existing navigation artwork and the cookbook's ruffle scrolling behavior.

- `recipe-index.js` owns titles and bylines for cookbook, meal prep and bread
  listings. The calling page supplies actions and navigation behavior.
- `features/dietary.js` uses GF, EF and DF only on the home list. An asterisk
  marks a required swap. Keep the full meanings available to screen readers
  and in Filters. The other listings, reader, planner and authoring review
  use full dietary names. Plain text describes the selected
  ingredients. A swap note identifies alternatives. Checkboxes change a filter
  or a selection. The build includes both default and possible compatibility
  in the small index so the list needs no second data request.
- The reader keeps scaling and substitutions under Adjust. Cooking mode
  stays with Ingredients. In the reader and authoring review, the tab and
  ingredients share one continuous paper edge. The title wraps within the tab
  to leave room for the category on the right, using CSS before first paint.
- The reader, editor and review share the same order. Keep title, yield and
  categories above ingredients and steps. Show any cook’s note below the steps.
  The reader keeps the outline "Print recipe" button inside the title tab,
  immediately to the right of the recipe name, even when the name wraps.
  `formatRecipeYield` uses only stated servings and the effective scale for
  preview, reader and print.
- Use native disclosures named for their contents. Recipe nutrition follows the
  note. The planner and reader both mount `features/nutrition-fields.js`.
  Authoring keeps family credit separate from batch and pan size.
- The bread instructions, personal journal and admin queue use the same
  field, status and action styles. Keep required instructions and errors near
  the relevant action.

The reviewed stylesheet is pinned in `tests/baselines/styles-before-consolidation.css`.
For intentional visual changes, review both engines before updating that fixture.
For mechanical cleanup with `scripts/consolidate-css.mjs`, leave the fixture fixed.
Browser checks compare computed styles, geometry and screenshots on all six pages.
They allow one 8-bit level of raster rounding and keep the reader stylesheet active.

## Rendered UI is architecture

DOM presence is part of the product architecture, not merely a styling detail.

- A feature that is retired, unavailable, unsupported, or not part of the current page should not remain in the DOM just because `hidden`, `display: none`, off-screen positioning, or another CSS escape hatch can conceal it.
- `hidden` is reserved for a reversible state inside an active user workflow: for example a review panel before Review is chosen, an authenticated admin queue before authentication succeeds, or a status/panel that the current feature can reveal during this visit.
- Every hidden stateful container must have an explicit runtime path that can reveal that exact container. CI checks this contract.
- Removing a feature means removing its markup, event handlers, styles, data hooks, and tests unless another active feature still owns them.
- Browser tests must distinguish `not currently shown` from `does not belong here`. The former may assert a hidden state; the latter should assert absence from the DOM.
- Do not preserve old architecture as invisible compatibility scaffolding unless a documented migration contract still consumes it and there is a planned removal point.

This rule exists specifically to prevent consolidation from becoming a cleaner-looking shell over abandoned systems.

## Data flow

Published recipe flow:

`canonical CSV/catalog -> validation -> build -> versioned generated data -> browser repositories -> page features`

Authoring/publishing flow:

`Add Recipe -> validated recipe draft -> D1 pending inbox -> admin review/edit -> publish workflow -> canonical CSV/catalog -> validation -> build -> deployed recipe`

The D1 pending inbox is an authoring/review boundary, not an alternate live cookbook. Cookbook, individual recipe pages, and Meal Prep consume published generated data only.

Publication defaults to a dry run of the selected branch. Production publication
requires `main` and a Worker advertising `acknowledge-published-v1`. The workflow
validates and builds the imported sources, commits recipes, catalog changes, and
built data, then calls the reusable Pages workflow with that exact commit. Pages
builds and runs Chromium/WebKit journeys before deploying. Only a successful
deployment allows the dependent acknowledgement job to remove the exported row
versions. Identical-import retries also deploy; no push-triggered workflow is
assumed. A receipt artifact preserves the commit and row versions for 30 days.
New recipes may extend the historical semantic baseline; existing recipe hashes
remain locked to the original baseline and explicitly reviewed corrections.

Deployment failure retains pending rows. An edit after export causes versioned
cleanup to retain that row for review. If it conflicts with an already imported
canonical recipe, reconcile the recipe deliberately before retrying; the importer
must not silently overwrite the published source. Deploy the current Worker
before enabling this publication workflow; see `cloudflare/README.md`.

A field added to the recipe model should cross this route through one explicit contract, not separate page/import/build interpretations.

## Future feature extension contract

Before adding a feature, answer:

1. What domain concept/data does it introduce or consume?
2. Which existing module owns that concept?
3. Does the canonical recipe schema change?
4. Which repository/service provides the data?
5. Which shared UI components can it use?
6. What are its loading, empty, failure, and offline/cache states?
7. What browser-level test proves the user workflow?
8. What architectural test prevents duplicated ownership?
9. Which UI is rendered only while the feature is active, and which obsolete UI is removed entirely?

Do not create a generic plugin framework unless a real feature requires one. Prefer small explicit extension points and registries.

## Consolidation workstream

The integration branch proceeds in this order:

1. Capture current behavior and data invariants.
2. Add architecture/structural contracts.
3. Consolidate shared domain helpers.
4. Consolidate data and storage access.
5. Make page entrypoints thinner and extract focused features.
6. Consolidate build/validate/report/import helpers.
7. Remove obsolete infrastructure and dead compatibility paths.
8. Flatten current CSS while preserving computed behavior.
9. Add built-site browser smoke tests, including mobile/WebKit coverage.
10. Run data parity, performance, visual-stability, accessibility, and publishing round-trip gates.
11. Merge after the technical checks pass, verify GitHub Pages deployed the merge commit, then have the owner test on the live site.

## Non-goals during consolidation

- No feature redesign merely for architectural purity.
- No framework rewrite solely to change technology.
- No change to recipe meaning/content unless correcting a proven bug.
- No merge to `main` simply because the refactor compiles.

## Merge gate

The integration branch is ready only when all of the following are true:

- all canonical recipe sources validate and build
- generated recipe/category/ingredient/choice/step/pan semantics match the baseline or have an explicitly reviewed correction
- all unit and architecture tests pass
- real built-site smoke tests pass on Chromium and WebKit/mobile viewport
- Cookbook -> Recipe warm navigation is no slower or less visually stable than `main`
- Add Recipe is immediately usable and helper data cannot masquerade as valid empty data
- Add -> Inbox -> Admin Edit -> Publish round-trip is verified
- Meal Prep, Bread Maker, print, dietary filtering, substitutions, conditional steps, scaling, pan scaling, and kitchen-count conversions are exercised
- keyboard/focus/autocomplete/mobile-zoom/reduced-motion checks pass
- obsolete duplicate implementations have been removed or explicitly documented
- hidden stateful UI has a real reveal path; unavailable or retired systems are absent rather than merely concealed
- pending recipes remain in the inbox/review boundary until they are published; public cookbook features consume generated published data only
- `README.md` and this document describe the actual deployed architecture

Keep the PR in draft while technical checks are outstanding. Owner testing happens only after merge and successful deployment to GitHub Pages. A branch preview and owner acceptance are never prerequisites for merging. See [the live acceptance path](release-readiness.md#live-acceptance-path).

### Backend and accessibility evidence

The authoring browser round trip routes requests to the production Worker module
with a disposable SQLite database. It exercises real authentication, SQL, admin
edits, import, validation, build, and the resulting recipe reader. Separate SQL
tests cover stale edits, malformed cleanup, and versioned acknowledgement. The
adapter substitutes D1's transport API; Cloudflare deployment and D1 infrastructure
still require a staged/live capability check. Tests never write to the live inbox.

Keyboard tests cover ingredient suggestion selection/dismissal and review focus
transfer/return. Compact authoring inputs are checked for 16px minimum text, no
horizontal overflow, and reduced-motion review scrolling. The owner tests on a
physical phone after deployment.

### Navigation comparison evidence

CI builds current `main` in a separate checkout and runs `npm run test:navigation`
with `BASELINE_ROOT` pointing to it. The candidate and baseline use the same
Chromium/WebKit engines, isolated contexts, alternating measurement order, and
0 ms or 80 ms added server response latency. The candidate uses local type.
When comparing against the previous remote-font design, the benchmark server
omits the old Google Fonts import so the baseline uses its local fallback.
HTTP caching remains enabled. Measurements exclude third-party font delivery
and do not emulate production
CDN caching, bandwidth limits, CPU throttling, or a physical iPhone.

For one representative recipe, three paired trials measure immediate clicks and
clicks after network-idle preloading. The clock starts on the real click and ends
when the populated recipe is revealed. Text and rounded geometry of its title,
ingredients, and steps are sampled for the following second. CI flags a candidate
median above `main * 1.20 + 100 ms`, or more post-reveal changes than the baseline.
This tolerance screens material regressions despite runner noise; passing it is
not proof of identical speed or every recipe's visual stability. Raw measurements,
exact revisions, and paired screenshots are retained in `navigation-report` inside
the browser evidence artifact for review.
