const state = {
  players: [],
  aliasMap: new Map(),
  aliases: [],
  entrants: [],
  format: "1v1",
  competitionType: "single-elimination",
  competitionData: null,
  forecastMode: "balanced",
  bracketScaleMode: "auto",
  bracketScale: 1,
  spectatorMode: false,
  spectatorPreviousScaleMode: "auto",
  predictionRandom: null,
  sourceUrl: "",
  exactRounds: null,
  headToHead: new Map(),
  headToHeadEvents: [],
  historicalHeadToHead: new Map(),
  overrides: new Map(),
  savedScenarios: [],
  explanationMatches: [],
  selectedExplanationMatch: 0,
  teamSynergy: {
    pairs: new Map(),
    rosters: new Map(),
    pairCount: 0,
  },
  teamSynergyEvents: [],
  historicalTeamSynergy: {
    pairs: new Map(),
    rosters: new Map(),
    pairCount: 0,
  },
  tournamentHistory: new Map(),
  historicalContext: null,
  historicalPlayerCache: new Map(),
  seriesLengths: [],
  chanceCache: new Map(),
  backtest: null,
  activeView: "archive",
  share: {
    tournament: null,
    duel: null,
    appliedTournamentRoute: "",
  },
  duel: {
    format: "1v1",
    rosters: { a: [null], b: [null] },
    bestOf: 3,
    gameChance: 0.5,
    suggestions: {},
    suggestionPools: {},
    suggestionVisible: {},
    activeSuggestion: {},
  },
};

const duelControls = new Map();
let bracketCachePromise = null;

function apiUrl(pathname) {
  return globalThis.TbcRuntime?.apiUrl?.(pathname) || pathname;
}

function bracketSlug(value) {
  try {
    const url = new URL(String(value || ""), globalThis.location?.href || "https://challonge.com");
    const segments = url.pathname.split("/").filter(Boolean);
    while (/^(?:standings|module)$/i.test(segments.at(-1) || "")) segments.pop();
    return String(segments.at(-1) || "").replace(/\.svg$/i, "").toLowerCase();
  } catch {
    return String(value || "").split("/").filter(Boolean).at(-1)?.replace(/\.svg$/i, "").toLowerCase() || "";
  }
}

async function archivedBracket(value) {
  if (!bracketCachePromise) {
    bracketCachePromise = fetch("bracket-cache.json", { cache: "no-cache" })
      .then((response) => {
        if (!response.ok) throw new Error("Archived bracket data is unavailable.");
        return response.json();
      })
      .catch((error) => {
        bracketCachePromise = null;
        throw error;
      });
  }
  const payload = await bracketCachePromise;
  return payload.brackets?.[bracketSlug(value)] || null;
}

