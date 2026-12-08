<template>
  <!-- Archived: not a workspace. Only an Admin's Restore, so archived studies are not used by accident. -->
  <main v-if="loaded && form.status === 'archived'" class="container py-4" style="max-width: 40rem;">
    <router-link class="d-inline-block small mb-3" :to="{ name: 'adminProjects', query: { status: 'archived', highlight: form.id } }">
      <i class="bi bi-arrow-left me-1" aria-hidden="true"></i>Archived projects
    </router-link>
    <div class="card p-4">
      <h5 class="mb-2">{{ form.name || 'This project' }} is archived</h5>
      <p class="text-muted mb-3">
        It is closed: people, datasets and pages are kept but cannot be used.
        <template v-if="canManageThisProject">Restore it to work in it again.</template>
        <template v-else>Ask a project Admin to restore it.</template>
      </p>
      <div v-if="message" class="alert py-2 small" :class="ok ? 'alert-success' : 'alert-danger'">{{ message }}</div>
      <div class="d-flex flex-wrap gap-2">
        <button
          v-if="canManageThisProject"
          type="button"
          class="btn btn-primary"
          :disabled="savingProject"
          @click="restoreProject"
        >
          <span v-if="savingProject" class="spinner-border spinner-border-sm me-2" />
          Restore project
        </button>
        <router-link class="btn btn-outline-secondary" :to="{ name: 'home' }">Back to home</router-link>
      </div>
    </div>
  </main>
  <!-- Admin home → Projects → Open: changing the project. The workspace below is for working with the data. -->
  <main v-else-if="loaded && manageMode" class="container py-3" style="max-width: 56rem;">
    <router-link class="d-inline-block small mb-2" :to="{ name: 'adminProjects', query: { highlight: form.id } }">
      <i class="bi bi-arrow-left me-1" aria-hidden="true"></i>Projects
    </router-link>
    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
      <h4 class="mb-0 text-break"><i class="bi bi-folder me-2" aria-hidden="true"></i>{{ form.name || 'Project' }}</h4>
      <router-link class="btn btn-sm btn-outline-primary" :to="{ name: 'adminProjectsEdit', params: { id: form.slug || form.id } }">
        Go to project →
      </router-link>
    </div>
    <div v-if="message" class="alert alert-dismissible small mb-3" :class="ok ? 'alert-success' : 'alert-danger'" role="alert">
      {{ message }}
      <button type="button" class="btn-close" aria-label="Close" @click="clearMessage"></button>
    </div>
    <div v-if="!canManageThisProject" class="alert alert-info small">
      Only a project Admin can change this project.
    </div>
    <ProjectSettingsPanel
      v-else
      :can-manage="canManageThisProject"
      :form="form"
      :created-by-label="createdByLabel"
      :created-at-label="createdAtLabel"
      :linked-dataset-rows="linkedDatasetRows"
      :addable-datasets="addableDatasets"
      :dataset-to-add="datasetToAdd"
      :new-dataset-name="newDatasetName"
      :saving-project="savingProject"
      :saving-datasets="savingDatasets"
      @update-form="Object.assign(form, $event)"
      @save-project="saveProject"
      @archive-project="archiveProject"
      @restore-project="restoreProject"
      @update:dataset-to-add="datasetToAdd = $event"
      @update:new-dataset-name="newDatasetName = $event"
      @dataset-pick="onDatasetPick"
      @create-dataset="createDatasetForProject"
      @unlink-dataset="unlinkDataset"
      @team-renamed="onTeamRenamed"
      @team-reassigned="onTeamReassigned"
    />
  </main>
  <main class="container-fluid p-0 project-workspace" v-else-if="loaded">
    <ProjectHub
      :list-crumb="listCrumb"
      :can-manage="canManageThisProject"
      :is-participant="isParticipant"
      :form="form"
      :team-label="teamLabel"
      :created-by-label="createdByLabel"
      :created-at-label="createdAtLabel"
      :member-rows="memberRows"
      :linked-dataset-rows="linkedDatasetRows"
      :saving-members="savingMembers"
      :current-user-id="userStore.user?.id"
      :pages="projectPages"
      :can-edit-pages="canEditPages"
      :is-demonstration="isDemonstration"
      :invite-email="inviteEmail"
      :invite-name="inviteName"
      :invite-role="inviteRole"
      :invite-url="inviteUrl"
      :jupyter-url="jupyterUrl"
      @invite-member="inviteMember"
      @change-member-role="changeMemberRole"
      @delete-member="deleteMember"
      @update:invite-email="inviteEmail = $event"
      @update:invite-name="inviteName = $event"
      @update:invite-role="inviteRole = $event"
      @dataset-run-complete="refreshDatasetsOnly"
    >
      <template #notice>
        <div
          v-if="message"
          class="alert alert-dismissible fade show small mb-2"
          :class="ok ? 'alert-success' : 'alert-danger'"
          role="alert"
        >
          {{ message }}
          <button type="button" class="btn-close" aria-label="Close" @click="clearMessage"></button>
        </div>
      </template>
    </ProjectHub>
  </main>
