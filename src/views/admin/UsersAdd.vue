<template>
  <main v-if="form" role="main" class="container-fluid">
    <form @submit.prevent="onSave">
      <div class="d-flex align-items-center justify-content-between gap-3 mb-3">
        <div class="min-w-0">
          <div class="small text-muted">
            <router-link :to="{ name: platformInviteAdmin ? 'adminAccessRequests' : 'users' }">
              {{ platformInviteAdmin ? 'Access' : 'People' }}
            </router-link>
          </div>
          <h5 class="mb-0">{{ pageTitle }}</h5>
        </div>
        <button
          v-if="!submitted"
          class="btn btn-sm btn-primary flex-shrink-0"
          :disabled="!canSubmit || sending"
          type="submit"
        >
          <span v-if="sending" class="spinner-border spinner-border-sm me-2"></span>
          Send invite
        </button>
        <button v-else class="btn btn-sm btn-outline-secondary flex-shrink-0" type="button" @click="onReset">
          Invite another
        </button>
      </div>

      <p class="small text-muted mb-3">
        They get a time-limited link to set their own password. Credentials are never emailed.
        An existing account is updated instead of creating a second invite.
      </p>

      <div class="row g-3">
        <div class="col-12 col-lg-7">
          <div class="mb-3">
            <label class="form-label" for="invite-email">Email</label>
            <input
              id="invite-email"
              v-model="form.email"
              type="email"
              class="form-control"
              autocomplete="username"
              placeholder="name@usc.edu"
            />
            <div v-if="form.email && !isValidEmail" class="text-danger small mt-1">
              Invalid email format
            </div>
          </div>

          <div class="mb-4">
            <label class="form-label" for="invite-name">Name</label>
            <input
              id="invite-name"
              v-model="form.name"
              type="text"
              class="form-control"
              autocomplete="name"
              placeholder="Optional"
            />
          </div>

          <div class="mb-4">
            <div class="form-label">Role</div>
            <div v-if="platformInviteAdmin" class="row g-2">
              <div class="col-12 col-sm-6">
                <button
                  type="button"
                  class="invite-pick"
                  :class="{ 'is-selected': platformRole === USER_ROLES.TEAM_ADMIN }"
                  @click="platformRole = USER_ROLES.TEAM_ADMIN"
                >
                  <span class="invite-pick-title">Admin</span>
                  <span class="invite-pick-hint">Creates their own lab</span>
                </button>
              </div>
              <div class="col-12 col-sm-6">
                <button
                  type="button"
                  class="invite-pick"
                  :class="{ 'is-selected': platformRole === USER_ROLES.SUPER_ADMIN }"
                  @click="platformRole = USER_ROLES.SUPER_ADMIN"
                >
                  <span class="invite-pick-title">Super admin</span>
                  <span class="invite-pick-hint">Platform operator</span>
                </button>
              </div>
            </div>
            <div v-else class="row g-2">
              <div v-for="option in roleOptions" :key="option.value" class="col-12 col-sm-6">
                <button
                  type="button"
                  class="invite-pick"
                  :class="{ 'is-selected': form.role === option.value }"
                  @click="form.role = option.value"
                >
                  <span class="invite-pick-title">{{ option.text }}</span>
                  <span class="invite-pick-hint">{{ roleHint(option.value) }}</span>
                </button>
              </div>
            </div>
            <div v-if="roleHelp" class="invite-info mt-2">{{ roleHelp }}</div>
          </div>

          <div v-if="platformInviteAdmin" class="mb-3">
            <div class="form-label">Team</div>
            <div class="invite-info">{{ platformTeamHelp }}</div>
          </div>

          <div v-else-if="!adminTeams.length" class="form-text text-warning">
            You are not an Admin of a lab yet.
          </div>

          <div v-else-if="form.role === USER_ROLES.TEAM_ADMIN" class="mb-3">
            <div class="form-label">Lab</div>
            <div class="invite-info">
              <p class="mb-2">
                Full access to {{ labLabel }} — people, projects, datasets and shares.
              </p>
              <ul class="invite-list mb-0">
                <li v-for="team in adminTeams" :key="team.id" class="fw-semibold">{{ team.name }}</li>
              </ul>
            </div>
          </div>

          <fieldset v-else-if="form.role === USER_ROLES.PROJECT_USER" class="mb-3">
            <legend class="form-label fs-6 mb-1">Projects</legend>
            <p class="small text-muted mb-2">They work only on the projects you tick.</p>
            <p v-if="!pickableProjects.length" class="invite-info mb-0">
              This lab has no projects yet. Create a project first.
            </p>
            <div v-for="group in projectGroups" :key="group.teamId" class="mb-2">
              <div v-if="projectGroups.length > 1" class="small fw-semibold text-muted mb-1">{{ group.teamName }}</div>
              <div class="list-group">
                <label
                  v-for="project in group.projects"
                  :key="project.id"
                  class="list-group-item d-flex gap-2 align-items-start"
                >
                  <input
                    v-model="form.project_ids"
                    class="form-check-input flex-shrink-0 mt-1"
                    type="checkbox"
                    :value="project.id"
                  />
                  <span class="min-w-0">
                    <span class="fw-semibold d-block">{{ project.name }}</span>
                    <span v-if="project.description" class="small text-muted d-block">{{ project.description }}</span>
                  </span>
                </label>
              </div>
            </div>
          </fieldset>
        </div>
      </div>

      <div v-if="submitMessage" class="mt-3" style="max-width: 40rem;">
        <div class="alert mb-0" :class="submitted ? 'alert-success' : 'alert-danger'">
          <div>{{ submitMessage }}</div>
          <div v-if="inviteUrl" class="mt-2">
            <div class="small text-muted mb-1">Invitation link (share only if email delivery failed):</div>
            <code class="small user-select-all">{{ inviteUrl }}</code>
          </div>
        </div>
      </div>
    </form>
  </main>
