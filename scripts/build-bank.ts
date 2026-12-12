// Builds a large question bank from open datasets, for a server's private QUESTION_BANK.
//
//   node scripts/build-bank.ts [--out data/bank.json] [--cache .cache/bank]
//
// Every figure comes from a file downloaded from a pinned commit and checked against a pinned
// SHA-256, or is computed here from a stated formula. Nothing is typed in from memory except
// the hand-written sample in questions/sample.ts, which is included as it is.
//
// The output is meant to stay out of the repository: the server reads it through
// QUESTION_BANK, and a bank nobody can browse is what makes rated play mean something.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { type BankQuestion, SAMPLE_BANK } from "../questions/sample.ts";

interface Source {
  repo: string;
  commit: string;
  path: string;
  sha256: string;
  /** Where the numbers come from, as shown to players at settlement. */
  credit: string;
}

const SOURCES = {
  countries: {
    repo: "mledoze/countries",
    commit: "5d15c0ff8c87ef2f1f8e944093522d4b2de2dd5b",
    path: "countries.json",
    sha256: "c48c0d479fc71799c8f5b1b1a6eee4a4a6a86f626c29b9db62b542bf1b8d8741",
    credit: "mledoze/countries",
  },
  population: {
    repo: "datasets/population",
    commit: "89691a9bf36a2fb049eecedd6414d6324413d4c9",
    path: "data/population.csv",
    sha256: "6d7c008acfdb28e920e268b10a15e64839d4308c3e24d767e84635e5a5e895f6",
    credit: "World Bank, SP.POP.TOTL",
  },
  gdp: {
    repo: "datasets/gdp",
    commit: "6bf66ac75462918c55c895cc1968b17d8b541e1d",
    path: "data/gdp.csv",
    sha256: "163b0b60d993566b2ab6266e527c0f66d9215660de457d1794c06d0e9fae1c61",
    credit: "World Bank, NY.GDP.MKTP.CD (current US$)",
  },
  co2: {
    repo: "owid/co2-data",
    commit: "22d9a01321ddec951b36f2bfc66e05dc6ad50ad8",
    path: "owid-co2-data.csv",
    sha256: "300fb68fe6b0d514ed7f5cf773df77d7e24a495438d84b76e2f39eba1584a0f7",
    credit: "Global Carbon Budget, via Our World in Data",
  },
  energy: {
    repo: "owid/energy-data",
    commit: "f8de88a4f6f9cab44f1cf606047cbd6c4414042c",
    path: "owid-energy-data.csv",
    sha256: "266f2e2baad7975351bc9bb4aa061d22b1da9fe4c47d51d2ac6071e01e171f76",
    credit: "Ember and Energy Institute, via Our World in Data",
  },
  elements: {
    repo: "Bowserinator/Periodic-Table-JSON",
    commit: "a4859536499c2cb7ddf2666d8273e4ec98084d0a",
    path: "PeriodicTableJSON.json",
    sha256: "e34d5ea4c20c3fd5c51cef52360d1527e4fbdcaebc141f3b74f4dabd3d910638",
    credit: "Periodic-Table-JSON",
  },
  planets: {
    repo: "devstronomy/nasa-data-scraper",
    commit: "d66b886c6f3715b0474651fed850e9da2c38fe5c",
    path: "data/json/planets.json",
    sha256: "b04b9dd0ae2acc2761b4630eb4bc4b34059b196bba5444df5d30495e9a93f259",
    credit: "NASA Planetary Fact Sheet",
  },
  satellites: {
    repo: "devstronomy/nasa-data-scraper",
    commit: "d66b886c6f3715b0474651fed850e9da2c38fe5c",
    path: "data/json/satellites.json",
    sha256: "e1dff3985fc1004159b8a93292d80faf11b90a096da4977d6f41b982cc4845e9",
    credit: "NASA/JPL satellite physical parameters",
  },
  stars: {
    repo: "astronexus/HYG-Database",
    commit: "c7f7f883fe678cc7680169a50ccd7dcc49b060ce",
    path: "hyg/CURRENT/hygdata_v41.csv",
    sha256: "d9f69fd86bbf90a4e4d52b4c5c53eacfa6dfc0bfdef85bfd94f095e0bebe4ebd",
    credit: "HYG star database v4.1",
  },
} satisfies Record<string, Source>;

