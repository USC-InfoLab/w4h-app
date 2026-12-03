<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Modal } from 'bootstrap';
import { api, authHeaders } from '@/utils/api';
import { contributionKinds } from '@/utils/contributionKinds';
import { resolveRunSlug, importerSlugForDataset, findLoadedLinkAlternative } from '@/utils/importerSlugForDataset';
import { suggestImporter, readCsvHeaders, pathMatchesHint } from '@/utils/importerDetect';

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
});

const emit = defineEmits(['run-complete', 'dataset-pick', 'link-existing']);

const modalEl = ref(null);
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
let beforeDrop = null;
// Files the person dropped that will not be loaded: { path, reason: 'type' | 'outside' | 'hidden' | 'size' }.
const skippedFiles = ref([]);
// Files-first flow: the importer list stays hidden unless asked for or nothing matched.
const manualPick = ref(false);
// Large files the importer loads only on request (contribution.yaml `optional_files`, e.g. raw Avro).
const optionalFiles = ref([]);
const includeOptional = ref(false);
// Same totals as w4h-api lib/contribution-uploads.js (one load).
const MAX_UPLOAD_TOTAL_BYTES = 1024 ** 3;
// Longest file list drawn under "Show files" (a site folder can hold thousands).
const FILE_LIST_LIMIT = 500;

// Two-line rows: name on top, folder muted underneath (Finder / Drive style).
function fileName(path) {
  return String(path || '').split('/').pop();
}
function fileFolder(path) {
  const parts = String(path || '').split('/');
  return parts.length > 1 ? `${parts.slice(0, -1).join('/')}/` : '';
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
const sampleImporters = computed(() => props.contributions.filter((c) => !isFileImporter(c)));

const activeIsFileImporter = computed(() => isFileImporter(activeContribution.value));

const filePrompt = computed(() => activeContribution.value?.file_input || null);

// No importer chosen yet (empty dataset): still take files and suggest one.
const choosingImporter = computed(
  () => !isAnalysis.value && !runSlug.value && fileImporters.value.length > 0
);

// Your files lead: drop, W4H picks the importer. Keep this chrome (drop zone + dropdown
// underneath) when the admin picks a Sample package from the list too — do not collapse
// the drop zone and jump the menu.
const filesFirst = computed(() => {
  if (isAnalysis.value || !fileImporters.value.length) return false;
  if (choosingImporter.value || activeIsFileImporter.value) return true;
  return Boolean(manualPick.value && runTargetEmpty.value);
});
const showDropZone = computed(
  () => filesFirst.value || activeIsFileImporter.value || choosingImporter.value
);
const hasDropped = computed(
  () => pickedFiles.value.length > 0 || skippedFiles.value.length > 0 || optionalFiles.value.length > 0
);

function bytesOf(list) {
  return list.reduce((sum, item) => sum + (item.file?.size || 0), 0);
}
function formatBytes(n) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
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
const optionalTooBig = computed(
  () => bytesOf(pickedFiles.value) + bytesOf(optionalFiles.value) > MAX_UPLOAD_TOTAL_BYTES
);
const filesToUpload = computed(() => [
  ...pickedFiles.value,
  ...(includeOptional.value && !optionalTooBig.value ? optionalFiles.value : []),
]);
const showImporterSelect = computed(() => {
  if (!showContributionPicker.value) return false;
  if (!filesFirst.value) return true;
  return manualPick.value || (hasDropped.value && !runSlug.value);
});
// Keep the menu under the drop zone when the user asked for it there — not at the top of the dialog.
const importerSelectBelow = computed(() => {
  if (!showImporterSelect.value || isAnalysis.value) return false;
  if (manualPick.value && fileImporters.value.length > 0) return true;
  return filesFirst.value && hasDropped.value && !runSlug.value;
});
const importerSelectTop = computed(() => showImporterSelect.value && !importerSelectBelow.value);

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
    else if (f.reason === 'size') add('size', 'Files over 200 MB', 'Over the per-file upload limit. Load them from the command line instead.', f.path);
    else if (f.reason === 'outside') add('outside', 'Other files', prompt.outside_include || 'Not in the folder this importer reads.', f.path);
    else {
      const name = f.path.split('/').pop() || '';
      const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '';
      add(`ext:${ext}`, ext ? `${ext} files` : 'Files without an extension', `This importer reads only ${accepted || '.csv'} files.`, f.path);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
});
const skippedTotal = computed(() => skippedFiles.value.length);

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

