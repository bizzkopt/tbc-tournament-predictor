const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const PLAYER_DATA_FILE = path.join(PUBLIC_DIR, "player-data.json");
const OUTPUTS_DIR = fs.existsSync(path.join(ROOT, "outputs"))
  ? path.join(ROOT, "outputs")
  : path.join(ROOT, "..", "outputs");
const LEADERBOARD_FILE = path.join(OUTPUTS_DIR, "accurate_main_leaderboard_wins_first.csv");
const CAREER_RECORDS_FILE = path.join(OUTPUTS_DIR, "player_career_records.json");
const TOURNAMENT_DATES_FILE = path.join(OUTPUTS_DIR, "accurate_tournament_list_chronological.csv");
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || "0.0.0.0";
const ROBLOX_AVATAR_ENDPOINTS = [
  "https://thumbnails.roblox.com/v1/users/avatar-headshot",
  "https://thumbnails.roproxy.com/v1/users/avatar-headshot",
];
const avatarCache = new Map();
const avatarImageCache = new Map();

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        value += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        value += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(value);
      value = "";
    } else if (char === "\n") {
      row.push(value.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      value = "";
    } else {
      value += char;
    }
  }
  if (value || row.length) {
    row.push(value.replace(/\r$/, ""));
    rows.push(row);
  }
  if (!rows.length) return [];

  const headers = rows.shift();
  return rows
    .filter((cells) => cells.some(Boolean))
    .map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] || ""])));
}

function parseRecord(value) {
  const match = String(value || "").match(/^(\d+)-(\d+)$/);
  return match ? { wins: Number(match[1]), losses: Number(match[2]) } : { wins: 0, losses: 0 };
}

