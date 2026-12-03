/**
 * Suggest the file importer for a set of dropped files, from what each importer
 * declares in its contribution.yaml `files` input (served as `file_input`):
 *
 * - `detect`: path hints. "folder/" matches a folder anywhere in the path;
 *   "name.csv" matches a file name exactly; "*_eda.csv" is a file-name glob.
 * - `detect_headers`: header sets, "Id,ActivityDate" = all of these columns.
 *
 * The app holds no device knowledge. The importer still checks the files itself
 * and refuses ones it does not recognize; this only picks the likely one.
 */

export function canonicalHeader(h) {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

export function pathMatchesHint(path, hint) {
  const p = normalizePath(path);
  const h = normalizePath(hint);
  if (!p || !h) return false;
  if (h.endsWith('/')) {
    const seg = h.replace(/\/+$/, '');
    return `/${p}`.includes(`/${seg}/`);
  }
  const base = p.split('/').pop();
  if (h.includes('*') || h.includes('?')) return globToRegExp(h).test(base);
  return base === h;
}

export function headersMatchSet(headers, set) {
  const have = new Set((headers || []).map(canonicalHeader));
  const need = String(set || '').split(',').map(canonicalHeader).filter(Boolean);
  return need.length > 0 && need.every((c) => have.has(c));
}

/**
 * Does one file look like this importer's input?
 * @param {{ path: string, headers?: string[] }} file
 */
export function fileMatchesImporter(file, fileInput) {
  if (!fileInput) return false;
  if ((fileInput.detect || []).some((h) => pathMatchesHint(file.path, h))) return true;
  if (file.headers?.length && (fileInput.detect_headers || []).some((s) => headersMatchSet(file.headers, s))) {
    return true;
  }
  return false;
}

/**
 * Score every importer against the files.
 * @param {{ path: string, headers?: string[] }[]} files
 * @param {{ slug: string, title?: string, file_input?: object }[]} contributions
 * @returns {{ best: object|null, ambiguous: object[], matches: { slug, title, count }[], total: number }}
 *   best — the one importer that matches the most files (null if none, or a tie);
 *   ambiguous — the tied importers when two or more match equally.
 */
export function suggestImporter(files, contributions) {
  const list = (files || []).filter((f) => f && f.path);
  const matches = [];
  for (const c of contributions || []) {
    if (!c?.file_input) continue;
    const count = list.filter((f) => fileMatchesImporter(f, c.file_input)).length;
    if (count > 0) matches.push({ slug: c.slug, title: c.title || c.slug, count });
  }
  matches.sort((a, b) => b.count - a.count);
  if (!matches.length) return { best: null, ambiguous: [], matches, total: list.length };
  const top = matches.filter((m) => m.count === matches[0].count);
  if (top.length > 1) return { best: null, ambiguous: top, matches, total: list.length };
  return { best: matches[0], ambiguous: [], matches, total: list.length };
}

/** Importer whose declared `keywords` appear in the dataset's name or description. */
export function importerForDatasetName(dataset, contributions) {
  const hay = ` ${[dataset?.name, dataset?.description].filter(Boolean).join(' ').toLowerCase()} `
    .replace(/[^a-z0-9]+/g, ' ');
  const hits = (contributions || []).filter((c) =>
    (c.file_input?.keywords || []).some((k) => {
      const word = String(k).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      return word && hay.includes(` ${word} `);
    })
  );
  return hits.length === 1 ? hits[0].slug : null;
}

/** First line of a CSV file, split into headers (reads at most 64 KB; nothing is uploaded). */
export async function readCsvHeaders(file) {
  const name = String(file?.name || '').toLowerCase();
  if (!name.endsWith('.csv') || typeof file?.slice !== 'function') return [];
  try {
    const head = await file.slice(0, 65536).text();
    const line = head.split(/\r?\n/, 1)[0] || '';
    const delim = [',', '\t', ';'].reduce((a, d) => (line.split(d).length > line.split(a).length ? d : a), ',');
    return line.split(delim).map((h) => h.trim().replace(/^"|"$/g, ''));
  } catch {
    return [];
  }
}
