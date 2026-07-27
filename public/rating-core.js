(function exposeRatingCore(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TbcRatingCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createRatingCore() {
  const UNMATCHED_RATING = 900;
  const COMMUNITY_TIER_RATINGS = Object.freeze({
    SS: 1400,
    "SS-": 1375,
    "S+": 1350,
    S: 1325,
    "S-": 1300,
    "A+": 1275,
    A: 1250,
    "A-": 1225,
    "B+": 1200,
    B: 1175,
    "B-": 1150,
    "C+": 1125,
    C: 1100,
    "C-": 1075,
    "D+": 1050,
    D: 1025,
    "D-": 1000,
    "E+": 975,
    E: 950,
    "E-": 925,
    F: 900,
  });

  function emptyStats() {
    return { played: 0, wins: 0, finals: 0, top4: 0, match: { wins: 0, losses: 0 } };
  }

  function selectedStats(player, format) {
    const group = format === "1v1" ? "oneVOne" : "grouped";
    return {
      all: player?.[group] || emptyStats(),
      tbc2: player?.tbc2?.[group] || emptyStats(),
      last365: player?.last365?.[group] || emptyStats(),
      activity: player?.activity?.[group] || null,
    };
  }

  function earlierStats(allTime, recent) {
    return {
      played: Math.max(0, allTime.played - recent.played),
      wins: Math.max(0, allTime.wins - recent.wins),
      finals: Math.max(0, allTime.finals - recent.finals),
      top4: Math.max(0, allTime.top4 - recent.top4),
      match: {
        wins: Math.max(0, allTime.match.wins - recent.match.wins),
        losses: Math.max(0, allTime.match.losses - recent.match.losses),
      },
    };
  }

  function smoothedRate(wins, losses, priorGames) {
    return (wins + priorGames * 0.5) / Math.max(1, wins + losses + priorGames);
  }

  function recentWeight(recentGames) {
    if (!recentGames) return 0;
    return 0.3 + 0.4 * (1 - Math.exp(-recentGames / 25));
  }

  function evidenceConfidence(stats) {
    const games = stats.match.wins + stats.match.losses;
    const evidence = games
      + stats.played * 1.5
      + stats.finals * 12
      + stats.top4 * 4;
    return 1 - Math.exp(-evidence / 18);
  }

  function recentFormPenalty(player, format) {
    if (format !== "1v1") return 0;
    const stats = selectedStats(player, format);
    const earlier = earlierStats(stats.all, stats.tbc2);
    const earlierGames = earlier.match.wins + earlier.match.losses;
    const recentGames = stats.tbc2.match.wins + stats.tbc2.match.losses;
    if (earlierGames < 12 || recentGames < 12) return 0;

    const earlierRate = smoothedRate(earlier.match.wins, earlier.match.losses, 18);
    const recentRate = smoothedRate(stats.tbc2.match.wins, stats.tbc2.match.losses, 14);
    const confidence = Math.min(1, earlierGames / 25) * Math.min(1, recentGames / 25);

    // A sustained TBC2 decline should outweigh titles earned in much older brackets.
    return Math.min(120, Math.max(0, earlierRate - recentRate - 0.04) * 500 * confidence);
  }

  function daysBetween(now, dateText) {
    const date = new Date(`${dateText}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return 0;
    return Math.floor((now - date.getTime()) / 86_400_000);
  }

  function inactivityPenalty(activity, now = Date.now()) {
    const lastActivity = activity?.lastPlayed || activity?.latestWin;
    if (!lastActivity) return 0;
    const inactiveDays = Math.max(0, daysBetween(now, lastActivity) - 90);
    if (!inactiveDays) return 0;
    const entriesAfterWin = Number(activity?.entriesAfterLatestWin || 0);
    const absencePenalty = entriesAfterWin === 0 ? 12 : entriesAfterWin < 3 ? 6 : 0;
    return Math.min(85, inactiveDays * 0.45 + absencePenalty);
  }

  function communityTierRating(tier) {
    const tiers = String(tier || "")
      .split("/")
      .map((entry) => entry.trim().toUpperCase())
      .filter((entry) => Object.hasOwn(COMMUNITY_TIER_RATINGS, entry));
    if (!tiers.length) return null;
    return tiers.reduce((sum, entry) => sum + COMMUNITY_TIER_RATINGS[entry], 0) / tiers.length;
  }

  function communityTierWeight(stats, format) {
    const games = stats.all.match.wins + stats.all.match.losses;
    const evidence = games + stats.all.played * 0.5;
    const baseWeight = format === "1v1" ? 0.14 : 0.08;
    const sparseEvidenceWeight = format === "1v1" ? 0.18 : 0.11;
    return baseWeight + sparseEvidenceWeight * Math.exp(-evidence / 42);
  }

  function soloProofPenalty(player, format) {
    if (format !== "1v1") return 0;
    const solo = player?.oneVOne;
    const grouped = player?.grouped;
    if (!solo || !grouped || solo.played > 8 || solo.wins > 0 || solo.finals > 0 || grouped.wins <= 0) return 0;

    // Team-only titles cannot establish the same confidence in a solo prediction.
    const sparseSoloEvents = Math.max(0, 8 - solo.played);
    return Math.min(340, 240 + grouped.wins * 30 + sparseSoloEvents * 10);
  }

  function empiricalPlayerRating(player, options = {}) {
    const format = options.format || "1v1";
    const stats = selectedStats(player, format);
    if (!stats.all.played) return UNMATCHED_RATING;

    const earlier = earlierStats(stats.all, stats.tbc2);
    const earlierGames = earlier.match.wins + earlier.match.losses;
    const recentGames = stats.tbc2.match.wins + stats.tbc2.match.losses;
    const earlierRate = smoothedRate(earlier.match.wins, earlier.match.losses, 18);
    const currentRate = smoothedRate(stats.tbc2.match.wins, stats.tbc2.match.losses, 14);
    const currentWeight = recentWeight(recentGames);
    const formRate = earlierRate * (1 - currentWeight) + currentRate * currentWeight;

    // Titles are evidence of strength, but match form carries more of the rating.
    const achievement = stats.all.wins * 8
      + stats.tbc2.wins * 12
      + stats.all.finals * 3
      + stats.tbc2.finals * 4
      + stats.all.top4 * 1.5
      + stats.tbc2.top4 * 1.5
      + stats.last365.wins * 2
      + stats.last365.finals * 2
      + stats.last365.top4;
    const evidenceRating = 1100
      + (formRate - 0.5) * 400
      + achievement
      - inactivityPenalty(stats.activity, options.now);
    const confidence = evidenceConfidence(stats.all);
    const rating = UNMATCHED_RATING + (evidenceRating - UNMATCHED_RATING) * confidence;

    return Math.max(UNMATCHED_RATING, Math.min(1500, rating));
  }

  function playerRating(player, options = {}) {
    const format = options.format || "1v1";
    const proofPenalty = soloProofPenalty(player, format);
    const formPenalty = recentFormPenalty(player, format);
    const totalPenalty = proofPenalty + formPenalty;
    const minimumRating = proofPenalty ? 700 : UNMATCHED_RATING;
    const calibration = format === "1v1" ? Number(options.calibrations?.[String(player?.userId)] || 0) : 0;
    if (calibration) return Math.max(minimumRating, calibration - totalPenalty);

    const empirical = empiricalPlayerRating(player, options);
    const tierRating = communityTierRating(player?.communityTier);
    if (tierRating === null) return Math.max(minimumRating, empirical - totalPenalty);

    const tierWeight = communityTierWeight(selectedStats(player, format), format);
    const blended = empirical * (1 - tierWeight) + tierRating * tierWeight;
    return Math.max(minimumRating, Math.min(1500, blended - totalPenalty));
  }

  function playerFormatStats(player, format) {
    const stats = selectedStats(player, format);
    return {
      played: stats.all.played,
      wins: stats.all.wins,
      finals: stats.all.finals,
      top4: stats.all.top4,
      tbc2Wins: stats.tbc2.wins,
      tbc2Finals: stats.tbc2.finals,
      tbc2Top4: stats.tbc2.top4,
      tierRating: communityTierRating(player?.communityTier),
    };
  }

  function tierMatchupRatingShift(aStats, bStats, format, record) {
    if (format !== "1v1") return 0;
    const aTier = aStats?.tierRating;
    const bTier = bStats?.tierRating;
    if (!Number.isFinite(aTier) || !Number.isFinite(bTier)) return 0;

    // When title evidence is similar, current community tiers should separate
    // players whose short-term match records point in the wrong direction.
    const repeatedTie = hasEvenHeadToHead(record);
    const similarAchievements = Math.abs((aStats?.wins || 0) - (bStats?.wins || 0)) <= 1;
    const multiplier = repeatedTie ? 1.6 : similarAchievements ? 1.5 : 0.85;
    const limit = repeatedTie ? 120 : similarAchievements ? 170 : 90;
    return Math.max(-limit, Math.min(limit, (aTier - bTier) * multiplier));
  }

  function titleMismatchTierWeight(highStats, lowStats) {
    const highTier = highStats?.tierRating;
    const lowTier = lowStats?.tierRating;
    if (!Number.isFinite(highTier) || !Number.isFinite(lowTier)) return 0.35;
    return Math.max(0, Math.min(1, (highTier - lowTier) / 250));
  }

  function hasEvenHeadToHead(record) {
    return Boolean(record?.matches >= 4 && record.aWins === record.bWins);
  }

  function titleMismatchRatingShift(aStats, bStats, format, record) {
    if (format !== "1v1") return 0;
    // A repeated tied matchup is stronger evidence than a historical title gap.
    if (hasEvenHeadToHead(record)) return 0;
    const highWins = Math.max(aStats.wins, bStats.wins);
    const lowWins = Math.min(aStats.wins, bStats.wins);
    if (highWins < 5 || lowWins > 1) return 0;

    const aIsStronger = aStats.wins > bStats.wins;
    const high = aIsStronger ? aStats : bStats;
    const low = aIsStronger ? bStats : aStats;
    if (high.finals < low.finals + 4) return 0;

    const shift = (high.wins - low.wins) * 38
      + (high.finals - low.finals) * 9
      + (high.top4 - low.top4) * 2
      + (high.tbc2Wins - low.tbc2Wins) * 8;
    const tierWeight = titleMismatchTierWeight(high, low);
    return (aIsStronger ? 1 : -1) * Math.min(300, shift) * tierWeight;
  }

  function headToHeadRatingShift(record, format) {
    if (!record?.matches) return 0;
    const matches = record.matches;
    const posteriorRate = (record.aWins + 1) / (matches + 2);
    const evidenceWeight = matches / (matches + 6);
    const formatWeight = format === "1v1" ? 1 : 0.6;
    const shift = (posteriorRate - 0.5) * evidenceWeight * 240 * formatWeight;
    return Math.max(-40, Math.min(40, shift));
  }

  function gameProbabilityBreakdown(options) {
    const {
      aRating,
      bRating,
      aStats,
      bStats,
      record,
      format = "1v1",
      influence = 1,
    } = options;
    const titleMismatch = titleMismatchRatingShift(aStats, bStats, format, record);
    const headToHead = headToHeadRatingShift(record, format);
    const tierMatchup = tierMatchupRatingShift(aStats, bStats, format, record);
    const fewerWins = Math.min(aStats.wins, bStats.wins);
    const moreWins = Math.max(aStats.wins, bStats.wins);
    let scale = 800 / influence;
    let maximumChance = 0.82;

    if (fewerWins === 0 && moreWins >= 2) {
      scale *= 0.78;
      maximumChance = 0.94;
    }
    const ratingDifference = aRating - bRating;
    const adjustedDifference = ratingDifference + titleMismatch + headToHead + tierMatchup;
    const rawProbability = 1 / (1 + 10 ** (-adjustedDifference / scale));
    const probability = Math.max(1 - maximumChance, Math.min(maximumChance, rawProbability));
    return {
      probability,
      rawProbability,
      ratingDifference,
      adjustedDifference,
      titleMismatch,
      headToHead,
      tierMatchup,
      scale,
      maximumChance,
      capped: probability !== rawProbability,
    };
  }

  function gameProbability(options) {
    return gameProbabilityBreakdown(options).probability;
  }

  return {
    COMMUNITY_TIER_RATINGS,
    communityTierRating,
    communityTierWeight,
    evidenceConfidence,
    soloProofPenalty,
    recentFormPenalty,
    empiricalPlayerRating,
    inactivityPenalty,
    playerRating,
    playerFormatStats,
    tierMatchupRatingShift,
    hasEvenHeadToHead,
    titleMismatchRatingShift,
    headToHeadRatingShift,
    gameProbabilityBreakdown,
    gameProbability,
  };
});
