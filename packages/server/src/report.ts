// Prints what the stored matches say about points passing between accounts.
//   node packages/server/src/report.ts [data directory, default ./data]
// Two lists: rated matches in which a pair traded mostly with each other far from the book,
// and pairs where the same account gained from the other in every match they shared. Both
// are reasons to look, not proof; see docs/server.md.
import { pairHistories } from "./collusion.ts";
import { Store } from "./store.ts";

const dir = process.argv[2] ?? process.env.DATA_DIR ?? "data";
const store = new Store(dir);
const matches = store.allMatches();
const name = (id: string | null | undefined) => {
  const player = id ? store.player(id) : undefined;
  return player ? `${player.name}${player.username ? ` (${player.username})` : ""}` : "unknown";
};

const rated = matches.filter((match) => match.rated);
console.log(
  `${matches.length} ${matches.length === 1 ? "match" : "matches"} in ${dir}, ${rated.length} rated`,
);

const flagged = rated.flatMap((match) =>
  (match.pairs ?? []).filter((pair) => pair.flagged).map((pair) => ({ match, pair })),
);
console.log(`\nFlagged matches: ${flagged.length}`);
for (const { match, pair } of flagged) {
  const gainer = pair.transfer >= 0 ? pair.a : pair.b;
  const loser = pair.transfer >= 0 ? pair.b : pair.a;
  console.log(
    `  ${new Date(match.endedAt).toISOString().slice(0, 16)}  ${match.id}  ` +
      `${name(match.players[gainer])} gained ${Math.abs(pair.transfer)} from ` +
      `${name(match.players[loser])}: ${pair.lots} lots between them, ${pair.farLots} far from the book`,
  );
}

const oneWay = pairHistories(rated).filter((history) => history.oneWay);
console.log(`\nOne-way pairs: ${oneWay.length}`);
for (const history of oneWay) {
  const [gainer, loser] = history.transfer >= 0 ? [history.a, history.b] : [history.b, history.a];
  console.log(
    `  ${name(gainer)} gained ${Math.abs(history.transfer)} from ${name(loser)} over ` +
      `${history.matches} matches, every one in the same direction; ${history.flagged} flagged`,
  );
}
