<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import SignalProvenanceList from '@/components/project/SignalProvenanceList.vue';
import DatasetClearDataModal from '@/components/dataset/DatasetClearDataModal.vue';
import { api, authHeaders } from '@/utils/api';
import { isImporterContribution } from '@/utils/contributionKinds';
import RunContributionDialog from '@/components/project/RunContributionDialog.vue';

const props = defineProps({
  datasets: { type: Array, default: () => [] },
  canManage: { type: Boolean, default: false },
  addableDatasets: { type: Array, default: () => [] },
  datasetToAdd: { type: String, default: '' },
  newDatasetName: { type: String, default: '' },
  savingDatasets: { type: Boolean, default: false },
  hasTeam: { type: Boolean, default: true },
  projectId: { type: String, default: '' },
});

const emit = defineEmits([
  'replace-linked-datasets',
  'update:datasetToAdd',
  'update:newDatasetName',
  'dataset-pick',
  'create-dataset',
  'dataset-run-complete',
]);

const ADD_ID = '__add__';

const selectedId = ref('');
const pendingSelectId = ref('');
const keptTrayIds = ref(new Set());

function onCreateNameInput(event) {
  emit('update:newDatasetName', event.target.value);
}

function onCreateSelect(event) {
  const value = event.target.value;
  emit('update:datasetToAdd', value);
  if (value && value !== '__new__') {
    linkCatalogDataset(value);
  }
}

const runnableContributions = ref([]);

onMounted(async () => {
  try {
    const res = await api.get('/contributions', authHeaders());
    // Select importer… is for file importers only (drop your export). Sample-data
    // packages stay in Contributions / git for broader sharing — not this dialog.
    runnableContributions.value = (res.data || []).filter(
      (c) => c.runnable && isImporterContribution(c) && c.file_input
    );
  } catch {
    runnableContributions.value = [];
  }
});

const importPanelOpen = ref(false);

function openRunDialog() {
  if (!selected.value || selected.value.read_only) return;
  importPanelOpen.value = !importPanelOpen.value;
}

function onRunComplete({ datasetId }) {
  if (datasetId) selectedId.value = datasetId;
  emit('dataset-run-complete');
}

function onLinkExisting({ linkId, unlinkId, selectId }) {
  emit('replace-linked-datasets', {
    linkId: linkId || null,
    unlinkId: unlinkId || null,
    archiveUnlinkIfEmpty: true,
  });
  if (selectId) selectedId.value = selectId;
}

function summaryOf(row) {
  const raw = row?.summary;
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return typeof raw === 'object' ? raw : null;
}

function formatApproxNumber(value, approx = false) {
  if (value == null || value === '') return '';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  const abs = Math.abs(n);
  let text;
  if (abs >= 1e9) text = `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
  else if (abs >= 1e6) text = `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  else if (abs >= 1e3) text = `${(n / 1e3).toFixed(0)}k`;
  else text = String(Math.round(n));
  return (approx || abs >= 1e6) && abs > 0 ? `~${text}` : text;
}

function formatDateRange(summary) {
  if (!summary) return '';
  if (summary.date_range) return String(summary.date_range);
  const start = summary.date_start || summary.start_date;
  const end = summary.date_end || summary.end_date;
  if (!start && !end) return '';
  const fmt = (v) => {
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return String(v);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short' });
  };
  if (start && end) return `${fmt(start)} – ${fmt(end)}`;
  return fmt(start || end);
}

