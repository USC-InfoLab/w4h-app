<template>
  <!-- Where each signal comes from (ADR-035): producer, measure, review status, visibility.
       Saved query results are this project's own until validated and shared with the dataset. -->
  <details class="signal-provenance small mt-2" @toggle="onToggle">
    <summary class="text-muted">
      <i class="bi bi-diagram-2 me-1" aria-hidden="true"></i>Where these signals come from
    </summary>
    <div v-if="loading" class="text-muted mt-2">
      <span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Loading…
    </div>
    <div v-else-if="error" class="text-danger mt-2" role="alert">{{ error }}</div>
    <ul v-else class="list-unstyled mb-0 mt-2">
      <li v-for="s in signals" :key="s.name" class="signal-provenance__row">
        <div class="d-flex flex-wrap align-items-center gap-2">
          <code class="text-body">{{ s.name }}</code>
          <span class="badge rounded-pill fw-normal" :class="statusClass(s.p)">{{ statusLabel(s.p) }}</span>
          <span v-if="s.p.visibility === 'project'" class="badge rounded-pill text-bg-light border fw-normal">
            <i class="bi bi-lock me-1" aria-hidden="true"></i>This project only
          </span>
          <span v-if="s.p.measure_label || s.p.measure" class="text-muted">· {{ s.p.measure_label || s.p.measure }}</span>
        </div>
        <div class="text-muted">
          {{ producerLabel(s.p) }}
          <template v-if="s.p.imported_at"> · {{ formatWhen(s.p.imported_at) }}</template>
        </div>
        <div v-if="s.p.validation_note" class="text-muted fst-italic">Validated: {{ s.p.validation_note }}</div>

        <!-- Actions only for this project's saved query results. -->
        <div v-if="isOwnQuery(s.p)" class="d-flex flex-wrap align-items-center gap-2 mt-1">
          <label class="visually-hidden" :for="`measure-${uid}-${s.name}`">Measure</label>
          <select
            :id="`measure-${uid}-${s.name}`"
            class="form-select form-select-sm w-auto"
            :value="s.p.measure || ''"
            :disabled="busy[s.name]"
            @change="setMeasure(s, $event.target.value)"
          >
            <option value="">No measure</option>
            <option v-for="m in measures" :key="m.key" :value="m.key">{{ m.label }}</option>
          </select>
          <button
            v-if="s.p.review_status === 'unreviewed' && validating !== s.name"
            type="button"
            class="btn btn-outline-secondary btn-sm"
            :disabled="busy[s.name]"
            @click="startValidate(s)"
          >Validate…</button>
          <button
            v-if="s.p.review_status === 'validated' && s.p.visibility === 'project'"
            type="button"
            class="btn btn-outline-primary btn-sm"
            :disabled="busy[s.name]"
            @click="setVisibility(s, 'dataset')"
          >Share with the dataset</button>
          <button
            v-if="s.p.visibility === 'dataset'"
            type="button"
            class="btn btn-outline-secondary btn-sm"
            :disabled="busy[s.name]"
            @click="setVisibility(s, 'project')"
          >Make project-only</button>
        </div>
        <form v-if="validating === s.name" class="mt-1" @submit.prevent="validate(s)">
          <label class="form-label mb-0" :for="`note-${uid}-${s.name}`">How did you check it?</label>
          <textarea
            :id="`note-${uid}-${s.name}`"
            v-model="note"
            class="form-control form-control-sm"
            rows="2"
            placeholder="Compared 5 subjects with the METs contribution; within 2%."
          ></textarea>
          <div class="d-flex gap-2 mt-1">
            <button type="submit" class="btn btn-primary btn-sm" :disabled="busy[s.name] || note.trim().length < 3">Mark validated</button>
            <button type="button" class="btn btn-link btn-sm" @click="validating = ''">Cancel</button>
          </div>
        </form>
        <div v-if="rowError[s.name]" class="text-danger" role="alert">{{ rowError[s.name] }}</div>
        <div v-if="s.alt" class="text-warning-emphasis">
          <i class="bi bi-exclamation-triangle me-1" aria-hidden="true"></i>
          A reviewed method computes {{ s.p.measure_label || s.p.measure }}: {{ s.alt }}.
        </div>
      </li>
      <li v-if="!signals.length" class="text-muted">No signals yet.</li>
    </ul>
  </details>
</template>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { api, authHeaders } from '@/utils/api';

const props = defineProps({
  projectId: { type: String, required: true },
  datasetId: { type: String, required: true },
});
const emit = defineEmits(['changed']);