const { values: args } = parseArgs({
  options: {
    out: { type: "string", default: "data/bank.json" },
    cache: { type: "string", default: ".cache/bank" },
  },
});

async function load(key: keyof typeof SOURCES): Promise<string> {
  const source: Source = SOURCES[key];
  const file = join(args.cache, `${key}-${source.commit.slice(0, 8)}`);
  if (!existsSync(file)) {
    const url = `https://raw.githubusercontent.com/${source.repo}/${source.commit}/${source.path}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    mkdirSync(args.cache, { recursive: true });
    writeFileSync(file, new Uint8Array(await response.arrayBuffer()));
  }
  const bytes = readFileSync(file);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (sha !== source.sha256) {
    throw new Error(`${key}: the file at ${source.repo}@${source.commit.slice(0, 8)} has changed`);
  }
  return bytes.toString("utf8");
}

/** Parses CSV with quoted fields into rows keyed by the header. */
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length > 0) rows.push([...row, field]);
  const [header, ...body] = rows;
  return body.map((cells) => Object.fromEntries(header!.map((name, i) => [name, cells[i] ?? ""])));
}

const bank: BankQuestion[] = [];
const counts: Record<string, number> = {};
function add(kind: string, question: BankQuestion & { source: string }): void {
  bank.push(question);
  counts[kind] = (counts[kind] ?? 0) + 1;
}
const provenance = (key: keyof typeof SOURCES) => {
  const s: Source = SOURCES[key];
  return `${s.credit}; ${s.repo}@${s.commit.slice(0, 8)}/${s.path}`;
};

// ---------------------------------------------------------------------------------------
// Countries: area, population, GDP, CO2, electricity.
// ---------------------------------------------------------------------------------------
interface Country {
  cca3: string;
  unMember: boolean;
  area: number;
  name: { common: string };
  capital?: string[];
  region: string;
  subregion: string;
}
const countries = (JSON.parse(await load("countries")) as Country[])
  .filter((country) => country.unMember)
  .sort((a, b) => a.cca3.localeCompare(b.cca3));
/** Countries whose name takes "the" inside a sentence ("Area of the Netherlands"). */
const WITH_THE = new Set("ARE BHS CAF COD COM DOM GBR GMB MDV MHL NLD PHL SLB SYC USA".split(" "));
const sentenceName = (country: Country): string =>
  country.cca3 === "COG"
    ? "the Republic of the Congo"
    : WITH_THE.has(country.cca3)
      ? `the ${country.name.common}`
      : country.name.common;
const nameOf = new Map(countries.map((country) => [country.cca3, sentenceName(country)]));
/** Questions already in the hand-written sample, so the bank does not ask them twice. */
const SAMPLE_COUNTRIES = new Set(["MAR"]);

for (const country of countries) {
  if (!(country.area > 0)) continue;
  add("country area", {
    id: `area-${country.cca3}`,
    text: `Area of ${sentenceName(country)}`,
    unit: "km²",
    answer: country.area,
    source: provenance("countries"),
  });
}

// Capitals, as multiple choice: the right capital and three from nearby countries (the same
// subregion first, then the region), in alphabetical order. A country with more than one
// capital is left out.
const capitalOf = new Map(
  countries.filter((c) => c.capital?.length === 1).map((c) => [c.cca3, c.capital![0]!]),
);
for (const country of countries) {
  const right = capitalOf.get(country.cca3);
  if (!right) continue;
  const near = (key: "subregion" | "region") =>
    countries.filter(
      (c) => c.cca3 !== country.cca3 && c[key] === country[key] && capitalOf.has(c.cca3),
    );
  const pool = [...near("subregion"), ...near("region")].map((c) => capitalOf.get(c.cca3)!);
  const unique = [...new Set(pool)].filter((name) => name !== right);
  // A fixed rotation picks the three, so the file is the same on every run.
  const start = [...country.cca3].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const ownSub = near("subregion").length;
  const from = ownSub >= 3 ? unique.slice(0, ownSub) : unique;
  const wrong = [0, 1, 2].map((i) => from[(start + i) % from.length]!);
  if (new Set(wrong).size < 3) continue;
  const options = [right, ...wrong].sort((a, b) => a.localeCompare(b));
  add("capital", {
    id: `capital-${country.cca3}`,
    text: `Capital of ${sentenceName(country)}`,
    unit: "",
    answer: options.indexOf(right),
    options,
    source: provenance("countries"),
  });
}

/** value[code] for one year of a World Bank style file: Country Code, Year, Value. */
function worldBank(text: string, year: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of parseCsv(text)) {
    const value = Number(row.Value);
    if (Number(row.Year) === year && row.Value !== "" && value > 0) {
      out.set(row["Country Code"]!, value);
    }
  }
  return out;
}
/** value[iso code] for one year and one column of an Our World in Data file. */
function owid(rows: Record<string, string>[], year: number, column: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of rows) {
    const value = Number(row[column]);
    if (Number(row.year) === year && row[column] !== "" && value > 0) out.set(row.iso_code!, value);
  }
  return out;
}

const POPULATION_YEAR = 2024;
const population = worldBank(await load("population"), POPULATION_YEAR);
const co2Rows = parseCsv(await load("co2"));
// Two independent sources for the same quantity: keep a population only when they agree.
const otherPopulation = owid(co2Rows, POPULATION_YEAR, "population");
let disagreed = 0;
for (const country of countries) {
  const value = population.get(country.cca3);
  const other = otherPopulation.get(country.cca3);
  if (!value || SAMPLE_COUNTRIES.has(country.cca3)) continue;
  if (!other || Math.abs(Math.log(value / other)) > Math.log(1.05)) {
    disagreed += 1;
    continue;
  }
  add("country population", {
    id: `pop-${country.cca3}-${POPULATION_YEAR}`,
    text: `Population of ${sentenceName(country)} in ${POPULATION_YEAR}`,
    unit: "people",
    answer: value,
    note: "World Bank",
    source: provenance("population"),
  });
}

/** The `count` largest entries that belong to a UN member, by value. */
function largest(values: Map<string, number>, count: number): [string, number][] {
  return [...values]
    .filter(([code]) => nameOf.has(code))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, count);
}

const GDP_YEAR = 2024;
for (const [code, value] of largest(worldBank(await load("gdp"), GDP_YEAR), 120)) {
  add("country GDP", {
    id: `gdp-${code}-${GDP_YEAR}`,
    text: `GDP of ${nameOf.get(code)} in ${GDP_YEAR}`,
    unit: "US dollars",
    answer: Math.round(value),
    note: "World Bank, current prices",
    source: provenance("gdp"),
  });
}

const CO2_YEAR = 2024;
for (const [code, value] of largest(owid(co2Rows, CO2_YEAR, "co2"), 80)) {
  add("country CO2", {
    id: `co2-${code}-${CO2_YEAR}`,
    text: `CO₂ emitted by ${nameOf.get(code)} in ${CO2_YEAR}, from fossil fuels and industry`,
    unit: "million tonnes",
    answer: value,
    note: "Global Carbon Budget",
    source: provenance("co2"),
  });
}

const POWER_YEAR = 2023;
const energyRows = parseCsv(await load("energy"));
for (const [code, value] of largest(owid(energyRows, POWER_YEAR, "electricity_generation"), 80)) {
  add("country electricity", {
    id: `power-${code}-${POWER_YEAR}`,
    text: `Electricity generated in ${nameOf.get(code)} in ${POWER_YEAR}`,
    unit: "terawatt-hours",
    answer: value,
    note: "Ember and Energy Institute",
    source: provenance("energy"),
  });
}

// ---------------------------------------------------------------------------------------
// Chemical elements people have heard of.
// ---------------------------------------------------------------------------------------
interface Element {
  name: string;
  symbol: string;
  atomic_mass: number | null;
  melt: number | null;
  boil: number | null;
  density_g_cm3: number | null;
  phase: string;
}
const FAMILIAR = new Set(
  "H He Li C N O F Ne Na Mg Al Si P S Cl Ar K Ca Ti Cr Mn Fe Co Ni Cu Zn Ga Ge As Br Kr Ag Sn I Xe Cs Ba W Pt Au Hg Pb Bi Rn Ra U Pu".split(
    " ",
  ),
);
const elements = (JSON.parse(await load("elements")) as { elements: Element[] }).elements;
for (const element of elements.filter((e) => FAMILIAR.has(e.symbol))) {
  const name = element.name.toLowerCase();
  const source = provenance("elements");
  const { melt, boil } = element;
  if (melt && boil && melt === boil) {
    // Carbon and arsenic turn straight from solid to gas at atmospheric pressure.
    add("element", {
      id: `sublime-${element.symbol}`,
      text: `Temperature at which ${name} sublimes at atmospheric pressure`,
      unit: "kelvin",
      answer: melt,
      source,
    });
  } else {
    if (melt) {
      add("element", {
        id: `melt-${element.symbol}`,
        text: `Melting point of ${name}`,
        unit: "kelvin",
        answer: melt,
        source,
      });
    }
    if (boil) {
      add("element", {
        id: `boil-${element.symbol}`,
        text: `Boiling point of ${name}`,
        unit: "kelvin",
        answer: boil,
        source,
      });
    }
  }
  if (element.density_g_cm3) {
    const gas = element.phase === "Gas";
    add("element", {
      id: `density-${element.symbol}`,
      text: `Density of ${name}${gas ? " gas at 0 °C and 1 atmosphere" : ""}`,
      unit: "grams per cm³",
      answer: element.density_g_cm3,
      source,
    });
  }
  if (element.atomic_mass) {
    add("element", {
      id: `mass-${element.symbol}`,
      text: `Standard atomic mass of ${name}`,
      unit: "atomic mass units",
      answer: Number(element.atomic_mass.toPrecision(6)),
      source,
    });
  }
}

// ---------------------------------------------------------------------------------------
// The solar system and the bright stars.
// ---------------------------------------------------------------------------------------
type Planet = Record<string, number> & { name: string };
const planets = JSON.parse(await load("planets")) as Planet[];
const PLANET_FACTS: [key: string, text: (p: string) => string, unit: string, scale: number][] = [
  ["mass", (p) => `Mass of ${p}`, "kg", 1e24],
  ["diameter", (p) => `Diameter of ${p}`, "km", 1],
  ["distanceFromSun", (p) => `Average distance from the Sun to ${p}`, "km", 1e6],
  ["orbitalPeriod", (p) => `Time ${p} takes to orbit the Sun`, "Earth days", 1],
  ["lengthOfDay", (p) => `Length of a solar day on ${p}`, "hours", 1],
  ["gravity", (p) => `Surface gravity of ${p}`, "m/s²", 1],
  ["escapeVelocity", (p) => `Escape velocity of ${p}`, "km/s", 1],
  ["density", (p) => `Mean density of ${p}`, "kg/m³", 1],
];
for (const planet of planets) {
  // The hand-written sample already asks about the Earth.
  if (planet.name === "Earth") continue;
  for (const [key, text, unit, scale] of PLANET_FACTS) {
    const value = planet[key];
    if (!(typeof value === "number" && value > 0)) continue;
    add("planet", {
      id: `planet-${planet.name.toLowerCase()}-${key}`,
      text: text(planet.name),
      unit,
      // The fact sheet gives 3 or 4 figures; scaling must not invent more.
      answer: Number((value * scale).toPrecision(6)),
      note: planet.name === "Pluto" ? "A dwarf planet since 2006" : undefined,
      source: provenance("planets"),
    });
  }
  if (typeof planet.meanTemperature === "number") {
    add("planet", {
      id: `planet-${planet.name.toLowerCase()}-temperature`,
      text: `Mean temperature of ${planet.name}`,
      unit: "kelvin",
      answer: Number((planet.meanTemperature + 273.15).toPrecision(4)),
      note: `${planet.meanTemperature} °C`,
      source: provenance("planets"),
    });
  }
}

const MOONS = new Set(
  "Phobos Deimos Io Europa Ganymede Callisto Titan Enceladus Mimas Rhea Iapetus Dione Tethys Triton Titania Oberon Miranda Charon".split(
    " ",
  ),
);
const satellites = JSON.parse(await load("satellites")) as {
  name: string;
  planetId: number;
  radius: number;
}[];
for (const moon of satellites.filter((s) => MOONS.has(s.name) && s.radius > 0)) {
  const planet = planets.find((p) => p.id === moon.planetId)!;
  add("moon", {
    id: `moon-${moon.name.toLowerCase()}`,
    text: `Mean radius of ${moon.name}, a moon of ${planet.name}`,
    unit: "km",
    answer: moon.radius,
    source: provenance("satellites"),
  });
}

const LIGHT_YEARS_PER_PARSEC = 3.2615637769;
const stars = parseCsv(await load("stars"))
  .filter((star) => star.proper && star.proper !== "Sol" && Number(star.dist) > 0)
  .filter((star) => Number(star.mag) < 2 && Number(star.dist) < 100_000)
  .sort((a, b) => Number(a.mag) - Number(b.mag));
for (const star of stars) {
  add("star", {
    id: `star-${star.proper!.toLowerCase().replace(/[^a-z]+/g, "-")}`,
    text: `Distance from the Sun to the star ${star.proper}`,
    unit: "light years",
    answer: Number((Number(star.dist) * LIGHT_YEARS_PER_PARSEC).toPrecision(4)),
    note: "Parallax distance",
    approximate: true,
    source: provenance("stars"),
  });
}

// ---------------------------------------------------------------------------------------
// Computed: counting, time, units. Each answer is worked out by the expression beside it.
// ---------------------------------------------------------------------------------------
const factorial = (n: number): bigint => (n <= 1 ? 1n : BigInt(n) * factorial(n - 1));
const choose = (n: number, k: number): number =>
  Number(factorial(n) / (factorial(k) * factorial(n - k)));
function primesBelow(limit: number): number {
  const composite = new Uint8Array(limit);
  let count = 0;
  for (let n = 2; n < limit; n++) {
    if (composite[n]) continue;
    count++;
    for (let multiple = n * n; multiple < limit; multiple += n) composite[multiple] = 1;
  }
  return count;
}
function fibonacci(n: number): bigint {
  let [a, b] = [0n, 1n];
  for (let i = 0; i < n; i++) [a, b] = [b, a + b];
  return a;
}
const divisors = (n: number) =>
  Array.from({ length: n }, (_, i) => i + 1).filter((d) => n % d === 0).length;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0);

const POUND_KG = 0.45359237;
const INCH_M = 0.0254;
const FOOT_M = 12 * INCH_M;
const MILE_M = 5280 * FOOT_M;
const GALLON_L = 231 * (INCH_M * 10) ** 3;
const LIGHT_M_S = 299_792_458;
const AU_M = 149_597_870_700;

const COMPUTED: [id: string, text: string, unit: string, answer: number, how: string][] = [
  ["sec-day", "Seconds in a day", "seconds", 24 * 3600, "24 × 3600"],
  ["sec-week", "Seconds in a week", "seconds", 7 * 24 * 3600, "7 × 24 × 3600"],
  ["min-week", "Minutes in a week", "minutes", 7 * 24 * 60, "7 × 24 × 60"],
  ["min-year", "Minutes in a 365-day year", "minutes", 365 * 24 * 60, "365 × 24 × 60"],
  ["sec-leap", "Seconds in a leap year", "seconds", 366 * 86400, "366 × 86 400"],
  ["ms-day", "Milliseconds in a day", "milliseconds", 86_400_000, "86 400 × 1000"],
  [
    "days-century",
    "Days from 1 January 2001 to 31 December 2100",
    "days",
    36_524,
    "100 × 365 + 24 leap days",
  ],
  ["hours-80", "Hours in 80 years of 365.25 days", "hours", 80 * 365.25 * 24, "80 × 365.25 × 24"],
  [
    "sec-80",
    "Seconds in 80 years of 365.25 days",
    "seconds",
    80 * 365.25 * 86400,
    "80 × 365.25 × 86 400",
  ],
  [
    "breaths-day",
    "Breaths in a day at 15 breaths a minute",
    "breaths",
    15 * 60 * 24,
    "15 × 60 × 24",
  ],
  ["min-feb", "Minutes in February of a leap year", "minutes", 29 * 24 * 60, "29 × 24 × 60"],
  [
    "weeks-80",
    "Whole weeks in 80 years of 365.25 days",
    "weeks",
    Math.floor((80 * 365.25) / 7),
    "⌊80 × 365.25 ÷ 7⌋",
  ],
  ["fact-10", "Ways to line up 10 people", "ways", Number(factorial(10)), "10!"],
  ["fact-12", "Orders in which 12 songs can be played", "orders", Number(factorial(12)), "12!"],
  ["fact-20", "Ways to line up 20 people", "ways", Number(factorial(20)), "20!"],
  ["fact-8", "Ways to seat 8 people in a row", "ways", Number(factorial(8)), "8!"],
  ["lotto-49", "Ways to pick 6 numbers from 49", "ways", choose(49, 6), "C(49, 6)"],
  [
    "euromillions",
    "Possible EuroMillions tickets, 5 numbers from 50 and 2 stars from 12",
    "tickets",
    choose(50, 5) * choose(12, 2),
    "C(50, 5) × C(12, 2)",
  ],
  [
    "bridge",
    "Different 13-card bridge hands from a 52-card deck",
    "hands",
    choose(52, 13),
    "C(52, 13)",
  ],
  ["pins", "Possible 4-digit PIN codes", "codes", 10 ** 4, "10⁴"],
  [
    "pass-8",
    "Possible 8-letter passwords using only the 26 lowercase letters",
    "passwords",
    26 ** 8,
    "26⁸",
  ],
  [
    "mississippi",
    "Distinct arrangements of the letters of MISSISSIPPI",
    "arrangements",
    Number(factorial(11) / (factorial(4) * factorial(4) * factorial(2))),
    "11! ÷ (4! × 4! × 2!)",
  ],
  [
    "chess-rect",
    "Rectangles of any size on a chessboard",
    "rectangles",
    choose(9, 2) ** 2,
    "C(9, 2)²",
  ],
  [
    "handshakes",
    "Handshakes if 100 people each shake hands once with everyone else",
    "handshakes",
    choose(100, 2),
    "C(100, 2)",
  ],
  ["diagonals", "Diagonals of a 20-sided polygon", "diagonals", (20 * 17) / 2, "20 × 17 ÷ 2"],
  ["subsets-20", "Subsets of a set of 20 things", "subsets", 2 ** 20, "2²⁰"],
  ["coins-10", "Possible outcomes of 10 coin flips in a row", "outcomes", 2 ** 10, "2¹⁰"],
  ["dice-5", "Possible outcomes of rolling 5 dice, order counted", "outcomes", 6 ** 5, "6⁵"],
  ["plates", "Number plates of 3 letters then 3 digits", "plates", 26 ** 3 * 10 ** 3, "26³ × 10³"],
  ["ipv4", "Possible IPv4 addresses", "addresses", 2 ** 32, "2³²"],
  ["int-64", "Values a 64-bit integer can take", "values", 2 ** 64, "2⁶⁴"],
  ["mac", "Possible 48-bit MAC addresses", "addresses", 2 ** 48, "2⁴⁸"],
  ["rgb", "Colours in 24-bit RGB", "colours", 2 ** 24, "2²⁴"],
  ["bits-mb", "Bits in a megabyte of 10⁶ bytes", "bits", 8e6, "8 × 10⁶"],
  ["px-4k", "Pixels in a 3840 × 2160 frame", "pixels", 3840 * 2160, "3840 × 2160"],
  ["px-1080", "Pixels in a 1920 × 1080 frame", "pixels", 1920 * 1080, "1920 × 1080"],
  ["sum-100", "Sum of the whole numbers from 1 to 100", "", sum(range(1, 100)), "100 × 101 ÷ 2"],
  [
    "sum-1000",
    "Sum of the whole numbers from 1 to 1000",
    "",
    sum(range(1, 1000)),
    "1000 × 1001 ÷ 2",
  ],
  [
    "squares-100",
    "Sum of the squares of the whole numbers from 1 to 100",
    "",
    sum(range(1, 100).map((n) => n * n)),
    "100 × 101 × 201 ÷ 6",
  ],
  ["primes-100", "Prime numbers below 100", "primes", primesBelow(100), "counted with a sieve"],
  ["primes-1000", "Prime numbers below 1000", "primes", primesBelow(1000), "counted with a sieve"],
  [
    "primes-million",
    "Prime numbers below one million",
    "primes",
    primesBelow(1_000_000),
    "counted with a sieve",
  ],
  [
    "wheat",
    "Grains on a chessboard with 1 on the first square, doubling each square",
    "grains",
    2 ** 64 - 1,
    "2⁶⁴ − 1",
  ],
  ["pow-3-20", "3 to the power 20", "", 3 ** 20, "3²⁰"],
  ["pow-7-7", "7 to the power 7", "", 7 ** 7, "7⁷"],
  [
    "digits-2-1000",
    "Digits in 2 to the power 1000",
    "digits",
    String(2n ** 1000n).length,
    "counted",
  ],
  ["digits-100f", "Digits in 100 factorial", "digits", String(factorial(100)).length, "counted"],
  [
    "zeros-100f",
    "Zeros at the end of 100 factorial",
    "zeros",
    String(factorial(100)).match(/0+$/)![0].length,
    "counted",
  ],
  [
    "fib-50",
    "The 50th Fibonacci number, counting 1, 1, 2, 3, 5 …",
    "",
    Number(fibonacci(50)),
    "computed",
  ],
  [
    "divisors-million",
    "Whole numbers that divide one million exactly",
    "divisors",
    divisors(1_000_000),
    "7 × 7, from 2⁶ × 5⁶",
  ],
  [
    "palindromes-5",
    "Five-digit numbers that read the same backwards",
    "numbers",
    9 * 10 * 10,
    "9 × 10 × 10",
  ],
  [
    "mult-7",
    "Whole numbers from 1 to 1000 divisible by 7",
    "numbers",
    Math.floor(1000 / 7),
    "⌊1000 ÷ 7⌋",
  ],
  [
    "angles-12",
    "Sum of the interior angles of a 12-sided polygon",
    "degrees",
    (12 - 2) * 180,
    "(12 − 2) × 180",
  ],
  ["go-points", "Points on a 19 × 19 Go board", "points", 19 * 19, "19 × 19"],
  ["m-mile", "Metres in a mile", "metres", MILE_M, "5280 ft × 0.3048 m"],
  ["ft-mile", "Feet in a mile", "feet", 5280, "by definition"],
  ["in-mile", "Inches in a mile", "inches", 5280 * 12, "5280 × 12"],
  ["g-pound", "Grams in a pound", "grams", POUND_KG * 1000, "0.453 592 37 kg by definition"],
  ["g-ounce", "Grams in an ounce", "grams", (POUND_KG * 1000) / 16, "a pound ÷ 16"],
  ["kg-ton", "Kilograms in a US ton of 2000 pounds", "kg", 2000 * POUND_KG, "2000 × 0.453 592 37"],
  ["ml-gallon", "Millilitres in a US gallon", "ml", GALLON_L * 1000, "231 cubic inches"],
  [
    "ml-floz",
    "Millilitres in a US fluid ounce",
    "ml",
    (GALLON_L * 1000) / 128,
    "a US gallon ÷ 128",
  ],
  ["m-nautical", "Metres in a nautical mile", "metres", 1852, "by definition"],
  ["m-furlong", "Metres in a furlong", "metres", 660 * 0.3048, "660 ft × 0.3048 m"],
  [
    "km-parsec",
    "Kilometres in a parsec",
    "km",
    ((648_000 / Math.PI) * AU_M) / 1000,
    "648 000 ÷ π astronomical units",
  ],
  ["m2-acre", "Square metres in an acre", "m²", 43_560 * FOOT_M ** 2, "43 560 square feet"],
  ["acre-mile", "Acres in a square mile", "acres", 640, "5280² ÷ 43 560"],
  ["j-kwh", "Joules in a kilowatt-hour", "joules", 3.6e6, "1000 W × 3600 s"],
  [
    "j-kcal",
    "Joules in a food calorie (kilocalorie)",
    "joules",
    4184,
    "thermochemical calorie × 1000",
  ],
  [
    "w-hp",
    "Watts in a mechanical horsepower",
    "watts",
    550 * FOOT_M * POUND_KG * 9.80665,
    "550 ft·lbf per second",
  ],
  ["pa-atm", "Pascals in a standard atmosphere", "pascals", 101_325, "by definition"],
  [
    "light-sun",
    "Seconds light takes from the Sun to the Earth, at one astronomical unit",
    "seconds",
    AU_M / LIGHT_M_S,
    "149 597 870 700 ÷ 299 792 458",
  ],
  [
    "charges",
    "Electrons needed to make up one coulomb of charge",
    "electrons",
    1 / 1.602176634e-19,
    "1 ÷ 1.602 176 634 × 10⁻¹⁹",
  ],
  ["carats", "Carats in a kilogram", "carats", 5000, "a carat is 0.2 g"],
  ["sq-in-ft", "Square inches in a square foot", "square inches", 144, "12²"],
  ["cm3-m3", "Cubic centimetres in a cubic metre", "cm³", 1e6, "100³"],
  ["cm2-a4", "Area of an A4 sheet", "cm²", 21 * 29.7, "21 × 29.7"],
  ["deg-rad", "Degrees in a radian", "degrees", 180 / Math.PI, "180 ÷ π"],
  ["arcsec", "Arcseconds in a full circle", "arcseconds", 360 * 3600, "360 × 3600"],
  [
    "sq-deg",
    "Square degrees in the whole sky",
    "square degrees",
    (4 * Math.PI * 180 ** 2) / Math.PI ** 2,
    "4π × (180 ÷ π)²",
  ],
  [
    "sphere-l",
    "Litres in a sphere one metre in radius",
    "litres",
    (4 / 3) * Math.PI * 1 * 1000,
    "4/3 π × 1000",
  ],
  ["pitch", "Area of a 105 m by 68 m football pitch", "m²", 105 * 68, "105 × 68"],
  [
    "tennis",
    "Area of a tennis court for doubles, 23.77 m by 10.97 m",
    "m²",
    23.77 * 10.97,
    "23.77 × 10.97",
  ],
  ["basket", "Area of a 28 m by 15 m basketball court", "m²", 28 * 15, "28 × 15"],
  ["monopoly", "Spaces around a Monopoly board", "spaces", 40, "counted"],
  ["scrabble-board", "Squares on a Scrabble board", "squares", 15 * 15, "15 × 15"],
  [
    "snooker",
    "Balls on a snooker table at the start of a frame, cue ball included",
    "balls",
    15 + 6 + 1,
    "15 reds, 6 colours, 1 cue ball",
  ],
  ["hanoi", "Moves to solve the Tower of Hanoi with 10 discs", "moves", 2 ** 10 - 1, "2¹⁰ − 1"],
  ["roulette", "Sum of the numbers on a roulette wheel", "", sum(range(0, 36)), "0 + 1 + … + 36"],
  ["darts", "Sum of the numbers around a dartboard", "", sum(range(1, 20)), "1 + 2 + … + 20"],
  [
    "dominoes",
    "Dots on a full set of double-six dominoes",
    "dots",
    sum(range(0, 6).flatMap((a) => range(a, 6).map((b) => a + b))),
    "summed over the 28 tiles",
  ],
  ["dice-pair", "Dots on a pair of dice", "dots", 2 * sum(range(1, 6)), "2 × 21"],
  ["cards-108", "Cards in two 52-card decks with two jokers each", "cards", 2 * 54, "2 × 54"],
];
for (const [id, text, unit, answer, how] of COMPUTED) {
  add("computed", {
    id: `calc-${id}`,
    text,
    unit: unit || "(a plain number)",
    // Floating-point noise in the last places is not part of the answer.
    answer: Number(answer.toPrecision(12)),
    note: how,
    source: `computed in scripts/build-bank.ts: ${how}`,
  });
}

for (const question of SAMPLE_BANK) {
  add("hand-written sample", { ...question, source: "questions/sample.ts" });
}

// ---------------------------------------------------------------------------------------
// Checks, then the file.
// ---------------------------------------------------------------------------------------
const ids = new Set<string>();
for (const question of bank) {
  const choice = question.options !== undefined;
  const problem = ids.has(question.id)
    ? "a repeated id"
    : choice
      ? !(Number.isInteger(question.answer) && question.answer < question.options!.length)
        ? "an answer that is not one of its options"
        : null
      : !(Number.isFinite(question.answer) && question.answer >= 1e-9 && question.answer <= 1e99)
        ? "an answer out of range"
        : question.text.length < 5 || question.text.length > 200 || !question.unit
          ? "a bad text or unit"
          : null;
  if (problem) throw new Error(`${question.id} has ${problem}`);
  ids.add(question.id);
}

mkdirSync(dirname(args.out), { recursive: true });
writeFileSync(args.out, `${JSON.stringify(bank, null, 1)}\n`);
for (const [kind, count] of Object.entries(counts))
  console.log(`${String(count).padStart(5)}  ${kind}`);
console.log(`${String(bank.length).padStart(5)}  questions written to ${args.out}`);
console.log(
  `${disagreed} populations left out: World Bank and Our World in Data differ by more than 5%, or one has no figure`,
);
