(function exposeArchiveApp(root) {
  "use strict";

  const numberFormat = new Intl.NumberFormat("en-US");
  const dateFormat = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const PLAYER_BATCH_SIZE = 50;
  const COMPARE_SUGGESTION_BATCH = 30;
  const state = {
    data: null,
    route: "/home",
    playerRows: [],
    playerVisibleCount: 0,
    playerSort: "wins",
    playerSortDirection: "desc",
    compareRankedPlayers: [],
    compareWinRanks: new Map(),
    compareFieldSerial: 0,
    comparePlayers: [],
    headToHeadEvents: [],
    tournamentsByUrl: new Map(),
  };

  const elements = {
    workspace: document.querySelector("#archiveWorkspace"),
    pages: [...document.querySelectorAll("[data-archive-page]")],
    snapshot: document.querySelector("#archiveSnapshot"),
    metrics: {
      events: document.querySelector("#metricEvents"),
      brackets: document.querySelector("#metricBrackets"),
      players: document.querySelector("#metricPlayers"),
      matches: document.querySelector("#metricMatches"),
      entries: document.querySelector("#metricEntries"),
    },
    homeLeaderboard: document.querySelector("#homeLeaderboardBody"),
    homeLatestEvents: document.querySelector("#homeLatestEvents"),
    eventsSearch: document.querySelector("#eventsSearch"),
    eventsYear: document.querySelector("#eventsYear"),
    eventsEra: document.querySelector("#eventsEra"),
    eventsTeamSize: document.querySelector("#eventsTeamSize"),
    eventsSort: document.querySelector("#eventsSort"),
    eventsResultCount: document.querySelector("#eventsResultCount"),
    eventsList: document.querySelector("#eventsList"),
    playersSearch: document.querySelector("#playersSearch"),
    playersEra: document.querySelector("#playersEra"),
    playersTeamSize: document.querySelector("#playersTeamSize"),
    playersResultCount: document.querySelector("#playersResultCount"),
    playerSortControls: document.querySelector("#playerSortControls"),
    playersSortDirection: document.querySelector("#playersSortDirection"),
    playersTableHead: document.querySelector("#playersTableHead"),
    playersTableBody: document.querySelector("#playersTableBody"),
    playersTableWrap: document.querySelector("#playersTableWrap"),
    playersLoadStatus: document.querySelector("#playersLoadStatus"),
    playerProfile: document.querySelector("#playerProfile"),
    eventProfile: document.querySelector("#eventProfile"),
    comparePlayerFields: document.querySelector("#comparePlayerFields"),
    compareAddPlayerButton: document.querySelector("#compareAddPlayerButton"),
    compareRunButton: document.querySelector("#compareRunButton"),
    compareStatus: document.querySelector("#compareStatus"),
    compareResults: document.querySelector("#compareResults"),
    globalSearch: document.querySelector("#globalSearch"),
    globalSearchResults: document.querySelector("#globalSearchResults"),
  };
  const compareSuggestionMatches = new WeakMap();

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalized(value) {
    return String(value || "").trim().toLowerCase();
  }

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function fixed(value, digits = 1, fallback = "—") {
    const number = Number(value);
    return Number.isFinite(number) ? number.toFixed(digits) : fallback;
  }

  function csvCell(value) {
    const text = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function recordsToCsv(records) {
    if (!records.length) return "";
    const columns = [...new Set(records.flatMap((record) => Object.keys(record)))];
    return [
      columns.map(csvCell).join(","),
      ...records.map((record) => columns.map((column) => csvCell(record[column])).join(",")),
    ].join("\r\n");
  }

  function safeFilename(value) {
    return String(value || "tbc-export")
      .trim()
      .replace(/[^a-z0-9_-]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "tbc-export";
  }

  function downloadText(filename, text, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function exportPayload(filename, format, jsonValue, csvRecords) {
    if (format === "json") {
      downloadText(`${safeFilename(filename)}.json`, JSON.stringify(jsonValue, null, 2), "application/json;charset=utf-8");
      return;
    }
    downloadText(`${safeFilename(filename)}.csv`, recordsToCsv(csvRecords), "text/csv;charset=utf-8");
  }

  function exportActionsMarkup(kind, label) {
    return `
      <div class="archive-export-actions" aria-label="Export ${escapeHtml(label)}">
        <button type="button" data-export-kind="${escapeHtml(kind)}" data-export-format="csv">CSV</button>
        <button type="button" data-export-kind="${escapeHtml(kind)}" data-export-format="json">JSON</button>
      </div>
    `;
  }

  function playerInitials(player) {
    const pieces = String(player?.name || "?").split(/[_\s]+/).filter(Boolean);
    return pieces.slice(0, 2).map((piece) => piece[0]).join("").toUpperCase() || "?";
  }

  function avatarMarkup(player, size = "small") {
    if (!player?.id) return `<span class="archive-avatar ${size}"><span>?</span></span>`;
    return `<span class="archive-avatar ${size}" data-avatar-id="${escapeHtml(player.id)}" data-avatar-name="${escapeHtml(player.name)}"><span>${escapeHtml(playerInitials(player))}</span></span>`;
  }

  async function hydrateAvatars(scope = document) {
    const service = root.TbcAvatarService;
    if (!service?.getAvatarUrl) return;
    const avatars = [...scope.querySelectorAll("[data-avatar-id]:not([data-avatar-ready])")];
    await Promise.all(avatars.map(async (avatar) => {
      avatar.dataset.avatarReady = "pending";
      const userId = avatar.dataset.avatarId;
      const directUrl = service.directHeadshotUrl?.(userId);
      if (directUrl) {
        const image = document.createElement("img");
        image.alt = "";
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";
        const candidates = service.avatarCandidates?.(userId, directUrl) || [directUrl];
        let candidateIndex = 0;
        let loadTimer = null;
        const tryNext = () => {
          clearTimeout(loadTimer);
          const next = candidates[candidateIndex++];
          if (!next) {
            image.remove();
            return;
          }
          image.src = next;
          loadTimer = setTimeout(() => {
            if (!image.complete || !image.naturalWidth) tryNext();
          }, 9000);
        };
        image.addEventListener("load", () => clearTimeout(loadTimer));
        image.addEventListener("error", tryNext);
        avatar.prepend(image);
        tryNext();

        service.getAvatarUrl(userId).then((resolvedUrl) => {
          if (!resolvedUrl || candidates.includes(resolvedUrl) || image.naturalWidth) return;
          candidates.splice(candidateIndex, 0, resolvedUrl);
        });
      }
      avatar.dataset.avatarReady = "true";
    }));
  }

  function formatDate(value) {
    if (!value) return "Unknown date";
    const date = new Date(`${value}T12:00:00Z`);
    return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
  }

  function formatDateSpan(event) {
    if (!event?.dateStart) return "Unknown date";
    if (!event.dateEnd || event.dateStart === event.dateEnd) return formatDate(event.dateStart);
    const start = new Date(`${event.dateStart}T12:00:00Z`);
    const end = new Date(`${event.dateEnd}T12:00:00Z`);
    if (start.getUTCFullYear() === end.getUTCFullYear() && start.getUTCMonth() === end.getUTCMonth()) {
      const month = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(start);
      return `${month} ${start.getUTCDate()} – ${end.getUTCDate()}, ${end.getUTCFullYear()}`;
    }
    return `${formatDate(event.dateStart)} – ${formatDate(event.dateEnd)}`;
  }

  function eraLabel(value) {
    return String(value || "").toUpperCase();
  }

  function badge(text, extra = "") {
    return `<span class="archive-badge ${extra}">${escapeHtml(text)}</span>`;
  }

  function playerLink(player, options = {}) {
    const avatar = options.avatar === false ? "" : avatarMarkup(player, options.avatarSize || "small");
    return `<a class="archive-player-link" href="#/player/${encodeURIComponent(player.id)}">${avatar}<span>${escapeHtml(player.name)}</span></a>`;
  }

  function winnerMarkup(winner) {
    const members = winner.members || [];
    if (members.length) return members.map((member) => playerLink(member, { avatarSize: "tiny" })).join('<span class="winner-join">&amp;</span>');
    return `<span class="archive-unresolved">${escapeHtml(winner.entry || winner.unresolved?.join(" & ") || "Unresolved winner")}</span>`;
  }

  function strengthBadge(strength) {
    if (!strength || !Number.isFinite(Number(strength.score))) return "";
    return `<span class="archive-badge strength" title="Field strength uses average Elo, top-quarter depth, field size, format-specific ratings, and identity coverage">Strength ${escapeHtml(strength.score)} · ${escapeHtml(strength.label)}</span>`;
  }

  function eventBracketStrengthBadges(event) {
    return event.brackets.map((bracket) => {
      if (!bracket.strength || !Number.isFinite(Number(bracket.strength.score))) return badge(bracket.label);
      return `<span class="archive-badge strength" title="This bracket's field strength uses average Elo, top-quarter depth, field size, format-specific ratings, and identity coverage">${escapeHtml(bracket.label)} &middot; Strength ${escapeHtml(bracket.strength.score)} &middot; ${escapeHtml(bracket.strength.label)}</span>`;
    }).join("");
  }

  function strongestBracketScore(event) {
    return Math.max(0, ...event.brackets.map((bracket) => finiteNumber(bracket.strength?.score)));
  }

  function topPlayers() {
    return [...state.data.players].sort((left, right) =>
      right.wins - left.wins
      || right.matchWins - left.matchWins
      || right.finals - left.finals
      || left.entries - right.entries
      || left.name.localeCompare(right.name));
  }

  function renderHome() {
    if (!state.data) return;
    const { stats } = state.data;
    for (const [key, element] of Object.entries(elements.metrics)) {
      element.textContent = numberFormat.format(stats[key] || 0);
    }
    elements.snapshot.textContent = `Updated through ${formatDate(state.data.snapshotDate)}`;
    elements.homeLeaderboard.innerHTML = topPlayers().slice(0, 14).map((player, index) => `
      <tr>
        <td>${index + 1}</td>
        <td>${playerLink(player)}</td>
        <td class="numeric-cell"><strong>${player.wins}</strong></td>
        <td class="record-cell"><span>${player.matchWins}</span><i>–</i><b>${player.matchLosses}</b></td>
      </tr>
    `).join("");
    elements.homeLatestEvents.innerHTML = state.data.events.slice(0, 7).map((event) => `
      <article class="latest-event">
        <p>${escapeHtml(formatDateSpan(event))}</p>
        <a href="#/event/${encodeURIComponent(event.id)}">${escapeHtml(event.title)}</a>
        <div class="archive-badges">${eventBracketStrengthBadges(event)}</div>
      </article>
    `).join("");
    void hydrateAvatars(document.querySelector("#archiveHomePage"));
  }

  function populateYears() {
    const years = [...new Set(state.data.events.map((event) => event.dateEnd.slice(0, 4)).filter(Boolean))]
      .sort((left, right) => right.localeCompare(left));
    elements.eventsYear.insertAdjacentHTML(
      "beforeend",
      years.map((year) => `<option value="${escapeHtml(year)}">${escapeHtml(year)}</option>`).join(""),
    );
  }

  function eventMatchesFilters(event) {
    const query = normalized(elements.eventsSearch.value);
    const year = elements.eventsYear.value;
    const era = elements.eventsEra.value;
    const teamSize = elements.eventsTeamSize.value;
    if (query && !normalized(event.title).includes(query)
      && !event.brackets.some((bracket) => normalized(bracket.title).includes(query))) return false;
    if (year && !event.dateEnd.startsWith(year)) return false;
    if (era && event.tbcVersion !== era && !event.brackets.some((bracket) => bracket.tbcVersion === era)) return false;
    if (teamSize && !event.teamSizes.includes(teamSize)) return false;
    return true;
  }

  function eventWinnerRows(event) {
    return event.brackets.flatMap((bracket) => (bracket.winners || []).map((winner) => `
      <div class="event-winner-row">
        <span class="winner-mark" aria-label="Winner">&#9733;</span>
        <a class="event-bracket-label" href="${escapeHtml(bracket.url)}" target="_blank" rel="noopener">${escapeHtml(bracket.label)}</a>
        <div class="event-winner-members">${winnerMarkup(winner)}</div>
      </div>
    `)).join("");
  }

  function renderEvents() {
    if (!state.data) return;
    const filtered = state.data.events.filter(eventMatchesFilters);
    if (elements.eventsSort.value === "strength") {
      filtered.sort((left, right) =>
        strongestBracketScore(right) - strongestBracketScore(left)
        || right.dateEnd.localeCompare(left.dateEnd));
    }
    elements.eventsResultCount.textContent = `${numberFormat.format(filtered.length)} of ${numberFormat.format(state.data.events.length)} events`;
    elements.eventsList.innerHTML = filtered.length ? filtered.map((event) => `
      <article class="archive-event-card">
        <header>
          <div>
            <p>${escapeHtml(formatDateSpan(event))} · ${escapeHtml(eraLabel(event.tbcVersion))}</p>
            <h2><a href="#/event/${encodeURIComponent(event.id)}">${escapeHtml(event.title)}</a></h2>
          </div>
          <div class="archive-badges">${eventBracketStrengthBadges(event)}</div>
        </header>
        <div class="event-winner-list">${eventWinnerRows(event)}</div>
      </article>
    `).join("") : '<div class="archive-no-results">No events match these filters.</div>';
    void hydrateAvatars(elements.eventsList);
  }

  function subtractStats(all, recent) {
    return {
      played: Math.max(0, all.played - recent.played),
      wins: Math.max(0, all.wins - recent.wins),
      finals: Math.max(0, all.finals - recent.finals),
      top4: Math.max(0, all.top4 - recent.top4),
      match: {
        wins: Math.max(0, all.match.wins - recent.match.wins),
        losses: Math.max(0, all.match.losses - recent.match.losses),
      },
    };
  }

  function overallStats(player) {
    return {
      played: player.entries,
      wins: player.wins,
      finals: player.finals,
      top4: player.top4,
      match: { wins: player.matchWins, losses: player.matchLosses },
    };
  }

  function tournamentWinStreak(appearances) {
    let current = 0;
    let best = 0;
    const chronological = [...appearances].sort((left, right) =>
      left.date.localeCompare(right.date) || left.url.localeCompare(right.url));
    chronological.forEach((appearance) => {
      current = appearance.won ? current + 1 : 0;
      best = Math.max(best, current);
    });
    return best;
  }

  function selectedPlayerStats(player) {
    const era = elements.playersEra.value;
    const size = elements.playersTeamSize.value;
    let all = size ? player[size] : overallStats(player);
    let tbc2 = size ? player.tbc2[size] : player.tbc2.overall;
    if (era === "tbc2") all = tbc2;
    else if (era === "tbc1") all = subtractStats(all, tbc2);
    const finalWins = !era && !size ? player.finalWins : Math.min(all.wins, all.finals);
    const finalLosses = !era && !size ? player.finalLosses : Math.max(0, all.finals - finalWins);
    const finalWinRate = all.finals ? Math.round((finalWins / all.finals) * 1000) / 10 : 0;
    const totalMatches = all.match.wins + all.match.losses;
    const appearances = (player.appearances || []).filter((appearance) => {
      if (era && appearance.tbcVersion !== era) return false;
      if (size === "oneVOne" && appearance.teamSize !== "1v1") return false;
      if (size === "grouped" && appearance.teamSize === "1v1") return false;
      return true;
    });
    return {
      wins: all.wins,
      finals: all.finals,
      finalWins,
      finalLosses,
      finalWinRate,
      matchWins: all.match.wins,
      matchLosses: all.match.losses,
      matchWinRate: totalMatches ? Math.round((all.match.wins / totalMatches) * 1000) / 10 : 0,
      entries: all.played,
      bestStreak: tournamentWinStreak(appearances),
      rating: player.rating,
      peakRating: player.peakRating,
      lastSeen: appearances[0]?.date || "",
    };
  }

  function compareSortValues(left, right, sort) {
    const a = left.stats[sort];
    const b = right.stats[sort];
    const aMissing = a === null || a === undefined || a === "";
    const bMissing = b === null || b === undefined || b === "";
    if (aMissing !== bMissing) return aMissing ? 1 : -1;
    if (aMissing) return 0;

    const direction = state.playerSortDirection === "asc" ? 1 : -1;
    if (sort === "lastSeen") return String(a).localeCompare(String(b)) * direction;
    return (Number(a) - Number(b)) * direction;
  }

  function filteredPlayers() {
    const query = normalized(elements.playersSearch.value);
    const result = state.data.players.filter((player) => {
      if (!query) return true;
      return [player.name, player.displayName, ...(player.aliases || [])].some((name) => normalized(name).includes(query));
    }).map((player) => ({ player, stats: selectedPlayerStats(player) }));
    const sort = state.playerSort;
    result.sort((left, right) => {
      return compareSortValues(left, right, sort)
        || right.stats.wins - left.stats.wins
        || right.stats.matchWins - left.stats.matchWins
        || left.player.name.localeCompare(right.player.name);
    });
    return result;
  }

  function playerRowsMarkup(rows, offset) {
    return rows.map(({ player, stats }, index) => `
      <tr>
        <td>${offset + index + 1}</td>
        <td>${playerLink(player)}</td>
        <td class="numeric-cell trophy-cell">${stats.wins ? `&#127942; ${stats.wins}` : "0"}</td>
        <td class="numeric-cell">${stats.bestStreak}</td>
        <td class="numeric-cell">${stats.finals}</td>
        <td class="numeric-cell">${stats.finalWins}</td>
        <td class="numeric-cell">${stats.finalLosses}</td>
        <td class="numeric-cell">${stats.finalWinRate.toFixed(1)}%</td>
        <td class="numeric-cell">${stats.matchWins}</td>
        <td class="numeric-cell">${stats.matchLosses}</td>
        <td class="numeric-cell">${stats.matchWinRate.toFixed(1)}%</td>
        <td class="numeric-cell">${stats.entries}</td>
        <td class="numeric-cell elo-cell">${stats.rating || "—"}</td>
        <td class="numeric-cell elo-cell">${stats.peakRating || "—"}</td>
        <td class="date-cell">${stats.lastSeen ? escapeHtml(formatDate(stats.lastSeen)) : "—"}</td>
      </tr>
    `).join("");
  }

  function activePlayerSortColumn() {
    const activeHeader = elements.playersTableHead.querySelector("th[aria-sort]");
    const headerCells = [...elements.playersTableHead.querySelectorAll("th")];
    return {
      activeHeader,
      headerCells,
      activeColumn: headerCells.indexOf(activeHeader),
    };
  }

  function markActivePlayerSortCells(rows = elements.playersTableBody.querySelectorAll("tr")) {
    const { activeColumn } = activePlayerSortColumn();
    if (activeColumn < 0) return;
    rows.forEach((row) => row.children[activeColumn]?.classList.add("active-sort-cell"));
  }

  function appendPlayerBatch() {
    const total = state.playerRows.length;
    const start = state.playerVisibleCount;
    if (!total && start === 0) {
      elements.playersTableBody.innerHTML = '<tr><td colspan="15" class="archive-no-results">No players match this search.</td></tr>';
      elements.playersLoadStatus.textContent = "";
      return;
    }
    if (start >= total) return;
    const end = Math.min(total, start + PLAYER_BATCH_SIZE);
    elements.playersTableBody.insertAdjacentHTML(
      "beforeend",
      playerRowsMarkup(state.playerRows.slice(start, end), start),
    );
    state.playerVisibleCount = end;
    markActivePlayerSortCells([...elements.playersTableBody.rows].slice(start, end));
    const playerLabel = total === 1 ? "player" : "players";
    elements.playersLoadStatus.textContent = end < total
      ? `Showing ${numberFormat.format(end)} of ${numberFormat.format(total)} ${playerLabel}. Scroll down to load more.`
      : `All ${numberFormat.format(total)} ${playerLabel} loaded.`;
    void hydrateAvatars(elements.playersTableBody);
  }

  function updatePlayerSortUi() {
    elements.playerSortControls.querySelectorAll("[data-player-sort]").forEach((button) => {
      button.classList.toggle("active", button.dataset.playerSort === state.playerSort);
    });
    elements.playerSortControls.dataset.direction = state.playerSortDirection;
    elements.playersTableHead.querySelectorAll("[data-player-sort]").forEach((button) => {
      const active = button.dataset.playerSort === state.playerSort;
      button.classList.toggle("active", active);
      const header = button.closest("th");
      if (active) header.setAttribute("aria-sort", state.playerSortDirection === "asc" ? "ascending" : "descending");
      else header.removeAttribute("aria-sort");
    });
    const { activeHeader, headerCells } = activePlayerSortColumn();
    const tableWrap = elements.playersTableWrap;
    if (activeHeader && tableWrap && tableWrap.scrollWidth > tableWrap.clientWidth) {
      const stickyWidth = headerCells.slice(0, 2).reduce((width, cell) => width + cell.offsetWidth, 0);
      const columnLeft = activeHeader.offsetLeft;
      const columnRight = columnLeft + activeHeader.offsetWidth;
      const visibleLeft = tableWrap.scrollLeft + stickyWidth;
      const visibleRight = tableWrap.scrollLeft + tableWrap.clientWidth;
      if (columnLeft < visibleLeft) {
        tableWrap.scrollLeft = Math.max(0, columnLeft - stickyWidth - 8);
      } else if (columnRight > visibleRight) {
        tableWrap.scrollLeft = Math.min(
          tableWrap.scrollWidth - tableWrap.clientWidth,
          columnRight - tableWrap.clientWidth + 8,
        );
      }
    }
    elements.playersSortDirection.innerHTML = `<span aria-hidden="true">${state.playerSortDirection === "asc" ? "&uarr;" : "&darr;"}</span>`;
    const nextDirection = state.playerSortDirection === "asc" ? "descending" : "ascending";
    elements.playersSortDirection.title = `Sort ${nextDirection}`;
    elements.playersSortDirection.setAttribute("aria-label", `Sort ${nextDirection}`);
  }

  function renderPlayers() {
    if (!state.data) return;
    state.playerRows = filteredPlayers();
    state.playerVisibleCount = 0;
    const playerLabel = state.playerRows.length === 1 ? "player" : "players";
    elements.playersResultCount.textContent = `${numberFormat.format(state.playerRows.length)} ${playerLabel}`;
    elements.playersTableBody.innerHTML = "";
    elements.playersTableWrap.scrollTop = 0;
    updatePlayerSortUi();
    appendPlayerBatch();
  }

  function exportStatsRecord(player, stats = selectedPlayerStats(player)) {
    return {
      player: player.name,
      robloxId: player.id,
      aliases: (player.aliases || []).join("; "),
      tournamentWins: stats.wins,
      tournamentWinStreak: stats.bestStreak,
      finals: stats.finals,
      finalWins: stats.finalWins,
      finalLosses: stats.finalLosses,
      finalWinRate: stats.finalWinRate,
      matchWins: stats.matchWins,
      matchLosses: stats.matchLosses,
      matchWinRate: stats.matchWinRate,
      entries: stats.entries,
      elo: stats.rating,
      peakElo: stats.peakRating,
      lastSeen: stats.lastSeen,
    };
  }

  function leaderboardExport() {
    const records = filteredPlayers().map(({ player, stats }, index) => ({
      rank: index + 1,
      ...exportStatsRecord(player, stats),
    }));
    return {
      filename: "tbc-filtered-leaderboard",
      json: {
        generatedAt: new Date().toISOString(),
        filters: {
          search: elements.playersSearch.value.trim(),
          era: elements.playersEra.value || "all",
          teamSize: elements.playersTeamSize.value || "all",
          sort: state.playerSort,
          direction: state.playerSortDirection,
        },
        players: records,
      },
      csv: records,
    };
  }

  function playerAppearanceExport(player) {
    const records = (player.appearances || []).map((appearance) => ({
      player: player.name,
      robloxId: player.id,
      currentElo: player.rating,
      tournamentWins: player.wins,
      date: appearance.date,
      event: appearance.eventTitle,
      bracket: appearance.title,
      bracketUrl: appearance.url,
      format: appearance.teamSize,
      tbcEra: appearance.tbcVersion,
      placement: appearance.result,
      team: appearance.teamName || "",
      matchWins: appearance.matchWins,
      matchLosses: appearance.matchLosses,
      eloAfterBracket: appearance.rating,
      careerEloAfterBracket: appearance.careerRating,
      uncertainty: appearance.uncertainty,
      bracketStrength: appearance.strength?.score ?? "",
      bracketStrengthLabel: appearance.strength?.label || "",
    }));
    return {
      filename: `tbc-player-${player.name}`,
      json: { generatedAt: new Date().toISOString(), player },
      csv: records.length ? records : [exportStatsRecord(player)],
    };
  }

  function winnerNames(winners) {
    return (winners || []).map((winner) => {
      if (winner.members?.length) return winner.members.map((member) => member.name).join(" + ");
      return winner.entry || winner.unresolved?.join(" + ") || "Unresolved";
    }).join(" | ");
  }

  function eventBracketExport(event) {
    const records = event.brackets.map((bracket) => ({
      eventId: event.id,
      event: event.title,
      eventStart: event.dateStart,
      eventEnd: event.dateEnd,
      tbcEra: bracket.tbcVersion || event.tbcVersion,
      bracket: bracket.title,
      bracketLabel: bracket.label,
      bracketUrl: bracket.url,
      format: bracket.teamSize,
      type: bracket.type || "Tournament",
      entrants: bracket.entrants,
      matches: bracket.matches,
      winners: winnerNames(bracket.winners),
      finalists: winnerNames(bracket.finalists),
      biggestUpset: bracket.biggestUpset
        ? `${winnerNames([bracket.biggestUpset.winner])} over ${winnerNames([bracket.biggestUpset.loser])}`
        : "",
      bracketStrength: bracket.strength?.score ?? "",
      bracketStrengthLabel: bracket.strength?.label || "",
      averageElo: bracket.strength?.averageElo ?? "",
      topQuarterElo: bracket.strength?.topQuarterElo ?? "",
      ratedEntries: bracket.strength?.ratedEntries ?? "",
    }));
    return {
      filename: `tbc-event-${event.title}`,
      json: { generatedAt: new Date().toISOString(), event },
      csv: records,
    };
  }

  function comparisonExport() {
    const players = state.comparePlayers;
    const records = players.map((player, index) => {
      const matches = player.matchWins + player.matchLosses;
      return {
        comparisonSlot: index + 1,
        ...exportStatsRecord(player, {
          wins: player.wins,
          bestStreak: player.bestStreak,
          finals: player.finals,
          finalWins: player.finalWins,
          finalLosses: player.finalLosses,
          finalWinRate: player.finals ? (player.finalWins / player.finals) * 100 : 0,
          matchWins: player.matchWins,
          matchLosses: player.matchLosses,
          matchWinRate: matches ? (player.matchWins / matches) * 100 : 0,
          entries: player.entries,
          rating: player.rating,
          peakRating: player.peakRating,
          lastSeen: player.appearances?.[0]?.date || "",
        }),
        oneVOneEntries: player.oneVOne.played,
        oneVOneWins: player.oneVOne.wins,
        oneVOneFinals: player.oneVOne.finals,
        oneVOneMatchWins: player.oneVOne.match.wins,
        oneVOneMatchLosses: player.oneVOne.match.losses,
        groupedEntries: player.grouped.played,
        groupedWins: player.grouped.wins,
        groupedFinals: player.grouped.finals,
        groupedMatchWins: player.grouped.match.wins,
        groupedMatchLosses: player.grouped.match.losses,
        tbc2Entries: player.tbc2.overall.played,
        tbc2Wins: player.tbc2.overall.wins,
        tbc2Finals: player.tbc2.overall.finals,
      };
    });
    return {
      filename: `tbc-comparison-${players.map((player) => player.name).join("-vs-")}`,
      json: { generatedAt: new Date().toISOString(), players },
      csv: records,
    };
  }

  function routeEntity(prefix, collection) {
    if (!state.route.startsWith(prefix)) return null;
    const id = decodeURIComponent(state.route.slice(prefix.length).split("?")[0]);
    return collection.find((item) => String(item.id) === String(id)) || null;
  }

  function handleArchiveExport(kind, format) {
    if (!state.data || !["csv", "json"].includes(format)) return;
    let payload = null;
    if (kind === "players") payload = leaderboardExport();
    if (kind === "compare" && state.comparePlayers.length >= 2) payload = comparisonExport();
    if (kind === "player") {
      const player = routeEntity("/player/", state.data.players);
      if (player) payload = playerAppearanceExport(player);
    }
    if (kind === "event") {
      const event = routeEntity("/event/", state.data.events);
      if (event) payload = eventBracketExport(event);
    }
    if (payload) exportPayload(payload.filename, format, payload.json, payload.csv);
  }

  function selectPlayerSort(sort) {
    if (!sort) return;
    if (state.playerSort === sort) {
      state.playerSortDirection = state.playerSortDirection === "desc" ? "asc" : "desc";
    } else {
      state.playerSort = sort;
      state.playerSortDirection = "desc";
    }
    renderPlayers();
  }

  function statTile(label, value, detail = "") {
    return `<article class="profile-stat"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${detail ? `<small>${escapeHtml(detail)}</small>` : ""}</article>`;
  }

  function splitRow(label, stats) {
    const games = stats.match.wins + stats.match.losses;
    const rate = games ? `${fixed((stats.match.wins / games) * 100)}%` : "—";
    return `<tr><th>${escapeHtml(label)}</th><td>${stats.played}</td><td>${stats.wins}</td><td>${stats.finals}</td><td>${stats.top4}</td><td>${stats.match.wins}–${stats.match.losses}</td><td>${rate}</td></tr>`;
  }

  function similarPlayersMarkup(player) {
    const insights = root.TbcArchiveInsights;
    if (!insights?.similarPlayers) return '<p class="archive-no-results">Similarity analysis is unavailable.</p>';
    const matches = insights.similarPlayers(player, state.data.players, {
      snapshotDate: state.data.snapshotDate,
      limit: 6,
    });
    if (!matches.length) return '<p class="archive-no-results">No comparable players found.</p>';
    return `<div class="similar-player-grid">${matches.map((match) => `
      <a class="similar-player-card" href="#/player/${encodeURIComponent(match.player.id)}">
        ${avatarMarkup(match.player, "small")}
        <span class="similar-player-identity">
          <strong>${escapeHtml(match.player.name)}</strong>
          <small>${match.player.rating} Elo · ${escapeHtml(match.player.ratingStatus)}</small>
          <i>${escapeHtml(match.reasons.join(" · "))}</i>
        </span>
        <span class="similarity-score"><strong>${match.score}%</strong><small>similar</small></span>
      </a>
    `).join("")}</div>`;
  }

  function timelineYears(player) {
    const years = new Map();
    for (const appearance of [...(player.appearances || [])].sort((left, right) => left.date.localeCompare(right.date) || left.title.localeCompare(right.title))) {
      const year = String(appearance.date || "Unknown").slice(0, 4) || "Unknown";
      if (!years.has(year)) years.set(year, { year, entries: 0, wins: 0, finals: 0, latest: [] });
      const row = years.get(year);
      row.entries += 1;
      if (appearance.result === "1st") row.wins += 1;
      if (["1st", "2nd"].includes(appearance.result)) row.finals += 1;
      row.latest.push(appearance);
    }
    return [...years.values()].sort((left, right) => right.year.localeCompare(left.year));
  }

  function timelineMarkup(player) {
    const years = timelineYears(player);
    if (!years.length) return '<p class="archive-no-results">No tournament entries recorded.</p>';
    return `<div class="profile-timeline">${years.map((year) => `
      <article class="profile-timeline-year">
        <strong>${escapeHtml(year.year)}</strong>
        <div><span>${year.entries} entered</span><span>${year.wins} won</span><span>${year.finals} finals</span></div>
        <p>${year.latest.slice(-3).reverse().map((appearance) => `<a href="#/event/${encodeURIComponent(appearance.eventId)}" title="${escapeHtml(appearance.eventTitle)}">${escapeHtml(appearance.result)}</a>`).join("")}</p>
      </article>
    `).join("")}</div>`;
  }

  function playerFormPoints(player) {
    const appearances = [...(player.appearances || [])]
      .filter((appearance) => appearance.date)
      .sort((left, right) => left.date.localeCompare(right.date) || left.title.localeCompare(right.title));
    return appearances.map((appearance, index) => {
      const recent = appearances.slice(Math.max(0, index - 4), index + 1);
      const matchWins = recent.reduce((sum, item) => sum + finiteNumber(item.matchWins), 0);
      const matchLosses = recent.reduce((sum, item) => sum + finiteNumber(item.matchLosses), 0);
      return {
        ...appearance,
        time: Date.parse(`${appearance.date}T00:00:00Z`),
        rollingMatchRate: matchWins + matchLosses ? (matchWins / (matchWins + matchLosses)) * 100 : null,
      };
    }).filter((point) => Number.isFinite(point.time));
  }

  function playerFormChartMarkup(player) {
    const points = playerFormPoints(player);
    if (!points.length) return '<p class="archive-no-results">No dated tournament records are available.</p>';
    const width = 1000;
    const height = 310;
    const margin = { left: 58, right: 54, top: 25, bottom: 48 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const snapshotTime = Date.parse(`${state.data.snapshotDate}T00:00:00Z`);
    const firstTime = points[0].time;
    const lastAppearanceTime = points.at(-1).time;
    const lastTime = Math.max(lastAppearanceTime, Number.isFinite(snapshotTime) ? snapshotTime : lastAppearanceTime);
    const timeSpan = Math.max(1, lastTime - firstTime);
    const xFor = (time) => margin.left + ((time - firstTime) / timeSpan) * plotWidth;
    const ratingValues = points.map((point) => finiteNumber(point.rating, NaN)).filter(Number.isFinite);
    ratingValues.push(finiteNumber(player.rating));
    let ratingMin = Math.min(...ratingValues);
    let ratingMax = Math.max(...ratingValues);
    const ratingPadding = Math.max(60, (ratingMax - ratingMin) * 0.14);
    ratingMin = Math.floor((ratingMin - ratingPadding) / 50) * 50;
    ratingMax = Math.ceil((ratingMax + ratingPadding) / 50) * 50;
    if (ratingMax <= ratingMin) ratingMax = ratingMin + 200;
    const yRating = (rating) =>
      margin.top + (1 - ((finiteNumber(rating) - ratingMin) / (ratingMax - ratingMin))) * plotHeight;
    const yRate = (rate) => margin.top + (1 - finiteNumber(rate) / 100) * plotHeight;
    const ratingPath = points
      .filter((point) => Number.isFinite(Number(point.rating)))
      .map((point, index) => `${index ? "L" : "M"}${fixed(xFor(point.time), 2)} ${fixed(yRating(point.rating), 2)}`)
      .join(" ");
    const ratePoints = points.filter((point) => Number.isFinite(point.rollingMatchRate));
    const ratePath = ratePoints
      .map((point, index) => `${index ? "L" : "M"}${fixed(xFor(point.time), 2)} ${fixed(yRate(point.rollingMatchRate), 2)}`)
      .join(" ");
    const timelinePoints = [...points];
    if (lastTime > lastAppearanceTime) {
      timelinePoints.push({
        time: lastTime,
        date: state.data.snapshotDate,
        title: "Current rating",
        result: "Current",
        rating: player.rating,
        rollingMatchRate: points.at(-1).rollingMatchRate,
        current: true,
      });
    }
    const inactivityBands = timelinePoints.slice(1).map((point, index) => {
      const previous = timelinePoints[index];
      const days = Math.round((point.time - previous.time) / 86_400_000);
      if (days < 120) return "";
      const x = xFor(previous.time);
      const bandWidth = Math.max(2, xFor(point.time) - x);
      const label = bandWidth > 78
        ? `<text x="${fixed(x + bandWidth / 2, 2)}" y="${margin.top + 15}" text-anchor="middle">${Math.round(days / 30)} mo inactive</text>`
        : "";
      return `<g class="form-chart-inactivity"><rect x="${fixed(x, 2)}" y="${margin.top}" width="${fixed(bandWidth, 2)}" height="${plotHeight}"></rect>${label}</g>`;
    }).join("");
    const ratingTicks = [ratingMin, Math.round((ratingMin + ratingMax) / 2), ratingMax];
    const firstYear = new Date(firstTime).getUTCFullYear();
    const lastYear = new Date(lastTime).getUTCFullYear();
    const yearStep = Math.max(1, Math.ceil((lastYear - firstYear + 1) / 7));
    const yearTicks = [];
    for (let year = firstYear; year <= lastYear; year += yearStep) {
      const time = Math.max(firstTime, Math.min(lastTime, Date.UTC(year, 0, 1)));
      yearTicks.push(`<g class="form-chart-year"><line x1="${fixed(xFor(time), 2)}" x2="${fixed(xFor(time), 2)}" y1="${margin.top}" y2="${margin.top + plotHeight}"></line><text x="${fixed(xFor(time), 2)}" y="${height - 18}" text-anchor="middle">${year}</text></g>`);
    }
    const pointMarkup = points.map((point) => {
      const x = xFor(point.time);
      const y = yRating(point.rating);
      const resultClass = point.result === "1st" ? " win" : point.result === "2nd" ? " final" : "";
      const matches = finiteNumber(point.matchWins) + finiteNumber(point.matchLosses);
      const tooltip = `${formatDate(point.date)} · ${point.title} · ${point.result} · ${point.rating || "unrated"} Elo · ${matches ? `${point.matchWins}-${point.matchLosses} matches` : "no scored matches"}`;
      const pointCircle = `<circle class="form-chart-point${resultClass}" cx="${fixed(x, 2)}" cy="${fixed(y, 2)}" r="${point.result === "1st" ? 6 : 4}"><title>${escapeHtml(tooltip)}</title></circle>`;
      return point.url
        ? `<a class="form-chart-point-link" href="${escapeHtml(point.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(`Open ${point.title} bracket`)}">${pointCircle}</a>`
        : pointCircle;
    }).join("");
    const lastFive = points.slice(-5);
    const recentMatchWins = lastFive.reduce((sum, point) => sum + finiteNumber(point.matchWins), 0);
    const recentMatchLosses = lastFive.reduce((sum, point) => sum + finiteNumber(point.matchLosses), 0);
    const recentMatchRate = recentMatchWins + recentMatchLosses
      ? (recentMatchWins / (recentMatchWins + recentMatchLosses)) * 100
      : null;
    const recentWins = lastFive.filter((point) => point.result === "1st").length;
    const inactiveDays = Number.isFinite(snapshotTime)
      ? Math.max(0, Math.round((snapshotTime - lastAppearanceTime) / 86_400_000))
      : 0;
    return `
      <div class="player-form-summary">
        <div><span>Current Elo</span><strong>${player.rating}</strong></div>
        <div><span>Last 5 match form</span><strong>${recentMatchRate === null ? "—" : `${fixed(recentMatchRate)}%`}</strong><small>${recentMatchWins}–${recentMatchLosses}</small></div>
        <div><span>Wins in last 5</span><strong>${recentWins}</strong></div>
        <div><span>Current inactivity</span><strong>${inactiveDays}d</strong></div>
      </div>
      <div class="player-form-chart-wrap">
        <svg class="player-form-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(player.name)} Elo and rolling match performance over time">
          ${inactivityBands}
          ${ratingTicks.map((tick) => `<g class="form-chart-rating-tick"><line x1="${margin.left}" x2="${width - margin.right}" y1="${fixed(yRating(tick), 2)}" y2="${fixed(yRating(tick), 2)}"></line><text x="${margin.left - 10}" y="${fixed(yRating(tick) + 3, 2)}" text-anchor="end">${tick}</text></g>`).join("")}
          ${[0, 50, 100].map((tick) => `<text class="form-chart-rate-label" x="${width - margin.right + 10}" y="${fixed(yRate(tick) + 3, 2)}">${tick}%</text>`).join("")}
          ${yearTicks.join("")}
          ${ratingPath ? `<path class="form-chart-rating-line" d="${ratingPath}"></path>` : ""}
          ${ratePath ? `<path class="form-chart-rate-line" d="${ratePath}"></path>` : ""}
          ${lastTime > lastAppearanceTime && Number.isFinite(Number(points.at(-1).rating)) ? `<line class="form-chart-current-link" x1="${fixed(xFor(lastAppearanceTime), 2)}" y1="${fixed(yRating(points.at(-1).rating), 2)}" x2="${fixed(xFor(lastTime), 2)}" y2="${fixed(yRating(player.rating), 2)}"></line><circle class="form-chart-current-point" cx="${fixed(xFor(lastTime), 2)}" cy="${fixed(yRating(player.rating), 2)}" r="5"><title>Current rating · ${player.rating} Elo</title></circle>` : ""}
          ${pointMarkup}
        </svg>
      </div>
      <div class="player-form-legend">
        <span><i class="legend-line elo"></i>Elo after each bracket</span>
        <span><i class="legend-line form"></i>Rolling match win rate</span>
        <span><i class="legend-dot win"></i>Tournament win</span>
        <span><i class="legend-band"></i>120+ day inactivity</span>
      </div>
    `;
  }

  function renderPlayerProfile(userId) {
    if (!state.data) return;
    const player = state.data.players.find((candidate) => String(candidate.id) === String(userId));
    if (!player) {
      elements.playerProfile.innerHTML = '<div class="archive-no-results">Player not found.</div>';
      return;
    }
    const aliases = (player.aliases || []).filter((alias) => normalized(alias) !== normalized(player.name));
    const tbc1 = subtractStats(overallStats(player), player.tbc2.overall);
    const winningStrengths = (player.appearances || [])
      .filter((appearance) => appearance.result === "1st")
      .map((appearance) => finiteNumber(appearance.strength?.score, NaN))
      .filter(Number.isFinite);
    const averageWinStrength = winningStrengths.length
      ? Math.round(winningStrengths.reduce((sum, score) => sum + score, 0) / winningStrengths.length)
      : null;
    const strongestWin = winningStrengths.length ? Math.max(...winningStrengths) : null;
    elements.playerProfile.innerHTML = `
      <header class="profile-hero">
        ${avatarMarkup(player, "hero")}
        <div>
          <p class="archive-kicker">Roblox ID ${escapeHtml(player.id)}</p>
          <h1>${escapeHtml(player.name)}</h1>
          ${player.displayName && normalized(player.displayName) !== normalized(player.name) ? `<p class="profile-display-name">${escapeHtml(player.displayName)}</p>` : ""}
          <div class="profile-aliases">${aliases.length ? aliases.map((alias) => badge(alias)).join("") : '<span>No additional usernames recorded</span>'}</div>
        </div>
        <div class="profile-hero-actions">
          <div class="profile-rating"><span>Current Elo</span><strong>${player.rating}</strong><small>#${player.eloRank || "—"} · ${escapeHtml(player.ratingStatus)}</small></div>
          ${exportActionsMarkup("player", "player record")}
        </div>
      </header>
      <section class="profile-stat-grid">
        ${statTile("Tournament wins", player.wins, averageWinStrength === null ? "" : `Avg strength ${averageWinStrength} · best ${strongestWin}`)}
        ${statTile("Finals", player.finals, `${player.finalWins}–${player.finalLosses}`)}
        ${statTile("Match record", `${player.matchWins}–${player.matchLosses}`, `${fixed(player.matchWinRate)}% win rate`)}
        ${statTile("Entries", player.entries)}
        ${statTile("Tourney win streak", player.bestStreak)}
        ${statTile("Peak Elo", player.peakRating)}
      </section>
      <section class="archive-panel profile-section player-form-panel">
        <header class="archive-panel-heading">
          <div><p class="archive-kicker">Player form</p><h2>Elo, results, and activity</h2></div>
          <span class="profile-timeline-note">Rolling form uses the latest 5 brackets</span>
        </header>
        ${playerFormChartMarkup(player)}
      </section>
      <section class="archive-panel profile-section">
        <header class="archive-panel-heading">
          <div><p class="archive-kicker">Player matching</p><h2>Similar players</h2></div>
          <span class="profile-timeline-note">Elo, results, format, and activity</span>
        </header>
        ${similarPlayersMarkup(player)}
      </section>
      <section class="archive-panel profile-section">
        <header class="archive-panel-heading"><div><p class="archive-kicker">Career splits</p><h2>Performance by era and format</h2></div></header>
        <div class="archive-table-wrap">
          <table class="archive-table profile-split-table">
            <thead><tr><th>Split</th><th>Entries</th><th>Wins</th><th>Finals</th><th>Top 4</th><th>Match record</th><th>Match win %</th></tr></thead>
            <tbody>
              ${splitRow("Career", overallStats(player))}
              ${splitRow("TBC1", tbc1)}
              ${splitRow("TBC2", player.tbc2.overall)}
              ${splitRow("1v1", player.oneVOne)}
              ${splitRow("2v2 + 3v3", player.grouped)}
            </tbody>
          </table>
        </div>
      </section>
      <section class="archive-panel profile-section">
        <header class="archive-panel-heading"><div><p class="archive-kicker">Results timeline</p><h2>Wins and finals over time</h2></div><span class="profile-timeline-note">Latest year first</span></header>
        ${timelineMarkup(player)}
      </section>
      <section class="archive-panel profile-section">
        <header class="archive-panel-heading"><div><p class="archive-kicker">Tournament history</p><h2>${numberFormat.format(player.appearances.length)} bracket entries</h2></div></header>
        <div class="profile-appearances">
          ${player.appearances.map((appearance) => `
            <article class="profile-appearance">
              <time>${escapeHtml(formatDate(appearance.date))}</time>
              <span class="placement placement-${appearance.result.toLowerCase().replace(/\s+/g, "-")}">${escapeHtml(appearance.result)}</span>
              <div>
                <a href="#/event/${encodeURIComponent(appearance.eventId)}">${escapeHtml(appearance.eventTitle)}</a>
                <p>${escapeHtml(appearance.label)} · <a href="${escapeHtml(appearance.url)}" target="_blank" rel="noopener">${escapeHtml(appearance.title)}</a>${appearance.strength ? `<span class="appearance-strength">Strength ${appearance.strength.score} · ${escapeHtml(appearance.strength.label)}</span>` : ""}</p>
                ${appearance.teamName ? `<small>${escapeHtml(appearance.teamName)}</small>` : ""}
              </div>
            </article>
          `).join("")}
        </div>
      </section>
    `;
    void hydrateAvatars(elements.playerProfile);
  }

  function renderEventProfile(eventId) {
    if (!state.data) return;
    const event = state.data.events.find((candidate) => String(candidate.id) === String(eventId));
    if (!event) {
      elements.eventProfile.innerHTML = '<div class="archive-no-results">Event not found.</div>';
      return;
    }
    const entrantCount = event.brackets.reduce((sum, bracket) => sum + bracket.entrants, 0);
    const matchCount = event.brackets.reduce((sum, bracket) => sum + bracket.matches, 0);
    const eventUpset = event.brackets
      .map((bracket) => ({ bracket, upset: bracket.biggestUpset }))
      .filter((item) => item.upset)
      .sort((left, right) => right.upset.seedGap - left.upset.seedGap)[0] || null;
    elements.eventProfile.innerHTML = `
      <header class="event-profile-hero">
        <div>
          <p class="archive-kicker">${escapeHtml(formatDateSpan(event))} · ${escapeHtml(eraLabel(event.tbcVersion))}</p>
          <h1>${escapeHtml(event.title)}</h1>
          <div class="archive-badges">${eventBracketStrengthBadges(event)}</div>
        </div>
        <div class="event-profile-actions">
          <div class="event-profile-totals">
            <div><strong>${event.brackets.length}</strong><span>Brackets</span></div>
            <div><strong>${entrantCount}</strong><span>Entries</span></div>
            <div><strong>${matchCount}</strong><span>Matches</span></div>
          </div>
          ${exportActionsMarkup("event", "tournament record")}
        </div>
      </header>
      ${eventUpset ? `<section class="event-upset-summary">
        <span>Largest seed upset</span>
        <div>${winnerMarkup(eventUpset.upset.winner)} <i>over</i> ${winnerMarkup(eventUpset.upset.loser)}</div>
        <small>${escapeHtml(eventUpset.bracket.label)} · seed ${eventUpset.upset.winnerSeed} beat seed ${eventUpset.upset.loserSeed}</small>
      </section>` : ""}
      <section class="event-bracket-list">
        ${event.brackets.map((bracket) => `
          <article class="event-bracket-row">
            <header>
              <div>
                <div class="archive-badges">${badge(bracket.label)}${badge(bracket.type || "Tournament", "subtle")}${strengthBadge(bracket.strength)}</div>
                <h2>${escapeHtml(bracket.title)}</h2>
                <p>${escapeHtml(formatDate(bracket.date))} · ${escapeHtml(bracket.teamSize)} · ${bracket.entrants} entries · ${bracket.matches} matches</p>
              </div>
              <a class="archive-command-link" href="${escapeHtml(bracket.url)}" target="_blank" rel="noopener">Open bracket</a>
            </header>
            <div class="bracket-winner-band">
              <span>Winner${bracket.winners.length === 1 ? "" : "s"}</span>
              <div>${bracket.winners.length ? bracket.winners.map(winnerMarkup).join('<span class="winner-separator">·</span>') : '<span class="archive-unresolved">No winner recorded</span>'}</div>
            </div>
            <div class="bracket-detail-grid">
              <div><span>Finalists</span><p>${bracket.finalists?.length ? bracket.finalists.map(winnerMarkup).join('<i>vs</i>') : "No elimination final recorded"}</p></div>
              <div><span>Biggest seed upset</span><p>${bracket.biggestUpset ? `${winnerMarkup(bracket.biggestUpset.winner)} <i>over</i> ${winnerMarkup(bracket.biggestUpset.loser)} <small>(${bracket.biggestUpset.winnerSeed} over ${bracket.biggestUpset.loserSeed})</small>` : "No seed upset recorded"}</p></div>
            </div>
            ${bracket.strength ? `<div class="tournament-strength-detail">
              <span><strong>${bracket.strength.score}</strong><small>${escapeHtml(bracket.strength.label)} field</small></span>
              <span><strong>${bracket.strength.averageElo || "—"}</strong><small>Average Elo</small></span>
              <span><strong>${bracket.strength.topQuarterElo || "—"}</strong><small>Top-quarter Elo</small></span>
              <span><strong>${bracket.strength.fieldSize}</strong><small>Field size</small></span>
              <span><strong>${bracket.strength.ratedEntries}/${bracket.strength.fieldSize}</strong><small>Rated entries</small></span>
            </div>` : ""}
          </article>
        `).join("")}
      </section>
    `;
    void hydrateAvatars(elements.eventProfile);
  }

  function playerFromCompareInput(value) {
    const needle = normalized(value);
    if (!needle || !state.data) return null;
    return state.data.players.find((player) => String(player.id) === needle
      || [player.name, player.displayName, ...(player.aliases || [])].some((name) => normalized(name) === needle)) || null;
  }

  function compareInputs() {
    return [...elements.comparePlayerFields.querySelectorAll(".compare-player-input")];
  }

  function refreshCompareFields() {
    const fields = [...elements.comparePlayerFields.querySelectorAll(".compare-player-field")];
    fields.forEach((field, index) => {
      field.querySelector("label").textContent = `Player ${index + 1}`;
      field.querySelector(".compare-remove-player").hidden = fields.length <= 2;
    });
    elements.compareAddPlayerButton.disabled = fields.length >= 8;
  }

  function addComparePlayerField(value = "") {
    if (compareInputs().length >= 8) return null;
    state.compareFieldSerial += 1;
    const inputId = `comparePlayer${state.compareFieldSerial}`;
    const suggestionsId = `${inputId}Suggestions`;
    const field = document.createElement("div");
    field.className = "compare-player-field";
    field.innerHTML = `
      <div class="compare-field-heading">
        <label for="${inputId}">Player</label>
        <button class="compare-remove-player" type="button" title="Remove player" aria-label="Remove player">&times;</button>
      </div>
      <input class="compare-player-input" id="${inputId}" type="search" placeholder="Search current or old username" autocomplete="off" aria-autocomplete="list" aria-controls="${suggestionsId}" aria-expanded="false">
      <div class="compare-player-suggestions" id="${suggestionsId}" role="listbox" hidden></div>
    `;
    elements.comparePlayerFields.append(field);
    const input = field.querySelector(".compare-player-input");
    input.value = value;
    setupCompareInput(input);
    field.querySelector(".compare-remove-player").addEventListener("click", () => {
      if (compareInputs().length <= 2) return;
      field.remove();
      refreshCompareFields();
    });
    refreshCompareFields();
    return input;
  }

  function setCompareFieldCount(count) {
    const target = Math.max(2, Math.min(8, Number(count) || 2));
    while (compareInputs().length < target) addComparePlayerField();
    while (compareInputs().length > target) {
      elements.comparePlayerFields.lastElementChild?.remove();
    }
    refreshCompareFields();
  }

  function compareAutocompleteConfig(input) {
    return { list: input.closest(".compare-player-field").querySelector(".compare-player-suggestions") };
  }

  function compareSuggestionPlayers(value) {
    const needle = normalized(value);
    if (!needle) return state.compareRankedPlayers;
    return state.compareRankedPlayers
      .filter((player) => String(player.id).includes(needle)
        || [player.name, player.displayName, ...(player.aliases || [])]
          .some((name) => normalized(name).includes(needle)));
  }

  function hideCompareSuggestions(input) {
    const { list } = compareAutocompleteConfig(input);
    list.hidden = true;
    list.dataset.activeIndex = "-1";
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function setActiveCompareSuggestion(input, index) {
    const { list } = compareAutocompleteConfig(input);
    let options = [...list.querySelectorAll("[data-compare-player-id]")];
    const visibleCount = Number(list.dataset.visibleCount || 0);
    const totalCount = Number(list.dataset.totalCount || 0);
    if (index >= options.length && visibleCount < totalCount) {
      appendCompareSuggestionBatch(input);
      options = [...list.querySelectorAll("[data-compare-player-id]")];
    }
    if (!options.length) return;
    const nextIndex = ((index % options.length) + options.length) % options.length;
    options.forEach((option, optionIndex) => {
      const active = optionIndex === nextIndex;
      option.classList.toggle("active", active);
      option.setAttribute("aria-selected", String(active));
    });
    list.dataset.activeIndex = String(nextIndex);
    input.setAttribute("aria-activedescendant", options[nextIndex].id);
    options[nextIndex].scrollIntoView({ block: "nearest" });
  }

  function selectCompareSuggestion(input, playerId) {
    const player = state.data.players.find((candidate) => String(candidate.id) === String(playerId));
    if (!player) return;
    input.value = player.name;
    hideCompareSuggestions(input);
    input.focus();
  }

  function compareSuggestionMarkup(input, players, startIndex) {
    return players.map((player, offset) => {
      const index = startIndex + offset;
      return `
        <button id="${input.id}-option-${index}" type="button" role="option" aria-selected="false" data-compare-player-id="${escapeHtml(player.id)}">
          ${avatarMarkup(player, "tiny")}
          <span><strong>${escapeHtml(player.name)}</strong><small>#${state.compareWinRanks.get(String(player.id)) || "—"} &middot; &#127942; ${player.wins} win${player.wins === 1 ? "" : "s"} &middot; ${player.matchWins} match wins</small></span>
        </button>
      `;
    }).join("");
  }

  function appendCompareSuggestionBatch(input, reset = false) {
    const { list } = compareAutocompleteConfig(input);
    const players = compareSuggestionMatches.get(list) || [];
    if (reset) {
      list.innerHTML = "";
      list.dataset.visibleCount = "0";
      list.scrollTop = 0;
    }
    const start = Number(list.dataset.visibleCount || 0);
    const end = Math.min(players.length, start + COMPARE_SUGGESTION_BATCH);
    if (!players.length) {
      if (reset) list.innerHTML = '<p>No matching players.</p>';
      return;
    }
    if (start >= end) return;
    list.insertAdjacentHTML("beforeend", compareSuggestionMarkup(input, players.slice(start, end), start));
    list.dataset.visibleCount = String(end);
    list.dataset.totalCount = String(players.length);
    void hydrateAvatars(list);
  }

  function renderCompareSuggestions(input) {
    if (!state.data) return;
    const { list } = compareAutocompleteConfig(input);
    const players = compareSuggestionPlayers(input.value);
    compareSuggestionMatches.set(list, players);
    list.dataset.totalCount = String(players.length);
    appendCompareSuggestionBatch(input, true);
    list.hidden = false;
    list.dataset.activeIndex = "-1";
    input.setAttribute("aria-expanded", "true");
    void hydrateAvatars(list);
  }

  function setupCompareInput(input) {
    const { list } = compareAutocompleteConfig(input);
    input.addEventListener("focus", () => renderCompareSuggestions(input));
    input.addEventListener("input", () => renderCompareSuggestions(input));
    input.addEventListener("keydown", (event) => {
      const options = [...list.querySelectorAll("[data-compare-player-id]")];
      const activeIndex = Number(list.dataset.activeIndex || -1);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (list.hidden) renderCompareSuggestions(input);
        const optionCount = list.querySelectorAll("[data-compare-player-id]").length;
        const nextIndex = activeIndex < 0
          ? (event.key === "ArrowDown" ? 0 : optionCount - 1)
          : activeIndex + (event.key === "ArrowDown" ? 1 : -1);
        setActiveCompareSuggestion(input, nextIndex);
        return;
      }
      if (event.key === "Escape") {
        hideCompareSuggestions(input);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        if (!list.hidden && activeIndex >= 0 && options[activeIndex]) {
          selectCompareSuggestion(input, options[activeIndex].dataset.comparePlayerId);
          return;
        }
        runComparison();
      }
    });
    input.addEventListener("blur", () => window.setTimeout(() => hideCompareSuggestions(input), 120));
    list.addEventListener("mousedown", (event) => {
      const option = event.target.closest("[data-compare-player-id]");
      if (!option) return;
      event.preventDefault();
      selectCompareSuggestion(input, option.dataset.comparePlayerId);
    });
    list.addEventListener("scroll", () => {
      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 48) {
        appendCompareSuggestionBatch(input);
      }
    });
  }

  function formatMatchRate(stats) {
    const wins = finiteNumber(stats?.match?.wins);
    const losses = finiteNumber(stats?.match?.losses);
    return wins + losses ? wins / (wins + losses) : 0;
  }

  function compareFormatQuality(left, right) {
    const leftPlayed = finiteNumber(left?.played);
    const rightPlayed = finiteNumber(right?.played);
    const dimensions = [
      [finiteNumber(left?.wins), finiteNumber(right?.wins)],
      [leftPlayed ? finiteNumber(left?.wins) / leftPlayed : 0, rightPlayed ? finiteNumber(right?.wins) / rightPlayed : 0],
      [finiteNumber(left?.finals), finiteNumber(right?.finals)],
      [formatMatchRate(left), formatMatchRate(right)],
      [-leftPlayed, -rightPlayed],
    ];
    for (const [leftValue, rightValue] of dimensions) {
      if (leftValue !== rightValue) return leftValue > rightValue ? 1 : -1;
    }
    return 0;
  }

  function compareHeadToHead(left, right) {
    const leftKey = `u:${left.id}`;
    const rightKey = `u:${right.id}`;
    const [first, second] = [leftKey, rightKey].sort();
    const record = state.data.headToHead?.[`${first}|${second}`];
    if (!record) return { leftWins: 0, rightWins: 0, matches: 0 };
    const leftIsFirst = leftKey === first;
    return {
      leftWins: leftIsFirst ? record.aWins : record.bWins,
      rightWins: leftIsFirst ? record.bWins : record.aWins,
      matches: record.matches || 0,
    };
  }

  function compareMeetingHistory(left, right) {
    const insights = root.TbcArchiveInsights;
    const meetings = insights?.headToHeadMeetings
      ? insights.headToHeadMeetings(state.headToHeadEvents, left.id, right.id)
      : [];
    return meetings.map((meeting) => {
      const tournament = state.tournamentsByUrl.get(String(meeting.url || ""));
      const winner = String(meeting.winnerId) === String(left.id) ? left : right;
      const loser = winner === left ? right : left;
      return {
        ...meeting,
        title: tournament?.title || tournament?.eventTitle || tournament?.label || "Challonge bracket",
        date: meeting.date || tournament?.date || "",
        winner,
        loser,
      };
    });
  }

  function formatRecord(stats) {
    const games = (stats?.match?.wins || 0) + (stats?.match?.losses || 0);
    const matchRate = games ? Math.round(((stats.match.wins || 0) / games) * 1000) / 10 : 0;
    return `${stats?.played || 0} entered · ${stats?.wins || 0} won · ${stats?.finals || 0} finals · ${games ? `${matchRate}% match WR` : "no scored matches"}`;
  }

  function compareNumbers(left, right) {
    return Math.sign(finiteNumber(left) - finiteNumber(right));
  }

  function compareFinalRecords(left, right) {
    return compareNumbers(left.finals, right.finals)
      || compareNumbers(left.finalWins, right.finalWins)
      || compareNumbers(right.finalLosses, left.finalLosses);
  }

  function compareMatchRecords(left, right) {
    return compareNumbers(left.matchWins, right.matchWins)
      || compareNumbers(left.matchWinRate, right.matchWinRate)
      || compareNumbers(right.matchLosses, left.matchLosses);
  }

  function bestComparisonIndexes(players, compare) {
    if (!players.length) return new Set();
    let best = 0;
    let winners = [0];
    for (let index = 1; index < players.length; index += 1) {
      const result = compare(players[index], players[best]);
      if (result > 0) {
        best = index;
        winners = [index];
      } else if (result === 0) {
        winners.push(index);
      }
    }
    return winners.length === players.length ? new Set() : new Set(winners);
  }

  function compareTableRow(label, players, valueFor, compare) {
    const winners = bestComparisonIndexes(players, compare);
    return `<tr><th>${escapeHtml(label)}</th>${players.map((player, index) =>
      `<td class="${winners.has(index) ? "winner" : ""}">${escapeHtml(valueFor(player))}</td>`).join("")}</tr>`;
  }

  function latestStats(player) {
    return player.last365?.overall || { played: 0, wins: 0, finals: 0, match: { wins: 0, losses: 0 } };
  }

  function compareHeadToHeadGrid(players) {
    const pairs = [];
    for (let leftIndex = 0; leftIndex < players.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < players.length; rightIndex += 1) {
        const left = players[leftIndex];
        const right = players[rightIndex];
        const record = compareHeadToHead(left, right);
        const meetings = compareMeetingHistory(left, right);
        pairs.push(`
          <div class="compare-head-to-head-pair">
            <strong>${record.matches ? `${escapeHtml(left.name)} ${record.leftWins} &ndash; ${record.rightWins} ${escapeHtml(right.name)}` : `${escapeHtml(left.name)} vs ${escapeHtml(right.name)}`}</strong>
            <small>${record.matches ? `${record.matches} completed match${record.matches === 1 ? "" : "es"}` : "No recorded 1v1 meetings"}</small>
            ${meetings.length ? `
              <div class="compare-meeting-list">
                ${meetings.map((meeting) => `
                  <a href="${escapeHtml(meeting.url)}" target="_blank" rel="noopener noreferrer">
                    <span><b>${escapeHtml(meeting.title)}</b><small>${escapeHtml(formatDate(meeting.date))} &middot; ${escapeHtml(meeting.winner.name)} defeated ${escapeHtml(meeting.loser.name)}</small></span>
                    <em>Open bracket</em>
                  </a>
                `).join("")}
              </div>
            ` : ""}
          </div>
        `);
      }
    }
    return `<section class="compare-head-to-head"><span>Recorded 1v1 head-to-head</span><div class="compare-head-to-head-grid">${pairs.join("")}</div></section>`;
  }

  function renderCompare(players) {
    state.comparePlayers = players;
    elements.compareResults.innerHTML = `
      <section class="compare-players-grid">
        ${players.map((player, index) => `
          <article class="compare-player-card">
            ${avatarMarkup(player, "hero")}
            <div class="compare-player-identity"><p class="archive-kicker">Player ${index + 1}</p><a href="#/player/${encodeURIComponent(player.id)}">${escapeHtml(player.name)}</a><span>${escapeHtml(player.ratingStatus)} &middot; Elo #${player.eloRank || "—"}</span></div>
            <div class="compare-player-rating"><strong>${player.rating}</strong><span>Current Elo</span></div>
          </article>
        `).join("")}
      </section>
      ${compareHeadToHeadGrid(players)}
      <section class="archive-panel compare-stat-table">
        <header class="archive-panel-heading"><div><p class="archive-kicker">Multi-player records</p><h2>Career, format, and current form</h2></div></header>
        <div class="compare-table-scroll">
          <table class="compare-multi-table">
            <thead><tr><th>Metric</th>${players.map((player) => `<th>${escapeHtml(player.name)}</th>`).join("")}</tr></thead>
            <tbody>
              ${compareTableRow("Current Elo", players, (player) => player.rating, (left, right) => compareNumbers(left.rating, right.rating))}
              ${compareTableRow("Peak Elo", players, (player) => player.peakRating, (left, right) => compareNumbers(left.peakRating, right.peakRating))}
              ${compareTableRow("Tournament wins", players, (player) => player.wins, (left, right) => compareNumbers(left.wins, right.wins))}
              ${compareTableRow("Finals", players, (player) => `${player.finals} (${player.finalWins}–${player.finalLosses})`, compareFinalRecords)}
              ${compareTableRow("Match record", players, (player) => `${player.matchWins}–${player.matchLosses} (${fixed(player.matchWinRate)}%)`, compareMatchRecords)}
              ${compareTableRow("1v1", players, (player) => formatRecord(player.oneVOne), (left, right) => compareFormatQuality(left.oneVOne, right.oneVOne))}
              ${compareTableRow("2v2 + 3v3", players, (player) => formatRecord(player.grouped), (left, right) => compareFormatQuality(left.grouped, right.grouped))}
              ${compareTableRow("TBC2", players, (player) => formatRecord(player.tbc2.overall), (left, right) => compareFormatQuality(left.tbc2.overall, right.tbc2.overall))}
              ${compareTableRow("Last 365 days", players, (player) => formatRecord(latestStats(player)), (left, right) => compareFormatQuality(latestStats(left), latestStats(right)))}
            </tbody>
          </table>
        </div>
      </section>
    `;
    void hydrateAvatars(elements.compareResults);
  }

  function compareIdsFromRoute(route) {
    const query = route.includes("?") ? new URLSearchParams(route.slice(route.indexOf("?") + 1)) : new URLSearchParams();
    const listed = String(query.get("players") || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    if (listed.length) return listed.slice(0, 8);
    return [query.get("a"), query.get("b")].filter(Boolean);
  }

  function applyCompareFromRoute(route) {
    const ids = compareIdsFromRoute(route);
    setCompareFieldCount(ids.length || 2);
    const inputs = compareInputs();
    const players = ids.map((id) =>
      state.data.players.find((player) => String(player.id) === String(id)));
    inputs.forEach((input, index) => {
      input.value = players[index]?.name || "";
    });
    const uniqueIds = new Set(players.filter(Boolean).map((player) => String(player.id)));
    if (players.length >= 2 && players.every(Boolean) && uniqueIds.size === players.length) {
      elements.compareStatus.textContent = "";
      renderCompare(players);
    } else {
      state.comparePlayers = [];
      elements.compareResults.innerHTML = "";
      elements.compareStatus.textContent = "Choose at least two different Roblox identities to compare their stored records.";
    }
  }

  function runComparison() {
    const players = compareInputs().map((input) => playerFromCompareInput(input.value));
    if (players.some((player) => !player)) {
      state.comparePlayers = [];
      elements.compareResults.innerHTML = "";
      elements.compareStatus.textContent = "Choose every name from the player database.";
      return;
    }
    if (new Set(players.map((player) => String(player.id))).size !== players.length) {
      state.comparePlayers = [];
      elements.compareResults.innerHTML = "";
      elements.compareStatus.textContent = "Choose different players in every field.";
      return;
    }
    const route = `/compare?players=${players.map((player) => encodeURIComponent(player.id)).join(",")}`;
    if (window.location.hash === `#${route}`) applyRoute(route);
    else window.location.hash = route;
  }

  function showPage(name) {
    elements.pages.forEach((page) => {
      page.hidden = page.dataset.archivePage !== name;
    });
    elements.workspace.hidden = false;
  }

  function isArchiveRoute(route) {
    return /^\/(?:home|events|players|compare|player\/|event\/)/.test(route);
  }

  function applyRoute(route) {
    state.route = route || "/home";
    if (route.startsWith("/player/")) {
      showPage("player");
      renderPlayerProfile(decodeURIComponent(route.slice("/player/".length).split("?")[0]));
    } else if (route.startsWith("/event/")) {
      showPage("event");
      renderEventProfile(decodeURIComponent(route.slice("/event/".length).split("?")[0]));
    } else if (route.startsWith("/events")) {
      showPage("events");
      renderEvents();
    } else if (route.startsWith("/compare")) {
      showPage("compare");
      applyCompareFromRoute(route);
    } else if (route.startsWith("/players")) {
      showPage("players");
      renderPlayers();
    } else {
      showPage("home");
      renderHome();
    }
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function renderGlobalSearch() {
    if (!state.data) return;
    const query = normalized(elements.globalSearch.value);
    if (query.length < 2) {
      elements.globalSearchResults.hidden = true;
      return;
    }
    const playerResults = state.data.players
      .filter((player) => [player.name, player.displayName, ...(player.aliases || [])].some((name) => normalized(name).includes(query)))
      .slice(0, 6);
    const eventResults = state.data.events
      .filter((event) => normalized(event.title).includes(query))
      .slice(0, 4);
    const rows = [
      ...playerResults.map((player) => `<a href="#/player/${encodeURIComponent(player.id)}">${avatarMarkup(player, "tiny")}<span><strong>${escapeHtml(player.name)}</strong><small>Player · ${player.wins} wins · ${player.rating} Elo</small></span></a>`),
      ...eventResults.map((event) => `<a href="#/event/${encodeURIComponent(event.id)}"><span class="search-event-icon" aria-hidden="true">&#9733;</span><span><strong>${escapeHtml(event.title)}</strong><small>Event · ${escapeHtml(formatDateSpan(event))}</small></span></a>`),
    ];
    elements.globalSearchResults.innerHTML = rows.length ? rows.join("") : '<p>No matching players or events.</p>';
    elements.globalSearchResults.hidden = false;
    void hydrateAvatars(elements.globalSearchResults);
  }

  async function initialize() {
    try {
      const [response, headToHeadResponse] = await Promise.all([
        fetch("./archive-data.json?v=archive-insights-1"),
        fetch("./head-to-head.json?v=compare-meetings-1").catch(() => null),
      ]);
      if (!response.ok) throw new Error(`Archive data returned ${response.status}`);
      state.data = await response.json();
      if (headToHeadResponse?.ok) {
        const headToHeadData = await headToHeadResponse.json();
        state.headToHeadEvents = Array.isArray(headToHeadData.events) ? headToHeadData.events : [];
      }
      state.tournamentsByUrl = new Map((state.data.tournaments || [])
        .map((tournament) => [String(tournament.url || ""), tournament]));
      populateYears();
      state.compareRankedPlayers = state.data.players
        .slice()
        .sort((left, right) =>
          finiteNumber(right.wins) - finiteNumber(left.wins)
          || finiteNumber(right.matchWins) - finiteNumber(left.matchWins)
          || finiteNumber(right.finals) - finiteNumber(left.finals)
          || finiteNumber(left.entries) - finiteNumber(right.entries)
          || left.name.localeCompare(right.name));
      state.compareWinRanks = new Map(state.compareRankedPlayers
        .map((player, index) => [String(player.id), index + 1]));
      renderHome();
      if (isArchiveRoute(state.route)) applyRoute(state.route);
    } catch (error) {
      elements.workspace.innerHTML = `<div class="archive-load-error"><h1>Archive unavailable</h1><p>${escapeHtml(error.message)}</p></div>`;
    }
  }

  for (const input of [elements.eventsSearch, elements.eventsYear, elements.eventsEra, elements.eventsTeamSize, elements.eventsSort]) {
    input.addEventListener("input", renderEvents);
    input.addEventListener("change", renderEvents);
  }
  for (const input of [elements.playersSearch, elements.playersEra, elements.playersTeamSize]) {
    input.addEventListener("input", () => {
      renderPlayers();
    });
    input.addEventListener("change", () => {
      renderPlayers();
    });
  }
  elements.playerSortControls.addEventListener("click", (event) => {
    const button = event.target.closest("[data-player-sort]");
    if (!button) return;
    selectPlayerSort(button.dataset.playerSort);
  });
  elements.playersTableHead.addEventListener("click", (event) => {
    const button = event.target.closest("[data-player-sort]");
    if (button) selectPlayerSort(button.dataset.playerSort);
  });
  elements.playersSortDirection.addEventListener("click", () => {
    state.playerSortDirection = state.playerSortDirection === "desc" ? "asc" : "desc";
    renderPlayers();
  });
  elements.playersTableWrap.addEventListener("scroll", () => {
    const table = elements.playersTableWrap;
    if (table.scrollTop + table.clientHeight >= table.scrollHeight - 180) {
      appendPlayerBatch();
    }
  });
  elements.compareRunButton.addEventListener("click", runComparison);
  elements.compareAddPlayerButton.addEventListener("click", () => {
    const input = addComparePlayerField();
    input?.focus();
  });
  elements.globalSearch.addEventListener("input", renderGlobalSearch);
  elements.globalSearch.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const first = elements.globalSearchResults.querySelector("a");
    if (first) {
      event.preventDefault();
      first.click();
      elements.globalSearch.blur();
    }
  });
  elements.globalSearchResults.addEventListener("click", () => {
    elements.globalSearchResults.hidden = true;
    elements.globalSearch.value = "";
  });
  document.addEventListener("click", (event) => {
    const exportButton = event.target.closest("[data-export-kind][data-export-format]");
    if (exportButton) {
      handleArchiveExport(exportButton.dataset.exportKind, exportButton.dataset.exportFormat);
      return;
    }
    if (!event.target.closest(".global-search")) elements.globalSearchResults.hidden = true;
  });

  root.TbcArchiveApp = {
    applyRoute,
    initialize,
    isArchiveRoute,
  };
  setCompareFieldCount(2);
  void initialize();
})(typeof globalThis !== "undefined" ? globalThis : window);