</template>

<script setup>
import { ref, onMounted, computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, authHeaders } from '../../utils/api';
import { APP_NAME } from '@/utils/defs';
import { USER_ROLES, TEAM_MEMBER_ROLES, roleLabel } from '@/utils/roles';
import { useTeamContext } from '@/composables/useTeamContext';

const route = useRoute();
const platformInviteAdmin = computed(
  () => route.name === 'adminInviteAdmin' || route.meta.platformInviteAdmin === true
);

const { memberships, projectChoices, loadProjects, activeLab } = useTeamContext();
const platformRole = ref(
  route.query.role === USER_ROLES.SUPER_ADMIN ? USER_ROLES.SUPER_ADMIN : USER_ROLES.TEAM_ADMIN
);
const invitingSuperAdmin = computed(
  () => platformInviteAdmin.value && platformRole.value === USER_ROLES.SUPER_ADMIN
);
const pageTitle = computed(() => {
  if (!platformInviteAdmin.value) return 'Invite';
  return invitingSuperAdmin.value ? 'Invite Super admin' : 'Invite Admin';
});

const form = ref({
  email: '',
  name: '',
  role: null,
  project_ids: [],
});

const roleOptions = ref([]);
const submitMessage = ref('');
const inviteUrl = ref('');
const submitted = ref(false);
const sending = ref(false);

const adminTeams = computed(() => {
  const mine = (memberships.value || [])
    .filter((m) => m.role === TEAM_MEMBER_ROLES.TEAM_ADMIN)
    .map((m) => ({ id: String(m.team_id), name: m.name || 'Team' }));
  const labIds = new Set((activeLab.value?.teamIds || []).map(String));
  const inLab = labIds.size ? mine.filter((t) => labIds.has(t.id)) : mine;
  return (inLab.length ? inLab : mine).sort((a, b) => a.name.localeCompare(b.name));
});

const labLabel = computed(() => activeLab.value?.name || 'this lab');

const pickableProjects = computed(() => {
  const ids = new Set(adminTeams.value.map((t) => t.id));
  return projectChoices.value.filter((p) => ids.has(String(p.teamId)));
});

const projectGroups = computed(() =>
  adminTeams.value
    .map((team) => ({
      teamId: team.id,
      teamName: team.name,
      projects: pickableProjects.value.filter((p) => String(p.teamId) === team.id),
    }))
    .filter((g) => g.projects.length)
);

function roleHint(value) {
  if (value === USER_ROLES.TEAM_ADMIN) return 'Full lab access';
  if (value === USER_ROLES.PROJECT_USER) return 'Chosen projects';
  return '';
}

