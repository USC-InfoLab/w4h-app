<script setup>
import { Modal } from 'bootstrap';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api, authHeaders } from '@/utils/api';

const props = defineProps({
  datasetId: { type: String, default: '' },
  datasetName: { type: String, default: '' },
  tableCount: { type: Number, default: 0 },
  excludeProjectId: { type: String, default: '' },
});

const emit = defineEmits(['cleared']);

const el = ref(null);
const confirmName = ref('');
const understood = ref(false);
const busy = ref(false);
const error = ref('');
const dependents = ref({ linkedProjectCount: 0, otherProjects: [], shareCount: 0 });

let modal = null;

const canSubmit = computed(
  () =>
    !busy.value &&
    understood.value &&
    confirmName.value.trim() === String(props.datasetName || '').trim()
);

async function loadDependents() {
  if (!props.datasetId) return;
  try {
    const res = await api.get(`datasets/${encodeURIComponent(props.datasetId)}/dependents`, {
      ...authHeaders(),
      params: props.excludeProjectId
        ? { exclude_project_id: props.excludeProjectId }
        : {},
    });
    dependents.value = {
      linkedProjectCount: Number(res.data?.linkedProjectCount || 0),
      otherProjects: Array.isArray(res.data?.otherProjects) ? res.data.otherProjects : [],
      shareCount: Number(res.data?.shareCount || 0),
    };
  } catch {
    dependents.value = { linkedProjectCount: 0, otherProjects: [], shareCount: 0 };
  }
}

function onShow() {
  confirmName.value = '';
  understood.value = false;
  error.value = '';
  loadDependents();
}

function open() {
  modal?.show();
}

function hide() {
  modal?.hide();
}

async function submit() {
  if (!canSubmit.value || !props.datasetId) return;
  busy.value = true;
  error.value = '';
  try {
    await api.post(
      `datasets/${encodeURIComponent(props.datasetId)}/clear-data`,
      { confirm_name: confirmName.value.trim(), confirm: true },
      authHeaders()
    );
    hide();
    emit('cleared', { datasetId: props.datasetId });
  } catch (err) {
    error.value = err.response?.data?.error || err.message || 'Failed to clear imported tables.';
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  if (!el.value) return;
  modal = new Modal(el.value);
  el.value.addEventListener('show.bs.modal', onShow);
});

onBeforeUnmount(() => {
  el.value?.removeEventListener('show.bs.modal', onShow);
  modal?.dispose();
  modal = null;
});

watch(
  () => props.datasetId,
  () => {
    confirmName.value = '';
    understood.value = false;
    error.value = '';
  }
);

defineExpose({ open, hide });
</script>

<template>
  <div
    ref="el"
    class="modal fade"
    tabindex="-1"
    aria-labelledby="clearDatasetDataTitle"
    aria-hidden="true"
  >
    <div class="modal-dialog">
      <div class="modal-content">
        <div class="modal-header">
          <h5 class="modal-title" id="clearDatasetDataTitle">
            Start over on {{ datasetName || 'this dataset' }}?
          </h5>
          <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
        </div>
        <div class="modal-body">
          <p>
            This drops every imported table in this dataset so you can import again.
            The catalog name, shares, and project links stay. This cannot be undone.
          </p>
          <p v-if="tableCount > 0" class="small text-muted">
            {{ tableCount }} {{ tableCount === 1 ? 'table' : 'tables' }} will be removed.
          </p>
          <p v-if="dependents.otherProjects.length" class="small">
            Also linked from
            {{ dependents.otherProjects.map((p) => p.name).join(', ') }}.
            Those projects lose the tables too.
          </p>
          <p v-else-if="dependents.linkedProjectCount > 1" class="small">
            Linked from {{ dependents.linkedProjectCount }} projects. All of them lose the tables.
          </p>
          <p v-if="dependents.shareCount > 0" class="small">
            {{ dependents.shareCount }}
            {{ dependents.shareCount === 1 ? 'share' : 'shares' }} remain; they keep pointing at this catalog row.
          </p>
          <div class="mb-3">
            <label class="form-label" for="clear-dataset-confirm-name">Type the dataset name</label>
            <input
              id="clear-dataset-confirm-name"
              v-model.trim="confirmName"
              class="form-control"
              :placeholder="datasetName"
              autocomplete="off"
            />
          </div>
          <div class="form-check">
            <input id="clear-dataset-understand" v-model="understood" class="form-check-input" type="checkbox" />
            <label class="form-check-label" for="clear-dataset-understand">
              I understand the imported data will be deleted
            </label>
          </div>
          <div v-if="error" class="alert alert-danger py-2 small mt-3 mb-0">{{ error }}</div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
          <button type="button" class="btn btn-danger" :disabled="!canSubmit" @click="submit">
            <span v-if="busy" class="spinner-border spinner-border-sm me-2" />
            Clear imported tables
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
