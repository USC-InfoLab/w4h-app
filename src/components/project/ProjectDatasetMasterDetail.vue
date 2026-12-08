<script setup>
import { computed, ref, watch } from 'vue';
import SignalProvenanceList from '@/components/project/SignalProvenanceList.vue';

/**
 * Project → Datasets: read-only view of the linked datasets (coverage, signals, provenance).
 * Changing a dataset (import, re-import, Start over, rename) happens on its dataset page;
 * linking and unlinking happen in Manage project → Linked datasets.
 */
const props = defineProps({
  datasets: { type: Array, default: () => [] },
  canManage: { type: Boolean, default: false },
  projectId: { type: String, default: '' },
});

const selectedId = ref('');
const keptTrayIds = ref(new Set());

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

function isRowEmpty(row) {
  return Boolean(row && Number(row.table_count) === 0);
}

function manageLink(row) {
  return { name: 'adminDatasetsEdit', params: { id: row.id }, hash: '#data' };
}

function rowCohorts(row) {
  const list = row?.summary?.cohorts;
  return Array.isArray(list) && list.length ? list : [];
}

function rowCoverage(row) {
  const list = row?.summary?.coverage;
  return Array.isArray(list) && list.length ? list : [];
}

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
  if (id) {
    const next = new Set(keptTrayIds.value);
    next.add(id);
    keptTrayIds.value = next;
  }
}

function trayKept(id) {
  return selectedId.value === id || keptTrayIds.value.has(id);
}

watch(
  () => props.datasets,
  () => {
    const rows = orderedDatasets.value;
    if (selectedId.value && rows.some((r) => r.id === selectedId.value)) return;
    selectedId.value = rows[0]?.id || '';
  },
  { immediate: true, deep: true }
);
</script>

<template>
  <div v-if="orderedDatasets.length === 0" class="card p-3">
    <h5 class="card-title mb-2">Project datasets</h5>
    <p v-if="canManage && projectId" class="text-muted mb-0">
      None linked yet. Link or create one in
      <router-link :to="{ name: 'adminProjectManage', params: { id: projectId } }">Manage project</router-link>.
    </p>
    <p v-else class="text-muted mb-0">None yet. A project Admin adds them.</p>
  </div>

  <div v-else class="card overflow-hidden">
    <div class="p-3 border-bottom">
      <h5 class="mb-1">Project datasets</h5>
      <p class="small text-muted mb-0">
        Open a dataset to review its coverage and where its tables came from.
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
            v-if="row.summary_updated_at || (canManage && !row.read_only)"
            class="d-flex flex-wrap align-items-center gap-2 mb-2"
          >
            <small v-if="row.summary_updated_at" class="text-muted me-auto">
              {{ relativeFreshness(row.summary_updated_at) }}
            </small>
            <router-link
              v-if="canManage && !row.read_only"
              class="btn btn-sm btn-link text-decoration-none ms-auto"
              :to="manageLink(row)"
            >
              Manage dataset <i class="bi bi-arrow-right" aria-hidden="true"></i>
            </router-link>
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
          <p v-else-if="isRowEmpty(row) && canManage" class="small text-muted mb-3">
            Not loaded yet.
            <router-link :to="manageLink(row)">Import files on the dataset page</router-link>.
          </p>
          <p v-else-if="isRowEmpty(row)" class="small text-muted mb-3">
            Not loaded yet. An Admin imports the files.
          </p>
          <p v-else-if="Number(row.table_count) > 0 && row.physical_table_count === 0" class="small text-muted mb-3">
            Catalog exists but no tables are in the database yet.
          </p>
          <p v-else-if="Number(row.table_count) > 0 && Number(row.summary?.observations) === 0" class="small text-muted mb-3">
            The registered tables exist and currently report 0 observations.
          </p>
        </div>
      </div>
    </div>
  </div>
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
