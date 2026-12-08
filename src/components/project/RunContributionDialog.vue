<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { Modal } from 'bootstrap';
import { api, authHeaders } from '@/utils/api';
import { contributionKinds } from '@/utils/contributionKinds';
import { resolveRunSlug, importerSlugForDataset } from '@/utils/importerSlugForDataset';
import {
  readCsvHeaders,
  pathMatchesHint,
} from '@/utils/importerDetect';
import { planImportWizard, otherExportFormat, participantKeyFromPath, fileKindLabel, vendorDocsForStep } from '@/utils/knownWearables';
import {
  peekFile,
  peekMore,
  peekModeLabel,
  profileWholeFile,
  buildRowIndex,
  readRows,
  PEEK_LINES,
  BINARY_EXTS,
  extOfPath,
} from '@/utils/textPeek';
import { peekAvro, readAvroRows } from '@/utils/avroPeek';
import FilePeekPane from '@/components/project/FilePeekPane.vue';
import ImportFileTable from '@/components/project/ImportFileTable.vue';

const props = defineProps({
  variant: {
    type: String,
    default: 'import',
    validator: (v) => v === 'import' || v === 'analysis',
  },
  contributions: { type: Array, default: () => [] },
  localRunTargets: { type: Array, default: () => [] },
  catalogRunTargets: { type: Array, default: () => [] },
  canManage: { type: Boolean, default: false },
  projectId: { type: String, default: '' },
  /** Render in the dataset card instead of a Bootstrap modal. */
  embedded: { type: Boolean, default: false },
  datasetId: { type: String, default: '' },
  tableCount: { type: Number, default: 0 },
});

const emit = defineEmits(['run-complete', 'dataset-pick', 'link-existing', 'dismiss']);

const modalEl = ref(null);
const panelOpen = ref(false);
let modal = null;

const runSlug = ref('');
const runDatasetId = ref('');
const runMode = ref('update');
const confirmFullReimport = ref(false);
const dependents = ref(null);
const dependentsLoading = ref(false);
const dependentsError = ref('');
const run = ref(null);
const runError = ref('');
const signalsLoading = ref(false);
const signalsError = ref('');
const signalsPayload = ref(null);
let pollTimer = null;

const runLogEl = ref(null);
const contextualRun = ref(false);
const contextualSlugPinned = ref(false);
const pickedFiles = ref([]);
const skippedNote = ref('');
// What the file check found: { level: 'info' | 'warning', text, undoSlug? }.
const detectNote = ref(null);
const detectGroups = ref([]);
const stagedItems = ref([]);
const fileHeadersByPath = ref(new Map());
const importPlan = ref([]);
const wizardIndex = ref(0);
const wizardDoneIds = ref([]);
const expandedSensorId = ref('');
// Files the person dropped that will not be loaded: { path, reason: 'type' | 'outside' | 'hidden' | 'size' }.
const skippedFiles = ref([]);
// Files-first flow: the importer list stays hidden unless asked for or nothing matched.
const manualPick = ref(false);
// Large files the importer loads only on request (contribution.yaml `optional_files`, e.g. raw Avro).
const optionalFiles = ref([]);
const includeOptional = ref(false);
// Choices for this import (contribution.yaml `options:`, ADR-022), keyed by option key.
const runOptions = ref({});
// Same totals as w4h-api lib/contribution-uploads.js (one load).
const MAX_UPLOAD_TOTAL_BYTES = 1024 ** 3;
// Longest file list drawn under "Show files" (a site folder can hold thousands).
// Two-line rows: name on top, folder muted underneath (Finder / Drive style).
function fileName(path) {
  return String(path || '').split('/').pop();
}
function fileFolder(path) {
  const parts = String(path || '').split('/');
  return parts.length > 1 ? `${parts.slice(0, -1).join('/')}/` : '';
}

const peekPath = ref('');
// The file list's order on screen (search + sort), for "File 3 of 42" and ‹ ›.
const peekOrder = ref([]);

function setPeekOrder(paths) {
  const cur = peekOrder.value;
  if (cur.length === paths.length && cur.every((p, i) => p === paths[i])) return;
  peekOrder.value = paths;
}

function stepPeekFile(delta) {
  const i = peekOrder.value.indexOf(peekPath.value);
  const next = peekOrder.value[i + delta];
  if (i >= 0 && next) openPeek(next);
}
const peekKind = ref('text');
const peekColumns = ref([]);
const peekRows = ref([]); // the first rows, shown at once
const peekText = ref('');
const peekMeta = ref('');
// Avro: the signals in the file and the one shown in the grid.
const peekSignals = ref([]);
const peekSignal = ref('');
const peekProfiles = ref([]);
const peekProfileProgress = ref(null);
// Tables: every row is scrollable. Row count (null while counting) and a reader for any rows.
const peekRowCount = ref(null);
const peekFetchRows = shallowRef(null);
// Plain text (not a table): more lines load at the end of the scroll, up to a cap.
const PEEK_MAX_LINES = 5000;
const peekCursor = ref(null);
const peekLoadingMore = ref(false);
const peekCapped = computed(
  () => !!peekCursor.value && (peekText.value ? peekText.value.split('\n').length : 0) >= PEEK_MAX_LINES
);

async function loadMorePeek() {
  const path = peekPath.value;
  const cursor = peekCursor.value;
  if (!path || !cursor || peekLoadingMore.value || peekCapped.value) return;
  peekLoadingMore.value = true;
  try {
    const file = fileForPath(path);
    if (!file) return;
    const m = await peekMore(file, path, cursor, PEEK_LINES);
    if (peekPath.value !== path) return;
    if (m.lines.length) peekText.value = `${peekText.value}\n${m.lines.join('\n')}`;
    peekCursor.value = m.cursor;
  } catch (e) {
    peekError.value = e.message || 'Could not read more of this file.';
    peekCursor.value = null;
  } finally {
    peekLoadingMore.value = false;
  }
}

// Read once per dropped file: the row index (for scrolling) and whole-file column insights.
const rowIndexes = new WeakMap();
const wholeProfiles = new WeakMap();

function once(cache, file, make) {
  if (!cache.has(file)) {
    cache.set(
      file,
      make().catch((e) => {
        cache.delete(file);
        throw e;
      })
    );
  }
  return cache.get(file);
}

async function loadRowIndex(file, path) {
  try {
    const index = await once(rowIndexes, file, () => buildRowIndex(file, path));
    if (peekPath.value !== path || !index.table) return;
    peekFetchRows.value = (start, count) => readRows(file, index, start, count);
    peekRowCount.value = index.count;
    setTableMeta(file, index.count, index.delimiter);
  } catch {
    // Scrolling stays on the first rows; the preview itself still works.
  }
}

async function loadWholeProfiles(file, path) {
  const job = once(wholeProfiles, file, () =>
    profileWholeFile(file, path, (f) => {
      if (peekPath.value === path) peekProfileProgress.value = f;
    })
  );
  if (peekPath.value === path && !peekProfiles.value.length) peekProfileProgress.value = 0;
  try {
    const profiles = await job;
    if (peekPath.value === path) peekProfiles.value = profiles || [];
  } catch {
    // Insights fall back to the rows shown; the preview itself still works.
  } finally {
    if (peekPath.value === path) peekProfileProgress.value = null;
  }
}

function setTableMeta(file, count, delimiter) {
  peekMeta.value = [
    count != null ? `${count.toLocaleString()} ${count === 1 ? 'row' : 'rows'}` : '',
    delimiter === '\t' || delimiter === 'tab' ? 'tab-separated' : '',
    `${formatBytes(file.size)} on disk`,
  ]
    .filter(Boolean)
    .join(' · ');
}

const peekUrl = ref('');
const peekBusy = ref(false);
const peekError = ref('');
let peekObjectUrl = '';

function fileForPath(path) {
  return stagedItems.value.find((row) => row.relativePath === path)?.file || null;
}

function revokePeekUrl() {
  if (peekObjectUrl) {
    URL.revokeObjectURL(peekObjectUrl);
    peekObjectUrl = '';
  }
  peekUrl.value = '';
}

function resetPeekData() {
  peekColumns.value = [];
  peekRows.value = [];
  peekText.value = '';
  peekProfiles.value = [];
  peekProfileProgress.value = null;
  peekRowCount.value = null;
  peekFetchRows.value = null;
  peekCursor.value = null;
}

function closePeek() {
  peekPath.value = '';
  peekKind.value = 'text';
  peekError.value = '';
  peekMeta.value = '';
  peekSignals.value = [];
  peekSignal.value = '';
  resetPeekData();
  revokePeekUrl();
}

