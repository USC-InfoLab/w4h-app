<template>
  <!-- Ask in SQL (ADR-034 §5): runs as the project's read-only database role. -->
  <div :class="embedded ? '' : 'card p-3'">
    <div v-if="!embedded" class="d-flex flex-wrap align-items-center gap-2 mb-2">
      <h6 class="mb-0">Ask in SQL</h6>
      <span class="small text-muted">Read-only · this project's datasets only · 15 s · 1,000 rows shown</span>
    </div>
    <p v-else class="small text-muted mb-2">Read-only · this project's datasets only · 15 s · 1,000 rows shown</p>

    <div v-if="!loaded" class="small text-muted">No tables yet. An Admin imports them on the dataset page.</div>
    <template v-else>
      <details class="small mb-2">
        <summary class="text-muted">Tables in this dataset ({{ signals.length }})</summary>
        <ul class="list-unstyled mb-0 mt-1 ask-sql-tables">
          <li v-for="s in signals" :key="s.name">
            <button type="button" class="btn btn-link btn-sm p-0 font-monospace" @click="insertTable(s)">{{ s.physical_table }}</button>
            <span v-if="s.provenance?.kind === 'query'" class="badge rounded-pill text-bg-light border ms-1">{{ s.provenance.visibility === 'project' ? 'this project' : 'saved query' }}</span>
            <span v-else-if="s.provenance?.kind === 'contribution'" class="badge rounded-pill text-bg-light border ms-1">reviewed method</span>
            <span class="text-muted ms-1">{{ (s.columns || []).map(colName).join(', ') }}</span>
          </li>
        </ul>
      </details>

      <label class="visually-hidden" :for="`ask-sql-${uid}`">SQL</label>
      <textarea
        :id="`ask-sql-${uid}`"
        ref="editor"
        v-model="sql"
        class="form-control form-control-sm font-monospace"
        rows="5"
        spellcheck="false"
        placeholder="select id, date_trunc('day', ts) as day, avg(heart_rate) as hr from fitbit_heart_rate group by 1, 2"
        @keydown.ctrl.enter.prevent="run"
        @keydown.meta.enter.prevent="run"
      ></textarea>
      <div class="d-flex align-items-center gap-2 mt-2">
        <button type="button" class="btn btn-sm btn-primary" :disabled="busy || !sql.trim()" @click="run">
          <span v-if="busy" class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>
          Run
        </button>
        <span class="small text-muted">Ctrl+Enter</span>
      </div>
      <div v-if="error" class="alert alert-danger small py-2 mt-2 mb-0" role="alert">{{ error }}</div>

      <template v-if="result">
        <ChatAgentTurn class="mt-2" :artifacts="[tableArtifact]" />

        <details class="small" :open="saveOpen" @toggle="saveOpen = $event.target.open">
          <summary class="text-muted">Save as a derived signal…</summary>
          <div class="row g-2 mt-1">
            <div class="col-sm-6">
              <label class="form-label mb-0" :for="`sig-name-${uid}`">Name</label>
              <div class="input-group input-group-sm">
                <span class="input-group-text">derived_</span>
                <input :id="`sig-name-${uid}`" v-model="save.name" class="form-control" placeholder="mets_by_hour" />
              </div>
            </div>
            <div class="col-sm-3">
              <label class="form-label mb-0" :for="`sig-subj-${uid}`">Subject</label>
              <select :id="`sig-subj-${uid}`" v-model="save.subject" class="form-select form-select-sm">
                <option v-for="c in result.columns" :key="c.name" :value="c.name">{{ c.name }}</option>
              </select>
            </div>
            <div class="col-sm-3">
              <label class="form-label mb-0" :for="`sig-time-${uid}`">Time</label>
              <select :id="`sig-time-${uid}`" v-model="save.time" class="form-select form-select-sm">
                <option value="">(none)</option>
                <option v-for="c in result.columns" :key="c.name" :value="c.name">{{ c.name }}</option>
              </select>
            </div>
            <div class="col-sm-6">
              <label class="form-label mb-0" :for="`sig-measure-${uid}`">Measure (optional)</label>
              <select :id="`sig-measure-${uid}`" v-model="save.measure" class="form-select form-select-sm">
                <option value="">None</option>
                <option v-for="m in measures" :key="m.key" :value="m.key">{{ m.label }}</option>
              </select>
            </div>
            <div v-if="measureAlternative" class="col-sm-6 align-self-end text-warning-emphasis">
              <i class="bi bi-exclamation-triangle me-1" aria-hidden="true"></i>Reviewed method: {{ measureAlternative }}
            </div>
            <fieldset class="col-12">
              <legend class="form-label mb-0 fs-6">Values</legend>
              <div class="d-flex flex-wrap gap-3">
                <div v-for="c in valueCandidates" :key="c.name" class="form-check">
                  <input :id="`sig-v-${uid}-${c.name}`" v-model="save.values" class="form-check-input" type="checkbox" :value="c.name" />
                  <label class="form-check-label" :for="`sig-v-${uid}-${c.name}`">{{ c.name }}</label>
                </div>
              </div>
            </fieldset>
            <div class="col-12 d-flex align-items-center gap-2">
              <button type="button" class="btn btn-sm btn-outline-primary" :disabled="saving || !canSave" @click="saveSignal">
                <span v-if="saving" class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>
                Save signal
              </button>
              <span class="text-muted">Re-runs the query on all rows (up to 1,000,000). Imported data is never changed.</span>
            </div>
            <div v-if="saved" class="col-12 text-success" role="status">
              Saved {{ saved.rows.toLocaleString() }} rows as <code>{{ saved.signal }}</code>{{ saved.replaced ? ' (replaced the earlier version)' : '' }}.
              Only this project sees it until it is validated and shared (Project datasets → Where these signals come from).
            </div>
            <div v-if="saveError" class="col-12 text-danger" role="alert">{{ saveError }}</div>
          </div>
        </details>
      </template>
    </template>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { api, authHeaders } from '@/utils/api';
