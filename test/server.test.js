const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  attachCompetitionResults,
  competitionToExactRounds,
  createServer,
  inferTournamentFormat,
  loadPlayers,
  normalizeChallongeUrl,
  normalizeCompetitionType,
  parseAvatarIds,
  parseCsv,
  parseSvg,
  parseTournamentData,
  parseTournamentPage,
} = require("../server");

function embeddedPage(data) {
  return `<html><script>window.bracketData = ${JSON.stringify(data)};</script></html>`;
}

test("normalizes regular, locale, standings, and svg tournament links", () => {
  assert.equal(normalizeChallongeUrl("https://challonge.com/abc123/standings").svg, "https://challonge.com/abc123.svg");
  assert.equal(normalizeChallongeUrl("https://challonge.com/sv/t0urnamentt").svg, "https://challonge.com/sv/t0urnamentt.svg");
  assert.equal(normalizeChallongeUrl("https://challonge.com/abc123.svg").base, "https://challonge.com/abc123");
  assert.equal(normalizeChallongeUrl("https://challonge.com/abc123").module, "https://challonge.com/abc123/module");
  assert.equal(normalizeChallongeUrl("https://challonge.com/races/speedway").base, "https://challonge.com/races/speedway");
  assert.equal(normalizeChallongeUrl("https://challonge.com/pl/races/speedway").base, "https://challonge.com/pl/races/speedway");
});

test("rejects non-tournament links", () => {
  assert.throws(() => normalizeChallongeUrl("https://challonge.com/users/example/tournaments"), /one tournament/);
  assert.throws(() => normalizeChallongeUrl("https://example.com/abc"), /not a Challonge/);
});

test("parses quoted CSV fields", () => {
  assert.deepEqual(parseCsv('A,B\n1,"two, three"\n'), [{ A: "1", B: "two, three" }]);
});

test("accepts unique Roblox avatar IDs and rejects invalid values", () => {
  assert.deepEqual(parseAvatarIds("1558177074, nope, 528426667,1558177074,0"), ["1558177074", "528426667"]);
});

test("serves predictor assets without stale browser caching", async (context) => {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/rating-core.js`);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /similarAchievements/);
});

test("allows GitHub Pages to call backend API routes", async (context) => {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/api/bracket`, {
    method: "OPTIONS",
    headers: {
      origin: "https://bizzkopt.github.io",
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    },
  });

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("access-control-allow-methods"), /POST/);
});

test("detects 1v1, 2v2, and 3v3 formats from bracket entry rosters", () => {
  assert.equal(inferTournamentFormat(["Alpha/Display", "Beta/Display"]), "1v1");
  assert.equal(inferTournamentFormat(["Alpha/Display | Beta/Display", "Gamma | Delta"]), "2v2");
  assert.equal(inferTournamentFormat(["Alpha | Beta | Gamma", "Delta | Echo | Foxtrot"]), "3v3");
  assert.equal(inferTournamentFormat(["A | B | C | D", "E | F | G | H"]), "4v4");
});

test("recognizes every Challonge competition family", () => {
  assert.equal(normalizeCompetitionType("single elimination"), "single-elimination");
  assert.equal(normalizeCompetitionType("double_elimination"), "double-elimination");
  assert.equal(normalizeCompetitionType("round robin"), "round-robin");
  assert.equal(normalizeCompetitionType("swiss"), "swiss");
  assert.equal(normalizeCompetitionType("free for all"), "free-for-all");
  assert.equal(normalizeCompetitionType("leaderboard"), "leaderboard");
  assert.equal(normalizeCompetitionType("single race"), "single-race");
  assert.equal(normalizeCompetitionType("time trial"), "time-trial");
  assert.equal(normalizeCompetitionType("grand prix"), "grand-prix");
});