async function liveBracket(value) {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(apiUrl("/api/bracket"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: value }),
      signal: controller.signal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Could not load the live bracket.");
    return result;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

async function bracketData(value) {
  const usesRemoteApi = Boolean(globalThis.TbcRuntime?.apiBase);
  if (usesRemoteApi) {
    const cached = await archivedBracket(value).catch(() => null);
    if (cached) return cached;
  }
  try {
    return await liveBracket(value);
  } catch (liveError) {
    const cached = await archivedBracket(value).catch(() => null);
    if (cached) return cached;
    throw new Error(
      usesRemoteApi
        ? "This bracket is not in the archive, and the live Challonge loader is temporarily unavailable."
        : liveError.message || "Could not load that bracket.",
    );
  }
}

// An entrant without a resolved historical identity starts below the recorded field.
const UNMATCHED_PLAYER_RATING = 900;
const DUEL_SUGGESTION_PAGE_SIZE = 24;
const OVERRIDE_STORAGE_KEY = "tbc-predictor-overrides-v1";
const SCENARIO_STORAGE_KEY = "tbc-predictor-scenarios-v1";
const MAX_SAVED_SCENARIOS = 12;
const OVERRIDE_PRESETS = Object.freeze({
  none: { label: "No adjustment", adjustment: 0 },
  active: { label: "Currently active", adjustment: 45 },
  underrated: { label: "Underrated", adjustment: 70 },
  washed: { label: "Washed", adjustment: -90 },
  carried: { label: "Likely carried", adjustment: -70 },
  custom: { label: "Custom", adjustment: 0 },
});

const elements = {
  appNavigationButtons: [...document.querySelectorAll("[data-app-view]")],
  archiveWorkspace: document.querySelector("#archiveWorkspace"),
  tournamentWorkspace: document.querySelector("#tournamentWorkspace"),
  duelWorkspace: document.querySelector("#duelWorkspace"),
  databaseStatus: document.querySelector("#databaseStatus"),
  databaseStatusText: document.querySelector("#databaseStatusText"),
  bracketForm: document.querySelector("#bracketForm"),
  bracketUrl: document.querySelector("#bracketUrl"),
  loadButton: document.querySelector("#loadButton"),
  loadStatus: document.querySelector("#loadStatus"),
  entrantsInput: document.querySelector("#entrantsInput"),
  entrantCount: document.querySelector("#entrantCount"),
  resolutionSummary: document.querySelector("#resolutionSummary"),
  overrideSettings: document.querySelector("#overrideSettings"),
  overrideSummary: document.querySelector("#overrideSummary"),
  overrideList: document.querySelector("#overrideList"),
  resetOverridesButton: document.querySelector("#resetOverridesButton"),
  competitionType: document.querySelector("#competitionType"),
  competitionNote: document.querySelector("#competitionNote"),
  forecastModeInputs: [...document.querySelectorAll('input[name="forecastMode"]')],
  seriesSettings: document.querySelector("#seriesSettings"),
  seriesControls: document.querySelector("#seriesControls"),
  predictButton: document.querySelector("#predictButton"),
  scenarioName: document.querySelector("#scenarioName"),
  saveScenarioButton: document.querySelector("#saveScenarioButton"),
  savedScenarioList: document.querySelector("#savedScenarioList"),
  clearButton: document.querySelector("#clearButton"),
  emptyState: document.querySelector("#emptyState"),
  predictionView: document.querySelector("#predictionView"),
  predictionKicker: document.querySelector("#predictionKicker"),
  championAvatars: document.querySelector("#championAvatars"),
  championName: document.querySelector("#championName"),
  championDetail: document.querySelector("#championDetail"),
  championOdds: document.querySelector("#championOdds"),
  predictionConfidenceBadge: document.querySelector("#predictionConfidenceBadge"),
  predictionConfidenceDetail: document.querySelector("#predictionConfidenceDetail"),
  predictionCopyLinkButton: document.querySelector("#predictionCopyLinkButton"),
  predictionExportButton: document.querySelector("#predictionExportButton"),
  spectatorButton: document.querySelector("#spectatorButton"),
  spectatorExitButton: document.querySelector("#spectatorExitButton"),
  bracketSummary: document.querySelector("#bracketSummary"),
  bracketScroll: document.querySelector("#bracketScroll"),
  bracketStage: document.querySelector("#bracketStage"),
  bracketGrid: document.querySelector("#bracketGrid"),
  bracketScaleControl: document.querySelector(".bracket-scale-control"),
  bracketTab: document.querySelector('[data-view="bracket"]'),
  bracketScaleButtons: [...document.querySelectorAll("[data-bracket-scale]")],
  fieldTableBody: document.querySelector("#fieldTableBody"),
  explanationTab: document.querySelector("#explanationTab"),
  explanationTitle: document.querySelector("#explanationTitle"),
  explanationMatchSelect: document.querySelector("#explanationMatchSelect"),
  explanationProbability: document.querySelector("#explanationProbability"),
  explanationGrid: document.querySelector("#explanationGrid"),
  backtestTab: document.querySelector("#backtestTab"),
  backtestScope: document.querySelector("#backtestScope"),
  backtestAccuracy: document.querySelector("#backtestAccuracy"),
  backtestAccuracyDetail: document.querySelector("#backtestAccuracyDetail"),
  backtestUpsets: document.querySelector("#backtestUpsets"),
  backtestUpsetDetail: document.querySelector("#backtestUpsetDetail"),
  backtestBrier: document.querySelector("#backtestBrier"),
  backtestConfidence: document.querySelector("#backtestConfidence"),
  backtestConfidenceDetail: document.querySelector("#backtestConfidenceDetail"),
  backtestCalibrationBody: document.querySelector("#backtestCalibrationBody"),
  backtestMatchesBody: document.querySelector("#backtestMatchesBody"),
  duelPageTitle: document.querySelector("#duelPageTitle"),
  duelPageDescription: document.querySelector("#duelPageDescription"),
  duelFormatInputs: [...document.querySelectorAll('input[name="duelFormat"]')],
  duelTeamAInputs: document.querySelector("#duelTeamAInputs"),
  duelTeamBInputs: document.querySelector("#duelTeamBInputs"),
  duelTeamLabelA: document.querySelector("#duelTeamLabelA"),
  duelTeamLabelB: document.querySelector("#duelTeamLabelB"),
  duelTeamCountA: document.querySelector("#duelTeamCountA"),
  duelTeamCountB: document.querySelector("#duelTeamCountB"),
  duelResetButton: document.querySelector("#duelResetButton"),
  duelShareActions: document.querySelector("#duelShareActions"),
  duelCopyLinkButton: document.querySelector("#duelCopyLinkButton"),
  duelExportButton: document.querySelector("#duelExportButton"),
  duelSwapButton: document.querySelector("#duelSwapButton"),
  duelBestOfInputs: [...document.querySelectorAll('input[name="duelBestOf"]')],
  duelBuilderStatus: document.querySelector("#duelBuilderStatus"),
  duelEmptyState: document.querySelector("#duelEmptyState"),
  duelEmptyA: document.querySelector("#duelEmptyA"),
  duelEmptyB: document.querySelector("#duelEmptyB"),
  duelEmptyTitle: document.querySelector("#duelEmptyTitle"),
  duelResults: document.querySelector("#duelResults"),
  duelAvatarsA: document.querySelector("#duelAvatarsA"),
  duelAvatarsB: document.querySelector("#duelAvatarsB"),
  duelSideLabelA: document.querySelector("#duelSideLabelA"),
  duelSideLabelB: document.querySelector("#duelSideLabelB"),
  duelNameA: document.querySelector("#duelNameA"),
  duelNameB: document.querySelector("#duelNameB"),
  duelMetaA: document.querySelector("#duelMetaA"),
  duelMetaB: document.querySelector("#duelMetaB"),
  duelChanceA: document.querySelector("#duelChanceA"),
  duelChanceB: document.querySelector("#duelChanceB"),
  duelSeriesLabel: document.querySelector("#duelSeriesLabel"),
  duelScore: document.querySelector("#duelScore"),
  duelWinner: document.querySelector("#duelWinner"),
  duelConfidence: document.querySelector("#duelConfidence"),
  duelSimulateButton: document.querySelector("#duelSimulateButton"),
  duelProbabilityA: document.querySelector("#duelProbabilityA"),
  duelProbabilityB: document.querySelector("#duelProbabilityB"),
  duelGameChance: document.querySelector("#duelGameChance"),
  duelHistoryBand: document.querySelector("#duelHistoryBand"),
  duelHistoryScore: document.querySelector("#duelHistoryScore"),
  duelHistoryDetail: document.querySelector("#duelHistoryDetail"),
  duelProfileNameA: document.querySelector("#duelProfileNameA"),
  duelProfileNameB: document.querySelector("#duelProfileNameB"),
  duelProfileLabelA: document.querySelector("#duelProfileLabelA"),
  duelProfileLabelB: document.querySelector("#duelProfileLabelB"),
  duelRosterProfileA: document.querySelector("#duelRosterProfileA"),
  duelRosterProfileB: document.querySelector("#duelRosterProfileB"),
  duelEvidenceLabel: document.querySelector("#duelEvidenceLabel"),
  duelTablePlayerA: document.querySelector("#duelTablePlayerA"),
  duelTablePlayerB: document.querySelector("#duelTablePlayerB"),
  duelComparisonBody: document.querySelector("#duelComparisonBody"),
  duelModelNote: document.querySelector("#duelModelNote"),
};

const COMPETITION_NOTES = Object.freeze({
  "single-elimination": "Winners advance through a knockout bracket.",
  "double-elimination": "An entrant is eliminated after its second match loss.",
  "round-robin": "Every entrant plays every other entrant; standings decide the winner.",
  swiss: "Entrants are paired by record, with repeat matchups avoided where possible.",
  "free-for-all": "The whole field is ranked in a strength-based placement forecast.",
  leaderboard: "The whole field is ranked in a strength-based leaderboard forecast.",
  "two-stage": "Group and final-stage data are loaded when available; title odds use the full field.",
  "single-race": "The field is ranked in one strength-based race forecast.",
  "time-trial": "The field is ranked in one strength-based time-trial forecast.",
  "grand-prix": "The field is ranked in a strength-based Grand Prix forecast.",
});

function competitionLabel(type = state.competitionType) {
  return globalThis.TbcCompetitionCore?.label(type) || "Tournament";
}

function setCompetitionType(type, { preserveData = false } = {}) {
  const allowed = globalThis.TbcCompetitionCore?.LABELS || {};
  const nextType = Object.hasOwn(allowed, type) ? type : "single-elimination";
  state.competitionType = nextType;
  if (!preserveData) {
    state.competitionData = null;
    state.exactRounds = null;
    state.seriesLengths = [];
  }
  state.chanceCache.clear();
  elements.competitionType.value = nextType;
  elements.competitionNote.textContent = COMPETITION_NOTES[nextType] || "Tournament structure forecast.";
  elements.bracketTab.textContent = nextType === "single-elimination" || nextType === "double-elimination"
    ? "Projected bracket"
    : globalThis.TbcCompetitionCore?.isFieldRanking(nextType)
      ? "Placement forecast"
      : "Projected standings";
}

function normalizeName(value) {
  return String(value || "")
    .trim()
    .replace(/^@+/, "")
    .replace(/^[#\d.\-]+\s*/, "")
    .replace(/[\s.\-]+/g, "_")
    .replace(/[^a-z0-9_]/gi, "")
    .toLowerCase();
}

function buildAliasIndex(players) {
  const map = new Map();
  for (const player of players) {
    const names = [player.name, ...player.aliases];
    for (const name of names) {
      const key = normalizeName(name);
      if (!key) continue;
      const existing = map.get(key);
      if (!existing || (player.userId && !existing.userId) || player.rank < existing.rank) map.set(key, player);
    }
  }
  state.aliasMap = map;
  state.aliases = [...map.keys()].filter((name) => name.length >= 4).sort((a, b) => b.length - a.length);
}

function activateHistoricalContext(sourceUrl) {
  const Historical = globalThis.TbcHistoricalCore;
  const slug = Historical?.tournamentSlug(sourceUrl);
  const context = slug ? state.tournamentHistory.get(slug) || null : null;
  state.historicalContext = context;
  state.historicalPlayerCache.clear();
  state.chanceCache.clear();
  state.historicalHeadToHead = context
    ? Historical.headToHeadRecords(state.headToHeadEvents, context)
    : new Map();
  state.historicalTeamSynergy = context
    ? Historical.teamSynergyRecords(state.teamSynergyEvents, context)
    : { pairs: new Map(), rosters: new Map(), pairCount: 0 };
  return context;
}

function predictionPlayer(player) {
  if (!player || !state.historicalContext || state.activeView !== "tournament") return player;
  const identity = playerIdentityKey(player);
  if (state.historicalPlayerCache.has(identity)) return state.historicalPlayerCache.get(identity);
  const snapshot = globalThis.TbcHistoricalCore.playerSnapshot(player, state.historicalContext);
  const classify = globalThis.TbcRankingClasses?.classForRating;
  snapshot.rankingClass = typeof classify === "function"
    ? classify(snapshot.hybridRating, snapshot.hybridStatus)
    : null;
  state.historicalPlayerCache.set(identity, snapshot);
  return snapshot;
}

function historicalModeLabel() {
  if (!state.historicalContext) return "";
  return `Historical mode: evidence frozen before ${displayDate(state.historicalContext.date)}`;
}

function applyCommunityTiers() {
  const tiers = Array.isArray(globalThis.TbcCommunityTiers) ? globalThis.TbcCommunityTiers : [];
  const applied = new Set();
  let unmatched = 0;
  for (const { name, tier } of tiers) {
    const player = resolveName(name, false);
    if (!player) {
      unmatched += 1;
      continue;
    }
    const identity = player.userId || normalizeName(player.name);
    if (applied.has(identity)) continue;
    player.communityTier = tier;
    applied.add(identity);
  }
  return { applied: applied.size, unmatched };
}

function applyRankingClasses() {
  const classify = globalThis.TbcRankingClasses?.classForRating;
  let applied = 0;
  let unranked = 0;
  let rated = 0;
  for (const player of state.players) {
    const rankingClass = typeof classify === "function"
      ? classify(player.hybridRating, player.hybridStatus)
      : null;
    if (!rankingClass) {
      unranked += 1;
      continue;
    }
    player.rankingClass = rankingClass;
    applied += 1;
    if (player.hybridStatus !== "Unrated" && Number(player.hybridMatches) > 0) rated += 1;
  }
  return { applied, rated, unranked };
}

function levenshtein(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = current[0];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      rowMin = Math.min(rowMin, current[j]);
    }
    if (rowMin > 1) return 2;
    previous = current;
  }
  return previous[b.length];
}

function resolveName(raw, allowFuzzy = true) {
  const cleaned = String(raw || "")
    .replace(/<@!?\d+>/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .trim();
  const candidate = normalizeName(cleaned.split("/")[0]);
  if (!candidate) return null;
  if (state.aliasMap.has(candidate)) return state.aliasMap.get(candidate);
  if (!allowFuzzy || candidate.length < 5) return null;

  let found = null;
  for (const alias of state.aliases) {
    if (Math.abs(alias.length - candidate.length) > 1) continue;
    if (alias[0] !== candidate[0]) continue;
    if (levenshtein(alias, candidate) <= 1) {
      if (found && found.userId !== state.aliasMap.get(alias).userId) return null;
      found = state.aliasMap.get(alias);
    }
  }
  return found;
}

function expectedRosterSize() {
  return Number(state.format[0]) || 1;
}

function inferFormatFromEntrants(entrants) {
  const rosterSizes = (entrants || []).map((entry) => String(entry || "")
    .split(/\s*(?:,|\||\+|&|;|\s+and\s+)\s*/i)
    .filter(Boolean).length);
  if (!rosterSizes.length) return "1v1";
  const counts = new Map();
  rosterSizes.forEach((size) => {
    const clamped = Math.min(8, Math.max(1, size));
    counts.set(clamped, (counts.get(clamped) || 0) + 1);
  });
  const size = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 1;
  return `${size}v${size}`;
}

function setFormat(format) {
  const match = String(format || "").match(/^([1-8])v\1$/);
  const nextFormat = match ? match[0] : "1v1";
  state.format = nextFormat;
  state.chanceCache.clear();
  let input = document.querySelector(`input[name="format"][value="${nextFormat}"]`);
  if (!input) {
    const control = document.querySelector(".segmented-control");
    const label = document.createElement("label");
    input = document.createElement("input");
    input.type = "radio";
    input.name = "format";
    input.value = nextFormat;
    const text = document.createElement("span");
    text.textContent = nextFormat;
    input.addEventListener("change", () => {
      setFormat(input.value);
      parseEntrants({ preserveExact: true });
    });
    label.append(input, text);
    control.append(label);
    control.style.gridTemplateColumns = `repeat(${control.querySelectorAll("label").length}, minmax(0, 1fr))`;
  }
  if (input) input.checked = true;
}

function resolveEntrant(raw, seed) {
  const expected = expectedRosterSize();
  const segments = expected === 1
    ? [raw]
    : String(raw).split(/\s*(?:,|\||\+|&|;|\s+and\s+)\s*/i).filter(Boolean);
  const players = [];
  const identities = new Set();

  const addPlayer = (player) => {
    if (!player) return;
    const key = player.userId || normalizeName(player.name);
    if (identities.has(key)) return;
    identities.add(key);
    players.push(player);
  };

  for (const segment of segments) addPlayer(predictionPlayer(resolveName(segment)));

  if (players.length < expected && expected > 1) {
    const normalizedRaw = `_${normalizeName(raw)}_`;
    for (const alias of state.aliases) {
      if (players.length >= expected) break;
      if (normalizedRaw.includes(`_${alias}_`) || normalizedRaw.includes(alias)) {
        addPlayer(predictionPlayer(state.aliasMap.get(alias)));
      }
    }
  }

  const memberRating = (player, adjusted = true) => {
    const ratingFor = adjusted ? playerRating : basePlayerRating;
    if (expected === 1) return ratingFor(player);
    const groupedRating = ratingFor(player, state.format);
    const oneVOneRating = ratingFor(player, "1v1");
    // Individual skill carries across formats, while team results still matter most.
    return groupedRating * 0.6 + oneVOneRating * 0.4;
  };
  const memberRatings = players.map((player) => memberRating(player, true));
  const baseMemberRatings = players.map((player) => memberRating(player, false));
  const missing = Math.max(0, expected - memberRatings.length);
  const rosterRatings = [...memberRatings, ...Array(missing).fill(UNMATCHED_PLAYER_RATING)];
  const baseRosterRatings = [...baseMemberRatings, ...Array(missing).fill(UNMATCHED_PLAYER_RATING)];
  const baseRating = globalThis.TbcDuelCore.teamRating(rosterRatings, state.format, UNMATCHED_PLAYER_RATING);
  const unadjustedRating = globalThis.TbcDuelCore.teamRating(baseRosterRatings, state.format, UNMATCHED_PLAYER_RATING);
  const synergy = teammateSynergyForPlayers(players, state.format);
  const rating = baseRating + synergy.adjustment;
  const ratingWithoutOverrides = unadjustedRating + synergy.adjustment;
  return {
    id: `entrant-${seed}`,
    seed: seed + 1,
    raw: raw.trim(),
    players,
    expected,
    rating: Math.round(rating),
    baseRating: Math.round(ratingWithoutOverrides),
    overrideAdjustment: Math.round(rating - ratingWithoutOverrides),
    synergy,
    known: Math.min(players.length, expected),
  };
}

function ratingInfluence() {
  if (state.forecastMode === "upsets") return 0.75;
  if (state.forecastMode === "balanced") return 1.25;
  return 1;
}

function createPredictionSeed() {
  try {
    const values = new Uint32Array(1);
    globalThis.crypto.getRandomValues(values);
    return values[0] || 1;
  } catch {
    return (Date.now() ^ Math.floor(performance.now() * 1000)) >>> 0 || 1;
  }
}

function seededPredictionRandom(seed) {
  let value = Number(seed) >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let result = value;
    result = Math.imul(result ^ result >>> 15, result | 1);
    result ^= result + Math.imul(result ^ result >>> 7, result | 61);
    return ((result ^ result >>> 14) >>> 0) / 4294967296;
  };
}

function predictionRandom() {
  return state.predictionRandom ? state.predictionRandom() : Math.random();
}

function basePlayerRating(player, format = state.format) {
  const historicalNow = player?.historicalAsOf
    ? Date.parse(`${player.historicalAsOf}T00:00:00Z`)
    : undefined;
  return globalThis.TbcRatingCore.playerRating(player, {
    format,
    ...(Number.isFinite(historicalNow) ? { now: historicalNow } : {}),
  });
}

function overrideAdjustment(player) {
  const entry = state.overrides.get(playerIdentityKey(player));
  return Number(entry?.adjustment) || 0;
}

function playerRating(player, format = state.format) {
  return Math.max(650, Math.min(1700, basePlayerRating(player, format) + overrideAdjustment(player)));
}

function entrantFormatStats(entrant) {
  const empty = {
    played: 0,
    wins: 0,
    finals: 0,
    top4: 0,
    matchWins: 0,
    matchLosses: 0,
    tbc2Played: 0,
    tbc2Wins: 0,
    tbc2Finals: 0,
    tbc2Top4: 0,
    tbc2MatchWins: 0,
    tbc2MatchLosses: 0,
    tierRating: null,
  };
  if (!entrant?.players?.length) return empty;
  let tierRatingTotal = 0;
  let tierRatingCount = 0;
  const stats = entrant.players.reduce((total, player) => {
    const selected = state.format === "1v1" ? player.oneVOne : player.grouped;
    const recent = state.format === "1v1" ? player.tbc2?.oneVOne : player.tbc2?.grouped;
    total.played += selected?.played || 0;
    total.wins += selected?.wins || 0;
    total.finals += selected?.finals || 0;
    total.top4 += selected?.top4 || 0;
    total.matchWins += selected?.match?.wins || 0;
    total.matchLosses += selected?.match?.losses || 0;
    total.tbc2Played += recent?.played || 0;
    total.tbc2Wins += recent?.wins || 0;
    total.tbc2Finals += recent?.finals || 0;
    total.tbc2Top4 += recent?.top4 || 0;
    total.tbc2MatchWins += recent?.match?.wins || 0;
    total.tbc2MatchLosses += recent?.match?.losses || 0;
    const tierRating = globalThis.TbcRatingCore.communityTierRating(player.communityTier);
    if (Number.isFinite(tierRating)) {
      tierRatingTotal += tierRating;
      tierRatingCount += 1;
    }
    return total;
  }, {
    played: 0,
    wins: 0,
    finals: 0,
    top4: 0,
    matchWins: 0,
    matchLosses: 0,
    tbc2Played: 0,
    tbc2Wins: 0,
    tbc2Finals: 0,
    tbc2Top4: 0,
    tbc2MatchWins: 0,
    tbc2MatchLosses: 0,
  });
  const rosterSize = Math.max(1, entrant.expected || entrant.players.length);
  return {
    played: stats.played / rosterSize,
    wins: stats.wins / rosterSize,
    finals: stats.finals / rosterSize,
    top4: stats.top4 / rosterSize,
    matchWins: stats.matchWins / rosterSize,
    matchLosses: stats.matchLosses / rosterSize,
    tbc2Played: stats.tbc2Played / rosterSize,
    tbc2Wins: stats.tbc2Wins / rosterSize,
    tbc2Finals: stats.tbc2Finals / rosterSize,
    tbc2Top4: stats.tbc2Top4 / rosterSize,
    tbc2MatchWins: stats.tbc2MatchWins / rosterSize,
    tbc2MatchLosses: stats.tbc2MatchLosses / rosterSize,
    tierRating: tierRatingCount ? tierRatingTotal / tierRatingCount : null,
  };
}

function playerIdentityKey(player) {
  if (!player) return "";
  return player.userId ? `u:${player.userId}` : `n:${normalizeName(player.name)}`;
}

function normalizedOverride(entry) {
  if (!entry || typeof entry !== "object") return null;
  const preset = Object.hasOwn(OVERRIDE_PRESETS, entry.preset) ? entry.preset : "custom";
  if (preset === "none") return null;
  const presetAdjustment = OVERRIDE_PRESETS[preset]?.adjustment || 0;
  const adjustment = Math.max(-250, Math.min(250, Math.round(
    preset === "custom" ? Number(entry.adjustment) || 0 : presetAdjustment,
  )));
  if (!adjustment) return null;
  return { preset, adjustment };
}

function persistOverrides() {
  try {
    localStorage.setItem(OVERRIDE_STORAGE_KEY, JSON.stringify([...state.overrides.entries()]));
  } catch {
    // Private adjustments remain active for this tab when storage is unavailable.
  }
}

function loadOverrides(entries = null) {
  let source = entries;
  if (!Array.isArray(source)) {
    try {
      source = JSON.parse(localStorage.getItem(OVERRIDE_STORAGE_KEY) || "[]");
    } catch {
      source = [];
    }
  }
  state.overrides = new Map();
  for (const item of source || []) {
    if (!Array.isArray(item) || !item[0]) continue;
    const value = normalizedOverride(item[1]);
    if (value) state.overrides.set(String(item[0]), value);
  }
  state.chanceCache.clear();
}

function commitOverride(player, preset, adjustment = 0) {
  const key = playerIdentityKey(player);
  if (!key) return;
  const value = normalizedOverride({ preset, adjustment });
  if (value) state.overrides.set(key, value);
  else state.overrides.delete(key);
  persistOverrides();
  state.chanceCache.clear();
  parseEntrants({ preserveExact: true });
  if (!elements.predictionView.hidden) runPrediction({ scrollToResults: false });
  if (state.activeView === "duel") updateDuelMatchup();
}

function renderOverrideControls() {
  const uniquePlayers = new Map();
  state.entrants.forEach((entrant) => entrant.players.forEach((player) => {
    uniquePlayers.set(playerIdentityKey(player), player);
  }));
  elements.overrideSettings.hidden = uniquePlayers.size === 0;
  elements.overrideList.replaceChildren();
  const activeVisible = [...uniquePlayers.keys()].filter((key) => state.overrides.has(key)).length;
  elements.overrideSummary.textContent = activeVisible ? `${activeVisible} active` : "None active";

  for (const [key, player] of uniquePlayers) {
    const row = document.createElement("div");
    row.className = "override-row";
    const identity = document.createElement("div");
    identity.className = "override-player";
    const avatar = document.createElement("span");
    avatar.className = "player-monogram";
    loadPlayerAvatar(avatar, player);
    const name = document.createElement("span");
    name.textContent = player.name;
    identity.append(avatar, name);

    const control = document.createElement("div");
    control.className = "override-control";
    const select = document.createElement("select");
    select.setAttribute("aria-label", `Temporary adjustment for ${player.name}`);
    const current = state.overrides.get(key);
    Object.entries(OVERRIDE_PRESETS).forEach(([value, preset]) => {
      const option = document.createElement("option");
      option.value = value;
      const signed = preset.adjustment > 0 ? `+${preset.adjustment}` : String(preset.adjustment || "");
      option.textContent = signed ? `${preset.label} (${signed})` : preset.label;
      option.selected = (current?.preset || "none") === value;
      select.append(option);
    });
    const custom = document.createElement("input");
    custom.type = "number";
    custom.min = "-250";
    custom.max = "250";
    custom.step = "5";
    custom.value = String(current?.adjustment || 0);
    custom.hidden = current?.preset !== "custom";
    custom.setAttribute("aria-label", `Custom rating adjustment for ${player.name}`);
    select.addEventListener("change", () => {
      if (select.value === "custom") {
        custom.hidden = false;
        custom.focus();
        return;
      }
      commitOverride(player, select.value);
    });
    custom.addEventListener("change", () => commitOverride(player, "custom", custom.value));
    control.append(select, custom);
    row.append(identity, control);
    elements.overrideList.append(row);
  }
}

function teammateSynergyForPlayers(players, format = state.format) {
  const records = state.historicalContext && state.activeView === "tournament"
    ? state.historicalTeamSynergy
    : state.teamSynergy;
  return globalThis.TbcDuelCore.teamSynergy({
    pairRecords: records.pairs,
    rosterRecords: records.rosters,
    memberKeys: (players || []).map(playerIdentityKey).filter(Boolean),
    format,
  });
}

function displaySynergy(synergy) {
  const adjustment = Number(synergy?.adjustment) || 0;
  const prefix = adjustment > 0 ? "+" : "";
  if (!synergy?.recordedPairs) return "No recorded teammate history";
  return `${prefix}${adjustment.toFixed(1)} rating | ${synergy.recordedPairs}/${synergy.totalPairs} teammate pairs | ${synergy.pairMatchSamples} pair-match samples`;
}

function headToHeadRecord(a, b) {
  const records = state.historicalContext && state.activeView === "tournament"
    ? state.historicalHeadToHead
    : state.headToHead;
  const total = { aWins: 0, bWins: 0, matches: 0 };
  for (const playerA of a?.players || []) {
    for (const playerB of b?.players || []) {
      const keyA = playerIdentityKey(playerA);
      const keyB = playerIdentityKey(playerB);
      if (!keyA || !keyB || keyA === keyB) continue;
      const pairKey = keyA < keyB ? `${keyA}|${keyB}` : `${keyB}|${keyA}`;
      const record = records.get(pairKey);
      if (!record) continue;
      if (keyA < keyB) {
        total.aWins += record.aWins;
        total.bWins += record.bWins;
      } else {
        total.aWins += record.bWins;
        total.bWins += record.aWins;
      }
      total.matches += record.matches;
    }
  }
  return total;
}

function headToHeadSummary(a, b) {
  const record = headToHeadRecord(a, b);
  if (!record.matches) return "";
  return `Previous meetings: ${a.raw} ${record.aWins}-${record.bWins} ${b.raw}`;
}

function parseEntrants({ preserveExact = false } = {}) {
  if (!preserveExact) {
    state.exactRounds = null;
    state.competitionData = null;
  }
  const lines = elements.entrantsInput.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  state.entrants = lines.map(resolveEntrant);
  state.chanceCache.clear();
  elements.entrantCount.textContent = `${lines.length} ${lines.length === 1 ? "entry" : "entries"}`;
  elements.predictButton.disabled = lines.length < 2 || state.players.length === 0;
  const known = state.entrants.reduce((sum, entrant) => sum + entrant.known, 0);
  const expected = lines.length * expectedRosterSize();
  elements.resolutionSummary.replaceChildren();
  if (lines.length) {
    const strong = document.createElement("strong");
    strong.textContent = `${known}/${expected} player identities matched`;
    elements.resolutionSummary.append(strong, document.createTextNode(known < expected ? " · unmatched names use a provisional rating" : " · ready to simulate"));
  }
  renderOverrideControls();
  renderSeriesControls();
}

function seriesRoundCount() {
  if (state.competitionType === "single-elimination") {
    if (state.exactRounds?.length) return state.exactRounds.length;
    return state.entrants.length > 1 ? Math.log2(nextPowerOfTwo(state.entrants.length)) : 0;
  }
  if (state.competitionData?.rounds?.length) return state.competitionData.rounds.length;
  if (state.competitionType === "round-robin") {
    const cycles = state.competitionData?.cycles || 1;
    return state.entrants.length > 1 ? (state.entrants.length - 1 + state.entrants.length % 2) * cycles : 0;
  }
  if (state.competitionType === "swiss") {
    return state.competitionData?.swissRounds || globalThis.TbcCompetitionCore.defaultSwissRounds(state.entrants.length);
  }
  if (state.competitionType === "double-elimination") {
    return state.entrants.length > 1 ? Math.max(2, Math.ceil(Math.log2(state.entrants.length)) * 2) : 0;
  }
  return 0;
}

function ensureSeriesLengths(rounds) {
  state.seriesLengths = state.seriesLengths.slice(0, rounds);
  while (state.seriesLengths.length < rounds) state.seriesLengths.push(1);
}

function seriesLengthForRound(roundIndex) {
  return state.seriesLengths[roundIndex] || state.seriesLengths.at(-1) || 1;
}

function seriesRoundName(index, total) {
  const loadedTitle = state.competitionData?.rounds?.[index]?.title;
  if (loadedTitle) return loadedTitle;
  if (state.competitionType === "round-robin" || state.competitionType === "swiss") return `Round ${index + 1}`;
  if (state.competitionType === "double-elimination") return `Bracket round ${index + 1}`;
  return roundName(index, total);
}

function renderSeriesControls() {
  const rounds = seriesRoundCount();
  elements.seriesControls.replaceChildren();
  elements.seriesSettings.hidden = rounds === 0;
  if (!rounds) return;

  ensureSeriesLengths(rounds);
  for (let index = 0; index < rounds; index += 1) {
    const row = document.createElement("div");
    row.className = "series-row";
    const label = document.createElement("label");
    const select = document.createElement("select");
    const selectId = `series-round-${index}`;
    label.htmlFor = selectId;
    label.textContent = seriesRoundName(index, rounds);
    select.id = selectId;
    select.className = "series-select";
    select.setAttribute("aria-label", `${seriesRoundName(index, rounds)} series length`);
    [1, 3, 5, 7].forEach((length) => {
      const option = document.createElement("option");
      option.value = String(length);
      option.textContent = `BO${length}`;
      option.selected = length === seriesLengthForRound(index);
      select.append(option);
    });
    select.addEventListener("change", () => {
      state.seriesLengths[index] = Number(select.value);
      if (!elements.predictionView.hidden) runPrediction({ scrollToResults: false });
    });
    row.append(label, select);
    elements.seriesControls.append(row);
  }
}

function gameProbability(a, b, roundIndex = 0) {
  if (!a) return 0;
  if (!b) return 1;
  const directKey = `${state.format}|${state.forecastMode}|${a.id}|${b.id}`;
  if (state.chanceCache.has(directKey)) return state.chanceCache.get(directKey);
  const reverseKey = `${state.format}|${state.forecastMode}|${b.id}|${a.id}`;
  if (state.chanceCache.has(reverseKey)) return 1 - state.chanceCache.get(reverseKey);
  const chance = gameProbabilityBreakdown(a, b).probability;
  state.chanceCache.set(directKey, chance);
  return chance;
}

function gameProbabilityBreakdown(a, b) {
  if (!a || !b) {
    return {
      probability: a ? 1 : 0,
      ratingDifference: (a?.rating || 0) - (b?.rating || 0),
      adjustedDifference: (a?.rating || 0) - (b?.rating || 0),
      titleMismatch: 0,
      headToHead: 0,
      tierMatchup: 0,
      capped: false,
    };
  }
  return globalThis.TbcRatingCore.gameProbabilityBreakdown({
    aRating: a.rating,
    bRating: b.rating,
    aStats: entrantFormatStats(a),
    bStats: entrantFormatStats(b),
    record: headToHeadRecord(a, b),
    format: state.format,
    influence: ratingInfluence(),
  });
}

function seriesWinProbability(gameChance, bestOf) {
  if (bestOf <= 1) return gameChance;
  const gamesToWin = Math.ceil(bestOf / 2);
  let chance = 0;
  for (let wins = gamesToWin; wins <= bestOf; wins += 1) {
    const combinations = factorial(bestOf) / (factorial(wins) * factorial(bestOf - wins));
    chance += combinations * gameChance ** wins * (1 - gameChance) ** (bestOf - wins);
  }
  return chance;
}

function factorial(value) {
  let result = 1;
  for (let number = 2; number <= value; number += 1) result *= number;
  return result;
}

function probability(a, b, roundIndex = 0) {
  return seriesWinProbability(gameProbability(a, b, roundIndex), seriesLengthForRound(roundIndex));
}

function playerConfidenceEvidence(player, format = state.format) {
  const grouped = format !== "1v1";
  const ratedMatches = grouped ? player?.groupedHybridMatches : player?.oneVOneHybridMatches;
  const uncertainty = grouped ? player?.groupedHybridUncertainty : player?.oneVOneHybridUncertainty;
  return {
    ratedMatches: Number(ratedMatches) > 0 ? Number(ratedMatches) : Number(player?.hybridMatches) || 0,
    uncertainty: Number(uncertainty) > 0 ? Number(uncertainty) : Number(player?.hybridUncertainty) || 1,
    inactivityDays: Number.isFinite(Number(player?.hybridInactivityDays))
      ? Math.max(0, Number(player.hybridInactivityDays))
      : 1825,
  };
}

function matchConfidence(a, b, chance, format = state.format) {
  const entrants = [a, b].filter(Boolean);
  const known = entrants.reduce((sum, entrant) => sum + entrant.known, 0);
  const expected = entrants.reduce((sum, entrant) => sum + entrant.expected, 0);
  const evidence = entrants.flatMap((entrant) => entrant.players.map((player) => playerConfidenceEvidence(player, format)));
  const missing = Math.max(0, expected - evidence.length);
  for (let index = 0; index < missing; index += 1) {
    evidence.push({ ratedMatches: 0, uncertainty: 1, inactivityDays: 1825 });
  }
  const divisor = Math.max(1, evidence.length);
  return globalThis.TbcAnalysisCore.confidenceFromEvidence({
    known,
    expected,
    ratedMatches: evidence.reduce((sum, item) => sum + item.ratedMatches, 0) / divisor,
    uncertainty: evidence.reduce((sum, item) => sum + item.uncertainty, 0) / divisor,
    inactivityDays: evidence.reduce((sum, item) => sum + item.inactivityDays, 0) / divisor,
    probability: chance,
  });
}

function aggregatePredictionConfidence(projected) {
  const matches = (projected.rounds || []).flatMap((round) => Array.isArray(round) ? round : round.matches || [])
    .filter((match) => match.a && match.b);
  if (!matches.length) {
    const known = state.entrants.reduce((sum, entrant) => sum + entrant.known, 0);
    const expected = state.entrants.reduce((sum, entrant) => sum + entrant.expected, 0);
    return globalThis.TbcAnalysisCore.confidenceFromEvidence({ known, expected, probability: 0.5 });
  }
  const results = matches.map((match) => match.confidence || matchConfidence(match.a, match.b, match.aChance));
  const score = Math.round(results.reduce((sum, result) => sum + result.score, 0) / results.length);
  const lowConfidenceMatches = results.filter((result) => result.label === "Low").length;
  return {
    score,
    label: globalThis.TbcAnalysisCore.confidenceLabel(score),
    reasons: lowConfidenceMatches
      ? [`${lowConfidenceMatches}/${results.length} projected matches have low evidence confidence`]
      : ["the projected path has resolved, established player evidence"],
  };
}

function setConfidenceBadge(element, confidence) {
  const label = confidence?.label || "Low";
  element.dataset.level = label.toLowerCase();
  element.textContent = `${label} confidence`;
  element.title = confidence?.reasons?.join("; ") || "Prediction confidence";
}

function displayMatchLabel(value) {
  const label = String(value || "").trim();
  if (!label) return "";
  return /^m/i.test(label) ? label.toUpperCase() : `M${label}`;
}

function competitionRoundIndexByMatch() {
  const map = new Map();
  (state.competitionData?.rounds || []).forEach((round, roundIndex) => {
    (round.matches || []).forEach((match) => map.set(String(match.id), roundIndex));
  });
  return map;
}

function completedMatchRecords() {
  const byName = entrantNameMap(state.entrants);
  const roundIndexByMatch = competitionRoundIndexByMatch();
  return (state.competitionData?.matches || []).flatMap((match) => {
    if (!/^complete/i.test(String(match.state || ""))) return [];
    const a = entrantForSlot(match.slots?.[0], byName);
    const b = entrantForSlot(match.slots?.[1], byName);
    if (!a || !b || a.id === b.id) return [];
    const winnerId = String(match.winnerId ?? "");
    let actual = winnerId
      ? match.slots.findIndex((slot) => String(slot?.participantId ?? "") === winnerId)
      : -1;
    const scores = Array.isArray(match.scores) ? match.scores.map(Number) : [];
    if (actual === -1 && scores.length >= 2 && scores[0] !== scores[1]) actual = scores[0] > scores[1] ? 0 : 1;
    if (actual !== 0 && actual !== 1) return [];
    const roundIndex = roundIndexByMatch.get(String(match.id)) ?? Math.max(0, Number(match.round || 1) - 1);
    const aChance = probability(a, b, roundIndex);
    const confidence = matchConfidence(a, b, aChance);
    const actualWinner = actual === 0 ? a : b;
    const actualLoser = actual === 0 ? b : a;
    return [{
      id: match.id,
      identifier: match.identifier || match.rawIdentifier || match.id,
      roundIndex,
      roundTitle: match.title || state.competitionData?.rounds?.[roundIndex]?.title || `Round ${roundIndex + 1}`,
      a,
      b,
      scores,
      probability: aChance,
      actual: actual === 0 ? 1 : 0,
      actualWinner,
      actualLoser,
      actualWinnerChance: actual === 0 ? aChance : 1 - aChance,
      confidence,
    }];
  });
}

function nextPowerOfTwo(value) {
  return 2 ** Math.ceil(Math.log2(Math.max(2, value)));
}

function buildSlots(entrants) {
  const size = nextPowerOfTwo(entrants.length);
  const slots = Array(size).fill(null);
  entrants.forEach((entrant, index) => {
    let position = Math.floor(index * size / entrants.length);
    while (slots[position] && position < size - 1) position += 1;
    slots[position] = entrant;
  });
  return slots;
}

function playMatch(a, b, random = false, roundIndex = 0) {
  if (!a || !b) {
    return {
      winner: a || b,
      aScore: null,
      bScore: null,
      aChance: a ? 1 : 0,
    };
  }

  const bestOf = seriesLengthForRound(roundIndex);
  const winsNeeded = Math.ceil(bestOf / 2);
  const gameChance = gameProbability(a, b, roundIndex);
  let aScore = 0;
  let bScore = 0;

  if (random) {
    while (aScore < winsNeeded && bScore < winsNeeded) {
      if (predictionRandom() < gameChance) aScore += 1;
      else bScore += 1;
    }
  } else if (gameChance >= 0.5) {
    aScore = winsNeeded;
    bScore = Math.min(winsNeeded - 1, Math.round((1 - gameChance) * bestOf));
  } else {
    bScore = winsNeeded;
    aScore = Math.min(winsNeeded - 1, Math.round(gameChance * bestOf));
  }

  return {
    winner: aScore > bScore ? a : b,
    aScore,
    bScore,
    aChance: seriesWinProbability(gameChance, bestOf),
  };
}

function exactEntryKey(value) {
  return normalizeName(value);
}

function sourceSlotForTemplate(roundIndex, template, sourceIndex) {
  const explicitSlot = Number(template.sourceSlots?.[String(sourceIndex)]);
  if (Number.isInteger(explicitSlot) && explicitSlot >= 0 && explicitSlot < 2) return explicitSlot;
  if (roundIndex <= 0) return null;
  const source = state.exactRounds[roundIndex - 1]?.matches?.[sourceIndex];
  if (!source) return null;
  const sourceEntries = new Set(source.entries.map(exactEntryKey).filter(Boolean));
  return template.entries.findIndex((entry) => sourceEntries.has(exactEntryKey(entry)));
}

function entryIsSourceSlot(roundIndex, template, entryIndex) {
  return (template.sources || []).some((sourceIndex) => sourceSlotForTemplate(roundIndex, template, sourceIndex) === entryIndex);
}

function exactBracket(entrants, random = false, details = true) {
  const byName = new Map(entrants.map((entrant) => [normalizeName(entrant.raw), entrant]));
  const winners = [];
  const rounds = state.exactRounds.map((round, roundIndex) => {
    const matches = round.matches.map((template) => {
      const slots = [null, null];
      const seen = new Set();
      const add = (entrant, preferredSlot = null) => {
        if (!entrant || seen.has(entrant.id)) return;
        seen.add(entrant.id);
        if (Number.isInteger(preferredSlot) && preferredSlot >= 0 && preferredSlot < 2 && !slots[preferredSlot]) {
          slots[preferredSlot] = entrant;
          return;
        }
        const openSlot = slots.findIndex((slot) => !slot);
        if (openSlot !== -1) slots[openSlot] = entrant;
      };

      template.entries.forEach((name, entryIndex) => {
        if (!entryIsSourceSlot(roundIndex, template, entryIndex)) add(byName.get(normalizeName(name)), entryIndex);
      });
      if (roundIndex > 0) {
        template.sources.forEach((sourceIndex) => {
          const slot = sourceSlotForTemplate(roundIndex, template, sourceIndex);
          add(winners[roundIndex - 1]?.[sourceIndex], Number.isInteger(slot) && slot >= 0 ? slot : null);
        });
      }
      if (slots.some((slot) => !slot)) {
        template.entries.forEach((name, entryIndex) => add(byName.get(normalizeName(name)), entryIndex));
      }

      let a = slots[0] || null;
      let b = slots[1] || null;
      let result;
      let actualResult = false;
      let upset = false;
      let confidence = null;
      if (template.actual?.complete) {
        const actualA = byName.get(normalizeName(template.entries[0]));
        const actualB = byName.get(normalizeName(template.entries[1]));
        const actualWinner = byName.get(normalizeName(template.actual.winnerName));
        if (actualA && actualB && actualWinner) {
          a = actualA;
          b = actualB;
          const aChance = probability(a, b, roundIndex);
          const scores = template.actual.scores || [];
          result = {
            winner: actualWinner,
            aScore: Number.isFinite(Number(scores[0])) ? Number(scores[0]) : null,
            bScore: Number.isFinite(Number(scores[1])) ? Number(scores[1]) : null,
            aChance,
          };
          actualResult = true;
          const winnerChance = actualWinner.id === a.id ? aChance : 1 - aChance;
          upset = winnerChance < 0.5;
          if (details) confidence = matchConfidence(a, b, aChance);
        }
      }
      if (!result) result = playMatch(a, b, random, roundIndex);
      if (details && !confidence && a && b) confidence = matchConfidence(a, b, result.aChance);
      return {
        a,
        b,
        ...result,
        y: template.y,
        sources: template.sources,
        sourceSlots: template.sourceSlots || {},
        matchLabel: displayMatchLabel(template.actual?.identifier),
        actualResult,
        upset,
        confidence,
      };
    });
    winners.push(matches.map((match) => match.winner));
    return matches;
  });
  return { rounds, champion: winners.at(-1)?.[0] || null, exact: true };
}

function entrantNameMap(entrants) {
  return new Map(entrants.map((entrant) => [normalizeName(entrant.raw), entrant]));
}

function entrantForSlot(slot, byName) {
  return slot?.name ? byName.get(normalizeName(slot.name)) || null : null;
}

function blankStandings(entrants) {
  return entrants.map((entrant) => ({
    entrant,
    wins: 0,
    losses: 0,
    points: 0,
    opponents: [],
    byes: 0,
  }));
}

function recordStandingsResult(rowsById, match) {
  if (!match.a || !match.b || !match.winner) return;
  const loser = match.winner.id === match.a.id ? match.b : match.a;
  const winnerRow = rowsById.get(match.winner.id);
  const loserRow = rowsById.get(loser.id);
  winnerRow.wins += 1;
  winnerRow.points += 1;
  winnerRow.opponents.push(loser.id);
  loserRow.losses += 1;
  loserRow.opponents.push(match.winner.id);
}

function loadedDirectRounds(entrants) {
  const byName = entrantNameMap(entrants);
  const actualById = new Map(completedMatchRecords().map((record) => [String(record.id), record]));
  return (state.competitionData?.rounds || [])
    .map((round, index) => ({
      number: index + 1,
      title: round.title || `Round ${index + 1}`,
      matches: (round.matches || []).map((match) => ({
        a: entrantForSlot(match.slots?.[0], byName),
        b: entrantForSlot(match.slots?.[1], byName),
        actualRecord: actualById.get(String(match.id)) || null,
      })).filter((match) => match.a && match.b && match.a.id !== match.b.id),
    }))
    .filter((round) => round.matches.length);
}

function roundRobinSchedule(entrants) {
  const loaded = loadedDirectRounds(entrants);
  if (loaded.length) return loaded;
  return globalThis.TbcCompetitionCore.roundRobinSchedule(entrants, state.competitionData?.cycles || 1);
}

function projectRoundRobin(entrants, random = false, details = true, preparedSchedule = null) {
  const schedule = preparedSchedule || roundRobinSchedule(entrants);
  const rows = blankStandings(entrants);
  const rowsById = new Map(rows.map((row) => [row.entrant.id, row]));
  const projectedRounds = [];
  schedule.forEach((round, roundIndex) => {
    const matches = [];
    for (const pairing of round.matches) {
      const result = pairing.actualRecord
        ? {
            winner: pairing.actualRecord.actualWinner,
            aScore: pairing.actualRecord.scores[0] ?? null,
            bScore: pairing.actualRecord.scores[1] ?? null,
            aChance: pairing.actualRecord.probability,
          }
        : playMatch(pairing.a, pairing.b, random, roundIndex);
      const match = {
        a: pairing.a,
        b: pairing.b,
        ...result,
        actualResult: Boolean(pairing.actualRecord),
        upset: Boolean(pairing.actualRecord && pairing.actualRecord.actualWinnerChance < 0.5),
        confidence: pairing.actualRecord?.confidence || matchConfidence(pairing.a, pairing.b, result.aChance),
        matchLabel: displayMatchLabel(pairing.actualRecord?.identifier),
      };
      recordStandingsResult(rowsById, match);
      if (details) matches.push(match);
    }
    if (details) projectedRounds.push({ title: round.title || `Round ${roundIndex + 1}`, matches });
  });
  const standings = globalThis.TbcCompetitionCore.rankStandings(rows);
  return {
    kind: "standings",
    structure: "round-robin",
    rounds: projectedRounds,
    standings,
    champion: standings[0]?.entrant || null,
  };
}

function projectSwiss(entrants, random = false, details = true) {
  const rows = blankStandings(entrants);
  const rowsById = new Map(rows.map((row) => [row.entrant.id, row]));
  const playedPairs = new Set();
  const hadByes = new Set();
  const loadedRounds = loadedDirectRounds(entrants);
  const totalRounds = state.competitionData?.swissRounds || globalThis.TbcCompetitionCore.defaultSwissRounds(entrants.length);
  const projectedRounds = [];

  for (let roundIndex = 0; roundIndex < totalRounds; roundIndex += 1) {
    const loaded = loadedRounds[roundIndex];
    const pairing = loaded
      ? { matches: loaded.matches, bye: null }
      : globalThis.TbcCompetitionCore.swissPairings(entrants, rows, playedPairs, hadByes, roundIndex);
    const matches = [];
    for (const pair of pairing.matches) {
      const result = pair.actualRecord
        ? {
            winner: pair.actualRecord.actualWinner,
            aScore: pair.actualRecord.scores[0] ?? null,
            bScore: pair.actualRecord.scores[1] ?? null,
            aChance: pair.actualRecord.probability,
          }
        : playMatch(pair.a, pair.b, random, roundIndex);
      const match = {
        a: pair.a,
        b: pair.b,
        ...result,
        actualResult: Boolean(pair.actualRecord),
        upset: Boolean(pair.actualRecord && pair.actualRecord.actualWinnerChance < 0.5),
        confidence: pair.actualRecord?.confidence || matchConfidence(pair.a, pair.b, result.aChance),
        matchLabel: displayMatchLabel(pair.actualRecord?.identifier),
      };
      playedPairs.add(globalThis.TbcCompetitionCore.pairKey(pair.a, pair.b));
      recordStandingsResult(rowsById, match);
      if (details) matches.push(match);
    }
    if (pairing.bye) {
      const byeRow = rowsById.get(pairing.bye.id);
      byeRow.wins += 1;
      byeRow.points += 1;
      byeRow.byes += 1;
      hadByes.add(pairing.bye.id);
    }
    if (details) projectedRounds.push({
      title: loaded?.title || `Round ${roundIndex + 1}`,
      matches,
      bye: pairing.bye || null,
    });
  }

  const standings = globalThis.TbcCompetitionCore.rankStandings(rows);
  return {
    kind: "standings",
    structure: "swiss",
    rounds: projectedRounds,
    standings,
    champion: standings[0]?.entrant || null,
  };
}

function rankDoubleEliminationRows(rows, champion) {
  return [...rows].sort((a, b) => (
    Number(b.entrant.id === champion?.id) - Number(a.entrant.id === champion?.id)
    || a.losses - b.losses
    || b.wins - a.wins
    || b.entrant.rating - a.entrant.rating
    || a.entrant.seed - b.entrant.seed
  ));
}

function projectLoadedDoubleElimination(entrants, random = false, details = true) {
  const templates = state.competitionData?.matches || [];
  if (!templates.some((match) => match.slots?.some((slot) => slot.sourceIdentifier))) return null;
  const byName = entrantNameMap(entrants);
  const rows = blankStandings(entrants);
  const rowsById = new Map(rows.map((row) => [row.entrant.id, row]));
  const roundIndexByMatch = new Map();
  (state.competitionData.rounds || []).forEach((round, roundIndex) => {
    (round.matches || []).forEach((match) => roundIndexByMatch.set(String(match.id), roundIndex));
  });
  const results = new Map();
  const actualById = new Map(completedMatchRecords().map((record) => [String(record.id), record]));
  const completed = [];
  const unresolved = new Set(templates.map((_, index) => index));

  const saveResult = (template, result) => {
    const loser = result.winner?.id === result.a?.id ? result.b : result.a;
    const value = { ...result, loser };
    for (const key of [template.id, template.identifier, template.rawIdentifier]) {
      if (key !== null && key !== undefined && String(key)) results.set(String(key), value);
    }
    return value;
  };

  for (let pass = 0; pass <= templates.length && unresolved.size; pass += 1) {
    let progressed = false;
    for (const templateIndex of [...unresolved]) {
      const template = templates[templateIndex];
      let ready = true;
      const slots = template.slots.map((slot) => {
        if (!slot.sourceIdentifier) return entrantForSlot(slot, byName);
        const source = results.get(String(slot.sourceIdentifier));
        if (!source) {
          ready = false;
          return null;
        }
        return slot.sourceOutcome === "loser" ? source.loser : source.winner;
      });
      if (!ready || !slots[0] && !slots[1]) continue;
      const roundIndex = roundIndexByMatch.get(String(template.id)) ?? Math.max(0, completed.length);
      const actual = actualById.get(String(template.id));
      const result = actual
        ? {
            winner: actual.actualWinner,
            aScore: actual.scores[0] ?? null,
            bScore: actual.scores[1] ?? null,
            aChance: actual.probability,
          }
        : playMatch(slots[0], slots[1], random, roundIndex);
      const match = saveResult(template, {
        a: actual?.a || slots[0],
        b: actual?.b || slots[1],
        ...result,
        actualResult: Boolean(actual),
        upset: Boolean(actual && actual.actualWinnerChance < 0.5),
        confidence: actual?.confidence || matchConfidence(slots[0], slots[1], result.aChance),
        matchLabel: displayMatchLabel(actual?.identifier),
      });
      recordStandingsResult(rowsById, match);
      completed.push({ template, match, roundIndex, templateIndex });
      unresolved.delete(templateIndex);
      progressed = true;
    }
    if (!progressed) break;
  }

  if (completed.length < Math.max(1, entrants.length - 1)) return null;
  const consumed = new Set(templates.flatMap((match) => match.slots || [])
    .map((slot) => slot.sourceIdentifier)
    .filter((value) => value !== null && value !== undefined)
    .map(String));
  const terminal = completed.filter(({ template }) => (
    ![template.id, template.identifier, template.rawIdentifier].some((key) => consumed.has(String(key)))
  )).at(-1) || completed.at(-1);
  const champion = terminal?.match.winner || null;
  const rounds = details
    ? [...new Set(completed.map((item) => item.roundIndex))].sort((a, b) => a - b).map((roundIndex) => ({
      title: state.competitionData.rounds?.[roundIndex]?.title || `Bracket round ${roundIndex + 1}`,
      matches: completed.filter((item) => item.roundIndex === roundIndex).map((item) => item.match),
    }))
    : [];
  return {
    kind: "standings",
    structure: "double-elimination",
    rounds,
    standings: rankDoubleEliminationRows(rows, champion),
    champion,
  };
}

function projectGeneratedDoubleElimination(entrants, random = false, details = true) {
  const rows = blankStandings(entrants);
  const rowsById = new Map(rows.map((row) => [row.entrant.id, row]));
  let active = [...entrants];
  const rounds = [];
  const maxRounds = entrants.length * 2 + 4;
  for (let roundIndex = 0; active.length > 1 && roundIndex < maxRounds; roundIndex += 1) {
    active.sort((a, b) => rowsById.get(a.id).losses - rowsById.get(b.id).losses || a.seed - b.seed);
    const nextActive = [];
    const matches = [];
    for (let index = 0; index < active.length; index += 2) {
      const a = active[index];
      const b = active[index + 1] || null;
      if (!b) {
        nextActive.push(a);
        continue;
      }
      const result = playMatch(a, b, random, roundIndex);
      const match = { a, b, ...result };
      recordStandingsResult(rowsById, match);
      const loser = result.winner.id === a.id ? b : a;
      nextActive.push(result.winner);
      if (rowsById.get(loser.id).losses < 2) nextActive.push(loser);
      if (details) matches.push(match);
    }
    if (details) rounds.push({ title: `Bracket round ${roundIndex + 1}`, matches });
    active = nextActive;
  }
  const champion = active[0] || rankDoubleEliminationRows(rows, null)[0]?.entrant || null;
  return {
    kind: "standings",
    structure: "double-elimination",
    rounds,
    standings: rankDoubleEliminationRows(rows, champion),
    champion,
  };
}

function projectDoubleElimination(entrants, random = false, details = true) {
  return projectLoadedDoubleElimination(entrants, random, details)
    || projectGeneratedDoubleElimination(entrants, random, details);
}

function normalRandom() {
  const left = Math.max(Number.EPSILON, predictionRandom());
  const right = Math.max(Number.EPSILON, predictionRandom());
  return Math.sqrt(-2 * Math.log(left)) * Math.cos(2 * Math.PI * right);
}

function projectFieldRanking(entrants, random = false) {
  const noise = state.forecastMode === "upsets"
    ? 230
    : state.forecastMode === "balanced"
      ? 125
      : 165;
  const standings = [...entrants]
    .map((entrant) => ({
      entrant,
      performance: entrant.rating + (random ? normalRandom() * noise : 0),
      wins: 0,
      losses: 0,
      points: 0,
      opponents: [],
    }))
    .sort((a, b) => b.performance - a.performance || a.entrant.seed - b.entrant.seed);
  return {
    kind: "standings",
    structure: state.competitionType,
    rounds: [],
    standings,
    champion: standings[0]?.entrant || null,
  };
}

function projectCompetition(entrants, random = false, details = true, prepared = null) {
  if (state.competitionType === "round-robin") return projectRoundRobin(entrants, random, details, prepared);
  if (state.competitionType === "swiss") return projectSwiss(entrants, random, details);
  if (state.competitionType === "double-elimination") return projectDoubleElimination(entrants, random, details);
  return projectFieldRanking(entrants, random);
}

function estimatedCompetitionMatches(entrants, prepared = null) {
  const count = entrants.length;
  if (state.competitionType === "round-robin") {
    return (prepared || roundRobinSchedule(entrants)).reduce((sum, round) => sum + round.matches.length, 0);
  }
  if (state.competitionType === "swiss") {
    const rounds = state.competitionData?.swissRounds || globalThis.TbcCompetitionCore.defaultSwissRounds(count);
    return Math.ceil(count / 2) * rounds;
  }
  if (state.competitionType === "double-elimination") return Math.max(1, count * 2 - 2);
  return Math.max(1, count);
}

function simulationCount(entrants, prepared = null) {
  if (state.competitionType === "single-elimination") return 12000;
  const estimated = estimatedCompetitionMatches(entrants, prepared);
  return Math.max(300, Math.min(12000, Math.floor(2_400_000 / Math.max(1, estimated))));
}

function simulate(entrants) {
  const champions = new Map(entrants.map((entrant) => [entrant.id, 0]));
  const prepared = state.competitionType === "round-robin" ? roundRobinSchedule(entrants) : null;
  const iterations = simulationCount(entrants, prepared);
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let champion;
    if (state.competitionType !== "single-elimination") {
      champion = projectCompetition(entrants, true, false, prepared).champion;
    } else if (state.exactRounds?.length) {
      champion = exactBracket(entrants, true, false).champion;
    } else {
      let round = buildSlots(entrants);
      let roundIndex = 0;
      while (round.length > 1) {
        const next = [];
        for (let i = 0; i < round.length; i += 2) next.push(playMatch(round[i], round[i + 1], true, roundIndex).winner);
        round = next;
        roundIndex += 1;
      }
      [champion] = round;
    }
    if (champion) champions.set(champion.id, champions.get(champion.id) + 1);
  }
  return {
    iterations,
    odds: new Map([...champions].map(([key, count]) => [key, count / iterations])),
    prepared,
  };
}

