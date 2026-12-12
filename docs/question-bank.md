# Question bank

The bank holds 1,322 questions. `scripts/build-bank.ts` makes them from open data and adds the
55 written by hand in `questions/sample.ts`. The server draws a match's questions at random from
the bank, in the category the table picked.

## Build it

`npm run build` builds the bank along with the web client, into `data/bank.json`, which is not
committed. `npm run bank` rebuilds the bank alone.

```bash
npm run build
npm start
# fermi-exchange server on http://localhost:8787 (1322 questions)
```

`scripts/build-bank.ts` downloads nine files from GitHub at pinned commits into `.cache/bank/`,
checks each against a pinned SHA-256, and stops if one has changed. Running it twice gives the
same file.

## What is in it

| Questions | Category                                                    | Kind                                                                                                                              | Example                                                | Source                                                         |
| --------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------- |
| 194       | Countries                                                   | Area of a country                                                                                                                 | Area of Peru, km²                                      | `mledoze/countries`                                            |
| 193       | Capitals                                                    | Capital of a country, as multiple choice with the capital and three from nearby countries                                         | Capital of Peru                                        | `mledoze/countries`                                            |
| 183       | Countries                                                   | Population of a country in 2024                                                                                                   | Population of Norway in 2024                           | World Bank, indicator SP.POP.TOTL, via `datasets/population`   |
| 120       | Countries                                                   | GDP in 2024, the 120 largest                                                                                                      | GDP of Ghana in 2024, US dollars                       | World Bank, indicator NY.GDP.MKTP.CD, via `datasets/gdp`       |
| 80        | Countries                                                   | CO₂ from fossil fuels and industry in 2024, the 80 largest                                                                        | CO₂ emitted by France in 2024, million tonnes          | Global Carbon Budget, via `owid/co2-data`                      |
| 80        | Countries                                                   | Electricity generated in 2023, the 80 largest                                                                                     | Electricity generated in Japan in 2023, terawatt-hours | Ember and Energy Institute, via `owid/energy-data`             |
| 186       | Science and space                                           | Melting and boiling point, density and atomic mass of 47 well-known elements                                                      | Melting point of gold, kelvin                          | `Bowserinator/Periodic-Table-JSON`                             |
| 72        | Science and space                                           | Mass, diameter, distance, year, day, gravity, escape velocity, density and temperature of the planets other than Earth, and Pluto | Diameter of Mars, km                                   | NASA Planetary Fact Sheet, via `devstronomy/nasa-data-scraper` |
| 18        | Science and space                                           | Radius of a large moon                                                                                                            | Mean radius of Titan, km                               | same repository                                                |
| 48        | Science and space                                           | Distance to a named star brighter than magnitude 2                                                                                | Distance from the Sun to Sirius, light years           | HYG star database v4.1, `astronexus/HYG-Database`              |
| 93        | General                                                     | Counting, time and unit conversions                                                                                               | Ways to pick 6 numbers from 49                         | computed in the script from the stated formula                 |
| 55        | General, with the distance to the Moon in Science and space | Written by hand                                                                                                                   | Height of the Eiffel Tower                             | `questions/sample.ts`                                          |

Each question in the file carries a `source` line naming the dataset, the commit and the file,
or the formula. That line is for whoever maintains the bank. Players see the short `note`
("World Bank", "C(49, 6)") when the answer comes out.

## What was checked

- Populations are checked against a second source. A country's World Bank population is kept only
  if Our World in Data's figure for the same year is within 5%. 9 of the 192 candidates were left
  out by that rule or for lack of a second figure.
- The script refuses to write a bank with a repeated id, an empty text, a number question without a
  unit or with an answer outside the price grid's range, or a multiple-choice answer that is not
  one of its options. A server test loads a file of this shape.
- Computed answers come from the expressions in the script (factorials and binomials in exact
  integer arithmetic, primes by a sieve, unit conversions from their legal definitions), not typed
  in.
- About 50 questions were read by eye against what is commonly published, among them France's area,
  population and GDP, China's CO₂, the melting point of gold, the distance to Sirius and Vega, and
  the diameter of Mars. None looked wrong.

## Licences

The licences come from the repositories, at the commits the script pins. `mledoze/countries` is
under the ODbL. `datasets/population` declares ODC-PDDL and `datasets/gdp` CC BY 4.0, both for
World Bank data. Our World in Data publishes under CC BY 4.0 and keeps third-party data under its
own terms. `Periodic-Table-JSON` is under CC BY-SA 3.0 and the HYG database under CC BY-SA 4.0.
The planet and moon figures are NASA's and NASA/JPL-Caltech's, which NASA allows to be reused
freely. The browser version on GitHub Pages publishes a bank built by this script, and every
question in it names its dataset in its `source` line.
