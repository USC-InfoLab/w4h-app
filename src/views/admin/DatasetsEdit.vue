<template>
  <main class="container-fluid" v-if="loaded">
    <router-link v-if="!embedded" class="d-inline-block small mb-3" :to="{ name: 'adminDatasets' }">
      <i class="bi bi-arrow-left me-1" aria-hidden="true"></i>Datasets
    </router-link>

    <!-- What the dataset is and who can use it first, then its data (full width: files and tables need it). -->
    <div class="row g-3">
      <div class="col-12 col-lg-6">
        <div class="card p-3">
          <h5 class="card-title mb-3">Dataset</h5>
          <p v-if="form.status === 'archived'" class="alert alert-secondary py-2 small mb-3">
            This dataset is <strong>archived</strong>. Its tables are kept. Restore it to use it again, or delete it under <a href="#remove">Archive or delete</a>.
          </p>
          <div
            v-if="linkedProjects.length"
            class="alert alert-info d-flex flex-wrap align-items-center gap-2 py-2 small mb-3"
            role="status"
          >
            <i class="bi bi-folder2-open" aria-hidden="true"></i>
            <span>
              In use by <strong>{{ linkedProjects.length }} {{ linkedProjects.length === 1 ? 'project' : 'projects' }}</strong>:
            </span>
            <template v-for="(p, i) in linkedProjects" :key="p.id || p.name">
              <span v-if="i" aria-hidden="true">·</span>
              <router-link v-if="p.id" :to="projectListTo(p)">{{ p.name }}</router-link>
              <span v-else>{{ p.name }}</span>
              <span v-if="p.archived" class="badge text-bg-secondary">Archived</span>
            </template>
          </div>
          <p v-else class="small mb-3">
            <i class="bi bi-folder me-1" aria-hidden="true"></i>
            <strong>Not linked to any project.</strong>{{ ' ' }}
            <template v-if="form.status === 'archived'">Archiving unlinked it; restoring does not re-link it.</template>
            <template v-else>Link it from <strong>Manage project → Linked datasets</strong>.</template>
          </p>
          <p class="small text-muted mb-3">
            A dataset is a catalog of related tables (subjects, wearables, demographics, …), not a single table.
          </p>

          <div class="mb-3">
            <label class="form-label">Name</label>
            <input v-model.trim="form.name" class="form-control" />
          </div>

          <div class="mb-3">
            <label class="form-label">Description</label>
            <textarea v-model.trim="form.description" class="form-control" rows="3" placeholder="Optional"></textarea>
          </div>

          <div class="mb-3">
            <div class="form-check form-switch">
              <input id="discoverable-edit-switch" v-model="form.discoverable" class="form-check-input" type="checkbox"
                role="switch" />
              <label class="form-check-label" for="discoverable-edit-switch">
                Discoverable to other teams
              </label>
            </div>
            <div class="form-text">
              When on, other teams can see name, description, and owning team under
              <strong>Others</strong>. Does not grant access — share still required to link or query.
            </div>
          </div>

          <div v-if="form.read_only" class="alert alert-secondary py-2 small mb-3">
            <strong>Platform sample (read-only).</strong>
            {{ form.origin ? `Origin: ${form.origin}.` : '' }}
            Teams may query this catalog on a demonstration project; do not re-ingest.
          </div>

          <div v-if="message" class="alert" :class="ok ? 'alert-success' : 'alert-danger'">
            {{ message }}
          </div>

          <div class="d-flex justify-content-end">
            <button class="btn btn-primary" :disabled="!canSave" @click="save">
              <span v-if="saving" class="spinner-border spinner-border-sm me-2" />
              Save dataset
            </button>
          </div>
        </div>
      </div>

      <div class="col-12 col-lg-6">
        <div class="card p-3">
          <h5 class="card-title mb-3">Details</h5>

          <div class="mb-3">
            <div class="form-label mb-0">Slug</div>
            <div class="font-monospace">{{ form.id || '—' }}</div>
            <div class="form-text">Stable identifier used in links and APIs. Set at creation; cannot be changed.</div>
          </div>

          <div class="mb-3">
            <div class="form-label mb-0">Owning team</div>
            <select v-if="canChangeTeam" v-model="form.team_id" class="form-select mt-1">
              <option value="">— none —</option>
              <option v-for="t in teams" :key="t.id" :value="t.id">
                {{ t.name }}
              </option>
            </select>
            <div v-else>{{ teamLabel || '—' }}</div>
            <div class="form-text">
              Every dataset has one owning team (set on create). Other teams can use it only after an
              explicit share; they never become co-owners.
            </div>
          </div>

          <div class="mb-0">
            <div class="form-label mb-0">Projects</div>
            <div class="small mt-1">
              {{ linkedProjects.length
                ? `${linkedProjects.length} linked (listed under Dataset)`
                : 'None linked' }}
            </div>
            <div class="form-text">
              Link or unlink it in each project’s <strong>Manage project → Linked datasets</strong>.
            </div>
          </div>
        </div>

        <div id="shares" class="card p-3 mt-3">
          <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
            <h5 class="card-title mb-0">Shares</h5>
            <router-link class="ms-auto small" :to="{ name: 'adminDatasetsShares' }">
              All shares
            </router-link>
          </div>

          <p class="small text-muted mb-3">
            Share with <strong>another team</strong> so they can link this dataset into their projects.
            Same-team projects do not need a share — link the dataset from the project’s
            <strong>Linked datasets</strong> panel. Sharing does not open your projects.
          </p>

          <template v-if="canShare">
            <div class="row g-2 align-items-end">
              <div class="col-12 col-sm">
                <label class="form-label small mb-1" for="share-team">Team</label>
                <select id="share-team" v-model="shareForm.target_team_id" class="form-select">
                  <option value="">Select team…</option>
                  <option v-for="t in peerTeams" :key="t.id" :value="t.id">
                    {{ t.name }}
                  </option>
                </select>
              </div>
              <div class="col-8 col-sm-auto">
                <label class="form-label small mb-1" for="share-access">Access</label>
                <select id="share-access" v-model="shareForm.access_type" class="form-select">
                  <option value="read">Read</option>
                  <option value="read_write">Read and write</option>
                </select>
              </div>
              <div class="col-4 col-sm-auto">
                <button type="button" class="btn btn-outline-primary w-100"
                  :disabled="shareBusy || !shareForm.target_team_id" @click="createShare">
                  Share
                </button>
              </div>
            </div>
            <div class="form-text mb-3">
              Lists other teams, including ones you also belong to. The owning team links it from its projects instead.
            </div>

            <div v-if="shareMessage" class="alert py-2" :class="shareOk ? 'alert-success' : 'alert-danger'">
              {{ shareMessage }}
            </div>

            <div v-if="!outboundShares.length" class="small text-muted">
              Not shared with any other team yet.
            </div>
            <ul v-else class="list-group list-group-flush">
              <li v-for="s in outboundShares" :key="s.id"
                class="list-group-item px-0 d-flex justify-content-between align-items-center gap-2">
                <div class="min-w-0 small">
                  <div class="fw-semibold text-truncate">
                    {{ s.target_team_name }}
                  </div>
                  <div class="text-muted">
                    {{ s.access_type === 'read_write' ? 'Read and write' : 'Read' }}
                    <template v-if="s.shared_at"> · {{ formatWhen(s.shared_at) }}</template>
                  </div>
                </div>
                <button type="button" class="btn btn-sm btn-outline-danger flex-shrink-0" :disabled="shareBusy"
                  @click="revokeShare(s)">
                  Revoke
                </button>
              </li>
            </ul>
          </template>
          <div v-else class="small text-muted">
            <template v-if="!form.team_id">
              Assign an owning team before sharing.
            </template>
            <template v-else>
              You can view this dataset via a share, but only the owning team’s admins can manage outbound shares.
            </template>
          </div>
        </div>
      </div>

      <div class="col-12">
        <div id="data" class="card p-3">
          <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
            <h5 class="card-title mb-0">Data</h5>
            <div v-if="canImport && importers.length" class="ms-auto d-flex flex-wrap align-items-center gap-2">
              <button
                type="button"
                class="btn btn-sm"
                :class="importOpen ? 'btn-outline-secondary' : 'btn-primary'"
                @click="importOpen = !importOpen"
              >
                <i v-if="!importOpen" class="bi bi-play-fill" aria-hidden="true"></i>
                {{ importOpen ? 'Hide import' : tables.length ? 'Re-run import' : 'Import files…' }}
              </button>
              <button
                v-if="tables.length"
                type="button"
                class="btn btn-sm btn-link text-danger text-decoration-none"
                @click="clearModal?.open()"
              >
                Start over
              </button>
            </div>
          </div>
          <p class="small text-muted mb-3">
            Tables in this dataset (e.g. subjects, wearables, demographics), added by import.
            Every project that links this dataset sees the same tables.
          </p>

          <RunContributionDialog
            v-if="canImport && importers.length && importOpen"
            class="mb-3"
            embedded
            variant="import"
            :dataset-id="form.id"
            :table-count="tables.length"
            :contributions="importers"
            :local-run-targets="[runTarget]"
            :catalog-run-targets="[]"
            can-manage
            @run-complete="refreshTables"
            @dismiss="importOpen = false"
          />

          <div v-if="tables.length === 0" class="small text-muted mb-2">
            <template v-if="form.read_only">No tables in this sample.</template>
            <template v-else-if="form.status === 'archived'">No tables. Restore the dataset to import.</template>
            <template v-else-if="canImport && !importers.length">
              No tables yet. No file importer is installed on this server.
            </template>
            <template v-else-if="canImport">No tables yet.</template>
            <template v-else>No tables yet. An Admin of the owning team imports them here.</template>
          </div>
          <ul v-else class="list-group list-group-flush">
            <li v-for="t in tables" :key="t.name" class="list-group-item px-0">
              <div class="d-flex flex-wrap align-items-center gap-2">
                <div class="fw-semibold">{{ t.name }}</div>
                <span class="badge rounded-pill fw-normal" :class="provenanceClass(t)">{{ provenanceStatus(t) }}</span>
              </div>
              <div class="small text-muted">
                {{ provenanceLine(t) }}
                <template v-if="tableRowsLabel(t)"> · {{ tableRowsLabel(t) }}</template>
                <template v-if="t.provenance?.imported_at"> · {{ formatWhen(t.provenance.imported_at) }}</template>
              </div>
            </li>
          </ul>
        </div>

        <DatasetClearDataModal
          v-if="canImport"
          ref="clearModal"
          :dataset-id="form.id"
          :dataset-name="form.name"
          :table-count="tables.length"
          @cleared="refreshTables"
        />
      </div>

      <div v-if="canManageCatalog" class="col-12">
        <div id="remove" class="card p-3 border-secondary">
          <h5 class="card-title mb-2">Archive or delete</h5>
          <ul class="small text-muted ps-3 mb-3">
            <li v-if="form.status !== 'archived'" class="mb-1">
              <strong>Archive</strong> unlinks it from every project, revokes shares with other teams and
              stops imports. Its tables are kept, and you can restore it.
            </li>
            <li v-else class="mb-1">
              <strong>Restore</strong> makes it available again. Projects and shares are not re-linked:
              add it again from each project’s Manage project page.
            </li>
            <li v-if="canDelete">
              <strong>Delete</strong> removes the dataset<template v-if="tables.length"> and its
              {{ tables.length }} {{ tables.length === 1 ? 'table' : 'tables' }}</template> for good.
              The audit trail and IRB reports keep its history.
            </li>
          </ul>
          <div v-if="linkedProjects.length" class="alert alert-warning small py-2 mb-3">
            <strong>In use by {{ projectNames }}.</strong>
            Archiving or deleting removes it from {{ linkedProjects.length === 1 ? 'that project' : 'those projects' }}:
            their members lose access to its data, charts and queries.
          </div>
          <p v-else class="small mb-3">
            <i class="bi bi-check-circle text-success me-1" aria-hidden="true"></i>
            Not linked to any project, so no project is affected.
          </p>
          <div v-if="archiveMessage" class="alert py-2" :class="archiveOk ? 'alert-success' : 'alert-danger'">
            {{ archiveMessage }}
          </div>
          <div v-if="deleteMessage" class="alert py-2" :class="deleteOk ? 'alert-success' : 'alert-danger'">
            {{ deleteMessage }}
          </div>
          <div class="d-flex flex-wrap gap-2">
            <button v-if="form.status !== 'archived'" type="button"
              class="btn btn-outline-secondary" :disabled="archiveBusy || (form.read_only && !canChangeTeam)"
              @click="archiveDataset">
              <span v-if="archiveBusy" class="spinner-border spinner-border-sm me-2" />
              Archive dataset
            </button>
            <button v-else type="button" class="btn btn-outline-primary" :disabled="archiveBusy"
              @click="restoreDataset">
              <span v-if="archiveBusy" class="spinner-border spinner-border-sm me-2" />
              Restore dataset
            </button>
            <button v-if="canDelete" type="button" class="btn btn-outline-danger"
              :disabled="deleteBusy || archiveBusy" @click="deleteDatasetCompletely">
              <span v-if="deleteBusy" class="spinner-border spinner-border-sm me-2" />
              Delete dataset…
            </button>
          </div>
          <div v-if="form.read_only" class="form-text mt-2">
            Platform sample datasets cannot be deleted<template v-if="!canChangeTeam">, and only Super admin can archive them</template>.
          </div>
        </div>
      </div>

      <dialog ref="confirmationDialogEl" class="border-0 rounded shadow-lg p-0"
        style="max-width: 32rem; width: min(90vw, 32rem);">
        <div class="p-4">
          <h5 class="mb-3">
            {{ pendingAction === 'delete' ? 'Confirm permanent delete' : pendingAction === 'archive' ? 'Confirm archive'
              :
            'Confirm restore' }}
          </h5>
          <div v-if="pendingAction === 'delete'" class="alert alert-danger small py-2 mb-3">
            <template v-if="tables.length">
              This deletes <strong>{{ tables.length }} {{ tables.length === 1 ? 'table' : 'tables' }}</strong>
              and the dataset. It cannot be undone.
            </template>
            <template v-else>This deletes the dataset. It cannot be undone.</template>
            The audit trail and IRB reports keep its history.
          </div>
          <div v-if="pendingAction === 'archive'" class="alert alert-secondary small py-2 mb-3">
            Archiving keeps its tables, revokes shares with other teams and stops imports.
            Restoring does not re-link projects.
          </div>
          <div
            v-if="(pendingAction === 'delete' || pendingAction === 'archive') && linkedProjects.length"
            class="alert alert-warning small py-2 mb-3"
          >
            <strong>
              Removes it from {{ linkedProjects.length }} {{ linkedProjects.length === 1 ? 'project' : 'projects' }}:
              {{ projectNames }}.
            </strong>
            Their members lose access to its data, charts and queries.
          </div>
          <p class="small text-muted mb-3">
            Type <strong>{{ form.name }}</strong> exactly and check the box below to continue.
          </p>
          <div class="mb-3">
            <label class="form-label">Dataset name</label>
            <input v-model.trim="confirmationName" class="form-control" placeholder="Type the dataset name" />
          </div>
          <div class="form-check mb-3">
            <input id="confirm-understand" v-model="confirmationUnderstood" class="form-check-input" type="checkbox" />
            <label class="form-check-label" for="confirm-understand">I understand</label>
          </div>
          <div class="d-flex justify-content-end gap-2">
            <button type="button" class="btn btn-outline-secondary" @click="cancelPendingAction">
              Cancel
            </button>
            <button type="button" class="btn btn-outline-danger"
              :disabled="deleteBusy || archiveBusy || !isConfirmationValid" @click="commitPendingAction">
              <span v-if="archiveBusy || deleteBusy" class="spinner-border spinner-border-sm me-2" />
              {{ pendingAction === 'delete' ? 'Delete dataset' : pendingAction === 'archive' ? 'Archive dataset' :
                'Restore dataset' }}
            </button>
          </div>
        </div>
      </dialog>

    </div>
  </main>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, authHeaders } from '@/utils/api';
