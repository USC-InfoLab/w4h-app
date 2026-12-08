<template>
  <div v-if="showSwitcher" ref="rootEl" class="dropdown team-context-switcher">
    <button
      ref="toggleEl"
      class="dropdown-toggle team-context-trigger"
      type="button"
      id="projectContextDropdown"
      data-bs-toggle="dropdown"
      data-bs-auto-close="true"
      aria-expanded="false"
      :aria-label="triggerAria"
    >
      <span class="team-context-label">
        <img
          v-if="showLabLogo"
          :src="labLogoUrl"
          class="team-context-lab-logo"
          alt=""
        />
        <span
          v-else-if="showLabWordmark"
          class="team-context-prefix team-context-wordmark"
        >{{ labWordmark }}</span>
        {{ triggerLabel }}
      </span>
      <span v-if="showArchivedBadge" class="team-context-archived">Archived</span>
    </button>

    <ul class="dropdown-menu team-context-menu" aria-labelledby="projectContextDropdown">
      <li v-if="loading">
        <span class="dropdown-item-text small text-muted">Loading…</span>
      </li>
      <li v-else-if="loadError">
        <span class="dropdown-item-text small text-danger">{{ loadError }}</span>
      </li>
      <template v-else>
        <li v-if="canAddProject">
          <button
            type="button"
            class="dropdown-item team-context-item"
            :class="{ 'is-current': onAdminHome }"
            @click.prevent="goAdminHome"
          >
            <span class="team-context-item-body">
              <span class="team-context-item-name">Admin home</span>
              <span class="team-context-item-meta">Projects, datasets & people</span>
            </span>
            <i v-if="onAdminHome" class="bi bi-check2 team-context-check" aria-hidden="true"></i>
          </button>
        </li>
        <li v-if="canAddProject"><hr class="dropdown-divider" /></li>
        <li v-if="!sortedProjects.length">
          <span class="dropdown-item-text small text-muted">
            {{ hasAnyProject ? 'No active projects' : 'No projects yet' }}
          </span>
        </li>
        <li v-for="project in sortedProjects" :key="'proj-' + project.id">
          <button
            type="button"
            class="dropdown-item team-context-item"
            :class="{ 'is-current': isCurrent(project) }"
            @click.prevent="onSelectProject(project)"
          >
            <span class="team-context-item-body">
              <span class="team-context-item-name">{{ project.name }}</span>
              <span class="team-context-item-meta">{{ projectMeta(project) }}</span>
            </span>
            <i v-if="isCurrent(project)" class="bi bi-check2 team-context-check" aria-hidden="true"></i>
          </button>
        </li>
        <template v-if="labs.length > 1">
          <li><hr class="dropdown-divider" /></li>
          <li><h6 class="dropdown-header">Switch lab</h6></li>
          <li v-for="lab in sortedLabs" :key="'lab-' + lab.id">
            <button
              type="button"
              class="dropdown-item team-context-item"
              :class="{ 'is-current': lab.id === activeLab?.id }"
              @click.prevent="onSelectLab(lab)"
            >
              <span class="team-context-item-body">
                <span class="team-context-item-name">{{ lab.name }}</span>
                <span class="team-context-item-meta">{{ lab.isAdmin ? 'Admin' : 'Member' }}</span>
              </span>
              <i v-if="lab.id === activeLab?.id" class="bi bi-check2 team-context-check" aria-hidden="true"></i>
            </button>
          </li>
        </template>
      </template>
    </ul>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Dropdown } from 'bootstrap';
import { storeToRefs } from 'pinia';
import { useUserStore } from '@/stores/user';
import { canManageTeam, isSuperAdmin } from '@/utils/roles';
import { useTeamContext } from '@/composables/useTeamContext';
import { useProjectNav } from '@/composables/useProjectNav';

const route = useRoute();
const router = useRouter();
const userStore = useUserStore();
const { user } = storeToRefs(userStore);
const isPlatformAdmin = computed(() => isSuperAdmin(user.value?.role));
const canAddProject = computed(() => canManageTeam(user.value?.role, user.value?.caps));

const rootEl = ref(null);
const toggleEl = ref(null);
let rootDropdown = null;

