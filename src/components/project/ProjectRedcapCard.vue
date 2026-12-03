<script setup>
// REDCap connection for a project (ADR-033): any REDCap instance. Everyone on the project
// sees the status; project Admins connect, map fields, sync and disconnect. The API token
// is sent once and never shown again.
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Modal } from 'bootstrap';
import { api, authHeaders } from '@/utils/api';

const props = defineProps({
  projectId: { type: String, default: '' },
  datasets: { type: Array, default: () => [] },
  canManage: { type: Boolean, default: false },
});
const emit = defineEmits(['synced']);

const connections = ref([]);
const canManageRedcap = ref(false);
const loading = ref(false);
const error = ref('');
const busy = ref('');
const message = ref('');

// Connect dialog
const connectEl = ref(null);
let connectModal = null;
const connectForm = reactive({ api_url: '', token: '' });
const connectError = ref('');

// Mapping dialog
const mapEl = ref(null);
let mapModal = null;
const mapConn = ref(null);
const dict = ref(null);
const mapError = ref('');
const mapLoading = ref(false);
const mapForm = reactive({
  dataset_id: '',
  wearable_id_field: '',
  start_field: '',
  end_field: '',
  arm_field: '',
  attributes: [],
  instruments: {}, // name -> { on, time_field, values: [] }
});

const base = computed(() => `/projects/${encodeURIComponent(props.projectId)}/redcap`);
const writableDatasets = computed(() => (props.datasets || [])
  .map((d) => ({ id: String(d.id || d.dataset_id || ''), name: d.name || d.id, read_only: !!d.read_only }))
  .filter((d) => d.id && !d.read_only));
const datasetName = (id) => (props.datasets || []).find((d) => String(d.id || d.dataset_id) === String(id))?.name || id;

const fields = computed(() => dict.value?.fields || []);
const usable = computed(() => fields.value.filter((f) => !f.identifier && f.name !== dict.value?.record_id_field));
const dateFields = computed(() => usable.value.filter((f) => f.kind === 'date' || f.kind === 'timestamp'));
const identifiers = computed(() => fields.value.filter((f) => f.identifier));
const instrumentFields = (name) => usable.value.filter((f) => f.instrument === name);
const instrumentDateFields = (name) => {
  const own = dateFields.value.filter((f) => f.instrument === name);
  return own.length ? own : dateFields.value;
};

function errText(err, fallback) {
  return err.response?.data?.error || err.message || fallback;
}