import { isImporterContribution } from '@/utils/contributionKinds';
import RunContributionDialog from '@/components/project/RunContributionDialog.vue';
import DatasetClearDataModal from '@/components/dataset/DatasetClearDataModal.vue';
import { formatNumber } from '@/utils/format';
import { useUserStore } from '@/stores/user';
import { isSuperAdmin } from '@/utils/roles';

const props = defineProps({
  // Overrides the route param — lets callers (e.g. a modal on the project
  // edit page) reuse this view's logic without a route navigation.
  id: { type: String, default: '' },
  embedded: { type: Boolean, default: false },
});

const route = useRoute();
const router = useRouter();
const userStore = useUserStore();

const loaded = ref(false);
const saving = ref(false);
const message = ref('');
const ok = ref(false);
const teams = ref([]);
const tables = ref([]);
const teamName = ref('');
const linkedProjects = ref([]);
const outboundShares = ref([]);
const peerTeams = ref([]);
const shareBusy = ref(false);
const shareMessage = ref('');
const shareOk = ref(false);
const canShareOwned = ref(false);
const archiveBusy = ref(false);
const archiveMessage = ref('');
const archiveOk = ref(false);
const deleteBusy = ref(false);
const deleteMessage = ref('');
const deleteOk = ref(false);
const pendingAction = ref(null);
const confirmationName = ref('');
const confirmationUnderstood = ref(false);
const confirmationDialogEl = ref(null);

