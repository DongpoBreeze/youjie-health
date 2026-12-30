# Legacy nutrition data

`usda-sr-legacy.json` is a deterministic, 139-food local index of the USDA FoodData Central SR Legacy 2018-04 JSON archive. It retains the original 29 curated rows and adds 110 common grains, vegetables, fruits, legumes, meats, seafood, dairy, oils, nuts, seeds, and prepared staples. The source archive is published by USDA FoodData Central and is CC0-1.0. The top-level output records the archive SHA-256 and source URL; each food row records its exact FDC ID, original English description, explicit Chinese label and preparation description, and (for expanded rows) Chinese aliases. The catalog stores different preparation variants as separate rows, including raw and cooked, salted and unsalted, and skin-on and skin-off.

The gateway and historical benchmark scripts load the frozen catalog through `dataset.mjs`. The original importer mapped USDA nutrient IDs 1008 (kcal), 1003 (protein g), 1005 (carbohydrate g), and 1004 (fat g). Missing nutrient records remain `null` and reported zero values remain zero. Values describe 100 g of the listed food. Chinese aliases help identify the corresponding catalog rows.

`category-ranges.json` contains broad per-100-g intervals, Chinese aliases, and curated gram equivalents for a small set of household portions. `calculate.mjs` uses the category ranges when a recognized food category has no exact USDA match.

The app scales the nutrition and household conversions stored in each meal record. Both JSON files and the legacy calculator are server-side inputs.
