import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { api, authHeaders } from '@/utils/api';
import { useUserStore } from '@/stores/user';
import { useUIStore } from '@/stores/ui';
import {
  canManageTeam,
  isSuperAdmin,
  TEAM_MEMBER_ROLES,
  teamMemberRoleLabel,
  projectAccessRoleLabel,
} from '@/utils/roles';

/**
 * Active **project** context (singleton). Team is an org label on the project,
 * not the permission boundary.
 */
const projects = ref([]);
const loading = ref(false);
const loadError = ref('');
let loadPromise = null;
// Last project id this tab saved to the account (skip repeat PATCHes only).
let lastSavedProjectKey = '';
const labLogoUrl = ref('');
let labLogoObjectUrl = '';
let labLogoLoadedId = '';

function setLabLogoObjectUrl(url) {
  if (labLogoObjectUrl) URL.revokeObjectURL(labLogoObjectUrl);
  labLogoObjectUrl = url || '';
  labLogoUrl.value = url || '';
}

function isAdminOnProject(project, memberships) {
  if (!project) return false;
  if (project.my_role === 'owner') return true;
  const tid = project.team_id != null ? String(project.team_id) : '';
  if (!tid) return false;
  return memberships.some(
    (m) => String(m.team_id) === tid && m.role === TEAM_MEMBER_ROLES.TEAM_ADMIN
  );
}

