<script setup>
/**
 * A project's admin settings: details, owning team, linked datasets (link and unlink only),
 * archive. Shown on Admin home → Projects → Open (adminProjectManage), not in the project
 * workspace, which is for working with the data.
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Modal } from 'bootstrap';
import OwningTeamPanel from '@/components/project/OwningTeamPanel.vue';
import { useTeamContext } from '@/composables/useTeamContext';

const props = defineProps({
  canManage: { type: Boolean, default: false },
  form: { type: Object, required: true },
  createdByLabel: { type: String, default: '' },
  createdAtLabel: { type: String, default: '' },
  linkedDatasetRows: { type: Array, default: () => [] },
  addableDatasets: { type: Array, default: () => [] },
  datasetToAdd: { type: String, default: '' },
  newDatasetName: { type: String, default: '' },
  savingProject: { type: Boolean, default: false },
  savingDatasets: { type: Boolean, default: false },
});

const emit = defineEmits([
  'save-project',
  'update-form',
  'archive-project',
  'restore-project',
  'update:datasetToAdd',
  'update:newDatasetName',
  'dataset-pick',
  'create-dataset',
  'unlink-dataset',
  'team-renamed',
  'team-reassigned',
]);

const { isActiveLabAdmin } = useTeamContext();

const archiveModalEl = ref(null);
let archiveModal = null;
const unlinkModalEl = ref(null);
let unlinkModal = null;
const pendingUnlink = ref(null);

onMounted(() => {
  if (archiveModalEl.value) archiveModal = new Modal(archiveModalEl.value);
  if (unlinkModalEl.value) unlinkModal = new Modal(unlinkModalEl.value);
});

onBeforeUnmount(() => {
  try {
    archiveModal?.hide();
    archiveModal?.dispose();
    unlinkModal?.hide();
    unlinkModal?.dispose();
  } catch {
    /* ignore */
  }
  archiveModal = null;
  unlinkModal = null;
});

function openArchiveModal() {
  archiveModal?.show();
}

function confirmArchive() {
  archiveModal?.hide();
  emit('archive-project');
}

function openUnlinkModal(row) {
  if (!row?.id) return;
  pendingUnlink.value = {
    id: row.id,
    name: row.name || 'this dataset',
    empty: Number(row.table_count ?? row.physical_table_count ?? 0) === 0,
  };
  unlinkModal?.show();
}

function confirmUnlink() {
  const id = pendingUnlink.value?.id;
  unlinkModal?.hide();
  if (id) emit('unlink-dataset', id);
}

const addableDatasetOptions = computed(() =>
  [...(props.addableDatasets || [])]
    .map((d) => {
      const id = String(d.id || d.dataset_id || '');
      const loaded = Number(d.table_count ?? 0) > 0 || Number(d.physical_table_count ?? 0) > 0;
      const suffix = d.read_only ? ' (read-only sample)' : loaded ? ' · loaded' : ' · empty';
      return { id, name: d.name || id, label: `${d.name || id}${suffix}` };
    })
    .filter((d) => d.id)
    .sort((a, b) => a.name.localeCompare(b.name))
);

function onAddDatasetSelect(event) {
  const value = event.target.value;
  emit('update:datasetToAdd', value);
  if (value && value !== '__new__') {
    emit('dataset-pick', value);
    emit('update:datasetToAdd', '');
  }
}
</script>

