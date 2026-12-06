/**
 * Built-in names for wearable exports. Importers in this install still decide
 * what can actually load (contribution.yaml). This list is so a mixed study
 * folder can say "ActiGraph .datx" or "ActivPAL" even when there is no importer.
 */
import {
  classifyFiles,
  pathHasKeyword,
  pathMatchesHint,
  headersMatchSet,
  canonicalHeader,
} from './importerDetect.js';

export const KNOWN_WEARABLES = [
  {
    id: 'embraceplus',
    vendor: 'Empatica',
    product: 'EmbracePlus',
    importerSlug: 'w4h-embraceplus-csv-file-importer',
    detect: ['participant_data/', 'aggregated_per_minute/', 'raw_data/', '*.avro'],
    keywords: ['embrace', 'embraceplus'],
    extensions: ['avro'],
    note: 'Cloud per-minute biomarkers, reports, and optional raw Avro.',
  },
  {
    id: 'e4',
    vendor: 'Empatica',
    product: 'E4',
    importerSlug: 'w4h-data-recorder-csv-file-importer',
    detect: ['ACC.csv', 'BVP.csv', 'EDA.csv', 'HR.csv', 'IBI.csv', 'TEMP.csv', 'tags.csv'],
    keywords: ['e4'],
    note: 'E4 Connect or research CSVs. Not EmbracePlus Cloud.',
  },
  {
    id: 'fitbit',
    vendor: 'Fitbit',
    product: 'Fitbit',
    importerSlug: 'w4h-fitbit-csv-file-importer',
    keywords: ['fitbit', 'fitabase'],
    detect_headers: ['Id,ActivityDate', 'Id,Time,Value'],
    note: 'Account CSV export.',
  },
  {
    id: 'glucose',
    vendor: 'Dexcom / Abbott',
    product: 'Glucose monitor',
    importerSlug: 'w4h-glucose-monitor-csv-file-importer',
    detect: ['*glucose*.csv', '*glucose*.txt', '*dexcom*.csv', '*libre*.csv', '*libre*.txt', '*clarity*.csv'],
    keywords: ['glucose', 'cgm', 'dexcom', 'libre', 'freestyle', 'clarity'],
    detect_headers: [
      'Device Timestamp,Historic Glucose mg/dL',
      'Time,Record Type,Historic Glucose',
      'Historic Glucose (mg/dL)',
      'Event Type,Glucose Value (mg/dL)',
    ],
    note: 'Dexcom Clarity or FreeStyle Libre CSV or .txt. Libre .txt is the same historic-glucose table; it shares one signal with the CSV.',
  },
  {
    id: 'activpal',
    vendor: 'PAL Technologies',
    product: 'ActivPAL',
    importerSlug: null,
    detect: ['*accelerometercomp*.csv', '*activpal*.csv'],
    keywords: ['activpal'],
    extensions: ['pml'],
    note: 'ActivPAL Events / AccelerometerComp CSV and CREA .pml project files. W4H has no ActivPAL importer yet.',
  },
  {
    id: 'actigraph',
    vendor: 'ActiGraph',
    product: 'ActiGraph',
    importerSlug: null,
    keywords: ['actigraph', 'actilife'],
    extensions: ['datx', 'gt3x', 'agd'],
    note: 'ActiLife / CentrePoint exports. W4H has no ActiGraph importer yet.',
  },
  {
    id: 'axivity',
    vendor: 'Axivity',
    product: 'AX3 / AX6',
    importerSlug: null,
    extensions: ['cwa'],
    keywords: ['axivity'],
    note: 'W4H has no Axivity importer yet.',
  },
  {
    id: 'garmin',
    vendor: 'Garmin',
    product: 'Garmin',
    importerSlug: null,
    extensions: ['fit'],
    keywords: ['garmin'],
    note: 'FIT files. W4H has no Garmin importer yet; a CSV export can use a file importer if the columns match.',
  },
];

