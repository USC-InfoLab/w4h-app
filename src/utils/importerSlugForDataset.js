import { importerForDatasetName } from './importerDetect';

/**
 * Pick the importer Run import… preselects for a dataset: the one that last
 * loaded it (API `last_importer_slug`), else a word in the dataset name that an
 * importer declares in its contribution.yaml `keywords`, else the ADR-016
 * Fitbit / ICDE sample pairs.
 */
export function importerSlugForDataset(dataset, contributions) {
  if (!dataset || !contributions?.length) return null;
  // Only trust last_importer when tables exist (a successful load). An empty
  // row may still carry a stale slug from a cancelled or failed attempt.
  const last = dataset.last_importer_slug;
  if (
    last
    && Number(dataset.table_count ?? 0) > 0
    && contributions.some((c) => c.slug === last)
  ) {
    return last;
  }
  const byKeyword = importerForDatasetName(dataset, contributions);
  if (byKeyword) return byKeyword;
  const haystack = [dataset.name, dataset.id, dataset.description]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (haystack.includes('icde')) {
    return contributions.find((c) => c.slug.includes('icde'))?.slug || null;
  }
  if (haystack.includes('fitbit')) {
    return contributions.find((c) => c.slug.includes('fitbit'))?.slug || null;
  }
  return null;
}

/**
 * `fallback: false` leaves the choice empty instead of taking the first importer,
 * so an empty dataset starts on "Choose the importer for your files…".
 */
export function resolveRunSlug({ slug, datasetId, localRunTargets, catalogRunTargets, contributions, fallback = true }) {
  if (slug) return slug;
  const allTargets = [...(localRunTargets || []), ...(catalogRunTargets || [])];
  const dataset = allTargets.find((d) => d.id === datasetId) || null;
  return importerSlugForDataset(dataset, contributions) || (fallback ? contributions[0]?.slug || '' : '');
}

/**
 * When importing into an empty catalog row, suggest linking a sibling that already
 * has data for the same importer instead of re-ingesting.
 */
export function findLoadedLinkAlternative({
  targetDatasetId,
  importerSlug,
  localRunTargets,
  catalogRunTargets,
  contributions,
}) {
  if (!importerSlug || !targetDatasetId) return null;
  const all = [...(localRunTargets || []), ...(catalogRunTargets || [])];
  const target = all.find((d) => d.id === targetDatasetId);
  if (!target || Number(target.table_count ?? 0) > 0) return null;

  const matches = (d) =>
    !d.read_only
    && Number(d.table_count ?? 0) > 0
    && importerSlugForDataset(d, contributions) === importerSlug;

  for (const d of localRunTargets || []) {
    if (d.id === targetDatasetId || !matches(d)) continue;
    return { ...d, alreadyLinked: true };
  }
  for (const d of catalogRunTargets || []) {
    if (d.id === targetDatasetId || !matches(d)) continue;
    return { ...d, alreadyLinked: false };
  }
  return null;
}