/** Paired sample-data manifest (title / description / vendor) for Sample package rows. */
const activeSamplePackage = computed(() => activeContribution.value?.sample_package || null);

function samplePackageLabel(sp) {
  if (!sp) return '';
  const title = String(sp.title || '').trim().replace(/\s+package$/i, '');
  if (title) return title;
  const vendor = String(sp.vendor || '').trim().replace(/-/g, ' ');
  const format = String(sp.format || '').trim().toUpperCase();
  if (vendor && format) return `${vendor} ${format} sample`;
  return vendor || '';
}

const importerBlurb = computed(() => {
  if (!activeContribution.value) {
    return choosingImporter.value
      ? 'Drop your files: W4H suggests the importer from the file names and column headers. Or choose one from the list.'
      : '';
  }
  // File importers: contribution.yaml files.summary. Sample packages: paired sample manifest.
  if (filePrompt.value?.summary) return filePrompt.value.summary;
  const sp = activeSamplePackage.value;
  if (!sp) return '';
  return sp.description || samplePackageLabel(sp) || sp.title || '';
});

// Loaded dataset + an importer other than the one that loaded it.
const importerMismatch = computed(() => {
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
  if (contextualRun.value && runTargetEmpty.value) return 'Select importer';
  return contextualRun.value ? 'Run import' : 'Run a contribution';
});

const fixedDatasetLabel = computed(() => {
  const all = [...props.localRunTargets, ...props.catalogRunTargets];
  const row = all.find((d) => d.id === runDatasetId.value);
  return row?.name || runDatasetId.value || '';
});

const showContributionPicker = computed(() => {
  if (props.contributions.length <= 1) return false;
  if (!contextualRun.value) return true;
  // First load: the admin picks the importer (their files, or a sample package).
  if (runTargetEmpty.value) return true;
  return !contextualSlugPinned.value;
});

const showDatasetPicker = computed(() => !contextualRun.value && !isAnalysis.value);

const runButtonLabel = computed(() => {
  if (runInFlight.value) return 'Running…';
  if (runTargetEmpty.value && !isAnalysis.value) {
    const target = fixedDatasetLabel.value || 'this dataset';
    if (linkAlternative.value) return `Load a copy into ${target}`;
    return activeIsFileImporter.value ? `Load example into ${target}` : `Load sample into ${target}`;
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
  if (activeIsFileImporter.value) {
    return filePrompt.value?.note
      ? withDatasetName(filePrompt.value.note)
      : `Drop your export above to load it into ${target}. The command line is optional. Other datasets stay as they are.`;
  }
  const sp = activeSamplePackage.value;
  const label = samplePackageLabel(sp) || sp?.title || 'this sample';
  return `Loads the ${label} into ${target}. Other datasets on this project stay as they are.`;
});

/** Only after the user picks a Sample package — never for file importers or an empty choice. */
const linkAlternative = computed(() => {
  if (isAnalysis.value || !runTargetEmpty.value || !runSlug.value) return null;
  const picked = props.contributions.find((c) => c.slug === runSlug.value);
  if (!picked || isFileImporter(picked)) return null;
  return findLoadedLinkAlternative({
    targetDatasetId: runDatasetId.value,
    importerSlug: runSlug.value,
    localRunTargets: props.localRunTargets,
    catalogRunTargets: props.catalogRunTargets,
    contributions: props.contributions,
  });
});

function useLinkAlternative() {
  if (!linkAlternative.value || runInFlight.value) return;
  emit('link-existing', {
    linkId: linkAlternative.value.alreadyLinked ? null : linkAlternative.value.id,
    unlinkId: runDatasetId.value,
    selectId: linkAlternative.value.id,
  });
  close();
}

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
  modal?.show();
  refreshDependents();
  refreshSignals();
}

function close() {
  modal?.hide();
}