function projectBracket(entrants, random = false, prepared = null) {
  if (state.competitionType !== "single-elimination") return projectCompetition(entrants, random, true, prepared);
  if (state.exactRounds?.length) return { ...exactBracket(entrants, random), kind: "elimination", structure: "single-elimination" };
  let roundEntrants = buildSlots(entrants);
  const rounds = [];
  while (roundEntrants.length > 1) {
    const matches = [];
    const next = [];
    const roundIndex = rounds.length;
    for (let i = 0; i < roundEntrants.length; i += 2) {
      const a = roundEntrants[i];
      const b = roundEntrants[i + 1];
      const result = playMatch(a, b, random, roundIndex);
      matches.push({
        a,
        b,
        ...result,
        sources: roundIndex === 0 ? [] : [i, i + 1].filter((source) => source < rounds[roundIndex - 1].length),
      });
      next.push(result.winner);
    }
    rounds.push(matches);
    roundEntrants = next;
  }
  return { kind: "elimination", structure: "single-elimination", rounds, champion: roundEntrants[0] };
}

function roundName(index, total) {
  const fromFinal = total - index - 1;
  if (fromFinal === 0) return "Finals";
  if (fromFinal === 1) return "Semifinals";
  if (fromFinal === 2) return "Quarterfinals";
  return `Round ${index + 1}`;
}

function percentage(value) {
  if (value >= 0.001) return `${(value * 100).toFixed(1)}%`;
  if (value > 0) return "<0.1%";
  return "0%";
}

function rosterDescription(entrant) {
  if (!entrant.players.length) return "No matched historical identity";
  const names = entrant.players.map((player) => player.name).join(" + ");
  const suffix = entrant.known < entrant.expected ? ` + ${entrant.expected - entrant.known} unknown` : "";
  const classes = entrant.players.map((player) => player.rankingClass).filter(Boolean);
  const classSuffix = classes.length ? ` | Hybrid Elo class ${classes.join(" + ")}` : "";
  return `${names}${suffix}${classSuffix}`;
}

