(function initAnalysisCore(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TbcAnalysisCore = api;
}(typeof globalThis !== "undefined" ? globalThis : this, () => {
  function clamp(value, minimum = 0, maximum = 1) {
    return Math.min(maximum, Math.max(minimum, Number(value) || 0));
  }

  function confidenceLabel(score) {
    if (score >= 75) return "High";
    if (score >= 50) return "Medium";
    return "Low";
  }

  function confidenceFromEvidence({
    known = 0,
    expected = 0,
    ratedMatches = 0,
    uncertainty = 1,
    inactivityDays = 730,
    probability = 0.5,
  } = {}) {
    const coverage = expected > 0 ? clamp(known / expected) : 0;
    const evidence = 1 - Math.exp(-Math.max(0, ratedMatches) / 18);
    const certainty = clamp(1 - (Math.max(0.12, uncertainty) - 0.12) / 0.78, 0.08, 1);
    const activity = inactivityDays <= 180
      ? 1
      : clamp(1 - (inactivityDays - 180) / 1460, 0.28, 1);
    const decisiveness = clamp(Math.abs(probability - 0.5) / 0.24);
    let score = 100 * (
      coverage * 0.34
      + evidence * 0.26
      + certainty * 0.20
      + activity * 0.12
      + decisiveness * 0.08
    );

    if (coverage < 1) score = Math.min(score, 69);
    if (coverage < 0.6) score = Math.min(score, 44);
    if (ratedMatches < 3) score = Math.min(score, 49);
    else if (ratedMatches < 8) score = Math.min(score, 64);
    if (inactivityDays > 1095) score = Math.min(score, 69);
    score = Math.round(clamp(score, 0, 100));

    const reasons = [];
    if (coverage < 1) reasons.push(`${known}/${expected} identities resolved`);
    if (ratedMatches < 8) reasons.push("limited rated match evidence");
    if (uncertainty >= 0.55) reasons.push("high rating uncertainty");
    if (inactivityDays > 365) reasons.push("inactivity weakens current-form confidence");
    if (Math.abs(probability - 0.5) < 0.055) reasons.push("the matchup is close");
    if (!reasons.length) reasons.push("resolved identities with established recent evidence");

    return {
      score,
      label: confidenceLabel(score),
      coverage,
      ratedMatches,
      uncertainty,
      inactivityDays,
      reasons,
    };
  }

  const CALIBRATION_BANDS = Object.freeze([
    { key: "close", label: "50-59% favorite", minimum: 0.5, maximum: 0.6 },
    { key: "clear", label: "60-74% favorite", minimum: 0.6, maximum: 0.75 },
    { key: "strong", label: "75-100% favorite", minimum: 0.75, maximum: 1.001 },
  ]);

  function summarizeBand(records, band) {
    const included = records.filter((record) => {
      const favoriteChance = Math.max(record.probability, 1 - record.probability);
      return favoriteChance >= band.minimum && favoriteChance < band.maximum;
    });
    const correct = included.filter((record) => record.correct).length;
    const expectedCorrect = included.reduce((sum, record) => sum + Math.max(record.probability, 1 - record.probability), 0);
    return {
      ...band,
      matches: included.length,
      correct,
      observedAccuracy: included.length ? correct / included.length : 0,
      expectedAccuracy: included.length ? expectedCorrect / included.length : 0,
      upsets: included.length - correct,
    };
  }

  function backtest(records = []) {
    const valid = records.filter((record) => (
      Number.isFinite(record.probability)
      && record.probability >= 0
      && record.probability <= 1
      && (record.actual === 0 || record.actual === 1)
    )).map((record) => {
      const predicted = record.probability >= 0.5 ? 1 : 0;
      return {
        ...record,
        predicted,
        correct: predicted === record.actual,
        upset: predicted !== record.actual,
        actualWinnerChance: record.actual ? record.probability : 1 - record.probability,
      };
    });
    const total = valid.length;
    const correct = valid.filter((record) => record.correct).length;
    const upsets = total - correct;
    const expectedUpsets = valid.reduce((sum, record) => sum + Math.min(record.probability, 1 - record.probability), 0);
    const brier = total
      ? valid.reduce((sum, record) => sum + (record.probability - record.actual) ** 2, 0) / total
      : 0;
    const confidenceTotal = valid.reduce((sum, record) => sum + (Number(record.confidenceScore) || 0), 0);

    return {
      records: valid,
      total,
      correct,
      accuracy: total ? correct / total : 0,
      upsets,
      upsetRate: total ? upsets / total : 0,
      expectedUpsets,
      expectedUpsetRate: total ? expectedUpsets / total : 0,
      upsetCalibrationGap: total ? (upsets - expectedUpsets) / total : 0,
      brier,
      averageConfidence: total ? confidenceTotal / total : 0,
      bands: CALIBRATION_BANDS.map((band) => summarizeBand(valid, band)),
    };
  }

  return {
    CALIBRATION_BANDS,
    backtest,
    clamp,
    confidenceFromEvidence,
    confidenceLabel,
  };
}));
