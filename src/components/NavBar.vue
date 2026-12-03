<template>
  <nav ref="navEl" :class="['navbar', 'navbar-expand-md', 'navbar-dark', 'fixed-top', navbarColorClass]">
    <div class="container-fluid">
      <div class="d-flex align-items-center navbar-context">
        <RouterLink
          class="navbar-brand"
          :to="{ name: 'home' }"
          aria-label="W4H home"
        >
          <img class="app-icon" src="/w4h-mark.svg" alt="" />
          <span class="brand-text d-none d-md-inline">W4H</span>
        </RouterLink>

        <TeamProjectSwitcher />
        <div class="nav-context-divider d-none d-md-block" aria-hidden="true"></div>
      </div>

      <button
        class="navbar-toggler"
        type="button"
        data-bs-toggle="collapse"
        data-bs-target="#navbarCollapse"
        aria-controls="navbarCollapse"
        aria-expanded="false"
        aria-label="Toggle navigation"
      >
        <span class="navbar-toggler-icon"></span>
      </button>

      <div ref="collapseEl" class="collapse navbar-collapse" id="navbarCollapse">
        <!-- Inside a project the bar shows that project's sections; icons only when they don't all fit. -->
        <ul
          v-if="effectiveProjectNav"
          ref="tabsEl"
          class="navbar-nav project-tabs"
          :class="{ 'nav-icons-only': compactTabs }"
          aria-label="Project sections"
        >
          <li v-for="item in effectiveProjectNav.items" :key="item.id" class="nav-item">
            <RouterLink
              :to="projectTabTo(item.id)"
              class="nav-link nav-link-compact"
              :class="{ active: effectiveProjectNav.section === item.id }"
              :aria-label="item.label"
              :aria-current="effectiveProjectNav.section === item.id ? 'page' : undefined"
              v-tooltip.bottom="compactTabs ? item.label : ''"
            >
              <i :class="item.icon" aria-hidden="true"></i>
              <span class="nav-link-label" :data-text="item.label">{{ item.label }}</span>
            </RouterLink>
          </li>
        </ul>
        <ul v-else ref="tabsEl" class="navbar-nav project-tabs" :class="{ 'nav-icons-only': compactTabs }">
          <li v-for="item in visibleNavItems" :key="item.key" class="nav-item">
            <RouterLink
              :to="item.to"
              class="nav-link nav-link-compact"
              :class="{ active: item.active }"
              :aria-label="item.label"
              v-tooltip.bottom="compactTabs ? item.label : ''"
            >
              <i :class="item.icon" aria-hidden="true"></i>
              <span class="nav-link-label" :data-text="item.label">{{ item.label }}</span>
            </RouterLink>
          </li>
        </ul>

        <div ref="trailingEl" class="nav-trailing ms-md-auto mt-2 mt-md-0 d-flex align-items-center gap-1">
          <RouterLink
            v-if="effectiveProjectNav"
            :to="{ name: 'docs', params: { slug: 'home' } }"
            class="nav-chat-btn"
            :class="{ 'nav-chat-btn--open': isHelpActive }"
            v-tooltip.bottom="'Help'"
            aria-label="Help"
          >
            <i class="bi bi-question-circle" aria-hidden="true"></i>
          </RouterLink>
          <button
            type="button"
            class="nav-chat-btn"
            :class="{ 'nav-chat-btn--open': chatStore.open }"
            v-tooltip.bottom="'PHI-safe AI chat (⌘J)'"
            aria-label="PHI-safe AI chat"
            :aria-pressed="chatStore.open"
            @click="chatStore.toggle()"
          >
            <i
              class="bi"
              :class="chatStore.open ? 'bi-chat-fill' : 'bi-chat'"
              aria-hidden="true"
            ></i>
          </button>
        <div class="dropdown">
          <a
            class="dropdown-toggle text-reset d-flex align-items-center account-trigger"
            href="#"
            role="button"
            id="menuDropdown"
            data-bs-toggle="dropdown"
            aria-expanded="false"
            aria-label="Account menu"
          >
            <i class="bi bi-person-circle account-avatar" aria-hidden="true"></i>
          </a>
          <ul class="dropdown-menu dropdown-menu-end account-menu" aria-labelledby="menuDropdown">
            <li>
              <div class="dropdown-item-text user-account-link">
                <div class="small text-secondary">Signed in as</div>
                <div v-if="displayName" class="fw-semibold">{{ displayName }}</div>
                <div
                  v-if="user.email"
                  class="account-email"
                  :class="displayName ? 'small text-secondary' : 'fw-semibold'"
                >
                  {{ user.email }}
                </div>
              </div>
            </li>
            <li><hr class="dropdown-divider" /></li>
            <li>
              <RouterLink class="dropdown-item" :to="{ name: 'userProfileEdit' }">
                <i class="bi bi-person-gear me-2" aria-hidden="true"></i>Profile settings
              </RouterLink>
            </li>
            <li v-if="isScopedTeamAdmin(user)">
              <!-- Team admins' usage export (Super admin has /admin/usage in the Platform Admin bar). -->
              <RouterLink class="dropdown-item" :to="{ name: 'userProfileEdit', hash: '#profile-usage' }">
                <i class="bi bi-graph-up me-2" aria-hidden="true"></i>Usage export
              </RouterLink>
            </li>
            <li><hr class="dropdown-divider" /></li>
            <li>
              <button type="button" class="dropdown-item" @click="showAbout = true">
                About
              </button>
            </li>
            <li>
              <button type="button" class="dropdown-item" @click="showReportIssue = true">
                Report an issue
              </button>
            </li>
            <li><hr class="dropdown-divider" /></li>
            <li>
              <a data-cy="logout-menu-item" class="dropdown-item" href="#" @click.prevent="onSignOutClick">
                Sign out
              </a>
            </li>
          </ul>
        </div>
        </div>
      </div>
    </div>
  </nav>

  <AboutModal :open="showAbout" @close="showAbout = false" />
  <ReportIssueModal :open="showReportIssue" @close="showReportIssue = false" />