test("loads a round-robin schedule from Challonge embedded data", () => {
  const page = embeddedPage({
    requested_plotter: "SchedulePlotter",
    tournament: { tournament_type: "round robin", state: "pending", participants_per_match: 2 },
    participants: [
      { id: 1, seed: 1, display_name: "Alpha" },
      { id: 2, seed: 2, display_name: "Bravo" },
      { id: 3, seed: 3, display_name: "Charlie" },
      { id: 4, seed: 4, display_name: "Delta" },
    ],
    rounds: [
      { number: 1, title: "Round 1", best_of: 3 },
      { number: 2, title: "Round 2", best_of: 5 },
      { number: 3, title: "Round 3", best_of: 3 },
    ],
    matches_by_round: {
      1: [
        { id: 10, identifier: 1, round: 1, player1: { id: 1, display_name: "Alpha" }, player2: { id: 4, display_name: "Delta" } },
        { id: 11, identifier: 2, round: 1, player1: { id: 2, display_name: "Bravo" }, player2: { id: 3, display_name: "Charlie" } },
      ],
      2: [
        { id: 12, identifier: 3, round: 2, player1: { id: 1, display_name: "Alpha" }, player2: { id: 3, display_name: "Charlie" } },
        { id: 13, identifier: 4, round: 2, player1: { id: 4, display_name: "Delta" }, player2: { id: 2, display_name: "Bravo" } },
      ],
      3: [
        { id: 14, identifier: 5, round: 3, player1: { id: 1, display_name: "Alpha" }, player2: { id: 2, display_name: "Bravo" } },
        { id: 15, identifier: 6, round: 3, player1: { id: 3, display_name: "Charlie" }, player2: { id: 4, display_name: "Delta" } },
      ],
    },
  });
  const bracket = parseTournamentPage(page);

  assert.equal(bracket.competitionType, "round-robin");
  assert.deepEqual(bracket.entrants, ["Alpha", "Bravo", "Charlie", "Delta"]);
  assert.deepEqual(bracket.competition.rounds.map((round) => round.matches.length), [2, 2, 2]);
  assert.deepEqual(bracket.competition.rounds.map((round) => round.bestOf), [3, 5, 3]);
  assert.equal(bracket.competition.cycles, 1);
});

test("converts archived single-elimination data into an exact feeder graph", () => {
  const bracket = parseTournamentData({
    requested_plotter: "SingleEliminationBracketPlotter",
    module_tournament: { tournament_type: "single elimination", state: "complete" },
    participants: [
      { id: 1, seed: 1, display_name: "Alpha" },
      { id: 2, seed: 2, display_name: "Bravo" },
      { id: 3, seed: 3, display_name: "Charlie" },
      { id: 4, seed: 4, display_name: "Delta" },
    ],
    matches: [
      { id: 10, identifier: 1, round: 1, state: "complete", player1: { id: 1, display_name: "Alpha" }, player2: { id: 4, display_name: "Delta" }, scores: [1, 0], winner_id: 1 },
      { id: 11, identifier: 2, round: 1, state: "complete", player1: { id: 2, display_name: "Bravo" }, player2: { id: 3, display_name: "Charlie" }, scores: [0, 1], winner_id: 3 },
      {
        id: 12,
        identifier: 3,
        round: 2,
        state: "complete",
        player1: { id: 1, display_name: "Alpha" },
        player2: { id: 3, display_name: "Charlie" },
        player1_prereq_identifier: 1,
        player2_prereq_identifier: 2,
        scores: [1, 0],
        winner_id: 1,
      },
    ],
  });
  const rounds = competitionToExactRounds(bracket.competition);

  assert.deepEqual(rounds.map((round) => round.matches.length), [2, 1]);
  assert.deepEqual(rounds[1].matches[0].sources, [0, 1]);
  assert.deepEqual(rounds[1].matches[0].sourceSlots, { 0: 0, 1: 1 });
  assert.equal(rounds[1].matches[0].actual.winnerName, "Alpha");
});

test("ships renderable archived brackets for static hosting", () => {
  const cache = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "public", "bracket-cache.json")));
  const elimination = cache.brackets.wakananana;
  const roundRobin = cache.brackets.f8mt4fww;

  assert.equal(cache.count, 292);
  assert.equal(cache.brackets.chikiflores.entrants.length, 36);
  assert.equal(cache.brackets.yooowsg.entrants.length, 11);
  assert.deepEqual(elimination.rounds.map((round) => round.matches.length), [4, 2, 1]);
  assert.deepEqual(elimination.rounds[2].matches[0].sources, [0, 1]);
  assert.equal(roundRobin.competitionType, "round-robin");
  assert.equal(roundRobin.competition.rounds.length, 5);
});

test("keeps winner and loser prerequisites in a double-elimination graph", () => {
  const page = embeddedPage({
    requested_plotter: "DoubleEliminationBracketPlotter",
    tournament: { tournament_type: "double elimination", state: "pending" },
    participants: [
      { id: 1, seed: 1, display_name: "Alpha" },
      { id: 2, seed: 2, display_name: "Bravo" },
      { id: 3, seed: 3, display_name: "Charlie" },
      { id: 4, seed: 4, display_name: "Delta" },
    ],
    rounds: [
      { number: 1, title: "Round 1", best_of: 3 },
      { number: -1, title: "Losers Round 1", best_of: 3 },
    ],
    matches: [
      { id: 10, identifier: 1, round: 1, player1: { id: 1, display_name: "Alpha" }, player2: { id: 4, display_name: "Delta" } },
      { id: 11, identifier: 2, round: 1, player1: { id: 2, display_name: "Bravo" }, player2: { id: 3, display_name: "Charlie" } },
      {
        id: 12,
        identifier: 3,
        round: -1,
        player1_prereq_identifier: 1,
        player1_is_prereq_match_loser: true,
        player2_prereq_identifier: 2,
        player2_is_prereq_match_loser: true,
      },
    ],
  });
  const bracket = parseTournamentPage(page);
  const lowerMatch = bracket.competition.matches.find((match) => match.identifier === "3");

  assert.equal(bracket.competitionType, "double-elimination");
  assert.deepEqual(lowerMatch.slots.map((slot) => slot.sourceIdentifier), ["1", "2"]);
  assert.deepEqual(lowerMatch.slots.map((slot) => slot.sourceOutcome), ["loser", "loser"]);
});