async function openPeek(path) {
  const sameFile = peekPath.value === path;
  peekPath.value = path;
  peekBusy.value = true;
  peekError.value = '';
  if (!sameFile) {
    peekSignal.value = '';
    // An open PDF keeps showing; its blob URL is no longer needed once loaded.
    if (peekObjectUrl) URL.revokeObjectURL(peekObjectUrl);
    peekObjectUrl = '';
  }
  // The previous file stays on screen, dimmed, until this one is read (stepping with ‹ › keeps the layout).
  let committed = false;
  const commit = () => {
    if (committed) return;
    committed = true;
    resetPeekData();
    if (!sameFile) peekSignals.value = [];
    if (!peekObjectUrl) peekUrl.value = '';
  };
  try {
    const file = fileForPath(path);
    if (!file) throw new Error('That file is no longer in this drop.');
    const ext = extOfPath(path);
    if (ext === 'pdf') {
      commit();
      peekObjectUrl = URL.createObjectURL(file);
      peekUrl.value = peekObjectUrl;
      peekKind.value = 'pdf';
      peekMeta.value = `${formatBytes(file.size)} · PDF`;
      return;
    }
    if (ext === 'avro') {
      // Decoded in the browser: every signal, its time resolution and missing values, as a table.
      const result = await peekAvro(file, 0, peekSignal.value, PEEK_LINES);
      if (peekPath.value !== path) return;
      commit();
      peekSignals.value = result.signals;
      peekSignal.value = result.signal;
      if (!result.signals.length) {
        peekKind.value = 'binary';
        peekText.value = 'No time series found in this Avro file.';
        return;
      }
      peekKind.value = 'csv';
      peekColumns.value = result.columns;
      peekRows.value = result.rows;
      peekProfiles.value = result.profiles;
      const sig = result.signals.find((x) => x.key === result.signal);
      const key = result.signal;
      peekFetchRows.value = (start, count) => readAvroRows(file, key, start, count);
      peekRowCount.value = sig?.count ?? 0;
      peekMeta.value = ['Avro', `${(sig?.count ?? 0).toLocaleString()} ${sig?.label || ''} samples`, `${formatBytes(file.size)} on disk`].join(' · ');
      return;
    }
    if (BINARY_EXTS.includes(ext)) {
      commit();
      const known = otherExportFormat(ext);
      peekKind.value = 'binary';
      peekMeta.value = `${formatBytes(file.size)} · .${ext}`;
      peekText.value = known
        ? `${known.label}. ${known.why} Binary files are not previewed here.`
        : `This .${ext} file is binary. W4H does not decode it in the browser.`;
      return;
    }
    const result = await peekFile(file, 0, path);
    if (peekPath.value !== path) return;
    commit();
    peekKind.value = result.kind;
    peekColumns.value = result.columns || [];
    peekRows.value = result.rows || [];
    peekText.value = result.text || '';
    if (result.kind === 'csv') {
      setTableMeta(file, null, result.delimiter);
      loadRowIndex(file, path);
      loadWholeProfiles(file, path);
    } else {
      peekCursor.value = result.cursor || null;
      peekMeta.value = [peekModeLabel(0, result), `${formatBytes(file.size)} on disk`].join(' · ');
    }
  } catch (e) {
    if (peekPath.value !== path) return;
    commit();
    peekKind.value = 'text';
    peekMeta.value = '';
    peekError.value = e.message || 'Could not read this file.';
  } finally {
    if (peekPath.value === path) peekBusy.value = false;
  }
}
const dropBlocked = ref(false);
const fileError = ref('');
const uploading = ref('');
const runUsesFiles = ref(false);
const dragDepth = ref(0);
const fileInputEl = ref(null);
const folderInputEl = ref(null);

const isAnalysis = computed(() => props.variant === 'analysis');

const activeContribution = computed(
  () => props.contributions.find((c) => c.slug === runSlug.value) || null
);

const activeIsSql = computed(() => {
  const kinds = contributionKinds(activeContribution.value || {});
  return kinds.includes('sql');
});

watch(
  () => run.value?.log,
  () => {
    nextTick(() => {
      if (runLogEl.value) runLogEl.value.scrollTop = runLogEl.value.scrollHeight;
    });
  }
);

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function pollRun(runId) {
  stopPolling();
  pollTimer = setInterval(async () => {
    try {
      const res = await api.get(`/contributions/runs/${runId}`, authHeaders());
      run.value = res.data;
      if (res.data.status === 'succeeded' || res.data.status === 'failed') {
        stopPolling();
        if (res.data.status === 'succeeded') {
          emit('run-complete', { datasetId: runDatasetId.value, slug: runSlug.value });
          if (!isAnalysis.value) onWizardLoadSucceeded();
        }
      }
    } catch (e) {
      runError.value = e.response?.data?.error || e.message || 'Lost track of the run.';
      stopPolling();
    }
  }, isAnalysis.value ? 800 : 1500);
}

const runInFlight = computed(
  () => run.value && (run.value.status === 'queued' || run.value.status === 'running')
);
const busy = computed(() => runInFlight.value || Boolean(uploading.value));
const dragOver = computed(() => dragDepth.value > 0);

const runProgressPct = computed(() => {
  const p = run.value?.progress;
  if (!p || !p.rows_total) return null;
  return Math.max(0, Math.min(100, Math.round((p.rows_done / p.rows_total) * 100)));
});

const runTargetLoaded = computed(() => {
  const local = props.localRunTargets.find((d) => d.id === runDatasetId.value);
  return Boolean(local && local.table_count > 0);
});

const runTargetEmpty = computed(() => {
  const local = props.localRunTargets.find((d) => d.id === runDatasetId.value);
  return Boolean(local && local.table_count === 0);
});

async function refreshDependents() {
  dependents.value = null;
  dependentsError.value = '';
  if (isAnalysis.value || runMode.value !== 'full' || !runTargetLoaded.value || !runDatasetId.value) {
    return;
  }
  dependentsLoading.value = true;
  try {
    const res = await api.get(
      `/datasets/${encodeURIComponent(runDatasetId.value)}/dependents`,
      { ...authHeaders(), params: props.projectId ? { exclude_project_id: props.projectId } : {} }
    );
    dependents.value = res.data;
  } catch (e) {
    dependentsError.value = e.response?.data?.error || e.message || 'Could not check what else uses this dataset.';
  } finally {
    dependentsLoading.value = false;
  }
}

async function refreshSignals() {
  signalsPayload.value = null;
  signalsError.value = '';
  if (!isAnalysis.value || !runDatasetId.value || !activeIsSql.value) return;
  signalsLoading.value = true;
  try {
    const res = await api.get(
      `/datasets/${encodeURIComponent(runDatasetId.value)}/signals`,
      authHeaders()
    );
    signalsPayload.value = res.data;
  } catch (e) {
    signalsError.value = e.response?.data?.error || e.message || 'Could not load signal mapping.';
  } finally {
    signalsLoading.value = false;
  }
}

watch(runSlug, () => {
  if (!pickedFiles.value.length) {
    dropBlocked.value = false;
    skippedNote.value = '';
  }
});

watch([runMode, runDatasetId, runSlug], () => {
  confirmFullReimport.value = false;
  refreshDependents();
  refreshSignals();
});

function syncRunSlugToDataset() {
  if (isAnalysis.value || !runDatasetId.value) return;
  const matched = resolveRunSlug({
    datasetId: runDatasetId.value,
    localRunTargets: props.localRunTargets,
    catalogRunTargets: props.catalogRunTargets,
    contributions: props.contributions,
    fallback: !runTargetEmpty.value,
  });
  if (matched !== runSlug.value && (matched || runTargetEmpty.value)) {
    runSlug.value = matched;
  }
}

watch(runDatasetId, () => {
  if (contextualRun.value) return;
  syncRunSlugToDataset();
});

const fullReimportBlocked = computed(() => {
  if (isAnalysis.value || runMode.value !== 'full' || !runTargetLoaded.value) return false;
  if (dependentsLoading.value) return true;
  if (dependentsError.value) return !confirmFullReimport.value;
  if (dependents.value === null) return true;
  return dependents.value.hasDependents && !confirmFullReimport.value;
});

const MAX_PICKED_FILES = 10000;

function acceptedExtensions(fileInput) {
  const raw = fileInput?.accept;
  const list = Array.isArray(raw) && raw.length ? raw : ['csv'];
  return list
    .map((item) => String(item || '').toLowerCase().replace(/^\./, ''))
    .filter((item) => item === 'csv' || item === 'zip' || item === 'avro');
}

function isFileImporter(contribution) {
  return Boolean(contribution?.file_input);
}

const fileImporters = computed(() => props.contributions.filter(isFileImporter));

const activeIsFileImporter = computed(() => isFileImporter(activeContribution.value));

const filePrompt = computed(() => activeContribution.value?.file_input || null);

// No importer chosen yet (empty dataset): still take files and suggest one.
const choosingImporter = computed(
  () => !isAnalysis.value && !runSlug.value && fileImporters.value.length > 0
);

// Files-first: drop zone + optional importer list. Sample packages are not offered here.
const filesFirst = computed(() => {
  if (isAnalysis.value || !fileImporters.value.length) return false;
  if (choosingImporter.value || activeIsFileImporter.value) return true;
  return Boolean(manualPick.value && runTargetEmpty.value);
});
const showDropZone = computed(
  () => filesFirst.value || activeIsFileImporter.value || choosingImporter.value
);
const hasDropped = computed(
  () => stagedItems.value.length > 0
    || pickedFiles.value.length > 0
    || skippedFiles.value.length > 0
    || optionalFiles.value.length > 0
);

function bytesOf(list) {
  return list.reduce((sum, item) => sum + (item.file?.size || 0), 0);
}
function formatBytes(n) {
  const x = Number(n) || 0;
  if (x <= 0) return '0 B';
  if (x >= 1024 ** 3) return `${(x / 1024 ** 3).toFixed(1)} GB`;
  if (x >= 1024 ** 2) return `${Math.round(x / 1024 ** 2)} MB`;
  if (x >= 1024) return `${Math.round(x / 1024)} KB`;
  return `${x} B`;
}

function isCurrentLoadRow(row) {
  return Boolean(row?.kind === 'load' && currentWizard.value?.id === row.id);
}

function rowBytes(row) {
  const want = new Set(row?.paths || []);
  return stagedItems.value.reduce((sum, item) => (
    want.has(item.relativePath) ? sum + (item.file?.size || 0) : sum
  ), 0);
}

function rowCsvCount(row) {
  return isCurrentLoadRow(row) ? pickedFiles.value.length : Number(row?.count || 0);
}

function rowCsvBytes(row) {
  return isCurrentLoadRow(row) ? bytesOf(pickedFiles.value) : rowBytes(row);
}

function rowOptionalCount(row) {
  return isCurrentLoadRow(row) ? optionalFiles.value.length : 0;
}

/** Rough heap+index size once CSVs are in Postgres. Not loaded rows stay 0. */
function rowDbBytes(row) {
  if (row?.kind !== 'load') return 0;
  let bytes = rowCsvBytes(row);
  if (isCurrentLoadRow(row) && includeOptional.value) bytes += bytesOf(optionalFiles.value);
  return Math.round(bytes * 1.6);
}

function isAvroPath(path) {
  return /\.avro$/i.test(String(path || ''));
}

function vendorHref(url) {
  const s = String(url || '').trim();
  return /^https:\/\//i.test(s) ? s : '';
}