function clearPickedFiles() {
  pickedFiles.value = [];
  optionalFiles.value = [];
  includeOptional.value = false;
  skippedNote.value = '';
  skippedFiles.value = [];
  detectNote.value = null;
  beforeDrop = null;
  dropBlocked.value = false;
  fileError.value = '';
  dragDepth.value = 0;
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

async function addPickedFiles(fileList, { detect = true } = {}) {
  const entries = [...(fileList || [])];
  const paths = entries.map(entryPath);
  if (detect) {
    beforeDrop = {
      files: [...pickedFiles.value],
      optional: [...optionalFiles.value],
      skipped: [...skippedFiles.value],
      slug: runSlug.value,
      entries,
    };
  }
  detectNote.value = null;
  if (detect && fileImporters.value.length) {
    // Header lines only, read locally; nothing is uploaded until Load.
    const files = await Promise.all(entries.slice(0, 500).map(async (entry) => {
      const file = entry?.file || entry;
      return { path: entryPath(entry), headers: await readCsvHeaders(file) };
    }));
    const found = suggestImporter(files, fileImporters.value);
    const current = props.contributions.find((c) => c.slug === runSlug.value) || null;
    let target = found.best ? props.contributions.find((c) => c.slug === found.best.slug) : null;
    const hasZip = paths.some((rel) => rel.toLowerCase().endsWith('.zip'));
    if (!target && !found.ambiguous.length && hasZip && !acceptedExtensions(current?.file_input).includes('zip')) {
      // A zip's contents are not visible here; if only one importer takes zips, it is that one.
      const zipImporters = fileImporters.value.filter((c) => acceptedExtensions(c.file_input).includes('zip'));
      if (zipImporters.length === 1) target = zipImporters[0];
    }
    if (target && target.slug !== runSlug.value) {
      const prevTitle = current ? shortTitle(current) : '';
      runSlug.value = target.slug;
      const switchedTitle = shortTitle(target);
      detectNote.value = {
        level: 'info',
        text: prevTitle
          ? `These look like ${switchedTitle} files, so the importer changed from ${prevTitle}.`
          : `These look like ${switchedTitle} files.`,
        undoSlug: prevTitle ? current.slug : '',
        undoTitle: prevTitle,
        recognized: true,
        recognizedSlug: target.slug,
      };
    } else if (found.ambiguous.length) {
      detectNote.value = {
        level: 'warning',
        text: `These files could be for ${found.ambiguous.map((m) => m.title.split(' — ')[0]).join(' or ')}. Choose the importer above.`,
      };
    } else if (!target && current?.file_input) {
      detectNote.value = {
        level: 'warning',
        text: `These files don't look like what ${shortTitle(current)} reads. Check the importer above: it stops without loading anything if it does not recognize the files.`,
      };
    } else if (!target && !current) {
      detectNote.value = {
        level: 'warning',
        text: "W4H couldn't tell which importer these files are for. Choose one above.",
      };
    }
  }
  const prompt = props.contributions.find((c) => c.slug === runSlug.value)?.file_input
    || (choosingImporter.value ? { accept: allFileImporterExtensions() } : {});
  const include = prompt.include || [];
  const keepIncluded = include.length > 0 && paths.some((rel) => pathMatches(rel, include));
  const next = [...pickedFiles.value];
  const optional = [...optionalFiles.value];
  const optionalRules = prompt.optional_files || [];
  let skippedZip = 0;
  let skippedOther = 0;
  let sizeError = '';
  const skipped = [...skippedFiles.value];
  const skip = (path, reason) => {
    if (!skipped.some((x) => x.path === path)) skipped.push({ path, reason });
  };
  for (const entry of entries) {
    const file = entry?.file || entry;
    const rel = entryPath(entry);
    const parts = rel.split('/').filter(Boolean);
    const name = (parts[parts.length - 1] || '').toLowerCase();
    if (!file || parts.some((part) => part === '.' || part === '..' || part.startsWith('.'))) {
      skippedOther += 1;
      skip(rel, 'hidden');
      continue;
    }
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
    if (optionalRules.some((r) => (r.match || []).some((m) => pathMatchesHint(rel, m)))) {
      const item = { file, relativePath: parts.join('/') };
      const at = optional.findIndex((row) => row.relativePath === item.relativePath);
      if (at >= 0) optional.splice(at, 1, item);
      else optional.push(item);
      continue;
    }
    const allowed = acceptedExtensions(prompt);
    if (!allowed.includes(ext)) {
      if (ext === 'zip') skippedZip += 1;
      else skippedOther += 1;
      skip(parts.join('/'), 'type');
      continue;
    }
    if (ext === 'csv' && keepIncluded && !pathMatches(rel, include)) {
      skippedOther += 1;
      skip(parts.join('/'), 'outside');
      continue;
    }
    if (file.size > 200 * 1024 * 1024) {
      sizeError = `"${parts[parts.length - 1]}" exceeds the 200MB per-file limit.`;
      skip(parts.join('/'), 'size');
      continue;
    }
    const item = { file, relativePath: parts.join('/') };
    const existing = next.findIndex((row) => row.relativePath === item.relativePath);
    if (existing >= 0) next.splice(existing, 1, item);
    else next.push(item);
  }
  if (next.length > MAX_PICKED_FILES) {
    pickedFiles.value = [];
    dropBlocked.value = true;
    fileError.value = '';
    skippedNote.value = `This folder has ${next.length} files, over the limit of ${MAX_PICKED_FILES}.`;
    return;
  }
  pickedFiles.value = next;
  optionalFiles.value = optional;
  // Tick the large optional files when the whole load fits in one upload.
  includeOptional.value = optional.length > 0 && bytesOf(next) + bytesOf(optional) <= MAX_UPLOAD_TOTAL_BYTES;
  skippedFiles.value = skipped;
  fileError.value = sizeError;
  const rejected = skippedZip + skippedOther;
  dropBlocked.value = next.length === 0 && optional.length === 0 && rejected > 0;
  if (!rejected) {
    skippedNote.value = '';
    return;
  }
  const bits = [];
  if (skippedZip) bits.push(`${skippedZip} zip ${skippedZip === 1 ? 'file' : 'files'}`);
  if (skippedOther) bits.push(`${skippedOther} ${skippedOther === 1 ? 'file that is' : 'files that are'} not CSV`);
  const why = `Skipped ${bits.join(' and ')}.`;
  if (next.length === 0) {
    const extra = prompt.empty ? ` ${prompt.empty}` : (skippedZip ? ' Unzip the export and drop the folder of CSVs.' : '');
    skippedNote.value = `${why}${extra}`.trim();
    return;
  }
  skippedNote.value = prompt.ignored && skippedOther
    ? `Ignoring ${skippedOther} ${skippedOther === 1 ? 'file' : 'files'}. ${prompt.ignored}`
    : why;
}

function undoImporterSwitch() {
  const undo = detectNote.value?.undoSlug;
  if (!undo || !beforeDrop) return;
  const { files, optional, skipped, entries } = beforeDrop;
  pickedFiles.value = files;
  optionalFiles.value = optional;
  skippedFiles.value = skipped;
  runSlug.value = undo;
  addPickedFiles(entries, { detect: false });
  detectNote.value = null;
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
  pickedFiles.value = pickedFiles.value.filter((_, i) => i !== index);
}

async function stagePickedFiles() {
  const created = await api.post(
    `/contributions/${encodeURIComponent(runSlug.value)}/uploads`,
    { dataset_id: runDatasetId.value },
    authHeaders()
  );
  const uploadId = created.data?.upload_id;
  if (!uploadId) throw new Error('Could not start the upload.');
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
    try {
      await api.delete(`/contributions/uploads/${encodeURIComponent(uploadId)}`, authHeaders());
    } catch {
      /* the staged folder expires on its own */
    }
    throw e;
  }
  return uploadId;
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
    uploading.value = '';
    const body = { dataset_id: runDatasetId.value };
    if (!isAnalysis.value) body.mode = runMode.value;
    if (uploadId) body.upload_id = uploadId;
    const res = await api.post(
      `/contributions/${runSlug.value}/run`,
      body,
      authHeaders()
    );
    run.value = res.data;
    if (res.data.status === 'succeeded' || res.data.status === 'failed') {
      if (res.data.status === 'succeeded') {
        emit('run-complete', { datasetId: runDatasetId.value, slug: runSlug.value });
      }
    } else {
      pollRun(res.data.id);
    }
  } catch (e) {
    uploading.value = '';
    runError.value =
      e.response?.data?.error ||
      e.message ||
      (isAnalysis.value ? 'Could not start the analysis.' : 'Could not start the import.');
  }
}