test("loads JSON API race entrants and the racing structure", () => {
  const race = parseTournamentPage(embeddedPage({
    data: {
      id: "speedway",
      type: "Race",
      attributes: { name: "Speedway", raceType: "grand prix" },
    },
    included: [
      { id: "1", type: "Participant", attributes: { name: "Alpha", seed: 1 } },
      { id: "2", type: "Participant", attributes: { name: "Bravo", seed: 2 } },
      { id: "3", type: "Participant", attributes: { name: "Charlie", seed: 3 } },
    ],
  }));

  assert.equal(race.competitionType, "grand-prix");
  assert.deepEqual(race.entrants, ["Alpha", "Bravo", "Charlie"]);
});

test("detects Swiss and two-stage structures without forcing an elimination tree", () => {
  const swiss = parseTournamentPage(embeddedPage({
    requested_plotter: "SchedulePlotter",
    tournament: { tournament_type: "swiss" },
    participants: [{ id: 1, seed: 1, display_name: "A" }, { id: 2, seed: 2, display_name: "B" }],
    rounds: [{ number: 1, title: "Round 1", best_of: 1 }],
    matches: [{ id: 1, identifier: 1, round: 1, player1: { id: 1, display_name: "A" }, player2: { id: 2, display_name: "B" } }],
  }));
  const twoStage = parseTournamentPage(embeddedPage({
    requested_plotter: "SingleEliminationBracketPlotter",
    tournament: { tournament_type: "single elimination" },
    groups: [{ index: 0, name: "Group A" }],
    participants: [{ id: 1, seed: 1, display_name: "A" }, { id: 2, seed: 2, display_name: "B" }],
    matches: [{ id: 1, identifier: 1, round: 1, player1: { id: 1, display_name: "A" }, player2: { id: 2, display_name: "B" } }],
  }));

  assert.equal(swiss.competitionType, "swiss");
  assert.equal(twoStage.competitionType, "two-stage");
  assert.equal(twoStage.competition.finalStageType, "single-elimination");
});

test("loads format-specific TBC2 form for predictions", () => {
  const player = loadPlayers().find((entry) => entry.name === "pepper2371");
  assert.ok(player);
  assert.equal(player.hybridRank, 7);
  assert.equal(player.hybridRating, 2612);
  assert.equal(player.hybridStatus, "Established");
  assert.equal(player.hybridMatches, 150);
  assert.equal(player.tbc2.overall.played, 5);
  assert.equal(typeof player.tbc2.oneVOne.finals, "number");
  assert.deepEqual(Object.keys(player.tbc2.grouped.match), ["wins", "losses"]);
});

test("extracts entrants in visual order from a bracket svg", () => {
  const svg = `<svg>
    <g class="match" transform="translate(10, 100)"><text class="match--player-name">Alpha</text><text class="match--player-name">Beta</text></g>
    <g class="match" transform="translate(10, 200)"><text class="match--player-name">Gamma</text><text class="match--player-name">Delta</text></g>
    <g class="match" transform="translate(200, 150)"><text class="match--player-name">Alpha</text><text class="match--player-name">Gamma</text></g>
  </svg>`;
  const bracket = parseSvg(svg);
  assert.deepEqual(bracket.entrants, ["Alpha", "Beta", "Gamma", "Delta"]);
  assert.equal(bracket.format, "1v1");
});

test("attaches completed Challonge scores and winners to matching SVG cards", () => {
  const rounds = [{
    x: 0,
    matches: [
      { x: 0, y: 0, entries: ["Alpha", "Beta"], sources: [], sourceSlots: {} },
      { x: 0, y: 50, entries: ["Gamma", "Delta"], sources: [], sourceSlots: {} },
    ],
  }];
  const competition = {
    rounds: [{
      number: 1,
      title: "Semifinals",
      bestOf: 3,
      matches: [
        { id: "2", identifier: "M2", state: "complete", entries: ["Gamma", "Delta"], scores: [0, 2], winnerId: 44, slots: [{ name: "Gamma", participantId: 33 }, { name: "Delta", participantId: 44 }] },
        { id: "1", identifier: "M1", state: "complete", entries: ["Alpha", "Beta"], scores: [2, 1], winnerId: 11, slots: [{ name: "Alpha", participantId: 11 }, { name: "Beta", participantId: 22 }] },
      ],
    }],
  };

  const attached = attachCompetitionResults(rounds, competition);
  assert.equal(attached[0].title, "Semifinals");
  assert.equal(attached[0].bestOf, 3);
  assert.equal(attached[0].matches[0].actual.winnerName, "Alpha");
  assert.deepEqual(attached[0].matches[0].actual.scores, [2, 1]);
  assert.equal(attached[0].matches[1].actual.winnerName, "Delta");
});