function renderMatchPlayer(entrant, chance, winner, opponent, score, confidence = null) {
  const row = document.createElement("div");
  row.className = `match-player${entrant && winner?.id === entrant.id ? " winner" : ""}`;
  const identity = document.createElement("span");
  identity.className = "match-identity";
  const avatars = document.createElement("span");
  avatars.className = "match-avatar-stack";
  avatars.setAttribute("aria-hidden", "true");
  if (entrant) renderAvatarStack(avatars, entrant.players.slice(0, 3));
  const name = document.createElement("span");
  name.className = `match-name${entrant ? "" : " bye"}`;
  name.textContent = entrant ? entrant.raw : "Bye";
  name.title = entrant ? `${entrant.raw} · ${rosterDescription(entrant)}` : "Bye";
  identity.append(avatars, name);
  const scoreNode = document.createElement("span");
  scoreNode.className = "match-score";
  scoreNode.textContent = entrant && Number.isInteger(score) ? String(score) : "";
  const odds = document.createElement("span");
  odds.className = "match-probability";
  odds.textContent = entrant ? percentage(chance) : "";
  const history = entrant && opponent ? headToHeadSummary(entrant, opponent) : "";
  if (history) {
    odds.classList.add("has-head-to-head");
    odds.title = `${percentage(chance)}. ${history}`;
  }
  if (entrant && confidence) {
    const confidenceText = `${confidence.label} confidence (${confidence.score}/100): ${confidence.reasons.join("; ")}`;
    odds.title = odds.title ? `${odds.title}. ${confidenceText}` : `${percentage(chance)}. ${confidenceText}`;
  }
  row.append(identity, scoreNode, odds);
  return row;
}

function renderMatchCard(match, className = "match-card") {
  if (!match.confidence && match.a && match.b) match.confidence = matchConfidence(match.a, match.b, match.aChance);
  const card = document.createElement("article");
  card.className = className;
  if (match.actualResult) {
    card.classList.add("reviewed-match");
    if (match.upset) card.classList.add("upset-match");
    const header = document.createElement("div");
    header.className = "match-audit-header";
    const label = document.createElement("span");
    label.textContent = match.matchLabel || "Played match";
    const dot = document.createElement("i");
    dot.className = "match-confidence-dot";
    dot.dataset.level = (match.confidence?.label || "Low").toLowerCase();
    const status = document.createElement("span");
    status.className = "match-audit-label";
    status.textContent = match.upset ? "Upset" : "Expected";
    header.title = `${match.confidence?.label || "Low"} confidence. ${match.confidence?.reasons?.join("; ") || ""}`;
    header.append(label, dot, status);
    card.append(header);
  }
  card.append(
    renderMatchPlayer(match.a, match.a ? match.aChance : 0, match.winner, match.b, match.aScore, match.confidence),
    renderMatchPlayer(match.b, match.b ? 1 - match.aChance : 0, match.winner, match.a, match.bScore, match.confidence),
  );
  return card;
}

function bracketPositions(projected) {
  const positions = [];
  const hasReviewedMatches = projected.rounds.some((matches) => matches.some((match) => match.actualResult));
  projected.rounds.forEach((matches, roundIndex) => {
    if (projected.exact) {
      positions.push(matches.map((match) => Math.max(0, match.y * (hasReviewedMatches ? 0.96 : 0.72))));
      return;
    }
    if (roundIndex === 0) {
      positions.push(matches.map((_, index) => index * 44));
      return;
    }
    const previous = positions[roundIndex - 1];
    positions.push(matches.map((match) => {
      const sources = match.sources.map((source) => previous[source]).filter(Number.isFinite);
      return sources.length ? sources.reduce((sum, value) => sum + value, 0) / sources.length : 0;
    }));
  });
  return positions;
}

function updateBracketScaleButtons() {
  for (const button of elements.bracketScaleButtons) {
    const active = button.dataset.bracketScale === state.bracketScaleMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
}

function resetBracketScale() {
  elements.bracketGrid.style.transform = "";
  elements.bracketGrid.style.width = "";
  elements.bracketStage.style.width = "";
  elements.bracketStage.style.height = "";
  state.bracketScale = 1;
}

function bracketScaleFor(naturalWidth, naturalHeight) {
  if (state.bracketScaleMode === "full") return 1;

  const viewport = elements.bracketScroll.getBoundingClientRect();
  const availableWidth = Math.max(240, viewport.width - 10);
  const availableHeight = Math.max(260, window.innerHeight - viewport.top - 24);
  if (state.spectatorMode) {
    const spectatorFitScale = Math.min(1.6, availableWidth / naturalWidth, availableHeight / naturalHeight);
    return Math.max(0.06, spectatorFitScale);
  }
  const fitScale = Math.min(1, availableWidth / naturalWidth, availableHeight / naturalHeight);

  if (state.bracketScaleMode === "compact") {
    const compactScale = state.entrants.length >= 96 ? 0.52 : state.entrants.length >= 48 ? 0.66 : 0.82;
    return Math.min(1, compactScale);
  }

  if (state.entrants.length < 32 && naturalWidth <= availableWidth && naturalHeight <= availableHeight) return 1;
  return Math.max(0.18, fitScale);
}

function applyBracketScale() {
  if (state.competitionType !== "single-elimination") return;
  if (!elements.bracketGrid.childElementCount) return;

  resetBracketScale();
  const naturalWidth = Math.ceil(elements.bracketGrid.scrollWidth);
  const naturalHeight = Math.ceil(elements.bracketGrid.scrollHeight);
  const scale = Math.round(bracketScaleFor(naturalWidth, naturalHeight) * 1000) / 1000;

  elements.bracketGrid.style.width = `${naturalWidth}px`;
  elements.bracketGrid.style.transform = `scale(${scale})`;
  elements.bracketStage.style.width = `${Math.ceil(naturalWidth * scale)}px`;
  elements.bracketStage.style.height = `${Math.ceil(naturalHeight * scale)}px`;
  state.bracketScale = scale;
  updateBracketScaleButtons();
}

async function enterSpectatorMode() {
  if (elements.predictionView.hidden || state.spectatorMode) return;
  activatePredictionView("bracket");
  state.spectatorPreviousScaleMode = state.bracketScaleMode;
  state.bracketScaleMode = "auto";
  state.spectatorMode = true;
  document.body.classList.add("spectator-mode");
  elements.spectatorExitButton.hidden = false;
  elements.spectatorButton.setAttribute("aria-pressed", "true");
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    }
  } catch {
    // The clean view still works when the browser blocks fullscreen permission.
  }
  window.requestAnimationFrame(applyBracketScale);
}

async function exitSpectatorMode({ leaveFullscreen = true } = {}) {
  if (!state.spectatorMode) return;
  state.spectatorMode = false;
  document.body.classList.remove("spectator-mode");
  elements.spectatorExitButton.hidden = true;
  elements.spectatorButton.setAttribute("aria-pressed", "false");
  state.bracketScaleMode = state.spectatorPreviousScaleMode || "auto";
  if (leaveFullscreen && document.fullscreenElement && document.exitFullscreen) {
    try {
      await document.exitFullscreen();
    } catch {
      // Restore the normal layout even if the browser owns fullscreen state.
    }
  }
  window.requestAnimationFrame(applyBracketScale);
}

function drawBracketConnectors(cardGrid) {
  const layer = document.createElement("div");
  layer.className = "bracket-connectors";
  const gridRect = elements.bracketGrid.getBoundingClientRect();
  layer.style.width = `${elements.bracketGrid.scrollWidth}px`;
  layer.style.height = `${elements.bracketGrid.scrollHeight}px`;

  const addSegment = (left, top, width, height) => {
    if (width <= 0 || height <= 0) return;
    const segment = document.createElement("i");
    segment.className = "connector-segment";
    segment.style.left = `${left}px`;
    segment.style.top = `${top}px`;
    segment.style.width = `${width}px`;
    segment.style.height = `${height}px`;
    layer.append(segment);
  };

  const playerRowCenter = (item, slot) => {
    const rect = item.card.getBoundingClientRect();
    const auditOffset = item.match.actualResult ? 14 : 0;
    return rect.top - gridRect.top + auditOffset + (slot === 1 ? 25.5 : 8.5);
  };
  const sourceWinnerSlot = (match) => (match.b && match.winner?.id === match.b.id ? 1 : 0);
  const targetSourceSlot = (match, sourceIndex) => {
    const explicit = Number(match.sourceSlots?.[String(sourceIndex)]);
    if (Number.isInteger(explicit) && explicit >= 0 && explicit <= 1) return explicit;
    const orderSlot = match.sources?.indexOf(sourceIndex);
    return orderSlot === 1 ? 1 : 0;
  };

  for (let roundIndex = 1; roundIndex < cardGrid.length; roundIndex += 1) {
    projectedCardLoop: for (let matchIndex = 0; matchIndex < cardGrid[roundIndex].length; matchIndex += 1) {
      const target = cardGrid[roundIndex][matchIndex];
      const match = target.match;
      if (!match.sources?.length) continue projectedCardLoop;
      const targetRect = target.card.getBoundingClientRect();
      const targetX = targetRect.left - gridRect.left;

      for (const sourceIndex of match.sources) {
        const source = cardGrid[roundIndex - 1][sourceIndex];
        if (!source) continue;
        const sourceRect = source.card.getBoundingClientRect();
        const sourceX = sourceRect.right - gridRect.left;
        const sourceY = playerRowCenter(source, sourceWinnerSlot(source.match));
        const targetY = playerRowCenter(target, targetSourceSlot(match, sourceIndex));
        const bendX = sourceX + (targetX - sourceX) / 2;
        const lineWidth = 1;
        addSegment(sourceX, sourceY - lineWidth / 2, bendX - sourceX, lineWidth);
        addSegment(bendX - lineWidth / 2, Math.min(sourceY, targetY), lineWidth, Math.abs(targetY - sourceY));
        addSegment(bendX, targetY - lineWidth / 2, targetX - bendX, lineWidth);
      }
    }
  }
  elements.bracketGrid.prepend(layer);
}

function standingsRecord(row, structure) {
  if (globalThis.TbcCompetitionCore.isFieldRanking(structure)) return "Projected placement";
  return `${row.wins}-${row.losses}${row.byes ? `, ${row.byes} bye` : ""}`;
}

function standingsTiebreak(row, structure) {
  if (structure === "swiss" || structure === "round-robin") return `Buchholz ${row.buchholz || 0}`;
  if (structure === "double-elimination") return row.losses >= 2 ? "Eliminated" : "Still active";
  return `Form score ${Math.round(row.performance || row.entrant.rating)}`;
}

function renderCompetition(projected) {
  resetBracketScale();
  elements.bracketGrid.className = "bracket-grid competition-grid";
  elements.bracketStage.className = "bracket-stage competition-stage";
  elements.bracketGrid.replaceChildren();
  elements.bracketScaleControl.hidden = true;

  const layout = document.createElement("div");
  layout.className = "competition-layout";
  const standingsSection = document.createElement("section");
  standingsSection.className = "projected-standings";
  const heading = document.createElement("div");
  heading.className = "standings-heading";
  const title = document.createElement("h3");
  title.textContent = "Projected standings";
  const subtitle = document.createElement("p");
  subtitle.textContent = globalThis.TbcCompetitionCore.isFieldRanking(projected.structure)
    ? "Placement is sampled from each entrant's current historical strength."
    : "Records and tiebreaks come from the sampled matches shown below.";
  heading.append(title, subtitle);

  const tableWrap = document.createElement("div");
  tableWrap.className = "standings-table-wrap";
  const table = document.createElement("table");
  table.className = "standings-table";
  const head = document.createElement("thead");
  head.innerHTML = "<tr><th>Place</th><th>Entrant</th><th>Record</th><th>Tiebreak</th><th>Rating</th></tr>";
  const body = document.createElement("tbody");
  projected.standings.forEach((row, index) => {
    const tr = document.createElement("tr");
    if (index === 0) tr.className = "standing-leader";
    const values = [index + 1, row.entrant.raw, standingsRecord(row, projected.structure), standingsTiebreak(row, projected.structure), row.entrant.rating];
    values.forEach((value) => {
      const td = document.createElement("td");
      td.textContent = value;
      tr.append(td);
    });
    body.append(tr);
  });
  table.append(head, body);
  tableWrap.append(table);
  standingsSection.append(heading, tableWrap);
  layout.append(standingsSection);

  if (projected.rounds?.length) {
    const scheduleSection = document.createElement("section");
    scheduleSection.className = "schedule-section";
    const scheduleHeading = document.createElement("div");
    scheduleHeading.className = "standings-heading";
    const scheduleTitle = document.createElement("h3");
    scheduleTitle.textContent = projected.structure === "double-elimination" ? "Projected bracket rounds" : "Projected schedule";
    const visibleRoundCount = Math.min(20, projected.rounds.length);
    const scheduleNote = document.createElement("p");
    scheduleNote.textContent = projected.rounds.length > visibleRoundCount
      ? `Showing the first ${visibleRoundCount} of ${projected.rounds.length} rounds.`
      : `${projected.rounds.length} ${projected.rounds.length === 1 ? "round" : "rounds"}.`;
    scheduleHeading.append(scheduleTitle, scheduleNote);
    const rounds = document.createElement("div");
    rounds.className = "schedule-rounds";
    projected.rounds.slice(0, visibleRoundCount).forEach((round, roundIndex) => {
      const section = document.createElement("section");
      section.className = "schedule-round";
      const roundHeader = document.createElement("div");
      roundHeader.className = "schedule-round-header";
      const roundTitle = document.createElement("strong");
      roundTitle.textContent = round.title || `Round ${roundIndex + 1}`;
      const roundMeta = document.createElement("span");
      roundMeta.textContent = `${round.matches.length} ${round.matches.length === 1 ? "match" : "matches"} · BO${seriesLengthForRound(roundIndex)}`;
      roundHeader.append(roundTitle, roundMeta);
      section.append(roundHeader);
      round.matches.slice(0, 24).forEach((match) => {
        const card = renderMatchCard(match, "schedule-match");
        section.append(card);
      });
      if (round.matches.length > 24) {
        const omitted = document.createElement("p");
        omitted.className = "schedule-omitted";
        omitted.textContent = `${round.matches.length - 24} more matches in this round`;
        section.append(omitted);
      }
      if (round.bye) {
        const bye = document.createElement("p");
        bye.className = "schedule-bye";
        bye.textContent = `Bye: ${round.bye.raw}`;
        section.append(bye);
      }
      rounds.append(section);
    });
    scheduleSection.append(scheduleHeading, rounds);
    layout.append(scheduleSection);
  }

  elements.bracketGrid.append(layout);
  elements.bracketStage.style.width = "100%";
  elements.bracketStage.style.height = "auto";
}

function renderBracket(projected) {
  if (projected.kind !== "elimination") {
    renderCompetition(projected);
    return;
  }
  resetBracketScale();
  elements.bracketGrid.className = "bracket-grid";
  elements.bracketStage.className = "bracket-stage";
  elements.bracketScaleControl.hidden = false;
  elements.bracketGrid.replaceChildren();
  const positions = bracketPositions(projected);
  const hasReviewedMatches = projected.rounds.some((matches) => matches.some((match) => match.actualResult));
  const bracketHeight = Math.max(260, ...positions.flat().map((top) => top + (hasReviewedMatches ? 58 : 44)));
  const cardGrid = [];
  projected.rounds.forEach((matches, index) => {
    const column = document.createElement("section");
    column.className = "round-column";
    const title = document.createElement("div");
    title.className = "round-title";
    const name = document.createElement("span");
    name.textContent = roundName(index, projected.rounds.length);
    const count = document.createElement("span");
    count.textContent = `${matches.length} ${matches.length === 1 ? "match" : "matches"} · BO${seriesLengthForRound(index)}`;
    title.append(name, count);
    const list = document.createElement("div");
    list.className = "round-matches";
    list.style.height = `${bracketHeight}px`;
    const roundCards = [];
    matches.forEach((match, matchIndex) => {
      const card = renderMatchCard(match);
      card.style.top = `${positions[index][matchIndex]}px`;
      list.append(card);
      roundCards.push({ card, match });
    });
    cardGrid.push(roundCards);
    column.append(title, list);
    elements.bracketGrid.append(column);
  });
  drawBracketConnectors(cardGrid);
  applyBracketScale();
}

function renderField(odds) {
  elements.fieldTableBody.replaceChildren();
  const sorted = [...state.entrants].sort((a, b) => (odds.get(b.id) || 0) - (odds.get(a.id) || 0));
  for (const entrant of sorted) {
    const row = document.createElement("tr");
    const values = [entrant.seed, entrant.raw, `${entrant.known}/${entrant.expected}`, entrant.rating];
    values.forEach((value, index) => {
      const cell = document.createElement("td");
      if (index === 1) {
        cell.className = "field-entrant-cell";
        const identity = document.createElement("span");
        identity.className = "field-entrant-identity";
        const avatars = document.createElement("span");
        avatars.className = "field-avatar-stack";
        avatars.setAttribute("aria-hidden", "true");
        renderAvatarStack(avatars, entrant.players.slice(0, 3));
        const name = document.createElement("span");
        name.className = "field-entrant-name";
        name.textContent = value;
        name.title = value;
        identity.append(avatars, name);
        cell.append(identity);
      } else {
        cell.textContent = value;
      }
      if (index === 2) {
        cell.className = "known-cell";
        cell.title = rosterDescription(entrant);
      }
      row.append(cell);
    });
    const chance = document.createElement("td");
    chance.className = "odds-cell";
    chance.textContent = percentage(odds.get(entrant.id) || 0);
    row.append(chance);
    elements.fieldTableBody.append(row);
  }
}

function explanationRoundLabel(round, roundIndex, totalRounds) {
  if (round?.title) return round.title;
  return roundName(roundIndex, totalRounds);
}

function collectExplanationMatches(projected) {
  const rounds = projected.rounds || [];
  const result = [];
  rounds.forEach((round, roundIndex) => {
    const matches = Array.isArray(round) ? round : round.matches || [];
    matches.forEach((match, matchIndex) => {
      if (!match.a || !match.b) return;
      result.push({
        match,
        roundIndex,
        matchIndex,
        label: `${explanationRoundLabel(round, roundIndex, rounds.length)}: ${match.a.raw} vs ${match.b.raw}`,
      });
    });
  });
  return result;
}

function entrantActivityEvidence(entrant) {
  const evidence = entrant.players.map((player) => playerConfidenceEvidence(player));
  const inactivityDays = evidence.length
    ? Math.round(evidence.reduce((sum, item) => sum + item.inactivityDays, 0) / evidence.length)
    : 1825;
  const group = state.format === "1v1" ? "oneVOne" : "grouped";
  const lastPlayed = entrant.players
    .map((player) => player.activity?.[group]?.lastPlayed || "")
    .filter(Boolean)
    .sort()
    .at(-1) || "";
  return { inactivityDays, lastPlayed };
}

function entrantUncertaintyEvidence(entrant) {
  const evidence = entrant.players.map((player) => playerConfidenceEvidence(player));
  const missing = Math.max(0, entrant.expected - evidence.length);
  for (let index = 0; index < missing; index += 1) {
    evidence.push({ ratedMatches: 0, uncertainty: 1, inactivityDays: 1825 });
  }
  const divisor = Math.max(1, evidence.length);
  return {
    ratedMatches: evidence.reduce((sum, item) => sum + item.ratedMatches, 0) / divisor,
    uncertainty: evidence.reduce((sum, item) => sum + item.uncertainty, 0) / divisor,
    known: entrant.known,
    expected: entrant.expected,
  };
}