</template>

<script setup>
import { onMounted, onBeforeUnmount, computed, watch, nextTick, ref } from 'vue';
import { Dropdown } from 'bootstrap';
import { useRouter, useRoute } from 'vue-router';
import { useUserStore } from '../stores/user';
import { useUIStore } from '../stores/ui';
import { storeToRefs } from 'pinia';
import AboutModal from '@/components/AboutModal.vue';
import ReportIssueModal from '@/components/ReportIssueModal.vue';
import TeamProjectSwitcher from '@/components/TeamProjectSwitcher.vue';
import { clearUsageSessionFlags } from '@/utils/clientUsage';
import { isScopedTeamAdmin } from '@/utils/roles';
import { useTeamContext } from '@/composables/useTeamContext';
import { useChatStore } from '@/stores/chat';
import { useProjectNav } from '@/composables/useProjectNav';

const chatStore = useChatStore();

const router = useRouter();
const route = useRoute();

const userStore = useUserStore();
const { user } = storeToRefs(userStore);
const uiStore = useUIStore();
const {
  isActiveProjectAdmin,
  activeProjectId,
  activeProject,
} = useTeamContext();

const navEl = ref(null);
const showAbout = ref(false);
const showReportIssue = ref(false);

const navbarColorClass = computed(() => (uiStore.darkMode ? 'w4h-dark-nav' : 'w4h-nav'));

const displayName = computed(() => {
  const name = String(user.value?.name || '').trim();
  const email = String(user.value?.email || '').trim();
  if (!name || (email && name.toLowerCase() === email.toLowerCase())) {
    return '';
  }
  return name;
});

