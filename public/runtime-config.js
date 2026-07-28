(function configureRuntime(root) {
  const RENDER_API_BASE = "https://tbc-tournament-predictor.onrender.com";
  const hostname = String(root.location?.hostname || "").toLowerCase();
  const apiBase = hostname.endsWith(".github.io") ? RENDER_API_BASE : "";

  root.TbcRuntime = Object.freeze({
    apiBase,
    apiUrl(pathname) {
      const path = String(pathname || "");
      const normalized = path.startsWith("/") ? path : `/${path}`;
      return `${apiBase}${normalized}`;
    },
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