const {
  projectChoices,
  hasAnyProject,
  loading,
  loadError,
  activeProjectId,
  activeProject,
  activeProjectName,
  activeProjectRoleLabel,
  loadProjects,
  setActiveProject,
  clearActiveProject,
  activeLab,
  labLogoUrl,
  labs,
  switchLab,
} = useTeamContext();

const sortedLabs = computed(() =>
  [...labs.value].sort((a, b) => String(a.name).localeCompare(String(b.name)))
);

/** Another lab: its home, with that lab's projects in this menu. */
function onSelectLab(lab) {
  if (lab.id !== activeLab.value?.id) switchLab(lab.id);
  clearLastProjectNav();
  if (route.name !== 'home') router.push({ name: 'home' });
  hideMenu();
}

const { clearLastProjectNav } = useProjectNav();

const creatingProject = computed(() => route.name === 'adminProjectsAdd');
const listingArchived = computed(
  () => route.name === 'adminProjects' && String(route.query.status || '') === 'archived'
);
const onProjectWorkspace = computed(
  () => route.name === 'adminProjectsEdit' || route.name === 'projectWorkspace'
);
// Help is a side trip from a project — keep showing the selected project. Other
// catalog pages (Datasets, Contributions, …) stay detached: storage still holds
// the last project so returning works, but the trigger says "Select a project…".
const onHelp = computed(() => route.name === 'docs' || route.name === 'docNew');
const detachedContext = computed(() => {
  if (creatingProject.value || listingArchived.value) return true;
  if (onProjectWorkspace.value) return false;
  if (onHelp.value && activeProjectId.value) return false;
  return true;
});
const activeProjectIsArchived = computed(() => activeProject.value?.status === 'archived');
/**
 * No project selected — Admin shell (lab home, create project, …).
 * Creating a project is part of that shell, not a fake switcher destination.
 */
// Admins on any admin-shell page (Datasets, People, …) are in Admin home, even when a project
// is still remembered from earlier (e.g. after the browser Back button left a project).
const onAdminHome = computed(
  () => canAddProject.value && !listingArchived.value && (detachedContext.value || !activeProjectId.value)
);
const labWordmark = computed(() => String(activeLab.value?.wordmark || '').trim());
const showLabLogo = computed(() => !!labLogoUrl.value);
const showLabWordmark = computed(() => !labLogoUrl.value && !!labWordmark.value);
const showArchivedBadge = computed(
  () => activeProjectIsArchived.value && !detachedContext.value
);
const triggerLabel = computed(() => {
  if (listingArchived.value) return 'Archived projects';
  if (onAdminHome.value) return 'Admin home';
  // Help keeps the selected project (detachedContext false); do not blank the label.
  if (detachedContext.value) return 'Select a project…';
  return activeProjectName.value || 'Select a project…';
});

/** Flat A–Z list — one row style for every project (no team section headers). */
const sortedProjects = computed(() =>
  [...projectChoices.value].sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' })
  )
);

const multiTeam = computed(() => {
  const teams = new Set(projectChoices.value.map((p) => String(p.teamId || '')));
  return teams.size > 1;
});

const multiRole = computed(() => {
  const roles = new Set(
    projectChoices.value.map((p) => String(p.roleLabel || '').trim()).filter(Boolean)
  );
  return roles.size > 1;
});

/** Second line: team when you have several; else role when roles differ; else blank (row height kept). */
function projectMeta(project) {
  if (multiTeam.value) {
    return String(project.teamName || 'Team').trim() || '\u00a0';
  }
  if (multiRole.value) {
    return String(project.roleLabel || '').trim() || '\u00a0';
  }
  return '\u00a0';
}

const showSwitcher = computed(
  () => !isPlatformAdmin.value && (loading.value || hasAnyProject.value || canAddProject.value)
);

const triggerAria = computed(() => {
  if (listingArchived.value) return 'Archived projects';
  if (onAdminHome.value) return 'Admin home';
  if (detachedContext.value || !activeProjectName.value) return 'Select a project…';
  const archived = activeProjectIsArchived.value ? ', archived' : '';
  const role = activeProjectRoleLabel.value ? ` (${activeProjectRoleLabel.value})` : '';
  return `Active project: ${activeProjectName.value}${archived}${role}`;
});

function isCurrent(project) {
  if (detachedContext.value) return false;
  const id = String(activeProjectId.value || '');
  return !!id && (id === project.id || id === project.slug);
}