const isConfirmationValid = computed(() => {
  return confirmationName.value.trim() === (form.name || '').trim() && confirmationUnderstood.value;
});

const shareForm = reactive({
  target_team_id: '',
  access_type: 'read',
});

const form = reactive({
  id: '',
  team_id: '',
  name: '',
  description: '',
  discoverable: true,
  read_only: false,
  origin: '',
  status: 'active',
});

const savedSnapshot = ref(null);

const canChangeTeam = computed(() => false);
const teamLabel = computed(() => teamName.value || form.team_id || '—');
const canShare = computed(() => canShareOwned.value && !!form.team_id);
const canManageCatalog = computed(
  () => (canShareOwned.value || canChangeTeam.value) && !!form.team_id
);
// Owning team's Admin; a dataset with tables is deleted together with them (API delete_data).
const projectNames = computed(() =>
  linkedProjects.value.map((p) => (p.archived ? `${p.name} (archived)` : p.name)).join(', ')
);

/** Projects list with the project highlighted; archived ones sit under the Archived filter. */
function projectListTo(p) {
  return {
    name: 'adminProjects',
    query: p.archived ? { status: 'archived', highlight: p.id } : { highlight: p.id },
  };
}
const canDelete = computed(() => !!form.id && canManageCatalog.value && !form.read_only);

