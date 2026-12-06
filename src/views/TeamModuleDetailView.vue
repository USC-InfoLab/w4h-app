<template>
  <main role="main" class="container-fluid">
    <p class="mb-3">
      <router-link :to="{ name: 'contributions' }">← Contributions</router-link>
    </p>

    <div v-if="errorMessage" class="alert alert-danger">{{ errorMessage }}</div>
    <div v-if="loading" class="text-center mt-5">
      <div class="spinner-border text-primary" role="status"></div>
    </div>

    <template v-else-if="row">
      <h5 class="mb-1">{{ row.title || row.slug }}</h5>
      <div class="small text-muted mb-2">
        {{ row.slug }}
        <span class="badge text-bg-secondary ms-1">{{ row.status }}</span>
        <span class="badge text-bg-secondary ms-1">{{ row.kind || 'sql' }}</span>
      </div>
      <p>{{ row.summary || 'Team contribution draft. Not in the public catalog.' }}</p>

      <p class="small text-muted">
        Private to this team.
        <template v-if="isSql">Preview runs the bound SELECT. Writing a derived signal needs a team Admin.</template>
        <template v-else>Download the zip and work locally. W4H does not run this contribution.</template>
        Publishing to Contributions still needs a GitHub repo and a Super admin.
      </p>

      <h6>Files</h6>
      <ul>
        <li v-for="f in row.files || []" :key="f.path">
          <code>{{ f.path }}</code>
          <span class="text-muted"> · {{ f.bytes }} bytes</span>
        </li>
      </ul>

      <div class="d-flex flex-wrap gap-2 mb-4">
        <button type="button" class="btn btn-outline-primary" @click="downloadZip">
          <i class="bi bi-download me-1"></i>Download zip
        </button>
        <button
          v-if="isAdmin && row.status !== 'ready'"
          type="button"
          class="btn btn-outline-primary"
          :disabled="busy"
          @click="setStatus('ready')"
        >Mark ready</button>
        <button
          v-if="isAdmin && row.status !== 'submitted'"
          type="button"
          class="btn btn-outline-primary"
          :disabled="busy"
          @click="setStatus('submitted')"
        >Ready for catalog</button>
        <button
          v-if="isAdmin"
          type="button"
          class="btn btn-outline-danger"
          :disabled="busy"
          @click="remove"
        >Delete</button>
      </div>

      <template v-if="isSql">
      <h6>Try on a dataset</h6>
      <div class="d-flex flex-wrap gap-2 align-items-end mb-2">
        <div>
          <label class="form-label small mb-1" for="team-mod-ds">Dataset id</label>
          <input id="team-mod-ds" v-model="datasetId" class="form-control form-control-sm" placeholder="uuid">
        </div>
        <button type="button" class="btn btn-primary btn-sm" :disabled="busy || !datasetId.trim()" @click="preview">
          Preview
        </button>
        <button
          v-if="isAdmin"
          type="button"
          class="btn btn-outline-primary btn-sm"
          :disabled="busy || !datasetId.trim()"
          @click="materialize"
        >Write derived signal</button>
      </div>
      <div v-if="sqlError" class="text-danger small">{{ sqlError }}</div>
      <div v-if="sqlNote" class="text-success small">{{ sqlNote }}</div>
      <div v-if="previewRows.length" class="table-responsive small">
        <table class="table table-sm">
          <thead>
            <tr>
              <th v-for="c in previewCols" :key="c">{{ c }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in previewRows" :key="i">
              <td v-for="c in previewCols" :key="c">{{ r[c] }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      </template>
    </template>
  </main>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, authHeaders } from '@/utils/api';
import { useTeamContext } from '@/composables/useTeamContext';

const props = defineProps({
  slug: { type: String, required: true },
});

const router = useRouter();
const { activeTeamId, isActiveTeamAdmin } = useTeamContext();
const isAdmin = computed(() => isActiveTeamAdmin.value);
const isSql = computed(() => (row.value?.kind || 'sql') === 'sql');

const row = ref(null);
const loading = ref(false);
const errorMessage = ref('');
const busy = ref(false);
const datasetId = ref('');
const sqlError = ref('');
const sqlNote = ref('');
const previewCols = ref([]);
const previewRows = ref([]);

async function load() {
  loading.value = true;
  errorMessage.value = '';
  row.value = null;
  if (!activeTeamId.value) {
    errorMessage.value = 'Pick a team first.';
    loading.value = false;
    return;
  }
  try {
    const res = await api.get(`/teams/${activeTeamId.value}/modules/${encodeURIComponent(props.slug)}`, authHeaders());
    row.value = res.data;
  } catch (e) {
    errorMessage.value = e.response?.data?.error || e.message || 'Module not found.';
  } finally {
    loading.value = false;
  }
}

async function downloadZip() {
  const res = await api.get(
    `/teams/${activeTeamId.value}/modules/${encodeURIComponent(props.slug)}/zip`,
    { ...authHeaders(), responseType: 'blob' }
  );
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${props.slug}.zip`;
  a.click();
  URL.revokeObjectURL(url);
}

async function setStatus(status) {
  busy.value = true;
  try {
    const res = await api.patch(
      `/teams/${activeTeamId.value}/modules/${encodeURIComponent(props.slug)}`,
      { status },
      authHeaders()
    );
    row.value = res.data;
  } catch (e) {
    errorMessage.value = e.response?.data?.error || e.message;
  } finally {
    busy.value = false;
  }
}

async function remove() {
  if (!window.confirm(`Delete ${props.slug} from the team?`)) return;
  busy.value = true;
  try {
    await api.delete(`/teams/${activeTeamId.value}/modules/${encodeURIComponent(props.slug)}`, authHeaders());
    router.push({ name: 'contributions' });
  } catch (e) {
    errorMessage.value = e.response?.data?.error || e.message;
    busy.value = false;
  }
}

async function runSql(writeBack) {
  sqlError.value = '';
  sqlNote.value = '';
  previewRows.value = [];
  previewCols.value = [];
  busy.value = true;
  try {
    const res = await api.post(
      `/teams/${activeTeamId.value}/modules/${encodeURIComponent(props.slug)}/sql`,
      { dataset_id: datasetId.value.trim(), write_back: writeBack },
      authHeaders()
    );
    if (writeBack) {
      sqlNote.value = `Wrote ${res.data.inserted || 0} rows as ${res.data.signal}.`;
    } else {
      previewCols.value = res.data.columns || [];
      previewRows.value = res.data.rows || [];
      sqlNote.value = `${res.data.row_count || 0} preview rows.`;
    }
  } catch (e) {
    sqlError.value = e.response?.data?.error || e.message;
  } finally {
    busy.value = false;
  }
}

function preview() { return runSql(false); }
function materialize() { return runSql(true); }

onMounted(load);
watch(() => [props.slug, activeTeamId.value], load);
</script>
