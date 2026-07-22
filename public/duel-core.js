(function exposeDuelCore(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TbcDuelCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createDuelCore() {
  const VALID_SERIES = new Set([1, 3, 5, 7]);

  function normalizeName(value) {
    return String(value || "")
      .trim()
      .replace(/^@+/, "")
      .replace(/[\s.\-]+/g, "_")
      .replace(/[^a-z0-9_]/gi, "")
      .toLowerCase();
  }

  function factorial(value) {
    let result = 1;
    for (let number = 2; number <= value; number += 1) result *= number;
    return result;
  }

  function seriesWinProbability(gameChance, bestOf) {
    const length = VALID_SERIES.has(Number(bestOf)) ? Number(bestOf) : 1;
    const chance = Math.max(0, Math.min(1, Number(gameChance) || 0));
    if (length === 1) return chance;
    const gamesToWin = Math.ceil(length / 2);
    let total = 0;
    for (let wins = gamesToWin; wins <= length; wins += 1) {
      const combinations = factorial(length) / (factorial(wins) * factorial(length - wins));
      total += combinations * chance ** wins * (1 - chance) ** (length - wins);
    }
    return total;
  }

  function projectedSeries(gameChance, bestOf) {
    const length = VALID_SERIES.has(Number(bestOf)) ? Number(bestOf) : 1;
    const winsNeeded = Math.ceil(length / 2);
    const chance = Math.max(0, Math.min(1, Number(gameChance) || 0));
    if (chance >= 0.5) {
      return {
        winner: "a",
        aScore: winsNeeded,
        bScore: Math.min(winsNeeded - 1, Math.round((1 - chance) * length)),
      };
    }
    return {
      winner: "b",
      aScore: Math.min(winsNeeded - 1, Math.round(chance * length)),
      bScore: winsNeeded,
    };
  }

  function simulateSeries(gameChance, bestOf, random = Math.random) {
    const length = VALID_SERIES.has(Number(bestOf)) ? Number(bestOf) : 1;
    const winsNeeded = Math.ceil(length / 2);
    const chance = Math.max(0, Math.min(1, Number(gameChance) || 0));
    let aScore = 0;
    let bScore = 0;
    while (aScore < winsNeeded && bScore < winsNeeded) {
      if (random() < chance) aScore += 1;
      else bScore += 1;
    }
    return { winner: aScore > bScore ? "a" : "b", aScore, bScore };
  }

  function searchPlayers(players, query, limit = 8) {
    const needle = normalizeName(query);
    const ranked = [];
    for (const player of players || []) {
      const names = [player.name, ...(player.aliases || [])].filter(Boolean);
      let best = null;
      names.forEach((name, index) => {
        const normalized = normalizeName(name);
        let score = Number.POSITIVE_INFINITY;
        if (!needle) score = index === 0 ? 10 : 11;
        else if (normalized === needle) score = index === 0 ? 0 : 1;
        else if (normalized.startsWith(needle)) score = index === 0 ? 2 : 3;
        else if (normalized.includes(needle)) score = index === 0 ? 4 : 5;
        if (!best || score < best.score) best = { score, matchedName: name };
      });
      if (!best || !Number.isFinite(best.score)) continue;
      ranked.push({
        player,
        matchedName: best.matchedName,
        score: best.score,
      });
    }
    return ranked
      .sort((a, b) => a.score - b.score || (a.player.rank || 999999) - (b.player.rank || 999999)
        || String(a.player.name).localeCompare(String(b.player.name)))
      .slice(0, Math.max(1, limit));
  }

  function rosterSize(format) {
    if (format === "2v2") return 2;
    if (format === "3v3") return 3;
    return 1;
  }

  function teamRating(memberRatings, format, fallback = 900) {
    const size = rosterSize(format);
    const ratings = (memberRatings || [])
      .slice(0, size)
      .map(Number)
      .filter(Number.isFinite);
    while (ratings.length < size) ratings.push(Number(fallback) || 900);
    if (size === 1) return ratings[0];

    const [strongest, ...supporting] = ratings.sort((a, b) => b - a);
    const supportAverage = supporting.reduce((sum, value) => sum + value, 0) / supporting.length;
    const carryWeight = size === 2 ? 0.65 : 0.5;
    return strongest * carryWeight + supportAverage * (1 - carryWeight);
  }

  return {
    normalizeName,
    seriesWinProbability,
    projectedSeries,
    simulateSeries,
    searchPlayers,
    rosterSize,
    teamRating,
  };
});
