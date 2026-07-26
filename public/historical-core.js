(function historicalCoreFactory(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TbcHistoricalCore = api;
}(typeof globalThis !== "undefined" ? globalThis : this, () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  function tournamentSlug(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    try {
      const parts = new URL(raw, "https://challonge.com").pathname.split("/").filter(Boolean);
      const tail = ["standings", "participants"].includes(String(parts.at(-1) || "").toLowerCase())
        ? parts.at(-2)
        : parts.at(-1);
      return String(tail || "").replace(/\.svg$/i, "").toLowerCase();
    } catch {
      const parts = raw.split(/[/?#]/).filter(Boolean);
      return String(parts.at(-1) || "").replace(/\.svg$/i, "").toLowerCase();
    }
  }

  function compareTournament(left, right) {
    return String(left?.date || "").localeCompare(String(right?.date || ""))
      || (Number(left?.order) || 0) - (Number(right?.order) || 0)
      || String(left?.url || "").localeCompare(String(right?.url || ""));
  }

  function isBefore(item, context) {
    if (!item || !context) return false;
    if (tournamentSlug(item.url) === context.slug) return false;
    return compareTournament(item, context) < 0;
  }

  function buildTournamentIndex(players) {
    const index = new Map();
    for (const player of players || []) {
      for (const item of player.history || []) {
        const slug = tournamentSlug(item.url);
        if (!slug || index.has(slug)) continue;
        index.set(slug, {
          slug,
          url: item.url,
          title: item.title || slug,
          date: item.date || "",
          order: Number(item.order) || 0,
          tbcVersion: item.tbcVersion || "",
        });
      }
    }
    return index;
  }

  function emptyStats() {
    return {
      played: 0,
      wins: 0,
      finals: 0,
      top4: 0,
      match: { wins: 0, losses: 0 },
    };
  }

  function addAppearance(stats, appearance) {
    stats.played += 1;
    if (appearance.won) stats.wins += 1;
    if (appearance.finalist) stats.finals += 1;
    if (appearance.finalist || appearance.top4) stats.top4 += 1;
    stats.match.wins += Number(appearance.matchWins) || 0;
    stats.match.losses += Number(appearance.matchLosses) || 0;
  }

  function summarize(history, predicate = () => true) {
    const stats = emptyStats();
    for (const appearance of history || []) {
      if (predicate(appearance)) addAppearance(stats, appearance);
    }
    return stats;
  }

  function activity(history, predicate = () => true) {
    const appearances = (history || []).filter(predicate).sort(compareTournament);
    const wins = appearances.filter((item) => item.won);
    const latestWin = wins.at(-1) || null;
    return {
      lastPlayed: appearances.at(-1)?.date || "",
      latestWin: latestWin?.date || "",
      entriesAfterLatestWin: latestWin
        ? appearances.filter((item) => compareTournament(item, latestWin) > 0).length
        : 0,
    };
  }

  function daysBetween(earlier, later) {
    const start = Date.parse(`${earlier}T00:00:00Z`);
    const end = Date.parse(`${later}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
    return Math.max(0, Math.floor((end - start) / DAY_MS));
  }

  function neutralRating() {
    return {
      hybridRating: 1500,
      hybridCareerRating: 1500,
      hybridMatches: 0,
      hybridStatus: "Unrated",
      hybridUncertainty: 1,
      oneVOneHybridRating: 1500,
      oneVOneHybridMatches: 0,
      oneVOneHybridUncertainty: 1,
      groupedHybridRating: 1500,
      groupedHybridMatches: 0,
      groupedHybridUncertainty: 1,
    };
  }

  function playerSnapshot(player, context) {
    if (!player || !context) return player;
    const allHistory = [...(player.history || [])].sort(compareTournament);
    const history = allHistory.filter((item) => isBefore(item, context));
    const target = allHistory.find((item) => tournamentSlug(item.url) === context.slug);
    const rating = target?.ratingBefore || history.at(-1)?.ratingAfter || neutralRating();
    const contextMs = Date.parse(`${context.date}T00:00:00Z`);
    const cutoffMs = Number.isFinite(contextMs) ? contextMs - 365 * DAY_MS : -Infinity;
    const lastYear = (item) => Date.parse(`${item.date}T00:00:00Z`) >= cutoffMs;
    const oneVOne = (item) => item.teamSize === "1v1";
    const grouped = (item) => item.teamSize !== "1v1";
    const tbc2 = (item) => item.tbcVersion === "tbc2";
    const overall = summarize(history);
    const oneVOneStats = summarize(history, oneVOne);
    const groupedStats = summarize(history, grouped);
    const activityOverall = activity(history);
    const snapshot = {
      ...player,
      rank: 0,
      hybridRank: 0,
      played: overall.played,
      wins: overall.wins,
      finals: overall.finals,
      top4: overall.top4,
      match: overall.match,
      oneVOne: oneVOneStats,
      grouped: groupedStats,
      tbc2: {
        overall: summarize(history, tbc2),
        oneVOne: summarize(history, (item) => tbc2(item) && oneVOne(item)),
        grouped: summarize(history, (item) => tbc2(item) && grouped(item)),
      },
      last365: {
        overall: summarize(history, lastYear),
        oneVOne: summarize(history, (item) => lastYear(item) && oneVOne(item)),
        grouped: summarize(history, (item) => lastYear(item) && grouped(item)),
      },
      activity: {
        overall: activityOverall,
        oneVOne: activity(history, oneVOne),
        grouped: activity(history, grouped),
      },
      history,
      hybridRating: Number(rating.hybridRating) || 1500,
      hybridCareerRating: Number(rating.hybridCareerRating || rating.careerRating) || 1500,
      hybridMatches: Number(rating.hybridMatches) || 0,
      hybridStatus: rating.hybridStatus || "Unrated",
      hybridUncertainty: Number.isFinite(Number(rating.hybridUncertainty))
        ? Number(rating.hybridUncertainty)
        : 1,
      oneVOneHybridRating: Number(rating.oneVOneHybridRating) || 1500,
      oneVOneHybridMatches: Number(rating.oneVOneHybridMatches) || 0,
      oneVOneHybridUncertainty: Number.isFinite(Number(rating.oneVOneHybridUncertainty))
        ? Number(rating.oneVOneHybridUncertainty)
        : 1,
      groupedHybridRating: Number(rating.groupedHybridRating) || 1500,
      groupedHybridMatches: Number(rating.groupedHybridMatches) || 0,
      groupedHybridUncertainty: Number.isFinite(Number(rating.groupedHybridUncertainty))
        ? Number(rating.groupedHybridUncertainty)
        : 1,
      hybridInactivityDays: daysBetween(activityOverall.lastPlayed, context.date),
      historicalAsOf: context.date,
    };
    delete snapshot.communityTier;
    return snapshot;
  }

  function headToHeadRecords(events, context) {
    const records = new Map();
    for (const event of events || []) {
      if (!isBefore(event, context)) continue;
      const keys = [`u:${event.winnerId}`, `u:${event.loserId}`].sort();
      const key = keys.join("|");
      const record = records.get(key) || { aWins: 0, bWins: 0, matches: 0 };
      if (`u:${event.winnerId}` === keys[0]) record.aWins += 1;
      else record.bWins += 1;
      record.matches += 1;
      records.set(key, record);
    }
    return records;
  }

  function emptySynergyRecord() {
    return {
      wins: 0,
      losses: 0,
      matches: 0,
      tournaments: new Set(),
      tbc2: { wins: 0, losses: 0, matches: 0 },
      last365: { wins: 0, losses: 0, matches: 0 },
    };
  }

  function addSynergyRecord(records, key, event, context) {
    const record = records.get(key) || emptySynergyRecord();
    const result = event.won ? "wins" : "losses";
    record[result] += 1;
    record.matches += 1;
    record.tournaments.add(event.url);
    if (event.tbcVersion === "tbc2") {
      record.tbc2[result] += 1;
      record.tbc2.matches += 1;
    }
    if (daysBetween(event.date, context.date) <= 365) {
      record.last365[result] += 1;
      record.last365.matches += 1;
    }
    records.set(key, record);
  }

  function finalizeSynergy(records) {
    for (const record of records.values()) {
      record.tournaments = record.tournaments.size;
    }
  }

  function teamSynergyRecords(events, context) {
    const pairs = new Map();
    const rosters = new Map();
    for (const event of events || []) {
      if (!isBefore(event, context)) continue;
      const memberKeys = [...new Set((event.memberIds || []).map((id) => `u:${id}`))].sort();
      if (memberKeys.length < 2) continue;
      addSynergyRecord(rosters, `${event.format}|${memberKeys.join("|")}`, event, context);
      for (let left = 0; left < memberKeys.length; left += 1) {
        for (let right = left + 1; right < memberKeys.length; right += 1) {
          addSynergyRecord(pairs, `${event.format}|${memberKeys[left]}|${memberKeys[right]}`, event, context);
        }
      }
    }
    finalizeSynergy(pairs);
    finalizeSynergy(rosters);
    return { pairs, rosters, pairCount: pairs.size };
  }

  return {
    tournamentSlug,
    compareTournament,
    isBefore,
    buildTournamentIndex,
    playerSnapshot,
    headToHeadRecords,
    teamSynergyRecords,
  };
}));
