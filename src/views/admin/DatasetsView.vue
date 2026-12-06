<template>
  <main role="main" class="container-fluid">
    <div class="d-flex align-items-center justify-content-between gap-3 mb-3">
      <h5 class="mb-0">Datasets</h5>
      <div class="d-flex align-items-center gap-2">
        <label class="visually-hidden" for="dataset-owner-filter">Owner</label>
        <select
          id="dataset-owner-filter"
          class="form-select form-select-sm"
          style="width: auto;"
          v-model="filter"
        >
          <option value="all">All owners</option>
          <option value="mine">Mine</option>
          <option value="others">Others</option>
          <option value="shared">Shared</option>
        </select>
        <label class="visually-hidden" for="dataset-status-filter">Status</label>
        <select
          id="dataset-status-filter"
          class="form-select form-select-sm"
          style="width: auto;"
          :value="statusFilter"
          @change="onStatusFilterChange"
        >
          <option value="all">All</option>
          <option value="active">Active</option>
          <option value="archived">Archived</option>
        </select>
        <router-link
          v-if="canAddDataset"
          class="btn btn-sm btn-outline-secondary"
          :to="{ name: 'adminDatasetsShares' }"
        >
          Shares
        </router-link>
        <button
          v-if="canAddDataset"
          class="btn btn-sm btn-primary"
          @click="$router.push({ name: 'adminDatasetsAdd' })"
        >
          <i class="bi bi-plus"></i> Add dataset
        </button>
      </div>
    </div>

    <div v-if="errorMessage" class="alert alert-danger">
      {{ errorMessage }}
    </div>

    <div v-if="loading" class="text-center mt-5">
      <div class="spinner-border text-primary" role="status"></div>
      <p>Loading datasets...</p>
    </div>

    <ul v-else-if="filteredDatasets.length" class="list-group">
      <li
        v-for="dataset in filteredDatasets"
        :key="dataset.id"
        class="list-group-item d-flex justify-content-between align-items-center gap-2"
      >
        <div class="min-w-0">
          <div class="fw-semibold">
            {{ dataset.name || dataset.id }}
            <span v-if="dataset.status === 'archived'" class="badge text-bg-secondary ms-1">Archived</span>
          </div>
          <small class="text-muted">
            <template v-if="dataset.team_name">{{ dataset.team_name }}</template>
            <template v-if="dataset.source_kind === 'shared' || dataset.source_kind === 'listed'">
              <span v-if="dataset.team_name"> · </span>{{ dataset.source_label || dataset.source_kind }}
            </template>
            <template v-if="dataset.source_kind === 'local'">
              <span v-if="dataset.team_name"> · </span>
              <span>Projects: {{ dataset.project_names || 'None' }}</span>
              <span> · </span>
              <span>
                {{ dataset.table_count ?? 0 }}
                {{ Number(dataset.table_count) === 1 ? 'table' : 'tables' }}
              </span>
              <span v-if="dataset.discoverable === false"> · Hidden from other teams</span>
            </template>
          </small>
          <div
            v-if="dataset.source_kind === 'listed' && dataset.description"
            class="small text-muted mt-1 text-truncate"
          >
            {{ dataset.description }}
          </div>
        </div>
        <button
          v-if="canEditDataset(dataset)"
          class="btn btn-sm btn-outline-primary flex-shrink-0"
          @click="goEdit(dataset.id)"
        >
          Edit
        </button>
        <span v-else-if="isOwnedCatalogRow(dataset)" class="small text-muted flex-shrink-0">
          View only
        </span>
        <span v-else class="small text-muted flex-shrink-0">
          {{ dataset.source_kind === 'shared' ? 'Shared' : 'Listed' }}
        </span>
      </li>
    </ul>

    <div v-else class="text-center my-5">
      <p class="text-muted mb-3">
        <template v-if="filter === 'all' || filter === 'mine'">
          <template v-if="statusFilter === 'archived'">No archived datasets.</template>
          <template v-else>No datasets yet.</template>
        </template>
        <template v-else-if="filter === 'others'">No discoverable datasets from other teams.</template>
        <template v-else>No datasets shared with your team.</template>
      </p>
      <button
        v-if="(filter === 'all' || filter === 'mine') && canAddDataset"
        class="btn btn-primary btn-sm"
        @click="$router.push({ name: 'adminDatasetsAdd' })"
      >
        Create the first dataset
      </button>
    </div>
  </main>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, authHeaders } from '@/utils/api';
import { useUserStore } from '@/stores/user';
import { canManageTeam } from '@/utils/roles';

const router = useRouter();
const userStore = useUserStore();
const canAddDataset = computed(() =>
  canManageTeam(userStore.user?.role, userStore.user?.caps)
);

function isOwnedCatalogRow(dataset) {
  return dataset?.source_kind === 'local' || !dataset?.source_kind;
}

function canEditDataset(dataset) {
  return canAddDataset.value && isOwnedCatalogRow(dataset);
}
const datasets = ref([]);
const loading = ref(true);
const errorMessage = ref('');
const filter = ref('all');
const statusFilter = ref('active');

const filteredDatasets = computed(() => {
  const rows = datasets.value;
  if (filter.value === 'all') return rows;
  if (filter.value === 'shared') {
    return rows.filter((d) => d.source_kind === 'shared');
  }
  if (filter.value === 'others') {
    return rows.filter((d) => d.source_kind === 'listed');
  }
  return rows.filter((d) => d.source_kind === 'local' || !d.source_kind);
});

async function loadDatasets() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await api.get('datasets', {
      ...authHeaders(),
      params: { catalog: 1, status: statusFilter.value }
    });
    datasets.value = Array.isArray(res.data) ? res.data : [];
  } catch (error) {
    errorMessage.value = error.response?.data?.error || error.message || 'Failed to load datasets.';
    datasets.value = [];
  } finally {
    loading.value = false;
  }
}

function onStatusFilterChange(event) {
  statusFilter.value = event.target.value;
}

watch(statusFilter, () => {
  loadDatasets();
});

onMounted(async () => {
  document.title = 'Datasets';
  await loadDatasets();
});

function goEdit(id) {
  router.push({ name: 'adminDatasetsEdit', params: { id } });
}
</script>