// Data: this page is the one place to import, re-import, or start over (owning team's Admin).
const importers = ref([]);
const importOpen = ref(false);
const clearModal = ref(null);
const canImport = computed(
  () => canManageCatalog.value && !!form.id && !form.read_only && form.status !== 'archived'
);

/** The importer behind the newest imported table, so Re-run import preselects it. */
const lastImporterSlug = computed(() => {
  let best = null;
  for (const t of tables.value) {
    const p = t?.provenance;
    if (!p?.producer?.slug || ['contribution', 'redcap', 'query'].includes(p.kind)) continue;
    if (!best || String(p.imported_at || '') > String(best.imported_at || '')) best = p;
  }
  return best?.producer?.slug || null;
});

const runTarget = computed(() => ({
  id: form.id,
  name: form.name,
  description: form.description,
  table_count: tables.value.length,
  read_only: form.read_only,
  last_importer_slug: lastImporterSlug.value,
  loaded: tables.value.length > 0,
}));

async function loadImporters() {
  try {
    const res = await api.get('/contributions', authHeaders());
    // File importers only (drop your export); sample packages stay under Contributions.
    importers.value = (res.data || []).filter(
      (c) => c.runnable && isImporterContribution(c) && c.file_input
    );
  } catch {
    importers.value = [];
  }
}