function number(row, key) {
  const parsed = Number(String(row[key] || "").replace(/[% ,]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeName(value) {
  return String(value || "")
    .trim()
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
}

function tournamentSlug(value) {
  try {
    const segments = new URL(value).pathname.split("/").filter(Boolean);
    return (segments.at(-1) || "").toLowerCase();
  } catch {
    return String(value || "").split("/").filter(Boolean).at(-1)?.toLowerCase() || "";
  }
}

function emptyPeriodStats() {
  return { played: 0, wins: 0, finals: 0, top4: 0, match: { wins: 0, losses: 0 } };
}

function emptyPeriodBuckets() {
  return { overall: emptyPeriodStats(), oneVOne: emptyPeriodStats(), grouped: emptyPeriodStats() };
}

function emptyActivityStats() {
  return { lastPlayed: "", latestWin: "", entriesAfterLatestWin: 0 };
}

function emptyActivityBuckets() {
  return { overall: emptyActivityStats(), oneVOne: emptyActivityStats(), grouped: emptyActivityStats() };
}

function recordPeriodResult(stats, result) {
  stats.played += 1;
  if (result.won) stats.wins += 1;
  if (result.finalsAppearance) stats.finals += 1;
  if (result.semifinalAppearance) stats.top4 += 1;
}

function selectedPeriodBucket(tournamentName) {
  if (/\b1v1\b/i.test(tournamentName)) return "oneVOne";
  if (/\b(?:2v2|3v3)\b/i.test(tournamentName)) return "grouped";
  return "";
}

function recordActivity(activity, date, won) {
  const isoDate = date.toISOString().slice(0, 10);
  if (!activity.lastPlayed || isoDate > activity.lastPlayed) activity.lastPlayed = isoDate;
  if (won && (!activity.latestWin || isoDate >= activity.latestWin)) {
    activity.latestWin = isoDate;
    activity.entriesAfterLatestWin = 0;
  } else if (activity.latestWin && isoDate > activity.latestWin) {
    activity.entriesAfterLatestWin += 1;
  }
}

function loadTemporalStats() {
  if (!fs.existsSync(CAREER_RECORDS_FILE) || !fs.existsSync(TOURNAMENT_DATES_FILE)) return new Map();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 365);
  const tournaments = new Map();
  for (const row of parseCsv(fs.readFileSync(TOURNAMENT_DATES_FILE, "utf8"))) {
    const slug = tournamentSlug(row.Link);
    const date = new Date(`${row.Date}T12:00:00Z`);
    if (slug && !Number.isNaN(date.getTime()) && !tournaments.has(slug)) {
      tournaments.set(slug, { date, name: row.Tournament || "" });
    }
  }

  const byIdentity = new Map();
  const records = JSON.parse(fs.readFileSync(CAREER_RECORDS_FILE, "utf8"));
  for (const record of records) {
    const identity = record.robloxUserId ? `id:${record.robloxUserId}` : `name:${normalizeName(record.player)}`;
    const last365 = emptyPeriodBuckets();
    const activity = emptyActivityBuckets();
    const datedResults = (record.tournamentResults || [])
      .map((result) => ({ result, tournament: tournaments.get(tournamentSlug(result.href)) }))
      .filter(({ tournament }) => tournament)
      .sort((a, b) => a.tournament.date - b.tournament.date);
    for (const { result, tournament } of datedResults) {
      const bucket = selectedPeriodBucket(result.tournament || tournament.name);
      recordActivity(activity.overall, tournament.date, result.won);
      if (bucket) recordActivity(activity[bucket], tournament.date, result.won);
      if (tournament.date < cutoff) continue;
      recordPeriodResult(last365.overall, result);
      if (bucket) recordPeriodResult(last365[bucket], result);
    }
    byIdentity.set(identity, { last365, activity });
  }
  return byIdentity;
}

function loadPlayersFromLegacyCsv() {
  const rows = parseCsv(fs.readFileSync(LEADERBOARD_FILE, "utf8"));
  const temporalStatsByIdentity = loadTemporalStats();
  return rows.map((row) => {
    const recent = (prefix) => ({
      played: number(row, `${prefix} played`),
      wins: number(row, `${prefix} wins`),
      finals: number(row, `${prefix} finals`),
      top4: number(row, `${prefix} top 4`),
      match: parseRecord(row[`${prefix} match record`]),
    });
    const userId = row["User ID"] || "";
    const temporalStats = temporalStatsByIdentity.get(userId ? `id:${userId}` : `name:${normalizeName(row.Player)}`) || {
      last365: emptyPeriodBuckets(),
      activity: emptyActivityBuckets(),
    };
    return ({
    rank: number(row, "Rank"),
    hybridRank: number(row, "Hybrid rank"),
    hybridRating: number(row, "Hybrid rating"),
    hybridStatus: row["Hybrid status"] || "Unrated",
    hybridMatches: number(row, "Hybrid rated matches"),
    hybridUncertainty: number(row, "Hybrid uncertainty"),
    hybridInactivityDays: number(row, "Hybrid inactivity days"),
    oneVOneHybridMatches: number(row, "1v1 hybrid rated matches"),
    oneVOneHybridUncertainty: number(row, "1v1 hybrid uncertainty"),
    groupedHybridMatches: number(row, "Grouped hybrid rated matches"),
    groupedHybridUncertainty: number(row, "Grouped hybrid uncertainty"),
    name: row.Player,
    userId,
    aliases: String(row["Known/old usernames"] || "").split(";").map((x) => x.trim()).filter(Boolean),
    played: number(row, "Played"),
    wins: number(row, "Wins"),
    finals: number(row, "Finals appearances"),
    top4: number(row, "Top 4 finishes"),
    match: parseRecord(row["Match record"]),
    oneVOne: {
      played: number(row, "1v1 tournaments played"),
      wins: number(row, "1v1 tournament wins"),
      finals: number(row, "1v1 tournament finals"),
      top4: number(row, "1v1 tournament top 4"),
      match: parseRecord(row["1v1 match record"]),
    },
    grouped: {
      played: number(row, "Grouped 2v2/3v3 tournaments played"),
      wins: number(row, "Grouped 2v2/3v3 tournament wins"),
      finals: number(row, "Grouped 2v2/3v3 tournament finals"),
      top4: number(row, "Grouped 2v2/3v3 tournament top 4"),
      match: parseRecord(row["Grouped 2v2/3v3 match record"]),
    },
    tbc2: {
      overall: recent("TBC2"),
      oneVOne: recent("TBC2 1v1"),
      grouped: recent("TBC2 grouped"),
    },
    last365: temporalStats.last365,
    activity: temporalStats.activity,
    });
  });
}

function loadPlayers() {
  if (!fs.existsSync(PLAYER_DATA_FILE)) {
    throw new Error("The new-database player dataset is missing. Run npm run build:data.");
  }
  const payload = JSON.parse(fs.readFileSync(PLAYER_DATA_FILE, "utf8"));
  if (payload.generatedFrom !== "main_tournaments.sqlite" || !Array.isArray(payload.players)) {
    throw new Error("Player data was not generated from the new main_tournaments.sqlite database.");
  }
  return payload.players;
}

function decodeEntities(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function attribute(tag, name) {
  const match = tag.match(new RegExp(`${name}\\s*=\\s*["']([^"']+)["']`, "i"));
  return match ? decodeEntities(match[1]) : "";
}

function translate(openTag) {
  const transform = attribute(openTag, "transform");
  const match = transform.match(/translate\(\s*(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/i);
  return match ? { x: Number(match[1]), y: Number(match[2]) } : { x: 0, y: 0 };
}

function extractMatchGroups(svg) {
  const groups = [];
  const tokenRegex = /<g\b[^>]*>|<\/g>/gi;
  let active = null;
  let depth = 0;
  let token;

  while ((token = tokenRegex.exec(svg))) {
    const text = token[0];
    const opening = /^<g\b/i.test(text);
    const matchOpening = opening && /\bclass\s*=\s*["'][^"']*\bmatch\b/i.test(text);
    if (active) {
      depth += opening ? 1 : -1;
      if (depth === 0) {
        groups.push({ openTag: active.openTag, chunk: svg.slice(active.start, tokenRegex.lastIndex) });
        active = null;
      }
    } else if (matchOpening) {
      active = { start: token.index, openTag: text };
      depth = 1;
    }
  }
  return groups;
}

function entrantKey(value) {
  return String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function inferTournamentFormat(entrants) {
  const rosterSizes = entrants.map((entry) => String(entry || "")
    .split(/\s*(?:,|\||\+|&|;|\s+and\s+)\s*/i)
    .filter(Boolean).length);
  if (!rosterSizes.length) return "1v1";

  const majority = Math.ceil(rosterSizes.length / 2);
  const largestMajorityRoster = Math.min(8, Math.max(1, ...rosterSizes));
  for (let size = largestMajorityRoster; size >= 2; size -= 1) {
    if (rosterSizes.filter((rosterSize) => rosterSize >= size).length >= majority) return `${size}v${size}`;
  }
  return "1v1";
}

function addSource(target, sourceIndex, entryIndex = null) {
  if (target.sources.includes(sourceIndex)) return;
  target.sources.push(sourceIndex);
  if (Number.isInteger(entryIndex)) target.sourceSlots[String(sourceIndex)] = entryIndex;
}

function parseSvg(svg) {
  const matches = extractMatchGroups(svg).map((group) => {
    const position = translate(group.openTag);
    const names = [];
    const textRegex = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
    let textMatch;
    while ((textMatch = textRegex.exec(group.chunk))) {
      const className = attribute(textMatch[1], "class");
      if (!/\bmatch--player-name\b/.test(className)) continue;
      const name = decodeEntities(textMatch[2].replace(/<[^>]*>/g, "")).trim();
      if (name && !/^(tbd|bye|-+)$/i.test(name)) names.push(name);
    }
    return { ...position, entries: names.slice(0, 2) };
  });

  const appearances = new Map();
  for (const match of matches) {
    match.entries.forEach((entry, entryIndex) => {
      const key = entry.toLowerCase().replace(/\s+/g, " ").trim();
      const old = appearances.get(key);
      if (!old || match.x < old.x || (match.x === old.x && match.y < old.y)) {
        appearances.set(key, { name: entry, x: match.x, y: match.y, entryIndex });
      }
    });
  }

  const entrants = [...appearances.values()]
    .sort((a, b) => a.y - b.y || a.x - b.x || a.entryIndex - b.entryIndex || a.name.localeCompare(b.name))
    .map((entry) => entry.name);

  const byX = new Map();
  for (const match of matches) {
    if (!byX.has(match.x)) byX.set(match.x, []);
    byX.get(match.x).push({ ...match, sources: [], sourceSlots: {} });
  }

  const rounds = [...byX.entries()]
    .sort(([a], [b]) => a - b)
    .map(([x, roundMatches]) => ({
      x,
      matches: roundMatches.sort((a, b) => a.y - b.y),
    }));

  for (let roundIndex = 1; roundIndex < rounds.length; roundIndex += 1) {
    const previous = rounds[roundIndex - 1].matches;
    const current = rounds[roundIndex].matches;
    if (!previous.length || !current.length) continue;

    const assigned = new Set();
    const claimedSlots = new Set();
    const directCandidates = [];

    // Challonge prints the player currently occupying a future match. Those names
    // identify the feeder slot, but two prior matches must never claim one slot.
    previous.forEach((source, sourceIndex) => {
      const sourceEntries = new Set(source.entries.map(entrantKey).filter(Boolean));
      if (!sourceEntries.size) return;
      current.forEach((target, targetIndex) => {
        target.entries.forEach((entry, entryIndex) => {
          if (!sourceEntries.has(entrantKey(entry))) return;
          directCandidates.push({
            sourceIndex,
            targetIndex,
            entryIndex,
            distance: Math.abs(target.y - source.y),
          });
        });
      });
    });

    directCandidates
      .sort((a, b) => a.distance - b.distance || a.sourceIndex - b.sourceIndex || a.targetIndex - b.targetIndex || a.entryIndex - b.entryIndex)
      .forEach((candidate) => {
        const slotKey = `${candidate.targetIndex}:${candidate.entryIndex}`;
        if (assigned.has(candidate.sourceIndex) || claimedSlots.has(slotKey)) return;
        addSource(current[candidate.targetIndex], candidate.sourceIndex, candidate.entryIndex);
        assigned.add(candidate.sourceIndex);
        claimedSlots.add(slotKey);
      });

    if (current.length === 1 && current[0].entries.length === 0) {
      previous.forEach((_, sourceIndex) => {
        if (!assigned.has(sourceIndex)) addSource(current[0], sourceIndex);
      });
      continue;
    }

    const available = current.map((match, index) => {
      const occupiedSlots = new Set(Object.values(match.sourceSlots).map(Number));
      match.entries.forEach((_, entryIndex) => {
        if (!occupiedSlots.has(entryIndex)) occupiedSlots.add(entryIndex);
      });
      return {
        index,
        openSlots: [0, 1].filter((entryIndex) => !occupiedSlots.has(entryIndex)),
      };
    });
    previous.forEach((match, sourceIndex) => {
      if (assigned.has(sourceIndex)) return;
      const target = available
        .filter((candidate) => candidate.openSlots.length > 0)
        .sort((a, b) => Math.abs(current[a.index].y - match.y) - Math.abs(current[b.index].y - match.y))[0];
      if (!target) return;
      const slot = target.openSlots.shift();
      addSource(current[target.index], sourceIndex, slot);
    });
  }

  return { entrants, format: inferTournamentFormat(entrants), matches, rounds };
}

const COMPETITION_LABELS = Object.freeze({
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

function normalizeCompetitionType(value, requestedPlotter = "") {
  const clean = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  const plotter = String(requestedPlotter || "").toLowerCase();

  if (clean.includes("double elimination") || plotter.includes("doubleelimination")) return "double-elimination";
  if (clean.includes("round robin") || plotter.includes("scheduleplotter") && clean.includes("robin")) return "round-robin";
  if (clean.includes("swiss")) return "swiss";
  if (clean.includes("free for all")) return "free-for-all";
  if (clean.includes("leaderboard")) return "leaderboard";
  if (clean.includes("single race")) return "single-race";
  if (clean.includes("time trial") || clean.includes("time trail")) return "time-trial";
  if (clean.includes("grand prix")) return "grand-prix";
  if (clean.includes("two stage") || clean.includes("two-stage")) return "two-stage";
  return "single-elimination";
}

function balancedJsonAt(text, start) {
  if (text[start] !== "{") return "";
  let depth = 0;
  let quoted = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return "";
}

function competitionResource(data) {
  const jsonApi = data?.data;
  const apiResource = jsonApi && /^(?:race|tournament)$/i.test(String(jsonApi.type || ""))
    ? { id: jsonApi.id, ...(jsonApi.attributes || {}) }
    : null;
  return data?.tournament || data?.module_tournament || data?.race || data?.module_race || apiResource;
}

function embeddedTournamentData(html) {
  const decoded = decodeEntities(String(html || ""));
  const starts = [];
  for (const pattern of [
    /\{\s*"requested_plotter"\s*:/gi,
    /\{\s*"tournament"\s*:/gi,
    /\{\s*"race"\s*:/gi,
    /\{\s*"module_race"\s*:/gi,
    /\{\s*"data"\s*:/gi,
  ]) {
    let match;
    while ((match = pattern.exec(decoded))) starts.push(match.index);
  }

  for (const start of [...new Set(starts)].sort((a, b) => a - b)) {
    const candidate = balancedJsonAt(decoded, start);
    if (!candidate) continue;
    try {
      const data = JSON.parse(candidate);
      const tournament = competitionResource(data);
      if (tournament && (
        data.participants
        || data.race_participants
        || data.included
        || data.group_stage_participants
        || data.final_stage_participants
        || data.matches
        || data.matches_by_round
        || data.rounds
        || data.groups
      )) return data;
    } catch {
      // Challonge pages can contain unrelated JSON objects; keep looking.
    }
  }
  throw new Error("Challonge did not expose readable tournament data on this page.");
}

function participantDisplayName(value) {
  return String(
    value?.display_name
    || value?.name
    || value?.attributes?.display_name
    || value?.attributes?.name
    || value?.participant?.display_name
    || value?.participant?.name
    || "",
  ).trim();
}

function uniqueParticipants(data) {
  const candidates = [
    ...(Array.isArray(data.participants) ? data.participants : []),
    ...(Array.isArray(data.race_participants) ? data.race_participants : []),
    ...(Array.isArray(data.racers) ? data.racers : []),
    ...(Array.isArray(data.entries) ? data.entries : []),
    ...(Array.isArray(data.final_stage_participants) ? data.final_stage_participants : []),
    ...(Array.isArray(data.group_stage_participants) ? data.group_stage_participants : []),
    ...(Array.isArray(data.included) ? data.included.filter((entry) => /participant|racer|entry/i.test(String(entry?.type || ""))) : []),
  ];
  const seen = new Set();
  return candidates
    .filter((participant) => {
      const key = String(participant?.id || participant?.participant?.id || participantDisplayName(participant)).toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (
      Number(a.seed || a.attributes?.seed || Number.MAX_SAFE_INTEGER)
      - Number(b.seed || b.attributes?.seed || Number.MAX_SAFE_INTEGER)
    ));
}

function flattenedMatches(data) {
  const candidates = [];
  if (Array.isArray(data.matches)) candidates.push(...data.matches);
  if (data.matches_by_round && typeof data.matches_by_round === "object") {
    for (const matches of Object.values(data.matches_by_round)) {
      if (Array.isArray(matches)) candidates.push(...matches);
    }
  }
  const seen = new Set();
  return candidates.filter((match, index) => {
    const key = String(match?.id || `${match?.identifier || match?.raw_identifier || index}:${match?.round || 0}`);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizedSlot(match, side) {
  const player = match?.[`player${side}`] || null;
  const source = match?.[`player${side}_prereq_identifier`];
  return {
    name: participantDisplayName(player),
    participantId: player?.id ?? null,
    sourceIdentifier: source === null || source === undefined ? null : String(source),
    sourceOutcome: match?.[`player${side}_is_prereq_match_loser`] ? "loser" : "winner",
    placeholder: String(match?.[`player${side}_placeholder_text`] || ""),
  };
}

function parseTournamentData(data) {
  const tournament = competitionResource(data) || {};
  const participants = uniqueParticipants(data);
  const rawMatches = flattenedMatches(data);
  const requestedPlotter = data.requested_plotter || "";
  const groups = Array.isArray(data.groups) ? data.groups : [];
  const finalStageType = normalizeCompetitionType(
    tournament.tournament_type || tournament.race_type || tournament.raceType || tournament.attributes?.raceType,
    requestedPlotter,
  );
  const competitionType = groups.length ? "two-stage" : finalStageType;
  const roundMetadata = new Map((Array.isArray(data.rounds) ? data.rounds : []).map((round) => [
    Number(round.number),
    {
      number: Number(round.number),
      title: String(round.title || `Round ${round.number}`),
      bestOf: Math.max(1, Number(round.best_of || 1)),
      groupIndex: round.group_index ?? null,
      stageType: String(round.stage_type || "Tournament"),
    },
  ]));

  const matches = rawMatches.map((match, index) => {
    const round = Number(match.round || 1);
    const metadata = roundMetadata.get(round) || {
      number: round,
      title: round < 0 ? `Losers Round ${Math.abs(round)}` : `Round ${round}`,
      bestOf: 1,
      groupIndex: null,
      stageType: "Tournament",
    };
    const slots = [normalizedSlot(match, 1), normalizedSlot(match, 2)];
    return {
      id: String(match.id || `match-${index + 1}`),
      identifier: String(match.identifier ?? match.raw_identifier ?? index + 1),
      rawIdentifier: String(match.raw_identifier || match.identifier || index + 1),
      round,
      title: metadata.title,
      bestOf: metadata.bestOf,
      groupIndex: metadata.groupIndex,
      stageType: metadata.stageType,
      state: String(match.state || "open"),
      entries: slots.map((slot) => slot.name).filter(Boolean),
      slots,
      scores: Array.isArray(match.scores) ? match.scores.map(Number) : [],
      winnerId: match.winner_id ?? null,
      loserId: match.loser_id ?? null,
      isGroupMatch: Boolean(match.is_group_match),
    };
  });

  const entrants = participants.map(participantDisplayName).filter(Boolean);
  if (!entrants.length) {
    const seen = new Set();
    for (const match of matches) {
      for (const entry of match.entries) {
        const key = entrantKey(entry);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        entrants.push(entry);
      }
    }
  }
  if (entrants.length < 2) throw new Error("This tournament does not expose at least two participants yet.");

  const byRound = new Map();
  for (const match of matches) {
    const key = `${match.stageType}:${match.groupIndex ?? "final"}:${match.round}`;
    if (!byRound.has(key)) {
      byRound.set(key, {
        number: match.round,
        title: match.title,
        bestOf: match.bestOf,
        groupIndex: match.groupIndex,
        stageType: match.stageType,
        matches: [],
      });
    }
    byRound.get(key).matches.push(match);
  }

  const competitionRounds = [...byRound.values()].sort((a, b) => {
    if (a.groupIndex !== b.groupIndex) return Number(a.groupIndex ?? Number.MAX_SAFE_INTEGER) - Number(b.groupIndex ?? Number.MAX_SAFE_INTEGER);
    if (a.number >= 0 && b.number < 0) return -1;
    if (a.number < 0 && b.number >= 0) return 1;
    return Math.abs(a.number) - Math.abs(b.number);
  });
  const possiblePairCount = entrants.length > 1 ? entrants.length * (entrants.length - 1) / 2 : 1;
  const cycles = competitionType === "round-robin"
    ? Math.max(1, Math.min(3, Math.round(matches.length / possiblePairCount) || 1))
    : 1;

  return {
    competitionType,
    competitionLabel: COMPETITION_LABELS[competitionType] || "Tournament",
    format: inferTournamentFormat(entrants),
    entrants,
    competition: {
      type: competitionType,
      label: COMPETITION_LABELS[competitionType] || "Tournament",
      finalStageType,
      state: String(tournament.state || ""),
      rounds: competitionRounds,
      matches,
      cycles,
      swissRounds: Math.max(1, ...competitionRounds.map((round) => Math.abs(round.number)), 1),
      participantsPerMatch: Math.max(2, Number(tournament.participants_per_match || 2)),
      participantCountToAdvance: Math.max(1, Number(tournament.participant_count_to_advance || 1)),
      groups: groups.map((group, index) => ({
        index: Number(group.index ?? group.group_index ?? index),
        name: String(group.name || group.title || `Group ${index + 1}`),
      })),
    },
  };
}

function parseTournamentPage(html) {
  return parseTournamentData(embeddedTournamentData(html));
}

function competitionWinnerSlot(match) {
  const winnerId = String(match?.winnerId ?? "");
  if (winnerId) {
    const index = (match.slots || []).findIndex((slot) => String(slot?.participantId ?? "") === winnerId);
    if (index !== -1) return index;
  }
  const scores = Array.isArray(match?.scores) ? match.scores : [];
  if (scores.length >= 2 && Number.isFinite(scores[0]) && Number.isFinite(scores[1]) && scores[0] !== scores[1]) {
    return scores[0] > scores[1] ? 0 : 1;
  }
  return null;
}

function competitionToExactRounds(competition) {
  if (!Array.isArray(competition?.rounds)) return [];
  const sourceByIdentifier = new Map();
  const positiveRounds = competition.rounds
    .filter((round) => Number(round.number) > 0)
    .sort((left, right) => Number(left.number) - Number(right.number));
  const rounds = positiveRounds.map((round, roundIndex) => {
    const matches = (round.matches || []).map((match, matchIndex) => {
      const sources = [];
      const sourceSlots = {};
      (match.slots || []).forEach((slot, slotIndex) => {
        const source = sourceByIdentifier.get(String(slot?.sourceIdentifier || ""));
        if (!source || source.roundIndex !== roundIndex - 1) return;
        sources.push(source.matchIndex);
        sourceSlots[String(source.matchIndex)] = slotIndex;
      });
      const winnerSlot = competitionWinnerSlot(match);
      const slots = match.slots || [];
      const rowGap = 46;
      const spacing = rowGap * (2 ** roundIndex);
      const y = matchIndex * spacing + (spacing - rowGap) / 2;
      const template = {
        x: roundIndex,
        y,
        entries: slots.map((slot) => slot?.name || "").filter(Boolean),
        sources,
        sourceSlots,
        actual: {
          id: match.id,
          identifier: match.identifier,
          state: match.state,
          complete: /^complete/i.test(match.state) && winnerSlot !== null,
          scores: match.scores || [],
          winnerSlot,
          winnerName: winnerSlot === null ? "" : slots[winnerSlot]?.name || "",
          loserName: winnerSlot === null ? "" : slots[1 - winnerSlot]?.name || "",
        },
      };
      sourceByIdentifier.set(String(match.identifier), { roundIndex, matchIndex });
      return template;
    });
    return { x: roundIndex, matches };
  });
  return rounds.filter((round) => round.matches.length);
}

function attachCompetitionResults(svgRounds, competition) {
  if (!Array.isArray(svgRounds) || !Array.isArray(competition?.rounds)) return svgRounds;
  const roundsByNumber = new Map(competition.rounds.map((round) => [Number(round.number), round]));

  return svgRounds.map((svgRound, roundIndex) => {
    const competitionRound = roundsByNumber.get(roundIndex + 1) || competition.rounds[roundIndex];
    if (!competitionRound?.matches?.length) return svgRound;
    const available = new Set(competitionRound.matches.map((_, index) => index));

    const matches = svgRound.matches.map((svgMatch, matchIndex) => {
      const svgNames = new Set(svgMatch.entries.map(entrantKey).filter(Boolean));
      const ranked = [...available].map((candidateIndex) => {
        const candidate = competitionRound.matches[candidateIndex];
        const overlap = (candidate.entries || []).reduce((sum, name) => sum + Number(svgNames.has(entrantKey(name))), 0);
        return { candidate, candidateIndex, overlap };
      }).sort((a, b) => b.overlap - a.overlap || Math.abs(a.candidateIndex - matchIndex) - Math.abs(b.candidateIndex - matchIndex));
      const selected = ranked[0];
      if (!selected) return svgMatch;
      available.delete(selected.candidateIndex);

      const winnerSlot = competitionWinnerSlot(selected.candidate);
      const slots = selected.candidate.slots || [];
      return {
        ...svgMatch,
        actual: {
          id: selected.candidate.id,
          identifier: selected.candidate.identifier,
          state: selected.candidate.state,
          complete: /^complete/i.test(selected.candidate.state) && winnerSlot !== null,
          scores: selected.candidate.scores || [],
          winnerSlot,
          winnerName: winnerSlot === null ? "" : slots[winnerSlot]?.name || selected.candidate.entries?.[winnerSlot] || "",
          loserName: winnerSlot === null ? "" : slots[1 - winnerSlot]?.name || selected.candidate.entries?.[1 - winnerSlot] || "",
        },
      };
    });

    return {
      ...svgRound,
      title: competitionRound.title || svgRound.title,
      bestOf: competitionRound.bestOf || svgRound.bestOf || 1,
      matches,
    };
  });
}

function normalizeChallongeUrl(input) {
  let parsed;
  try {
    parsed = new URL(String(input || "").trim());
  } catch {
    throw new Error("Enter a full Challonge tournament link.");
  }
  if (!/^(www\.)?challonge\.com$/i.test(parsed.hostname)) {
    throw new Error("That is not a Challonge link.");
  }
  const parts = parsed.pathname.split("/").filter(Boolean).map((part) => part.replace(/\.svg$/i, ""));
  const ignored = new Set(["standings", "participants", "settings", "matches"]);
  const clean = parts.filter((part) => !ignored.has(part.toLowerCase()));
  if (!clean.length || ["users", "search"].includes(clean[0].toLowerCase())) {
    throw new Error("Use a link to one tournament, not a user or search page.");
  }
  const locale = clean.length > 1 && /^[a-z]{2}$/i.test(clean[0]) ? clean.shift() : "";
  const scope = clean.length > 1 && /^races?$/i.test(clean[0]) ? clean.shift().toLowerCase() : "";
  const slug = clean[0];
  if (!/^[a-z0-9_-]+$/i.test(slug)) throw new Error("The tournament code is not valid.");
  const base = `https://challonge.com/${locale ? `${locale}/` : ""}${scope ? `${scope}/` : ""}${slug}`;
  return { slug, base, module: `${base}/module`, svg: `${base}.svg` };
}

async function fetchText(url, accept) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(15000),
        headers: {
          accept,
          "user-agent": "Mozilla/5.0 TBC-Tournament-Predictor/1.0",
        },
      });
      if (!response.ok) throw new Error(`Challonge returned ${response.status}`);
      const body = await response.text();
      return body;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }
  throw lastError;
}

async function fetchSvg(url) {
  const body = await fetchText(url, "image/svg+xml,text/html");
  if (!/<svg\b/i.test(body)) throw new Error("Challonge did not return a bracket SVG");
  return body;
}

async function fetchTournamentPage(normalized) {
  let lastError;
  for (const url of [normalized.module, normalized.base]) {
    try {
      return await fetchText(url, "text/html,application/xhtml+xml");
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function parseAvatarIds(value) {
  return [...new Set(String(value || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => /^\d{1,20}$/.test(entry) && entry !== "0"))]
    .slice(0, 100);
}

async function fetchAvatarHeadshots(ids) {
  const now = Date.now();
  const missing = ids.filter((id) => !avatarCache.has(id) || avatarCache.get(id).expires <= now);
  if (missing.length) {
    let payload = null;
    let lastError = null;
    for (const endpoint of ROBLOX_AVATAR_ENDPOINTS) {
      try {
        const url = new URL(endpoint);
        url.searchParams.set("userIds", missing.join(","));
        url.searchParams.set("size", "150x150");
        url.searchParams.set("format", "Png");
        url.searchParams.set("isCircular", "true");
        const upstream = await fetch(url, {
          signal: AbortSignal.timeout(10000),
          headers: {
            accept: "application/json",
            "user-agent": "Mozilla/5.0 TBC-Tournament-Predictor/1.0",
          },
        });
        if (!upstream.ok) throw new Error(`${url.hostname} returned ${upstream.status}`);
        const candidate = await upstream.json();
        if (!Array.isArray(candidate?.data)) throw new Error(`${url.hostname} returned invalid avatar data`);
        payload = candidate;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!payload) throw lastError || new Error("Roblox avatar services were unavailable.");
    const byId = new Map((payload.data || []).map((record) => [String(record.targetId), record]));
    for (const id of missing) {
      const record = byId.get(id) || { targetId: Number(id), state: "Error", imageUrl: null };
      const completed = String(record.state).toLowerCase() === "completed";
      avatarCache.set(id, { record, expires: now + (completed ? 24 * 60 * 60 * 1000 : 60 * 1000) });
    }
  }
  return ids.map((id) => avatarCache.get(id)?.record).filter(Boolean);
}

async function fetchAvatarImage(id) {
  const now = Date.now();
  const cached = avatarImageCache.get(id);
  if (cached?.expires > now) return cached;

  const [record] = await fetchAvatarHeadshots([id]);
  const imageUrl = new URL(String(record?.imageUrl || ""));
  const trustedHost = imageUrl.hostname === "rbxcdn.com" || imageUrl.hostname.endsWith(".rbxcdn.com");
  if (String(record?.state).toLowerCase() !== "completed" || imageUrl.protocol !== "https:" || !trustedHost) {
    throw new Error("Roblox has not produced this avatar yet.");
  }

  const upstream = await fetch(imageUrl, {
    signal: AbortSignal.timeout(15000),
    headers: {
      accept: "image/avif,image/webp,image/png,image/*",
      "user-agent": "Mozilla/5.0 TBC-Tournament-Predictor/1.0",
    },
  });
  const contentType = String(upstream.headers.get("content-type") || "").split(";")[0];
  if (!upstream.ok || !contentType.startsWith("image/")) throw new Error("Roblox avatar image was unavailable.");
  const value = {
    body: Buffer.from(await upstream.arrayBuffer()),
    contentType,
    expires: now + 24 * 60 * 60 * 1000,
  };
  avatarImageCache.set(id, value);
  return value;
}

const API_CORS_HEADERS = Object.freeze({
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "Content-Type, Accept",
});

function sendJson(response, status, value) {
  response.writeHead(status, {
    ...API_CORS_HEADERS,
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(value));
}

function serveFile(response, pathname) {
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.resolve(PUBLIC_DIR, requested);
  if (!file.startsWith(path.resolve(PUBLIC_DIR)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    sendJson(response, 404, { error: "Not found" });
    return;
  }
  const mime = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml" }[path.extname(file)] || "application/octet-stream";
  response.writeHead(200, {
    "content-type": `${mime}; charset=utf-8`,
    "cache-control": "no-store",
  });
  fs.createReadStream(file).pipe(response);
}

function createServer() {
  const players = loadPlayers();
  return http.createServer((request, response) => {
    const requestUrl = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    if (request.method === "OPTIONS" && requestUrl.pathname.startsWith("/api/")) {
      response.writeHead(204, {
        ...API_CORS_HEADERS,
        "access-control-max-age": "86400",
      });
      response.end();
      return;
    }
    if (request.method === "GET" && requestUrl.pathname === "/health") {
      sendJson(response, 200, { status: "ok" });
      return;
    }
    if (request.method === "GET" && requestUrl.pathname === "/api/players") {
      sendJson(response, 200, { generatedFrom: "main_tournaments.sqlite", count: players.length, players });
      return;
    }
    if (request.method === "GET" && requestUrl.pathname === "/api/avatars") {
      const ids = parseAvatarIds(requestUrl.searchParams.get("ids"));
      if (!ids.length) {
        sendJson(response, 400, { error: "Provide at least one valid Roblox user ID." });
        return;
      }
      fetchAvatarHeadshots(ids)
        .then((data) => sendJson(response, 200, { data }))
        .catch(() => sendJson(response, 502, { error: "Roblox avatar thumbnails are temporarily unavailable." }));
      return;
    }
    if (request.method === "GET" && requestUrl.pathname === "/api/avatar-image") {
      const [id] = parseAvatarIds(requestUrl.searchParams.get("id"));
      if (!id) {
        sendJson(response, 400, { error: "Provide one valid Roblox user ID." });
        return;
      }
      fetchAvatarImage(id)
        .then((avatar) => {
          response.writeHead(200, {
            ...API_CORS_HEADERS,
            "content-type": avatar.contentType,
            "content-length": avatar.body.length,
            "cache-control": "public, max-age=86400",
          });
          response.end(avatar.body);
        })
        .catch(() => sendJson(response, 502, { error: "Roblox avatar image is temporarily unavailable." }));
      return;
    }
    if (request.method === "POST" && requestUrl.pathname === "/api/bracket") {
      let body = "";
      request.on("data", (chunk) => {
        body += chunk;
        if (body.length > 20_000) request.destroy();
      });
      request.on("end", async () => {
        try {
          const payload = JSON.parse(body || "{}");
          const normalized = normalizeChallongeUrl(payload.url);
          let pageBracket = null;
          let pageError = null;
          try {
            const page = await fetchTournamentPage(normalized);
            pageBracket = parseTournamentPage(page);
          } catch (error) {
            pageError = error;
          }

          if (pageBracket && pageBracket.competitionType !== "single-elimination") {
            sendJson(response, 200, { ...normalized, ...pageBracket, fetchedAt: new Date().toISOString() });
            return;
          }

          try {
            const svg = await fetchSvg(normalized.svg);
            const bracket = parseSvg(svg);
            if (bracket.entrants.length < 2) throw new Error("This bracket does not show at least two entrants yet.");
            const rounds = pageBracket?.competition
              ? attachCompetitionResults(bracket.rounds, pageBracket.competition)
              : bracket.rounds;
            sendJson(response, 200, {
              ...normalized,
              ...bracket,
              rounds,
              competitionType: pageBracket?.competitionType || "single-elimination",
              competitionLabel: pageBracket?.competitionLabel || COMPETITION_LABELS["single-elimination"],
              competition: pageBracket?.competition || null,
              fetchedAt: new Date().toISOString(),
            });
          } catch (svgError) {
            if (!pageBracket) throw pageError || svgError;
            sendJson(response, 200, { ...normalized, ...pageBracket, fetchedAt: new Date().toISOString() });
          }
        } catch (error) {
          sendJson(response, 400, { error: error.message || "Could not read that bracket." });
        }
      });
      return;
    }
    if (request.method === "GET") {
      serveFile(response, requestUrl.pathname);
      return;
    }
    sendJson(response, 405, { error: "Method not allowed" });
  });
}

if (require.main === module) {
  createServer().listen(PORT, HOST, () => {
    console.log(`TBC Tournament Predictor: http://127.0.0.1:${PORT}`);
  });
}

module.exports = {
  COMPETITION_LABELS,
  attachCompetitionResults,
  createServer,
  embeddedTournamentData,
  inferTournamentFormat,
  loadPlayers,
  normalizeChallongeUrl,
  normalizeCompetitionType,
  parseCsv,
  parseAvatarIds,
  parseSvg,
  parseTournamentData,
  parseTournamentPage,
  competitionToExactRounds,
};
