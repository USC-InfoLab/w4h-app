<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { projectMemberUiValue } from '@/utils/roles';
import ProjectDocsCard from '@/components/project/ProjectDocsCard.vue';
import ProjectHomePanel from '@/components/project/ProjectHomePanel.vue';
import ProjectDatasetMasterDetail from '@/components/project/ProjectDatasetMasterDetail.vue';
import ProjectRedcapCard from '@/components/project/ProjectRedcapCard.vue';
import ProjectAnalyticsPanel from '@/components/project/ProjectAnalyticsPanel.vue';
import TeamAiSettings from '@/components/TeamAiSettings.vue';
import AuditLogPanel from '@/components/audit/AuditLogPanel.vue';
import ProjectIrbReportPanel from '@/components/project/ProjectIrbReportPanel.vue';
import { useTeamContext } from '@/composables/useTeamContext';
import { TEAM_MEMBER_ROLES } from '@/utils/roles';
import { useProjectNav } from '@/composables/useProjectNav';

const props = defineProps({
  canManage: { type: Boolean, default: false },
  // false for a team member who is not on this project: overview only (MVP P-06, R-11)
  isParticipant: { type: Boolean, default: true },
  form: { type: Object, required: true },
  teamLabel: { type: String, default: '' },
  createdByLabel: { type: String, default: '' },
  createdAtLabel: { type: String, default: '' },
  memberRows: { type: Array, default: () => [] },
  linkedDatasetRows: { type: Array, default: () => [] },
  savingMembers: { type: Boolean, default: false },
  currentUserId: { type: [String, Number], default: null },
  pages: { type: Array, default: () => [] },
  canEditPages: { type: Boolean, default: false },
  isDemonstration: { type: Boolean, default: false },
  inviteEmail: { type: String, default: '' },
  inviteName: { type: String, default: '' },
  inviteRole: { type: String, default: 'editor' },
  inviteUrl: { type: String, default: '' },
  jupyterUrl: { type: String, default: '' },
  listCrumb: { type: Object, default: null },
});

const emit = defineEmits([
  'invite-member',
  'change-member-role',
  'delete-member',
  'update:inviteEmail',
  'update:inviteName',
  'update:inviteRole',
  'dataset-run-complete',
]);

const route = useRoute();
const router = useRouter();
const selectedDatasetId = ref('');



const VALID_TABS = ['home', 'overview', 'docs', 'analytics', 'people', 'audit'];

// Project audit tab: the IRB access report for any project Admin (owner or the team's admin,
// MVP H-09b), plus the raw HIPAA audit log for the team's admin only (ADR-004, H-11).
const { memberships, isActiveLabAdmin } = useTeamContext();
const canRawAudit = computed(() => {
  const tid = props.form?.team_id != null ? String(props.form.team_id) : '';
  if (!tid || !props.form?.id) return false;
  return memberships.value.some(
    (m) => String(m.team_id) === tid && m.role === TEAM_MEMBER_ROLES.TEAM_ADMIN
  );
});

const canAudit = computed(() => props.canManage || canRawAudit.value);
const auditView = ref('irb');

function tabFromQuery() {
  const raw = String(route.query.tab || '');
  const t = raw === 'datasets' ? 'overview' : raw === 'jupyter' ? 'analytics' : raw;
  if (t === 'audit') return canAudit.value ? 'audit' : 'home';
  if (!props.isParticipant && !['home', 'overview', 'people'].includes(t)) return 'home';
  if (VALID_TABS.includes(t)) return t;
  return 'home';
}

const section = ref(tabFromQuery());

/** Settings moved to Admin home → Projects → Open; old ?tab=settings links land there. */
const manageTo = computed(() => ({ name: 'adminProjectManage', params: { id: props.form?.slug || props.form?.id } }));
watch(
  () => [route.query.tab, props.canManage, props.form?.id],
  ([tab, canManage, id]) => {
    if (tab === 'settings' && canManage && id) router.replace(manageTo.value);
  },
  { immediate: true }
);

watch(
  // The project (team_id) can load after the first render.
  () => [route.query.tab, canAudit.value],
  () => {
    const next = tabFromQuery();
    if (next !== section.value) section.value = next;
  }
);

