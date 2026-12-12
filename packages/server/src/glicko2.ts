// Glicko-2 ratings (Glickman, "Example of the Glicko-2 system", 2013). A rating comes with a
// deviation (how uncertain it is) and a volatility (how erratic the player's results are).
//
// A match at a table of N players is rated as one result against each other player, each
// weighted 1 / (N - 1), so one match carries one game's worth of evidence however many
// seats the table has.

export interface Rating {
  rating: number;
  deviation: number;
  volatility: number;
}

export interface Opponent {
  rating: number;
  deviation: number;
  /** 1 win, 0.5 draw, 0 loss. */
  score: number;
  weight?: number;
}

export const NEW_PLAYER: Rating = { rating: 800, deviation: 350, volatility: 0.06 };
const SCALE = 173.7178;
/** Constrains how fast volatility changes; the paper suggests 0.3 to 1.2. */
const TAU = 0.5;
const CENTRE = 1500;

export function rate(player: Rating, opponents: Opponent[]): Rating {
  const mu = (player.rating - CENTRE) / SCALE;
  const phi = player.deviation / SCALE;
  if (opponents.length === 0) {
    const grown = Math.sqrt(phi * phi + player.volatility ** 2);
    return { ...player, deviation: Math.min(350, grown * SCALE) };
  }
  let information = 0;
  let surprise = 0;
  for (const opponent of opponents) {
    const weight = opponent.weight ?? 1;
    const phiJ = opponent.deviation / SCALE;
    const g = 1 / Math.sqrt(1 + (3 * phiJ * phiJ) / (Math.PI * Math.PI));
    const expected = 1 / (1 + Math.exp(-g * (mu - (opponent.rating - CENTRE) / SCALE)));
    information += weight * g * g * expected * (1 - expected);
    surprise += weight * g * (opponent.score - expected);
  }
  const v = 1 / information;
  const delta = v * surprise;

  // New volatility: the root of f, found with the Illinois variant of regula falsi.
  const a = Math.log(player.volatility ** 2);
  const f = (x: number) => {
    const ex = Math.exp(x);
    return (
      (ex * (delta * delta - phi * phi - v - ex)) / (2 * (phi * phi + v + ex) ** 2) -
      (x - a) / (TAU * TAU)
    );
  };
  let lower = a;
  let upper: number;
  if (delta * delta > phi * phi + v) {
    upper = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    upper = a - k * TAU;
  }
  let fLower = f(lower);
  let fUpper = f(upper);
  while (Math.abs(upper - lower) > 1e-6) {
    const next = lower + ((lower - upper) * fLower) / (fUpper - fLower);
    const fNext = f(next);
    if (fNext * fUpper <= 0) {
      lower = upper;
      fLower = fUpper;
    } else {
      fLower /= 2;
    }
    upper = next;
    fUpper = fNext;
  }
  const volatility = Math.exp(lower / 2);

  const phiStar = Math.sqrt(phi * phi + volatility * volatility);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * surprise;
  return { rating: muNew * SCALE + CENTRE, deviation: phiNew * SCALE, volatility };
}