const isHelpActive = computed(() => route.name === 'docs' || route.name === 'docNew');
const isContributionsActive = computed(() => route.name === 'contributions' || route.name === 'contributionDetail');
const isDatasetsActive = computed(() =>
  route.name === 'adminDatasets' ||
  route.name === 'adminDatasetsAdd' ||
  route.name === 'adminDatasetsEdit' ||
  route.name === 'adminDatasetsShares'
);

const navItems = computed(() => [
  {
    key: 'datasets',
    label: 'Datasets',
    icon: 'bi bi-database',
    to: { name: 'adminDatasets' },
    active: isDatasetsActive.value,
    show: true,
  },
  {
    key: 'contributions',
    label: 'Contributions',
    icon: 'bi bi-box-seam',
    to: { name: 'contributions' },
    active: isContributionsActive.value,
    show: true,
  },
  {
    key: 'help',
    label: 'Help',
    icon: 'bi bi-question-circle',
    to: { name: 'docs', params: { slug: 'home' } },
    active: isHelpActive.value,
    show: true,
  },
]);

const visibleNavItems = computed(() => navItems.value.filter((item) => item.show));

const { projectNav, lastProjectNav } = useProjectNav();
// On Help, keep the project section tabs (no section active — Help icon is).
const effectiveProjectNav = computed(() => {
  if (projectNav.value) return projectNav.value;
  if (isHelpActive.value && activeProjectId.value && lastProjectNav.value) {
    return { items: lastProjectNav.value.items, section: null };
  }
  return null;
});
const collapseEl = ref(null);
const tabsEl = ref(null);
const trailingEl = ref(null);
const compactTabs = ref(false);
// Width the tabs need with labels, measured while they are shown.
let fullTabsWidth = 0;
let resizeObserver = null;

function projectTabTo(id) {
  // From Help, section tabs return to the selected project workspace.
  if (isHelpActive.value) {
    const projectRef = activeProject.value?.slug || activeProjectId.value;
    if (!projectRef) return { name: 'docs', params: { slug: 'home' } };
    return {
      name: 'adminProjectsEdit',
      params: { id: projectRef },
      query: id === 'home' ? {} : { tab: id },
    };
  }
  return { name: route.name, params: route.params, query: id === 'home' ? {} : { tab: id } };
}

function fitProjectTabs() {
  const collapse = collapseEl.value;
  const tabs = tabsEl.value;
  // Below md the bar collapses into a vertical menu, where labels always fit.
  if (!collapse || !tabs || window.innerWidth < 768) {
    compactTabs.value = false;
    return;
  }
  const available = collapse.clientWidth - (trailingEl.value?.offsetWidth || 0) - 16;
  if (!compactTabs.value) {
    fullTabsWidth = tabs.scrollWidth;
    if (fullTabsWidth > available) compactTabs.value = true;
  } else if (available >= fullTabsWidth) {
    compactTabs.value = false;
  }
}

// Different links (entering or leaving a project, Audit/Settings appearing): measure again with labels.
watch(
  () => (effectiveProjectNav.value ? effectiveProjectNav.value.items : visibleNavItems.value).map((i) => i.label).join('|'),
  () => {
    compactTabs.value = false;
    fullTabsWidth = 0;
    nextTick(fitProjectTabs);
  }
);

watch(isActiveProjectAdmin, (admin) => {
  if (admin) return;
  const memberBlocked = new Set([
    'adminTeams',
    'users',
    'usersAdd',
    'usersEdit',
    'adminProjects',
    'adminProjectsAdd',
    'adminDatasetsAdd',
    'adminDatasetsShares',
    'adminUsage',
    'adminSettings',
    'adminStyleGuide',
  ]);
  if (memberBlocked.has(route.name)) {
    router.push({ name: 'home' });
  }
});

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && collapseEl.value) {
    resizeObserver = new ResizeObserver(() => fitProjectTabs());
    resizeObserver.observe(collapseEl.value);
  }
  window.addEventListener('resize', fitProjectTabs);
  nextTick(() => {
    const accountToggle = navEl.value?.querySelector('#menuDropdown');
    if (accountToggle) {
      Dropdown.getOrCreateInstance(accountToggle, {
        popperConfig(defaultBsPopperConfig) {
          return { ...defaultBsPopperConfig, strategy: 'fixed' };
        },
      });
    }
  });
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  window.removeEventListener('resize', fitProjectTabs);
});

