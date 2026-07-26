(function exposeArchiveApp(root) {
  "use strict";

  const numberFormat = new Intl.NumberFormat("en-US");
  const dateFormat = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const PAGE_SIZE = 50;
  const state = {
    data: null,
    route: "/home",
    playerPage: 1,
    playerSort: "wins",
    playerSortDirection: "desc",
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
    playersPreviousPage: document.querySelector("#playersPreviousPage"),
    playersNextPage: document.querySelector("#playersNextPage"),
    playersPageStatus: document.querySelector("#playersPageStatus"),
    playerProfile: document.querySelector("#playerProfile"),
    eventProfile: document.querySelector("#eventProfile"),
    comparePlayerA: document.querySelector("#comparePlayerA"),
    comparePlayerB: document.querySelector("#comparePlayerB"),
    comparePlayerOptions: document.querySelector("#comparePlayerOptions"),
    compareSwapButton: document.querySelector("#compareSwapButton"),
    compareRunButton: document.querySelector("#compareRunButton"),
    compareStatus: document.querySelector("#compareStatus"),
    compareResults: document.querySelector("#compareResults"),
    globalSearch: document.querySelector("#globalSearch"),
    globalSearchResults: document.querySelector("#globalSearchResults"),
  };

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
      const url = await service.getAvatarUrl(avatar.dataset.avatarId);
      if (url) {
        const image = document.createElement("img");
        image.src = url;
        image.alt = "";
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";
        image.addEventListener("error", () => {
          const fallbackUrl = service.directHeadshotUrl(avatar.dataset.avatarId);
          if (image.src.includes("/api/avatar-image") && fallbackUrl && image.dataset.fallbackTried !== "true") {
            image.dataset.fallbackTried = "true";
            image.src = fallbackUrl;
            return;
          }
          image.remove();
        });
        avatar.prepend(image);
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

  function eventBracketBadges(event) {
    return event.brackets.map((bracket) => badge(bracket.label)).join("");
  }

  function strengthBadge(strength) {
    if (!strength || !Number.isFinite(Number(strength.score))) return "";
    return `<span class="archive-badge strength" title="Field strength uses average Elo, top-quarter depth, field size, format-specific ratings, and identity coverage">Strength ${escapeHtml(strength.score)} · ${escapeHtml(strength.label)}</span>`;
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
        <div class="archive-badges">${strengthBadge(event.strength)}${eventBracketBadges(event)}</div>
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
        finiteNumber(right.strength?.score) - finiteNumber(left.strength?.score)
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
          <div class="archive-badges">${strengthBadge(event.strength)}${eventBracketBadges(event)}</div>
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
      bestStreak: player.bestStreak,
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

  function renderPlayers() {
    if (!state.data) return;
    const filtered = filteredPlayers();
    const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    state.playerPage = Math.min(state.playerPage, pageCount);
    const offset = (state.playerPage - 1) * PAGE_SIZE;
    const visible = filtered.slice(offset, offset + PAGE_SIZE);
    elements.playersResultCount.textContent = `${numberFormat.format(filtered.length)} players`;
    elements.playersTableBody.innerHTML = visible.length ? visible.map(({ player, stats }, index) => `
      <tr>
        <td>${offset + index + 1}</td>
        <td>${playerLink(player)}</td>
        <td class="numeric-cell trophy-cell">${stats.wins ? `&#9733; ${stats.wins}` : "0"}</td>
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
    `).join("") : '<tr><td colspan="15" class="archive-no-results">No players match this search.</td></tr>';
    elements.playersPageStatus.textContent = `Page ${state.playerPage} of ${pageCount}`;
    elements.playersPreviousPage.disabled = state.playerPage <= 1;
    elements.playersNextPage.disabled = state.playerPage >= pageCount;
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
    const activeHeader = elements.playersTableHead.querySelector("th[aria-sort]");
    const headerCells = [...elements.playersTableHead.querySelectorAll("th")];
    const activeColumn = headerCells.indexOf(activeHeader);
    if (activeColumn >= 0) {
      elements.playersTableBody.querySelectorAll("tr").forEach((row) => {
        row.children[activeColumn]?.classList.add("active-sort-cell");
      });
    }
    const tableWrap = elements.playersTableBody.closest(".archive-player-table-wrap");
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
    void hydrateAvatars(elements.playersTableBody);
  }

  function selectPlayerSort(sort) {
    if (!sort) return;
    if (state.playerSort === sort) {
      state.playerSortDirection = state.playerSortDirection === "desc" ? "asc" : "desc";
    } else {
      state.playerSort = sort;
      state.playerSortDirection = "desc";
    }
    state.playerPage = 1;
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
        <div class="profile-rating"><span>Current Elo</span><strong>${player.rating}</strong><small>#${player.eloRank || "—"} · ${escapeHtml(player.ratingStatus)}</small></div>
      </header>
      <section class="profile-stat-grid">
        ${statTile("Tournament wins", player.wins, averageWinStrength === null ? "" : `Avg strength ${averageWinStrength} · best ${strongestWin}`)}
        ${statTile("Finals", player.finals, `${player.finalWins}–${player.finalLosses}`)}
        ${statTile("Match record", `${player.matchWins}–${player.matchLosses}`, `${fixed(player.matchWinRate)}% win rate`)}
        ${statTile("Entries", player.entries)}
        ${statTile("Best streak", player.bestStreak)}
        ${statTile("Peak Elo", player.peakRating)}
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
          <div class="archive-badges">${strengthBadge(event.strength)}${eventBracketBadges(event)}</div>
        </div>
        <div class="event-profile-totals">
          <div><strong>${event.brackets.length}</strong><span>Brackets</span></div>
          <div><strong>${entrantCount}</strong><span>Entries</span></div>
          <div><strong>${matchCount}</strong><span>Matches</span></div>
          <div class="event-strength-total"><strong>${event.strength?.score ?? "—"}</strong><span>${escapeHtml(event.strength?.label || "Strength")}</span></div>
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

  function formatRecord(stats) {
    const games = (stats?.match?.wins || 0) + (stats?.match?.losses || 0);
    const matchRate = games ? Math.round(((stats.match.wins || 0) / games) * 1000) / 10 : 0;
    return `${stats?.played || 0} entered · ${stats?.wins || 0} won · ${stats?.finals || 0} finals · ${games ? `${matchRate}% match WR` : "no scored matches"}`;
  }

  function compareValueRow(label, left, right, options = {}) {
    const leftValue = options.leftValue ?? left;
    const rightValue = options.rightValue ?? right;
    const compareLeft = Number(options.leftCompare ?? leftValue);
    const compareRight = Number(options.rightCompare ?? rightValue);
    const leftClass = Number.isFinite(compareLeft) && Number.isFinite(compareRight) && compareLeft > compareRight ? " winner" : "";
    const rightClass = Number.isFinite(compareLeft) && Number.isFinite(compareRight) && compareRight > compareLeft ? " winner" : "";
    return `<div class="compare-stat-row"><strong>${escapeHtml(label)}</strong><span class="compare-value-left${leftClass}">${escapeHtml(leftValue)}</span><span class="compare-value-right${rightClass}">${escapeHtml(rightValue)}</span></div>`;
  }

  function renderCompare(left, right) {
    const h2h = compareHeadToHead(left, right);
    const latestLeft = left.last365?.overall || { played: 0, wins: 0, finals: 0, match: { wins: 0, losses: 0 } };
    const latestRight = right.last365?.overall || { played: 0, wins: 0, finals: 0, match: { wins: 0, losses: 0 } };
    elements.compareResults.innerHTML = `
      <section class="compare-players-grid">
        <article class="compare-player-card">
          ${avatarMarkup(left, "hero")}
          <div><p class="archive-kicker">Player one</p><a href="#/player/${encodeURIComponent(left.id)}">${escapeHtml(left.name)}</a><span>${escapeHtml(left.ratingStatus)} · #${left.eloRank || "—"}</span></div>
          <strong>${left.rating}</strong><small>Current Elo</small>
        </article>
        <article class="compare-player-card right">
          <strong>${right.rating}</strong><small>Current Elo</small>
          <div><p class="archive-kicker">Player two</p><a href="#/player/${encodeURIComponent(right.id)}">${escapeHtml(right.name)}</a><span>${escapeHtml(right.ratingStatus)} · #${right.eloRank || "—"}</span></div>
          ${avatarMarkup(right, "hero")}
        </article>
      </section>
      <section class="compare-head-to-head">
        <span>Recorded 1v1 head-to-head</span>
        <strong>${h2h.matches ? `${left.name} ${h2h.leftWins} – ${h2h.rightWins} ${right.name}` : "No recorded 1v1 meetings"}</strong>
        <small>${h2h.matches ? `${h2h.matches} completed match${h2h.matches === 1 ? "" : "es"}` : "No direct record is being used."}</small>
      </section>
      <section class="archive-panel compare-stat-table">
        <header class="archive-panel-heading"><div><p class="archive-kicker">Side-by-side records</p><h2>Career, format, and current form</h2></div></header>
        <div class="compare-stat-head"><span>${escapeHtml(left.name)}</span><span>Metric</span><span>${escapeHtml(right.name)}</span></div>
        <div class="compare-stat-rows">
          ${compareValueRow("Current Elo", left.rating, right.rating)}
          ${compareValueRow("Peak Elo", left.peakRating, right.peakRating)}
          ${compareValueRow("Tournament wins", left.wins, right.wins)}
          ${compareValueRow("Finals", `${left.finals} (${left.finalWins}–${left.finalLosses})`, `${right.finals} (${right.finalWins}–${right.finalLosses})`, { leftCompare: left.finals, rightCompare: right.finals })}
          ${compareValueRow("Match record", `${left.matchWins}–${left.matchLosses} (${fixed(left.matchWinRate)}%)`, `${right.matchWins}–${right.matchLosses} (${fixed(right.matchWinRate)}%)`, { leftCompare: finiteNumber(left.matchWinRate), rightCompare: finiteNumber(right.matchWinRate) })}
          ${compareValueRow("1v1", formatRecord(left.oneVOne), formatRecord(right.oneVOne), { leftCompare: left.oneVOne.match.wins - left.oneVOne.match.losses, rightCompare: right.oneVOne.match.wins - right.oneVOne.match.losses })}
          ${compareValueRow("2v2 + 3v3", formatRecord(left.grouped), formatRecord(right.grouped), { leftCompare: left.grouped.match.wins - left.grouped.match.losses, rightCompare: right.grouped.match.wins - right.grouped.match.losses })}
          ${compareValueRow("TBC2", formatRecord(left.tbc2.overall), formatRecord(right.tbc2.overall), { leftCompare: left.tbc2.overall.wins, rightCompare: right.tbc2.overall.wins })}
          ${compareValueRow("Last 365 days", formatRecord(latestLeft), formatRecord(latestRight), { leftCompare: latestLeft.wins, rightCompare: latestRight.wins })}
        </div>
      </section>
    `;
    void hydrateAvatars(elements.compareResults);
  }

  function applyCompareFromRoute(route) {
    const query = route.includes("?") ? new URLSearchParams(route.slice(route.indexOf("?") + 1)) : new URLSearchParams();
    const left = state.data.players.find((player) => String(player.id) === query.get("a"));
    const right = state.data.players.find((player) => String(player.id) === query.get("b"));
    if (left) elements.comparePlayerA.value = left.name;
    if (right) elements.comparePlayerB.value = right.name;
    if (left && right) {
      elements.compareStatus.textContent = "";
      renderCompare(left, right);
    } else {
      elements.compareResults.innerHTML = "";
      elements.compareStatus.textContent = "Choose two Roblox identities to compare their stored records.";
    }
  }

  function runComparison() {
    const left = playerFromCompareInput(elements.comparePlayerA.value);
    const right = playerFromCompareInput(elements.comparePlayerB.value);
    if (!left || !right) {
      elements.compareResults.innerHTML = "";
      elements.compareStatus.textContent = "Choose two names from the player database.";
      return;
    }
    if (left.id === right.id) {
      elements.compareResults.innerHTML = "";
      elements.compareStatus.textContent = "Choose two different players.";
      return;
    }
    const route = `/compare?a=${encodeURIComponent(left.id)}&b=${encodeURIComponent(right.id)}`;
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
      const response = await fetch("./archive-data.json?v=archive-insights-1");
      if (!response.ok) throw new Error(`Archive data returned ${response.status}`);
      state.data = await response.json();
      populateYears();
      elements.comparePlayerOptions.innerHTML = state.data.players
        .slice()
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((player) => `<option value="${escapeHtml(player.name)}"></option>`)
        .join("");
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
      state.playerPage = 1;
      renderPlayers();
    });
    input.addEventListener("change", () => {
      state.playerPage = 1;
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
    state.playerPage = 1;
    renderPlayers();
  });
  elements.playersPreviousPage.addEventListener("click", () => {
    state.playerPage = Math.max(1, state.playerPage - 1);
    renderPlayers();
  });
  elements.playersNextPage.addEventListener("click", () => {
    state.playerPage += 1;
    renderPlayers();
  });
  elements.compareRunButton.addEventListener("click", runComparison);
  elements.compareSwapButton.addEventListener("click", () => {
    const current = elements.comparePlayerA.value;
    elements.comparePlayerA.value = elements.comparePlayerB.value;
    elements.comparePlayerB.value = current;
    if (elements.comparePlayerA.value && elements.comparePlayerB.value) runComparison();
  });
  for (const input of [elements.comparePlayerA, elements.comparePlayerB]) {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        runComparison();
      }
    });
  }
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
    if (!event.target.closest(".global-search")) elements.globalSearchResults.hidden = true;
  });

  root.TbcArchiveApp = {
    applyRoute,
    initialize,
    isArchiveRoute,
  };
  void initialize();
})(typeof globalThis !== "undefined" ? globalThis : window);
