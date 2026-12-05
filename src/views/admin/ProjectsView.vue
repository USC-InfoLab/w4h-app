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

    <ul v-else-if="visibleProjects.length" class="list-group">
      <li
        v-for="project in visibleProjects"
        :key="project.id"
        class="list-group-item d-flex justify-content-between align-items-center gap-3"
      >
        <div class="min-w-0">
          <div class="fw-semibold text-truncate">
            {{ project.name || project.id }}
            <span v-if="project.status === 'archived'" class="badge text-bg-secondary ms-1">Archived</span>
          </div>
          <div v-if="project.description" class="small text-muted text-truncate">
            {{ project.description }}
          </div>
        </div>
        <button
          type="button"
          class="btn btn-sm btn-outline-primary flex-shrink-0"
          @click="openProject(project)"
        >
          Open
        </button>
      </li>
    </ul>

    <div v-else class="text-center my-5">
      <p v-if="listingArchived" class="text-muted mb-0">No archived projects.</p>
      <p v-else class="text-muted mb-0">No projects yet.</p>
    </div>
  </main>
</template>

<script setup>
import { ref, onMounted, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, authHeaders } from '@/utils/api';
import { useUserStore } from '@/stores/user';
import { canManageTeam, isSuperAdmin } from '@/utils/roles';
import { useTeamContext } from '@/composables/useTeamContext';

const route = useRoute();
const router = useRouter();
const userStore = useUserStore();
const {
  setActiveProject,
  activeProject,
  activeProjectId,
  loadProjects,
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

const visibleProjects = computed(() =>
  Array.isArray(projects.value) ? projects.value : []
);

async function loadProjectList() {
  loading.value = true;
  try {
    const res = await api.get('projects', { ...authHeaders(), params: { status: statusFilter.value } });
    projects.value = Array.isArray(res.data) ? res.data : [];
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

onMounted(() => {
  enterListOrRedirect();
});

function openProject(project) {
  const projectRef = project.slug || project.id;
  setActiveProject(String(project.id));
  if (canCreateProject.value) {
    router.push({ name: 'adminProjectsEdit', params: { id: projectRef } });
    return;
  }
  router.push({ name: 'projectWorkspace', params: { id: projectRef } });
}
</script>