function vendorDocsForRow(row) {
  const input = fileImporters.value.find((c) => c.slug === row?.importerSlug)?.file_input;
  return vendorDocsForStep(row, input);
}
const optionalGroups = computed(() => {
  const rules = filePrompt.value?.optional_files || [];
  return rules
    .map((rule) => {
      const files = optionalFiles.value.filter((f) => (rule.match || []).some((m) => pathMatchesHint(f.relativePath, m)));
      return { ...rule, count: files.length, bytes: bytesOf(files), files: files.map((f) => f.relativePath) };
    })
    .filter((g) => g.count > 0);
});
// Declared choices that apply now: one that `requires` optional files shows only while they are included.
const shownRunOptions = computed(() => (filePrompt.value?.options || [])
  .map((opt) => {
    if (!opt.requires) return { ...opt, rowsAdded: 0 };
    const files = includeOptional.value
      ? optionalFiles.value.filter((f) => pathMatchesHint(f.relativePath, opt.requires)).length
      : 0;
    return files ? { ...opt, rowsAdded: (opt.rows_per_file || 0) * files } : null;
  })
  .filter(Boolean));
function runOptionOn(opt) {
  return opt.key in runOptions.value ? runOptions.value[opt.key] : opt.default === true;
}
function setRunOption(opt, on) {
  runOptions.value = { ...runOptions.value, [opt.key]: on };
}
/** Every declared key; a hidden choice is sent off so it never applies to files that are not loaded. */
function runOptionsBody() {
  const declared = filePrompt.value?.options || [];
  if (!declared.length) return null;
  const shown = new Set(shownRunOptions.value.map((o) => o.key));
  return Object.fromEntries(declared.map((o) => [o.key, shown.has(o.key) && runOptionOn(o)]));
}
function roughRows(n) {
  if (n >= 1e9) return `about ${(n / 1e9).toPrecision(2)} billion rows`;
  if (n >= 1e6) return `about ${(n / 1e6).toPrecision(2)} million rows`;
  if (n >= 1e3) return `about ${Math.round(n / 1e3).toLocaleString()} thousand rows`;
  return `about ${n.toLocaleString()} rows`;
}
const runOptionsRowsAdded = computed(() =>
  shownRunOptions.value.reduce((n, o) => n + (runOptionOn(o) ? o.rowsAdded : 0), 0)
);
const optionalTooBig = computed(
  () => bytesOf(pickedFiles.value) + bytesOf(optionalFiles.value) > MAX_UPLOAD_TOTAL_BYTES
);
const filesToUpload = computed(() => [
  ...pickedFiles.value,
  ...(includeOptional.value && !optionalTooBig.value ? optionalFiles.value : []),
]);
const showImporterSelect = computed(() => {
  if (showSensorCards.value) return false;
  if (!showContributionPicker.value) return false;
  if (!filesFirst.value) return true;
  return manualPick.value || (hasDropped.value && !runSlug.value);
});
// Keep the menu under the drop zone when the user asked for it there — not at the top of the dialog.
const importerSelectBelow = computed(() => {
  if (!showImporterSelect.value || isAnalysis.value || filesFirst.value) return false;
  return Boolean(manualPick.value && fileImporters.value.length > 0);
});
const importerSelectTop = computed(
  () => showImporterSelect.value && !importerSelectBelow.value && !filesFirst.value,
);

