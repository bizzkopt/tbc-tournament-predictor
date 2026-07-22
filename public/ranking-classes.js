(function exposeRankingClasses(root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.TbcRankingClasses = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createRankingClasses() {
  const bands = Object.freeze([
    Object.freeze({ label: "SS", minimum: 2600 }),
    Object.freeze({ label: "S", minimum: 2400 }),
    Object.freeze({ label: "A", minimum: 2200 }),
    Object.freeze({ label: "B", minimum: 2000 }),
    Object.freeze({ label: "C", minimum: 1800 }),
    Object.freeze({ label: "D", minimum: 1600 }),
    Object.freeze({ label: "E", minimum: 1400 }),
    Object.freeze({ label: "F", minimum: Number.NEGATIVE_INFINITY }),
  ]);

  function classForRating(rating, status = "") {
    if (String(status).toLowerCase() === "unrated") return "F";
    const points = Number(rating);
    if (!Number.isFinite(points)) return "F";
    return bands.find((band) => points >= band.minimum)?.label || "F";
  }

  function bandForClass(label) {
    return bands.find((band) => band.label === String(label || "").toUpperCase()) || null;
  }

  return Object.freeze({ bands, classForRating, bandForClass });
});