test("preserves preliminary matches, byes, and their exact next-round destinations", () => {
  const svg = `<svg>
    <g class="match" transform="translate(0, 62)"><text class="match--player-name">Alpha</text><text class="match--player-name">Beta</text></g>
    <g class="match" transform="translate(0, 926)"><text class="match--player-name">Gamma</text><text class="match--player-name">Delta</text></g>
    <g class="match" transform="translate(244, 35)"><text class="match--player-name">Seed One</text></g>
    <g class="match" transform="translate(244, 467)"><text class="match--player-name">Seed Two</text><text class="match--player-name">Seed Three</text></g>
    <g class="match" transform="translate(244, 899)"><text class="match--player-name">Seed Four</text></g>
    <g class="match" transform="translate(488, 251)"></g>
  </svg>`;
  const bracket = parseSvg(svg);

  assert.deepEqual(bracket.rounds.map((round) => round.matches.length), [2, 3, 1]);
  assert.deepEqual(bracket.rounds[1].matches.map((match) => match.sources), [[0], [], [1]]);
  assert.deepEqual(bracket.rounds[2].matches[0].sources, [0, 1, 2]);
  assert.equal(bracket.matches.length, 6);
});

test("maps preliminary winners into the printed Challonge slot", () => {
  const svg = `<svg>
    <g class="match" transform="translate(0, 0)"><text class="match--player-name">Newcomer20062007/Newie</text><text class="match--player-name">3_3kswa</text></g>
    <g class="match" transform="translate(0, 44)"><text class="match--player-name">Wither_Starr/Broko</text><text class="match--player-name">superman1456xxx</text></g>
    <g class="match" transform="translate(0, 88)"><text class="match--player-name">FloppyF1sh</text><text class="match--player-name">HubHx/hub</text></g>
    <g class="match" transform="translate(0, 176)"><text class="match--player-name">X8HunterMad8X/tmf61</text><text class="match--player-name">HEAVENSHOT3195/bigfatmom</text></g>
    <g class="match" transform="translate(0, 264)"><text class="match--player-name">ghutzy/Mephistopheles</text><text class="match--player-name">PossiveAfect/poss</text></g>
    <g class="match" transform="translate(244, 0)"><text class="match--player-name">footballtrio42/sometime</text><text class="match--player-name">Newcomer20062007/Newie</text></g>
    <g class="match" transform="translate(244, 66)"><text class="match--player-name">superman1456xxx</text><text class="match--player-name">HubHx/hub</text></g>
    <g class="match" transform="translate(244, 176)"><text class="match--player-name">QIINTO/Qinto</text><text class="match--player-name">X8HunterMad8X/tmf61</text></g>
    <g class="match" transform="translate(244, 264)"><text class="match--player-name">Play3r5games/Play3r5</text><text class="match--player-name">ghutzy/Mephistopheles</text></g>
  </svg>`;
  const bracket = parseSvg(svg);

  assert.deepEqual(bracket.rounds.map((round) => round.matches.length), [5, 4]);
  assert.deepEqual(bracket.rounds[1].matches.map((match) => match.sources), [[0], [1, 2], [3], [4]]);
  assert.deepEqual(bracket.rounds[1].matches[1].sourceSlots, { 1: 0, 2: 1 });
});

test("does not let two Round 1 matches claim one quarterfinal player slot", () => {
  const svg = `<svg>
    <g class="match" transform="translate(0, 0)"><text class="match--player-name">Alpha</text><text class="match--player-name">Shared</text></g>
    <g class="match" transform="translate(0, 70)"><text class="match--player-name">Bravo</text><text class="match--player-name">Shared</text></g>
    <g class="match" transform="translate(244, 0)"><text class="match--player-name">Shared</text></g>
    <g class="match" transform="translate(244, 70)"></g>
  </svg>`;
  const bracket = parseSvg(svg);

  assert.deepEqual(bracket.rounds[1].matches.map((match) => match.sources), [[0], [1]]);
  assert.deepEqual(bracket.rounds[1].matches.map((match) => match.sourceSlots), [{ 0: 0 }, { 1: 0 }]);
});