</template>

<script setup>
import { computed, onMounted, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, authHeaders } from '@/utils/api';
import { useUserStore } from '@/stores/user';
import { isSuperAdmin } from '@/utils/roles';
import { useTeamContext } from '@/composables/useTeamContext';
import ProjectHub from '@/components/project/ProjectHub.vue';
import ProjectSettingsPanel from '@/components/project/ProjectSettingsPanel.vue';

const route = useRoute();
const router = useRouter();
const userStore = useUserStore();
const { activeProject, setActiveProject, setActiveTeam, loadProjects } = useTeamContext();

const loaded = ref(false);
/** /admin/projects/:id (Admin home → Projects → Open) shows the project's settings, not its workspace. */
const manageMode = computed(() => route.name === 'adminProjectManage');
const savingProject = ref(false);
const savingMembers = ref(false);
const savingDatasets = ref(false);
const message = ref('');
const ok = ref(false);

const form = reactive({
  id: '',
  slug: '',
  team_id: '',
  name: '',
  description: '',
  status: 'active'
});

const teams = ref([]);
const memberRows = ref([]);
const isParticipant = ref(true);
const availableDatasets = ref([]);
const linkedDatasetIds = ref([]);
const linkedDatasetMeta = ref([]);
const datasetToAdd = ref('');
const newDatasetName = ref('');
const createdByLabel = ref('');
const createdAtLabel = ref('');
const teamName = ref('');
const teamSlug = ref('');
const canManageThisProject = ref(false);
const canEditPages = ref(false);
const projectPages = ref([]);
const isDemonstration = ref(false);
const inviteEmail = ref('');
const inviteName = ref('');
const inviteRole = ref('editor');
const inviteUrl = ref('');
const jupyterUrl = String(import.meta.env.VITE_JUPYTER_URL || '').trim();

const canChangeTeam = computed(() => isSuperAdmin(userStore.user?.role));

const listCrumb = computed(() => {
  if (form.status === 'archived') {
    return {
      to: { name: 'adminProjects', query: { status: 'archived' } },
      label: 'Archived projects',
    };
  }
  if (isSuperAdmin(userStore.user?.role)) {
    return { to: { name: 'adminProjects' }, label: 'Projects' };
  }
  return null;
});

const teamLabel = computed(() => {
  if (teamName.value) {
    return teamSlug.value ? `${teamName.value} (${teamSlug.value})` : teamName.value;
  }
  return form.team_id || '—';
});

function onTeamRenamed(name) {
  if (name) teamName.value = name;
}

async function onTeamReassigned(teamId) {
  if (teamId) {
    form.team_id = teamId;
    setActiveTeam(String(teamId));
  }
  try {
    const refreshed = await api.get(`projects/${encodeURIComponent(form.id)}`, authHeaders());
    mapOverviewToForm(refreshed.data);
    await loadProjects();
    if (form.id) setActiveProject(form.id);
  } catch {
    /* panel already reported the assign; overview refresh is best-effort */
  }
}

function mapMemberRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((m) => ({
    user_id: m.user_id,
    name: m.name || '',
    email: m.email || '',
    role: m.role === 'owner' ? 'owner' : 'editor',
    home_teams: Array.isArray(m.home_teams) ? m.home_teams : [],
    is_collaborator: !!m.is_collaborator,
  }));
}

const linkedDatasetRows = computed(() => {
  const byId = new Map();
  for (const d of availableDatasets.value || []) byId.set(String(d.id), d);
  for (const d of linkedDatasetMeta.value || []) {
    byId.set(String(d.dataset_id || d.id), d);
  }
  return (linkedDatasetIds.value || []).map((id) => {
    const meta = byId.get(String(id));
    return {
      id: String(id),
      name: meta?.name || id,
      description: meta?.description || '',
      summary: meta?.summary ?? null,
      summary_updated_at: meta?.summary_updated_at ?? null,
      table_count: meta?.table_count ?? meta?.summary?.table_count ?? 0,
      physical_table_count:
        meta?.physical_table_count ?? meta?.summary?.physical_table_count ?? 0,
      read_only: Boolean(meta?.read_only),
      origin: meta?.origin || '',
      source_label: meta?.source_label || '',
      last_importer_slug: meta?.last_importer_slug || null,
      last_importer_title: meta?.last_importer_title || null,
      signals: Array.isArray(meta?.signals) ? meta.signals : [],
    };
  });
});

const addableDatasets = computed(() => {
  const linked = new Set((linkedDatasetIds.value || []).map(String));
  return (availableDatasets.value || []).filter((d) => !linked.has(String(d.id)));
});

let messageTimer = null;

function clearMessage() {
  if (messageTimer) {
    clearTimeout(messageTimer);
    messageTimer = null;
  }
  message.value = '';
}

function setMessage(success, text, { sticky = false } = {}) {
  ok.value = success;
  message.value = text;
  if (messageTimer) {
    clearTimeout(messageTimer);
    messageTimer = null;
  }
  if (text && success && !sticky) {
    messageTimer = setTimeout(() => {
      if (message.value === text) clearMessage();
    }, 4000);
  }
}

onBeforeUnmount(clearMessage);

function formatProjectDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function onDatasetPick(selected) {
  const id = String(selected ?? datasetToAdd.value ?? '');
  if (!id || id === '__new__') return;
  linkDatasetById(id);
  datasetToAdd.value = '';
}

function tableCountFor(datasetId) {
  const id = String(datasetId || '');
  const rows = [...(linkedDatasetMeta.value || []), ...(availableDatasets.value || [])];
  const row = rows.find((d) => String(d.id || d.dataset_id) === id);
  return Number(row?.table_count ?? row?.physical_table_count ?? row?.summary?.table_count ?? 0);
}

function linkDatasetById(datasetId) {
  replaceLinkedDatasets({ linkId: datasetId });
}

function unlinkDataset(datasetId) {
  replaceLinkedDatasets({ unlinkId: datasetId, archiveUnlinkIfEmpty: true });
}

function replaceLinkedDatasets({ linkId, unlinkId, archiveUnlinkIfEmpty = false } = {}) {
  if (!canManageThisProject.value) return;
  const link = linkId ? String(linkId) : '';
  const unlink = unlinkId ? String(unlinkId) : '';
  const current = (linkedDatasetIds.value || []).map(String);
  let next = unlink ? current.filter((x) => x !== unlink) : [...current];
  if (link && !next.includes(link)) next.push(link);

  const archiveId =
    archiveUnlinkIfEmpty && unlink && tableCountFor(unlink) === 0 ? unlink : '';
  const unchanged =
    next.length === current.length && next.every((id) => current.includes(id));
  if (unchanged && !archiveId) return;

  linkedDatasetIds.value = next;

  let successMessage = 'Dataset added.';
  if (archiveId) {
    successMessage = unlink && link
      ? 'Linked the loaded dataset. The empty one was archived so it no longer shows under Add a dataset.'
      : 'Unlinked. It was empty, so it was archived and no longer shows under Add a dataset.';
  } else if (unlink && !link) {
    successMessage = 'Unlinked from this project. The dataset stays in your lab, and Add a dataset can link it again.';
  } else if (unlink && link) {
    successMessage = 'Linked the loaded dataset and unlinked the empty row from this project.';
  }
  persistLinkedDatasets(successMessage, { archiveId });
}

