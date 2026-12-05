/**
 * Built-in Analytics cards are app components, not catalog contributions.
 * Only Explore signals and Reports start on a project; the rest are + Add analysis.
 */
export const OPT_IN_BUILTIN_KEYS = new Set([
  'builtin:cohort-compare',
  'builtin:cohort-summary',
  'builtin:sql',
]);

export function isExplicitlyAddedBuiltin(item) {
  return Boolean(item?.added_at);
}

/** Drop opt-in built-ins the API still sends as defaults (stale process or old ADR). */
export function visibleProjectAnalyses(items) {
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!OPT_IN_BUILTIN_KEYS.has(item.key)) return true;
    return isExplicitlyAddedBuiltin(item);
  });
}

export function mergeOptInIntoAvailable(items, available) {
  const shown = new Set((available || []).map((a) => a.key));
  const extra = [];
  for (const item of items || []) {
    if (!OPT_IN_BUILTIN_KEYS.has(item.key) || isExplicitlyAddedBuiltin(item)) continue;
    if (shown.has(item.key)) continue;
    extra.push(item);
    shown.add(item.key);
  }
  return extra.length ? [...extra, ...(available || [])] : (available || []);
}