const skippedGroups = computed(() => {
  const prompt = filePrompt.value || {};
  const rules = prompt.ignored_files || [];
  const accepted = acceptedExtensions(prompt).map((e) => `.${e}`).join(' and ');
  const groups = new Map();
  const add = (key, label, why, path) => {
    if (!groups.has(key)) groups.set(key, { key, label, why, count: 0, files: [] });
    const g = groups.get(key);
    g.count += 1;
    g.files.push(path);
  };
  for (const f of skippedFiles.value) {
    const rule = rules.find((r) => (r.match || []).some((m) => pathMatchesHint(f.path, m)));
    if (rule) add(`rule:${rule.label}`, rule.label, rule.why, f.path);
    else if (f.reason === 'hidden') add('hidden', 'Hidden system files', 'Files your computer adds (for example .DS_Store), not data.', f.path);
    else if (f.reason === 'size') {
      add(
        'size',
        'Files larger than 1 GB',
        'One file cannot be bigger than one Load (1 GB). Use Prefer the command line, or split the export.',
        f.path,
      );
    }
    else if (f.reason === 'quota') {
      add(
        'quota',
        'Over the 1 GB load cap',
        pickedFiles.value.length
          ? 'This Load stays under 1 GB so the rest of these files are left for another Load of this sensor, or Prefer the command line.'
          : 'This Load is capped at 1 GB. Drop fewer files, load again, or use Prefer the command line.',
        f.path,
      );
    }
    else if (f.reason === 'outside') add('outside', 'Other files', prompt.outside_include || 'Not in the folder this importer reads.', f.path);
    else if (f.reason === 'other_device') {
      add(
        `other:${f.otherSlug || f.otherTitle}`,
        `Files for ${f.otherTitle || 'another device'}`,
        'Not in this load. After this Import finishes, Import… again and drop only that device’s folder (not the whole study dump).',
        f.path,
      );
    }
    else {
      const name = f.path.split('/').pop() || '';
      const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '';
      const known = otherExportFormat(ext);
      if (known) add(`ext:${ext}`, known.label, known.why, f.path);
      else {
        const why = runSlug.value
          ? `This importer reads only ${accepted || '.csv'} files.`
          : 'W4H file importers in this install load CSV (EmbracePlus also zip / Avro). This format is not loaded.';
        add(`ext:${ext}`, ext ? `${ext} files` : 'Files without an extension', why, f.path);
      }
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
});
const skippedTotal = computed(() => skippedFiles.value.length);

const wizardSteps = computed(() =>
  importPlan.value.filter((s) => s.kind === 'load' || s.kind === 'known' || s.kind === 'unknown')
);
const currentWizard = computed(() => wizardSteps.value[wizardIndex.value] || null);
const wizardActive = computed(() => wizardSteps.value.length > 1);
const showSensorCards = computed(
  () => filesFirst.value && hasDropped.value && importPlan.value.length > 0
);
const overviewRows = computed(() => importPlan.value);
const dialogSizeClass = computed(() => (
  isAnalysis.value
    ? 'modal-lg modal-dialog-scrollable'
    : 'modal-xl modal-dialog-centered modal-dialog-scrollable'
));

function peekBelongsToRow(row) {
  if (!peekPath.value || !row) return false;
  if ((row.paths || []).includes(peekPath.value)) return true;
  if ((row.extraPaths || []).includes(peekPath.value)) return true;
  if (!isCurrentLoadRow(row)) return false;
  return pickedFiles.value.some((item) => item.relativePath === peekPath.value)
    || optionalFiles.value.some((item) => item.relativePath === peekPath.value);
}

function sizeOfPath(path) {
  return stagedItems.value.find((row) => row.relativePath === path)?.file?.size || 0;
}

function kindForPath(path, extra = false) {
  return fileKindLabel(path, extra, fileHeadersByPath.value.get(path) || []);
}

function tableRowFromPath(path, kind, optional) {
  return {
    path,
    name: fileName(path),
    folder: fileFolder(path),
    participant: participantKeyFromPath(path) || '—',
    kind,
    optional: Boolean(optional),
    size: sizeOfPath(path),
  };
}

function extraPathsForCurrent() {
  return currentWizard.value?.extraPaths || [];
}

function fileTableRowsForLoad() {
  const rows = [
    ...pickedFiles.value.map((item) => tableRowFromPath(item.relativePath, kindForPath(item.relativePath), false)),
    ...optionalFiles.value.map((item) => tableRowFromPath(item.relativePath, kindForPath(item.relativePath, true), true)),
  ];
  for (const path of extraPathsForCurrent()) {
    rows.push(tableRowFromPath(path, kindForPath(path, true), false));
  }
  return rows;
}

function fileTableRowsForRow(row) {
  if (isCurrentLoadRow(row)) return fileTableRowsForLoad();
  const extra = new Set(row?.extraPaths || []);
  return [...(row?.paths || []), ...(row?.extraPaths || [])].map((path) => (
    tableRowFromPath(
      path,
      row?.kind === 'surveys' && !extra.has(path) ? 'Note' : kindForPath(path, extra.has(path)),
      isAvroPath(path),
    )
  ));
}

function allFileImporterExtensions() {
  const out = new Set();
  for (const c of fileImporters.value) acceptedExtensions(c.file_input).forEach((e) => out.add(e));
  return [...out];
}

const fileAccept = computed(() => {
  const parts = [];
  const exts = choosingImporter.value ? allFileImporterExtensions() : acceptedExtensions(filePrompt.value);
  if (exts.includes('csv')) parts.push('.csv', 'text/csv');
  if (exts.includes('zip')) parts.push('.zip', 'application/zip');
  if (exts.includes('avro')) parts.push('.avro');
  return parts.join(',');
});

const filesButtonLabel = computed(() => {
  if (filePrompt.value?.files_button) return filePrompt.value.files_button;
  return acceptedExtensions(filePrompt.value).includes('zip') ? 'Choose zip files' : 'Choose files';
});

const folderButtonLabel = computed(() => filePrompt.value?.folder_button || 'Choose folder');
// Chrome's own "Upload N files to this site?" prompt (folder picker) can alarm people
// handling PHI; say where the files go. Pilot installs run at 127.0.0.1 (ADR-031).
const siteHost = window.location.hostname;
const servedFromThisComputer = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(siteHost);

const importerBlurb = computed(() => {
  if (!activeContribution.value) {
    return choosingImporter.value
      ? 'Drop your files: W4H suggests the importer from the file names and column headers. Or choose one from the list.'
      : '';
  }
  return filePrompt.value?.summary || '';
});

// Loaded dataset + an importer other than the one that loaded it.
const importerMismatch = computed(() => {
  if (wizardActive.value) return '';
  if (isAnalysis.value || runTargetEmpty.value || !runSlug.value) return '';
  const row = [...props.localRunTargets, ...props.catalogRunTargets].find(
    (d) => d.id === runDatasetId.value
  );
  const last = row?.last_importer_slug;
  if (!last || last === runSlug.value) return '';
  const c = props.contributions.find((x) => x.slug === last);
  return c?.title || row?.last_importer_title || last;
});

const modalTitle = computed(() => {
  if (isAnalysis.value) return 'Run analysis';
  // Files-first: drop detects the importer — title is about loading into this dataset.
  if (contextualRun.value && runTargetEmpty.value) return 'Import into dataset';
  return contextualRun.value ? 'Re-run import' : 'Run a contribution';
});

const fixedDatasetLabel = computed(() => {
  const all = [...props.localRunTargets, ...props.catalogRunTargets];
  const row = all.find((d) => d.id === runDatasetId.value);
  return row?.name || runDatasetId.value || '';
});

const showContributionPicker = computed(() => {
  if (props.contributions.length <= 1) return false;
  if (!contextualRun.value) return true;
  // First load: the admin picks which file importer matches their export.
  if (runTargetEmpty.value) return true;
  return !contextualSlugPinned.value;
});

const showDatasetPicker = computed(() => !contextualRun.value && !isAnalysis.value);

const runButtonLabel = computed(() => {
  if (runInFlight.value) return 'Running…';
  if (runTargetEmpty.value && !isAnalysis.value) {
    const target = fixedDatasetLabel.value || 'this dataset';
    return `Load example into ${target}`;
  }
  if (activeContribution.value?.title) return `Run ${activeContribution.value.title}`;
  return isAnalysis.value ? 'Run analysis' : 'Run import';
});

function withDatasetName(text) {
  const target = fixedDatasetLabel.value || 'this dataset';
  return String(text || '').replaceAll('{dataset}', target);
}

const firstLoadNote = computed(() => {
  const target = fixedDatasetLabel.value || 'this dataset';
  if (choosingImporter.value) {
    return `Nothing is loaded into ${target} until you choose Load. Files are read in your browser to suggest the importer.`;
  }
  return filePrompt.value?.note
    ? withDatasetName(filePrompt.value.note)
    : `Drop your export above to load it into ${target}. The command line is optional. Other datasets stay as they are.`;
});

/** Open the list empty — do not keep a name-keyword or prior-run guess. */
function startManualPick() {
  manualPick.value = true;
  runSlug.value = '';
}

/** After a drop: show the select in the same below-drop slot, keep the recognized choice selected. */
function openImporterPicker() {
  manualPick.value = true;
}

function open(options = {}) {
  manualPick.value = false;
  runError.value = '';
  run.value = null;
  contextualRun.value = Boolean(options.contextual);
  runMode.value = options.mode === 'full' || options.mode === 'update' ? options.mode : 'update';
  confirmFullReimport.value = false;
  dependents.value = null;
  dependentsError.value = '';
  signalsPayload.value = null;
  signalsError.value = '';
  runDatasetId.value =
    options.datasetId ||
    props.localRunTargets.find((d) => d.loaded && !d.read_only)?.id ||
    props.localRunTargets[0]?.id ||
    props.catalogRunTargets[0]?.id ||
    '';
  const datasetRow = [...props.localRunTargets, ...props.catalogRunTargets].find(
    (d) => d.id === runDatasetId.value
  );
  const datasetEmpty = Boolean(datasetRow && datasetRow.table_count === 0);
  contextualSlugPinned.value = Boolean(
    options.slug ||
    (options.contextual &&
      !datasetEmpty &&
      importerSlugForDataset(datasetRow, props.contributions))
  );
  clearPickedFiles();
  // Empty first load stays files-first with no importer chosen — do not preselect
  // from a name keyword (that made "Link … instead" appear before any pick).
  runSlug.value =
    datasetEmpty && !isAnalysis.value
      ? ''
      : resolveRunSlug({
          slug: options.slug,
          datasetId: runDatasetId.value,
          localRunTargets: props.localRunTargets,
          catalogRunTargets: props.catalogRunTargets,
          contributions: props.contributions,
          fallback: true,
        });
  if (props.embedded) {
    panelOpen.value = true;
  } else if (modal) {
    modal.show();
  }
  refreshDependents();
  refreshSignals();
}

function close() {
  if (props.embedded) {
    panelOpen.value = false;
    clearPickedFiles();
    emit('dismiss');
    return;
  }
  modal?.hide();
}

function cancelImport() {
  if (busy.value) return;
  clearPickedFiles();
}

function clearPickedFiles() {
  pickedFiles.value = [];
  optionalFiles.value = [];
  includeOptional.value = false;
  runOptions.value = {};
  skippedNote.value = '';
  skippedFiles.value = [];
  detectNote.value = null;
  detectGroups.value = [];
  stagedItems.value = [];
  importPlan.value = [];
  wizardIndex.value = 0;
  wizardDoneIds.value = [];
  expandedSensorId.value = '';
  dropBlocked.value = false;
  fileError.value = '';
  dragDepth.value = 0;
  closePeek();
}

function entryPath(entry) {
  const file = entry?.file || entry;
  return String(entry?.relativePath || file?.webkitRelativePath || file?.name || '').replace(/\\/g, '/').replace(/^\/+/, '');
}

function pathMatches(rel, hints) {
  const lower = String(rel || '').toLowerCase();
  return (hints || []).some((hint) => hint && lower.includes(String(hint).toLowerCase()));
}

// "Empatica E4 — E4 Connect or research CSVs" → "Empatica E4" for notes.
function shortTitle(c) {
  return String(c?.title || c?.slug || '').split(' — ')[0];
}


function mergeStaged(fileList) {
  const next = [...stagedItems.value];
  for (const entry of fileList || []) {
    const file = entry?.file || entry;
    const rel = entryPath(entry);
    const parts = rel.split('/').filter(Boolean);
    if (!file || parts.some((part) => part === '.' || part === '..' || part.startsWith('.'))) continue;
    const item = { file, relativePath: parts.join('/') };
    const at = next.findIndex((row) => row.relativePath === item.relativePath);
    if (at >= 0) next.splice(at, 1, item);
    else next.push(item);
  }
  stagedItems.value = next;
}

function applyCurrentWizardStep() {
  const step = wizardSteps.value[wizardIndex.value];
  detectNote.value = null;
  fileError.value = '';
  skippedNote.value = '';
  dropBlocked.value = false;
  if (!step) {
    pickedFiles.value = [];
    skippedFiles.value = [];
    optionalFiles.value = [];
    includeOptional.value = false;
    return;
  }
  runSlug.value = step.canLoad && step.importerSlug ? step.importerSlug : '';
  if (!step.canLoad) {
    pickedFiles.value = [];
    skippedFiles.value = [];
    optionalFiles.value = [];
    includeOptional.value = false;
    return;
  }
  const want = new Set(step.paths);
  const entries = stagedItems.value.filter((row) => want.has(row.relativePath));
  const prompt = props.contributions.find((c) => c.slug === runSlug.value)?.file_input || {};
  const include = prompt.include || [];
  const paths = entries.map((row) => row.relativePath);
  const keepIncluded = include.length > 0 && paths.some((rel) => pathMatches(rel, include));
  const next = [];
  const optional = [];
  const skipped = [];
  const optionalRules = prompt.optional_files || [];
  const skip = (path, reason) => {
    if (!skipped.some((x) => x.path === path)) skipped.push({ path, reason });
  };
  for (const item of entries) {
    const rel = item.relativePath;
    const name = (rel.split('/').pop() || '').toLowerCase();
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
    if (optionalRules.some((r) => (r.match || []).some((m) => pathMatchesHint(rel, m)))) {
      optional.push(item);
      continue;
    }
    const allowed = acceptedExtensions(prompt);
    if (!allowed.includes(ext)) {
      skip(rel, 'type');
      continue;
    }
    if (ext === 'csv' && keepIncluded && !pathMatches(rel, include)) {
      skip(rel, 'outside');
      continue;
    }
    next.push(item);
  }
  if (next.length > MAX_PICKED_FILES) {
    pickedFiles.value = [];
    dropBlocked.value = true;
    skippedNote.value = `This folder has ${next.length} files, over the limit of ${MAX_PICKED_FILES}.`;
    return;
  }
  pickedFiles.value = next;
  optionalFiles.value = optional;
  includeOptional.value = false;
  skippedFiles.value = skipped;
  dropBlocked.value = next.length === 0 && optional.length === 0;
}

function goWizard(index) {
  if (busy.value) return;
  const step = wizardSteps.value[index];
  wizardIndex.value = index;
  expandedSensorId.value = step?.id || '';
  run.value = null;
  runError.value = '';
  applyCurrentWizardStep();
}

function toggleSensorCard(row) {
  if (busy.value) return;
  if (expandedSensorId.value === row.id) {
    expandedSensorId.value = '';
    closePeek();
    return;
  }
  closePeek();
  if (row.kind === 'docs' || row.kind === 'surveys') {
    expandedSensorId.value = row.id;
    return;
  }
  const i = wizardSteps.value.findIndex((s) => s.id === row.id);
  if (i >= 0) goWizard(i);
  else expandedSensorId.value = row.id;
}

function skipWizardStep() {
  const step = currentWizard.value;
  if (!step || busy.value) return;
  wizardDoneIds.value = [...new Set([...wizardDoneIds.value, step.id])];
  const next = wizardSteps.value.findIndex((s, i) => i > wizardIndex.value && !wizardDoneIds.value.includes(s.id));
  if (next >= 0) goWizard(next);
  else expandedSensorId.value = '';
}

function onWizardLoadSucceeded() {
  const step = currentWizard.value;
  if (step) wizardDoneIds.value = [...new Set([...wizardDoneIds.value, step.id])];
  const nextLoad = wizardSteps.value.findIndex((s) => s.kind === 'load' && !wizardDoneIds.value.includes(s.id));
  if (nextLoad >= 0) goWizard(nextLoad);
  else expandedSensorId.value = '';
}

async function rebuildWizard() {
  const entries = stagedItems.value;
  if (!entries.length) {
    importPlan.value = [];
    applyCurrentWizardStep();
    return;
  }
  const inspect = [...entries]
    .sort((a, b) => {
      const ac = a.relativePath.toLowerCase().endsWith('.csv') ? 0 : 1;
      const bc = b.relativePath.toLowerCase().endsWith('.csv') ? 0 : 1;
      return ac - bc;
    })
    .slice(0, 800);
  const files = await Promise.all(inspect.map(async (entry) => ({
    path: entry.relativePath,
    headers: await readCsvHeaders(entry.file),
  })));
  fileHeadersByPath.value = new Map(files.map((f) => [f.path, f.headers || []]));
  const seen = new Set(files.map((f) => f.path));
  for (const entry of entries) {
    if (!seen.has(entry.relativePath)) files.push({ path: entry.relativePath, headers: [] });
  }
  const plan = planImportWizard(files, fileImporters.value);
  importPlan.value = plan.steps;
  detectGroups.value = plan.steps
    .filter((s) => s.kind === 'load')
    .map((s) => ({ slug: s.importerSlug, title: s.label, count: s.count }));
  const firstLoad = wizardSteps.value.findIndex((s) => s.kind === 'load' && !wizardDoneIds.value.includes(s.id));
  wizardIndex.value = firstLoad >= 0 ? firstLoad : 0;
  const open = wizardSteps.value[wizardIndex.value] || importPlan.value[0];
  expandedSensorId.value = open?.id || '';
  applyCurrentWizardStep();
}

async function addPickedFiles(fileList) {
  mergeStaged(fileList);
  if (stagedItems.value.length > MAX_PICKED_FILES) {
    pickedFiles.value = [];
    dropBlocked.value = true;
    skippedNote.value = `This folder has ${stagedItems.value.length} files, over the limit of ${MAX_PICKED_FILES}.`;
    return;
  }
  await rebuildWizard();
}


function readAllEntries(dirEntry) {
  return new Promise((resolve, reject) => {
    const reader = dirEntry.createReader();
    const all = [];
    const read = () => {
      reader.readEntries((batch) => {
        if (!batch.length) {
          resolve(all);
          return;
        }
        all.push(...batch);
        read();
      }, reject);
    };
    read();
  });
}

async function filesFromEntry(entry, prefix) {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    return [{ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name }];
  }
  if (!entry.isDirectory) return [];
  const relDir = prefix ? `${prefix}/${entry.name}` : entry.name;
  const children = await readAllEntries(entry);
  const out = [];
  for (const child of children) {
    out.push(...await filesFromEntry(child, relDir));
  }
  return out;
}

async function onDrop(event) {
  dragDepth.value = 0;
  const items = [...(event.dataTransfer?.items || [])];
  const entries = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) {
    const collected = [];
    for (const entry of entries) {
      const nested = await filesFromEntry(entry, '');
      collected.push(...nested);
    }
    if (collected.length) {
      addPickedFiles(collected);
      return;
    }
  }
  addPickedFiles(event.dataTransfer?.files);
}

