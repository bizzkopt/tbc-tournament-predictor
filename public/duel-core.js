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

  function periodSynergySignal(record) {
    const matches = Math.max(0, Number(record?.matches) || 0);
    if (!matches) return 0;
    const wins = Math.max(0, Number(record?.wins) || 0);
    const posteriorRate = (wins + 2) / (matches + 4);
    const reliability = matches / (matches + 6);
    return (posteriorRate - 0.5) * 2 * reliability;
  }

  function recordSynergySignal(record) {
    if (!record?.matches) return 0;
    return periodSynergySignal(record) * 0.65
      + periodSynergySignal(record.tbc2) * 0.25
      + periodSynergySignal(record.last365) * 0.1;
  }

  function recordFrom(records, key) {
    if (!records || !key) return null;
    return typeof records.get === "function" ? records.get(key) : records[key];
  }

  function teamSynergy({ pairRecords, rosterRecords, memberKeys, format }) {
    const size = rosterSize(format);
    const keys = [...new Set((memberKeys || []).filter(Boolean))].sort();
    if (size === 1 || keys.length !== size) {
      return { adjustment: 0, recordedPairs: 0, totalPairs: 0, pairMatchSamples: 0, exactMatches: 0 };
    }

    const pairSignals = [];
    let pairMatchSamples = 0;
    for (let left = 0; left < keys.length; left += 1) {
      for (let right = left + 1; right < keys.length; right += 1) {
        const record = recordFrom(pairRecords, `${format}|${[keys[left], keys[right]].sort().join("|")}`);
        if (!record?.matches) continue;
        pairSignals.push(recordSynergySignal(record));
        pairMatchSamples += Number(record.matches) || 0;
      }
    }

    const exactRecord = recordFrom(rosterRecords, `${format}|${keys.join("|")}`);
    const pairSignal = pairSignals.length
      ? pairSignals.reduce((sum, value) => sum + value, 0) / pairSignals.length
      : 0;
    const exactSignal = recordSynergySignal(exactRecord);
    let signal = pairSignal;
    if (size === 3 && exactRecord?.matches) signal = pairSignal * 0.45 + exactSignal * 0.55;

    const cap = size === 2 ? 65 : 55;
    return {
      adjustment: Math.round(Math.max(-cap, Math.min(cap, signal * 80)) * 10) / 10,
      recordedPairs: pairSignals.length,
      totalPairs: size * (size - 1) / 2,
      pairMatchSamples,
      exactMatches: Number(exactRecord?.matches) || 0,
    };
  }

  return {
    normalizeName,
    seriesWinProbability,
    projectedSeries,
    simulateSeries,
    searchPlayers,
    rosterSize,
    teamRating,
    periodSynergySignal,
    recordSynergySignal,
    teamSynergy,
  };
});
