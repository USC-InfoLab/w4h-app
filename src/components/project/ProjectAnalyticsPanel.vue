<script setup>
// Project Analytics tab (ADR-032): only the analyses this project added — built-ins first —
// with + Add analysis (project Admins), producer run status, and notebook export (… menu: Python or R).
// JupyterLab is an optional heading link when this install has one — not a project section.
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Modal } from 'bootstrap';
import { api, authHeaders } from '@/utils/api';
import { contributionKinds } from '@/utils/contributionKinds';
import { mergeOptInIntoAvailable, visibleProjectAnalyses } from '@/utils/projectAnalyses';
import ContributionKindBadges from '@/components/contributions/ContributionKindBadges.vue';
import RunContributionDialog from '@/components/project/RunContributionDialog.vue';
const CohortAnalyticsPanel = defineAsyncComponent(() => import('@/components/project/CohortAnalyticsPanel.vue'));
// Charts pull in ECharts — load it only when the Analytics tab is opened (ADR-029).
import CachedCohortSummary from '@/components/project/CachedCohortSummary.vue';
import AskSqlCard from '@/components/project/AskSqlCard.vue';
import ProjectReportsPanel from '@/components/project/ProjectReportsPanel.vue';
const SignalExplorer = defineAsyncComponent(() => import('@/components/viz/SignalExplorer.vue'));

const props = defineProps({
  datasets: { type: Array, default: () => [] },
  selectedDatasetId: { type: String, default: '' },
  canManage: { type: Boolean, default: false },
  projectId: { type: String, default: '' },
  jupyterUrl: { type: String, default: '' },
  currentUserId: { type: [String, Number], default: null },
});

const emit = defineEmits(['update:selectedDatasetId', 'run-complete', 'go-datasets']);

const catalogContributions = ref([]);
const analyses = ref({ items: [], available: [], can_manage: false });
const analysesLoading = ref(false);
const analysesError = ref('');
const actionError = ref('');
const busyKey = ref('');
const runDialogRef = ref(null);
const addModalEl = ref(null);
let addModal = null;
const showUnavailable = ref(false);
const addFilter = ref('');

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

const orderedDatasets = computed(() => {
  const rows = [...(props.datasets || [])].map((d) => ({
    id: String(d.id || d.dataset_id || ''),
    name: d.name || d.id || 'Dataset',
    summary: summaryOf(d),
    table_count: Number(d.table_count ?? summaryOf(d)?.table_count ?? 0),
    read_only: Boolean(d.read_only),
    summary_updated_at: d.summary_updated_at || null,
    loaded:
      Number(d.physical_table_count ?? summaryOf(d)?.physical_table_count ?? d.table_count ?? 0) > 0,
  }));
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return rows;
});

const selectedDataset = computed(
  () => orderedDatasets.value.find((d) => d.id === props.selectedDatasetId) || null
);
const selectedSummary = computed(() => selectedDataset.value?.summary || {});
const localRunTargets = computed(() => orderedDatasets.value.filter((d) => !d.read_only));

// The API decides who manages analyses; the prop keeps the button hidden while it loads.
const canManageAnalyses = computed(() => props.canManage && analyses.value.can_manage !== false);

const runnableSqlContributions = computed(() =>
  catalogContributions.value.filter((c) => c.runnable && contributionKinds(c).includes('sql'))
);

const addReady = computed(() => filterAvailable(
  analyses.value.available.filter((a) => isAddable(a))
));
const addUnavailable = computed(() => filterAvailable(
  analyses.value.available.filter((a) => !isAddable(a))
));

function isAddable(a) {
  return ['ready', 'notebook'].includes(a.readiness?.state);
}

function filterAvailable(rows) {
  const q = addFilter.value.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((a) => `${a.title} ${a.summary} ${a.key}`.toLowerCase().includes(q));
}