import ChatAgentTurn from '@/components/ChatAgentTurn.vue';

const props = defineProps({
  projectId: { type: String, required: true },
  datasetId: { type: String, default: '' },
  loaded: { type: Boolean, default: false },
  embedded: { type: Boolean, default: false },
});
const emit = defineEmits(['saved']);

const uid = Math.random().toString(36).slice(2, 8);
const sql = ref('');
const busy = ref(false);
const error = ref('');
const result = ref(null);
const signals = ref([]);
const editor = ref(null);
const saveOpen = ref(false);
const save = reactive({ name: '', subject: '', time: '', values: [], measure: '' });
const saving = ref(false);
const saved = ref(null);
const saveError = ref('');
const measures = ref([]);

const colName = (c) => (typeof c === 'string' ? c : c?.name);
const tableArtifact = computed(() => ({ kind: 'table', ...result.value, purpose: 'Result' }));
const valueCandidates = computed(() => (result.value?.columns || [])
  .filter((c) => c.name !== save.subject && c.name !== save.time));
const measureAlternative = computed(() => {
  const m = measures.value.find((x) => x.key === save.measure);
  return m?.contributions?.length ? m.contributions.join(', ') : '';
});
const canSave = computed(() => !!(save.name.trim() && save.subject && save.values.length));

async function loadSignals() {
  signals.value = [];
  if (!props.datasetId || !props.loaded) return;
  try {
    const h = authHeaders();
    const [res, meas] = await Promise.all([
      api.get(`/datasets/${props.datasetId}/signals`, { ...h, params: { project_id: props.projectId } }),
      measures.value.length ? null : api.get('/contributions/measures', h).catch(() => null),
    ]);
    signals.value = res.data?.signals || [];
    if (meas) measures.value = meas.data?.measures || [];
  } catch {
    signals.value = [];
  }
}

function insertTable(s) {
  const el = editor.value;
  const name = s.physical_table;
  if (!el) {
    sql.value += name;
    return;
  }
  const at = el.selectionStart ?? sql.value.length;
  sql.value = `${sql.value.slice(0, at)}${name}${sql.value.slice(el.selectionEnd ?? at)}`;
  el.focus();
}

function guessRoles(columns) {
  const names = columns.map((c) => c.name);
  const subject = names.find((n) => /^(id|subject|subject_id|participant|participant_id|record_id)$/i.test(n)) || names[0] || '';
  const timeCol = columns.find((c) => c.name !== subject && /timestamp|date/.test(c.type || ''));
  save.subject = subject;
  save.time = timeCol?.name || '';
  save.values = columns
    .filter((c) => c.name !== subject && c.name !== save.time && /int|double|numeric/.test(c.type || ''))
    .map((c) => c.name);
}

async function run() {
  if (!sql.value.trim() || busy.value) return;
  busy.value = true;
  error.value = '';
  saved.value = null;
  saveError.value = '';
  try {
    const res = await api.post(`/projects/${props.projectId}/queries`, {
      dataset_id: props.datasetId,
      sql: sql.value,
    }, authHeaders());
    result.value = res.data;
    guessRoles(res.data.columns || []);
  } catch (e) {
    result.value = null;
    error.value = e.response?.data?.error || e.message || 'The query failed.';
  } finally {
    busy.value = false;
  }
}

async function saveSignal() {
  if (!result.value?.query_id) return;
  saving.value = true;
  saveError.value = '';
  saved.value = null;
  try {
    const res = await api.post(`/projects/${props.projectId}/queries/${result.value.query_id}/save-signal`, {
      name: save.name.trim().replace(/^derived_/, ''),
      subject_column: save.subject,
      time_column: save.time || null,
      value_columns: save.values,
      measure: save.measure || null,
    }, authHeaders());
    saved.value = res.data;
    emit('saved', res.data);
    loadSignals();
  } catch (e) {
    saveError.value = e.response?.data?.error || e.message || 'Could not save the signal.';
  } finally {
    saving.value = false;
  }
}

watch(() => [props.datasetId, props.loaded], () => {
  result.value = null;
  error.value = '';
  loadSignals();
}, { immediate: true });
</script>

<style scoped>
.ask-sql-tables {
  max-height: 10rem;
  overflow: auto;
}
</style>