function onFilePick(event) {
  addPickedFiles(event.target.files);
  event.target.value = '';
}

function removePickedFile(index) {
  const item = pickedFiles.value[index];
  pickedFiles.value = pickedFiles.value.filter((_, i) => i !== index);
  if (item) {
    stagedItems.value = stagedItems.value.filter((row) => row.relativePath !== item.relativePath);
  }
}

async function stagePickedFiles() {
  const created = await api.post(
    `/contributions/${encodeURIComponent(runSlug.value)}/uploads`,
    { dataset_id: runDatasetId.value },
    authHeaders()
  );
  const uploadId = created.data?.upload_id;
  if (!uploadId) throw new Error('Could not start the upload.');
  stagingUploadId = uploadId;
  const list = filesToUpload.value;
  const total = list.length;
  try {
    for (let i = 0; i < total; i += 1) {
      const item = list[i];
      uploading.value = `Uploading ${i + 1} of ${total}…`;
      await api.put(
        `/contributions/uploads/${encodeURIComponent(uploadId)}/body`,
        item.file,
        {
          ...authHeaders(),
          headers: {
            ...authHeaders().headers,
            'Content-Type': 'application/octet-stream',
          },
          params: { name: item.relativePath },
          transformRequest: [(data) => data],
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
        }
      );
    }
  } catch (e) {
    stagingUploadId = null;
    await discardUpload(uploadId, 'upload_failed');
    throw e;
  }
  return uploadId;
}

// Staged files are participant data: never leave them on the server longer than the
// import needs. The API also deletes them after the run and expires leftovers.
let stagingUploadId = null;

async function discardUpload(uploadId, reason = 'cancelled') {
  if (!uploadId) return;
  try {
    await api.delete(`/contributions/uploads/${encodeURIComponent(uploadId)}`, {
      ...authHeaders(),
      params: { reason },
    });
  } catch {
    /* the API expires it on its own */
  }
}