function signedRating(value) {
  const rounded = Math.round(Number(value) || 0);
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

function compactStat(value) {
  const number = Number(value) || 0;
  return Number.isInteger(number) ? String(number) : number.toFixed(1);
}

function appendExplanationFactor(label, headline, detail) {
  const factor = document.createElement("article");
  factor.className = "explanation-factor";
  const name = document.createElement("span");
  name.textContent = label;
  const value = document.createElement("strong");
  value.textContent = headline;
  const copy = document.createElement("p");
  copy.textContent = detail;
  factor.append(name, value, copy);
  elements.explanationGrid.append(factor);
}

function renderExplanationMatch(index = state.selectedExplanationMatch) {
  const selected = state.explanationMatches[index] || state.explanationMatches.at(-1);
  if (!selected) return;
  state.selectedExplanationMatch = state.explanationMatches.indexOf(selected);
  elements.explanationMatchSelect.value = String(state.selectedExplanationMatch);
  const { match, roundIndex } = selected;
  const breakdown = gameProbabilityBreakdown(match.a, match.b);
  const bestOf = seriesLengthForRound(roundIndex);
  const aSeriesChance = seriesWinProbability(breakdown.probability, bestOf);
  const aFavored = aSeriesChance >= 0.5;
  const favorite = aFavored ? match.a : match.b;
  const opponent = aFavored ? match.b : match.a;
  const favoriteChance = aFavored ? aSeriesChance : 1 - aSeriesChance;
  const favoriteGameChance = aFavored ? breakdown.probability : 1 - breakdown.probability;
  const direction = aFavored ? 1 : -1;
  const favoriteStats = entrantFormatStats(favorite);
  const opponentStats = entrantFormatStats(opponent);
  const favoriteActivity = entrantActivityEvidence(favorite);
  const opponentActivity = entrantActivityEvidence(opponent);
  const favoriteUncertainty = entrantUncertaintyEvidence(favorite);
  const opponentUncertainty = entrantUncertaintyEvidence(opponent);
  const record = headToHeadRecord(favorite, opponent);
  const confidence = matchConfidence(favorite, opponent, favoriteChance);

  elements.explanationTitle.textContent = `${favorite.raw} over ${opponent.raw}`;
  elements.explanationProbability.replaceChildren();
  const probabilityHeader = document.createElement("div");
  probabilityHeader.className = "explanation-probability-header";
  const matchup = document.createElement("strong");
  matchup.textContent = `${favorite.raw} vs ${opponent.raw}`;
  const chance = document.createElement("span");
  chance.textContent = percentage(favoriteChance);
  probabilityHeader.append(matchup, chance);
  const track = document.createElement("div");
  track.className = "explanation-probability-track";
  const favoriteBar = document.createElement("i");
  favoriteBar.style.width = `${favoriteChance * 100}%`;
  const opponentBar = document.createElement("i");
  opponentBar.style.width = `${(1 - favoriteChance) * 100}%`;
  track.append(favoriteBar, opponentBar);
  const meta = document.createElement("small");
  meta.textContent = `BO${bestOf} series | ${percentage(favoriteGameChance)} per game | ${confidence.label} confidence (${confidence.score}/100)`;
  elements.explanationProbability.append(probabilityHeader, track, meta);

  elements.explanationGrid.replaceChildren();
  const modelShift = direction * (breakdown.titleMismatch + breakdown.headToHead + breakdown.tierMatchup);
  appendExplanationFactor(
    "Predictor rating",
    `${favorite.rating} vs ${opponent.rating} (${signedRating(favorite.rating - opponent.rating)})`,
    `Temporary adjustments: ${signedRating(favorite.overrideAdjustment)} vs ${signedRating(opponent.overrideAdjustment)}. Matchup shift: ${signedRating(modelShift)}; final edge: ${signedRating(direction * breakdown.adjustedDifference)} on a ${Math.round(breakdown.scale)}-point scale${breakdown.capped ? "; probability cap applied" : ""}.`,
  );
  appendExplanationFactor(
    "Recent activity",
    `${favoriteActivity.inactivityDays}d vs ${opponentActivity.inactivityDays}d inactive`,
    `Last recorded: ${displayDate(favoriteActivity.lastPlayed)} vs ${displayDate(opponentActivity.lastPlayed)}.`,
  );
  appendExplanationFactor(
    "TBC2 performance",
    `${compactStat(favoriteStats.tbc2Wins)} wins vs ${compactStat(opponentStats.tbc2Wins)}`,
    `Finals ${compactStat(favoriteStats.tbc2Finals)}-${compactStat(opponentStats.tbc2Finals)}; top 4s ${compactStat(favoriteStats.tbc2Top4)}-${compactStat(opponentStats.tbc2Top4)}; match wins ${compactStat(favoriteStats.tbc2MatchWins)}-${compactStat(opponentStats.tbc2MatchWins)}.`,
  );
  appendExplanationFactor(
    `${state.format} record`,
    `${compactStat(favoriteStats.matchWins)}-${compactStat(favoriteStats.matchLosses)} vs ${compactStat(opponentStats.matchWins)}-${compactStat(opponentStats.matchLosses)}`,
    `Tournament wins ${compactStat(favoriteStats.wins)}-${compactStat(opponentStats.wins)} from ${compactStat(favoriteStats.played)} and ${compactStat(opponentStats.played)} entries.`,
  );
  appendExplanationFactor(
    "Head-to-head",
    record.matches ? `${record.aWins}-${record.bWins} in ${record.matches} meetings` : "No recorded meetings",
    `Direct-history adjustment: ${signedRating(direction * breakdown.headToHead)} rating. Title evidence: ${signedRating(direction * breakdown.titleMismatch)}; tier calibration: ${signedRating(direction * breakdown.tierMatchup)}.`,
  );
  appendExplanationFactor(
    "Uncertainty",
    `${confidence.label} confidence (${confidence.score}/100)`,
    `${favorite.raw}: ${favoriteUncertainty.known}/${favoriteUncertainty.expected} identities, ${compactStat(favoriteUncertainty.ratedMatches)} rated matches, uncertainty ${favoriteUncertainty.uncertainty.toFixed(2)}. ${opponent.raw}: ${opponentUncertainty.known}/${opponentUncertainty.expected}, ${compactStat(opponentUncertainty.ratedMatches)}, ${opponentUncertainty.uncertainty.toFixed(2)}.`,
  );
}

function renderPredictionExplanation(projected, odds) {
  state.explanationMatches = collectExplanationMatches(projected);
  if (!state.explanationMatches.length) {
    const ranked = [...state.entrants].sort((a, b) => (odds.get(b.id) || 0) - (odds.get(a.id) || 0));
    if (ranked.length >= 2) {
      state.explanationMatches.push({
        match: { a: ranked[0], b: ranked[1] },
        roundIndex: Math.max(0, seriesRoundCount() - 1),
        matchIndex: 0,
        label: `Top contenders: ${ranked[0].raw} vs ${ranked[1].raw}`,
      });
    }
  }
  elements.explanationMatchSelect.replaceChildren();
  state.explanationMatches.forEach((item, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = item.label;
    elements.explanationMatchSelect.append(option);
  });
  state.selectedExplanationMatch = Math.max(0, state.explanationMatches.length - 1);
  renderExplanationMatch(state.selectedExplanationMatch);
}

function activatePredictionView(view) {
  const button = document.querySelector(`.tab-button[data-view="${view}"]`);
  if (!button || button.hidden) return;
  document.querySelectorAll(".tab-button").forEach((item) => item.classList.toggle("active", item === button));
  document.querySelectorAll(".view-panel").forEach((panel) => { panel.hidden = panel.id !== `${view}View`; });
  if (view === "bracket") window.requestAnimationFrame(applyBracketScale);
}

function appendBacktestCell(row, value, className = "") {
  const cell = document.createElement("td");
  if (className) cell.className = className;
  if (value instanceof Node) cell.append(value);
  else cell.textContent = value;
  row.append(cell);
}

function signedPercentage(value) {
  const sign = value > 0 ? "+" : "";
  return `${sign}${(value * 100).toFixed(1)} pp`;
}

function renderBacktest(records) {
  const summary = globalThis.TbcAnalysisCore.backtest(records.map((record) => ({
    ...record,
    confidenceScore: record.confidence.score,
  })));
  state.backtest = summary;
  elements.backtestTab.hidden = summary.total === 0;
  elements.backtestTab.textContent = summary.total ? `Backtest (${summary.total})` : "Backtest";
  if (!summary.total) {
    elements.bracketTab.textContent = state.competitionType === "single-elimination" || state.competitionType === "double-elimination"
      ? "Projected bracket"
      : globalThis.TbcCompetitionCore?.isFieldRanking(state.competitionType) ? "Placement forecast" : "Projected standings";
    if (elements.backtestTab.classList.contains("active")) activatePredictionView("bracket");
    return summary;
  }

  const source = state.sourceUrl ? state.sourceUrl.replace(/^https?:\/\/(www\.)?challonge\.com\//, "") : "loaded bracket";
  elements.backtestScope.textContent = `${summary.total} completed matches from ${source}. Current ratings are frozen and checked against the recorded winners.`;
  elements.backtestAccuracy.textContent = percentage(summary.accuracy);
  elements.backtestAccuracyDetail.textContent = `${summary.correct}/${summary.total} favorites won`;
  elements.backtestUpsets.textContent = String(summary.upsets);
  elements.backtestUpsetDetail.textContent = `Expected ${summary.expectedUpsets.toFixed(1)} | gap ${signedPercentage(summary.upsetCalibrationGap)}`;
  elements.backtestBrier.textContent = summary.brier.toFixed(3);
  elements.backtestConfidence.textContent = `${Math.round(summary.averageConfidence)}%`;
  const confidenceCounts = summary.records.reduce((counts, record) => {
    const key = record.confidence.label.toLowerCase();
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
  elements.backtestConfidenceDetail.textContent = `${confidenceCounts.high || 0} high | ${confidenceCounts.medium || 0} medium | ${confidenceCounts.low || 0} low`;

  elements.backtestCalibrationBody.replaceChildren();
  summary.bands.forEach((band) => {
    const row = document.createElement("tr");
    appendBacktestCell(row, band.label);
    appendBacktestCell(row, String(band.matches));
    appendBacktestCell(row, band.matches ? percentage(band.expectedAccuracy) : "-");
    appendBacktestCell(row, band.matches ? percentage(band.observedAccuracy) : "-");
    appendBacktestCell(row, String(band.upsets));
    elements.backtestCalibrationBody.append(row);
  });

  elements.backtestMatchesBody.replaceChildren();
  summary.records.sort((a, b) => a.roundIndex - b.roundIndex || Number(a.identifier) - Number(b.identifier)).forEach((record) => {
    const row = document.createElement("tr");
    const score = record.scores.length >= 2 ? ` (${record.scores[0]}-${record.scores[1]})` : "";
    appendBacktestCell(row, record.roundTitle);
    appendBacktestCell(row, `${record.a.raw} vs ${record.b.raw}${score}`);
    appendBacktestCell(row, record.actualWinner.raw);
    appendBacktestCell(row, percentage(record.actualWinnerChance));
    const confidence = document.createElement("span");
    confidence.className = "audit-confidence";
    confidence.dataset.level = record.confidence.label.toLowerCase();
    confidence.title = record.confidence.reasons.join("; ");
    const dot = document.createElement("i");
    confidence.append(dot, document.createTextNode(`${record.confidence.label} (${record.confidence.score})`));
    appendBacktestCell(row, confidence);
    appendBacktestCell(row, record.upset ? "Upset" : "Expected", `audit-result ${record.upset ? "upset" : "expected"}`);
    elements.backtestMatchesBody.append(row);
  });
  return summary;
}

function predictionModeLabel(mode = state.forecastMode) {
  if (mode === "most-likely") return "Most likely";
  if (mode === "upsets") return "More upsets";
  return "Balanced";
}

function shareSourceLabel(value) {
  if (!value) return "Custom entrant field";
  try {
    const source = new URL(value);
    const path = decodeURIComponent(source.pathname).replace(/^\/+|\/+$/g, "");
    return path ? `challonge.com/${path}` : source.hostname;
  } catch {
    return String(value);
  }
}

function sharePageBase() {
  return `${window.location.origin}${window.location.pathname}`;
}

function tournamentShareUrl() {
  const params = new URLSearchParams();
  if (state.sourceUrl) params.set("url", state.sourceUrl);
  else params.set("entrants", elements.entrantsInput.value.trim());
  params.set("format", state.format);
  params.set("type", state.competitionType);
  params.set("mode", state.forecastMode);
  if (state.seriesLengths.length) {
    const unique = [...new Set(state.seriesLengths)];
    params.set("bo", unique.length === 1 ? String(unique[0]) : state.seriesLengths.join(","));
  }
  if (state.share.tournament?.seed) params.set("seed", String(state.share.tournament.seed));
  params.set("run", "1");
  return `${sharePageBase()}#/predictor?${params.toString()}`;
}

function setShareActionFeedback(button, message, kind = "success") {
  if (!button) return;
  const label = button.querySelector(".share-action-label");
  if (!label) return;
  if (!button.dataset.defaultLabel) button.dataset.defaultLabel = label.textContent;
  window.clearTimeout(Number(button.dataset.feedbackTimer || 0));
  label.textContent = message;
  button.classList.toggle("is-success", kind === "success");
  button.classList.toggle("is-error", kind === "error");
  const timer = window.setTimeout(() => {
    label.textContent = button.dataset.defaultLabel;
    button.classList.remove("is-success", "is-error");
    delete button.dataset.feedbackTimer;
  }, 1800);
  button.dataset.feedbackTimer = String(timer);
}

async function copyShareText(text, button) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const input = document.createElement("textarea");
      input.value = text;
      input.setAttribute("readonly", "");
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.append(input);
      input.select();
      if (!document.execCommand("copy")) throw new Error("Copy failed");
      input.remove();
    }
    setShareActionFeedback(button, "Copied");
  } catch {
    setShareActionFeedback(button, "Copy failed", "error");
  }
}

function safeShareFilename(value) {
  return String(value || "prediction")
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72) || "prediction";
}

function canvasFont(context, size, weight = 600) {
  context.font = `${weight} ${size}px Arial, sans-serif`;
}

function canvasPanel(context, x, y, width, height, fill = "#141a18", stroke = "#303a36") {
  context.fillStyle = fill;
  context.fillRect(x, y, width, height);
  context.strokeStyle = stroke;
  context.lineWidth = 2;
  context.strokeRect(x, y, width, height);
}

function canvasEllipsis(context, value, maxWidth) {
  const text = String(value || "");
  if (context.measureText(text).width <= maxWidth) return text;
  let shortened = text;
  while (shortened.length > 1 && context.measureText(`${shortened}...`).width > maxWidth) shortened = shortened.slice(0, -1);
  return `${shortened}...`;
}

function canvasFittedText(context, value, x, y, maxWidth, maxSize, minSize, color = "#eef4f1", weight = 800, align = "left") {
  let size = maxSize;
  canvasFont(context, size, weight);
  while (size > minSize && context.measureText(String(value)).width > maxWidth) {
    size -= 2;
    canvasFont(context, size, weight);
  }
  context.fillStyle = color;
  context.textAlign = align;
  context.fillText(canvasEllipsis(context, value, maxWidth), x, y);
  context.textAlign = "left";
}

function canvasLabel(context, value, x, y, color = "#9aa7a2") {
  canvasFont(context, 18, 800);
  context.fillStyle = color;
  context.fillText(String(value).toUpperCase(), x, y);
}

function drawShareBrand(context, heading, detail, width = 1600) {
  context.fillStyle = "#090d0c";
  context.fillRect(0, 0, width, 118);
  context.fillStyle = "#ee5f38";
  context.fillRect(62, 30, 58, 58);
  canvasFont(context, 19, 900);
  context.fillStyle = "#ffffff";
  context.textAlign = "center";
  context.fillText("TBC", 91, 66);
  context.textAlign = "left";
  canvasFont(context, 27, 850);
  context.fillText(heading, 142, 57);
  canvasFont(context, 16, 600);
  context.fillStyle = "#9aa7a2";
  context.fillText(canvasEllipsis(context, detail, Math.max(320, width - 420)), 142, 82);
}

function exportBracketGeometry(projected) {
  const cardWidth = 300;
  const cardHeight = 62;
  const columnGap = 86;
  const contentTop = 224;
  const rawPositions = bracketPositions(projected);
  const maxMatches = Math.max(1, ...projected.rounds.map((round) => round.length));
  const targetGap = maxMatches <= 2 ? 150 : maxMatches <= 4 ? 112 : maxMatches <= 8 ? 90 : 76;
  const gaps = rawPositions.flatMap((round) => {
    const sorted = [...new Set(round.filter(Number.isFinite))].sort((a, b) => a - b);
    return sorted.slice(1).map((value, index) => value - sorted[index]).filter((value) => value > 0);
  });
  const smallestGap = gaps.length ? Math.min(...gaps) : targetGap;
  let verticalScale = Math.max(1, targetGap / smallestGap);
  let positions = rawPositions.map((round) => round.map((value) => Math.max(0, value * verticalScale)));
  let maxTop = Math.max(0, ...positions.flat());
  const maximumHeight = 16000;
  if (contentTop + maxTop + cardHeight + 86 > maximumHeight && maxTop > 0) {
    verticalScale *= (maximumHeight - contentTop - cardHeight - 86) / maxTop;
    positions = rawPositions.map((round) => round.map((value) => Math.max(0, value * verticalScale)));
    maxTop = Math.max(0, ...positions.flat());
  }
  const bracketWidth = projected.rounds.length * cardWidth + Math.max(0, projected.rounds.length - 1) * columnGap;
  const width = Math.max(1200, bracketWidth + 120);
  const offsetX = Math.max(60, (width - bracketWidth) / 2);
  const height = Math.max(620, Math.ceil(contentTop + maxTop + cardHeight + 86));
  return { cardWidth, cardHeight, columnGap, contentTop, positions, width, height, offsetX };
}

function exportSourceSlot(match, sourceIndex) {
  const explicit = Number(match.sourceSlots?.[String(sourceIndex)]);
  if (Number.isInteger(explicit) && explicit >= 0 && explicit <= 1) return explicit;
  return match.sources?.indexOf(sourceIndex) === 1 ? 1 : 0;
}

function drawExportBracketConnectors(context, projected, geometry) {
  const { cardWidth, cardHeight, columnGap, contentTop, positions, offsetX } = geometry;
  context.strokeStyle = "#52615b";
  context.lineWidth = 2;
  for (let roundIndex = 1; roundIndex < projected.rounds.length; roundIndex += 1) {
    const targetX = offsetX + roundIndex * (cardWidth + columnGap);
    projected.rounds[roundIndex].forEach((match, matchIndex) => {
      const targetTop = contentTop + positions[roundIndex][matchIndex];
      for (const sourceIndex of match.sources || []) {
        const source = projected.rounds[roundIndex - 1][sourceIndex];
        if (!source) continue;
        const sourceTop = contentTop + positions[roundIndex - 1][sourceIndex];
        const sourceX = targetX - columnGap;
        const sourceY = sourceTop + (source.b && source.winner?.id === source.b.id ? cardHeight * 0.75 : cardHeight * 0.25);
        const targetY = targetTop + (exportSourceSlot(match, sourceIndex) ? cardHeight * 0.75 : cardHeight * 0.25);
        const bendX = sourceX + columnGap / 2;
        context.beginPath();
        context.moveTo(sourceX, sourceY);
        context.lineTo(bendX, sourceY);
        context.lineTo(bendX, targetY);
        context.lineTo(targetX, targetY);
        context.stroke();
      }
    });
  }
}

function drawExportBracketRow(context, entrant, chance, winner, score, x, y, width, height) {
  const won = entrant && winner?.id === entrant.id;
  if (won) {
    context.fillStyle = "#1d2925";
    context.fillRect(x + 1, y, width - 2, height);
    context.fillStyle = "#ee5f38";
    context.fillRect(x, y, 5, height);
  }
  canvasFont(context, 15, won ? 850 : 650);
  context.fillStyle = entrant ? (won ? "#ffffff" : "#c5ceca") : "#66716d";
  context.fillText(canvasEllipsis(context, entrant?.raw || "Bye", width - 112), x + 13, y + 20);
  if (entrant && Number.isInteger(score)) {
    canvasFont(context, 14, 850);
    context.fillStyle = won ? "#ff8765" : "#b4beba";
    context.textAlign = "right";
    context.fillText(String(score), x + width - 70, y + 20);
  }
  if (entrant) {
    canvasFont(context, 13, 750);
    context.fillStyle = won ? "#ff8765" : "#8fa09a";
    context.textAlign = "right";
    context.fillText(percentage(chance), x + width - 11, y + 20);
  }
  context.textAlign = "left";
}

function drawExportBracketCard(context, match, x, y, width, height) {
  context.fillStyle = "#171e1b";
  context.fillRect(x, y, width, height);
  context.strokeStyle = match.upset ? "#d2553d" : match.actualResult ? "#586760" : "#3b4742";
  context.lineWidth = match.upset ? 3 : 2;
  context.strokeRect(x, y, width, height);
  context.fillStyle = "#303a36";
  context.fillRect(x, y + height / 2, width, 1);
  drawExportBracketRow(context, match.a, match.a ? match.aChance : 0, match.winner, match.aScore, x, y, width, height / 2);
  drawExportBracketRow(context, match.b, match.b ? 1 - match.aChance : 0, match.winner, match.bScore, x, y + height / 2, width, height / 2);
  if (match.actualResult) {
    const status = match.upset ? "UPSET" : "PLAYED";
    canvasFont(context, 10, 900);
    const labelWidth = context.measureText(status).width + 16;
    context.fillStyle = match.upset ? "#6b2b20" : "#26332e";
    context.fillRect(x + width - labelWidth - 5, y - 12, labelWidth, 14);
    context.fillStyle = match.upset ? "#ff9a80" : "#9db2aa";
    context.textAlign = "center";
    context.fillText(status, x + width - labelWidth / 2 - 5, y - 2);
    context.textAlign = "left";
  }
}

function createEliminationShareCanvas(snapshot) {
  const projected = snapshot.projected;
  const geometry = exportBracketGeometry(projected);
  const canvas = document.createElement("canvas");
  canvas.width = geometry.width;
  canvas.height = geometry.height;
  const context = canvas.getContext("2d");
  context.fillStyle = "#0c100f";
  context.fillRect(0, 0, canvas.width, canvas.height);
  drawShareBrand(context, "Tournament Predictor", snapshot.sourceLabel, canvas.width);

  canvasFont(context, 15, 800);
  context.fillStyle = "#ff8765";
  context.textAlign = "right";
  context.fillText(snapshot.reviewed ? "BRACKET REVIEW" : "PROJECTED BRACKET", canvas.width - 62, 48);
  canvasFittedText(context, `${snapshot.winner.name} | ${percentage(snapshot.winner.chance)}`, canvas.width - 62, 82, Math.min(520, canvas.width / 3), 24, 15, "#eef4f1", 850, "right");

  projected.rounds.forEach((matches, roundIndex) => {
    const x = geometry.offsetX + roundIndex * (geometry.cardWidth + geometry.columnGap);
    canvasFont(context, 15, 850);
    context.fillStyle = "#eef4f1";
    context.fillText(roundName(roundIndex, projected.rounds.length).toUpperCase(), x, 174);
    canvasFont(context, 12, 700);
    context.fillStyle = "#8fa09a";
    context.textAlign = "right";
    context.fillText(`${matches.length} ${matches.length === 1 ? "MATCH" : "MATCHES"} | BO${seriesLengthForRound(roundIndex)}`, x + geometry.cardWidth, 174);
    context.textAlign = "left";
  });

  drawExportBracketConnectors(context, projected, geometry);
  projected.rounds.forEach((matches, roundIndex) => {
    const x = geometry.offsetX + roundIndex * (geometry.cardWidth + geometry.columnGap);
    matches.forEach((match, matchIndex) => {
      const y = geometry.contentTop + geometry.positions[roundIndex][matchIndex];
      drawExportBracketCard(context, match, x, y, geometry.cardWidth, geometry.cardHeight);
    });
  });

  context.fillStyle = "#111715";
  context.fillRect(0, canvas.height - 54, canvas.width, 54);
  canvasFont(context, 15, 700);
  context.fillStyle = "#9aa7a2";
  context.fillText(`${snapshot.format} | ${snapshot.competition} | ${snapshot.entrants} entrants | ${snapshot.seriesSummary}`, 62, canvas.height - 21);
  context.textAlign = "right";
  context.fillText("Model forecast, not a guaranteed result", canvas.width - 62, canvas.height - 21);
  context.textAlign = "left";
  return canvas;
}