<template>
  <div class="project-settings">
    <div class="card p-3">
      <h5 class="card-title mb-3">Project settings</h5>
      <div class="mb-3">
        <label class="form-label">Name</label>
        <input
          :value="form.name"
          class="form-control"
          @input="emit('update-form', { name: $event.target.value })"
          @change="emit('update-form', { name: $event.target.value.trim() })"
        />
      </div>
      <div class="mb-3">
        <label class="form-label">Description</label>
        <textarea
          :value="form.description"
          class="form-control"
          rows="3"
          @input="emit('update-form', { description: $event.target.value })"
          @change="emit('update-form', { description: $event.target.value.trim() })"
        />
      </div>
      <div class="small text-muted mb-3">
        <div class="mb-2">
          <div>Project ID</div>
          <div class="font-monospace text-break user-select-all">{{ form.id || '—' }}</div>
        </div>
        <div v-if="form.slug" class="mb-2">
          <div>Slug</div>
          <div class="font-monospace text-break user-select-all">{{ form.slug }}</div>
        </div>
        <div v-if="createdByLabel || createdAtLabel">
          <span v-if="createdByLabel">Created by {{ createdByLabel }}</span>
          <span v-if="createdAtLabel">
            <template v-if="createdByLabel"> · </template>{{ createdAtLabel }}
          </span>
        </div>
      </div>
      <div class="d-flex justify-content-end">
        <button
          type="button"
          class="btn btn-primary"
          :disabled="savingProject || !form.name"
          @click="emit('save-project')"
        >
          <span v-if="savingProject" class="spinner-border spinner-border-sm me-2" />
          Save changes
        </button>
      </div>
    </div>

    <OwningTeamPanel
      v-if="form.team_id || canManage"
      class="mt-3"
      :team-id="form.team_id ? String(form.team_id) : ''"
      :project-id="form.id"
      :project-name="form.name"
      :can-manage="canManage"
      :show-members="false"
      @renamed="emit('team-renamed', $event)"
      @reassigned="emit('team-reassigned', $event)"
    />

    <div class="card p-3 mt-3">
      <h5 class="card-title mb-2">Linked datasets</h5>
      <p class="small text-muted mb-3">
        Link or unlink datasets for this project. To rename a dataset, import its files, or
        share it, open <strong>Manage dataset</strong>.
      </p>
      <div v-if="!linkedDatasetRows.length" class="small text-muted mb-0">
        None linked yet.
      </div>
      <ul v-else class="list-group">
        <li
          v-for="row in linkedDatasetRows"
          :key="row.id"
          class="list-group-item d-flex align-items-center justify-content-between gap-2"
        >
          <div class="min-w-0">
            <div class="fw-semibold text-truncate">{{ row.name }}</div>
            <div class="small text-muted">
              {{ Number(row.table_count ?? 0) }}
              {{ Number(row.table_count ?? 0) === 1 ? 'table' : 'tables' }}
            </div>
          </div>
          <div class="d-flex flex-shrink-0 gap-2">
            <router-link
              class="btn btn-sm btn-outline-secondary"
              :to="{ name: 'adminDatasetsEdit', params: { id: row.id } }"
            >
              Manage dataset
            </router-link>
            <button
              type="button"
              class="btn btn-sm btn-outline-danger"
              :disabled="savingDatasets"
              @click="openUnlinkModal(row)"
            >
              Unlink
            </button>
          </div>
        </li>
      </ul>

      <div class="mt-3">
        <div v-if="!form.team_id" class="alert alert-warning small mb-0">
          Set an owning team before adding datasets.
        </div>
        <template v-else>
          <label class="form-label small mb-1" for="project-add-dataset">Add a dataset</label>
          <select
            id="project-add-dataset"
            class="form-select form-select-sm"
            :value="datasetToAdd"
            :disabled="savingDatasets"
            @change="onAddDatasetSelect"
          >
            <option value="">Choose a dataset…</option>
            <option v-for="d in addableDatasetOptions" :key="d.id" :value="d.id">
              {{ d.label }}
            </option>
            <option value="__new__">Create a new dataset…</option>
          </select>
          <div class="form-text">
            Datasets your team owns or that another team shared with you.
            <template v-if="!addableDatasetOptions.length">All of them are already linked.</template>
          </div>
          <div v-if="datasetToAdd === '__new__'" class="d-flex gap-2 mt-2">
            <input
              class="form-control form-control-sm"
              placeholder="Dataset name"
              :value="newDatasetName"
              :disabled="savingDatasets"
              @input="emit('update:newDatasetName', $event.target.value)"
              @keyup.enter="emit('create-dataset')"
            />
            <button
              type="button"
              class="btn btn-sm btn-primary flex-shrink-0"
              :disabled="savingDatasets || !newDatasetName"
              @click="emit('create-dataset')"
            >
              Create and import
            </button>
          </div>
        </template>
      </div>
    </div>

    <div class="card p-3 mt-3">
      <h5 class="card-title mb-2">
        {{ form.status === 'archived' ? 'Restore' : 'Archive' }}
      </h5>
      <p v-if="form.status !== 'archived'" class="small text-muted mb-3">
        Archiving hides the project from the project menu, and nobody can open it until an Admin restores it
          from <strong>Admin home → Projects</strong>. Nothing is deleted: people, linked datasets, and pages
          stay as they are.
      </p>
      <p v-else class="small text-muted mb-3">
        This project is hidden from the project menu. Restore puts the name back in that menu.
        Nothing was deleted.
      </p>
      <button
        v-if="form.status !== 'archived'"
        type="button"
        class="btn btn-outline-secondary align-self-start"
        :disabled="savingProject"
        @click="openArchiveModal"
      >
        Archive project
      </button>
      <button
        v-else
        type="button"
        class="btn btn-outline-primary align-self-start"
        :disabled="savingProject"
        @click="emit('restore-project')"
      >
        Restore project
      </button>
    </div>
    <div v-if="form.team_id && isActiveLabAdmin" class="card p-3 mt-3">
      <h5 class="card-title mb-1">PHI-safe AI chat</h5>
      <p class="text-muted small mb-0">
        The Anthropic key and quota are set for the whole lab in
        <RouterLink :to="{ name: 'labSettings' }">Lab settings</RouterLink>.
      </p>
    </div>

  <div
    class="modal fade"
    tabindex="-1"
    ref="archiveModalEl"
    aria-labelledby="archiveProjectTitle"
    aria-hidden="true"
  >
    <div class="modal-dialog">
      <div class="modal-content">
        <div class="modal-header">
          <h5 class="modal-title" id="archiveProjectTitle">Archive {{ form.name || 'this project' }}?</h5>
          <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
        </div>
        <div class="modal-body">
        <p>
          It drops out of the project menu and cannot be opened until an Admin restores it from Admin
          home → Projects. Nothing is deleted: people, linked datasets, and pages stay as they are.
        </p>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
          <button type="button" class="btn btn-primary" :disabled="savingProject" @click="confirmArchive">
            Archive project
          </button>
        </div>
      </div>
    </div>
  </div>

  <div
    class="modal fade"
    tabindex="-1"
    ref="unlinkModalEl"
    aria-labelledby="unlinkDatasetTitle"
    aria-hidden="true"
  >
    <div class="modal-dialog">
      <div class="modal-content">
        <div class="modal-header">
          <h5 class="modal-title" id="unlinkDatasetTitle">
            Unlink {{ pendingUnlink?.name || 'this dataset' }}?
          </h5>
          <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
        </div>
        <div class="modal-body">
          <p v-if="pendingUnlink?.empty" class="mb-0">
            It leaves this project. This dataset has no tables, so it is archived and drops out of the add list.
          </p>
          <p v-else class="mb-0">
            It leaves this project. The dataset and its tables stay with the owning team, and Add a dataset can put it back.
          </p>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
          <button type="button" class="btn btn-danger" :disabled="savingDatasets" @click="confirmUnlink">
            Unlink
          </button>
        </div>
      </div>
    </div>
  </div>
  </div>
</template>