function readinessClass(state) {
  return {
    ready: 'text-bg-success',
    notebook: 'text-bg-info',
    missing: 'text-bg-warning',
    needs_data: 'text-bg-warning',
    unknown: 'text-bg-light text-dark border',
    unavailable: 'text-bg-light text-dark border',
    no_dataset: 'text-bg-light text-dark border',
  }[state] || 'text-bg-light text-dark border';
}

function formatWhen(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

async function loadCatalog() {
  try {
    const res = await api.get('/contributions', authHeaders());
    catalogContributions.value = res.data || [];
  } catch {
    catalogContributions.value = [];
  }
}

let loadSeq = 0;
async function loadAnalyses() {
  if (!props.projectId) return;
  const seq = ++loadSeq;
  analysesLoading.value = true;
  analysesError.value = '';
  try {
    const params = props.selectedDatasetId ? { dataset_id: props.selectedDatasetId } : {};
    const res = await api.get(`/projects/${encodeURIComponent(props.projectId)}/analyses`, {
      ...authHeaders(),
      params,
    });
    if (seq !== loadSeq) return;
    const items = res.data?.items || [];
    analyses.value = {
      items: visibleProjectAnalyses(items),
      available: mergeOptInIntoAvailable(items, res.data?.available || []),
      can_manage: res.data?.can_manage,
    };
  } catch (err) {
    if (seq !== loadSeq) return;
    analysesError.value = err.response?.data?.error || err.message || 'Could not load analyses.';
  } finally {
    if (seq === loadSeq) analysesLoading.value = false;
  }
}

async function addAnalysis(item) {
  busyKey.value = item.key;
  actionError.value = '';
  try {
    await api.post(
      `/projects/${encodeURIComponent(props.projectId)}/analyses`,
      { key: item.key },
      authHeaders()
    );
    addModal?.hide();
    await loadAnalyses();
  } catch (err) {
    actionError.value = err.response?.data?.error || err.message || 'Could not add the analysis.';
  } finally {
    busyKey.value = '';
  }
}

async function removeAnalysis(item) {
  if (!window.confirm(`Remove “${item.title}” from this project's Analytics tab? You can add it back later.`)) return;
  busyKey.value = item.key;
  actionError.value = '';
  try {
    await api.delete(
      `/projects/${encodeURIComponent(props.projectId)}/analyses/${encodeURIComponent(item.key)}`,
      authHeaders()
    );
    await loadAnalyses();
  } catch (err) {
    actionError.value = err.response?.data?.error || err.message || 'Could not remove the analysis.';
  } finally {
    busyKey.value = '';
  }
}

// Export one analysis as a notebook that calls the API with the person's own key:
// Python (.ipynb) or R (R Markdown .Rmd, which RStudio opens as a notebook).
async function exportNotebook(item, language = 'python') {
  if (!props.selectedDatasetId) return;
  busyKey.value = `nb:${item.key}`;
  actionError.value = '';
  try {
    const res = await api.get(
      `/projects/${encodeURIComponent(props.projectId)}/analyses/${encodeURIComponent(item.key)}/notebook`,
      { ...authHeaders(), params: { dataset_id: props.selectedDatasetId, language }, responseType: 'blob' }
    );
    const isR = language === 'r';
    const blob = new Blob([res.data], { type: isR ? 'text/markdown' : 'application/x-ipynb+json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${item.key.replace(/^builtin:/, '').replace(/[^a-z0-9_-]+/gi, '-')}.${isR ? 'Rmd' : 'ipynb'}`;
    a.click();
    URL.revokeObjectURL(url);
  } catch (err) {
    let message = err.message || 'Could not build the notebook.';
    const data = err.response?.data;
    if (data instanceof Blob) {
      try {
        message = JSON.parse(await data.text()).error || message;
      } catch {
        /* keep message */
      }
    }
    actionError.value = message;
  } finally {
    busyKey.value = '';
  }
}

function canRun(item) {
  return (
    canManageAnalyses.value &&
    item.type === 'contribution' &&
    item.runs_in_app &&
    item.readiness?.state === 'ready' &&
    Boolean(selectedDataset.value?.loaded) &&
    !selectedDataset.value?.read_only
  );
}

function runLabel(item) {
  if (item.role !== 'producer') return 'Run';
  return item.producer?.last_success ? 'Re-run' : 'Run';
}

function openRunDialog(item) {
  if (!canRun(item)) return;
  runDialogRef.value?.open({ slug: item.slug, datasetId: props.selectedDatasetId });
}

function openAddDialog() {
  actionError.value = '';
  addFilter.value = '';
  showUnavailable.value = false;
  addModal?.show();
}

function onRunComplete(payload) {
  emit('run-complete', payload);
  loadAnalyses();
}

function onDatasetChange(event) {
  emit('update:selectedDatasetId', event.target.value);
}

function needsDataset(item) {
  return item?.key !== 'builtin:reports';
}

watch(
  orderedDatasets,
  (rows) => {
    if (!rows.length) {
      emit('update:selectedDatasetId', '');
      return;
    }
    if (!rows.some((r) => r.id === props.selectedDatasetId)) {
      emit('update:selectedDatasetId', rows[0].id);
    }
  },
  { immediate: true }
);

watch(
  () => [props.projectId, props.selectedDatasetId],
  () => loadAnalyses(),
  { immediate: true }
);

onMounted(() => {
  loadCatalog();
  if (addModalEl.value) addModal = new Modal(addModalEl.value);
});

onBeforeUnmount(() => {
  addModal?.dispose();
  addModal = null;
});
</script>

<template>
  <!-- Tab page, not a card: each added analysis below is a card. -->
  <div class="project-tab-page">
    <div class="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-3">
      <div>
        <h5 class="mb-1">Project analytics</h5>
        <p class="small text-muted mb-0">
          Analyses this project uses. Charts and summaries pick a dataset on the card.
          <a
            v-if="jupyterUrl"
            :href="jupyterUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="ms-1"
          >JupyterLab <i class="bi bi-box-arrow-up-right" aria-hidden="true"></i></a>
        </p>
      </div>
      <button
        v-if="canManageAnalyses"
        type="button"
        class="btn btn-sm btn-primary flex-shrink-0"
        @click="openAddDialog"
      >
        <i class="bi bi-plus-lg" aria-hidden="true"></i> Add analysis
      </button>
    </div>

    <div v-if="orderedDatasets.length === 0" class="alert alert-light border small mb-3">
      No datasets linked to this project.
      <button type="button" class="btn btn-link btn-sm p-0 align-baseline" @click="emit('go-datasets')">
        Add a dataset on the Project datasets tab →
      </button>
    </div>

    <div v-if="actionError" class="alert alert-danger small py-2" role="alert">{{ actionError }}</div>
    <div v-if="analysesError" class="alert alert-warning small py-2" role="alert">
      {{ analysesError }}
      <button type="button" class="btn btn-link btn-sm p-0 align-baseline ms-1" @click="loadAnalyses">Retry</button>
    </div>

    <div
      v-if="!analysesLoading && !analysesError && analyses.items.length === 0"
      class="text-center border rounded p-4 mb-3"
    >
      <i class="bi bi-graph-up fs-3 text-muted" aria-hidden="true"></i>
      <p class="mb-2 mt-2">No analyses on this project yet.</p>
      <button v-if="canManageAnalyses" type="button" class="btn btn-sm btn-primary" @click="openAddDialog">
        <i class="bi bi-plus-lg" aria-hidden="true"></i> Add analysis
      </button>
      <p v-else class="small text-muted mb-0">A project Admin can add analyses.</p>
    </div>

    <section
      v-for="item in analyses.items"
      :key="item.key"
      class="card analysis-block mb-3"
      :aria-label="item.title"
    >
      <div class="card-header bg-transparent d-flex flex-wrap align-items-center gap-2 py-2">
        <h6 class="mb-0 me-auto">{{ item.title }}</h6>
        <label v-if="needsDataset(item) && orderedDatasets.length" class="visually-hidden" :for="`analysis-ds-${item.key}`">Dataset</label>
        <select
          v-if="needsDataset(item) && orderedDatasets.length"
          :id="`analysis-ds-${item.key}`"
          class="form-select form-select-sm"
          style="width: auto; max-width: 16rem;"
          :value="selectedDatasetId"
          @change="onDatasetChange"
        >
          <option v-for="d in orderedDatasets" :key="d.id" :value="d.id">
            {{ d.name }}{{ d.loaded ? '' : ' · needs data' }}
          </option>
        </select>
        <span v-if="busyKey === `nb:${item.key}`" class="small text-muted">
          <span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Preparing notebook…
        </span>
        <div class="dropdown">
          <button
            type="button"
            class="btn btn-sm btn-link text-muted"
            data-bs-toggle="dropdown"
            aria-expanded="false"
            :aria-label="`More actions for ${item.title}`"
          >
            <i class="bi bi-three-dots" aria-hidden="true"></i>
          </button>
          <ul class="dropdown-menu dropdown-menu-end">
            <li><h6 class="dropdown-header">Export, using your own API key</h6></li>
            <li>
              <button
                type="button"
                class="dropdown-item"
                :disabled="(needsDataset(item) && !selectedDatasetId) || busyKey === `nb:${item.key}`"
                @click="exportNotebook(item, 'python')"
              >
                <i class="bi bi-filetype-py me-2" aria-hidden="true"></i>Notebook (.ipynb)
              </button>
            </li>
            <li>
              <button
                type="button"
                class="dropdown-item"
                :disabled="(needsDataset(item) && !selectedDatasetId) || busyKey === `nb:${item.key}`"
                @click="exportNotebook(item, 'r')"
              >
                <i class="bi bi-file-earmark-code me-2" aria-hidden="true"></i>R notebook (.Rmd)
              </button>
            </li>
            <template v-if="(item.type === 'contribution' && item.slug) || canManageAnalyses">
              <li><hr class="dropdown-divider" /></li>
            </template>
            <li v-if="item.type === 'contribution' && item.slug">
              <router-link class="dropdown-item" :to="{ name: 'contributionDetail', params: { slug: item.slug } }">
                Details in catalog
              </router-link>
            </li>
            <li v-if="canManageAnalyses">
              <button type="button" class="dropdown-item text-danger" :disabled="busyKey === item.key" @click="removeAnalysis(item)">
                Remove from project
              </button>
            </li>
          </ul>
        </div>
      </div>

      <div class="card-body">
      <p
        v-if="item.summary && item.key !== 'builtin:reports' && item.key !== 'builtin:cohort-summary'"
        class="small text-muted mb-2"
      >{{ item.summary }}</p>
      <template v-if="item.key === 'builtin:signal-explorer'">
        <SignalExplorer embedded :dataset-id="selectedDatasetId" :loaded="Boolean(selectedDataset?.loaded)" />
      </template>
      <template v-else-if="item.key === 'builtin:cohort-compare'">
        <CohortAnalyticsPanel embedded :dataset-id="selectedDatasetId" :loaded="Boolean(selectedDataset?.loaded)" />
      </template>
      <template v-else-if="item.key === 'builtin:sql'">
        <AskSqlCard
          embedded
          :project-id="projectId"
          :dataset-id="selectedDatasetId"
          :loaded="Boolean(selectedDataset?.loaded)"
          @saved="emit('run-complete', { datasetId: selectedDatasetId, derived: true })"
        />
      </template>
      <template v-else-if="item.key === 'builtin:cohort-summary'">
        <CachedCohortSummary
          embedded
          :dataset-id="selectedDatasetId"
          :summary="selectedSummary"
          :updated-at="selectedDataset?.summary_updated_at || null"
          :can-manage="canManage"
          @refreshed="emit('run-complete', { refreshed: true })"
        />
      </template>
      <template v-else-if="item.key === 'builtin:reports'">
        <ProjectReportsPanel
          embedded
          :project-id="projectId"
          :datasets="datasets"
          :can-manage="canManage"
          :current-user-id="currentUserId"
        />
      </template>

      <!-- Catalog analysis card -->
      <div v-else>
        <div class="d-flex flex-wrap align-items-start justify-content-between gap-2">
          <div class="flex-grow-1 min-w-0">
            <div class="d-flex flex-wrap align-items-center gap-2">
              <span v-if="item.version" class="small text-muted">v{{ item.version }}</span>
            </div>
            <div class="d-flex flex-wrap align-items-center gap-1 mt-1">
              <span v-if="item.role === 'producer'" class="badge rounded-pill text-bg-primary">
                <i class="bi bi-database-add me-1" aria-hidden="true"></i>Creates data
              </span>
              <ContributionKindBadges v-if="item.kinds" :row="{ kind: item.kinds[0], kinds: item.kinds }" />
              <span class="badge rounded-pill" :class="readinessClass(item.readiness?.state)">
                {{ item.readiness?.label }}
              </span>
              <span v-if="item.producer?.out_of_date" class="badge rounded-pill text-bg-warning">
                <i class="bi bi-exclamation-triangle me-1" aria-hidden="true"></i>Out of date
              </span>
            </div>
            <p v-if="item.summary" class="small text-muted mb-0 mt-2">{{ item.summary }}</p>

            <!-- Producer status (ADR-032 §2) -->
            <div v-if="item.role === 'producer'" class="small mt-2">
              <div>
                <span class="text-muted">Output:</span>
                <code class="ms-1">{{ (item.produces || []).join(', ') || 'derived signal' }}</code>
                <span v-if="item.producer?.output_present" class="text-success ms-1">
                  <i class="bi bi-check-circle" aria-hidden="true"></i> in this dataset
                </span>
                <span v-else class="text-muted ms-1">not created yet</span>
              </div>
              <div v-if="item.producer?.last_run" class="text-muted">
                Last run {{ formatWhen(item.producer.last_run.started_at) }}
                <span v-if="item.producer.last_run.started_by">by {{ item.producer.last_run.started_by }}</span>
                <span v-if="item.producer.last_run.version">· v{{ item.producer.last_run.version }}</span>
                ·
                <span :class="{
                  'text-success': item.producer.last_run.status === 'succeeded',
                  'text-danger': item.producer.last_run.status === 'failed',
                }">{{ item.producer.last_run.status }}</span>
              </div>
              <div v-if="item.producer?.out_of_date" class="text-warning-emphasis">
                New data was imported after the last successful run. Re-run to update the output.
              </div>
            </div>
            <div v-else-if="item.readiness?.state === 'notebook'" class="small text-muted mt-2">
              Runs outside the app: export it as a notebook (… menu), or use its CLI.
            </div>
          </div>

          <div class="d-flex flex-wrap gap-1 flex-shrink-0">
            <button
              v-if="canRun(item)"
              type="button"
              class="btn btn-sm"
              :class="item.producer?.out_of_date ? 'btn-warning' : 'btn-primary'"
              @click="openRunDialog(item)"
            >
              <i class="bi bi-play-fill" aria-hidden="true"></i> {{ runLabel(item) }}
            </button>
          </div>
        </div>
      </div>
      </div>
    </section>

    <div v-if="analysesLoading && !analyses.items.length" class="small text-muted">Loading analyses…</div>
  </div>

  <RunContributionDialog
    ref="runDialogRef"
    variant="analysis"
    :contributions="runnableSqlContributions"
    :local-run-targets="localRunTargets"
    :catalog-run-targets="[]"
    :can-manage="canManage"
    :project-id="projectId"
    @run-complete="onRunComplete"
  />

  <!-- + Add analysis: what this project's data can run, ready first. -->
  <div class="modal fade" tabindex="-1" ref="addModalEl" aria-labelledby="add-analysis-title" aria-hidden="true">
    <div class="modal-dialog modal-lg modal-dialog-scrollable">
      <div class="modal-content">
        <div class="modal-header">
          <h5 id="add-analysis-title" class="modal-title">Add analysis</h5>
          <button type="button" class="btn-close" aria-label="Close" data-bs-dismiss="modal"></button>
        </div>
        <div class="modal-body">
          <p class="small text-muted mb-2">
            For this project. Readiness below uses
            <strong>{{ selectedDataset?.name || 'a linked dataset' }}</strong>
            <template v-if="orderedDatasets.length">
              (<select
                class="form-select form-select-sm d-inline-block ms-1"
                style="width: auto;"
                :value="selectedDatasetId"
                @change="onDatasetChange"
              >
                <option v-for="d in orderedDatasets" :key="d.id" :value="d.id">{{ d.name }}</option>
              </select>).
            </template>
            Analyses marked <span class="badge text-bg-primary">Creates data</span> write a new signal into that dataset.
          </p>
          <input
            v-model="addFilter"
            type="search"
            class="form-control form-control-sm mb-3"
            placeholder="Filter analyses"
            aria-label="Filter analyses"
          />
          <div v-if="actionError" class="alert alert-danger small py-2" role="alert">{{ actionError }}</div>

          <div v-if="!addReady.length" class="small text-muted mb-2">
            Nothing new can run on this dataset yet.
          </div>
          <ul v-else class="list-group mb-3">
            <li v-for="a in addReady" :key="a.key" class="list-group-item d-flex gap-2 align-items-start">
              <div class="flex-grow-1 min-w-0">
                <div class="fw-semibold text-break">{{ a.title }}</div>
                <div class="d-flex flex-wrap gap-1 mt-1">
                  <span v-if="a.type === 'builtin'" class="badge rounded-pill text-bg-secondary">Built-in</span>
                  <span v-if="a.role === 'producer'" class="badge rounded-pill text-bg-primary">Creates data</span>
                  <span class="badge rounded-pill" :class="readinessClass(a.readiness?.state)">{{ a.readiness?.label }}</span>
                </div>
                <p v-if="a.summary" class="small text-muted mb-0 mt-1">{{ a.summary }}</p>
              </div>
              <button
                type="button"
                class="btn btn-sm btn-outline-primary flex-shrink-0"
                :disabled="busyKey === a.key"
                @click="addAnalysis(a)"
              >
                Add
              </button>
            </li>
          </ul>

          <button
            v-if="addUnavailable.length"
            type="button"
            class="btn btn-link btn-sm p-0 text-decoration-none"
            :aria-expanded="showUnavailable"
            @click="showUnavailable = !showUnavailable"
          >
            <i class="bi" :class="showUnavailable ? 'bi-chevron-down' : 'bi-chevron-right'" aria-hidden="true"></i>
            {{ showUnavailable ? 'Hide' : 'Show' }} unavailable ({{ addUnavailable.length }})
          </button>
          <ul v-if="showUnavailable" class="list-group list-group-flush mt-2">
            <li v-for="a in addUnavailable" :key="a.key" class="list-group-item d-flex gap-2 align-items-start">
              <div class="flex-grow-1 min-w-0 text-muted">
                <div class="fw-semibold text-break">{{ a.title }}</div>
                <div class="small">{{ a.readiness?.label }}</div>
              </div>
              <button
                type="button"
                class="btn btn-sm btn-outline-secondary flex-shrink-0"
                :disabled="busyKey === a.key"
                title="Add now; it becomes runnable once the dataset has the signals it needs"
                @click="addAnalysis(a)"
              >
                Add anyway
              </button>
            </li>
          </ul>
        </div>
        <div class="modal-footer justify-content-between">
          <router-link :to="{ name: 'contributions' }" class="small text-decoration-none" @click="addModal?.hide()">
            Browse full catalog →
          </router-link>
          <button type="button" class="btn btn-sm btn-secondary" data-bs-dismiss="modal">Close</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.analysis-block :deep(.card) {
  border: 0;
  box-shadow: none;
}
</style>
