// GET /scoreboard?lang=fr|it|es|all&period=all|week   (public)
//
//   { entries: [{ rank, name, points, you }], you: { points, rank, listed } | null }
//
// `entries` is the top 50 players who opted in (decision 0003), best first, ties sharing a rank.
// `you` is only present for a signed-in caller: their own points, their rank among listed players (null if they
// are not listed), and whether they are listed. It lets the page show your position even outside the top 50.

import { json } from "../http.js";
import { parseBoardQuery } from "../validate.js";
import * as board from "../db/scoreboard.js";
import * as profiles from "../db/profiles.js";

// Kept separate from the handler so it can be tested with a database and no HTTP.
export async function buildBoard({ db, query, user, now }) {
  const top = await board.topPlayers(db, query, now);

  let rank = 0;
  let previous = null;
  const entries = top.map((player, index) => {
    if (player.points !== previous) rank = index + 1; // equal points share the better rank
    previous = player.points;
    return { rank, name: player.name, points: player.points, you: !!user && player.sub === user.sub };
  });

  let you = null;
  if (user) {
    const points = await board.pointsOf(db, user.sub, query, now);
    const listed = (await profiles.getProfile(db, user.sub)).public;
    you = { points, listed, rank: listed && points > 0 ? 1 + (await board.playersAbove(db, query, points, now)) : null };
  }
  return { entries, you };
}

export async function board_({ request, env, user }) {
  const query = parseBoardQuery(new URL(request.url).searchParams);
  return json(await buildBoard({ db: env.DB, query, user, now: Math.floor(Date.now() / 1000) }));
}
export { board_ as board };