const roleHelp = computed(() => {
  const role = platformInviteAdmin.value ? platformRole.value : form.value.role;
  if (role === USER_ROLES.SUPER_ADMIN) {
    return 'Same platform access you have: access requests, catalog, audit, usage and settings. Use a dedicated email — Super admins cannot be team members. The invite is recorded in the audit log.';
  }
  if (platformInviteAdmin.value && role === USER_ROLES.TEAM_ADMIN) {
    return 'They sign in and create their own lab. You do not create projects or datasets for them. If this email already has an account, they are granted permission to create a lab.';
  }
  if (role === USER_ROLES.TEAM_ADMIN) {
    return `Full Admin on ${labLabel.value}: people, projects, datasets and shares. Same as you.`;
  }
  if (role === USER_ROLES.PROJECT_USER) {
    return 'Works only on the projects you pick. Does not manage the lab.';
  }
  return '';
});

const platformTeamHelp = computed(() =>
  invitingSuperAdmin.value
    ? 'No team. Super admins are not team members.'
    : 'No team on this invite. They create their own lab when they first sign in.'
);

const isValidEmail = computed(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.value.email));

const canSubmit = computed(() => {
  if (!form.value.email || !isValidEmail.value) return false;
  if (platformInviteAdmin.value) return !!platformRole.value;
  if (form.value.role === USER_ROLES.TEAM_ADMIN) return adminTeams.value.length > 0;
  if (form.value.role === USER_ROLES.PROJECT_USER) return form.value.project_ids.length > 0;
  return false;
});

watch(platformRole, (role) => {
  if (platformInviteAdmin.value) form.value.role = role;
});

function defaultRole() {
  return roleOptions.value.some((r) => r.value === USER_ROLES.PROJECT_USER)
    ? USER_ROLES.PROJECT_USER
    : (roleOptions.value[0]?.value || null);
}

function defaultProjectIds() {
  const q = route.query.project_id;
  return q && pickableProjects.value.some((p) => p.id === String(q)) ? [String(q)] : [];
}

function onReset() {
  form.value = {
    email: '',
    name: '',
    role: platformInviteAdmin.value ? platformRole.value : defaultRole(),
    project_ids: defaultProjectIds(),
  };
  submitMessage.value = '';
  inviteUrl.value = '';
  submitted.value = false;
}

function errorText(error, fallback) {
  return error?.response?.data?.error || fallback;
}

async function addExistingToTeams(teamRows) {
  const email = String(form.value.email || '').trim().toLowerCase();
  for (const t of teamRows) {
    try {
      await api.post(`teams/${t.team_id}/members`, { email: form.value.email, role: t.role }, authHeaders());
    } catch (e) {
      if (e.response?.status !== 409) throw e;
      const team = await api.get(`teams/${t.team_id}`, authHeaders());
      const hit = (team.data?.members || []).find(
        (m) => String(m.email || '').trim().toLowerCase() === email
      );
      if (hit?.id) {
        await api.patch(`teams/${t.team_id}/members/${hit.id}`, { role: t.role }, authHeaders());
      }
    }
  }
}

async function addToProjects(projectIds) {
  const failed = [];
  for (const id of projectIds) {
    try {
      await api.post(
        `projects/${id}/members`,
        { email: form.value.email, role: 'editor' },
        authHeaders()
      );
    } catch (e) {
      if (e.response?.status === 409) continue;
      const name = pickableProjects.value.find((p) => p.id === id)?.name || id;
      failed.push(`${name}: ${errorText(e, 'could not add')}`);
    }
  }
  return failed;
}