function fetchDataset(id) {
  return api.get(`datasets/${encodeURIComponent(id || '')}`, {
    ...authHeaders(),
    params: { catalog: 1 },
  });
}

/** After an import or Start over: refresh tables only, keeping unsaved name/description edits. */
async function refreshTables() {
  if (!form.id) return;
  try {
    const res = await fetchDataset(form.id);
    tables.value = Array.isArray(res.data?.tables) ? res.data.tables : [];
  } catch {
    /* the import log already reported the outcome */
  }
}

function snapshotForm() {
  return {
    team_id: form.team_id || '',
    name: form.name || '',
    description: form.description || '',
    discoverable: !!form.discoverable,
    read_only: !!form.read_only,
    origin: form.origin || '',
  };
}

const dirty = computed(() => {
  if (!savedSnapshot.value) return false;
  return JSON.stringify(snapshotForm()) !== JSON.stringify(savedSnapshot.value);
});

const canSave = computed(() => dirty.value && !!form.name && !saving.value);

function tableRowsLabel(t) {
  const n = Number(t?.estimated_rows ?? 0);
  const word = n === 1 ? 'row' : 'rows';
  const num = formatNumber(n);
  return t?.rows_approx ? `~${num} ${word}` : `${num} ${word}`;
}

function provenanceStatus(t) {
  const p = t?.provenance;
  if (!p) return 'No provenance';
  return {
    source: 'Imported',
    unreviewed: 'Unreviewed',
    validated: 'Validated',
    reviewed: 'Reviewed method',
  }[p.review_status] || p.review_status || 'Imported';
}

