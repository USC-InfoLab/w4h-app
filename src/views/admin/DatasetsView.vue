<template>
  <main role="main" class="container-fluid datasets-page">
    <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
      <h5 class="mb-0 me-auto">Datasets</h5>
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
    <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
      <label class="visually-hidden" for="dataset-search">Search datasets</label>
      <input
        id="dataset-search"
        v-model.trim="search"
        type="search"
        class="form-control form-control-sm catalog-search"
        placeholder="Search datasets or projects"
      />
      <label class="visually-hidden" for="dataset-status-filter">Status</label>
      <select
        id="dataset-status-filter"
        class="form-select form-select-sm w-auto"
        :value="statusFilter"
        @change="statusFilter = $event.target.value"
      >
        <option value="active">Active</option>
        <option value="archived">Archived</option>
        <option value="all">Active and archived</option>
      </select>
    </div>
    <p class="small text-muted mb-3">
      A dataset belongs to one lab and can be linked into several projects. Every project that
      links it sees the same tables.
    </p>

    <div v-if="errorMessage" class="alert alert-danger">{{ errorMessage }}</div>

    <div v-if="loading" class="text-center mt-5">
      <div class="spinner-border text-primary" role="status"></div>
      <p>Loading datasets…</p>
    </div>

    <template v-else>
      <!-- Summary doubles as quick filters for what needs an Admin's attention. -->
      <div v-if="owned.length" class="d-flex flex-wrap align-items-center gap-2 mb-3 small">
        <button
          type="button"
          class="btn btn-sm rounded-pill"
          :class="quick === 'all' ? 'btn-dark' : 'btn-outline-secondary'"
          @click="quick = 'all'"
        >
          {{ owned.length }} in {{ labName }}
        </button>
        <button
          v-if="emptyCount"
          type="button"
          class="btn btn-sm rounded-pill"
          :class="quick === 'empty' ? 'btn-warning' : 'btn-outline-warning text-body'"
          @click="quick = quick === 'empty' ? 'all' : 'empty'"
        >
          {{ emptyCount }} empty
        </button>
        <button
          v-if="unlinkedCount"
          type="button"
          class="btn btn-sm rounded-pill"
          :class="quick === 'unlinked' ? 'btn-secondary' : 'btn-outline-secondary'"
          @click="quick = quick === 'unlinked' ? 'all' : 'unlinked'"
        >
          {{ unlinkedCount }} not in a project
        </button>
      </div>

      <!-- ── By dataset ─────────────────────────────────────────────── -->
        <section class="card mb-3">
          <!-- Only labelled when other sections (shared / other labs) are on the page too. -->
          <div v-if="sharedShown.length || listedShown.length" class="card-header bg-transparent d-flex align-items-center gap-2">
            <h6 class="mb-0">{{ labName }}</h6>
            <span class="badge text-bg-light border">{{ ownedShown.length }}</span>
          </div>
          <div v-if="ownedShown.length" class="catalog-table-wrap">
            <table class="table table-hover align-middle mb-0 catalog-table catalog-table--stack">
              <thead>
                <tr class="small text-muted">
                  <SortHeader :sort="ownedSort" column="name">Dataset</SortHeader>
                  <SortHeader :sort="ownedSort" column="tables">Data</SortHeader>
                  <SortHeader :sort="ownedSort" column="projects">Projects</SortHeader>
                  <th scope="col"><span class="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="d in ownedSorted" :key="d.id">
                  <td class="cell-name">
                    <div class="fw-semibold text-truncate">
                      {{ d.name || d.id }}
                      <span v-if="d.status === 'archived'" class="badge text-bg-secondary ms-1">Archived</span>
                      <span v-if="d.read_only" class="badge text-bg-info ms-1">Sample</span>
                      <span
                        v-if="d.discoverable === false"
                        class="badge text-bg-secondary fw-normal ms-1"
                        title="Other labs cannot see this dataset in their catalog"
                      >
                        <i class="bi bi-eye-slash" aria-hidden="true"></i> Hidden
                      </span>
                    </div>
                    <div v-if="d.description" class="small text-muted text-truncate">{{ d.description }}</div>
                  </td>
                  <td class="text-nowrap cell-data">
                    <span v-if="tableCount(d)" class="small">
                      {{ tableCount(d) }} {{ tableCount(d) === 1 ? 'table' : 'tables' }}
                    </span>
                    <span v-else class="badge text-bg-warning-subtle text-warning-emphasis border">Empty</span>
                  </td>
                  <td class="cell-chips">
                    <ProjectChips :projects="d.projects" :mine="myProjectIds" />
                  </td>
                  <td class="text-end text-nowrap cell-action">
                    <router-link
                      v-if="canEditDataset(d)"
                      class="btn btn-sm btn-outline-primary"
                      :to="{ name: 'adminDatasetsEdit', params: { id: d.id } }"
                    >
                      Manage
                    </router-link>
                    <router-link
                      v-else
                      class="btn btn-sm btn-link text-decoration-none"
                      :to="{ name: 'adminDatasetsEdit', params: { id: d.id } }"
                    >
                      View
                    </router-link>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-else class="card-body small text-muted">
            <template v-if="search || quick !== 'all'">Nothing matches.</template>
            <template v-else-if="statusFilter === 'archived'">No archived datasets.</template>
            <template v-else>
              No datasets yet.
              <router-link v-if="canAddDataset" :to="{ name: 'adminDatasetsAdd' }">Create the first one</router-link>
              <template v-if="canAddDataset">, or create one from a project’s Settings.</template>
            </template>
          </div>
        </section>

        <section v-if="sharedShown.length" class="card mb-3">
          <div class="card-header bg-transparent d-flex align-items-center gap-2">
            <h6 class="mb-0">Shared with {{ labName }}</h6>
            <span class="badge text-bg-light border">{{ sharedShown.length }}</span>
            <span class="small text-muted ms-2">Owned by another lab. Link them from a project’s Settings.</span>
          </div>
          <div class="catalog-table-wrap">
            <table class="table table-hover align-middle mb-0 catalog-table catalog-table--stack">
              <thead>
                <tr class="small text-muted">
                  <SortHeader :sort="sharedSort" column="name">Dataset</SortHeader>
                  <SortHeader :sort="sharedSort" column="owner">Owner</SortHeader>
                  <SortHeader :sort="sharedSort" column="projects">Your projects</SortHeader>
                </tr>
              </thead>
              <tbody>
                <tr v-for="d in sharedSorted" :key="d.id">
                  <td class="cell-name">
                    <div class="fw-semibold text-truncate">{{ d.name || d.id }}</div>
                    <div v-if="d.description" class="small text-muted text-truncate">{{ d.description }}</div>
                  </td>
                  <td class="small text-nowrap cell-data">{{ d.team_name || '—' }}</td>
                  <td class="cell-chips">
                    <ProjectChips :projects="myProjectsOf(d)" :mine="myProjectIds" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <details v-if="listedShown.length" class="card mb-3 listed-card">
          <summary class="card-header bg-transparent d-flex align-items-center gap-2">
            <h6 class="mb-0">Other labs</h6>
            <span class="badge text-bg-light border">{{ listedShown.length }}</span>
            <span class="small text-muted ms-2">Discoverable, not shared with you. Ask the owner for access.</span>
          </summary>
          <ul class="list-group list-group-flush">
            <li v-for="d in listedShown" :key="d.id" class="list-group-item d-flex flex-wrap gap-2 align-items-start">
              <div class="min-w-0 flex-grow-1">
                <div class="fw-semibold">{{ d.name || d.id }}</div>
                <div v-if="d.description" class="small text-muted">{{ d.description }}</div>
              </div>
              <div class="small text-end">
                <div class="text-muted">{{ d.team_name || '—' }}</div>
                <a
                  v-if="firstContact(d)"
                  :href="`mailto:${firstContact(d)}?subject=${encodeURIComponent('Access request: ' + (d.name || d.id))}`"
                >
                  Request access
                </a>
              </div>
            </li>
          </ul>
        </details>
    </template>
  </main>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { ProjectChips } from '@/components/catalog/CatalogChips';