function when(v) {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function tableSummary(detail) {
  const t = detail?.tables || {};
  return Object.entries(t).map(([k, n]) => `${k}: ${n}`).join(' · ');
}

async function load() {
  if (!props.projectId) return;
  loading.value = true;
  error.value = '';
  try {
    const { data } = await api.get(base.value, authHeaders());
    connections.value = data.connections || [];
    canManageRedcap.value = !!data.can_manage;
  } catch (err) {
    error.value = errText(err, 'Could not load REDCap connections');
  } finally {
    loading.value = false;
  }
}

function openConnect() {
  Object.assign(connectForm, { api_url: '', token: '' });
  connectError.value = '';
  connectModal?.show();
}

async function connect() {
  busy.value = 'connect';
  connectError.value = '';
  try {
    const { data } = await api.post(base.value, { ...connectForm }, authHeaders());
    connectForm.token = '';
    connectModal?.hide();
    await load();
    message.value = `Connected to “${data.redcap_title || 'REDCap'}”. Next: map the fields to import.`;
    openMapping(data);
  } catch (err) {
    connectError.value = errText(err, 'Could not connect to REDCap');
  } finally {
    busy.value = '';
  }
}

async function openMapping(conn) {
  mapConn.value = conn;
  dict.value = null;
  mapError.value = '';
  mapLoading.value = true;
  const m = conn.mapping || {};
  Object.assign(mapForm, {
    dataset_id: conn.dataset_id || writableDatasets.value[0]?.id || '',
    wearable_id_field: m.wearable_id_field || '',
    start_field: m.start_field || '',
    end_field: m.end_field || '',
    arm_field: m.arm_field || '',
    attributes: [...(m.attributes || [])],
    instruments: {},
  });
  mapModal?.show();
  try {
    const { data } = await api.get(`${base.value}/${conn.id}/dictionary`, authHeaders());
    // Fill the per-instrument form state before rendering it (the template reads it).
    const dates = data.fields.filter((f) => !f.identifier && (f.kind === 'date' || f.kind === 'timestamp'));
    const instruments = {};
    for (const inst of data.instruments) {
      const saved = (m.instruments || []).find((i) => i.instrument === inst.name);
      const own = dates.filter((f) => f.instrument === inst.name);
      instruments[inst.name] = {
        on: !!saved,
        time_field: saved?.time_field || (own[0] || dates[0])?.name || '',
        values: saved ? [...saved.values] : [],
      };
    }
    mapForm.instruments = instruments;
    dict.value = data;
  } catch (err) {
    mapError.value = errText(err, 'Could not read the REDCap data dictionary');
  } finally {
    mapLoading.value = false;
  }
}

function mappingPayload() {
  return {
    wearable_id_field: mapForm.wearable_id_field || null,
    start_field: mapForm.start_field || null,
    end_field: mapForm.end_field || null,
    arm_field: mapForm.arm_field || null,
    attributes: mapForm.attributes,
    instruments: Object.entries(mapForm.instruments)
      .filter(([, v]) => v.on)
      .map(([instrument, v]) => ({ instrument, time_field: v.time_field, values: v.values })),
  };
}

async function saveMapping(andSync) {
  busy.value = 'map';
  mapError.value = '';
  try {
    await api.put(`${base.value}/${mapConn.value.id}/mapping`, { dataset_id: mapForm.dataset_id, mapping: mappingPayload() }, authHeaders());
    mapModal?.hide();
    await load();
    if (andSync) await sync(mapConn.value);
    else message.value = 'Mapping saved. Use Sync now to import.';
  } catch (err) {
    mapError.value = errText(err, 'Could not save the mapping');
  } finally {
    if (busy.value === 'map') busy.value = '';
  }
}

async function sync(conn) {
  busy.value = `sync:${conn.id}`;
  message.value = '';
  error.value = '';
  try {
    const { data } = await api.post(`${base.value}/${conn.id}/sync`, {}, authHeaders());
    const unlinked = data.unlinked ? ` ${data.unlinked} record(s) have no wearable id and were left out.` : '';
    message.value = `Imported ${data.records} record(s) into ${datasetName(conn.dataset_id)}.${unlinked}`;
    emit('synced', { datasetId: conn.dataset_id });
  } catch (err) {
    error.value = errText(err, 'REDCap sync failed');
  } finally {
    busy.value = '';
    await load();
  }
}

async function disconnect(conn) {
  if (!window.confirm(`Disconnect “${conn.redcap_title || conn.label}”? W4H forgets the token. Data already imported stays in the dataset.`)) return;
  busy.value = `del:${conn.id}`;
  try {
    await api.delete(`${base.value}/${conn.id}`, authHeaders());
    message.value = 'Disconnected.';
    await load();
  } catch (err) {
    error.value = errText(err, 'Could not disconnect');
  } finally {
    busy.value = '';
  }
}

watch(() => props.projectId, load);
onMounted(() => {
  load();
  if (connectEl.value) connectModal = new Modal(connectEl.value);
  if (mapEl.value) mapModal = new Modal(mapEl.value);
});
onBeforeUnmount(() => {
  connectModal?.dispose();
  mapModal?.dispose();
});
</script>

<template>
  <!-- Styled like a row of the Project datasets list: icon, title with status, one-line description, action. -->
  <div v-if="connections.length || canManage" class="card">
    <div class="redcap-row">
      <i class="bi bi-plug flex-shrink-0 redcap-row__icon" aria-hidden="true"></i>
      <div class="min-w-0 flex-grow-1">
        <div class="d-flex flex-wrap align-items-center gap-2">
          <span class="fw-semibold">REDCap</span>
          <span v-if="loading && !connections.length" class="small text-muted">Loading…</span>
          <span v-else-if="!connections.length" class="badge text-bg-secondary">Not connected</span>
          <span v-else class="badge text-bg-success">
            {{ connections.length }} {{ connections.length === 1 ? 'project' : 'projects' }} connected
          </span>
        </div>
        <div class="small text-muted mt-1">
          Bring subjects, enrollment dates, arms and dated instruments from your REDCap project into a dataset,
          next to the wearable data.
        </div>
      </div>
      <button v-if="canManageRedcap" type="button" class="btn btn-sm btn-outline-primary flex-shrink-0" @click="openConnect">
        Connect REDCap…
      </button>
    </div>

    <div v-if="error" class="alert alert-danger small py-2 mx-3" role="alert">{{ error }}</div>
    <div v-if="message" class="alert alert-success small py-2 mx-3" role="status">{{ message }}</div>

    <ul v-if="connections.length" class="list-group list-group-flush redcap-connections">
      <li v-for="c in connections" :key="c.id" class="list-group-item px-0">
        <div class="d-flex flex-wrap align-items-start justify-content-between gap-2">
          <div class="min-w-0">
            <div class="fw-semibold text-break">{{ c.redcap_title || c.label }}</div>
            <div class="small text-muted text-break">
              {{ c.redcap_host }} · REDCap project {{ c.redcap_project_id || '?' }}
              <span v-if="c.dataset_id"> · into {{ datasetName(c.dataset_id) }}</span>
            </div>
            <div class="small mt-1">
              <span v-if="!c.mapping" class="text-warning-emphasis">Fields not mapped yet.</span>
              <template v-else-if="c.last_sync_at">
                <span :class="c.last_sync_status === 'succeeded' ? 'text-success' : 'text-danger'">
                  Last sync {{ when(c.last_sync_at) }}: {{ c.last_sync_status }}
                </span>
                <span v-if="c.last_sync_status === 'succeeded'" class="text-muted"> · {{ tableSummary(c.last_sync_detail) }}</span>
                <span v-else class="text-muted"> · {{ c.last_sync_detail?.error }}</span>
              </template>
              <span v-else class="text-muted">Mapped, not synced yet.</span>
            </div>
          </div>
          <div v-if="canManageRedcap" class="d-flex flex-wrap gap-1 flex-shrink-0">
            <button type="button" class="btn btn-sm btn-outline-secondary" :disabled="!!busy" @click="openMapping(c)">Map fields…</button>
            <button type="button" class="btn btn-sm btn-primary" :disabled="!!busy || !c.mapping" @click="sync(c)">
              <span v-if="busy === `sync:${c.id}`" class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>
              Sync now
            </button>
            <button type="button" class="btn btn-sm btn-outline-danger" :disabled="!!busy" @click="disconnect(c)">Disconnect</button>
          </div>
        </div>
      </li>
    </ul>
  </div>

  <!-- Connect -->
  <div ref="connectEl" class="modal fade" tabindex="-1" aria-labelledby="redcap-connect-title" aria-hidden="true">
    <div class="modal-dialog">
      <form class="modal-content" @submit.prevent="connect">
        <div class="modal-header">
          <h5 id="redcap-connect-title" class="modal-title">Connect REDCap</h5>
          <button type="button" class="btn-close" aria-label="Close" data-bs-dismiss="modal"></button>
        </div>
        <div class="modal-body">
          <label class="form-label small mb-0" for="redcap-url">REDCap API address</label>
          <input id="redcap-url" v-model.trim="connectForm.api_url" class="form-control mb-1" placeholder="https://redcap.example.edu/api/" required>
          <p class="small text-muted">In REDCap: your project → <strong>API</strong> shows the address. Any REDCap instance works.</p>
          <label class="form-label small mb-0" for="redcap-token">Your API token for this project</label>
          <input id="redcap-token" v-model.trim="connectForm.token" type="password" class="form-control mb-1" autocomplete="off" required>
          <p class="small text-muted mb-0">
            REDCap gives each person a token per project, after a REDCap administrator approves it. W4H stores it
            encrypted and never shows it again. A token with export rights only is enough.
          </p>
          <div v-if="connectError" class="alert alert-danger small py-2 mt-2 mb-0" role="alert">{{ connectError }}</div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-sm btn-secondary" data-bs-dismiss="modal">Cancel</button>
          <button type="submit" class="btn btn-sm btn-primary" :disabled="busy === 'connect'">
            {{ busy === 'connect' ? 'Checking…' : 'Connect' }}
          </button>
        </div>
      </form>
    </div>
  </div>

  <!-- Map fields -->
  <div ref="mapEl" class="modal fade" tabindex="-1" aria-labelledby="redcap-map-title" aria-hidden="true">
    <div class="modal-dialog modal-lg modal-dialog-scrollable">
      <div class="modal-content">
        <div class="modal-header">
          <h5 id="redcap-map-title" class="modal-title">Choose what to import from REDCap</h5>
          <button type="button" class="btn-close" aria-label="Close" data-bs-dismiss="modal"></button>
        </div>
        <div class="modal-body">
          <div v-if="mapLoading" class="small text-muted">Reading the REDCap data dictionary…</div>
          <template v-else-if="dict">
            <label class="form-label small mb-0" for="redcap-dataset">Import into dataset</label>
            <select id="redcap-dataset" v-model="mapForm.dataset_id" class="form-select form-select-sm mb-3">
              <option v-for="d in writableDatasets" :key="d.id" :value="d.id">{{ d.name }}</option>
            </select>

            <h6 class="mb-1">Subjects</h6>
            <p class="small text-muted">
              One row per REDCap record. Each sync replaces the dataset's <code>subjects</code> table.
            </p>
            <div class="row g-2 mb-2">
              <div class="col-md-6">
                <label class="form-label small mb-0" for="redcap-wid">Wearable subject id</label>
                <select id="redcap-wid" v-model="mapForm.wearable_id_field" class="form-select form-select-sm">
                  <option value="">Same as REDCap {{ dict.record_id_field }}</option>
                  <option v-for="f in usable" :key="f.name" :value="f.name">{{ f.label || f.name }} ({{ f.name }})</option>
                </select>
                <div class="form-text">The field holding the id your wearable files use, such as a Fitbit user id.</div>
              </div>
              <div class="col-md-6">
                <label class="form-label small mb-0" for="redcap-arm">Arm or group</label>
                <select id="redcap-arm" v-model="mapForm.arm_field" class="form-select form-select-sm">
                  <option value="">None</option>
                  <option v-for="f in usable" :key="f.name" :value="f.name">{{ f.label || f.name }} ({{ f.name }})</option>
                </select>
              </div>
              <div class="col-md-6">
                <label class="form-label small mb-0" for="redcap-start">Enrollment start</label>
                <select id="redcap-start" v-model="mapForm.start_field" class="form-select form-select-sm">
                  <option value="">None</option>
                  <option v-for="f in dateFields" :key="f.name" :value="f.name">{{ f.label || f.name }} ({{ f.name }})</option>
                </select>
              </div>
              <div class="col-md-6">
                <label class="form-label small mb-0" for="redcap-end">Enrollment end</label>
                <select id="redcap-end" v-model="mapForm.end_field" class="form-select form-select-sm">
                  <option value="">None</option>
                  <option v-for="f in dateFields" :key="f.name" :value="f.name">{{ f.label || f.name }} ({{ f.name }})</option>
                </select>
              </div>
            </div>
            <fieldset class="mb-3">
              <legend class="form-label small mb-1">Other subject fields (age, sex, BMI…)</legend>
              <div class="redcap-field-grid">
                <div v-for="f in usable" :key="f.name" class="form-check">
                  <input :id="`attr-${f.name}`" v-model="mapForm.attributes" class="form-check-input" type="checkbox" :value="f.name">
                  <label class="form-check-label small text-break" :for="`attr-${f.name}`">{{ f.label || f.name }} <span class="text-muted">({{ f.name }})</span></label>
                </div>
              </div>
            </fieldset>

            <h6 class="mb-1">Dated instruments</h6>
            <p class="small text-muted">Each becomes a signal on the subjects' timeline, such as questionnaire scores by date.</p>
            <div v-for="inst in dict.instruments" :key="inst.name" class="border rounded p-2 mb-2">
              <div class="form-check">
                <input :id="`inst-${inst.name}`" v-model="mapForm.instruments[inst.name].on" class="form-check-input" type="checkbox">
                <label class="form-check-label fw-semibold" :for="`inst-${inst.name}`">{{ inst.name }}</label>
              </div>
              <div v-if="mapForm.instruments[inst.name]?.on" class="ms-4 mt-1">
                <label class="form-label small mb-0" :for="`inst-time-${inst.name}`">Date of each entry</label>
                <select :id="`inst-time-${inst.name}`" v-model="mapForm.instruments[inst.name].time_field" class="form-select form-select-sm mb-2">
                  <option v-for="f in instrumentDateFields(inst.name)" :key="f.name" :value="f.name">{{ f.label || f.name }} ({{ f.name }})</option>
                </select>
                <div class="redcap-field-grid">
                  <div v-for="f in instrumentFields(inst.name)" :key="f.name" class="form-check">
                    <input :id="`val-${inst.name}-${f.name}`" v-model="mapForm.instruments[inst.name].values" class="form-check-input" type="checkbox" :value="f.name">
                    <label class="form-check-label small text-break" :for="`val-${inst.name}-${f.name}`">{{ f.label || f.name }}</label>
                  </div>
                </div>
              </div>
            </div>

            <p v-if="identifiers.length" class="small text-muted mb-0">
              <i class="bi bi-shield-lock me-1" aria-hidden="true"></i>
              Never imported, because REDCap marks them as identifiers: {{ identifiers.map((f) => f.name).join(', ') }}.
            </p>
          </template>
          <div v-if="mapError" class="alert alert-danger small py-2 mt-2 mb-0" role="alert">{{ mapError }}</div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-sm btn-secondary" data-bs-dismiss="modal">Cancel</button>
          <button type="button" class="btn btn-sm btn-outline-primary" :disabled="!dict || !!busy" @click="saveMapping(false)">Save</button>
          <button type="button" class="btn btn-sm btn-primary" :disabled="!dict || !!busy" @click="saveMapping(true)">Save and sync now</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.redcap-field-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
  gap: 0 1rem;
}

.redcap-row {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.85rem 1rem;
}

.redcap-row__icon {
  margin-top: 0.15rem;
  color: var(--bs-secondary-color);
}

/* Connections line up under the title, past the icon. */
.redcap-connections {
  padding: 0 1rem 0.5rem 2.75rem;
}
</style>