/** Tab closed or dialog removed mid-upload: ask the API to drop what was sent so far. */
function abandonStagingUpload() {
  const id = stagingUploadId;
  if (!id) return;
  stagingUploadId = null;
  try {
    const base = String(api.defaults.baseURL || '').replace(/\/$/, '');
    fetch(`${base}/contributions/uploads/${encodeURIComponent(id)}?reason=cancelled`, {
      method: 'DELETE',
      headers: { authorization: authHeaders().headers.authorization || '' },
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* the API expires it on its own */
  }
}

async function startRun(useFiles = false) {
  if (!runSlug.value || !runDatasetId.value || busy.value || fullReimportBlocked.value) return;
  if (useFiles && !filesToUpload.value.length) return;
  runUsesFiles.value = Boolean(useFiles);
  runError.value = '';
  fileError.value = '';
  run.value = null;
  const isLocal = props.localRunTargets.some((d) => d.id === runDatasetId.value);
  if (!isLocal) emit('dataset-pick', runDatasetId.value);
  let uploadId = null;
  try {
    if (useFiles) uploadId = await stagePickedFiles();
    // Handed to the run: from here the API owns cleanup (after the run, or on a failed start).
    stagingUploadId = null;
    uploading.value = '';
    const body = { dataset_id: runDatasetId.value };
    if (!isAnalysis.value) body.mode = runMode.value;
    if (uploadId) body.upload_id = uploadId;
    const options = isAnalysis.value ? null : runOptionsBody();
    if (options) body.options = options;
    const res = await api.post(
      `/contributions/${runSlug.value}/run`,
      body,
      authHeaders()
    );
    run.value = res.data;
    if (res.data.status === 'succeeded' || res.data.status === 'failed') {
      if (res.data.status === 'succeeded') {
        emit('run-complete', { datasetId: runDatasetId.value, slug: runSlug.value });
        if (!isAnalysis.value) onWizardLoadSucceeded();
      }
    } else {
      pollRun(res.data.id);
    }
  } catch (e) {
    uploading.value = '';
    // The API deletes the upload when it refuses the run; this covers a lost response.
    if (uploadId && !e.response) discardUpload(uploadId, 'start_failed');
    runError.value =
      e.response?.data?.error ||
      e.message ||
      (isAnalysis.value ? 'Could not start the analysis.' : 'Could not start the import.');
  }
}

onMounted(() => {
  if (props.embedded) {
    open({
      datasetId: props.datasetId,
      contextual: true,
      mode: Number(props.tableCount) === 0 ? 'full' : 'update',
    });
    return;
  }
  if (!modalEl.value) return;
  modal = new Modal(modalEl.value);
});

window.addEventListener('pagehide', abandonStagingUpload);

onBeforeUnmount(() => {
  window.removeEventListener('pagehide', abandonStagingUpload);
  abandonStagingUpload();
  stopPolling();
  revokePeekUrl();
  modal?.dispose();
});

defineExpose({ open, close });
</script>

<template>
  <div
    ref="modalEl"
    :class="embedded ? 'import-embed' : 'modal fade'"
    :tabindex="embedded ? undefined : -1"
    :aria-hidden="embedded ? undefined : 'true'"
  >
    <div :class="embedded ? 'import-embed-inner' : ['modal-dialog', dialogSizeClass]">
      <div :class="embedded ? '' : 'modal-content'">
        <div v-if="!embedded" class="modal-header">
          <h5 class="modal-title">{{ modalTitle }}</h5>
          <button type="button" class="btn-close" aria-label="Close" @click="close"></button>
        </div>
        <div :class="embedded ? 'import-embed-body' : 'modal-body'">
          <div v-if="contextualRun && !isAnalysis && !embedded" class="mb-3">
            <div class="small text-muted mb-0">Dataset</div>
            <div class="fw-semibold">{{ fixedDatasetLabel }}</div>
            <div
              v-if="activeContribution && !showContributionPicker"
              class="small text-muted mt-1"
            >
              {{ activeContribution.title || activeContribution.slug }}
              <button
                v-if="contributions.length > 1"
                type="button"
                class="btn btn-link btn-sm p-0 ms-2 align-baseline"
                :disabled="runInFlight"
                @click="contextualSlugPinned = false"
              >
                Change importer
              </button>
            </div>
          </div>

          <div v-if="importerSelectTop" class="mb-3">
            <label class="form-label small mb-0">Importer</label>
            <select v-model="runSlug" class="form-select form-select-sm" :disabled="runInFlight">
              <option v-if="!runSlug" value="" disabled>Choose the importer for your files…</option>
              <option v-for="c in fileImporters" :key="c.slug" :value="c.slug">
                {{ c.title || c.slug }}
              </option>
            </select>
            <p v-if="runTargetEmpty && runSlug" class="small text-muted mt-1 mb-0">
              Choose the importer that matches the files for this dataset.
            </p>
            <div v-else-if="importerMismatch" class="alert alert-warning py-2 small mt-2 mb-0">
              This dataset was loaded with <strong>{{ importerMismatch }}</strong>.
              A different importer adds its own tables next to the existing ones and leaves those in place.
              If those tables are wrong, load into a new dataset and unlink this one in Manage project.
            </div>
          </div>

          <div v-if="showDatasetPicker" class="mb-3">
            <label class="form-label small mb-0">{{ isAnalysis ? 'Dataset to analyze' : 'Dataset to populate' }}</label>
            <select v-model="runDatasetId" class="form-select form-select-sm" :disabled="runInFlight">
              <optgroup v-if="localRunTargets.length" label="Already in this project">
                <option v-for="d in localRunTargets" :key="d.id" :value="d.id">
                  {{ d.name }}{{ d.table_count > 0 ? ' (loaded)' : '' }}
                </option>
              </optgroup>
              <optgroup v-if="catalogRunTargets.length" label="From team catalog">
                <option v-for="d in catalogRunTargets" :key="d.id" :value="d.id">{{ d.name }}</option>
              </optgroup>
            </select>
            <p v-if="!localRunTargets.length && !catalogRunTargets.length" class="small text-muted mt-1 mb-0">
              No writable datasets are available. Create or link one first.
            </p>
          </div>

          <div v-if="isAnalysis && activeIsSql" class="mb-3">
            <div class="small fw-semibold mb-1">Signal mapping</div>
            <div v-if="signalsLoading" class="small text-muted">Loading mapped signals…</div>
            <div v-else-if="signalsError" class="alert alert-warning small mb-0">{{ signalsError }}</div>
            <ul v-else-if="signalsPayload?.signals?.length" class="small mb-0 ps-3">
              <li v-for="sig in signalsPayload.signals" :key="sig.name || sig.signal_type">
                {{ sig.signal_type || sig.name }}
                <span v-if="sig.physical_table" class="text-muted">→ {{ sig.physical_table }}</span>
              </li>
            </ul>
            <p v-else class="small text-muted mb-0">No mapped signals yet. Import data on the dataset page first.</p>
          </div>

          <div v-if="!isAnalysis && runTargetEmpty && !filesFirst && !importerSelectBelow" class="mb-3">
            <p v-if="importerBlurb" class="small mb-2">{{ importerBlurb }}</p>
            <p class="small text-muted mb-0">{{ firstLoadNote }}</p>
          </div>

          <p v-if="!isAnalysis && !runTargetEmpty && activeIsFileImporter && importerBlurb && !filesFirst" class="small mb-3">
            {{ importerBlurb }}
          </p>

          <div v-if="!isAnalysis && !runTargetEmpty" class="mb-3">
            <label class="form-label small mb-0 d-block">Import mode</label>
            <div class="form-check form-check-inline">
              <input
                id="run-mode-update"
                v-model="runMode"
                class="form-check-input"
                type="radio"
                value="update"
                :disabled="runInFlight"
              />
              <label class="form-check-label small" for="run-mode-update">Update</label>
            </div>
            <div class="form-check form-check-inline">
              <input
                id="run-mode-full"
                v-model="runMode"
                class="form-check-input"
                type="radio"
                value="full"
                :disabled="runInFlight"
              />
              <label class="form-check-label small" for="run-mode-full">Full</label>
            </div>
            <p class="small text-muted mb-0">
              <span v-if="runMode === 'full'">
                Empties and reloads the tables <strong>this importer writes</strong> in this dataset —
                use to fix a partial or failed import. Other tables and catalog rows are not changed.
              </span>
              <span v-else>Adds missing rows/tables without touching data already there. Safe to re-run.</span>
            </p>
          </div>

          <div v-if="!isAnalysis && runMode === 'full' && runTargetLoaded" class="mb-3">
            <div v-if="dependentsLoading" class="small text-muted">Checking what else uses this dataset…</div>
            <div v-else-if="dependentsError" class="alert alert-warning small mb-0">
              <p class="mb-1">
                <strong>Could not verify what else uses this dataset</strong> ({{ dependentsError }}).
              </p>
              <div class="form-check">
                <input
                  id="confirm-full-reimport"
                  v-model="confirmFullReimport"
                  class="form-check-input"
                  type="checkbox"
                />
                <label class="form-check-label" for="confirm-full-reimport">
                  I understand and want to proceed anyway.
                </label>
              </div>
            </div>
            <div v-else-if="dependents?.hasDependents" class="alert alert-warning small mb-0">
              <p class="mb-1"><strong>This dataset is used elsewhere.</strong> Full reload replaces its data for everyone.</p>
              <div class="form-check">
                <input
                  id="confirm-full-reimport"
                  v-model="confirmFullReimport"
                  class="form-check-input"
                  type="checkbox"
                />
                <label class="form-check-label" for="confirm-full-reimport">
                  I understand this replaces data other projects/teams depend on.
                </label>
              </div>
            </div>
            <div v-else class="small text-muted">Nothing else is linked to or shares this dataset.</div>
          </div>

          <p v-if="isAnalysis && activeIsSql" class="small text-muted mb-3">
            The API binds roles from this dataset’s mapping and materializes a derived table per the contribution manifest.
          </p>

          <div v-if="showDropZone" class="mb-3">
            <input
              ref="fileInputEl"
              type="file"
              class="visually-hidden"
              multiple
              :accept="fileAccept"
              :disabled="busy"
              @change="onFilePick"
            />
            <input
              ref="folderInputEl"
              type="file"
              class="visually-hidden"
              multiple
              webkitdirectory
              :disabled="busy"
              @change="onFilePick"
            />
            <div
              v-if="!(filesFirst && hasDropped)"
              class="file-drop"
              :class="{ 'file-drop--over': dragOver, 'file-drop--disabled': busy }"
              @dragenter.prevent="dragDepth += 1"
              @dragover.prevent="dragDepth = Math.max(dragDepth, 1)"
              @dragleave.prevent="dragDepth = Math.max(0, dragDepth - 1)"
              @drop.prevent="onDrop"
            >
              <!-- Files-first: keep this copy fixed — do not swap it when an importer is picked from the list. -->
              <template v-if="filesFirst">
                <p class="fw-semibold mb-1">Drop your files or a folder here</p>
                <p class="small text-muted mb-2">W4H autodetects the importer from file names and column headers.</p>
              </template>
              <p v-else class="mb-2">{{ filePrompt?.drop_label || 'Drop files or a folder here' }}</p>
              <div class="d-flex flex-wrap justify-content-center gap-2">
                <button type="button" class="btn btn-sm btn-outline-secondary" :disabled="busy" @click="fileInputEl?.click()">
                  {{ filesFirst ? 'Choose files' : filesButtonLabel }}
                </button>
                <button type="button" class="btn btn-sm btn-outline-secondary" :disabled="busy" @click="folderInputEl?.click()">
                  {{ filesFirst ? 'Choose folder' : folderButtonLabel }}
                </button>
              </div>
              <p class="folder-upload-note small text-muted mb-0 mt-2">
                <i class="bi bi-shield-lock me-1" aria-hidden="true"></i>
                <template v-if="servedFromThisComputer">
                  With <strong>Choose folder</strong>, your browser asks to “upload” the folder. W4H runs on
                  this computer, so the files stay here. Only the file types the importer reads are loaded, and the
                  uploaded copies are deleted after the import.
                </template>
                <template v-else>
                  With <strong>Choose folder</strong>, your browser asks to upload the folder to {{ siteHost }}.
                  Only the file types the importer reads are sent, when you start the load, and they are deleted
                  after the import.
                </template>
                Dragging the folder here skips that question.
              </p>
              <div
                v-if="filesFirst && manualPick && showContributionPicker"
                class="file-drop-importer text-start mt-3"
              >
                <label class="form-label small mb-1" for="import-constrain-importer">Only this importer</label>
                <select
                  id="import-constrain-importer"
                  v-model="runSlug"
                  class="form-select form-select-sm"
                  :disabled="runInFlight"
                >
                  <option value="" disabled>Choose an importer…</option>
                  <option v-for="c in fileImporters" :key="c.slug" :value="c.slug">
                    {{ c.title || c.slug }}
                  </option>
                </select>
                <p class="small text-muted mb-0 mt-2">
                  Drop as usual. Other devices in the folder stay in the list; you Load this one.
                  <button
                    type="button"
                    class="btn btn-link btn-sm p-0 align-baseline"
                    :disabled="busy"
                    @click="manualPick = false; runSlug = ''"
                  >Use autodetection</button>
                  <template v-if="runSlug && canManage && runDatasetId">
                    ·
                    <button
                      type="button"
                      class="btn btn-link btn-sm p-0 align-baseline"
                      :disabled="busy || fullReimportBlocked"
                      @click="startRun(false)"
                    >Load this importer’s sample instead</button>
                  </template>
                </p>
              </div>
              <p
                v-else-if="filesFirst && showContributionPicker"
                class="small text-muted mb-0 mt-2"
              >
                <button
                  type="button"
                  class="btn btn-link btn-sm p-0 align-baseline"
                  :disabled="busy"
                  @click="startManualPick()"
                >
                  Only load one importer…
                </button>
              </p>
              <p v-if="pickedFiles.length > 8" class="small text-start mb-0 mt-2">
                {{ pickedFiles.length }} files ready.
                <button type="button" class="btn btn-link btn-sm p-0 align-baseline" :disabled="busy" @click="clearPickedFiles">Clear</button>
              </p>
              <ul v-else-if="pickedFiles.length" class="file-drop-list list-unstyled mb-0 mt-2 text-start small">
                <li v-for="(item, index) in pickedFiles" :key="item.relativePath" class="d-flex align-items-start gap-2">
                  <span class="file-entry" :title="item.relativePath">
                    <span class="file-entry-name">{{ fileName(item.relativePath) }}</span>
                    <span v-if="fileFolder(item.relativePath)" class="file-entry-folder"><bdi>{{ fileFolder(item.relativePath) }}</bdi></span>
                  </span>
                  <button
                    type="button"
                    class="btn btn-link btn-sm p-0 ms-auto flex-shrink-0"
                    :disabled="busy"
                    @click="removePickedFile(index)"
                  >
                    Remove
                  </button>
                </li>
              </ul>
            </div>
            <!-- After a drop: one list of kinds; open a row for files | preview. -->
            <div v-if="filesFirst && hasDropped" class="drop-summary">
              <p v-if="overviewRows.length > 1" class="small text-muted mb-1">
                Load one device at a time. Open a row to examine its files, then Load.
              </p>
              <div class="import-groups">
                <section
                  v-for="row in overviewRows"
                  :key="row.id"
                  class="import-group"
                  :class="{ 'is-open': expandedSensorId === row.id }"
                >
                  <div class="import-group-head">
                  <button
                    type="button"
                    class="import-group-toggle"
                    :disabled="busy"
                    :aria-expanded="expandedSensorId === row.id ? 'true' : 'false'"
                    @click="toggleSensorCard(row)"
                  >
                    <span class="import-group-title">
                      <i
                        class="bi me-1"
                        :class="expandedSensorId === row.id ? 'bi-chevron-down' : 'bi-chevron-right'"
                        aria-hidden="true"
                      ></i>
                      {{ row.label }}
                    </span>
                    <span class="import-group-meta">
                      <template v-if="row.kind === 'surveys'">
                        {{ row.participantCount || row.participants?.length || 0 }}
                        {{ (row.participantCount || row.participants?.length || 0) === 1 ? 'participant' : 'participants' }}
                        ·
                      </template>
                      <template v-if="row.kind === 'load'">
                        {{ rowCsvCount(row) }} CSV
                        <template v-if="rowOptionalCount(row)">
                          · {{ rowOptionalCount(row) }} raw Avro optional
                        </template>
                      </template>
                      <template v-else>
                        {{ row.count }} {{ row.count === 1 ? 'file' : 'files' }}
                      </template>
                      <template v-if="row.extraPaths?.length">
                        · {{ row.extraPaths.length }} Libre .txt
                      </template>
                      · {{ formatBytes(rowCsvBytes(row)) }}
                      <template v-if="row.kind === 'load' && !wizardDoneIds.includes(row.id)">
                        · ~{{ formatBytes(rowDbBytes(row)) }} in the database
                      </template>
                      <span
                        class="import-group-status"
                        :class="{
                          'text-success': wizardDoneIds.includes(row.id) || row.kind === 'load',
                          'text-muted': row.kind !== 'load' && !wizardDoneIds.includes(row.id),
                        }"
                      >
                        ·
                        <template v-if="wizardDoneIds.includes(row.id)">Done</template>
                        <template v-else-if="row.kind === 'load'">
                          <i class="bi bi-magic me-1" aria-hidden="true"></i>Recognized
                        </template>
                        <template v-else-if="row.kind === 'surveys' || row.kind === 'docs'">Not loaded</template>
                        <template v-else>No importer</template>
                      </span>
                    </span>
                  </button>
                  </div>
                  <div v-if="expandedSensorId === row.id" class="import-workspace">
                    <div v-show="!peekBelongsToRow(row)" class="import-files">
                      <ImportFileTable
                        :rows="fileTableRowsForRow(row)"
                        :peek-path="peekPath"
                        :busy="busy"
                        :show-optional-toggle="isCurrentLoadRow(row) && optionalGroups.length > 0"
                        :include-optional="includeOptional"
                        :optional-count="optionalFiles.length"
                        :optional-bytes="formatBytes(bytesOf(optionalFiles))"
                        :optional-disabled="optionalTooBig"
                        :optional-docs-url="isCurrentLoadRow(row) ? vendorHref(optionalGroups[0]?.docs_url) : ''"
                        :optional-docs-label="optionalGroups[0]?.docs_label || ''"
                        @peek="openPeek"
                        @order="setPeekOrder"
                        @update:include-optional="includeOptional = $event"
                      />
                    </div>
                    <div v-if="peekBelongsToRow(row)" class="import-peek">
                      <FilePeekPane
                        :path="peekPath"
                        :file-number="peekOrder.indexOf(peekPath) + 1"
                        :file-count="peekOrder.length"
                        :kind="peekKind"
                        :columns="peekColumns"
                        :rows="peekRows"
                        :text="peekText"
                        :url="peekUrl"
                        :meta="peekMeta"
                        :busy="peekBusy"
                        :error="peekError"
                        :peek-lines="PEEK_LINES"
                        :signals="peekSignals"
                        :signal="peekSignal"
                        :column-profiles="peekProfiles"
                        :profile-progress="peekProfileProgress"
                        :row-count="peekRowCount"
                        :fetch-rows="peekFetchRows"
                        :has-more="!!peekCursor && !peekCapped"
                        :loading-more="peekLoadingMore"
                        :capped="peekCapped"
                        @more="loadMorePeek"
                        @close="closePeek"
                        @signal="peekSignal = $event; openPeek(peekPath)"
                        @file="stepPeekFile"
                      />
                    </div>
                    <div class="import-workspace-actions">
                      <p v-if="row.kind === 'load' && currentWizard?.id === row.id && importerBlurb" class="small text-muted mb-2">{{ importerBlurb }}</p>
                      <p v-if="row.extraNote || (currentWizard?.id === row.id && filePrompt?.extra_note)" class="small text-muted mb-2">
                        {{ row.extraNote || filePrompt.extra_note }}
                      </p>
                      <template v-if="row.kind === 'load' && currentWizard?.id === row.id">
                        <p v-if="optionalGroups.length" class="small text-muted mb-2">
                          {{ includeOptional ? 'Raw Avro is included in this load.' : 'Raw Avro is not included unless you tick Include in the list.' }}
                        </p>
                        <fieldset v-if="shownRunOptions.length" class="import-run-options mb-2">
                          <legend class="small fw-semibold mb-1">Also load at full resolution (off unless you need them)</legend>
                          <div v-for="opt in shownRunOptions" :key="opt.key" class="form-check small mb-1">
                            <input
                              :id="`run-option-${opt.key}`"
                              class="form-check-input"
                              type="checkbox"
                              :checked="runOptionOn(opt)"
                              :disabled="busy"
                              @change="setRunOption(opt, $event.target.checked)"
                            />
                            <label class="form-check-label" :for="`run-option-${opt.key}`">
                              {{ opt.label }}<span v-if="opt.rowsAdded" class="text-muted"> · adds {{ roughRows(opt.rowsAdded) }}</span>
                            </label>
                            <div v-if="opt.help" class="text-muted">{{ opt.help }}</div>
                          </div>
                          <p v-if="runOptionsRowsAdded" class="small text-muted mb-0">
                            Row counts are estimates from the number of files. Large loads take a while; the progress bar shows each table.
                          </p>
                        </fieldset>
                        <div v-if="skippedTotal" class="small text-muted mb-2">
                          <p v-for="g in skippedGroups" :key="g.key" class="mb-1">
                            {{ g.count }} {{ g.label.toLowerCase() }} — {{ g.why }}
                          </p>
                        </div>
                      </template>
                      <p v-if="vendorDocsForRow(row).length" class="import-group-docs mb-2">
                        <a
                          v-for="doc in vendorDocsForRow(row)"
                          :key="doc.url"
                          :href="doc.url"
                          class="import-group-docs-link small"
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Opens in a new tab"
                        >{{ doc.label }}<i class="bi bi-box-arrow-up-right ms-1" aria-hidden="true"></i></a>
                      </p>
                      <template v-if="row.kind === 'load' && currentWizard?.id === row.id">
                        <div class="d-flex flex-wrap gap-2">
                        <button
                          v-if="filesToUpload.length"
                          type="button"
                          class="btn btn-sm btn-primary"
                          :disabled="!runSlug || !runDatasetId || busy || fullReimportBlocked || !canManage"
                          @click="startRun(true)"
                        >
                          <span v-if="uploading">{{ uploading }}</span>
                          <span v-else-if="runInFlight && runUsesFiles">
                            <span class="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                            Running…
                          </span>
                          <span v-else>
                            Load {{ filesToUpload.length }} {{ filesToUpload.length === 1 ? 'file' : 'files' }}
                            into {{ fixedDatasetLabel || 'this dataset' }}
                          </span>
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm btn-outline-secondary"
                          :disabled="busy"
                          :title="busy ? 'This load has to finish on the server.' : 'Clear these files and return to the drop zone.'"
                          @click="cancelImport"
                        >
                          Cancel
                        </button>
                        </div>
                      </template>
                      <template v-else>
                        <p class="small text-muted mb-2">
                          {{ row.note }}
                          {{ formatBytes(rowBytes(row)) }} on disk; not added to the database.
                        </p>
                        <button
                          type="button"
                          class="btn btn-sm btn-outline-secondary"
                          :disabled="busy"
                          @click="cancelImport"
                        >
                          Cancel
                        </button>
                      </template>
                    </div>
                  </div>
                </section>
              </div>
              <p class="small mb-0 mt-2">
                <button type="button" class="btn btn-link btn-sm p-0 align-baseline" :disabled="busy" @click="fileInputEl?.click()">
                  Add files
                </button>
                ·
                <button type="button" class="btn btn-link btn-sm p-0 align-baseline" :disabled="busy" @click="folderInputEl?.click()">
                  Add a folder
                </button>
                ·
                <button type="button" class="btn btn-link btn-sm p-0 align-baseline" :disabled="busy" @click="cancelImport">
                  Cancel
                </button>
              </p>
            </div>

            <template v-if="!filesFirst">
              <div
                v-if="detectNote"
                class="alert small py-2 mt-2 mb-0 d-flex align-items-start gap-2"
                :class="detectNote.level === 'warning' ? 'alert-warning' : 'alert-info'"
                role="status"
              >
                <span>{{ detectNote.text }}</span>
              </div>
              <div v-if="dropBlocked" class="alert alert-warning small mt-2 mb-0" role="status">
                <strong>No files to load.</strong>
                {{ skippedNote }}
              </div>
              <p v-else-if="skippedNote" class="small text-muted mt-1 mb-0">{{ skippedNote }}</p>
            </template>
            <p v-if="fileError" class="small text-danger mt-1 mb-0" role="status">{{ fileError }}</p>
          </div>

          <div v-if="importerSelectBelow" class="mb-3">
            <label class="form-label small mb-0">
              {{ hasDropped && manualPick ? 'Use a different importer' : 'Importer' }}
            </label>
            <select v-model="runSlug" class="form-select form-select-sm" :disabled="runInFlight">
              <option v-if="!runSlug" value="" disabled>Choose the importer for your files…</option>
              <option v-for="c in fileImporters" :key="c.slug" :value="c.slug">
                {{ c.title || c.slug }}
              </option>
            </select>
            <div v-if="importerMismatch" class="alert alert-warning py-2 small mt-2 mb-0">
              This dataset was loaded with <strong>{{ importerMismatch }}</strong>.
              A different importer adds its own tables next to the existing ones and leaves those in place.
              If those tables are wrong, load into a new dataset and unlink this one in Manage project.
            </div>
            <template v-else-if="runTargetEmpty && runSlug">
              <p v-if="importerBlurb" class="small mb-1 mt-2">{{ importerBlurb }}</p>
              <p
                v-if="filePrompt?.note || !importerBlurb"
                class="small text-muted mb-0"
                :class="{ 'mt-2': !importerBlurb }"
              >{{ firstLoadNote }}</p>
            </template>
          </div>

          <div class="d-flex flex-wrap gap-2">
            <button
              v-if="hasDropped && !showSensorCards"
              type="button"
              class="btn btn-sm btn-outline-secondary"
              :disabled="busy"
              :title="busy ? 'This load has to finish on the server.' : 'Clear these files and return to the drop zone.'"
              @click="cancelImport"
            >
              Cancel
            </button>
            <button
              v-if="!showSensorCards && activeIsFileImporter && filesToUpload.length && currentWizard?.canLoad !== false"
              type="button"
              class="btn btn-sm btn-primary"
              :disabled="!runSlug || !runDatasetId || busy || fullReimportBlocked || !canManage"
              @click="startRun(true)"
            >
              <span v-if="uploading">{{ uploading }}</span>
              <span v-else-if="runInFlight && runUsesFiles">
                <span class="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                Running…
              </span>
              <span v-else>
                Load {{ filesToUpload.length }} {{ filesToUpload.length === 1 ? 'file' : 'files' }}
                <template v-if="activeContribution"> ({{ shortTitle(activeContribution) }})</template>
                into {{ fixedDatasetLabel || 'this dataset' }}
              </span>
            </button>
            <button
              v-if="!filesFirst && !dropBlocked && !filesToUpload.length && !optionalFiles.length && runSlug"
              type="button"
              class="btn btn-sm"
              :class="activeIsFileImporter && pickedFiles.length ? 'btn-outline-secondary' : 'btn-primary'"
              :disabled="!runSlug || !runDatasetId || busy || fullReimportBlocked || !canManage"
              @click="startRun(false)"
            >
              <span v-if="runInFlight && !runUsesFiles">
                <span class="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                Running…
              </span>
              <span v-else>{{ runButtonLabel }}</span>
            </button>
          </div>

          <div v-if="runError" class="alert alert-danger small mt-2 mb-0">{{ runError }}</div>
          <div v-if="run" class="small mt-2">
            <span
              class="badge me-1"
              :class="{
                'text-bg-secondary': run.status === 'queued',
                'text-bg-primary': run.status === 'running',
                'text-bg-success': run.status === 'succeeded',
                'text-bg-danger': run.status === 'failed',
              }"
            >{{ run.status }}</span>

            <div v-if="run.progress?.inserted != null" class="mt-1 text-muted">
              {{ run.progress.inserted }} row(s) added
              <template v-if="run.progress.skipped">
                · {{ run.progress.skipped }} already present, left unchanged
              </template>
              <span v-if="run.progress.physical_table"> → {{ run.progress.physical_table }}</span>
            </div>

            <div v-if="run.progress?.rows_total" class="mt-2">
              <div class="d-flex justify-content-between small text-muted mb-1">
                <span>
                  Table {{ run.progress.signal_index }}/{{ run.progress.signal_count }}:
                  {{ run.progress.signal }}
                </span>
                <span>
                  {{ run.progress.rows_done }}/{{ run.progress.rows_total || '?' }} rows
                  <template v-if="runProgressPct != null"> ({{ runProgressPct }}%)</template>
                </span>
              </div>
              <div class="progress" style="height: 8px" role="progressbar">
                <div
                  class="progress-bar"
                  :class="{ 'progress-bar-striped progress-bar-animated': runInFlight && runProgressPct == null }"
                  :style="{ width: `${runProgressPct ?? 100}%` }"
                />
              </div>
            </div>

            <pre v-if="run.log" ref="runLogEl" class="run-log mt-2 mb-0 p-2 border rounded small">{{ run.log }}</pre>
          </div>

          <details v-if="activeContribution && !isAnalysis" class="small mt-3">
            <summary class="text-muted" style="cursor: pointer">Prefer the command line?</summary>
            <p class="text-muted mb-1 mt-2">
              <template v-if="activeIsFileImporter">
                Point <code>--data-dir</code> at your export. Same API key and access checks.
              </template>
              <template v-else>
                Runnable importers ship <code>run.sh</code> — same API key and access checks.
              </template>
            </p>
            <pre class="run-log mb-1 p-2 border rounded small">W4H_DATASET_ID={{ runDatasetId || '&lt;dataset-id&gt;' }} ./run.sh import --mode {{ runMode === 'full' ? 'replace' : 'append' }}<template v-if="activeIsFileImporter"> --data-dir /path/to/your/export</template></pre>
            <router-link :to="{ name: 'contributionDetail', params: { slug: activeContribution.slug } }">
              View setup instructions →
            </router-link>
          </details>

          <details v-else-if="activeContribution && isAnalysis" class="small mt-3">
            <summary class="text-muted" style="cursor: pointer">Prefer a notebook or CLI?</summary>
            <p class="text-muted mb-1 mt-2">
              Notebooks call
              <code>POST /datasets/:id/contributions/{{ activeContribution.slug }}/sql</code>
              for a direct sync result, or use the contribution repo’s notebook/CLI.
            </p>
            <router-link :to="{ name: 'contributionDetail', params: { slug: activeContribution.slug } }">
              View {{ activeContribution.title }} setup instructions →
            </router-link>
          </details>
        </div>
        <div v-if="!embedded" class="modal-footer">
          <button type="button" class="btn btn-secondary btn-sm" @click="close">Close</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.import-embed {
  border: 0;
  background: transparent;
}