export function useTeamContext() {
  const userStore = useUserStore();
  const uiStore = useUIStore();
  const { user } = storeToRefs(userStore);
  const { activeTeamId, activeProjectId } = storeToRefs(uiStore);

  const memberships = computed(() =>
    Array.isArray(user.value?.team_memberships) ? user.value.team_memberships : []
  );

  const catalog = computed(() => {
    const rows = Array.isArray(projects.value) ? projects.value : [];
    return rows
      .map((p) => {
        const teamId = p.team_id != null ? String(p.team_id) : '';
        const admin = isSuperAdmin(user.value?.role) || isAdminOnProject(p, memberships.value);
        return {
          id: String(p.id),
          slug: p.slug || String(p.id),
          name: p.name || p.slug || String(p.id),
          description: String(p.description || '').trim(),
          teamId,
          teamName: p.team_name || '',
          myRole: p.my_role || null,
          isAdmin: admin,
          roleLabel: projectAccessRoleLabel(admin),
          status: p.status === 'archived' ? 'archived' : 'active',
        };
      })
      .sort((a, b) => {
        const byTeam = (a.teamName || '').localeCompare(b.teamName || '');
        return byTeam !== 0 ? byTeam : a.name.localeCompare(b.name);
      });
  });

  const hasAnyProject = computed(() => catalog.value.length > 0);

  function findCatalogProject(id) {
    const key = id ? String(id) : '';
    if (!key) return null;
    return catalog.value.find((p) => p.id === key || p.slug === key) || null;
  }

  const activeProject = computed(() => findCatalogProject(activeProjectId.value));

  const activeProjectName = computed(() => activeProject.value?.name || '');
  const isActiveProjectAdmin = computed(() => {
    if (isSuperAdmin(user.value?.role)) return true;
    return !!activeProject.value?.isAdmin;
  });
  const activeProjectRoleLabel = computed(() =>
    activeProject.value ? activeProject.value.roleLabel : ''
  );

  const activeMembership = computed(() => {
    const id = activeTeamId.value;
    if (!id) return null;
    return memberships.value.find((m) => String(m.team_id) === String(id)) || null;
  });

  const activeTeamName = computed(() => {
    if (activeProject.value?.teamName) return activeProject.value.teamName;
    if (activeMembership.value?.name) return String(activeMembership.value.name).trim();
    return '';
  });

  const activeTeamRole = computed(() => {
    if (isSuperAdmin(user.value?.role)) return TEAM_MEMBER_ROLES.TEAM_ADMIN;
    return activeMembership.value?.role === TEAM_MEMBER_ROLES.TEAM_ADMIN
      ? TEAM_MEMBER_ROLES.TEAM_ADMIN
      : activeMembership.value
        ? TEAM_MEMBER_ROLES.MEMBER
        : '';
  });

  const isActiveTeamAdmin = computed(() => {
    if (isSuperAdmin(user.value?.role)) return true;
    if (activeMembership.value) {
      return activeMembership.value.role === TEAM_MEMBER_ROLES.TEAM_ADMIN;
    }
    return canManageTeam(user.value?.role, user.value?.caps);
  });

  const labs = computed(() => {
    const rows = Array.isArray(user.value?.labs) ? user.value.labs : [];
    return rows.map((l) => ({
      id: String(l.id),
      slug: l.slug || '',
      name: l.name || 'Lab',
      wordmark: l.wordmark || null,
      hasLogo: !!(l.has_logo || l.hasLogo),
      logoVersion: l.logo_version ?? l.logoVersion ?? null,
      isAdmin: l.role === 'admin' || l.isAdmin === true,
      teamIds: (l.team_ids || l.teamIds || []).map(String),
    }));
  });
  const adminLabs = computed(() => labs.value.filter((l) => l.isAdmin));

  function labIdForTeam(teamId) {
    const tid = String(teamId || '');
    if (!tid) return '';
    return labs.value.find((l) => l.teamIds.includes(tid))?.id || '';
  }

  const activeLab = computed(() => {
    const fromTeam = labs.value.find((l) => l.teamIds.includes(String(activeTeamId.value || '')));
    if (fromTeam) return fromTeam;
    return labs.value.find((l) => l.hasLogo) || adminLabs.value[0] || labs.value[0] || null;
  });
  const activeLabId = computed(() => activeLab.value?.id || '');

  /** Active projects in the current lab (ADR-036). Archived rows stay in `catalog`. */
  const projectChoices = computed(() => {
    const active = catalog.value.filter((p) => p.status !== 'archived');
    const teamIds = new Set(activeLab.value?.teamIds || []);
    if (!teamIds.size) return active;
    return active.filter((p) => teamIds.has(p.teamId));
  });

  async function loadLabLogo({ force = false } = {}) {
    const lab = activeLab.value;
    const id = lab?.id || '';
    if (!id || !lab.hasLogo) {
      labLogoLoadedId = '';
      setLabLogoObjectUrl('');
      return;
    }
    if (!force && id === labLogoLoadedId && labLogoUrl.value) return;
    try {
      const res = await api.get(`labs/${id}/logo`, { ...authHeaders(), responseType: 'blob' });
      if (!(res.data instanceof Blob) || (res.data.type && /json|text/.test(res.data.type))) {
        labLogoLoadedId = '';
        setLabLogoObjectUrl('');
        return;
      }
      setLabLogoObjectUrl(URL.createObjectURL(res.data));
      labLogoLoadedId = id;
    } catch {
      labLogoLoadedId = '';
      setLabLogoObjectUrl('');
    }
  }

  const isActiveLabAdmin = computed(() => {
    if (isSuperAdmin(user.value?.role)) return true;
    if (activeLab.value) return !!activeLab.value.isAdmin;
    return canManageTeam(user.value?.role, user.value?.caps);
  });

  const activeTeamRoleLabel = computed(() =>
    activeProjectRoleLabel.value
    || (activeTeamRole.value ? teamMemberRoleLabel(activeTeamRole.value) : '')
  );

  const teams = computed(() => {
    const byId = new Map();
    for (const m of memberships.value) {
      const id = String(m.team_id);
      byId.set(id, {
        id,
        name: m.name || 'Team',
        role: m.role === TEAM_MEMBER_ROLES.TEAM_ADMIN
          ? TEAM_MEMBER_ROLES.TEAM_ADMIN
          : TEAM_MEMBER_ROLES.MEMBER,
        roleLabel: teamMemberRoleLabel(
          m.role === TEAM_MEMBER_ROLES.TEAM_ADMIN
            ? TEAM_MEMBER_ROLES.TEAM_ADMIN
            : TEAM_MEMBER_ROLES.MEMBER
        ),
      });
    }
    for (const p of projectChoices.value) {
      if (!p.teamId || byId.has(p.teamId)) continue;
      byId.set(p.teamId, {
        id: p.teamId,
        name: p.teamName || 'Team',
        role: TEAM_MEMBER_ROLES.MEMBER,
        roleLabel: teamMemberRoleLabel(TEAM_MEMBER_ROLES.MEMBER),
      });
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  });

  const teamTree = computed(() =>
    teams.value.map((team) => ({
      ...team,
      projects: projectChoices.value.filter((p) => p.teamId === team.id),
    }))
  );

  function pickDefaultProjectId() {
    // Keep an explicit selection if it is still valid. Do not invent one — empty
    // means app home / "Select a project…". Sign-in restores last_project_id separately.
    const stored = findCatalogProject(activeProjectId.value);
    return stored ? stored.id : '';
  }

  function ensureActiveTeamOnly() {
    if (activeTeamId.value) return;
    const adminM = memberships.value.find((m) => m.role === TEAM_MEMBER_ROLES.TEAM_ADMIN);
    const m = adminM || memberships.value[0];
    if (m?.team_id != null) uiStore.setActiveTeamId(String(m.team_id));
  }

  /** Leave project context without forgetting last_project_id (next sign-in still restores it). */
  function clearActiveProject() {
    uiStore.setActiveProjectId('');
    ensureActiveTeamOnly();
    loadLabLogo();
  }

  function applyProject(projectId) {
    const id = projectId ? String(projectId) : '';
    const row = findCatalogProject(id);
    uiStore.setActiveProjectId(row?.id || id);
    uiStore.setActiveTeamId(row?.teamId || '');
    loadLabLogo();
  }

  function ensureActiveProject() {
    const next = pickDefaultProjectId();
    if (next && next !== String(activeProjectId.value || '')) {
      applyProject(next);
    } else if (!next && activeProjectId.value) {
      uiStore.setActiveProjectId('');
      ensureActiveTeamOnly();
    } else if (next) {
      const row = findCatalogProject(next);
      if (row?.teamId && row.teamId !== String(activeTeamId.value || '')) {
        uiStore.setActiveTeamId(row.teamId);
      }
    }
  }

  async function loadProjects() {
    if (loadPromise) return loadPromise;
    loading.value = true;
    loadError.value = '';
    loadPromise = (async () => {
      try {
        const [projRes, labsRes] = await Promise.all([
          api.get('projects', { ...authHeaders(), params: { status: 'all' } }),
          api.get('labs', authHeaders()).catch(() => null),
        ]);
        projects.value = Array.isArray(projRes.data) ? projRes.data : [];
        if (Array.isArray(labsRes?.data)) {
          await userStore.setUser({ ...user.value, labs: labsRes.data });
        }
      } catch (e) {
        loadError.value = e.response?.data?.error || e.message || 'Failed to load projects';
        projects.value = [];
      } finally {
        loading.value = false;
        loadPromise = null;
        ensureActiveProject();
        loadLabLogo();
      }
    })();
    return loadPromise;
  }

  /** Remember an explicit choice on the account so sign-in reopens it anywhere. */
  function saveLastProject(projectId) {
    const id = projectId ? String(projectId) : '';
    if (!id || !user.value?.id) return;
    // Not the cached preference: another device may have changed it since.
    const key = `${user.value.id}:${id}`;
    if (key === lastSavedProjectKey) return;
    lastSavedProjectKey = key;
    userStore.setPreferences({ last_project_id: id });
    api.patch('users/me/preferences', { last_project_id: id }, authHeaders()).catch(() => {
      /* best-effort; the browser copy still works */
    });
  }

  /**
   * Where an app-shell user lands after signing in: the project saved on their account
   * (preferences.last_project_id), if it is still active and visible to them; else Home.
   * Reads the preference, not the active id, which loadProjects may replace with a default.
   */
  async function signInLandingRoute() {
    const wanted = String(user.value?.preferences?.last_project_id || '');
    if (!wanted) return { name: 'home' };
    await loadProjects();
    const row = findCatalogProject(wanted);
    if (!row || row.status === 'archived') return { name: 'home' };
    applyProject(row.id);
    // Same workspace the project switcher opens (ProjectHub), for every member.
    return { name: 'adminProjectsEdit', params: { id: row.slug || row.id } };
  }

  function setActiveProject(projectId) {
    applyProject(projectId);
    saveLastProject(activeProjectId.value);
  }

  /**
   * Switch the header to another lab: leave the current project and make one of that
   * lab's teams active (one you administer if any), so lists follow the chosen lab.
   */
  function switchLab(labId) {
    const lab = labs.value.find((l) => l.id === String(labId || ''));
    if (!lab) return;
    const inLab = memberships.value.filter((m) => lab.teamIds.includes(String(m.team_id)));
    const pick =
      inLab.find((m) => m.role === TEAM_MEMBER_ROLES.TEAM_ADMIN)?.team_id ||
      inLab[0]?.team_id ||
      lab.teamIds[0] ||
      '';
    uiStore.setActiveProjectId('');
    uiStore.setActiveTeamId(pick ? String(pick) : '');
    loadLabLogo();
  }

  function setActiveTeam(teamId) {
    const next = teamId ? String(teamId) : '';
    uiStore.setActiveTeamId(next);
    const onTeam = projectChoices.value.filter((p) => p.teamId === next);
    if (!onTeam.length) return;
    const keep = onTeam.find((p) => p.id === String(activeProjectId.value || ''));
    if (!keep) applyProject(onTeam[0].id);
  }

  watch(
    () => projectChoices.value.map((p) => p.id).join(','),
    () => {
      ensureActiveProject();
    }
  );

  return {
    projects,
    loading,
    loadError,
    memberships,
    teams,
    projectChoices,
    hasAnyProject,
    teamTree,
    activeTeamId,
    activeTeamName,
    activeTeamRole,
    activeTeamRoleLabel,
    isActiveTeamAdmin,
    labs,
    adminLabs,
    activeLab,
    activeLabId,
    labLogoUrl,
    labIdForTeam,
    loadLabLogo,
    isActiveLabAdmin,
    activeProjectId,
    activeProject,
    activeProjectName,
    activeProjectRoleLabel,
    isActiveProjectAdmin,
    loadProjects,
    signInLandingRoute,
    setActiveTeam,
    switchLab,
    setActiveProject,
    clearActiveProject,
    ensureActiveTeam: ensureActiveProject,
  };
}