function createStandingsShareCanvas(snapshot) {
  const rows = snapshot.projected?.standings || [];
  const visibleRows = rows.slice(0, 300);
  const rowHeight = 46;
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = Math.max(720, 236 + visibleRows.length * rowHeight + 82);
  const context = canvas.getContext("2d");
  context.fillStyle = "#0c100f";
  context.fillRect(0, 0, canvas.width, canvas.height);
  drawShareBrand(context, "Tournament Predictor", snapshot.sourceLabel, canvas.width);
  canvasLabel(context, "Projected standings", 62, 169, "#ff8765");
  canvasFont(context, 17, 800);
  context.fillStyle = "#9aa7a2";
  const headers = [["PLACE", 72], ["ENTRANT", 160], ["RECORD", 850], ["TIEBREAK", 1080], ["RATING", 1370], ["TITLE", 1528]];
  headers.forEach(([label, x], index) => {
    context.textAlign = index >= 4 ? "right" : "left";
    context.fillText(label, x, 215);
  });
  context.textAlign = "left";
  const chanceByName = new Map(snapshot.field.map((entrant) => [normalizeName(entrant.name), entrant.chance]));
  visibleRows.forEach((row, index) => {
    const y = 236 + index * rowHeight;
    context.fillStyle = index === 0 ? "#1d2925" : index % 2 ? "#111715" : "#141a18";
    context.fillRect(62, y, 1476, rowHeight - 2);
    canvasFont(context, 16, index === 0 ? 850 : 650);
    context.fillStyle = index === 0 ? "#ff8765" : "#c5ceca";
    context.fillText(String(index + 1), 72, y + 29);
    context.fillStyle = "#eef4f1";
    context.fillText(canvasEllipsis(context, row.entrant.raw, 620), 160, y + 29);
    context.fillStyle = "#aab5b1";
    context.fillText(standingsRecord(row, snapshot.projected.structure), 850, y + 29);
    context.fillText(standingsTiebreak(row, snapshot.projected.structure), 1080, y + 29);
    context.textAlign = "right";
    context.fillText(String(row.entrant.rating), 1370, y + 29);
    context.fillStyle = index === 0 ? "#ff8765" : "#68c3b9";
    context.fillText(percentage(chanceByName.get(normalizeName(row.entrant.raw)) || 0), 1528, y + 29);
    context.textAlign = "left";
  });
  context.fillStyle = "#111715";
  context.fillRect(0, canvas.height - 54, canvas.width, 54);
  canvasFont(context, 15, 700);
  context.fillStyle = "#9aa7a2";
  const omitted = rows.length - visibleRows.length;
  context.fillText(omitted ? `${omitted} additional entrants omitted from the image` : `${snapshot.format} | ${snapshot.competition} | ${snapshot.entrants} entrants`, 62, canvas.height - 21);
  context.textAlign = "right";
  context.fillText("Model forecast, not a guaranteed result", canvas.width - 62, canvas.height - 21);
  context.textAlign = "left";
  return canvas;
}

function createTournamentShareCanvas(snapshot) {
  if (snapshot.projected?.kind === "elimination" && snapshot.projected.rounds?.length) {
    return createEliminationShareCanvas(snapshot);
  }
  return createStandingsShareCanvas(snapshot);
}

function createDuelShareCanvas(snapshot) {
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 900;
  const context = canvas.getContext("2d");
  context.fillStyle = "#0c100f";
  context.fillRect(0, 0, canvas.width, canvas.height);
  drawShareBrand(context, "Tournament Predictor", `${snapshot.format} custom matchup | BO${snapshot.bestOf}`);

  canvasLabel(context, "Custom matchup", 62, 172, "#ff8765");
  canvasPanel(context, 62, 202, 1476, 478, "#111715", "#303a36");
  canvasLabel(context, snapshot.aLabel, 106, 257);
  canvasLabel(context, snapshot.bLabel, 1494, 257);
  canvasFittedText(context, snapshot.aName, 106, 344, 520, 54, 28, "#eef4f1", 850);
  canvasFittedText(context, snapshot.bName, 1494, 344, 520, 54, 28, "#eef4f1", 850, "right");
  canvasFont(context, 82, 900);
  context.fillStyle = "#ff8765";
  context.fillText(percentage(snapshot.aChance), 106, 464);
  context.fillStyle = "#68c3b9";
  context.textAlign = "right";
  context.fillText(percentage(snapshot.bChance), 1494, 464);
  context.textAlign = "left";
  canvasFont(context, 18, 650);
  context.fillStyle = "#9aa7a2";
  context.fillText(`Rating ${snapshot.aRating}`, 110, 505);
  context.textAlign = "right";
  context.fillText(`Rating ${snapshot.bRating}`, 1490, 505);
  context.textAlign = "left";

  canvasFont(context, 20, 800);
  context.fillStyle = "#9aa7a2";
  context.textAlign = "center";
  context.fillText(snapshot.sampled ? `SAMPLED BO${snapshot.bestOf}` : `BO${snapshot.bestOf} FORECAST`, 800, 286);
  canvasFont(context, 92, 900);
  context.fillStyle = "#ffffff";
  context.fillText(`${snapshot.score.aScore} - ${snapshot.score.bScore}`, 800, 400);
  canvasFont(context, 22, 750);
  context.fillStyle = "#c8d0cd";
  context.fillText(canvasEllipsis(context, snapshot.winner, 520), 800, 449);
  canvasFont(context, 17, 750);
  context.fillStyle = snapshot.confidence.label === "High" ? "#75d79f" : snapshot.confidence.label === "Medium" ? "#efc260" : "#ff9276";
  context.fillText(`${snapshot.confidence.label} confidence | ${snapshot.confidence.score}/100`, 800, 490);
  context.textAlign = "left";

  context.fillStyle = "#27302d";
  context.fillRect(106, 566, 1388, 14);
  context.fillStyle = "#ee5f38";
  context.fillRect(106, 566, 1388 * snapshot.aChance, 14);
  context.fillStyle = "#3c9b91";
  context.fillRect(106 + 1388 * snapshot.aChance, 566, 1388 * snapshot.bChance, 14);
  canvasFont(context, 17, 650);
  context.fillStyle = "#9aa7a2";
  context.textAlign = "center";
  context.fillText(`Single-game probability ${percentage(snapshot.gameChance)} - ${percentage(1 - snapshot.gameChance)}`, 800, 625);
  context.textAlign = "left";

  canvasPanel(context, 62, 710, 1476, 92, "#141a18", "#303a36");
  canvasLabel(context, "Recorded head-to-head", 94, 749);
  canvasFont(context, 21, 750);
  context.fillStyle = "#eef4f1";
  context.fillText(canvasEllipsis(context, snapshot.history, 970), 94, 780);
  context.textAlign = "right";
  context.fillStyle = "#9aa7a2";
  context.fillText("Model forecast, not a guaranteed result", 1506, 772);
  context.textAlign = "left";
  return canvas;
}

function downloadShareCanvas(canvas, filename) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Image export failed"));
        return;
      }
      const link = document.createElement("a");
      const objectUrl = URL.createObjectURL(blob);
      link.href = objectUrl;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      resolve();
    }, "image/png");
  });
}

async function exportShareImage(kind, button) {
  const snapshot = state.share[kind];
  if (!snapshot) return;
  try {
    button.disabled = true;
    const canvas = kind === "tournament" ? createTournamentShareCanvas(snapshot) : createDuelShareCanvas(snapshot);
    const filename = kind === "tournament"
      ? `tbc-${safeShareFilename(snapshot.winner.name)}-bracket.png`
      : `tbc-${safeShareFilename(snapshot.aName)}-vs-${safeShareFilename(snapshot.bName)}.png`;
    await downloadShareCanvas(canvas, filename);
    setShareActionFeedback(button, "Downloaded");
  } catch {
    setShareActionFeedback(button, "Export failed", "error");
  } finally {
    button.disabled = false;
  }
}

function cloneSerializable(value) {
  if (value === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
}

function persistSavedScenarios() {
  try {
    localStorage.setItem(SCENARIO_STORAGE_KEY, JSON.stringify(state.savedScenarios));
  } catch {
    // Saved scenarios remain available for this tab when storage is unavailable.
  }
}

function loadSavedScenarios() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SCENARIO_STORAGE_KEY) || "[]");
    state.savedScenarios = Array.isArray(parsed)
      ? parsed.filter((item) => item?.id && item?.setup?.entrants).slice(0, MAX_SAVED_SCENARIOS)
      : [];
  } catch {
    state.savedScenarios = [];
  }
}

function scenarioDefaultName() {
  const source = shareSourceLabel(state.sourceUrl);
  if (source && source !== "Custom entrant field") return source;
  return `${state.format} ${competitionLabel()}`;
}