import { SortHeader, useCatalogSort } from '@/components/catalog/catalogSort';
import { api, authHeaders } from '@/utils/api';
import { useUserStore } from '@/stores/user';
import { canManageTeam } from '@/utils/roles';
import { useTeamContext } from '@/composables/useTeamContext';

const userStore = useUserStore();
const { projectChoices, loadProjects, activeLab } = useTeamContext();
const labName = computed(() => activeLab.value?.name || 'your lab');
const canAddDataset = computed(() => canManageTeam(userStore.user?.role, userStore.user?.caps));

const datasets = ref([]);
const loading = ref(true);
const errorMessage = ref('');
const statusFilter = ref('active');
const quick = ref('all');
const search = ref('');

const myProjectIds = computed(() => new Map(projectChoices.value.map((p) => [String(p.id), p])));

function isOwned(d) {
  return d?.source_kind === 'local' || !d?.source_kind;
}

/** From the API: an Admin of the owning team (same rule as rename / archive / delete). */
function canEditDataset(d) {
  return d?.can_manage === true;
}

function tableCount(d) {
  return Number(d?.table_count ?? 0);
}

/** A shared dataset may also be linked into the owner's projects: show only yours. */
function myProjectsOf(d) {
  return (d.projects || []).filter((p) => myProjectIds.value.has(String(p.id)));
}