function slugifyDatasetId(input) {
  return String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

async function createDatasetForProject() {
  if (!canManageThisProject.value) return;
  const name = String(newDatasetName.value || '').trim();
  if (!name || !form.team_id || !form.id) return;
  savingDatasets.value = true;
  setMessage(false, '');
  try {
    const created = await api.post(
      'datasets',
      {
        team_id: form.team_id,
        id: slugifyDatasetId(name) || undefined,
        name,
        discoverable: true
      },
      authHeaders()
    );
    const id = created.data?.id;
    if (id && !linkedDatasetIds.value.map(String).includes(String(id))) {
      linkedDatasetIds.value.push(String(id));
    }
    newDatasetName.value = '';
    datasetToAdd.value = '';
    const linked = await persistLinkedDatasets('Dataset created and added to this project.');
    // Next step is loading it: its Data section is where files are imported.
    if (linked && id) {
      await router.push({ name: 'adminDatasetsEdit', params: { id: String(id) }, hash: '#data' });
    }
  } catch (error) {
    setMessage(false, error.response?.data?.error || error.message || 'Failed to create dataset.');
    savingDatasets.value = false;
  }
}

async function persistLinkedDatasets(successMessage, { archiveId } = {}) {
  if (!form.id) return;
  savingDatasets.value = true;
  setMessage(false, '');
  try {
    await api.put(
      `projects/${encodeURIComponent(form.id)}/datasets`,
      {
        datasets: (linkedDatasetIds.value || []).map((dataset_id) => ({
          dataset_id,
          access_type: 'read'
        }))
      },
      authHeaders()
    );
    if (archiveId) {
      try {
        await api.patch(
          `datasets/${encodeURIComponent(archiveId)}`,
          { status: 'archived' },
          authHeaders()
        );
      } catch (archiveError) {
        await refreshDatasetsOnly();
        setMessage(
          false,
          archiveError.response?.data?.error ||
            archiveError.message ||
            'Unlinked, but could not archive the empty dataset. It may still show under Add a dataset.'
        );
        return;
      }
    }
    await refreshDatasetsOnly();
    setMessage(true, successMessage);
    return true;
  } catch (error) {
    setMessage(false, error.response?.data?.error || error.message || 'Failed to update linked datasets.');
    try {
      const refreshed = await api.get(`projects/${encodeURIComponent(form.id)}`, authHeaders());
      mapOverviewToForm(refreshed.data);
    } catch {
      /* ignore */
    }
  } finally {
    savingDatasets.value = false;
  }
}

function mapOverviewToForm(data) {
  const p = data?.project || {};
  form.id = p.id || '';
  form.slug = p.slug || '';
  form.team_id = p.team_id || '';
  form.name = p.name || '';
  form.description = p.description || '';
  form.status = p.status || 'active';
  isDemonstration.value = Boolean(p.is_demonstration);
  teamName.value = p.team_name || '';
  teamSlug.value = p.team_slug || '';

  const creatorName = p.created_by_name || '';
  const creatorEmail = p.created_by_email || '';
  if (creatorName && creatorEmail) {
    createdByLabel.value = `${creatorName} (${creatorEmail})`;
  } else {
    createdByLabel.value = creatorName || creatorEmail || '';
  }
  createdAtLabel.value = formatProjectDate(p.created_at);

  linkedDatasetIds.value = Array.isArray(data?.datasets)
    ? data.datasets.map((d) => String(d.dataset_id || d.id || '')).filter(Boolean)
    : [];
  linkedDatasetMeta.value = Array.isArray(data?.datasets) ? data.datasets : [];

  availableDatasets.value = Array.isArray(data?.linkable_datasets) ? data.linkable_datasets : [];
  canManageThisProject.value = !!data?.capabilities?.can_manage;
  isParticipant.value = data?.capabilities?.is_participant !== false;

  memberRows.value = mapMemberRows(data?.members);

  // Doc-11: anyone with access to this project can edit its docs, unless the server denies it.
  canEditPages.value = data?.capabilities?.can_edit_pages !== false;

  projectPages.value = Array.isArray(data?.pages)
    ? data.pages.map((p) => ({
        id: p.id,
        slug: p.slug,
        title: p.title || p.slug || 'Document',
        doc_type: p.doc_type || 'guide',
        updated_at: p.updated_at || null,
        updated_by: p.updated_by || '',
      }))
    : [];
}

async function refreshDatasetsOnly() {
  if (!form.id) return;
  try {
    const refreshed = await api.get(`projects/${encodeURIComponent(form.id)}`, authHeaders());
    mapOverviewToForm(refreshed.data);
  } catch {
    // Best-effort — the run's own status/log already told the user it succeeded.
  }
}

function routeProjectRef() {
  const id = route.params.id;
  return Array.isArray(id) ? id[0] : id;
}

async function loadProjectOverview(projectRef) {
  const id = String(projectRef || '').trim();
  if (!id) return;
  loaded.value = false;
  setMessage(false, '');
  try {
    const requests = [api.get(`projects/${encodeURIComponent(id)}`, authHeaders())];
    if (isSuperAdmin(userStore.user?.role) && !teams.value.length) {
      requests.push(api.get('teams', authHeaders()));
    }
    const [projectRes, teamsRes] = await Promise.all(requests);
    if (teamsRes) {
      teams.value = Array.isArray(teamsRes.data) ? teamsRes.data : [];
    }
    mapOverviewToForm(projectRes.data);
    // An archived project does not become the active one, so it does not switch the header's lab.
    if (form.id && form.status !== 'archived') setActiveProject(String(form.id));
  } catch (error) {
    setMessage(false, error.response?.data?.error || error.message || 'Failed to load project.');
  } finally {
    loaded.value = true;
  }
}

onMounted(() => {
  loadProjectOverview(routeProjectRef());
});

watch(
  () => routeProjectRef(),
  (id, prev) => {
    if (!id || String(id) === String(prev || '')) return;
    loadProjectOverview(id);
  }
);

const suppressProjectFollow = ref(false);

watch(
  () => activeProject.value?.id,
  (id) => {
    if (suppressProjectFollow.value) return;
    if (manageMode.value) return;
    if (isSuperAdmin(userStore.user?.role)) return;
    if (!id) return;
    const current = routeProjectRef();
    const target = activeProject.value?.slug || id;
    if (
      String(id) !== String(form.id) &&
      String(current) !== String(id) &&
      String(current) !== String(activeProject.value?.slug || '')
    ) {
      router.replace({ name: 'adminProjectsEdit', params: { id: target } });
    }
  }
);

async function saveProject() {
  if (!canManageThisProject.value) return;
  savingProject.value = true;
  setMessage(false, '');
  try {
    const payload = {
      name: form.name,
      description: form.description || null,
    };
    if (canChangeTeam.value) {
      payload.team_id = form.team_id || null;
    }

    const patchRes = await api.patch(
      `projects/${encodeURIComponent(form.id)}`,
      payload,
      authHeaders()
    );
    if (patchRes.data?.team_id != null) {
      form.team_id = patchRes.data.team_id;
    }
    if (patchRes.data?.team_name) teamName.value = patchRes.data.team_name;
    if (patchRes.data?.team_slug) teamSlug.value = patchRes.data.team_slug;

    const refreshed = await api.get(`projects/${encodeURIComponent(form.id)}`, authHeaders());
    mapOverviewToForm(refreshed.data);

    setMessage(true, 'Project updated.');
  } catch (error) {
    setMessage(false, error.response?.data?.error || error.message || 'Failed to save project.');
  } finally {
    savingProject.value = false;
  }
}

async function archiveProject() {
  if (!canManageThisProject.value || form.status === 'archived') return;
  savingProject.value = true;
  setMessage(false, '');
  suppressProjectFollow.value = true;
  try {
    await api.patch(
      `projects/${encodeURIComponent(form.id)}`,
      { status: 'archived' },
      authHeaders()
    );
    form.status = 'archived';
    await loadProjects();
    if (form.id) setActiveProject(String(form.id));
    // The hub keeps its own "Archived" notice; this only confirms the action.
    setMessage(true, 'Project archived.');
  } catch (error) {
    setMessage(false, error.response?.data?.error || error.message || 'Failed to archive project.');
  } finally {
    suppressProjectFollow.value = false;
    savingProject.value = false;
  }
}

async function restoreProject() {
  if (!canManageThisProject.value || form.status !== 'archived') return;
  savingProject.value = true;
  setMessage(false, '');
  try {
    await api.patch(
      `projects/${encodeURIComponent(form.id)}`,
      { status: 'active' },
      authHeaders()
    );
    form.status = 'active';
    await loadProjects();
    if (form.id) setActiveProject(String(form.id));
    setMessage(true, 'Restored. This project is back in the project menu.');
  } catch (error) {
    setMessage(false, error.response?.data?.error || error.message || 'Failed to restore project.');
  } finally {
    savingProject.value = false;
  }
}

async function inviteMember() {
  if (!canManageThisProject.value) return;
  const email = String(inviteEmail.value || '').trim();
  if (!email) return;
  savingMembers.value = true;
  inviteUrl.value = '';
  setMessage(false, '');
  try {
    const res = await api.post(
      `projects/${encodeURIComponent(form.id)}/members`,
      {
        email,
        name: String(inviteName.value || '').trim() || undefined,
        role: inviteRole.value || 'editor',
      },
      authHeaders()
    );
    const members = Array.isArray(res.data?.members) ? res.data.members : res.data;
    memberRows.value = Array.isArray(members) ? mapMemberRows(members) : memberRows.value;
    inviteUrl.value = res.data?.inviteUrl || '';
    inviteEmail.value = '';
    inviteName.value = '';
    inviteRole.value = 'editor';
    if (res.data?.mailWarning) {
      setMessage(true, `Invited ${email}. ${res.data.mailWarning}`);
    } else if (res.data?.invited) {
      setMessage(true, `Invitation sent to ${email}.`);
    } else {
      setMessage(true, `${email} added to this project.`);
    }
  } catch (error) {
    setMessage(false, error.response?.data?.error || error.message || 'Failed to invite.');
  } finally {
    savingMembers.value = false;
  }
}

async function changeMemberRole(row, nextRole) {
  if (!canManageThisProject.value) return;
  if (!row?.user_id || !nextRole || row.role === nextRole) return;
  savingMembers.value = true;
  setMessage(false, '');
  try {
    const res = await api.patch(
      `projects/${encodeURIComponent(form.id)}/members/${encodeURIComponent(row.user_id)}`,
      { role: nextRole },
      authHeaders()
    );
    memberRows.value = Array.isArray(res.data?.members) ? mapMemberRows(res.data.members) : Array.isArray(res.data) ? mapMemberRows(res.data) : memberRows.value;
    setMessage(true, 'Member role updated.');
  } catch (error) {
    setMessage(false, error.response?.data?.error || error.message || 'Failed to update member role.');
  } finally {
    savingMembers.value = false;
  }
}

async function deleteMember(row) {
  if (!canManageThisProject.value) return;
  if (!row?.user_id) return;
  if (!window.confirm(`Remove ${row.email || 'this member'} from the project?`)) return;
  savingMembers.value = true;
  setMessage(false, '');
  try {
    const res = await api.delete(
      `projects/${encodeURIComponent(form.id)}/members/${encodeURIComponent(row.user_id)}`,
      authHeaders()
    );
    memberRows.value = Array.isArray(res.data?.members) ? mapMemberRows(res.data.members) : Array.isArray(res.data) ? mapMemberRows(res.data) : memberRows.value;
    setMessage(true, 'Member removed.');
  } catch (error) {
    setMessage(false, error.response?.data?.error || error.message || 'Failed to remove member.');
  } finally {
    savingMembers.value = false;
  }
}
</script>
