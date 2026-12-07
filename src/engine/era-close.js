// The night's points as the Era check reads them (rules 402.2, 402.3; closeEraStatements in src/engine/host.ts). 402.3 decides the Era on everyone's points
// after everything else the night does, and 402.2 names the first player given the points that reach the winning score. The game's dayEnd hook walks `given`
// from `before` and crowns the first player whose running total reaches it, so a player who passed it and lost points later that night (a night rule's
// negative points) would be crowned on a score they no longer have. Each player's points are therefore made non-decreasing first, in the order given: a
// loss is taken off that player's latest earlier gains, and what is left of it off where they started. Every player then ends where the night left them,
// passes the winning score at most once, and only if they end at or above it, and the order between players is the order the points were given.

/**
 * `final`: each player's score now, {player: score}. `rows`: the night's points in the order given, [{player, delta}]. Returns {before, given}: `given` holds
 * only gains (none of 0), and before[p] + p's gains = final[p] for every player. @rule 402.2, 402.3
 */
export function finalGiven(final, rows) {
  const before = { ...final };
  const given = [];
  for (const r of rows) {
    if (!Object.hasOwn(before, r.player) || !Number.isInteger(r.delta) || r.delta === 0) continue;
    // A gain: the player started that much lower.
    if (r.delta > 0) { before[r.player] -= r.delta; given.push({ player: r.player, delta: r.delta }); continue; }
    // A loss comes off their latest earlier gains (each then counted that much less, so they started that much higher); what is left of it, off where they
    // started, which cancels it: the night's total for them is unchanged either way.
    let loss = -r.delta;
    for (let i = given.length - 1; i >= 0 && loss > 0; i--) {
      if (given[i].player !== r.player) continue;
      const take = Math.min(loss, given[i].delta);
      given[i].delta -= take; loss -= take;
      before[r.player] += take;
    }
  }
  return { before, given: given.filter((g) => g.delta > 0) };
}
