(function exposeAvatarService(root, factory) {
  const api = factory(root);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TbcAvatarService = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createAvatarService(root) {
  const STORAGE_KEY = "tbc-roblox-avatar-cache-v4";
  const POSITIVE_TTL = 24 * 60 * 60 * 1000;
  const NEGATIVE_TTL = 5 * 60 * 1000;
  const memory = new Map();
  const pending = new Map();
  const queue = new Set();
  let flushTimer = null;
  let stored = null;

  function normalizeUserId(value) {
    const id = String(value || "").trim();
    return /^\d{1,20}$/.test(id) && id !== "0" ? id : "";
  }

  function apiUrl(pathname) {
    return root.TbcRuntime?.apiUrl?.(pathname) || pathname;
  }

  function isRobloxImageUrl(value) {
    try {
      const url = new URL(String(value || ""));
      const cdn = url.hostname === "rbxcdn.com" || url.hostname.endsWith(".rbxcdn.com");
      const directHeadshot = url.hostname === "www.roblox.com" && url.pathname === "/headshot-thumbnail/image";
      return url.protocol === "https:" && (cdn || directHeadshot);
    } catch {
      return false;
    }
  }

  function isLocalAvatarUrl(value) {
    try {
      const pageOrigin = root.location?.origin || "http://localhost";
      const url = new URL(String(value || ""), pageOrigin);
      const apiOrigin = new URL(apiUrl("/api/avatar-image"), pageOrigin).origin;
      return (url.origin === new URL(pageOrigin).origin || url.origin === apiOrigin)
        && url.pathname === "/api/avatar-image"
        && Boolean(normalizeUserId(url.searchParams.get("id")));
    } catch {
      return false;
    }
  }

  function isAvatarImageUrl(value) {
    return isRobloxImageUrl(value) || isLocalAvatarUrl(value);
  }

  function directHeadshotUrl(userId) {
    const id = normalizeUserId(userId);
    return id ? `https://www.roblox.com/headshot-thumbnail/image?userId=${id}&width=150&height=150&format=png` : null;
  }

  function readStored() {
    if (stored) return stored;
    try {
      stored = JSON.parse(root.localStorage?.getItem(STORAGE_KEY) || "{}") || {};
    } catch {
      stored = {};
    }
    return stored;
  }

  function persistStored() {
    try {
      root.localStorage?.setItem(STORAGE_KEY, JSON.stringify(readStored()));
    } catch {
      // Storage can be unavailable in privacy mode; memory caching still works.
    }
  }

  function cachedValue(id) {
    const now = Date.now();
    const inMemory = memory.get(id);
    if (inMemory && inMemory.expires > now) return { found: true, value: inMemory.value };
    if (inMemory) memory.delete(id);

    const saved = readStored()[id];
    if (saved?.expires > now && isAvatarImageUrl(saved.url)) {
      memory.set(id, { value: saved.url, expires: saved.expires });
      return { found: true, value: saved.url };
    }
    if (saved) {
      delete readStored()[id];
      persistStored();
    }
    return { found: false, value: null };
  }

  function setCachedValue(id, value) {
    const validUrl = isAvatarImageUrl(value) ? value : null;
    const expires = Date.now() + (validUrl ? POSITIVE_TTL : NEGATIVE_TTL);
    memory.set(id, { value: validUrl, expires });
    if (validUrl) {
      readStored()[id] = { url: validUrl, expires };
      persistStored();
    }
  }

  function endpoint(ids, source) {
    const joined = encodeURIComponent(ids.join(","));
    if (source === "local") return apiUrl(`/api/avatars?ids=${joined}`);
    if (source === "proxy") {
      return `https://thumbnails.roproxy.com/v1/users/avatar-headshot?userIds=${joined}&size=150x150&format=Png&isCircular=true`;
    }
    return `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${joined}&size=150x150&format=Png&isCircular=true`;
  }

  async function fetchFrom(url) {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeout = setTimeout(() => controller?.abort(), 8000);
    try {
      const response = await root.fetch(url, {
        headers: { accept: "application/json" },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!response.ok) throw new Error(`Avatar service returned ${response.status}`);
      const payload = await response.json();
      return Array.isArray(payload.data) ? payload.data : [];
    } finally {
      clearTimeout(timeout);
    }
  }

  async function fetchBatch(ids) {
    const hostedPage = ["http:", "https:"].includes(root.location?.protocol);
    const sources = hostedPage
      ? [endpoint(ids, "local"), endpoint(ids, "official"), endpoint(ids, "proxy")]
      : [endpoint(ids, "official"), endpoint(ids, "proxy")];
    let lastError = null;
    for (const source of sources) {
      try {
        let records = await fetchFrom(source);
        const waiting = records
          .filter((record) => String(record.state).toLowerCase() === "pending")
          .map((record) => normalizeUserId(record.targetId))
          .filter(Boolean);
        if (waiting.length) {
          await new Promise((resolve) => setTimeout(resolve, 700));
          const refreshedSource = new URL(source, root.location?.origin || "http://localhost").pathname === "/api/avatars"
            ? "local"
            : source.includes("roproxy.com") ? "proxy" : "official";
          const refreshed = await fetchFrom(endpoint(waiting, refreshedSource));
          const refreshedById = new Map(refreshed.map((record) => [String(record.targetId), record]));
          records = records.map((record) => refreshedById.get(String(record.targetId)) || record);
        }
        return records;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("Avatar service unavailable");
  }

  function finish(id, value) {
    const resolved = isAvatarImageUrl(value) ? value : directHeadshotUrl(id);
    setCachedValue(id, resolved);
    pending.get(id)?.resolve(resolved);
    pending.delete(id);
  }

  function avatarCandidates(userId, preferred) {
    const id = normalizeUserId(userId);
    if (!id) return [];
    const hostedPage = ["http:", "https:"].includes(root.location?.protocol);
    return [...new Set([
      isAvatarImageUrl(preferred) ? preferred : null,
      hostedPage ? apiUrl(`/api/avatar-image?id=${id}`) : null,
      directHeadshotUrl(id),
    ].filter(Boolean))];
  }

  async function flushQueue() {
    flushTimer = null;
    const ids = [...queue];
    queue.clear();
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      try {
        const records = await fetchBatch(batch);
        const urls = new Map(records.map((record) => [
          String(record.targetId),
          String(record.state).toLowerCase() === "completed" && isAvatarImageUrl(record.imageUrl) ? record.imageUrl : null,
        ]));
        batch.forEach((id) => finish(id, urls.get(id) || null));
      } catch {
        batch.forEach((id) => finish(id, null));
      }
    }
  }

  function getAvatarUrl(userId) {
    const id = normalizeUserId(userId);
    if (!id || typeof root.fetch !== "function") return Promise.resolve(null);
    const cached = cachedValue(id);
    if (cached.found) return Promise.resolve(cached.value);
    if (pending.has(id)) return pending.get(id).promise;

    let resolveRequest;
    const promise = new Promise((resolve) => { resolveRequest = resolve; });
    pending.set(id, { promise, resolve: resolveRequest });
    queue.add(id);
    if (!flushTimer) flushTimer = setTimeout(flushQueue, 16);
    return promise;
  }

  function invalidate(userId) {
    const id = normalizeUserId(userId);
    if (!id) return;
    memory.delete(id);
    if (readStored()[id]) {
      delete readStored()[id];
      persistStored();
    }
  }

  function resetForTests() {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    queue.clear();
    pending.clear();
    memory.clear();
    stored = {};
  }

  return {
    getAvatarUrl,
    avatarCandidates,
    directHeadshotUrl,
    invalidate,
    isAvatarImageUrl,
    isRobloxImageUrl,
    normalizeUserId,
    resetForTests,
  };
});
