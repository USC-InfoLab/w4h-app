<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api, authHeaders } from '@/utils/api';
import { visibleProjectAnalyses } from '@/utils/projectAnalyses';

const props = defineProps({
  form: { type: Object, required: true },
  teamLabel: { type: String, default: '' },
  createdByLabel: { type: String, default: '' },
  createdAtLabel: { type: String, default: '' },
  memberRows: { type: Array, default: () => [] },
  datasets: { type: Array, default: () => [] },
  canManage: { type: Boolean, default: false },
  isParticipant: { type: Boolean, default: true },
});

const emit = defineEmits(['go-section']);

const analyses = ref([]);
const analysesLoading = ref(false);

async function loadAnalyses() {
  const id = props.form?.id ? String(props.form.id) : '';
  if (!id || !props.isParticipant) {
    analyses.value = [];
    return;
  }
  analysesLoading.value = true;
  try {
    const res = await api.get(`/projects/${encodeURIComponent(id)}/analyses`, authHeaders());
    analyses.value = visibleProjectAnalyses(res.data?.items);
  } catch {
    analyses.value = [];
  } finally {
    analysesLoading.value = false;
  }
}

onMounted(loadAnalyses);
watch(() => [props.form?.id, props.isParticipant], loadAnalyses);

function isLoaded(row) {
  return Number(row?.physical_table_count ?? row?.table_count ?? 0) > 0;
}

const datasetCount = computed(() => props.datasets.length);
const loadedCount = computed(() => props.datasets.filter(isLoaded).length);
const needsIngest = computed(() => props.datasets.filter((d) => !isLoaded(d)));
const tableCount = computed(() =>
  props.datasets.reduce((n, d) => n + Number(d.table_count || 0), 0)
);
const memberCount = computed(() => props.memberRows.length);

const indicators = computed(() => [
  {
    value: String(datasetCount.value),
    label: datasetCount.value === 1 ? 'dataset' : 'datasets',
  },
  {
    value: String(loadedCount.value),
    label: 'loaded',
  },
  {
    value: String(tableCount.value),
    label: tableCount.value === 1 ? 'table' : 'tables',
  },
  {
    value: String(memberCount.value),
    label: memberCount.value === 1 ? 'person' : 'people',
  },
  ...(props.isParticipant
    ? [{
        value: String(analyses.value.length),
        label: analyses.value.length === 1 ? 'analysis' : 'analyses',
      }]
    : []),
]);

const nextSteps = computed(() => {
  const steps = [];
  if (!datasetCount.value) {
    steps.push({
      title: 'Add a dataset',
      text: props.canManage
        ? 'Link a dataset you own or that was shared with you, or create one and import your files.'
        : 'A project Admin adds datasets. You will see them here once they are linked.',
      // 'settings' opens Manage project (Admin home), where datasets are linked.
      section: props.canManage ? 'settings' : 'overview',
      label: props.canManage ? 'Manage project' : 'Open project datasets',
    });
  } else if (needsIngest.value.length) {
    steps.push({
      title: 'Load tables',
      text: props.canManage
        ? `${needsIngest.value.length === 1 ? 'One dataset still needs ingest' : `${needsIngest.value.length} datasets still need ingest`}. Open it and choose Manage dataset to import files.`
        : 'Some linked datasets have no tables yet. Ask an Admin to load them.',
      section: 'overview',
      label: 'Open project datasets',
    });
  } else {
    steps.push({
      title: 'Review project datasets',
      text: 'Tables are loaded. Open a dataset for coverage and provenance.',
      section: 'overview',
      label: 'Open project datasets',
    });
  }

  if (props.isParticipant) {
    steps.push({
      title: 'Project analytics',
      text: analyses.value.length
        ? `${analyses.value.length === 1 ? 'One analysis is' : `${analyses.value.length} analyses are`} on this project. Open the tab to run or add more.`
        : 'Add analyses this project uses (Explore signals, wear, reports, catalog jobs).',
      section: 'analytics',
      label: 'Open project analytics',
    });
    steps.push({
      title: 'Project documentation',
      text: 'Protocol, notes, and working docs for this study — alongside analytics and notebooks.',
      section: 'docs',
      label: 'Open project documentation',
    });
  }

  steps.push({
    title: 'Project people',
    text: 'Who is on this project. Admins manage people from Admin home.',
    section: 'people',
    label: 'Open project people',
  });

  return steps;
});
</script>