onMounted(() => {
  if (!modalEl.value) return;
  modal = new Modal(modalEl.value);
});

onBeforeUnmount(() => {
  stopPolling();
  modal?.dispose();
});

defineExpose({ open, close });
</script>

<template>
  <div class="modal fade" tabindex="-1" ref="modalEl" aria-hidden="true">
    <div class="modal-dialog">
      <div class="modal-content">
        <div class="modal-header">
          <h5 class="modal-title">{{ modalTitle }}</h5>
          <button type="button" class="btn-close" aria-label="Close" @click="close"></button>
        </div>
        <div class="modal-body">
          <div v-if="contextualRun && !isAnalysis" class="mb-3">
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
              <optgroup v-if="fileImporters.length" label="Your files">
                <option v-for="c in fileImporters" :key="c.slug" :value="c.slug">
                  {{ c.title || c.slug }}
                </option>
              </optgroup>
              <optgroup v-if="sampleImporters.length" label="Sample package">
                <option v-for="c in sampleImporters" :key="c.slug" :value="c.slug">
                  {{ samplePackageLabel(c.sample_package) || c.title || c.slug }}
                </option>
              </optgroup>
            </select>
            <p v-if="runTargetEmpty && runSlug" class="small text-muted mt-1 mb-0">
              Choose the importer that matches the files for this dataset.
            </p>
            <div v-else-if="importerMismatch" class="alert alert-warning py-2 small mt-2 mb-0">
              This dataset was loaded with <strong>{{ importerMismatch }}</strong>.
              A different importer adds its own tables next to the existing ones and leaves those in place.
              If those tables are wrong, load into a new dataset and unlink this one in project Settings.
            </div>
          </div>

          <div
            v-if="linkAlternative && !isAnalysis"
            class="alert alert-info py-2 small mb-3"
          >
            <p class="mb-2">
              <strong>{{ linkAlternative.name }}</strong>
              already has this sample loaded
              {{ linkAlternative.alreadyLinked ? 'on this project' : 'in your team catalog' }}.
              Link that catalog row instead of loading a second copy into
              <strong>{{ fixedDatasetLabel }}</strong>
              — each catalog row owns its own tables, so running the importer here duplicates the data.
            </p>
            <button
              type="button"
              class="btn btn-sm btn-primary"
              :disabled="runInFlight"
              @click="useLinkAlternative"
            >
              Link {{ linkAlternative.name }} instead
            </button>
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
            <p v-else class="small text-muted mb-0">No mapped signals yet — load data on the Project datasets tab first.</p>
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
                <p class="small text-muted mb-2">W4H recognizes the device from the file names and columns, and picks the importer.</p>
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
            <!-- After a drop: what was recognized, what loads, what does not and why. -->
            <div v-if="filesFirst && hasDropped" class="drop-summary">
              <div v-if="activeContribution" class="mb-2">
                <div class="small text-muted">Importer</div>
                <div class="fw-semibold">{{ activeContribution.title || activeContribution.slug }}</div>
                <div
                  v-if="detectNote?.recognized && runSlug === detectNote.recognizedSlug"
                  class="small text-success"
                >
                  <i class="bi bi-magic me-1" aria-hidden="true"></i>Recognized from your files
                </div>
                <p v-if="importerBlurb" class="small mb-0 mt-1">{{ importerBlurb }}</p>
              </div>
              <div
                v-if="detectNote && (detectNote.level === 'warning' || detectNote.undoSlug)"
                class="alert small py-2 mb-2 d-flex align-items-start gap-2"
                :class="detectNote.level === 'warning' ? 'alert-warning' : 'alert-info'"
                role="status"
              >
                <span>{{ detectNote.text }}</span>
                <button
                  v-if="detectNote.undoSlug"
                  type="button"
                  class="btn btn-link btn-sm p-0 ms-auto flex-shrink-0 align-baseline"
                  :disabled="busy"
                  @click="undoImporterSwitch"
                >
                  Use {{ detectNote.undoTitle }}
                </button>
              </div>

              <div v-if="pickedFiles.length" class="drop-summary-block mb-2">
                <div class="fw-semibold">
                  <template v-if="runSlug">
                    <i class="bi bi-check-circle text-success me-1" aria-hidden="true"></i>
                    {{ pickedFiles.length }} {{ pickedFiles.length === 1 ? 'file loads' : 'files load' }}
                    into {{ fixedDatasetLabel || 'this dataset' }}
                  </template>
                  <template v-else>
                    {{ pickedFiles.length }} {{ pickedFiles.length === 1 ? 'file' : 'files' }} ready.
                    Choose the importer above to load {{ pickedFiles.length === 1 ? 'it' : 'them' }}.
                  </template>
                </div>
                <p v-if="filePrompt?.note" class="small text-muted mb-1 mt-1">{{ withDatasetName(filePrompt.note) }}</p>
                <details class="small">
                  <summary class="text-muted">Show files</summary>
                  <ul class="file-drop-list list-unstyled mb-0 mt-1">
                    <li v-for="item in pickedFiles" :key="item.relativePath">
                      <span class="file-entry" :title="item.relativePath">
                        <span class="file-entry-name">{{ fileName(item.relativePath) }}</span>
                        <span v-if="fileFolder(item.relativePath)" class="file-entry-folder"><bdi>{{ fileFolder(item.relativePath) }}</bdi></span>
                      </span>
                    </li>
                  </ul>
                </details>
              </div>
              <div v-else-if="!optionalFiles.length" class="drop-summary-block drop-summary-block--warn mb-2">
                <div class="fw-semibold">Nothing here can be loaded<template v-if="activeContribution"> by this importer</template>.</div>
                <p v-if="filePrompt?.empty" class="small mb-0 mt-1">{{ filePrompt.empty }}</p>
              </div>

              <div v-for="g in optionalGroups" :key="g.label" class="drop-summary-block mb-2">
                <div class="form-check mb-1">
                  <input
                    :id="`optional-${g.label}`"
                    v-model="includeOptional"
                    class="form-check-input"
                    type="checkbox"
                    :disabled="busy || optionalTooBig"
                  />
                  <label class="form-check-label fw-semibold" :for="`optional-${g.label}`">
                    Also load {{ g.label }}: {{ g.count }} {{ g.count === 1 ? 'file' : 'files' }}, {{ formatBytes(g.bytes) }}
                  </label>
                </div>
                <p class="small mb-1">{{ g.why }}</p>
                <details class="small mb-1">
                  <summary class="text-muted">Show files</summary>
                  <ul class="file-drop-list list-unstyled mb-0 mt-1">
                    <li v-for="f in g.files.slice(0, FILE_LIST_LIMIT)" :key="f">
                      <span class="file-entry" :title="f">
                        <span class="file-entry-name">{{ fileName(f) }}</span>
                        <span v-if="fileFolder(f)" class="file-entry-folder"><bdi>{{ fileFolder(f) }}</bdi></span>
                      </span>
                    </li>
                    <li v-if="g.files.length > FILE_LIST_LIMIT" class="text-muted">
                      and {{ g.files.length - FILE_LIST_LIMIT }} more
                    </li>
                  </ul>
                </details>
                <p v-if="optionalTooBig" class="small text-warning-emphasis mb-0">
                  With them this load is {{ formatBytes(bytesOf(pickedFiles) + bytesOf(optionalFiles)) }}, over the
                  {{ formatBytes(MAX_UPLOAD_TOTAL_BYTES) }} limit for one load, so they are left out. Drop fewer participants
                  or days at a time, or load them from the command line (below).
                </p>
                <p v-else class="small text-muted mb-0">
                  Uploading them adds {{ formatBytes(g.bytes) }}; the run takes longer.
                </p>
              </div>

              <div v-if="skippedTotal" class="drop-summary-block drop-summary-block--warn mb-2">
                <div class="fw-semibold">
                  <i class="bi bi-exclamation-triangle me-1" aria-hidden="true"></i>
                  {{ skippedTotal }} {{ skippedTotal === 1 ? "file won't" : "files won't" }} be loaded
                </div>
                <ul class="list-unstyled small mb-0 mt-1">
                  <li v-for="g in skippedGroups" :key="g.key" class="mt-1">
                    <strong>{{ g.label }}</strong> ({{ g.count }})<span v-if="g.why"> — {{ g.why }}</span>
                    <details class="mt-1">
                      <summary class="text-muted">Show files</summary>
                      <ul class="file-drop-list list-unstyled mb-0 mt-1">
                        <li v-for="f in g.files.slice(0, FILE_LIST_LIMIT)" :key="f">
                          <span class="file-entry" :title="f">
                            <span class="file-entry-name">{{ fileName(f) }}</span>
                            <span v-if="fileFolder(f)" class="file-entry-folder"><bdi>{{ fileFolder(f) }}</bdi></span>
                          </span>
                        </li>
                        <li v-if="g.files.length > FILE_LIST_LIMIT" class="text-muted">
                          and {{ g.files.length - FILE_LIST_LIMIT }} more
                        </li>
                      </ul>
                    </details>
                  </li>
                </ul>
              </div>

              <p class="small mb-0">
                <button type="button" class="btn btn-link btn-sm p-0 align-baseline" :disabled="busy" @click="fileInputEl?.click()">
                  Add files
                </button>
                ·
                <button type="button" class="btn btn-link btn-sm p-0 align-baseline" :disabled="busy" @click="folderInputEl?.click()">
                  Add a folder
                </button>
                ·
                <button type="button" class="btn btn-link btn-sm p-0 align-baseline" :disabled="busy" @click="clearPickedFiles">
                  Start over
                </button>
              </p>
            </div>

            <!-- Same slot for both paths: link stays under the drop/summary; the select opens here (not at the top). -->
            <p
              v-if="filesFirst && !manualPick && showContributionPicker"
              class="small text-muted mt-2 mb-0 text-center"
            >
              <button
                type="button"
                class="btn btn-link btn-sm p-0 align-baseline"
                :disabled="busy"
                @click="hasDropped ? openImporterPicker() : startManualPick()"
              >
                {{ hasDropped ? 'Choose a different importer' : 'Choose the importer yourself' }}
              </button>
            </p>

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
            <p v-if="fileError" class="small text-danger mt-1 mb-0">{{ fileError }}</p>
          </div>

          <div v-if="importerSelectBelow" class="mb-3">
            <label class="form-label small mb-0">
              {{ hasDropped && manualPick ? 'Use a different importer' : 'Importer' }}
            </label>
            <select v-model="runSlug" class="form-select form-select-sm" :disabled="runInFlight">
              <option v-if="!runSlug" value="" disabled>Choose the importer for your files…</option>
              <optgroup v-if="fileImporters.length" label="Your files">
                <option v-for="c in fileImporters" :key="c.slug" :value="c.slug">
                  {{ c.title || c.slug }}
                </option>
              </optgroup>
              <optgroup v-if="sampleImporters.length" label="Sample package">
                <option v-for="c in sampleImporters" :key="c.slug" :value="c.slug">
                  {{ samplePackageLabel(c.sample_package) || c.title || c.slug }}
                </option>
              </optgroup>
            </select>
            <div v-if="importerMismatch" class="alert alert-warning py-2 small mt-2 mb-0">
              This dataset was loaded with <strong>{{ importerMismatch }}</strong>.
              A different importer adds its own tables next to the existing ones and leaves those in place.
              If those tables are wrong, load into a new dataset and unlink this one in project Settings.
            </div>
            <template v-else-if="runTargetEmpty && runSlug">
              <p v-if="importerBlurb" class="small mb-1 mt-2">{{ importerBlurb }}</p>
              <p
                v-if="filePrompt?.note || activeSamplePackage || !importerBlurb"
                class="small text-muted mb-0"
                :class="{ 'mt-2': !importerBlurb }"
              >{{ firstLoadNote }}</p>
            </template>
          </div>

          <div class="d-flex flex-wrap gap-2">
            <button
              v-if="activeIsFileImporter && filesToUpload.length"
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
              <span v-else>Load {{ filesToUpload.length }} {{ filesToUpload.length === 1 ? 'file' : 'files' }} into {{ fixedDatasetLabel || 'this dataset' }}</span>
            </button>
            <button
              v-if="!dropBlocked && !filesToUpload.length && !optionalFiles.length && runSlug && (!filesFirst || manualPick)"
              type="button"
              class="btn btn-sm"
              :class="activeIsFileImporter && pickedFiles.length ? 'btn-outline-secondary' : (linkAlternative && !isAnalysis ? 'btn-outline-secondary' : 'btn-primary')"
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
              {{ run.progress.inserted }} row(s) materialized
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
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary btn-sm" @click="close">Close</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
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
  padding: 0.9rem 0.75rem;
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

.drop-summary-block {
  border: 1px solid var(--bs-border-color);
  border-radius: 0.375rem;
  padding: 0.6rem 0.75rem;
}

.drop-summary-block--warn {
  border-color: var(--bs-warning-border-subtle);
  background: var(--bs-warning-bg-subtle);
}
</style>
