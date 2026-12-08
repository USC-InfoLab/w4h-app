<template>
  <main role="main" class="container-fluid text-start">
    <div v-if="showCatalog" class="d-flex align-items-center justify-content-between gap-3 mb-3">
      <h5 class="mb-0">Projects</h5>
      <div class="d-flex align-items-center gap-2">
        <label class="visually-hidden" for="project-status-filter">Filter</label>
        <select
          id="project-status-filter"
          class="form-select form-select-sm"
          style="width: auto;"
          :value="statusFilter"
          @change="onStatusFilterChange"
        >
          <option value="all">All</option>
          <option value="active">Active</option>
          <option value="archived">Archived</option>
        </select>
        <button
          v-if="canCreateProject"
          class="btn btn-sm btn-primary"
          @click="$router.push({ name: 'adminProjectsAdd' })"
        >
          <i class="bi bi-plus"></i> Add project
        </button>
      </div>
    </div>

    <div v-if="errorMessage" class="alert alert-danger">
      {{ errorMessage }}
    </div>

    <div v-if="loading || !showCatalog" class="text-center mt-5">
      <div class="spinner-border text-primary" role="status"></div>
      <p>Loading projects...</p>
    </div>

    <section v-else-if="visibleProjects.length" class="card mb-3">
      <div class="catalog-table-wrap">
        <table class="table table-hover align-middle mb-0 catalog-table catalog-table--stack catalog-table--no-data">
          <thead>
            <tr>
              <SortHeader :sort="projectSort" column="name">Project</SortHeader>
              <SortHeader :sort="projectSort" column="datasets">Datasets</SortHeader>
              <th scope="col"><span class="visually-hidden">Action</span></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="project in sortedProjects"
              :key="project.id"
              :id="`project-row-${project.id}`"
              :class="{ 'catalog-row--highlight': highlightId === String(project.id) }"
            >
              <td class="cell-name">
                <div class="fw-semibold text-truncate">
                  <i class="bi bi-folder me-1" aria-hidden="true"></i>{{ project.name || project.id }}
                  <span v-if="project.status === 'archived'" class="badge text-bg-secondary ms-1">Archived</span>
                </div>
                <div v-if="project.description" class="small text-muted text-truncate">
                  {{ project.description }}
                </div>
              </td>
              <td class="cell-chips">
                <DatasetChips
                  :datasets="datasetsOf(project)"
                  :empty-text="project.status === 'archived' ? 'Not shown while archived' : 'No datasets'"
                />
              </td>
              <td class="text-end text-nowrap cell-action">
                <!-- Archived projects are not opened: an Admin restores them first. -->
                <button
                  v-if="project.status === 'archived' && canCreateProject"
                  type="button"
                  class="btn btn-sm btn-outline-primary"
                  :disabled="restoringId === project.id"
                  @click="restoreProject(project)"
                >
                  <span v-if="restoringId === project.id" class="spinner-border spinner-border-sm me-1" />
                  Restore
                </button>
                <button
                  v-else-if="project.status !== 'archived'"
                  type="button"
                  class="btn btn-sm btn-outline-primary"
                  @click="openProject(project)"
                >
                  <!-- Same words as Datasets: Admins manage; the project menu is where you work in it. -->
                  {{ canCreateProject ? 'Manage' : 'Open' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <div v-else class="text-center my-5">
      <p v-if="listingArchived" class="text-muted mb-0">No archived projects.</p>
      <p v-else class="text-muted mb-0">No projects yet.</p>
    </div>
  </main>
</template>

<script setup>
import { ref, onMounted, computed, watch, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, authHeaders } from '@/utils/api';
import { useUserStore } from '@/stores/user';
import { canManageTeam, isSuperAdmin } from '@/utils/roles';
import { useTeamContext } from '@/composables/useTeamContext';
import { DatasetChips } from '@/components/catalog/CatalogChips';
import { SortHeader, useCatalogSort } from '@/components/catalog/catalogSort';

const route = useRoute();
const router = useRouter();
const userStore = useUserStore();
const {
  setActiveProject,
  activeProject,
  activeProjectId,
  loadProjects,
  activeLab,
} = useTeamContext();
const callerIsSuper = isSuperAdmin(userStore.user?.role);

const projects = ref([]);
const loading = ref(true);
const errorMessage = ref('');

function statusFromQuery(value) {
  const v = String(value || '');
  if (v === 'archived' || v === 'all') return v;
  return 'active';
}

const statusFilter = ref(statusFromQuery(route.query.status));
const listingArchived = computed(() => statusFilter.value === 'archived');
const showCatalog = computed(
  () =>
    listingArchived.value
    || callerIsSuper
    || canManageTeam(userStore.user?.role, userStore.user?.caps)
);
const canCreateProject = computed(() =>
  canManageTeam(userStore.user?.role, userStore.user?.caps)
);

/** The lab selected in the header only — another lab's projects are reached by switching lab. */
const visibleProjects = computed(() => {
  const rows = Array.isArray(projects.value) ? projects.value : [];
  const teamIds = new Set(activeLab.value?.teamIds || []);
  if (!teamIds.size || callerIsSuper) return rows;
  return rows.filter((p) => teamIds.has(String(p.team_id ?? '')));
});

const restoringId = ref('');

/** The lab's dataset catalog, turned around: project id → its linked datasets. */
const datasetsByProject = ref(new Map());

async function loadDatasetLinks() {
  try {
    const res = await api.get('datasets', {
      ...authHeaders(),
      params: { catalog: 1, ...(activeLab.value?.id ? { lab_id: activeLab.value.id } : {}) },
    });
    const map = new Map();
    for (const d of Array.isArray(res.data) ? res.data : []) {
      if (d.source_kind === 'listed') continue;
      for (const p of d.projects || []) {
        const key = String(p.id);
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(d);
      }
    }
    for (const list of map.values()) list.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    datasetsByProject.value = map;
  } catch {
    // The datasets column is a summary; the list still works without it.
    datasetsByProject.value = new Map();
  }
}

function datasetsOf(project) {
  return datasetsByProject.value.get(String(project.id)) || [];
}

/** Datasets column sorts by how many datasets, then by how many tables they hold. */
const projectSort = useCatalogSort(visibleProjects, {
  name: { value: (p) => p.name || p.id },
  datasets: {
    value: (p) => {
      const list = datasetsOf(p);
      return list.length * 1e6 + list.reduce((n, d) => n + Number(d.table_count ?? 0), 0);
    },
    numeric: true,
  },
});
const sortedProjects = projectSort.sorted;

async function restoreProject(project) {
  if (!project?.id) return;
  if (!window.confirm(`Restore ${project.name || 'this project'}? It goes back to the project menu.`)) return;
  restoringId.value = project.id;
  errorMessage.value = '';
  try {
    await api.patch(`projects/${encodeURIComponent(project.id)}`, { status: 'active' }, authHeaders());
    await loadProjects();
    await loadProjectList();
  } catch (error) {
    errorMessage.value = error.response?.data?.error || error.message || 'Failed to restore project.';
  } finally {
    restoringId.value = '';
  }
}

/** ?highlight=<project id>: links from Datasets land here, on that project, without entering it. */
const highlightId = computed(() => String(route.query.highlight || ''));

async function scrollToHighlight() {
  if (!highlightId.value) return;
  await nextTick();
  document.getElementById(`project-row-${highlightId.value}`)?.scrollIntoView({ block: 'center' });
}

async function loadProjectList() {
  loading.value = true;
  try {
    const [res] = await Promise.all([
      api.get('projects', { ...authHeaders(), params: { status: statusFilter.value } }),
      loadDatasetLinks(),
    ]);
    projects.value = Array.isArray(res.data) ? res.data : [];
    loading.value = false;
    scrollToHighlight();
  } catch (error) {
    errorMessage.value = error.response?.data?.error || error.message || 'Failed to load projects.';
    projects.value = [];
  } finally {
    loading.value = false;
  }
}

function workspaceTarget() {
  const row = activeProject.value;
  return row?.slug || row?.id || activeProjectId.value || '';
}

async function enterListOrRedirect() {
  if (showCatalog.value) {
    document.title = 'Projects';
    await loadProjectList();
    return;
  }
  let id = workspaceTarget();
  if (!id) {
    await loadProjects();
    id = workspaceTarget();
  }
  if (id) {
    router.replace({ name: 'adminProjectsEdit', params: { id } });
    return;
  }
  router.replace({ name: 'home' });
}

function onStatusFilterChange(event) {
  const status = statusFromQuery(event.target?.value);
  const query = status === 'active' ? {} : { status };
  router.replace({ name: 'adminProjects', query });
}

watch(
  () => route.query.status,
  (value) => {
    const next = statusFromQuery(value);
    if (next === statusFilter.value) return;
    statusFilter.value = next;
    enterListOrRedirect();
  }
);

watch(
  () => activeLab.value?.id,
  (next, prev) => {
    if (next && prev && next !== prev && showCatalog.value) loadDatasetLinks();
  }
);

onMounted(() => {
  enterListOrRedirect();
});

function openProject(project) {
  const projectRef = project.slug || project.id;
  setActiveProject(String(project.id));
  if (canCreateProject.value) {
    // Admin home → Projects opens the project's Admin page; the project menu opens its workspace.
    router.push({ name: 'adminProjectManage', params: { id: projectRef } });
    return;
  }
  router.push({ name: 'projectWorkspace', params: { id: projectRef } });
}
</script>