const uid = Math.random().toString(36).slice(2, 8);
const opened = ref(false);
const loading = ref(false);
const error = ref('');
const raw = ref([]);
const measures = ref([]);
const busy = reactive({});
const rowError = reactive({});
const validating = ref('');
const note = ref('');

const measureByKey = computed(() => new Map(measures.value.map((m) => [m.key, m])));

const signals = computed(() => raw.value.map((s) => {
  const p = s.provenance || { kind: 'import', review_status: 'source', visibility: 'dataset', producer: {} };
  const m = p.measure ? measureByKey.value.get(p.measure) : null;
  const alt = p.kind === 'query' && m?.contributions?.length ? m.contributions.join(', ') : '';
  return { name: s.name, p, alt };
}));

function isOwnQuery(p) {
  return p.kind === 'query' && p.project_id === props.projectId;
}

function formatWhen(iso) {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function producerLabel(p) {
  const by = p.producer || {};
  if (p.kind === 'contribution') return `Computed by ${by.slug || 'a catalog method'}${by.version ? ` ${by.version}` : ''}`;
  if (p.kind === 'redcap') return 'Imported from REDCap';
  if (p.kind === 'query') {
    const who = p.generated_by === 'ai' ? 'AI-drafted query' : 'Saved query';
    const where = p.project_id === props.projectId ? 'in this project' : `in ${p.project_name || 'another project'}`;
    return `${who} ${where}${p.sources?.length ? ` · from ${p.sources.map((x) => String(x).split('.').pop()).join(', ')}` : ''}`;
  }
  const data = { fixtures: 'fixtures', sample: 'sample package', files: 'files' }[by.from];
  if (by.slug) {
    return `Imported with ${by.slug}${by.version ? ` ${by.version}` : ''}${data ? ` from ${data}` : ''}`;
  }
  return `Imported${by.source_name ? ` · ${by.source_name}` : ''}`;
}

function statusLabel(p) {
  return { source: 'Imported', unreviewed: 'Unreviewed', validated: 'Validated', reviewed: 'Reviewed method' }[p.review_status] || p.review_status;
}

function statusClass(p) {
  return {
    source: 'text-bg-light border',
    unreviewed: 'text-bg-warning',
    validated: 'text-bg-info',
    reviewed: 'text-bg-success',
  }[p.review_status] || 'text-bg-light border';
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const h = authHeaders();
    const [sig, meas] = await Promise.all([
      api.get(`/datasets/${encodeURIComponent(props.datasetId)}/signals`, { ...h, params: { project_id: props.projectId } }),
      measures.value.length ? Promise.resolve(null) : api.get('/contributions/measures', h),
    ]);
    raw.value = sig.data?.signals || [];
    if (meas) measures.value = meas.data?.measures || [];
  } catch (e) {
    error.value = e.response?.data?.error || e.message || 'Could not load signals.';
  } finally {
    loading.value = false;
  }
}

function onToggle(ev) {
  opened.value = ev.target.open;
  if (opened.value) load();
}

function replaceProvenance(name, provenance) {
  raw.value = raw.value.map((s) => (s.name === name ? { ...s, provenance } : s));
}

async function post(s, path, body) {
  busy[s.name] = true;
  rowError[s.name] = '';
  try {
    const res = await api.post(
      `/projects/${props.projectId}/datasets/${encodeURIComponent(props.datasetId)}/signals/${encodeURIComponent(s.name)}/${path}`,
      body,
      authHeaders()
    );
    replaceProvenance(s.name, res.data?.provenance);
    emit('changed', { signal: s.name, provenance: res.data?.provenance });
    return true;
  } catch (e) {
    rowError[s.name] = e.response?.data?.error || e.message || 'That did not work.';
    return false;
  } finally {
    busy[s.name] = false;
  }
}

function startValidate(s) {
  validating.value = s.name;
  note.value = '';
}

async function validate(s) {
  if (await post(s, 'validate', { note: note.value })) validating.value = '';
}

const setVisibility = (s, visibility) => post(s, 'visibility', { visibility });
const setMeasure = (s, measure) => post(s, 'measure', { measure: measure || null });

watch(() => [props.projectId, props.datasetId], () => {
  raw.value = [];
  if (opened.value) load();
});
</script>

<style scoped>
.signal-provenance summary {
  cursor: pointer;
}
.signal-provenance__row {
  padding: 0.35rem 0;
  border-top: 1px solid var(--bs-border-color-translucent);
}
.signal-provenance__row:first-child {
  border-top: 0;
}
</style>