function relativeFreshness(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 0) return 'Updated just now';
  const mins = Math.round(diffMs / 60000);
  if (mins < 60) return `Updated ${mins <= 1 ? 'just now' : `${mins} minutes ago`}`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `Updated ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `Updated ${days} day${days === 1 ? '' : 's'} ago`;
}

function signalLabel(name) {
  return String(name || '').replace(/[_-]+/g, ' ');
}

function mapDatasetRow(d) {
  const summary = summaryOf(d);
  const tableCount = Number(d.table_count ?? summary?.table_count ?? 0);
  const physicalTableCount = Number(d.physical_table_count ?? summary?.physical_table_count ?? 0);
  return {
    id: String(d.id || d.dataset_id || ''),
    name: d.name || d.id || 'Dataset',
    description: d.description || '',
    summary,
    summary_updated_at: d.summary_updated_at || null,
    table_count: tableCount,
    physical_table_count: physicalTableCount,
    read_only: Boolean(d.read_only),
    origin: d.origin || '',
    source_label: d.source_label || '',
    last_importer_slug: d.last_importer_slug || null,
    last_importer_title: d.last_importer_title || null,
    signals: Array.isArray(d.signals) ? d.signals : [],
    loaded: physicalTableCount > 0 || tableCount > 0,
  };
}

const orderedDatasets = computed(() => {
  const rows = [...(props.datasets || [])].map(mapDatasetRow);
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return rows;
});

const catalogRows = computed(() => {
  const rows = [...(props.addableDatasets || [])].map(mapDatasetRow);
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return rows;
});

const selected = computed(() => {
  const id = selectedId.value;
  return orderedDatasets.value.find((d) => d.id === id) || null;
});

const localRunTargets = computed(
  () => orderedDatasets.value.filter((d) => !d.read_only)
);

const catalogRunTargets = computed(() =>
  catalogRows.value
    .filter((d) => !d.read_only)
    .map((d) => ({
      id: d.id,
      name: d.name,
      description: d.description,
      table_count: d.table_count,
      read_only: d.read_only,
      last_importer_slug: d.last_importer_slug,
    }))
);

const importActionLabel = computed(() => {
  if (importPanelOpen.value) return 'Hide import';
  return 'Re-run import';
});

function canRunImportOnRow(row) {
  return Boolean(
    props.canManage &&
    runnableContributions.value.length &&
    row &&
    !row.read_only &&
    localRunTargets.value.some((d) => d.id === row.id)
  );
}

function canClearRow(row) {
  return Boolean(props.canManage && row && !row.read_only && !isRowEmpty(row));
}

const clearModal = ref(null);
const clearTarget = ref(null);

function openClearModal(row) {
  if (!canClearRow(row)) return;
  clearTarget.value = row;
  clearModal.value?.open();
}

function onCleared() {
  clearTarget.value = null;
  emit('dataset-run-complete');
}

function isRowEmpty(row) {
  return Boolean(row && Number(row.table_count) === 0);
}

function showImportOnRow(row) {
  if (!canRunImportOnRow(row)) return false;
  if (isRowEmpty(row)) return true;
  return selectedId.value === row.id && importPanelOpen.value;
}

function rowCohorts(row) {
  const list = row?.summary?.cohorts;
  return Array.isArray(list) && list.length ? list : [];
}

function rowCoverage(row) {
  const list = row?.summary?.coverage;
  return Array.isArray(list) && list.length ? list : [];
}

watch(
  () => selected.value?.id,
  () => {
    importPanelOpen.value = false;
  },
);

function datasetSourceCaption(row) {
  if (!row) return '';
  if (row.read_only) return row.source_label || row.origin || 'W4H Samples';
  const label = String(row.source_label || '').trim();
  if (!label || label === 'This team') return '';
  return label;
}

function rowIndicators(row) {
  const s = row?.summary || {};
  const items = [];
  if (s.participants != null) {
    const n = Number(s.participants);
    items.push({
      key: 'participants',
      value: formatApproxNumber(s.participants),
      label: n === 1 ? 'participant' : 'participants',
    });
  }
  if (s.observations != null) {
    items.push({
      key: 'observations',
      value: formatApproxNumber(s.observations, s.observations_approx !== false),
      label: 'obs',
    });
  }
  if (s.participant_days != null) {
    items.push({
      key: 'days',
      value: formatApproxNumber(s.participant_days),
      label: 'days',
    });
  }
  const range = formatDateRange(s);
  if (range) {
    items.push({ key: 'range', value: range, label: '' });
  }
  return items;
}

function toggleOpen(id) {
  if (selectedId.value === id) {
    selectedId.value = '';
    return;
  }
  selectedId.value = id;
  if (id && id !== ADD_ID) {
    const next = new Set(keptTrayIds.value);
    next.add(id);
    keptTrayIds.value = next;
  }
}

function trayKept(id) {
  return selectedId.value === id || keptTrayIds.value.has(id);
}

function linkCatalogDataset(id) {
  const nextId = String(id || '');
  if (!nextId || nextId === '__new__') return;
  pendingSelectId.value = nextId;
  emit('dataset-pick', nextId);
  emit('update:datasetToAdd', '');
}

let knownIds = new Set();

function selectDefault() {
  const rows = orderedDatasets.value;
  const nextIds = new Set(rows.map((r) => r.id));

  if (pendingSelectId.value) {
    const pending = pendingSelectId.value;
    if (rows.some((r) => r.id === pending)) {
      selectedId.value = pending;
      pendingSelectId.value = '';
      knownIds = nextIds;
      return;
    }
  }

  if (selectedId.value === ADD_ID) {
    const addedId = rows.find((r) => !knownIds.has(r.id))?.id;
    knownIds = nextIds;
    if (addedId) selectedId.value = addedId;
    return;
  }

  knownIds = nextIds;
  if (!rows.length) {
    selectedId.value = props.canManage ? ADD_ID : '';
    return;
  }
  if (selectedId.value && rows.some((r) => r.id === selectedId.value)) {
    return;
  }
  selectedId.value = rows[0].id;
}

watch(
  () => props.datasets,
  () => selectDefault(),
  { immediate: true, deep: true }
);
</script>

<template>
  <div v-if="orderedDatasets.length === 0 && !canManage" class="card p-3">
    <h5 class="card-title mb-2">Project datasets</h5>
    <p class="text-muted mb-0">None yet. A project Admin adds them.</p>
  </div>

  <div v-else class="card overflow-hidden">
    <div class="p-3 border-bottom">
      <h5 class="mb-1">Project datasets</h5>
      <p class="small text-muted mb-0">
        Open a dataset to import files or review coverage.
      </p>
    </div>

    <div class="dataset-accordion">
      <div
        v-for="row in orderedDatasets"
        :key="row.id"
        class="dataset-accordion__item"
        :class="{ 'dataset-accordion__item--open': selectedId === row.id }"
      >
        <button
          type="button"
          class="dataset-accordion__heading"
          :aria-expanded="selectedId === row.id ? 'true' : 'false'"
          :aria-controls="`dataset-tray-${row.id}`"
          @click="toggleOpen(row.id)"
        >
          <i class="bi bi-database text-muted flex-shrink-0" aria-hidden="true"></i>
          <div class="min-w-0 flex-grow-1">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <span class="fw-semibold text-truncate">{{ row.name }}</span>
              <span v-if="row.read_only" class="badge text-bg-info">Read-only sample</span>
              <span v-else-if="row.loaded" class="badge text-bg-success">
                {{ row.table_count }} {{ row.table_count === 1 ? 'table' : 'tables' }}
              </span>
              <span v-else class="badge text-bg-warning">Needs ingest</span>
            </div>
            <div v-if="rowIndicators(row).length" class="dataset-indicators">
              <span
                v-for="item in rowIndicators(row)"
                :key="item.key"
                class="dataset-indicator"
              >
                <span class="dataset-indicator__value">{{ item.value }}</span>
                <span v-if="item.label" class="dataset-indicator__label">{{ item.label }}</span>
              </span>
            </div>
          </div>
          <i
            class="bi flex-shrink-0 dataset-accordion__chevron"
            :class="selectedId === row.id ? 'bi-chevron-up' : 'bi-chevron-down'"
            aria-hidden="true"
          ></i>
        </button>

        <div
          v-if="trayKept(row.id)"
          v-show="selectedId === row.id"
          :id="`dataset-tray-${row.id}`"
          class="dataset-accordion__tray"
        >
          <RunContributionDialog
            v-if="showImportOnRow(row) && isRowEmpty(row)"
            embedded
            variant="import"
            :dataset-id="row.id"
            :table-count="Number(row.table_count || 0)"
            :contributions="runnableContributions"
            :local-run-targets="localRunTargets"
            :catalog-run-targets="catalogRunTargets"
            :can-manage="canManage"
            :project-id="projectId"
            @run-complete="onRunComplete"
            @dataset-pick="emit('dataset-pick', $event)"
            @link-existing="onLinkExisting"
            @dismiss="importPanelOpen = false"
          />

          <div
            v-if="
              datasetSourceCaption(row) ||
              row.description ||
              row.last_importer_title ||
              row.signals.length
            "
            class="mb-2"
          >
            <div v-if="datasetSourceCaption(row)" class="small text-muted">
              {{ datasetSourceCaption(row) }}
            </div>
            <p v-if="row.description" class="small mb-0 mt-1">{{ row.description }}</p>
            <p v-if="row.last_importer_title" class="small mb-0 mt-1">
              Loaded with <strong>{{ row.last_importer_title }}</strong>
            </p>
            <div v-if="row.signals.length" class="dataset-signals mt-2">
              <span
                v-for="sig in row.signals"
                :key="sig.name"
                class="badge rounded-pill text-bg-secondary fw-normal"
                :title="sig.description || sig.name"
              >{{ signalLabel(sig.name) }}</span>
            </div>
            <SignalProvenanceList
              v-if="row.signals.length && projectId"
              :project-id="projectId"
              :dataset-id="row.id"
            />
          </div>
          <div
            v-if="row.summary_updated_at || (canRunImportOnRow(row) && !isRowEmpty(row)) || canClearRow(row)"
            class="d-flex flex-wrap align-items-center gap-2 mb-2"
          >
            <small v-if="row.summary_updated_at" class="text-muted me-auto">
              {{ relativeFreshness(row.summary_updated_at) }}
            </small>
            <button
              v-if="canRunImportOnRow(row) && !isRowEmpty(row)"
              type="button"
              class="btn btn-sm"
              :class="importPanelOpen && selectedId === row.id ? 'btn-outline-secondary' : 'btn-primary'"
              @click="openRunDialog"
            >
              <i class="bi bi-play-fill" aria-hidden="true"></i>
              {{ importActionLabel }}
            </button>
            <button
              v-if="canClearRow(row)"
              type="button"
              class="btn btn-sm btn-link text-danger text-decoration-none"
              @click="openClearModal(row)"
            >
              Start over
            </button>
          </div>

          <div v-if="rowCohorts(row).length" class="mb-3">
            <div class="small fw-semibold mb-2">Cohorts</div>
            <div class="row g-2">
              <div v-for="(c, idx) in rowCohorts(row)" :key="idx" class="col-6 col-md-4">
                <div class="d-flex justify-content-between small border rounded px-2 py-1">
                  <span>{{ c.name || c.label || 'Cohort' }}</span>
                  <strong>{{ formatApproxNumber(c.count ?? c.n) }}</strong>
                </div>
              </div>
            </div>
          </div>

          <div v-if="rowCoverage(row).length" class="mb-3">
            <div class="small fw-semibold mb-2">Data coverage</div>
            <div v-for="(c, idx) in rowCoverage(row)" :key="idx" class="mb-2">
              <div class="d-flex justify-content-between small mb-1">
                <span>{{ c.label || c.name || c.modality }}</span>
                <span>{{ Number(c.pct ?? c.percent ?? 0) }}%</span>
              </div>
              <div class="progress" style="height: 6px">
                <div
                  class="progress-bar"
                  role="progressbar"
                  :style="{ width: `${Math.max(0, Math.min(100, Number(c.pct ?? c.percent ?? 0)))}%` }"
                />
              </div>
            </div>
          </div>

          <p v-if="row.read_only" class="small mb-3">
            Super admin seeded this sample. It is read-only — do not re-ingest.
          </p>
          <p v-else-if="isRowEmpty(row) && !canRunImportOnRow(row)" class="small text-muted mb-3">
            Not loaded yet. Adapt a notebook or deploy a CLI from a Contributions example.
            Tables appear here after that.
          </p>
          <p v-else-if="Number(row.table_count) > 0 && row.physical_table_count === 0" class="small text-muted mb-3">
            Catalog exists but no tables are in the database yet.
          </p>
          <p v-else-if="Number(row.table_count) > 0 && Number(row.summary?.observations) === 0" class="small text-muted mb-3">
            The registered tables exist and currently report 0 observations.
          </p>
          <p v-if="canManage && projectId" class="small text-muted mt-4 mb-0">
            Unlink this dataset in
            <router-link
              :to="{ name: 'adminProjectsEdit', params: { id: projectId }, query: { tab: 'settings' } }"
            >project Settings</router-link>.
          </p>
          <RunContributionDialog
            v-if="showImportOnRow(row) && !isRowEmpty(row)"
            embedded
            variant="import"
            :dataset-id="row.id"
            :table-count="Number(row.table_count || 0)"
            :contributions="runnableContributions"
            :local-run-targets="localRunTargets"
            :catalog-run-targets="catalogRunTargets"
            :can-manage="canManage"
            :project-id="projectId"
            @run-complete="onRunComplete"
            @dataset-pick="emit('dataset-pick', $event)"
            @link-existing="onLinkExisting"
            @dismiss="importPanelOpen = false"
          />
        </div>
      </div>

      <div
        v-if="canManage"
        class="dataset-accordion__item"
        :class="{ 'dataset-accordion__item--open': selectedId === ADD_ID }"
      >
        <button
          type="button"
          class="dataset-accordion__heading"
          :aria-expanded="selectedId === ADD_ID ? 'true' : 'false'"
          aria-controls="dataset-tray-add"
          @click="toggleOpen(ADD_ID)"
        >
          <i class="bi bi-plus-lg text-primary flex-shrink-0" aria-hidden="true"></i>
          <div class="min-w-0 flex-grow-1 text-start">
            <span class="fw-semibold">Add a dataset</span>
            <div class="small text-muted">Link one you can use, or create an empty row for this project.</div>
          </div>
          <i
            class="bi flex-shrink-0 dataset-accordion__chevron"
            :class="selectedId === ADD_ID ? 'bi-chevron-up' : 'bi-chevron-down'"
            aria-hidden="true"
          ></i>
        </button>
        <div v-if="selectedId === ADD_ID" id="dataset-tray-add" class="dataset-accordion__tray">
          <div v-if="!hasTeam" class="alert alert-warning small mb-0">
            Set an owning team before assigning datasets.
          </div>
          <template v-else>
            <p class="small text-muted mb-3">
              Link a dataset your team owns or that was shared with you. Discoverable datasets from
              other teams are on the Datasets catalog — they are not linkable until shared.
            </p>
            <div class="row g-2 align-items-end">
              <div class="col">
                <label class="form-label small mb-0">Dataset</label>
                <select
                  class="form-select form-select-sm"
                  :value="datasetToAdd"
                  :disabled="savingDatasets"
                  @change="onCreateSelect"
                >
                  <option value="">Choose a dataset…</option>
                  <option v-for="d in catalogRows" :key="d.id" :value="d.id">
                    {{ d.name }}{{ d.loaded ? ' · loaded' : ' · empty' }}{{ d.read_only ? ' (read-only sample)' : '' }}
                  </option>
                  <option value="__new__">Create a new dataset…</option>
                </select>
                <div v-if="!catalogRows.length" class="small text-muted mt-1">
                  Every dataset you can link is already in this project.
                </div>
              </div>
            </div>
            <div v-if="datasetToAdd === '__new__'" class="row g-2 align-items-end mt-2">
              <div class="col">
                <input
                  class="form-control form-control-sm"
                  placeholder="Dataset name"
                  :value="newDatasetName"
                  :disabled="savingDatasets"
                  @input="onCreateNameInput"
                  @keyup.enter="emit('create-dataset')"
                />
              </div>
              <div class="col-auto">
                <button
                  type="button"
                  class="btn btn-sm btn-primary"
                  :disabled="savingDatasets || !newDatasetName"
                  @click="emit('create-dataset')"
                >
                  Create
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>
  </div>

  <DatasetClearDataModal
    ref="clearModal"
    :dataset-id="clearTarget?.id || ''"
    :dataset-name="clearTarget?.name || ''"
    :table-count="Number(clearTarget?.table_count || 0)"
    :exclude-project-id="projectId"
    @cleared="onCleared"
  />
</template>

<style scoped>
.dataset-signals {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
}

.dataset-accordion__item {
  border-bottom: 1px solid var(--bs-border-color);
}

.dataset-accordion__item:last-child {
  border-bottom: 0;
}

.dataset-accordion__heading {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  width: 100%;
  padding: 0.85rem 1rem;
  border: 0;
  background: transparent;
  text-align: left;
}

.dataset-accordion__item--open > .dataset-accordion__heading {
  background: rgba(13, 110, 253, 0.06);
}

.dataset-accordion__chevron {
  margin-top: 0.2rem;
  color: var(--bs-secondary-color);
}

.dataset-accordion__tray {
  padding: 1rem 1.25rem 1.15rem;
  background: transparent;
  border-top: 1px solid var(--bs-border-color);
}

.dataset-indicators {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.75rem;
  margin-top: 0.25rem;
}

.dataset-indicator {
  font-size: 0.75rem;
  color: var(--bs-secondary-color);
  white-space: nowrap;
}

.dataset-indicator__value {
  font-weight: 600;
  color: var(--bs-body-color);
}

.dataset-indicator__label {
  margin-left: 0.2rem;
}
</style>