function currentScenario() {
  const snapshot = state.share.tournament;
  if (!snapshot) return null;
  const requestedName = elements.scenarioName.value.trim();
  return {
    id: globalThis.crypto?.randomUUID?.() || `scenario-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: requestedName || scenarioDefaultName(),
    savedAt: new Date().toISOString(),
    setup: {
      sourceUrl: state.sourceUrl,
      bracketUrl: elements.bracketUrl.value.trim(),
      entrants: elements.entrantsInput.value,
      format: state.format,
      competitionType: state.competitionType,
      forecastMode: state.forecastMode,
      seriesLengths: [...state.seriesLengths],
      exactRounds: cloneSerializable(state.exactRounds),
      competitionData: cloneSerializable(state.competitionData),
      overrides: [...state.overrides.entries()],
    },
    prediction: {
      seed: snapshot.seed,
      winner: cloneSerializable(snapshot.winner),
      confidence: cloneSerializable(snapshot.confidence),
      field: cloneSerializable(snapshot.field),
      mode: snapshot.mode,
      seriesSummary: snapshot.seriesSummary,
    },
  };
}

function saveCurrentScenario() {
  const scenario = currentScenario();
  if (!scenario) return;
  state.savedScenarios = [
    scenario,
    ...state.savedScenarios.filter((item) => item.name !== scenario.name),
  ].slice(0, MAX_SAVED_SCENARIOS);
  persistSavedScenarios();
  elements.scenarioName.value = "";
  renderSavedScenarios();
}

function restoreSavedScenario(scenario) {
  if (!scenario?.setup) return;
  const setup = scenario.setup;
  state.sourceUrl = String(setup.sourceUrl || "");
  activateHistoricalContext(state.sourceUrl);
  elements.bracketUrl.value = String(setup.bracketUrl || setup.sourceUrl || "");
  setFormat(setup.format || "1v1");
  setCompetitionType(setup.competitionType || "single-elimination");
  state.exactRounds = cloneSerializable(setup.exactRounds);
  state.competitionData = cloneSerializable(setup.competitionData);
  state.seriesLengths = Array.isArray(setup.seriesLengths) ? setup.seriesLengths.map(Number) : [];
  state.forecastMode = ["upsets", "balanced", "most-likely"].includes(setup.forecastMode)
    ? setup.forecastMode
    : "balanced";
  elements.forecastModeInputs.forEach((input) => { input.checked = input.value === state.forecastMode; });
  loadOverrides(setup.overrides || []);
  persistOverrides();
  elements.entrantsInput.value = String(setup.entrants || "");
  elements.scenarioName.value = scenario.name || "";
  parseEntrants({ preserveExact: true });
  runPrediction({ seed: scenario.prediction?.seed, scrollToResults: false });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderSavedScenarios() {
  elements.savedScenarioList.replaceChildren();
  if (!state.savedScenarios.length) {
    const empty = document.createElement("p");
    empty.className = "saved-scenario-empty";
    empty.textContent = "No saved scenarios";
    elements.savedScenarioList.append(empty);
    return;
  }
  state.savedScenarios.forEach((scenario) => {
    const item = document.createElement("article");
    item.className = "saved-scenario-item";
    const copy = document.createElement("div");
    copy.className = "saved-scenario-copy";
    const title = document.createElement("strong");
    title.textContent = scenario.name;
    const details = document.createElement("span");
    const winner = scenario.prediction?.winner;
    details.textContent = winner
      ? `${scenario.setup.format} | ${winner.name} ${percentage(winner.chance || 0)} | ${displayDate(String(scenario.savedAt || "").slice(0, 10))}`
      : `${scenario.setup.format} | ${displayDate(String(scenario.savedAt || "").slice(0, 10))}`;
    copy.append(title, details);
    const actions = document.createElement("div");
    actions.className = "saved-scenario-actions";
    const open = document.createElement("button");
    open.type = "button";
    open.title = `Open ${scenario.name}`;
    open.setAttribute("aria-label", `Open ${scenario.name}`);
    open.textContent = "\u21A9";
    open.addEventListener("click", () => restoreSavedScenario(scenario));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.title = `Delete ${scenario.name}`;
    remove.setAttribute("aria-label", `Delete ${scenario.name}`);
    remove.textContent = "\u00D7";
    remove.addEventListener("click", () => {
      state.savedScenarios = state.savedScenarios.filter((item) => item.id !== scenario.id);
      persistSavedScenarios();
      renderSavedScenarios();
    });
    actions.append(open, remove);
    item.append(copy, actions);
    elements.savedScenarioList.append(item);
  });
}

function runPrediction({ scrollToResults = true, seed = null } = {}) {
  parseEntrants({ preserveExact: true });
  if (state.entrants.length < 2) return;
  const requestedSeed = Number(seed);
  const predictionSeed = Number.isFinite(requestedSeed) && requestedSeed > 0 ? requestedSeed >>> 0 : createPredictionSeed();
  state.predictionRandom = seededPredictionRandom(predictionSeed);
  const simulation = simulate(state.entrants);
  const odds = simulation.odds;
  const mostLikelyPath = state.forecastMode === "most-likely";
  const projected = projectBracket(state.entrants, !mostLikelyPath, simulation.prepared);
  const mostLikely = [...state.entrants].sort((a, b) => (odds.get(b.id) || 0) - (odds.get(a.id) || 0))[0];
  const sampledWinner = projected.champion || mostLikely;
  const knownPlayers = state.entrants.reduce((sum, entrant) => sum + entrant.known, 0);
  const completedRecords = completedMatchRecords();
  const backtest = renderBacktest(completedRecords);
  const confidence = aggregatePredictionConfidence(projected);

  renderAvatarStack(elements.championAvatars, sampledWinner.players.slice(0, 3));
  elements.championName.textContent = sampledWinner.raw;
  elements.championOdds.textContent = percentage(odds.get(sampledWinner.id) || 0);
  elements.championDetail.textContent = `${rosterDescription(sampledWinner)} · rating ${sampledWinner.rating}`;
  setConfidenceBadge(elements.predictionConfidenceBadge, confidence);
  elements.predictionConfidenceDetail.textContent = `${confidence.score}/100 | ${confidence.reasons[0]}`;
  elements.predictionKicker.textContent = backtest.total
    ? `${state.format} ${competitionLabel()} ${state.historicalContext ? "historical " : ""}bracket review and forecast`
    : `${state.format} ${competitionLabel()} ${mostLikelyPath ? "most likely winner" : "sampled winner"}`;
  const hasLoadedStructure = state.exactRounds?.length || state.competitionData?.rounds?.length;
  const bracketMode = hasLoadedStructure ? "Challonge structure" : "generated structure";
  const uniqueSeries = [...new Set(state.seriesLengths)];
  const seriesSummary = uniqueSeries.length === 1
    ? `BO${uniqueSeries[0]} throughout`
    : uniqueSeries.length > 1 ? "mixed series lengths" : "placement model";
  state.share.tournament = {
    seed: predictionSeed,
    sourceLabel: shareSourceLabel(state.sourceUrl),
    format: state.format,
    competition: competitionLabel(),
    entrants: state.entrants.length,
    mode: predictionModeLabel(),
    seriesSummary,
    reviewed: backtest.total > 0,
    winner: {
      name: sampledWinner.raw,
      rating: sampledWinner.rating,
      chance: odds.get(sampledWinner.id) || 0,
    },
    confidence: {
      label: confidence.label || "Low",
      score: confidence.score || 0,
    },
    projected,
    field: [...state.entrants]
      .sort((a, b) => (odds.get(b.id) || 0) - (odds.get(a.id) || 0))
      .map((entrant) => ({ name: entrant.raw, rating: entrant.rating, chance: odds.get(entrant.id) || 0 })),
  };
  const forecastSummary = mostLikelyPath
    ? `favorite selected in the displayed forecast · ${simulation.iterations.toLocaleString()} title simulations`
    : `${simulation.iterations.toLocaleString()} simulations`;
  if (backtest.total) elements.bracketTab.textContent = "Bracket review";
  elements.bracketSummary.textContent = `${state.entrants.length} entrants · ${knownPlayers} matched players · ${competitionLabel()} · ${bracketMode} · ${seriesSummary} · ${forecastSummary}`;
  if (backtest.total) elements.bracketSummary.textContent += ` · ${backtest.total} completed matches audited`;
  if (state.historicalContext) elements.bracketSummary.textContent += ` · ${historicalModeLabel()}`;
  elements.emptyState.hidden = true;
  elements.predictionView.hidden = false;
  renderBracket(projected);
  renderField(odds);
  renderPredictionExplanation(projected, odds);
  elements.predictButton.textContent = "Run another prediction";
  elements.saveScenarioButton.disabled = false;
  state.predictionRandom = null;
  if (scrollToResults) {
    document.querySelector("#resultsPanel").scrollIntoView({ behavior: "smooth", block: "start" });
    window.requestAnimationFrame(applyBracketScale);
  }
}

function setLoadStatus(message, kind = "") {
  elements.loadStatus.textContent = message;
  elements.loadStatus.className = `field-note${kind ? ` ${kind}` : ""}`;
}

async function loadBracket(url) {
  elements.loadButton.disabled = true;
  elements.loadButton.textContent = "Loading";
  setLoadStatus("Reading the visible bracket entrants…");
  try {
    const result = await bracketData(url);
    state.sourceUrl = result.base;
    const historicalContext = activateHistoricalContext(result.base);
    setCompetitionType(result.competitionType || "single-elimination", { preserveData: true });
    state.competitionData = result.competition || null;
    state.exactRounds = state.competitionType === "single-elimination" && result.rounds?.length ? result.rounds : null;
    state.seriesLengths = (state.competitionData?.rounds || []).map((round) => (
      [1, 3, 5, 7].includes(Number(round.bestOf)) ? Number(round.bestOf) : 1
    ));
    setFormat(result.format || inferFormatFromEntrants(result.entrants));
    elements.bracketUrl.value = result.base;
    elements.entrantsInput.value = result.entrants.join("\n");
    parseEntrants({ preserveExact: true });
    const historicalNotice = historicalContext ? ` ${historicalModeLabel()}.` : "";
    const archiveNotice = result.archived ? " from the archive snapshot" : "";
    setLoadStatus(`Loaded ${result.entrants.length} entrants and detected ${competitionLabel().toLowerCase()} from ${result.slug}${archiveNotice} as ${state.format}.${historicalNotice}`, "success");
    return true;
  } catch (error) {
    setLoadStatus(`${error.message} You can still paste the entrants below.`, "error");
    return false;
  } finally {
    elements.loadButton.disabled = false;
    elements.loadButton.textContent = "Load";
  }
}

function clearForecast() {
  if (state.spectatorMode) void exitSpectatorMode();
  state.sourceUrl = "";
  activateHistoricalContext("");
  state.backtest = null;
  state.share.tournament = null;
  state.explanationMatches = [];
  state.selectedExplanationMatch = 0;
  elements.backtestTab.hidden = true;
  activatePredictionView("bracket");
  setCompetitionType("single-elimination");
  state.entrants = [];
  resetBracketScale();
  elements.bracketUrl.value = "";
  elements.entrantsInput.value = "";
  elements.predictionView.hidden = true;
  elements.emptyState.hidden = false;
  elements.predictButton.textContent = "Run prediction";
  elements.saveScenarioButton.disabled = true;
  setLoadStatus("The bracket can be unstarted, but its entrants must be visible.");
  parseEntrants();
}

function setAppView(view) {
  const nextView = ["archive", "duel", "tournament"].includes(view) ? view : "archive";
  if (nextView === "duel" && state.spectatorMode) void exitSpectatorMode();
  state.activeView = nextView;
  elements.archiveWorkspace.hidden = nextView !== "archive";
  elements.tournamentWorkspace.hidden = nextView !== "tournament";
  elements.duelWorkspace.hidden = nextView !== "duel";
}

function updateNavigation(route) {
  elements.appNavigationButtons.forEach((button) => {
    const target = button.dataset.route || "/home";
    const active = target === "/home"
      ? route === "/home" || route === "/"
      : target === "/events"
        ? route.startsWith("/events") || route.startsWith("/event/")
        : target === "/players"
          ? route.startsWith("/players") || route.startsWith("/player/")
          : route.startsWith(target);
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
}

function duelRosterSize(format = state.duel.format) {
  return globalThis.TbcDuelCore.rosterSize(format);
}

function duelRoster(side) {
  return state.duel.rosters[side];
}

function duelControlKey(side, slot) {
  return side + String(slot);
}

function duelControl(side, slot) {
  return duelControls.get(duelControlKey(side, slot));
}

function duelInput(side, slot) {
  return duelControl(side, slot)?.input || null;
}

function duelSuggestionList(side, slot) {
  return duelControl(side, slot)?.list || null;
}

function duelCheck(side, slot) {
  return duelControl(side, slot)?.check || null;
}

function samePlayer(a, b) {
  return Boolean(a && b && playerIdentityKey(a) === playerIdentityKey(b));
}

function monogram(name) {
  const parts = String(name || "")
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
  if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(parts[0] || "?").slice(0, 2).toUpperCase();
}

function monogramTone(name) {
  let total = 0;
  for (const character of String(name || "")) total = (total * 31 + character.charCodeAt(0)) % 5;
  return total;
}

function loadPlayerAvatar(container, player) {
  const userId = String(player?.userId || "");
  container.classList.remove("has-avatar");
  container.querySelector(".roblox-avatar")?.remove();
  container.textContent = monogram(player?.name);
  container.dataset.tone = String(monogramTone(player?.name));
  container.dataset.avatarFor = userId;
  container.setAttribute("aria-hidden", "true");
  if (!userId || !globalThis.TbcAvatarService) return;

  const service = globalThis.TbcAvatarService;
  const directUrl = service.directHeadshotUrl?.(userId);
  if (!directUrl) return;

  const image = document.createElement("img");
  image.className = "roblox-avatar";
  image.alt = "";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  const candidates = service.avatarCandidates?.(userId, directUrl) || [directUrl];
  let candidateIndex = 0;
  let loadTimer = null;
  const tryNext = () => {
    clearTimeout(loadTimer);
    const next = candidates[candidateIndex++];
    if (!next) {
      container.classList.remove("has-avatar");
      service.invalidate(userId);
      image.remove();
      return;
    }
    image.src = next;
    loadTimer = setTimeout(() => {
      if (!image.complete || !image.naturalWidth) tryNext();
    }, 9000);
  };
  image.addEventListener("load", () => {
    clearTimeout(loadTimer);
    if (container.dataset.avatarFor === userId) container.classList.add("has-avatar");
  });
  image.addEventListener("error", tryNext);
  container.append(image);
  tryNext();

  service.getAvatarUrl(userId).then((resolvedUrl) => {
    if (!resolvedUrl || candidates.includes(resolvedUrl) || image.naturalWidth) return;
    candidates.splice(candidateIndex, 0, resolvedUrl);
  });
}

function setDuelBuilderStatus(message, type = "") {
  elements.duelBuilderStatus.textContent = message;
  elements.duelBuilderStatus.className = "duel-builder-status" + (type ? " " + type : "");
}

function selectedDuelIdentity(player, exceptSide = "", exceptSlot = -1) {
  if (!player) return false;
  for (const side of ["a", "b"]) {
    for (const [slot, selected] of duelRoster(side).entries()) {
      if (side === exceptSide && slot === exceptSlot) continue;
      if (samePlayer(player, selected)) return true;
    }
  }
  return false;
}

function syncDuelBuilderCopy() {
  const size = duelRosterSize();
  const solo = size === 1;
  const format = state.duel.format;
  const labelA = solo ? "Player one" : "Team one";
  const labelB = solo ? "Player two" : "Team two";
  elements.duelPageTitle.textContent = "Custom " + format;
  elements.duelPageDescription.textContent = solo
    ? "Compare two Roblox identities using current form, career evidence, and direct matchup history."
    : "Build two complete " + format + " rosters using grouped results, individual carry strength, and direct matchup history.";
  elements.duelTeamLabelA.textContent = labelA;
  elements.duelTeamLabelB.textContent = labelB;
  elements.duelSideLabelA.textContent = labelA;
  elements.duelSideLabelB.textContent = labelB;
  elements.duelProfileLabelA.textContent = solo ? "Player profile" : "Team one roster";
  elements.duelProfileLabelB.textContent = solo ? "Player profile" : "Team two roster";
  elements.duelEvidenceLabel.textContent = solo ? "1v1 evidence" : format + " evidence";
  elements.duelEmptyA.textContent = solo ? "P1" : "T1";
  elements.duelEmptyB.textContent = solo ? "P2" : "T2";
  elements.duelEmptyTitle.textContent = solo ? "Build a head-to-head" : "Build a " + format + " matchup";
  elements.duelTeamCountA.textContent = duelRoster("a").filter(Boolean).length + "/" + size;
  elements.duelTeamCountB.textContent = duelRoster("b").filter(Boolean).length + "/" + size;
  elements.duelResetButton.disabled = !duelRoster("a").some(Boolean) && !duelRoster("b").some(Boolean);
  if (state.activeView === "duel") document.title = "Custom " + format + " | TBC Predictor";
}

function updateSelectedDuelControl(side, slot) {
  const player = duelRoster(side)[slot];
  const input = duelInput(side, slot);
  const check = duelCheck(side, slot);
  if (!input || !check) return;
  input.classList.toggle("resolved", Boolean(player));
  check.classList.toggle("active", Boolean(player));
  check.textContent = player ? "ID" : "";
  syncDuelBuilderCopy();
}

function hideDuelSuggestions(side, slot) {
  const input = duelInput(side, slot);
  const list = duelSuggestionList(side, slot);
  if (!input || !list) return;
  list.hidden = true;
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
  state.duel.activeSuggestion[duelControlKey(side, slot)] = -1;
}

function markDuelSuggestion(side, slot) {
  const key = duelControlKey(side, slot);
  const list = duelSuggestionList(side, slot);
  const input = duelInput(side, slot);
  if (!list || !input) return;
  const activeIndex = state.duel.activeSuggestion[key];
  [...list.querySelectorAll(".player-suggestion")].forEach((button, index) => {
    const active = index === activeIndex;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    if (active) {
      input.setAttribute("aria-activedescendant", button.id);
      button.scrollIntoView({ block: "nearest" });
    }
  });
}

function duelMemberRating(player, format = state.duel.format) {
  if (format === "1v1") return playerRating(player, "1v1");
  return playerRating(player, format) * 0.6 + playerRating(player, "1v1") * 0.4;
}

function renderDuelSuggestions(side, slot, { loadMore = false } = {}) {
  const key = duelControlKey(side, slot);
  const input = duelInput(side, slot);
  const list = duelSuggestionList(side, slot);
  if (!input || !list) return;
  let pool = state.duel.suggestionPools[key];
  if (!loadMore || !Array.isArray(pool)) {
    pool = globalThis.TbcDuelCore.searchPlayers(state.players, input.value, Math.max(1, state.players.length))
      .filter((match) => !selectedDuelIdentity(match.player, side, slot));
    state.duel.suggestionPools[key] = pool;
    state.duel.suggestionVisible[key] = 0;
  }

  const previousVisible = state.duel.suggestionVisible[key] || 0;
  const visibleCount = Math.min(
    pool.length,
    loadMore ? previousVisible + DUEL_SUGGESTION_PAGE_SIZE : DUEL_SUGGESTION_PAGE_SIZE,
  );
  if (loadMore && visibleCount <= previousVisible) return;
  const previousScrollTop = loadMore ? list.scrollTop : 0;
  const previousActive = state.duel.activeSuggestion[key] ?? -1;
  const matches = pool.slice(0, visibleCount);
  state.duel.suggestionVisible[key] = visibleCount;
  state.duel.suggestions[key] = matches;
  state.duel.activeSuggestion[key] = loadMore && previousActive >= 0
    ? Math.min(previousActive, matches.length - 1)
    : matches.length ? 0 : -1;
  list.replaceChildren();

  for (const [index, match] of matches.entries()) {
    const { player, matchedName } = match;
    const button = document.createElement("button");
    button.type = "button";
    button.id = "duel-" + key + "-option-" + index;
    button.className = "player-suggestion";
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", String(index === state.duel.activeSuggestion[key]));
    button.setAttribute("aria-posinset", String(index + 1));
    button.setAttribute("aria-setsize", String(pool.length));

    const identity = document.createElement("span");
    identity.className = "player-suggestion-identity";
    const badge = document.createElement("span");
    badge.className = "suggestion-monogram";
    loadPlayerAvatar(badge, player);
    const names = document.createElement("span");
    const current = document.createElement("strong");
    current.textContent = player.name;
    const alias = document.createElement("small");
    const matchedAlias = normalizeName(matchedName) !== normalizeName(player.name);
    alias.textContent = matchedAlias ? "Matched old username: " + matchedName : "Roblox ID " + (player.userId || "unknown");
    names.append(current, alias);
    identity.append(badge, names);

    const evidence = document.createElement("span");
    evidence.className = "player-suggestion-evidence";
    const rating = document.createElement("strong");
    rating.textContent = String(Math.round(duelMemberRating(player)));
    const rank = document.createElement("small");
    const hybridEvidence = player.hybridStatus === "Unrated"
      ? "unrated"
      : `${Math.round(Number(player.hybridRating) || 0)} Elo`;
    rank.textContent = (player.rankingClass ? player.rankingClass + " class | " : "") + hybridEvidence;
    evidence.append(rating, rank);
    button.append(identity, evidence);
    button.addEventListener("pointerdown", (event) => event.preventDefault());
    button.addEventListener("click", () => selectDuelPlayer(side, slot, player));
    list.append(button);
  }

  if (!matches.length) {
    const empty = document.createElement("p");
    empty.className = "player-suggestion-empty";
    empty.textContent = input.value.trim()
      ? "No unused player or old username found."
      : "Every available roster slot is already selected.";
    list.append(empty);
  }
  if (visibleCount < pool.length) {
    const more = document.createElement("p");
    more.className = "player-suggestion-more";
    more.textContent = `Showing ${visibleCount.toLocaleString()} of ${pool.length.toLocaleString()} · scroll for more`;
    list.append(more);
  }
  list.dataset.visibleCount = String(visibleCount);
  list.dataset.totalCount = String(pool.length);
  list.hidden = false;
  input.setAttribute("aria-expanded", "true");
  if (loadMore) list.scrollTop = previousScrollTop;
}

function selectDuelPlayer(side, slot, player, { updateHash = true, render = true } = {}) {
  const input = duelInput(side, slot);
  if (selectedDuelIdentity(player, side, slot)) {
    if (input) input.value = duelRoster(side)[slot]?.name || "";
    hideDuelSuggestions(side, slot);
    setDuelBuilderStatus("That Roblox identity is already in this matchup.", "error");
    return;
  }
  duelRoster(side)[slot] = player || null;
  if (input) input.value = player?.name || "";
  updateSelectedDuelControl(side, slot);
  hideDuelSuggestions(side, slot);
  if (render) updateDuelMatchup();
  if (updateHash) updateDuelHash();
}

function handleDuelSearchInput(side, slot) {
  const input = duelInput(side, slot);
  const selected = duelRoster(side)[slot];
  if (!input) return;
  if (selected) {
    const validNames = [selected.name, ...(selected.aliases || [])].map(normalizeName);
    if (!validNames.includes(normalizeName(input.value))) {
      duelRoster(side)[slot] = null;
      updateSelectedDuelControl(side, slot);
      updateDuelMatchup();
      updateDuelHash();
    }
  }
  renderDuelSuggestions(side, slot);
}

function handleDuelSearchKeydown(side, slot, event) {
  const key = duelControlKey(side, slot);
  let suggestions = state.duel.suggestions[key] || [];
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (duelSuggestionList(side, slot)?.hidden) {
      renderDuelSuggestions(side, slot);
      suggestions = state.duel.suggestions[key] || [];
    }
    const direction = event.key === "ArrowDown" ? 1 : -1;
    const current = state.duel.activeSuggestion[key] ?? -1;
    const pool = state.duel.suggestionPools[key] || [];
    if (direction > 0 && current === suggestions.length - 1 && suggestions.length < pool.length) {
      renderDuelSuggestions(side, slot, { loadMore: true });
      suggestions = state.duel.suggestions[key] || [];
    }
    state.duel.activeSuggestion[key] = suggestions.length
      ? (current + direction + suggestions.length) % suggestions.length
      : -1;
    markDuelSuggestion(side, slot);
    return;
  }
  if (event.key === "Enter") {
    const selected = suggestions[state.duel.activeSuggestion[key]]?.player
      || resolveName(duelInput(side, slot)?.value, false);
    if (selected) {
      event.preventDefault();
      selectDuelPlayer(side, slot, selected);
    }
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    hideDuelSuggestions(side, slot);
  }
}

function renderDuelRosterInputs() {
  duelControls.clear();
  const size = duelRosterSize();
  for (const side of ["a", "b"]) {
    const suffix = side.toUpperCase();
    const container = side === "a" ? elements.duelTeamAInputs : elements.duelTeamBInputs;
    container.replaceChildren();
    for (let slot = 0; slot < size; slot += 1) {
      const key = duelControlKey(side, slot);
      const search = document.createElement("div");
      search.className = "player-search player-search-slot";

      const label = document.createElement("label");
      const inputId = "duelPlayer" + suffix + (slot + 1);
      label.htmlFor = inputId;
      label.textContent = size === 1 ? "Roblox username" : "Player " + (slot + 1);

      const control = document.createElement("div");
      control.className = "player-search-control";
      const input = document.createElement("input");
      input.id = inputId;
      input.type = "text";
      input.autocomplete = "off";
      input.spellcheck = false;
      input.placeholder = "Current or old username";
      input.setAttribute("role", "combobox");
      input.setAttribute("aria-autocomplete", "list");
      input.setAttribute("aria-expanded", "false");

      const check = document.createElement("span");
      check.className = "selected-check";
      check.setAttribute("aria-hidden", "true");
      control.append(input, check);

      const list = document.createElement("div");
      list.id = "duelSuggestions" + suffix + (slot + 1);
      list.className = "player-suggestions";
      list.setAttribute("role", "listbox");
      list.hidden = true;
      input.setAttribute("aria-controls", list.id);
      search.append(label, control, list);
      container.append(search);
      duelControls.set(key, { input, list, check });

      input.value = duelRoster(side)[slot]?.name || "";
      input.addEventListener("focus", () => renderDuelSuggestions(side, slot));
      input.addEventListener("input", () => handleDuelSearchInput(side, slot));
      input.addEventListener("keydown", (event) => handleDuelSearchKeydown(side, slot, event));
      input.addEventListener("blur", () => window.setTimeout(() => hideDuelSuggestions(side, slot), 120));
      list.addEventListener("scroll", () => {
        const nearBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 80;
        if (!list.hidden && nearBottom) renderDuelSuggestions(side, slot, { loadMore: true });
      });
      updateSelectedDuelControl(side, slot);
    }
  }
  syncDuelBuilderCopy();
}

function setDuelFormat(format, { updateHash = true } = {}) {
  const nextFormat = ["1v1", "2v2", "3v3"].includes(format) ? format : "1v1";
  const size = duelRosterSize(nextFormat);
  state.duel.format = nextFormat;
  for (const side of ["a", "b"]) {
    const current = duelRoster(side);
    state.duel.rosters[side] = Array.from({ length: size }, (_, slot) => current[slot] || null);
  }
  elements.duelFormatInputs.forEach((input) => {
    input.checked = input.value === nextFormat;
  });
  renderDuelRosterInputs();
  updateDuelMatchup();
  if (updateHash) updateDuelHash();
}

function duelRosterName(roster) {
  return roster.filter(Boolean).map((player) => player.name).join(" / ");
}

function duelFormatStats(player, format) {
  const key = format === "1v1" ? "oneVOne" : "grouped";
  const all = player?.[key] || {};
  const tbc2 = player?.tbc2?.[key] || {};
  const last365 = player?.last365?.[key] || {};
  return { all, tbc2, last365 };
}

function duelStats(roster, format = state.duel.format) {
  const totals = {
    played: 0,
    wins: 0,
    finals: 0,
    top4: 0,
    matchWins: 0,
    matchLosses: 0,
    tbc2Wins: 0,
    tbc2Finals: 0,
    tbc2Top4: 0,
    last365Wins: 0,
  };
  let tierTotal = 0;
  let tierCount = 0;
  const soloRatings = [];
  const players = roster.filter(Boolean);

  for (const player of players) {
    const { all, tbc2, last365 } = duelFormatStats(player, format);
    totals.played += Number(all.played || 0);
    totals.wins += Number(all.wins || 0);
    totals.finals += Number(all.finals || 0);
    totals.top4 += Number(all.top4 || 0);
    totals.matchWins += Number(all.match?.wins || 0);
    totals.matchLosses += Number(all.match?.losses || 0);
    totals.tbc2Wins += Number(tbc2.wins || 0);
    totals.tbc2Finals += Number(tbc2.finals || 0);
    totals.tbc2Top4 += Number(tbc2.top4 || 0);
    totals.last365Wins += Number(last365.wins || 0);
    const tierRating = globalThis.TbcRatingCore.communityTierRating(player.communityTier);
    if (Number.isFinite(tierRating)) {
      tierTotal += tierRating;
      tierCount += 1;
    }
    soloRatings.push(playerRating(player, "1v1"));
  }

  const divisor = Math.max(1, players.length);
  const totalMatches = totals.matchWins + totals.matchLosses;
  return {
    played: totals.played / divisor,
    wins: totals.wins / divisor,
    finals: totals.finals / divisor,
    top4: totals.top4 / divisor,
    matchWins: totals.matchWins,
    matchLosses: totals.matchLosses,
    matchRate: totalMatches ? totals.matchWins / totalMatches : null,
    tournamentRate: totals.played ? totals.wins / totals.played : null,
    tbc2Wins: totals.tbc2Wins / divisor,
    tbc2Finals: totals.tbc2Finals / divisor,
    tbc2Top4: totals.tbc2Top4 / divisor,
    last365Wins: totals.last365Wins / divisor,
    tierRating: tierCount ? tierTotal / tierCount : null,
    soloAverage: soloRatings.length ? soloRatings.reduce((sum, value) => sum + value, 0) / soloRatings.length : 0,
    strongestSolo: soloRatings.length ? Math.max(...soloRatings) : 0,
  };
}

function duelTeamRating(roster, format = state.duel.format) {
  const memberRatings = roster.map((player) => duelMemberRating(player, format));
  const baseRating = globalThis.TbcDuelCore.teamRating(memberRatings, format, UNMATCHED_PLAYER_RATING);
  return baseRating + teammateSynergyForPlayers(roster, format).adjustment;
}

function displayRate(value) {
  return Number.isFinite(value) ? (value * 100).toFixed(1) + "%" : "No matches";
}

function displayCount(value) {
  return Number.isInteger(value) ? String(value) : Number(value).toFixed(1);
}

function displayDate(value) {
  if (!value) return "Unknown";
  const date = new Date(String(value) + "T00:00:00Z");
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }).format(date);
}

function renderAvatarStack(container, roster) {
  container.replaceChildren();
  container.dataset.count = String(roster.length);
  for (const player of roster) {
    const badge = document.createElement("span");
    badge.className = "player-monogram";
    badge.title = player.name;
    loadPlayerAvatar(badge, player);
    container.append(badge);
  }
}

function appendProfileFact(list, label, value) {
  const row = document.createElement("div");
  const term = document.createElement("dt");
  const detail = document.createElement("dd");
  term.textContent = label;
  detail.textContent = value;
  row.append(term, detail);
  list.append(row);
}

function setDuelProfile(side, roster, rating) {
  const suffix = side === "a" ? "A" : "B";
  const name = duelRosterName(roster);
  const solo = state.duel.format === "1v1";
  const synergy = teammateSynergyForPlayers(roster, state.duel.format);
  elements["duelProfileName" + suffix].textContent = name;
  elements["duelName" + suffix].textContent = name;
  elements["duelMeta" + suffix].textContent = solo
    ? "Rank " + (roster[0].rank || "-") + " | rating " + Math.round(rating)
    : roster.length + " players | team rating " + Math.round(rating) + " | synergy "
      + (synergy.adjustment >= 0 ? "+" : "") + synergy.adjustment.toFixed(1);
  renderAvatarStack(elements["duelAvatars" + suffix], roster);

  const profile = elements["duelRosterProfile" + suffix];
  profile.replaceChildren();
  for (const player of roster) {
    const member = document.createElement("section");
    member.className = "duel-roster-member";

    const heading = document.createElement("div");
    heading.className = "duel-roster-member-heading";
    const avatar = document.createElement("span");
    avatar.className = "player-monogram duel-profile-avatar";
    loadPlayerAvatar(avatar, player);
    const identity = document.createElement("div");
    const playerName = document.createElement("strong");
    playerName.textContent = player.name;
    const ratingText = document.createElement("span");
    ratingText.textContent = "Member rating " + Math.round(duelMemberRating(player));
    identity.append(playerName, ratingText);
    heading.append(avatar, identity);

    const facts = document.createElement("dl");
    const playerStats = duelFormatStats(player, state.duel.format);
    appendProfileFact(facts, "Roblox user ID", player.userId || "Unknown");
    appendProfileFact(facts, "Known / old usernames", player.aliases?.length ? player.aliases.join(", ") : "None listed");
    appendProfileFact(facts, "Hybrid Elo class", player.rankingClass || "Not rated");
    appendProfileFact(
      facts,
      "Hybrid Elo",
      player.hybridStatus === "Unrated"
        ? "Unrated"
        : `${Math.round(Number(player.hybridRating) || 0)} points | #${player.hybridRank || "-"} | ${player.hybridStatus}`,
    );
    appendProfileFact(facts, "Last " + state.duel.format + " appearance", displayDate(player.activity?.[state.duel.format === "1v1" ? "oneVOne" : "grouped"]?.lastPlayed));
    appendProfileFact(
      facts,
      state.duel.format + " record",
      Number(playerStats.all.played || 0) + " played | " + Number(playerStats.all.wins || 0) + " wins | " + Number(playerStats.all.finals || 0) + " finals",
    );
    member.append(heading, facts);
    profile.append(member);
  }
}

function appendDuelComparisonRow(row) {
  const tr = document.createElement("tr");
  const aCell = document.createElement("td");
  const metric = document.createElement("th");
  const bCell = document.createElement("td");
  aCell.textContent = row.aText;
  bCell.textContent = row.bText;
  metric.scope = "row";
  metric.textContent = row.label;
  aCell.className = "duel-stat-value duel-stat-a";
  bCell.className = "duel-stat-value duel-stat-b";

  if (row.compare !== false && Number.isFinite(row.aValue) && Number.isFinite(row.bValue) && row.aValue !== row.bValue) {
    const aStronger = row.lowerIsBetter ? row.aValue < row.bValue : row.aValue > row.bValue;
    (aStronger ? aCell : bCell).classList.add("stronger");
  }
  tr.append(aCell, metric, bCell);
  elements.duelComparisonBody.append(tr);
}