function onSignOutClick() {
  localStorage.removeItem('w4h.user.token');
  clearUsageSessionFlags();
  userStore.clearUser();
  uiStore.exitAdmin();
  router.push({ name: 'login' });
}
</script>

<style scoped>
.app-icon {
  width: 28px;
  height: 28px;
  display: block;
  flex-shrink: 0;
}

.w4h-nav,
.w4h-dark-nav {
  background-color: var(--w4h-nav-bg) !important;
}

.navbar-brand,
.nav-link,
.account-trigger {
  color: #ffffff !important;
}

.navbar-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.65rem;
  padding-top: 0.4rem;
  padding-bottom: 0.4rem;
  margin-right: 0.35rem;
}

.navbar-context {
  min-width: 0;
  flex: 0 0 auto;
}

.nav-context-divider {
  width: 1px;
  height: 1.15rem;
  margin: 0 0.65rem 0 0.35rem;
  background: rgba(255, 255, 255, 0.55);
  flex-shrink: 0;
}

.brand-text {
  line-height: 1.2;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.navbar-nav .nav-link {
  font-weight: 500;
  position: relative;
  text-decoration: none;
}

.navbar-nav .nav-link i {
  font-weight: 400;
}

.nav-link-label {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  font-weight: 500;
}

.nav-link-label::after {
  content: attr(data-text);
  height: 0;
  overflow: hidden;
  font-weight: 600;
  visibility: hidden;
  pointer-events: none;
  user-select: none;
  display: block;
}

.navbar-nav .nav-link.active .nav-link-label {
  font-weight: 600;
}

.nav-item,
.navbar-brand {
  cursor: pointer;
}

.nav-link-compact {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  position: relative;
}

.nav-chat-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  padding: 0;
  border: 0;
  border-radius: 0.35rem;
  background: transparent !important;
  color: #ffffff;
  font-size: 1.15rem;
  line-height: 1;
  cursor: pointer;
}

.project-tabs {
  flex-wrap: nowrap;
  white-space: nowrap;
}

.project-tabs .nav-link {
  border-bottom: 2px solid transparent;
}

.project-tabs .nav-link.active {
  border-bottom-color: #ffffff;
}

.nav-icons-only .nav-link-label {
  display: none;
}

.nav-icons-only .nav-link {
  padding-left: 0.6rem;
  padding-right: 0.6rem;
}

a.nav-chat-btn {
  color: #ffffff !important;
  text-decoration: none;
}

.nav-chat-btn--open,
.nav-chat-btn:hover {
  opacity: 1;
}

.account-trigger {
  text-decoration: none;
  padding: 0.35rem 0.5rem;
}

.account-avatar {
  font-size: 1.5rem;
}

.dropdown-item {
  cursor: pointer !important;
}

.account-menu {
  min-width: 16rem;
}

.user-account-link {
  white-space: normal;
  line-height: 1.25;
}

.account-email {
  white-space: nowrap;
}

@media (max-width: 767.98px) {
  .nav-link-label {
    display: inline-flex;
  }

  .navbar-nav {
    flex-direction: column;
    align-items: flex-start;
  }

  .navbar-nav .nav-item {
    width: 100%;
  }

  .navbar-nav .nav-link {
    width: 100%;
    padding-left: 1rem;
    padding-right: 1rem;
  }

  .navbar-collapse .dropdown {
    width: 100%;
  }

  .dropdown-menu {
    width: 100%;
  }
}
</style>