function setSection(id) {
  section.value = id;
  const current = String(route.query.tab || '');
  const nextTab = id === 'home' ? '' : id;
  if (current === nextTab) return;
  const query = { ...route.query };
  if (nextTab) query.tab = nextTab;
  else delete query.tab;
  router.replace({ query });
}

function goDatasetsTab() {
  setSection('overview');
}

const navItems = computed(() => {
  const items = props.isParticipant
    ? [
        { id: 'home', label: 'Home', icon: 'bi bi-house' },
        { id: 'overview', label: 'Datasets', icon: 'bi bi-database' },
        { id: 'docs', label: 'Docs', icon: 'bi bi-file-earmark-text' },
        { id: 'analytics', label: 'Analytics', icon: 'bi bi-graph-up' },
        { id: 'people', label: 'People', icon: 'bi bi-people' },
      ]
    // Not on the project: home, linked datasets, and the roster only.
    : [
        { id: 'home', label: 'Home', icon: 'bi bi-house' },
        { id: 'overview', label: 'Datasets', icon: 'bi bi-database' },
        { id: 'people', label: 'People', icon: 'bi bi-people' },
      ];
  if (canAudit.value) {
    items.push({ id: 'audit', label: 'Audit', icon: 'bi bi-journal-text' });
  }
  return items;
});

// The sections are tabs in the top bar (NavBar), not a rail on this page.
const { setProjectNav, clearProjectNav } = useProjectNav();
watch(
  () => [navItems.value, section.value],
  ([items, current]) => setProjectNav({ items, section: current }),
  { immediate: true }
);
onBeforeUnmount(clearProjectNav);

function memberDisplayName(row) {
  const name = String(row?.name || '').trim();
  const email = String(row?.email || '').trim();
  if (name && (!email || name.toLowerCase() !== email.toLowerCase())) return name;
  return email || name || 'Unknown';
}

function memberRoleLabel(row) {
  return projectMemberUiValue(row?.role) === 'owner' ? 'Admin' : 'User';
}
</script>