.import-embed-body {
  padding: 0;
}

.import-embed .import-workspace {
  height: max(22rem, calc(100dvh - 11.5rem));
  max-height: none;
}

.import-embed :deep(.file-peek) {
  flex: 1 1 auto;
  min-height: 0;
}

.modal-xl {
  /* Bootstrap only widens .modal-xl from the xl breakpoint (~1200px). */
  /* Loading and peeking at tables: use the whole width of the screen. */
  --bs-modal-width: calc(100vw - 2rem);
  max-width: var(--bs-modal-width);
}

.run-log {
  max-height: 220px;
  overflow-y: auto;
  white-space: pre-wrap;
  font-family: var(--bs-font-monospace);
  background: var(--bs-tertiary-bg, #f8f9fa);
}

.file-drop {
  border: 1px dashed var(--bs-border-color);
  border-radius: 0.375rem;
  padding: 1.35rem 1rem;
  text-align: center;
  background: var(--bs-tertiary-bg);
}

.file-drop--over {
  border-color: var(--w4h-gold, var(--bs-primary));
}

.file-drop--disabled {
  opacity: 0.65;
  pointer-events: none;
}

.file-drop-list {
  max-height: 8rem;
  overflow-x: hidden;
  overflow-y: auto;
}

.file-drop-list li {
  min-width: 0;
  padding: 0.15rem 0;
}

/* Name on top, folder underneath — no sideways scroll; hover title has the full path. */
.file-entry {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1 1 auto;
  line-height: 1.25;
}

.file-entry-name {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-entry-folder {
  color: var(--bs-secondary-color);
  font-size: 0.8125em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  /* Ellipsis on the left; <bdi> keeps the path characters LTR. */
  direction: rtl;
  text-align: left;
}

.file-entry-folder > bdi {
  unicode-bidi: embed;
  direction: ltr;
}

.file-entry-hint {
  color: var(--bs-secondary-color);
  font-size: 0.8125em;
}

.drop-summary-block {
  border: 1px solid var(--bs-border-color);
  border-radius: 0.375rem;
  padding: 0.6rem 0.75rem;
}

.drop-summary-block--warn {
  border-color: var(--bs-warning-border-subtle);
  background: var(--bs-warning-bg-subtle);
}

.drop-summary-block--next {
  border-color: var(--bs-primary-border-subtle, var(--bs-border-color));
  background: var(--bs-primary-bg-subtle, var(--bs-tertiary-bg));
}

.import-groups {
  background: transparent;
}

.import-group + .import-group {
  border-top: 1px solid var(--bs-border-color);
}

.import-group.is-open {
  background: transparent;
}

.import-group-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.35rem 0.85rem;
}

.import-group-toggle {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.25rem 0.75rem;
  flex: 1 1 16rem;
  margin: 0;
  padding: 0.7rem 0;
  border: 0;
  background: transparent;
  text-align: left;
  color: inherit;
}

.import-group-docs {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.5rem 1rem;
  margin: 0;
}

.import-group-docs-link {
  font-weight: 500;
  white-space: nowrap;
}

.import-group-toggle:hover:not(:disabled) {
  color: var(--bs-body-color);
}

.import-group-title {
  font-weight: 600;
}

.import-group-meta {
  font-size: 0.875rem;
  color: var(--bs-secondary-color);
}

.import-workspace {
  display: grid;
  grid-template-columns: 1fr;
  grid-template-rows: minmax(16rem, 1fr) auto;
  height: min(36rem, 70vh);
  margin: 0 0 0.35rem;
  border-top: 1px solid var(--bs-border-color);
  background: transparent;
}

.import-files {
  grid-row: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.import-peek {
  grid-row: 1;
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  /* Never clip the preview mid-row: on a short screen it scrolls instead. */
  overflow-y: auto;
}

/* A preview sizes to its content (15 rows of data); on a short screen the dialog scrolls. */
.import-workspace:has(.import-peek) {
  height: auto;
  grid-template-rows: auto auto;
}

.import-workspace:has(.import-peek) .import-peek {
  overflow: visible;
}

.import-run-options {
  border-top: 1px solid var(--bs-border-color);
  padding-top: 0.5rem;
}

.import-run-options legend {
  float: none;
}

.import-workspace-actions {
  grid-column: 1 / -1;
  padding: 0.65rem 0 0.25rem;
  border-top: 1px solid var(--bs-border-color);
}
</style>