function renderDuelComparison(aRoster, bRoster, aRating, bRating) {
  const format = state.duel.format;
  const solo = format === "1v1";
  const aStats = duelStats(aRoster, format);
  const bStats = duelStats(bRoster, format);
  const aSynergy = teammateSynergyForPlayers(aRoster, format);
  const bSynergy = teammateSynergyForPlayers(bRoster, format);
  elements.duelTablePlayerA.textContent = duelRosterName(aRoster);
  elements.duelTablePlayerB.textContent = duelRosterName(bRoster);
  elements.duelComparisonBody.replaceChildren();

  const rows = [
    { label: solo ? "Predictor rating" : "Team predictor rating", aText: String(Math.round(aRating)), bText: String(Math.round(bRating)), aValue: aRating, bValue: bRating },
  ];
  if (!solo) {
    rows.push(
      { label: "Teammate synergy", aText: displaySynergy(aSynergy), bText: displaySynergy(bSynergy), aValue: aSynergy.adjustment, bValue: bSynergy.adjustment },
      { label: "Average member 1v1 rating", aText: String(Math.round(aStats.soloAverage)), bText: String(Math.round(bStats.soloAverage)), aValue: aStats.soloAverage, bValue: bStats.soloAverage },
      { label: "Strongest member 1v1 rating", aText: String(Math.round(aStats.strongestSolo)), bText: String(Math.round(bStats.strongestSolo)), aValue: aStats.strongestSolo, bValue: bStats.strongestSolo },
    );
  }
  rows.push(
    { label: format + " tournaments" + (solo ? "" : " (average)"), aText: displayCount(aStats.played), bText: displayCount(bStats.played), aValue: aStats.played, bValue: bStats.played },
    { label: "Tournament wins" + (solo ? "" : " (average)"), aText: displayCount(aStats.wins), bText: displayCount(bStats.wins), aValue: aStats.wins, bValue: bStats.wins },
    { label: "Tournament win rate", aText: displayRate(aStats.tournamentRate), bText: displayRate(bStats.tournamentRate), aValue: aStats.tournamentRate, bValue: bStats.tournamentRate },
    { label: "Finals appearances" + (solo ? "" : " (average)"), aText: displayCount(aStats.finals), bText: displayCount(bStats.finals), aValue: aStats.finals, bValue: bStats.finals },
    { label: "Top 4 finishes" + (solo ? "" : " (average)"), aText: displayCount(aStats.top4), bText: displayCount(bStats.top4), aValue: aStats.top4, bValue: bStats.top4 },
    { label: "Match record", aText: aStats.matchWins + "-" + aStats.matchLosses, bText: bStats.matchWins + "-" + bStats.matchLosses, aValue: aStats.matchRate, bValue: bStats.matchRate },
    { label: "Match win rate", aText: displayRate(aStats.matchRate), bText: displayRate(bStats.matchRate), aValue: aStats.matchRate, bValue: bStats.matchRate },
    { label: "TBC2 wins" + (solo ? "" : " (average)"), aText: displayCount(aStats.tbc2Wins), bText: displayCount(bStats.tbc2Wins), aValue: aStats.tbc2Wins, bValue: bStats.tbc2Wins },
    { label: "TBC2 finals" + (solo ? "" : " (average)"), aText: displayCount(aStats.tbc2Finals), bText: displayCount(bStats.tbc2Finals), aValue: aStats.tbc2Finals, bValue: bStats.tbc2Finals },
    { label: "TBC2 top 4 finishes" + (solo ? "" : " (average)"), aText: displayCount(aStats.tbc2Top4), bText: displayCount(bStats.tbc2Top4), aValue: aStats.tbc2Top4, bValue: bStats.tbc2Top4 },
    { label: "Wins in last 365 days" + (solo ? "" : " (average)"), aText: displayCount(aStats.last365Wins), bText: displayCount(bStats.last365Wins), aValue: aStats.last365Wins, bValue: bStats.last365Wins },
  );
  rows.forEach(appendDuelComparisonRow);
}

function renderDuelScore(score, sampled = false) {
  const winner = score.winner === "a" ? duelRoster("a") : duelRoster("b");
  elements.duelScore.textContent = score.aScore + " - " + score.bScore;
  elements.duelWinner.textContent = (sampled ? "Sampled winner: " : "Most likely winner: ") + duelRosterName(winner);
  elements.duelWinner.classList.toggle("sampled", sampled);
  if (state.share.duel) {
    state.share.duel.score = { aScore: score.aScore, bScore: score.bScore };
    state.share.duel.winner = duelRosterName(winner);
    state.share.duel.sampled = sampled;
  }
}

function updateDuelMatchup() {
  const size = duelRosterSize();
  const aRoster = duelRoster("a").filter(Boolean);
  const bRoster = duelRoster("b").filter(Boolean);
  const hasBoth = aRoster.length === size && bRoster.length === size;
  elements.duelEmptyState.hidden = hasBoth;
  elements.duelResults.hidden = !hasBoth;
  syncDuelBuilderCopy();

  if (!hasBoth) {
    state.share.duel = null;
    elements.duelShareActions.hidden = true;
    const selected = aRoster.length + bRoster.length;
    const required = size * 2;
    setDuelBuilderStatus(
      selected ? "Choose " + (required - selected) + " more player" + (required - selected === 1 ? "" : "s") + " to complete the matchup." : "Choose all " + required + " players from the database.",
    );
    return;
  }

  const format = state.duel.format;
  const bestOf = state.duel.bestOf;
  const aRating = duelTeamRating(aRoster, format);
  const bRating = duelTeamRating(bRoster, format);
  const aSynergy = teammateSynergyForPlayers(aRoster, format);
  const bSynergy = teammateSynergyForPlayers(bRoster, format);
  const record = headToHeadRecord({ players: aRoster }, { players: bRoster });
  const gameChance = globalThis.TbcRatingCore.gameProbability({
    aRating,
    bRating,
    aStats: duelStats(aRoster, format),
    bStats: duelStats(bRoster, format),
    record,
    format,
    influence: 1,
  });
  const seriesChance = globalThis.TbcDuelCore.seriesWinProbability(gameChance, bestOf);
  const duelConfidence = matchConfidence(
    { players: aRoster, known: aRoster.length, expected: size },
    { players: bRoster, known: bRoster.length, expected: size },
    seriesChance,
    format,
  );
  state.duel.gameChance = gameChance;
  elements.duelShareActions.hidden = false;

  setDuelProfile("a", aRoster, aRating);
  setDuelProfile("b", bRoster, bRating);
  elements.duelChanceA.textContent = percentage(seriesChance);
  elements.duelChanceB.textContent = percentage(1 - seriesChance);
  elements.duelSeriesLabel.textContent = "BO" + bestOf + " forecast";
  setConfidenceBadge(elements.duelConfidence, duelConfidence);
  elements.duelProbabilityA.style.width = (seriesChance * 100) + "%";
  elements.duelProbabilityB.style.width = ((1 - seriesChance) * 100) + "%";
  elements.duelGameChance.textContent = "Single-game chance: " + duelRosterName(aRoster) + " " + percentage(gameChance)
    + " | " + duelRosterName(bRoster) + " " + percentage(1 - gameChance);
  elements.duelSimulateButton.textContent = "Simulate BO" + bestOf;
  const history = record.matches
    ? `${duelRosterName(aRoster)} ${record.aWins} - ${record.bWins} ${duelRosterName(bRoster)}`
    : "No recorded meetings";
  state.share.duel = {
    format,
    bestOf,
    aLabel: size === 1 ? "Player one" : "Team one",
    bLabel: size === 1 ? "Player two" : "Team two",
    aName: duelRosterName(aRoster),
    bName: duelRosterName(bRoster),
    aRating: Math.round(aRating),
    bRating: Math.round(bRating),
    aChance: seriesChance,
    bChance: 1 - seriesChance,
    gameChance,
    confidence: { label: duelConfidence.label || "Low", score: duelConfidence.score || 0 },
    history,
    score: { aScore: 0, bScore: 0 },
    winner: "",
    sampled: false,
  };
  renderDuelScore(globalThis.TbcDuelCore.projectedSeries(gameChance, bestOf));

  if (record.matches) {
    elements.duelHistoryBand.classList.remove("no-history");
    elements.duelHistoryScore.textContent = duelRosterName(aRoster) + " " + record.aWins + " - " + record.bWins + " " + duelRosterName(bRoster);
    elements.duelHistoryDetail.textContent = record.matches + " recorded player meeting" + (record.matches === 1 ? "" : "s")
      + "; direct history adds a small, capped matchup adjustment.";
  } else {
    elements.duelHistoryBand.classList.add("no-history");
    elements.duelHistoryScore.textContent = "No recorded meetings";
    elements.duelHistoryDetail.textContent = format === "1v1"
      ? "The forecast is based on each player's independent tournament evidence."
      : "The forecast is based on each roster member's independent grouped and 1v1 evidence.";
  }

  renderDuelComparison(aRoster, bRoster, aRating, bRating);
  elements.duelModelNote.textContent = format === "1v1"
    ? "The model combines current form, career tournament results, match record, limited performance calibration, and capped head-to-head history."
    : "Each member rating blends 60% " + format + " evidence with 40% 1v1 strength. "
      + (format === "2v2" ? "The strongest member carries 65% of the team rating." : "The strongest member carries 50% of the team rating.")
      + " Historical teammate performance adds a capped synergy adjustment ("
      + (aSynergy.adjustment >= 0 ? "+" : "") + aSynergy.adjustment.toFixed(1) + " / "
      + (bSynergy.adjustment >= 0 ? "+" : "") + bSynergy.adjustment.toFixed(1)
      + " here). Head-to-head evidence is combined across every opposing player pair.";
  setDuelBuilderStatus("Resolved all " + (size * 2) + " players by Roblox identity | " + format + " BO" + bestOf + " ready", "success");
}

function updateDuelHash() {
  if (state.activeView !== "duel") return;
  const params = new URLSearchParams();
  params.set("format", state.duel.format);
  for (const side of ["a", "b"]) {
    duelRoster(side).forEach((player, slot) => {
      if (player) params.set(side + (slot + 1), player.name);
    });
  }
  params.set("bo", String(state.duel.bestOf));
  if (state.share.duel?.sampled) {
    params.set("score", `${state.share.duel.score.aScore}-${state.share.duel.score.bScore}`);
  }
  const query = params.toString();
  window.history.replaceState(null, "", "#/duel" + (query ? "?" + query : ""));
}

function applySharedSeriesLengths(value) {
  if (!value) return;
  const requested = value.split(",").map(Number).filter((length) => [1, 3, 5, 7].includes(length));
  if (!requested.length) return;
  const rounds = seriesRoundCount();
  if (!rounds) return;
  state.seriesLengths = requested.length === 1
    ? Array(rounds).fill(requested[0])
    : Array.from({ length: rounds }, (_, index) => requested[index] || requested.at(-1) || 1);
  renderSeriesControls();
}

async function applyTournamentShareRoute(route) {
  const query = route.includes("?") ? route.slice(route.indexOf("?") + 1) : "";
  if (!query) {
    state.share.appliedTournamentRoute = "";
    return;
  }
  const params = new URLSearchParams(query);
  if (params.get("run") !== "1" || !state.players.length || state.share.appliedTournamentRoute === route) return;
  state.share.appliedTournamentRoute = route;

  const sourceUrl = params.get("url");
  const sharedEntrants = params.get("entrants");
  if (sourceUrl) {
    const loaded = await loadBracket(sourceUrl);
    if (!loaded) return;
  } else if (sharedEntrants) {
    state.sourceUrl = "";
    activateHistoricalContext("");
    elements.bracketUrl.value = "";
    elements.entrantsInput.value = sharedEntrants;
    setCompetitionType(params.get("type") || "single-elimination");
  } else {
    return;
  }

  const requestedType = params.get("type");
  if (requestedType && requestedType !== state.competitionType) setCompetitionType(requestedType);
  else if (requestedType) setCompetitionType(requestedType, { preserveData: true });
  setFormat(params.get("format") || state.format);
  parseEntrants({ preserveExact: true });

  const mode = params.get("mode");
  state.forecastMode = ["upsets", "balanced", "most-likely"].includes(mode) ? mode : "balanced";
  elements.forecastModeInputs.forEach((input) => { input.checked = input.value === state.forecastMode; });
  applySharedSeriesLengths(params.get("bo"));
  runPrediction({ scrollToResults: false, seed: params.get("seed") });
  activatePredictionView("bracket");
}

function resetDuelPlayers() {
  const size = duelRosterSize();
  state.duel.rosters = {
    a: Array(size).fill(null),
    b: Array(size).fill(null),
  };
  state.duel.gameChance = 0.5;
  state.duel.suggestions = {};
  state.duel.suggestionPools = {};
  state.duel.suggestionVisible = {};
  state.duel.activeSuggestion = {};
  renderDuelRosterInputs();
  updateDuelMatchup();
  updateDuelHash();
}

function applyAppRoute() {
  const route = window.location.hash.replace(/^#/, "") || "/home";
  window.scrollTo({ top: 0, behavior: "instant" });
  updateNavigation(route);

  if (globalThis.TbcArchiveApp?.isArchiveRoute(route) || route === "/") {
    state.share.appliedTournamentRoute = "";
    setAppView("archive");
    globalThis.TbcArchiveApp?.applyRoute(route === "/" ? "/home" : route);
    document.title = "TBC Stats";
    return;
  }

  if (!route.startsWith("/duel")) {
    setAppView("tournament");
    document.title = "Tournament Predictor | TBC Stats";
    void applyTournamentShareRoute(route);
    return;
  }

  state.share.appliedTournamentRoute = "";
  setAppView("duel");
  const query = route.includes("?") ? route.slice(route.indexOf("?") + 1) : "";
  const params = new URLSearchParams(query);
  const routeFormat = params.get("format");
  state.duel.format = ["1v1", "2v2", "3v3"].includes(routeFormat) ? routeFormat : "1v1";
  const bestOf = Number(params.get("bo"));
  if ([1, 3, 5, 7].includes(bestOf)) state.duel.bestOf = bestOf;
  elements.duelFormatInputs.forEach((input) => { input.checked = input.value === state.duel.format; });
  elements.duelBestOfInputs.forEach((input) => { input.checked = Number(input.value) === state.duel.bestOf; });

  const size = duelRosterSize();
  const used = new Set();
  for (const side of ["a", "b"]) {
    state.duel.rosters[side] = Array.from({ length: size }, (_, slot) => {
      const legacyKey = side === "a" ? "player1" : "player2";
      const raw = params.get(side + (slot + 1)) || (slot === 0 ? params.get(legacyKey) : "");
      const player = state.players.length ? resolveName(raw, false) : null;
      const identity = playerIdentityKey(player);
      if (!identity || used.has(identity)) return null;
      used.add(identity);
      return player;
    });
  }
  renderDuelRosterInputs();
  updateDuelMatchup();
  document.title = `Custom ${state.duel.format} | TBC Stats`;
  const sharedScore = String(params.get("score") || "").match(/^(\d+)-(\d+)$/);
  if (sharedScore && state.share.duel) {
    const aScore = Number(sharedScore[1]);
    const bScore = Number(sharedScore[2]);
    const winsNeeded = Math.ceil(state.duel.bestOf / 2);
    const validScore = (aScore === winsNeeded && bScore < winsNeeded) || (bScore === winsNeeded && aScore < winsNeeded);
    if (validScore) renderDuelScore({ aScore, bScore, winner: aScore > bScore ? "a" : "b" }, true);
  }
}

async function initialize() {
  try {
    localStorage.removeItem("tbc-predictor-recents");
  } catch {
    // The predictor works without browser storage.
  }
  try {
    let result = null;
    const localServer = ["127.0.0.1", "localhost"].includes(window.location.hostname);
    if (localServer) {
      try {
        const apiResponse = await fetch("/api/players");
        if (apiResponse.ok) result = await apiResponse.json();
      } catch {
        result = null;
      }
    }
    if (!result?.players?.some((player) =>
      player.tbc2
      && player.last365
      && Number.isFinite(player.hybridRating)
      && player.history?.some((appearance) => appearance.ratingBefore))) {
      const dataResponse = await fetch("./player-data.json?v=new-database-2");
      result = await dataResponse.json();
      if (!dataResponse.ok) throw new Error(result.error || "Could not load current-form player records");
    }
    state.players = result.players;
    buildAliasIndex(state.players);
    applyCommunityTiers();
    state.tournamentHistory = globalThis.TbcHistoricalCore.buildTournamentIndex(state.players);
    loadOverrides();
    loadSavedScenarios();
    renderSavedScenarios();
    const rankingClasses = applyRankingClasses();
    try {
      const historyResponse = await fetch("./head-to-head.json?v=new-database-2");
      const history = await historyResponse.json();
      if (historyResponse.ok) {
        state.headToHead = new Map(Object.entries(history.records || {}));
        state.headToHeadEvents = Array.isArray(history.events) ? history.events : [];
      }
    } catch {
      state.headToHead = new Map();
      state.headToHeadEvents = [];
    }
    try {
      const synergyResponse = await fetch("./team-synergy.json?v=new-database-2");
      const synergy = await synergyResponse.json();
      if (synergyResponse.ok) {
        state.teamSynergy = {
          pairs: new Map(Object.entries(synergy.pairs || {})),
          rosters: new Map(Object.entries(synergy.rosters || {})),
          pairCount: Number(synergy.pairCount) || 0,
        };
        state.teamSynergyEvents = Array.isArray(synergy.events) ? synergy.events : [];
      }
    } catch {
      state.teamSynergy = { pairs: new Map(), rosters: new Map(), pairCount: 0 };
      state.teamSynergyEvents = [];
    }
    elements.databaseStatus.classList.add("ready");
    const recordCount = Number(result.count || state.players.length);
    elements.databaseStatusText.textContent = `${recordCount.toLocaleString()} player records ready, ${rankingClasses.rated.toLocaleString()} Hybrid Elo ratings classified`;
    parseEntrants();
    applyAppRoute();
  } catch (error) {
    elements.databaseStatusText.textContent = "Player records unavailable";
    setLoadStatus(error.message, "error");
  }
}

elements.bracketForm.addEventListener("submit", (event) => {
  event.preventDefault();
  loadBracket(elements.bracketUrl.value);
});
elements.entrantsInput.addEventListener("input", () => parseEntrants());
elements.competitionType.addEventListener("change", () => {
  setCompetitionType(elements.competitionType.value);
  parseEntrants({ preserveExact: true });
  if (!elements.predictionView.hidden) runPrediction({ scrollToResults: false });
});
elements.predictButton.addEventListener("click", () => runPrediction());
elements.saveScenarioButton.addEventListener("click", saveCurrentScenario);
elements.scenarioName.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || elements.saveScenarioButton.disabled) return;
  event.preventDefault();
  saveCurrentScenario();
});
elements.resetOverridesButton.addEventListener("click", () => {
  state.overrides.clear();
  persistOverrides();
  state.chanceCache.clear();
  parseEntrants({ preserveExact: true });
  if (!elements.predictionView.hidden) runPrediction({ scrollToResults: false });
  if (state.activeView === "duel") updateDuelMatchup();
});
elements.explanationMatchSelect.addEventListener("change", () => {
  renderExplanationMatch(Number(elements.explanationMatchSelect.value));
});
elements.clearButton.addEventListener("click", clearForecast);
elements.predictionCopyLinkButton.addEventListener("click", () => {
  if (state.share.tournament) void copyShareText(tournamentShareUrl(), elements.predictionCopyLinkButton);
});
elements.predictionExportButton.addEventListener("click", () => {
  void exportShareImage("tournament", elements.predictionExportButton);
});
elements.spectatorButton.addEventListener("click", () => {
  void enterSpectatorMode();
});
elements.spectatorExitButton.addEventListener("click", () => {
  void exitSpectatorMode();
});
elements.forecastModeInputs.forEach((input) => {
  input.addEventListener("change", () => {
    state.forecastMode = input.value;
    state.chanceCache.clear();
    if (!elements.predictionView.hidden) runPrediction({ scrollToResults: false });
  });
});
elements.bracketScaleButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.bracketScaleMode = button.dataset.bracketScale || "auto";
    applyBracketScale();
  });
});
document.querySelectorAll('input[name="format"]').forEach((input) => {
  input.addEventListener("change", () => {
    setFormat(input.value);
    parseEntrants({ preserveExact: true });
  });
});
window.addEventListener("resize", () => {
  if (!elements.predictionView.hidden) window.requestAnimationFrame(applyBracketScale);
});
document.addEventListener("fullscreenchange", () => {
  if (state.spectatorMode && !document.fullscreenElement) void exitSpectatorMode({ leaveFullscreen: false });
});
document.querySelectorAll(".tab-button").forEach((button) => {
  button.addEventListener("click", () => activatePredictionView(button.dataset.view));
});

elements.appNavigationButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const route = button.dataset.route || "/home";
    if (window.location.hash === `#${route}`) applyAppRoute();
    else window.location.hash = route;
  });
});

elements.duelFormatInputs.forEach((input) => {
  input.addEventListener("change", () => setDuelFormat(input.value));
});

elements.duelResetButton.addEventListener("click", resetDuelPlayers);
elements.duelCopyLinkButton.addEventListener("click", () => {
  updateDuelHash();
  if (state.share.duel) void copyShareText(`${sharePageBase()}${window.location.hash}`, elements.duelCopyLinkButton);
});
elements.duelExportButton.addEventListener("click", () => {
  void exportShareImage("duel", elements.duelExportButton);
});

elements.duelSwapButton.addEventListener("click", () => {
  [state.duel.rosters.a, state.duel.rosters.b] = [state.duel.rosters.b, state.duel.rosters.a];
  renderDuelRosterInputs();
  updateDuelMatchup();
  updateDuelHash();
});

elements.duelBestOfInputs.forEach((input) => {
  input.addEventListener("change", () => {
    state.duel.bestOf = Number(input.value);
    updateDuelMatchup();
    updateDuelHash();
  });
});

elements.duelSimulateButton.addEventListener("click", () => {
  const size = duelRosterSize();
  if (duelRoster("a").filter(Boolean).length !== size || duelRoster("b").filter(Boolean).length !== size) return;
  const score = globalThis.TbcDuelCore.simulateSeries(state.duel.gameChance, state.duel.bestOf);
  renderDuelScore(score, true);
  updateDuelHash();
});

window.addEventListener("hashchange", applyAppRoute);

applyAppRoute();
initialize();