<template>
  <div class="project-hub">
    <div v-if="isDemonstration" class="alert alert-info py-2 small mx-3 mt-2 mb-0">
      <strong>Demonstration project.</strong>
      Sample datasets here are seeded by Super admin and are <strong>read-only</strong>.
      Do not re-ingest them. Use them to walk through analysis.
    </div>

    <div class="project-hub-shell">
      <div class="project-hub-main">
        <div
          v-if="listCrumb?.to || (canManage && form.id)"
          class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2"
        >
          <nav v-if="listCrumb?.to" aria-label="breadcrumb">
            <ol class="breadcrumb mb-0">
              <li class="breadcrumb-item">
                <router-link :to="listCrumb.to">{{ listCrumb.label }}</router-link>
              </li>
              <li class="breadcrumb-item active" aria-current="page">
                {{ form.name || 'Project' }}
              </li>
            </ol>
          </nav>
          <!-- Changing the project (name, linked datasets, archive) is Admin work, kept out of the workspace. -->
          <router-link v-if="canManage && form.id" class="small ms-auto" :to="manageTo">
            <i class="bi bi-gear me-1" aria-hidden="true"></i>Manage project →
          </router-link>
        </div>
        <!-- Page-level messages (save, archive, errors) sit in the content column, not above the rail. -->
        <slot name="notice" />
        <div v-if="form.status === 'archived'" class="alert alert-secondary small" role="status">
          <strong>Archived.</strong>
          Hidden from the project menu. People, datasets, and pages are unchanged.
        </div>
        <div v-if="!isParticipant" class="alert alert-info small mb-3" role="status">
          You can see this project because you are on its team, but you are not a member of it.
          Ask a project Admin to add you to open its analytics, documentation and reports.
        </div>
        <section v-if="section === 'home'">
          <ProjectHomePanel
            :form="form"
            :team-label="teamLabel"
            :created-by-label="createdByLabel"
            :created-at-label="createdAtLabel"
            :member-rows="memberRows"
            :datasets="linkedDatasetRows"
            :can-manage="canManage"
            :is-participant="isParticipant"
            @go-section="setSection"
          />
        </section>

        <section v-else-if="section === 'overview'">
          <ProjectDatasetMasterDetail
            :datasets="linkedDatasetRows"
            :can-manage="canManage"
            :project-id="form.id ? String(form.id) : ''"
          />
          <!-- Wrapped: ProjectRedcapCard has several root elements, so a class on it is dropped. -->
          <div v-if="form.id" class="mt-3">
            <ProjectRedcapCard
              :project-id="String(form.id)"
              :datasets="linkedDatasetRows"
              :can-manage="canManage"
              @synced="emit('dataset-run-complete')"
            />
          </div>
        </section>

        <section v-else-if="section === 'docs'">
          <ProjectDocsCard
            v-if="form.id"
            workspace
            :project-id="String(form.id)"
            :can-edit="canEditPages"
            :initial-pages="pages"
          />
        </section>

        <section v-else-if="section === 'analytics'">
          <ProjectAnalyticsPanel
            :datasets="linkedDatasetRows"
            v-model:selected-dataset-id="selectedDatasetId"
            :can-manage="canManage"
            :project-id="form.id ? String(form.id) : ''"
            :jupyter-url="jupyterUrl"
            :current-user-id="currentUserId"
            @run-complete="emit('dataset-run-complete')"
            @go-datasets="goDatasetsTab"
          />
        </section>

        <section v-else-if="section === 'people'">
          <div class="card p-3">
            <h5 class="card-title mb-3">People</h5>
            <p class="small text-muted mb-3">
              Who can access this project’s data.
              Admins invite and manage people from
              <router-link :to="{ name: 'users' }">Admin home → People</router-link>.
            </p>

            <div v-if="memberRows.length === 0" class="small text-muted">No members yet.</div>
            <ul v-else class="list-group list-group-flush">
              <li
                v-for="row in memberRows"
                :key="row.user_id"
                class="list-group-item px-0 d-flex flex-wrap justify-content-between align-items-center gap-2"
              >
                <div class="min-w-0">
                  <div class="fw-semibold text-truncate">
                    {{ memberDisplayName(row) }}
                    <span
                      v-for="t in row.home_teams || []"
                      :key="t.id"
                      class="badge ms-1"
                      :class="row.is_collaborator ? 'text-bg-info' : 'text-bg-light border'"
                    >{{ t.name }}</span>
                  </div>
                  <div class="small text-muted text-truncate">{{ row.email }}</div>
                </div>
                <span class="badge text-bg-secondary flex-shrink-0">{{ memberRoleLabel(row) }}</span>
              </li>
            </ul>
          </div>
          <TeamAiSettings
            v-if="canManage && form.team_id"
            class="mt-3"
            mode="usage"
            :team-id="String(form.team_id)"
            :can-edit="isActiveLabAdmin"
          />
        </section>

        <section v-else-if="section === 'audit' && canAudit">
          <ul v-if="canRawAudit" class="nav nav-pills nav-sm mb-3">
            <li class="nav-item">
              <button type="button" class="nav-link py-1" :class="{ active: auditView === 'irb' }" @click="auditView = 'irb'">
                IRB access report
              </button>
            </li>
            <li class="nav-item">
              <button type="button" class="nav-link py-1" :class="{ active: auditView === 'raw' }" @click="auditView = 'raw'">
                Audit log
              </button>
            </li>
          </ul>
          <AuditLogPanel v-if="canRawAudit && auditView === 'raw'" :project-id="String(form.id)" />
          <ProjectIrbReportPanel v-else :project-id="String(form.id)" />
        </section>

      </div>
    </div>

  </div>
</template>

<style scoped>
.project-hub-shell {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  overflow: hidden;
}

.project-hub-main {
  flex: 1 1 auto;
  min-width: 0;
  overflow: auto;
  padding: 0.75rem 1rem 1.25rem;
}

@media (max-width: 767.98px) {
  .project-hub-shell {
    display: block;
    overflow: visible;
  }

  .project-hub-main {
    padding-top: 0.5rem;
  }
}
</style>