function hideMenu() {
  try {
    rootDropdown?.hide?.();
  } catch {
    /* ignore */
  }
}

function goAdminHome() {
  clearActiveProject();
  clearLastProjectNav();
  if (route.name !== 'home') {
    router.push({ name: 'home' });
  }
  hideMenu();
}

function onSelectProject(project) {
  setActiveProject(String(project.id));
  const projectRef = project.slug || project.id;
  const onThisProject =
    route.name === 'adminProjectsEdit' &&
    (String(route.params.id) === String(projectRef) || String(route.params.id) === String(project.id));
  if (!onThisProject) {
    const method =
      route.name === 'adminProjectsEdit' ||
      route.name === 'projectWorkspace' ||
      route.name === 'adminProjects'
        ? 'replace'
        : 'push';
    router[method]({ name: 'adminProjectsEdit', params: { id: projectRef } });
  }
  hideMenu();
}

function initDropdown() {
  if (toggleEl.value) {
    rootDropdown = Dropdown.getOrCreateInstance(toggleEl.value);
  }
}

onMounted(async () => {
  await loadProjects();
  await nextTick();
  initDropdown();
});

watch(projectChoices, async () => {
  await nextTick();
  initDropdown();
});

onBeforeUnmount(() => {
  try {
    rootDropdown?.hide?.();
    rootDropdown?.dispose?.();
  } catch {
    /* ignore */
  }
  rootDropdown = null;
});
</script>

<style scoped>
.team-context-switcher {
  flex: 0 0 16rem;
  width: 16rem;
  max-width: 16rem;
}

.team-context-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 0.35rem;
  width: 100%;
  max-width: none;
  min-height: 28px;
  margin: 0;
  padding: 0 0.6rem;
  border: 0;
  border-radius: 0.35rem;
  background: transparent;
  color: #fff;
  font-weight: 500;
  font-size: 1rem;
  line-height: 1;
  text-align: left;
  white-space: nowrap;
  box-shadow: none;
  cursor: pointer;
  appearance: none;
}

.team-context-trigger:hover,
.team-context-trigger:focus,
.team-context-trigger:focus-visible,
.team-context-trigger.show {
  color: #fff;
  background: rgba(255, 255, 255, 0.12);
  box-shadow: none;
}

.team-context-trigger:focus-visible {
  outline: 0;
  box-shadow: 0 0 0 0.25rem var(--bs-focus-ring-color);
}

.team-context-label {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  flex: 1 1 auto;
  min-width: 0;
  max-width: none;
  overflow: hidden;
  line-height: 1;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.team-context-prefix {
  font-weight: 500;
  font-size: 0.75rem;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  opacity: 0.75;
}

.team-context-wordmark {
  flex-shrink: 0;
  text-transform: none;
  letter-spacing: 0;
  font-size: 1rem;
  font-weight: 600;
  line-height: 1;
  color: var(--w4h-gold, #ffcc00);
  opacity: 1;
}

.team-context-lab-logo {
  display: block;
  height: 1rem;
  width: auto;
  max-width: 7.5rem;
  flex-shrink: 0;
  object-fit: contain;
  object-position: left center;
}

.team-context-archived {
  margin-left: 0.35rem;
  font-size: 0.65rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  opacity: 0.8;
}

.team-context-menu {
  --bs-dropdown-item-padding-x: 1rem;
  --bs-dropdown-item-padding-y: 0.5rem;
  min-width: 16rem;
  text-align: left;
}

.team-context-menu .dropdown-item,
.team-context-menu .dropdown-item-text {
  text-align: left;
}

.team-context-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  width: 100%;
  white-space: normal;
}

.team-context-item-body {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}

.team-context-item-name {
  font-size: 0.95rem;
  font-weight: 600;
  line-height: 1.25;
  color: inherit;
}

.team-context-item-meta {
  display: block;
  min-height: 1.2em;
  font-size: 0.75rem;
  font-weight: 400;
  line-height: 1.2;
  color: var(--w4h-muted, var(--bs-secondary-color));
}

.team-context-check {
  flex-shrink: 0;
  color: var(--w4h-accent, var(--w4h-gold, #ffcc00));
  font-size: 1.1rem;
  font-weight: 700;
}
</style>
