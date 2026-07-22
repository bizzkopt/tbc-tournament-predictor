(function exposeCompetitionCore(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TbcCompetitionCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createCompetitionCore() {
  const LABELS = Object.freeze({
    "single-elimination": "Single elimination",
    "double-elimination": "Double elimination",
    "round-robin": "Round robin",
    swiss: "Swiss",
    "free-for-all": "Free for all",
    leaderboard: "Leaderboard",
    "single-race": "Single race",
    "time-trial": "Time trial",
    "grand-prix": "Grand Prix",
    "two-stage": "Two-stage tournament",
  });

  function label(type) {
    return LABELS[type] || "Tournament";
  }

  function pairKey(a, b) {
    const left = String(a?.id || a?.seed || a);
    const right = String(b?.id || b?.seed || b);
    return left < right ? `${left}|${right}` : `${right}|${left}`;
  }

  function roundRobinSchedule(entrants, cycles = 1) {
    if (!Array.isArray(entrants) || entrants.length < 2) return [];
    const field = [...entrants];
    if (field.length % 2) field.push(null);
    const roundsPerCycle = field.length - 1;
    const half = field.length / 2;
    const schedule = [];

    for (let cycle = 0; cycle < Math.max(1, Math.min(3, cycles)); cycle += 1) {
      const rotation = [...field];
      for (let round = 0; round < roundsPerCycle; round += 1) {
        const matches = [];
        for (let index = 0; index < half; index += 1) {
          let a = rotation[index];
          let b = rotation[rotation.length - 1 - index];
          if (!a || !b) continue;
          if ((round + cycle) % 2) [a, b] = [b, a];
          if (cycle % 2) [a, b] = [b, a];
          matches.push({ a, b });
        }
        schedule.push({
          number: cycle * roundsPerCycle + round + 1,
          title: cycles > 1 ? `Cycle ${cycle + 1} - Round ${round + 1}` : `Round ${round + 1}`,
          matches,
        });
        rotation.splice(1, 0, rotation.pop());
      }
    }
    return schedule;
  }

  function buchholz(row, rowsById) {
    let total = 0;
    for (const opponentId of row.opponents || []) total += rowsById.get(opponentId)?.wins || 0;
    return total;
  }

  function rankStandings(rows) {
    const rowsById = new Map(rows.map((row) => [row.entrant.id, row]));
    return [...rows]
      .map((row) => ({ ...row, buchholz: buchholz(row, rowsById) }))
      .sort((a, b) => (
        b.wins - a.wins
        || (b.points ?? b.wins) - (a.points ?? a.wins)
        || b.buchholz - a.buchholz
        || (b.entrant.rating || 0) - (a.entrant.rating || 0)
        || (a.entrant.seed || 0) - (b.entrant.seed || 0)
      ));
  }

  function swissFirstRound(entrants) {
    const seeded = [...entrants].sort((a, b) => a.seed - b.seed);
    const split = Math.ceil(seeded.length / 2);
    const top = seeded.slice(0, split);
    const bottom = seeded.slice(split);
    const matches = [];
    for (let index = 0; index < bottom.length; index += 1) matches.push({ a: top[index], b: bottom[index] });
    return { matches, bye: top.length > bottom.length ? top.at(-1) : null };
  }

  function swissPairings(entrants, rows, playedPairs = new Set(), hadByes = new Set(), roundIndex = 0) {
    if (roundIndex === 0) return swissFirstRound(entrants);
    const ranked = rankStandings(rows);
    const waiting = ranked.map((row) => row.entrant);
    let bye = null;
    if (waiting.length % 2) {
      const reversed = [...waiting].reverse();
      bye = reversed.find((entrant) => !hadByes.has(entrant.id)) || reversed[0];
      waiting.splice(waiting.findIndex((entrant) => entrant.id === bye.id), 1);
    }

    const matches = [];
    while (waiting.length > 1) {
      const a = waiting.shift();
      let opponentIndex = waiting.findIndex((b) => !playedPairs.has(pairKey(a, b)));
      if (opponentIndex < 0) opponentIndex = 0;
      const [b] = waiting.splice(opponentIndex, 1);
      matches.push({ a, b });
    }
    return { matches, bye };
  }

  function defaultSwissRounds(entrantCount) {
    return Math.max(3, Math.ceil(Math.log2(Math.max(2, entrantCount))));
  }

  function isFieldRanking(type) {
    return ["free-for-all", "leaderboard", "single-race", "time-trial", "grand-prix", "two-stage"].includes(type);
  }

  return {
    LABELS,
    defaultSwissRounds,
    isFieldRanking,
    label,
    pairKey,
    rankStandings,
    roundRobinSchedule,
    swissPairings,
  };
});