function provenanceClass(t) {
  const status = t?.provenance?.review_status;
  return {
    source: 'text-bg-light border',
    unreviewed: 'text-bg-warning',
    validated: 'text-bg-info',
    reviewed: 'text-bg-success',
  }[status] || 'text-bg-light border';
}

function importFromLabel(from) {
  return { fixtures: 'fixtures', sample: 'sample package', files: 'files' }[from] || null;
}

function provenanceLine(t) {
  const p = t?.provenance;
  const by = p?.producer || {};
  if (p?.kind === 'contribution') return `Computed by ${by.slug || 'a catalog method'}${by.version ? ` ${by.version}` : ''}`;
  if (p?.kind === 'redcap') return 'Imported from REDCap';
  if (p?.kind === 'query') return p.generated_by === 'ai' ? 'AI-drafted query' : 'Saved query';
  const data = importFromLabel(by.from);
  if (by.slug) {
    return `Imported with ${by.slug}${by.version ? ` ${by.version}` : ''}${data ? ` from ${data}` : ''}`;
  }
  if (t?.source_name) return t.source_name;
  if (p) return 'Imported';
  return 'No registry row yet';
}

function formatWhen(iso) {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function applyDataset(d) {
  form.id = d.id || '';
  form.team_id = d.team_id || '';
  form.name = d.name || '';
  form.description = d.description || '';
  form.discoverable = d.discoverable !== false;
  form.read_only = Boolean(d.read_only);
  form.origin = d.origin || '';
  form.status = d.status === 'archived' ? 'archived' : 'active';
  teamName.value = d.team_name || '';
  tables.value = Array.isArray(d.tables) ? d.tables : [];
  if (Array.isArray(d.projects) && d.projects.length) {
    linkedProjects.value = d.projects.map((p) => ({
      id: p.id || p.project_id || '',
      name: p.name,
      archived: p.status === 'archived',
    }));
  } else {
    const names = String(d.project_names || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    linkedProjects.value = names.map((name) => ({ id: '', name }));
  }
  savedSnapshot.value = snapshotForm();
}

async function loadShares() {
  if (!form.id || !canShare.value) {
    outboundShares.value = [];
    return;
  }
  const res = await api.get(`datasets/${encodeURIComponent(form.id)}/shares`, authHeaders());
  outboundShares.value = Array.isArray(res.data) ? res.data : [];
}

async function loadShareTargets() {
  if (!canShare.value) {
    peerTeams.value = [];
    return;
  }
  const res = await api.get('datasets/share-targets', authHeaders());
  const all = Array.isArray(res.data?.teams) ? res.data.teams : [];
  peerTeams.value = all.filter((t) => String(t.id) !== String(form.team_id));
}

async function createShare() {
  shareBusy.value = true;
  shareMessage.value = '';
  shareOk.value = false;
  try {
    await api.post(
      `datasets/${encodeURIComponent(form.id)}/shares`,
      {
        target_team_id: shareForm.target_team_id,
        access_type: shareForm.access_type,
      },
      authHeaders()
    );
    shareOk.value = true;
    shareMessage.value = 'Dataset shared.';
    shareForm.target_team_id = '';
    shareForm.access_type = 'read';
    await loadShares();
  } catch (error) {
    shareMessage.value = error.response?.data?.error || error.message || 'Failed to share dataset.';
  } finally {
    shareBusy.value = false;
  }
}

async function revokeShare(share) {
  if (!share?.id) return;
  if (!window.confirm(`Revoke share with ${share.target_team_name}?`)) return;
  shareBusy.value = true;
  shareMessage.value = '';
  try {
    await api.delete(`datasets/shares/${encodeURIComponent(share.id)}`, authHeaders());
    shareOk.value = true;
    shareMessage.value = 'Share revoked.';
    await loadShares();
  } catch (error) {
    shareOk.value = false;
    shareMessage.value = error.response?.data?.error || error.message || 'Failed to revoke share.';
  } finally {
    shareBusy.value = false;
  }
}

async function setDatasetStatus(nextStatus) {
  const verb = nextStatus === 'archived' ? 'archive' : 'restore';

  archiveBusy.value = true;
  archiveMessage.value = '';
  archiveOk.value = false;
  try {
    const res = await api.patch(
      `datasets/${encodeURIComponent(form.id)}`,
      { status: nextStatus },
      authHeaders()
    );
    applyDataset(res.data || {});
    archiveOk.value = true;
    archiveMessage.value =
      nextStatus === 'archived'
        ? 'Dataset archived. Find it under Datasets → Archived.'
        : 'Dataset restored.';
    pendingAction.value = null;
    confirmationName.value = '';
    confirmationUnderstood.value = false;
    if (canShare.value) {
      await loadShareTargets();
      await loadShares();
    }
  } catch (error) {
    archiveOk.value = false;
    archiveMessage.value =
      error.response?.data?.error || error.message || `Failed to ${verb} dataset.`;
  } finally {
    archiveBusy.value = false;
  }
}

function beginActionConfirmation(action) {
  pendingAction.value = action;
  confirmationName.value = '';
  confirmationUnderstood.value = false;
  if (confirmationDialogEl.value?.showModal) {
    confirmationDialogEl.value.showModal();
  }
}

function cancelPendingAction() {
  pendingAction.value = null;
  confirmationName.value = '';
  confirmationUnderstood.value = false;
  if (confirmationDialogEl.value?.close) {
    confirmationDialogEl.value.close();
  }
}

async function commitPendingAction() {
  if (!pendingAction.value) return;
  if (!isConfirmationValid.value) {
    deleteMessage.value = 'Type the dataset name exactly and confirm that you understand to continue.';
    deleteOk.value = false;
    archiveMessage.value = 'Type the dataset name exactly and confirm that you understand to continue.';
    archiveOk.value = false;
    return;
  }

  if (pendingAction.value === 'delete') {
    await deleteDatasetCompletely();
  } else if (pendingAction.value === 'archive') {
    await setDatasetStatus('archived');
  } else if (pendingAction.value === 'restore') {
    await setDatasetStatus('active');
  }

  if (confirmationDialogEl.value?.close) {
    confirmationDialogEl.value.close();
  }
}

function archiveDataset() {
  if (pendingAction.value === 'archive') {
    return commitPendingAction();
  }
  beginActionConfirmation('archive');
}

function restoreDataset() {
  if (pendingAction.value === 'restore') {
    return commitPendingAction();
  }
  beginActionConfirmation('restore');
}

async function deleteDatasetCompletely() {
  if (!form.id) return;
  if (pendingAction.value !== 'delete') {
    beginActionConfirmation('delete');
    return;
  }
  if (!isConfirmationValid.value) {
    deleteMessage.value = 'Type the dataset name exactly and confirm that you understand to continue.';
    deleteOk.value = false;
    return;
  }

  deleteBusy.value = true;
  deleteMessage.value = '';
  deleteOk.value = false;
  try {
    await api.delete(`datasets/${encodeURIComponent(form.id)}`, {
      ...authHeaders(),
      data: tables.value.length
        ? { delete_data: true, confirm_name: confirmationName.value.trim() }
        : undefined,
    });
    deleteOk.value = true;
    deleteMessage.value = 'Dataset deleted.';
    pendingAction.value = null;
    confirmationName.value = '';
    confirmationUnderstood.value = false;
    if (confirmationDialogEl.value?.close) {
      confirmationDialogEl.value.close();
    }
    await router.push('/admin/datasets');
  } catch (error) {
    deleteOk.value = false;
    deleteMessage.value = error.response?.data?.error || error.message || 'Failed to delete dataset.';
  } finally {
    deleteBusy.value = false;
  }
}

onMounted(async () => {
  try {
    const id = props.id || (Array.isArray(route.params.id) ? route.params.id[0] : route.params.id);
    const datasetRes = await fetchDataset(id);
    applyDataset(datasetRes.data || {});

    // Probe share management (403 for recipients of inbound shares).
    if (form.team_id && form.id) {
      try {
        const sharesRes = await api.get(
          `datasets/${encodeURIComponent(form.id)}/shares`,
          authHeaders()
        );
        canShareOwned.value = true;
        outboundShares.value = Array.isArray(sharesRes.data) ? sharesRes.data : [];
        await loadShareTargets();
      } catch {
        canShareOwned.value = false;
      }
    }
    if (canImport.value) {
      await loadImporters();
      // An empty dataset opens straight on the drop zone.
      importOpen.value = tables.value.length === 0;
    }
  } catch (error) {
    message.value = error.response?.data?.error || error.message || 'Failed to load dataset.';
    ok.value = false;
  } finally {
    loaded.value = true;
  }
  if (route.hash) {
    await nextTick();
    document.getElementById(route.hash.slice(1))?.scrollIntoView({ block: 'start' });
  }
});

async function save() {
  saving.value = true;
  message.value = '';
  ok.value = false;
  try {
    const payload = {
      name: form.name,
      description: form.description || null,
      discoverable: form.discoverable,
    };
    const res = await api.patch(
      `datasets/${encodeURIComponent(form.id)}`,
      payload,
      authHeaders()
    );
    applyDataset(res.data || {});
    ok.value = true;
    message.value = 'Dataset updated.';
    if (canShare.value) {
      await loadShareTargets();
      await loadShares();
    }
  } catch (error) {
    message.value = error.response?.data?.error || error.message || 'Failed to save dataset.';
  } finally {
    saving.value = false;
  }
}
</script>
