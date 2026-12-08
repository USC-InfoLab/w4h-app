<script setup>
/**
 * Admin home (no project selected): summary of what the Admin manages.
 * Primary access is the top icon rail — this page is the overview, not a card maze.
 */
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { api, authHeaders } from '@/utils/api';
import WelcomeNextSteps from '@/components/home/WelcomeNextSteps.vue';
import { useUserStore } from '@/stores/user';
import {
  getAdminNextStepCards,
  dismissAdminNextSteps,
  isAdminNextStepsDismissed,
  restoreAdminNextSteps,
} from '@/components/home/nextStepCards';
import { useTeamContext } from '@/composables/useTeamContext';

const router = useRouter();
const userStore = useUserStore();
const { user } = storeToRefs(userStore);
const { projectChoices, loadProjects, activeLab } = useTeamContext();

const adminNextStepCards = computed(() =>
  getAdminNextStepCards({
    hasTeam: (user.value?.team_memberships || []).length > 0,
    labName: activeLab.value?.name || '',
  })
);

const snapshot = ref(null);
const loading = ref(false);
const loadError = ref('');
const showAdminNextSteps = ref(!isAdminNextStepsDismissed());

function hideAdminNextSteps() {
  dismissAdminNextSteps();
  showAdminNextSteps.value = false;
}

function showSetupGuide() {
  restoreAdminNextSteps();
  showAdminNextSteps.value = true;
}

const kpiCards = computed(() => {
  const k = snapshot.value?.kpis || {};
  return [
    { label: 'Members', value: k.members ?? '—', icon: 'bi bi-people', to: { name: 'users' } },
    { label: 'Projects', value: k.projects ?? '—', icon: 'bi bi-folder', to: { name: 'adminProjects' } },
    { label: 'Datasets', value: k.datasets ?? '—', icon: 'bi bi-database', to: { name: 'adminDatasets' } },
    { label: 'Analyses', value: k.analyses ?? '—', icon: 'bi bi-graph-up', to: { name: 'adminProjects' } },
  ];
});

const attentionItems = computed(() => {
  const a = snapshot.value?.attention || {};
  return [
    {
      label: 'Invites pending',
      value: a.invites_pending ?? 0,
      raise: (a.invites_pending ?? 0) > 0,
      to: { name: 'users' },
      linkLabel: 'Open People',
    },
    {
      label: 'Projects not documented',
      value: a.projects_without_docs ?? 0,
      raise: (a.projects_without_docs ?? 0) > 0,
      to: { name: 'adminProjects' },
      linkLabel: 'Open Projects',
    },
  ];
});

const recentProjects = computed(() =>
  [...projectChoices.value]
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
    .slice(0, 8)
);

async function loadTeamSnapshot() {
  loading.value = true;
  loadError.value = '';
  try {
    const res = await api.get('config/team-home', authHeaders());
    snapshot.value = res.data || null;
  } catch (error) {
    loadError.value =
      error.response?.data?.error || error.message || 'Failed to load home.';
    snapshot.value = null;
  } finally {
    loading.value = false;
  }
}

/** Admin home opens a project's Admin page (settings); the project menu opens its workspace. */
function openProject(project) {
  router.push({
    name: 'adminProjectManage',
    params: { id: project.slug || project.id },
  });
}

onMounted(async () => {
  await loadProjects();
  await loadTeamSnapshot();
});
</script>

<template>
  <div>
    <p v-if="activeLab?.name" class="small text-muted mb-2">
      Lab
      <span class="text-body fw-semibold">{{ activeLab.name }}</span>
      ·
      <router-link :to="{ name: 'labSettings' }">Lab settings</router-link>
    </p>
    <WelcomeNextSteps
      v-if="showAdminNextSteps"
      title="Get started"
      subtitle="Confirm the lab name, create a project, load your data, then analyze and document. Inviting people and extra teams are optional later."
      :cards="adminNextStepCards"
      dismissable
      @dismiss="hideAdminNextSteps"
    />

    <div v-if="!showAdminNextSteps" class="d-flex justify-content-end mb-3">
      <button
        type="button"
        class="btn btn-sm btn-outline-primary"
        @click="showSetupGuide"
      >
        Show setup guide
      </button>
    </div>

    <div v-if="loadError" class="alert alert-danger">{{ loadError }}</div>

    <div v-if="loading && !snapshot" class="text-center my-5">
      <div class="spinner-border text-primary" role="status" />
      <p class="mt-2 text-muted">Loading…</p>
    </div>

    <template v-if="snapshot">
      <div v-if="snapshot.note" class="alert alert-warning py-2">{{ snapshot.note }}</div>

      <div class="row g-2 mb-3">
        <div v-for="kpi in kpiCards" :key="kpi.label" class="col-6 col-md-4 col-xl">
          <router-link :to="kpi.to" class="card h-100 text-decoration-none admin-kpi-card">
            <div class="card-body py-3 d-flex justify-content-between align-items-start gap-2">
              <div>
                <div class="text-muted small">{{ kpi.label }}</div>
                <div class="fs-4 fw-semibold text-body">{{ kpi.value }}</div>
              </div>
              <i :class="kpi.icon" class="text-muted fs-5" aria-hidden="true"></i>
            </div>
          </router-link>
        </div>
      </div>

      <div class="row g-3 mb-3">
        <div class="col-12 col-lg-6">
          <div class="card h-100">
            <div class="card-body">
              <h6 class="card-title">Needs attention</h6>
              <ul class="list-unstyled mb-0 small">
                <li v-for="item in attentionItems" :key="item.label" class="mb-2">
                  <div class="d-flex justify-content-between gap-2">
                    <span :class="item.raise ? 'fw-semibold' : ''">{{ item.label }}</span>
                    <span :class="item.raise ? 'badge text-bg-warning' : 'text-muted'">
                      {{ item.value }}
                    </span>
                  </div>
                  <router-link v-if="item.to && item.linkLabel" :to="item.to" class="small">
                    {{ item.linkLabel }}
                  </router-link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div class="col-12 col-lg-6">
          <div class="card h-100">
            <div class="card-body">
              <div class="d-flex justify-content-between align-items-center mb-2">
                <h6 class="card-title mb-0">Projects</h6>
                <router-link :to="{ name: 'adminProjects' }" class="small">View all</router-link>
              </div>
              <ul v-if="recentProjects.length" class="list-group list-group-flush">
                <li
                  v-for="project in recentProjects"
                  :key="project.id"
                  class="list-group-item list-group-item-action px-0 d-flex justify-content-between align-items-center"
                  role="button"
                  @click="openProject(project)"
                >
                  <span class="text-truncate">{{ project.name }}</span>
                  <i class="bi bi-chevron-right text-muted" aria-hidden="true"></i>
                </li>
              </ul>
              <p v-else class="small text-muted mb-0">
                No projects yet — use <strong>Get started</strong> above, or
                <router-link :to="{ name: 'adminProjectsAdd' }">create one</router-link>.
              </p>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.admin-kpi-card {
  color: inherit;
  transition: background-color 0.15s ease;
}

.admin-kpi-card:hover {
  background-color: var(--bs-tertiary-bg);
}
</style>