async function onSave() {
  sending.value = true;
  submitMessage.value = '';
  inviteUrl.value = '';
  const role = platformInviteAdmin.value ? platformRole.value : form.value.role;
  const isUser = !platformInviteAdmin.value && role === USER_ROLES.PROJECT_USER;
  const projectIds = isUser ? [...form.value.project_ids] : [];

  let teamRows = [];
  if (!platformInviteAdmin.value && role === USER_ROLES.TEAM_ADMIN) {
    teamRows = adminTeams.value.map((t) => ({ team_id: t.id, role: TEAM_MEMBER_ROLES.TEAM_ADMIN }));
  } else if (isUser) {
    const teamIds = new Set(
      pickableProjects.value.filter((p) => projectIds.includes(p.id)).map((p) => String(p.teamId))
    );
    teamRows = [...teamIds].map((id) => ({ team_id: id, role: TEAM_MEMBER_ROLES.MEMBER }));
  }

  let existing = false;
  try {
    const response = await api.post(
      'users/add',
      { user: { email: form.value.email, name: form.value.name, role, teams: teamRows } },
      authHeaders()
    );
    inviteUrl.value = response.data?.inviteUrl || '';
    if (response.data?.status === 'existing') {
      submitMessage.value = response.data?.message || `${form.value.email} may now create a lab on sign-in.`;
      submitted.value = true;
      sending.value = false;
      return;
    }
    if (response.data?.mailWarning) {
      submitMessage.value = `Invitation created, but email may not have been sent: ${response.data.mailWarning}`;
    }
  } catch (error) {
    if (error.response?.status !== 409 || !teamRows.length) {
      submitMessage.value = errorText(error, `Failed to invite user: ${error}`);
      sending.value = false;
      return;
    }
    try {
      await addExistingToTeams(teamRows);
      existing = true;
    } catch (addError) {
      submitMessage.value = errorText(addError, `A user with email ${form.value.email} already exists`);
      sending.value = false;
      return;
    }
  }

  try {
    const failed = await addToProjects(projectIds);
    if (failed.length) {
      submitMessage.value = `Invitation created, but some projects failed — ${failed.join('; ')}`;
      submitted.value = false;
      return;
    }
    if (!submitMessage.value) {
      const where = isUser
        ? `${projectIds.length} project${projectIds.length === 1 ? '' : 's'}`
        : role === USER_ROLES.TEAM_ADMIN ? labLabel.value : '';
      submitMessage.value = existing
        ? `${form.value.email} already has an account — updated as ${isUser ? 'User on ' + where : 'Admin of ' + where}.`
        : `Invitation sent to ${form.value.email}${where ? ` for ${where}` : ''}. They set their own password via the link.`;
    }
    submitted.value = true;
  } finally {
    sending.value = false;
  }
}

onMounted(async () => {
  document.title = platformInviteAdmin.value
    ? `${APP_NAME} ${invitingSuperAdmin.value ? 'Invite Super admin' : 'Invite Admin'}`
    : `${APP_NAME} Invite`;

  if (platformInviteAdmin.value) {
    form.value.role = platformRole.value;
    return;
  }

  await loadProjects();

  try {
    const rolesRes = await api.get('users/roles', authHeaders());
    const roles = Array.isArray(rolesRes.data) ? rolesRes.data : [];
    const order = [USER_ROLES.PROJECT_USER, USER_ROLES.TEAM_ADMIN];
    roleOptions.value = roles.map(r => (
      typeof r === 'string'
        ? { text: roleLabel(r), value: r }
        : { text: roleLabel(r.value) || r.text || r.value, value: r.value }
    )).sort((a, b) => order.indexOf(a.value) - order.indexOf(b.value));
  } catch (e) {
    console.error(e);
    roleOptions.value = [];
  }

  const qRole = route.query.role;
  form.value.role = qRole && roleOptions.value.some((r) => r.value === qRole) ? qRole : defaultRole();
  form.value.project_ids = defaultProjectIds();
});
</script>

<style scoped>
.invite-pick {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.15rem;
  width: 100%;
  padding: 0.75rem 0.9rem;
  border: 1px solid var(--bs-border-color);
  border-radius: 0.5rem;
  background: var(--bs-body-bg);
  color: inherit;
  text-align: left;
}

.invite-pick:hover,
.invite-pick:focus-visible {
  border-color: var(--bs-primary);
}

.invite-pick.is-selected {
  border-color: var(--bs-primary);
  box-shadow: 0 0 0 1px var(--bs-primary);
}

.invite-pick-title {
  font-weight: 600;
}

.invite-pick-hint {
  font-size: 0.8rem;
  color: var(--bs-secondary-color);
}

.invite-info {
  padding: 0.65rem 0.8rem;
  border-radius: 0.4rem;
  background: var(--bs-tertiary-bg);
  color: var(--bs-secondary-color);
  font-size: 0.875rem;
  line-height: 1.4;
}

.invite-list {
  margin: 0;
  padding-left: 1.1rem;
}
</style>