export const KNOWN_NON_SENSOR = [
  { extensions: ['pdf'], label: 'PDF documents', note: 'Documents, not sensor tables.' },
  { extensions: ['txt'], label: 'Text notes', note: 'Notes or session logs, not CSV tables.' },
  { extensions: ['xls', 'xlsx'], label: 'Excel workbooks', note: 'Not loaded. Export CSV first.' },
  { extensions: ['doc', 'docx'], label: 'Word documents', note: 'Documents, not sensor tables.' },
];

function extOf(path) {
  const name = String(path || '').split('/').pop() || '';
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

function headerBlob(headers) {
  return (headers || []).map((h) => canonicalHeader(h)).join(' ');
}

/** Short Kind cell: Dexcom CSV, Libre CSV, Libre .txt, Raw Avro, … */
export function fileKindLabel(path, extra = false, headers = []) {
  const ext = extOf(path);
  const lower = String(path || '').replace(/\\/g, '/').toLowerCase();
  const cols = headerBlob(headers);
  const dexcom = /dexcom|clarity/.test(lower) || cols.includes('eventtype');
  const libre = /libre|freestyle|librelink/.test(lower)
    || cols.includes('historicglucose')
    || cols.includes('scanglucose');
  if (extra || (ext === 'txt' && (libre || cols.includes('glucose')))) return 'Libre .txt';
  if (ext === 'avro') return 'Raw Avro';
  if (ext === 'csv' && /\/reports\//.test(lower)) return 'Report CSV';
  if (ext === 'csv' && dexcom) return 'Dexcom CSV';
  if (ext === 'csv' && libre) return 'Libre CSV';
  if (ext === 'csv') return 'CSV';
  if (ext === 'zip') return 'Zip';
  if (ext === 'txt') return 'Text';
  if (ext === 'pdf') return 'PDF';
  if (!ext) return 'File';
  return ext;
}

export function fileMatchesWearable(file, spec) {
  if (!spec) return false;
  const path = file?.path || '';
  if ((spec.extensions || []).includes(extOf(path))) return true;
  if ((spec.detect || []).some((h) => pathMatchesHint(path, h))) return true;
  if ((spec.keywords || []).length && pathHasKeyword(path, spec.keywords)) return true;
  if (file?.headers?.length && (spec.detect_headers || []).some((s) => headersMatchSet(file.headers, s))) {
    return true;
  }
  return false;
}

export function matchWearable(file) {
  return KNOWN_WEARABLES.find((w) => fileMatchesWearable(file, w)) || null;
}

export function looksLikeGlucoseTable(file) {
  return (file?.headers || []).some((h) => canonicalHeader(h).includes('glucose'));
}

export function matchNonSensor(file) {
  if (looksLikeGlucoseTable(file)) return null;
  const ext = extOf(file?.path);
  return KNOWN_NON_SENSOR.find((d) => d.extensions.includes(ext)) || null;
}

const GENERIC_TXT = /^(readme|info|notes?|log|license|changelog)(\b|[._-])/i;

/** SBS043L, SBS106, P02 — study subject tokens in a file name or parent folder. */
export function participantKeyFromPath(path) {
  const parts = String(path || '').replace(/\\/g, '/').split('/').filter(Boolean);
  const base = (parts[parts.length - 1] || '').replace(/\.[^.]+$/, '');
  const fromName = base.match(/^([A-Za-z]{2,}\d{2,}[A-Za-z]?)(?=[^A-Za-z0-9]|$)/);
  if (fromName) return fromName[1];
  // Empatica Cloud: 1-1-BTMDHLTC03_2026-10-10_prv.csv
  const embedded = base.match(/(?:^|-)([A-Za-z]{2,}\d{2,}[A-Za-z]{0,4})(?=_|\.|$)/);
  if (embedded) return embedded[1];
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const seg = parts[i];
    if (/^[A-Za-z]{2,}\d{2,}[A-Za-z]?$/.test(seg) || /^P\d{2,}$/i.test(seg)) return seg;
    // BTMTEST85-3YKC21M14N
    const folder = seg.match(/^([A-Za-z]{2,}\d{2,}[A-Za-z]{0,4})-/);
    if (folder) return folder[1];
  }
  return '';
}

/** Day/survey text next to wearables (SBS043L_Day 2.txt), not protocol PDFs, readme.txt, or Libre tables. */
export function isPerParticipantNote(fileOrPath) {
  const file = typeof fileOrPath === 'string' ? { path: fileOrPath, headers: [] } : (fileOrPath || {});
  const path = file.path || '';
  if (extOf(path) !== 'txt') return false;
  if (looksLikeGlucoseTable(file)) return false;
  const base = String(path).replace(/\\/g, '/').split('/').pop() || '';
  if (GENERIC_TXT.test(base)) return false;
  if (/_day\s*\d+/i.test(base)) return true;
  if (/\b(survey|diary|ema|promis|questionnaire|self[- ]?report)\b/i.test(path.replace(/\\/g, '/'))) return true;
  return Boolean(participantKeyFromPath(path));
}

function groupByParticipant(files) {
  const map = new Map();
  for (const f of files) {
    const key = participantKeyFromPath(f.path) || 'Ungrouped';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(f.path);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([id, paths]) => ({ id, count: paths.length, paths }));
}

function shortProduct(title) {
  return String(title || '').split(' — ')[0] || title;
}

function wearableLabel(spec, fallback) {
  if (!spec) return fallback || '';
  if (!spec.vendor || spec.vendor === spec.product) return spec.product || fallback || '';
  return `${spec.vendor} ${spec.product}`;
}

/**
 * Group a drop into wizard steps: loadable importers first, then known vendors
 * with no importer, then documents / unknown.
 */
export function planImportWizard(files, contributions) {
  const list = (files || []).filter((f) => f && f.path);
  const claimed = new Set();
  const steps = [];
  const docs = [];
  const sensors = [];
  for (const f of list) {
    if (matchNonSensor(f)) docs.push(f);
    else sensors.push(f);
  }
  const classified = classifyFiles(sensors, contributions);

  for (const g of classified.groups) {
    const spec = KNOWN_WEARABLES.find((w) => w.importerSlug === g.slug);
    steps.push({
      id: spec?.id || g.slug,
      kind: 'load',
      canLoad: true,
      importerSlug: g.slug,
      vendor: spec?.vendor || '',
      product: spec?.product || shortProduct(g.title),
      label: wearableLabel(spec, shortProduct(g.title)),
      note: spec?.note || '',
      count: g.count,
      paths: g.files.map((f) => f.path),
    });
    g.files.forEach((f) => claimed.add(f.path));
  }

  const rest = sensors.filter((f) => !claimed.has(f.path));
  const byId = new Map();
  const unknown = [];
  for (const f of rest) {
    const w = matchWearable(f) || (looksLikeGlucoseTable(f) ? KNOWN_WEARABLES.find((s) => s.id === 'glucose') : null);
    if (w) {
      if (!byId.has(w.id)) byId.set(w.id, { spec: w, files: [] });
      byId.get(w.id).files.push(f);
      continue;
    }
    unknown.push(f);
  }

  for (const { spec, files: group } of byId.values()) {
    const existing = steps.find((s) => s.id === spec.id || s.importerSlug === spec.importerSlug);
    if (existing) {
      const input = (contributions || []).find((c) => c.slug === spec.importerSlug)?.file_input;
      existing.extraPaths = [...(existing.extraPaths || []), ...group.map((f) => f.path)];
      existing.extraNote = input?.extra_note || '';
      continue;
    }
    const installed = (contributions || []).find((c) => c.slug === spec.importerSlug && c.file_input);
    steps.push({
      id: spec.id,
      kind: installed ? 'load' : 'known',
      canLoad: Boolean(installed),
      importerSlug: installed ? spec.importerSlug : null,
      vendor: spec.vendor,
      product: spec.product,
      label: wearableLabel(spec),
      note: spec.note,
      count: group.length,
      paths: group.map((f) => f.path),
    });
  }

  const participantNotes = docs.filter((f) => isPerParticipantNote(f));
  const otherDocs = docs.filter((f) => !isPerParticipantNote(f));
  if (participantNotes.length) {
    const participants = groupByParticipant(participantNotes);
    steps.push({
      id: 'participant-notes',
      kind: 'surveys',
      canLoad: false,
      importerSlug: null,
      vendor: '',
      product: 'Per-participant notes',
      label: 'Per-participant notes / surveys',
      note: 'Text files grouped by the subject id in the file name (for example SBS043L_Day 2.txt → participant SBS043L). Not sensor tables — W4H does not load these yet.',
      count: participantNotes.length,
      participantCount: participants.length,
      paths: participantNotes.map((f) => f.path),
      participants,
    });
  }
  if (otherDocs.length) {
    steps.push({
      id: 'documents',
      kind: 'docs',
      canLoad: false,
      importerSlug: null,
      vendor: '',
      product: 'Documents',
      label: 'Documents',
      note: 'PDFs, spreadsheets, and other site files. Not sensor tables. They are not uploaded.',
      count: otherDocs.length,
      paths: otherDocs.map((f) => f.path),
    });
  }
  if (unknown.length) {
    steps.push({
      id: 'unknown',
      kind: 'unknown',
      canLoad: false,
      importerSlug: null,
      vendor: '',
      product: 'Unrecognized files',
      label: 'Unrecognized files',
      note: 'Not in the vendor list and not matched to an importer in this install.',
      count: unknown.length,
      paths: unknown.map((f) => f.path),
    });
  }

  const load = steps.filter((s) => s.kind === 'load').sort((a, b) => b.count - a.count);
  const known = steps.filter((s) => s.kind === 'known').sort((a, b) => b.count - a.count);
  const other = steps.filter((s) => s.kind === 'surveys' || s.kind === 'docs' || s.kind === 'unknown');
  return { steps: [...load, ...known, ...other] };
}

/** Flatten wizard steps into per-participant groups (same files, other axis). */
export function filesByParticipant(steps) {
  const items = [];
  for (const s of steps || []) {
    for (const path of s.paths || []) {
      items.push({ path, label: s.label, kind: s.kind, loadable: s.kind === 'load' });
    }
    for (const path of s.extraPaths || []) {
      items.push({ path, label: s.label, kind: 'related', loadable: false });
    }
  }
  const map = new Map();
  for (const item of items) {
    const id = participantKeyFromPath(item.path) || 'Ungrouped';
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(item);
  }
  return [...map.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([id, files]) => ({ id, count: files.length, files }));
}

function httpsDoc(url) {
  const s = String(url || '').trim();
  return /^https:\/\//i.test(s) && s.length <= 500 ? s : '';
}

/** Vendor manuals from the importer `contribution.yaml` (`file_input.docs`). */
export function vendorDocsForStep(_row, fileInput) {
  const out = [];
  const add = (url, label) => {
    const href = httpsDoc(url);
    if (!href || out.some((d) => d.url === href)) return;
    out.push({ url: href, label: String(label || 'Vendor docs').trim() || 'Vendor docs' });
  };
  add(fileInput?.docs_url, fileInput?.docs_label);
  for (const item of fileInput?.docs || []) {
    add(item.docs_url || item.url, item.docs_label || item.label);
  }
  return out;
}

/** Skip-list label for an extension, from the vendor registry. */
export function otherExportFormat(ext) {
  const key = String(ext || '').replace(/^\./, '').toLowerCase();
  const w = KNOWN_WEARABLES.find((item) => (item.extensions || []).includes(key));
  if (w) {
    return {
      label: `.${key} files (${w.vendor} ${w.product})`,
      why: w.note || `No ${w.product} importer in this install.`,
    };
  }
  const d = KNOWN_NON_SENSOR.find((item) => item.extensions.includes(key));
  if (d) return { label: d.label, why: d.note };
  return null;
}
