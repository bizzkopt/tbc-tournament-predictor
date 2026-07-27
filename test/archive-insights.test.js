const test = require("node:test");
const assert = require("node:assert/strict");
const insights = require("../public/archive-insights");

function player(overrides = {}) {
  return {
    id: overrides.id || String(Math.random()),
    name: overrides.name || "Player",
    rating: 2200,
    wins: 3,
    finals: 5,
    entries: 14,
    matchWins: 30,
    matchLosses: 14,
    lastSeen: "2026-06-01",
    oneVOne: { played: 10 },
    grouped: { played: 4 },
    last365: { overall: { played: 4 } },
    ...overrides,
  };
}

test("similar players reward matching Elo, results, format, and activity", () => {
  const target = player({ id: "1", name: "Target" });
  const close = player({ id: "2", name: "Close", rating: 2230, wins: 3, entries: 15 });
  const wrongFormat = player({
    id: "3",
    name: "Wrong format",
    rating: 2230,
    oneVOne: { played: 0 },
    grouped: { played: 15 },
  });
  const distant = player({ id: "4", name: "Distant", rating: 1500, wins: 0, finals: 0, entries: 2 });
  const ranked = insights.similarPlayers(target, [target, wrongFormat, distant, close], {
    snapshotDate: "2026-07-18",
  });

  assert.equal(ranked[0].player.name, "Close");
  assert.ok(ranked[0].score > ranked.find((item) => item.player.name === "Wrong format").score);
  assert.ok(ranked[0].score > ranked.find((item) => item.player.name === "Distant").score);
});

test("tournament strength rises with field quality and size", () => {
  const smallOpen = insights.tournamentStrength({
    entrantRatings: [1600, 1650, 1700, 1750],
    entrants: 4,
    resolvedMembers: 4,
    expectedMembers: 4,
    format: "1v1",
  });
  const eliteField = insights.tournamentStrength({
    entrantRatings: [2200, 2300, 2400, 2500, 2600, 2700, 2750, 2800],
    entrants: 8,
    resolvedMembers: 8,
    expectedMembers: 8,
    format: "1v1",
  });

  assert.ok(eliteField.score > smallOpen.score);
  assert.ok(eliteField.averageElo > smallOpen.averageElo);
  assert.equal(eliteField.label, insights.strengthLabel(eliteField.score));
});

test("head-to-head meetings keep exact bracket links and newest-first order", () => {
  const meetings = insights.headToHeadMeetings([
    { date: "2025-04-01", order: 0, url: "https://challonge.com/older", winnerId: "2", loserId: "1" },
    { date: "2026-06-01", order: 1, url: "https://challonge.com/newer", winnerId: "1", loserId: "2" },
    { date: "2026-07-01", order: 0, url: "https://challonge.com/unrelated", winnerId: "1", loserId: "3" },
  ], "1", "2");

  assert.deepEqual(meetings.map((meeting) => meeting.url), [
    "https://challonge.com/newer",
    "https://challonge.com/older",
  ]);
  assert.equal(insights.headToHeadPairKey("2", "1"), "u:1|u:2");
});