<template>
  <div>
    <div class="card p-3 mb-3">
      <div class="d-flex flex-wrap align-items-start justify-content-between gap-2">
        <div class="min-w-0">
          <div class="small text-muted text-uppercase">Project</div>
          <h5 class="mb-1">{{ form.name || 'Untitled project' }}</h5>
          <p v-if="form.description" class="mb-2">{{ form.description }}</p>
          <p class="small text-muted mb-0">
            <span v-if="teamLabel">Team {{ teamLabel }}</span>
            <span v-if="createdByLabel">
              <template v-if="teamLabel"> · </template>
              Created by {{ createdByLabel }}
              <template v-if="createdAtLabel"> · {{ createdAtLabel }}</template>
            </span>
          </p>
        </div>
      </div>
      <div class="project-home-indicators mt-3">
        <span v-for="item in indicators" :key="item.label" class="project-home-indicator">
          <span class="project-home-indicator__value">{{ item.value }}</span>
          <span class="project-home-indicator__label">{{ item.label }}</span>
        </span>
      </div>
    </div>

    <div v-if="isParticipant" class="mb-3">
      <div class="d-flex align-items-center justify-content-between gap-2 mb-2">
        <h6 class="mb-0">Analyses</h6>
        <button
          v-if="canManage"
          type="button"
          class="btn btn-sm btn-outline-primary"
          @click="emit('go-section', 'analytics')"
        >
          Manage on Analytics
        </button>
      </div>
      <p v-if="analysesLoading" class="small text-muted mb-0">Loading analyses…</p>
      <ul v-else-if="analyses.length" class="list-group">
        <li
          v-for="item in analyses"
          :key="item.key"
          class="list-group-item d-flex justify-content-between align-items-start gap-2"
        >
          <div class="min-w-0">
            <div class="fw-semibold">{{ item.title }}</div>
            <div v-if="item.summary" class="small text-muted">{{ item.summary }}</div>
          </div>
          <button
            type="button"
            class="btn btn-sm btn-outline-primary flex-shrink-0"
            @click="emit('go-section', 'analytics')"
          >
            Open
          </button>
        </li>
      </ul>
      <p v-else class="small text-muted mb-0">
        None yet.
        <template v-if="canManage">Add them on Analytics.</template>
      </p>
    </div>

    <h6 class="mb-2">What to do</h6>
    <div class="row g-2">
      <div v-for="step in nextSteps" :key="step.title" class="col-12 col-md-6 col-xl-3">
        <div class="card h-100">
          <div class="card-body d-flex flex-column">
            <h6 class="card-title">{{ step.title }}</h6>
            <p class="card-text small text-muted flex-grow-1 mb-2">{{ step.text }}</p>
            <button
              type="button"
              class="btn btn-sm btn-primary align-self-start"
              @click="emit('go-section', step.section)"
            >
              {{ step.label }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <p class="small text-muted mt-3 mb-0">
      Discover datasets other teams marked Discoverable in
      the team's <router-link :to="{ name: 'adminDatasets' }">dataset catalog</router-link>.
      Those are metadata only until they share.
    </p>
  </div>
</template>

<style scoped>
.project-home-indicators {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 1rem;
}

.project-home-indicator {
  font-size: 0.8rem;
  color: var(--bs-secondary-color);
  white-space: nowrap;
}

.project-home-indicator__value {
  font-weight: 600;
  color: var(--bs-body-color);
}

.project-home-indicator__label {
  margin-left: 0.2rem;
}
</style>
