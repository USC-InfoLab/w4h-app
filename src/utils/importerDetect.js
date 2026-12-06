/**
 * Suggest the file importer for a set of dropped files, from what each importer
 * declares in its contribution.yaml `files` input (served as `file_input`):
 *
 * - `detect`: path hints. "folder/" matches a folder anywhere in the path;
 *   "name.csv" matches a file name exactly; "*_eda.csv" is a file-name glob.
 * - `detect_headers`: header sets, "Id,ActivityDate" = all of these columns.
 * - `keywords`: tokens in the file path (folder or name), as well as the
 *   dataset name (see importerForDatasetName).
 *
 * What this install *can* load is still each importer's contribution.yaml.
 * Known vendor names for files with no importer live in knownWearables.js.
 *
 * The importer still checks the files itself and refuses ones it does not
 * recognize; this only picks the likely one.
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

/** True when a keyword from contribution.yaml appears as a path token. */
export function pathHasKeyword(path, keywords) {
  const padded = `/${normalizePath(path)}/`.replace(/[^a-z0-9]+/g, '/');
  return (keywords || []).some((k) => {
    const word = String(k || '').toLowerCase().replace(/[^a-z0-9]+/g, '/').replace(/^\/+|\/+$/g, '');
    return word.length >= 2 && padded.includes(`/${word}/`);
  });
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
function extOfPath(p) {
  const name = String(p || '').split('/').pop() || '';
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

function importerAcceptsPath(fileInput, path) {
  const raw = fileInput?.accept;
  const list = Array.isArray(raw) && raw.length ? raw : ['csv'];
  const allowed = list.map((item) => String(item || '').toLowerCase().replace(/^\./, ''));
  return allowed.includes(extOfPath(path));
}

export function fileMatchesImporter(file, fileInput) {
  if (!fileInput) return false;
  // A "CGM data" folder keyword must not claim PDFs and notes sitting next to the CSVs.
  if (!importerAcceptsPath(fileInput, file.path)) return false;
  if ((fileInput.detect || []).some((h) => pathMatchesHint(file.path, h))) return true;
  if (file.headers?.length && (fileInput.detect_headers || []).some((s) => headersMatchSet(file.headers, s))) {
    return true;
  }
  if ((fileInput.keywords || []).length && pathHasKeyword(file.path, fileInput.keywords)) return true;
  return false;
}

/**
 * Group files by which file importer recognizes them.
 * A file can appear in more than one group if two importers match it.
 */
export function classifyFiles(files, contributions) {
  const list = (files || []).filter((f) => f && f.path);
  const groups = [];
  for (const c of contributions || []) {
    if (!c?.file_input) continue;
    const matched = list.filter((f) => fileMatchesImporter(f, c.file_input));
    if (matched.length) {
      groups.push({
        slug: c.slug,
        title: c.title || c.slug,
        count: matched.length,
        files: matched,
      });
    }
  }
  groups.sort((a, b) => b.count - a.count);
  const claimed = new Set(groups.flatMap((g) => g.files.map((f) => f.path)));
  const unmatched = list.filter((f) => !claimed.has(f.path));
  if (!groups.length) {
    return { best: null, ambiguous: [], groups, unmatched, mixed: false, total: list.length };
  }
  const top = groups.filter((g) => g.count === groups[0].count);
  const ambiguous = top.length > 1 ? top : [];
  const best = ambiguous.length ? null : groups[0];
  return {
    best,
    ambiguous,
    groups,
    unmatched,
    mixed: groups.length > 1,
    total: list.length,
  };
}

/**
 * Score every importer against the files.
 * @param {{ path: string, headers?: string[] }[]} files
 * @param {{ slug: string, title?: string, file_input?: object }[]} contributions
 * @returns {{ best: object|null, ambiguous: object[], matches: { slug, title, count }[], total: number, groups: object[], mixed: boolean }}
 *   best — the one importer that matches the most files (null if none, or a tie);
 *   ambiguous — the tied importers when two or more match equally.
 */
export function suggestImporter(files, contributions) {
  const found = classifyFiles(files, contributions);
  return {
    best: found.best ? { slug: found.best.slug, title: found.best.title, count: found.best.count } : null,
    ambiguous: found.ambiguous.map((g) => ({ slug: g.slug, title: g.title, count: g.count })),
    matches: found.groups.map((g) => ({ slug: g.slug, title: g.title, count: g.count })),
    total: found.total,
    groups: found.groups,
    mixed: found.mixed,
    unmatched: found.unmatched,
  };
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

function splitCsvLine(line) {
  const delim = [',', '\t', ';'].reduce((a, d) => (line.split(d).length > line.split(a).length ? d : a), ',');
  return line.split(delim).map((h) => h.trim().replace(/^"|"$/g, ''));
}

/**
 * Header cells from a CSV. Real vendor dumps (Dexcom Clarity, …) often put the
 * column row after a short preamble, so this reads the first ~40 lines and
 * keeps the widest comma-separated row. Reads at most 64 KB; nothing is uploaded.
 */
export async function readCsvHeaders(file) {
  const name = String(file?.name || '').toLowerCase();
  if (typeof file?.slice !== 'function') return [];
  if (!(/\.(csv|txt|tsv)$/.test(name))) return [];
  try {
    const head = await file.slice(0, 65536).text();
    const lines = head.split(/\r?\n/).slice(0, 40);
    let best = [];
    for (const raw of lines) {
      const line = String(raw || '').replace(/^\uFEFF/, '');
      if (!line || line.startsWith('#')) continue;
      const cols = splitCsvLine(line).filter(Boolean);
      if (cols.length > best.length && cols.length >= 2) best = cols;
    }
    return best;
  } catch {
    return [];
  }
}

