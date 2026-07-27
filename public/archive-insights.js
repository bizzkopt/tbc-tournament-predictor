(function exposeArchiveInsights(root, factory) {
  "use strict";

  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TbcArchiveInsights = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createArchiveInsights() {
  "use strict";

  function clamp(value, minimum = 0, maximum = 100) {
    return Math.min(maximum, Math.max(minimum, Number(value) || 0));
  }

  function logDistance(left, right, scale = 1) {
    return Math.abs(Math.log1p(Number(left) || 0) - Math.log1p(Number(right) || 0)) / scale;
  }

  function formatShare(player) {
    const oneVOne = Number(player?.oneVOne?.played) || 0;
    const grouped = Number(player?.grouped?.played) || 0;
    const total = oneVOne + grouped;
    return total ? oneVOne / total : 0.5;
  }

  function formatLabel(player) {
    const share = formatShare(player);
    if (share >= 0.68) return "1v1-focused";
    if (share <= 0.32) return "grouped-focused";
    return "mixed-format";
  }

  function recentEntries(player) {
    return Number(player?.last365?.overall?.played) || 0;
  }

  function daysSince(snapshotDate, value) {
    const snapshot = Date.parse(`${snapshotDate || ""}T12:00:00Z`);
    const date = Date.parse(`${value || ""}T12:00:00Z`);
    if (!Number.isFinite(snapshot) || !Number.isFinite(date)) return 3650;
    return Math.max(0, Math.round((snapshot - date) / 86_400_000));
  }

  function similarity(target, candidate, options = {}) {
    if (!target || !candidate || String(target.id) === String(candidate.id)) return null;
    const snapshotDate = options.snapshotDate || "";
    const eloGap = Math.abs((Number(target.rating) || 1500) - (Number(candidate.rating) || 1500));
    const formatGap = Math.abs(formatShare(target) - formatShare(candidate));
    const resultGap = (
      logDistance(target.wins, candidate.wins, 2.1)
      + logDistance(target.finals, candidate.finals, 2.4)
      + logDistance(target.entries, candidate.entries, 3)
    ) / 3;
    const activityGap = (
      Math.abs(recentEntries(target) - recentEntries(candidate)) / 12
      + Math.abs(daysSince(snapshotDate, target.lastSeen) - daysSince(snapshotDate, candidate.lastSeen)) / 900
    ) / 2;
    const experienceGap = logDistance(
      (Number(target.matchWins) || 0) + (Number(target.matchLosses) || 0),
      (Number(candidate.matchWins) || 0) + (Number(candidate.matchLosses) || 0),
      4,
    );
    const distance = (
      clamp(eloGap / 650, 0, 1.5) * 0.38
      + clamp(resultGap, 0, 1.5) * 0.24
      + clamp(formatGap, 0, 1) * 0.18
      + clamp(activityGap, 0, 1.5) * 0.12
      + clamp(experienceGap, 0, 1.5) * 0.08
    );
    const score = Math.round(clamp(100 * Math.exp(-1.55 * distance), 0, 100));
    const reasons = [];
    reasons.push(`${eloGap} Elo apart`);
    if (formatGap <= 0.15) reasons.push(`both ${formatLabel(target)}`);
    else if (formatGap <= 0.3) reasons.push("similar format mix");
    if (Math.abs(recentEntries(target) - recentEntries(candidate)) <= 2) reasons.push("similar recent activity");
    if (Math.abs((Number(target.wins) || 0) - (Number(candidate.wins) || 0)) <= 1) reasons.push("similar title results");
    return { player: candidate, score, eloGap, formatGap, reasons: reasons.slice(0, 3) };
  }

  function similarPlayers(target, players, options = {}) {
    const limit = Math.max(1, Number(options.limit) || 6);
    return (players || [])
      .map((candidate) => similarity(target, candidate, options))
      .filter(Boolean)
      .sort((left, right) =>
        right.score - left.score
        || left.eloGap - right.eloGap
        || String(left.player.name).localeCompare(String(right.player.name)))
      .slice(0, limit);
  }

  function strengthLabel(score) {
    if (score >= 82) return "Elite";
    if (score >= 68) return "Strong";
    if (score >= 53) return "Competitive";
    if (score >= 38) return "Developing";
    return "Open";
  }

  function tournamentStrength(input = {}) {
    const ratings = (input.entrantRatings || []).map(Number).filter(Number.isFinite);
    const fieldSize = Math.max(0, Number(input.entrants) || ratings.length);
    const sorted = [...ratings].sort((left, right) => right - left);
    const averageElo = ratings.length
      ? Math.round(ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length)
      : 0;
    const topCount = Math.max(1, Math.ceil(sorted.length / 4));
    const topQuarterElo = sorted.length
      ? Math.round(sorted.slice(0, topCount).reduce((sum, rating) => sum + rating, 0) / topCount)
      : 0;
    const qualityScore = ratings.length ? clamp(50 + (averageElo - 1800) / 12) : 0;
    const depthScore = ratings.length ? clamp(45 + (topQuarterElo - 1900) / 12) : 0;
    const fieldScore = fieldSize ? clamp(14 + Math.log2(Math.max(2, fieldSize)) * 16) : 0;
    const expected = Math.max(1, Number(input.expectedMembers) || ratings.length);
    const resolved = Math.max(0, Number(input.resolvedMembers) || ratings.length);
    const resolutionScore = clamp((resolved / expected) * 100);
    const score = Math.round(
      qualityScore * 0.45
      + depthScore * 0.25
      + fieldScore * 0.2
      + resolutionScore * 0.1,
    );
    return {
      score,
      label: strengthLabel(score),
      format: input.format || "",
      averageElo,
      topQuarterElo,
      fieldSize,
      ratedEntries: ratings.length,
      qualityScore: Math.round(qualityScore),
      depthScore: Math.round(depthScore),
      fieldScore: Math.round(fieldScore),
      resolutionScore: Math.round(resolutionScore),
    };
  }

  function headToHeadPairKey(leftId, rightId) {
    const keys = [leftId, rightId]
      .map((id) => String(id || "").trim())
      .filter(Boolean)
      .map((id) => `u:${id}`)
      .sort();
    return keys.length === 2 && keys[0] !== keys[1] ? keys.join("|") : "";
  }

  function headToHeadMeetings(events, leftId, rightId) {
    const left = String(leftId || "").trim();
    const right = String(rightId || "").trim();
    if (!left || !right || left === right) return [];
    return (events || [])
      .filter((event) => {
        const winner = String(event?.winnerId || "");
        const loser = String(event?.loserId || "");
        return (winner === left && loser === right) || (winner === right && loser === left);
      })
      .sort((a, b) =>
        String(b.date || "").localeCompare(String(a.date || ""))
        || Number(b.order || 0) - Number(a.order || 0)
        || String(a.url || "").localeCompare(String(b.url || "")));
  }

  return {
    clamp,
    formatLabel,
    formatShare,
    headToHeadMeetings,
    headToHeadPairKey,
    recentEntries,
    similarity,
    similarPlayers,
    strengthLabel,
    tournamentStrength,
  };
});