function firstContact(d) {
  return String(d?.contact_emails || '').split(',').map((e) => e.trim()).find(Boolean) || '';
}

function matches(d) {
  const q = search.value.toLowerCase();
  if (!q) return true;
  const hay = [d.name, d.id, d.description, d.team_name, ...(d.projects || []).map((p) => p.name)]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

const owned = computed(() => datasets.value.filter(isOwned));
const shared = computed(() => datasets.value.filter((d) => d.source_kind === 'shared'));
const listed = computed(() => datasets.value.filter((d) => d.source_kind === 'listed'));

const emptyCount = computed(() => owned.value.filter((d) => !tableCount(d)).length);
const unlinkedCount = computed(() => owned.value.filter((d) => !(d.projects || []).length).length);

const ownedShown = computed(() =>
  owned.value.filter((d) => {
    if (quick.value === 'empty' && tableCount(d)) return false;
    if (quick.value === 'unlinked' && (d.projects || []).length) return false;
    return matches(d);
  })
);
const sharedShown = computed(() => (quick.value === 'all' ? shared.value.filter(matches) : []));
const listedShown = computed(() => (quick.value === 'all' ? listed.value.filter(matches) : []));

const datasetName = (d) => d.name || d.id;
const ownedSort = useCatalogSort(ownedShown, {
  name: { value: datasetName },
  tables: { value: (d) => tableCount(d), numeric: true },
  projects: { value: (d) => (d.projects || []).length, numeric: true },
});
const ownedSorted = ownedSort.sorted;
const sharedSort = useCatalogSort(sharedShown, {
  name: { value: datasetName },
  owner: { value: (d) => d.team_name || '' },
  projects: { value: (d) => myProjectsOf(d).length, numeric: true },
});
const sharedSorted = sharedSort.sorted;

async function loadDatasets() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await api.get('datasets', {
      ...authHeaders(),
      params: {
        catalog: 1,
        status: statusFilter.value,
        ...(activeLab.value?.id ? { lab_id: activeLab.value.id } : {}),
      },
    });
    datasets.value = Array.isArray(res.data) ? res.data : [];
  } catch (error) {
    errorMessage.value = error.response?.data?.error || error.message || 'Failed to load datasets.';
    datasets.value = [];
  } finally {
    loading.value = false;
  }
}

watch(statusFilter, loadDatasets);
// Switching lab in the header switches this list.
watch(() => activeLab.value?.id, (next, prev) => {
  if (prev !== undefined && next !== prev) loadDatasets();
});

onMounted(async () => {
  document.title = 'Datasets';
  // Projects first: they resolve which lab is active, and the list is scoped to it.
  await loadProjects();
  await loadDatasets();
});
</script>

<style scoped>
.listed-card > summary {
  cursor: pointer;
  list-style: none;
}

.listed-card > summary::-webkit-details-marker {
  display: none;
}
</style>
