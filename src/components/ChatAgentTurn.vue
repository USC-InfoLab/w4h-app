<template>
  <div class="agent-turn small">
    <details v-if="steps.length" class="agent-steps mb-2" :open="live">
      <summary class="text-muted">
        <i class="bi bi-tools me-1" aria-hidden="true"></i>{{ stepsLabel }}
      </summary>
      <ol class="agent-step-list mb-0">
        <li v-for="s in steps" :key="s.id" :class="{ 'text-danger': s.ok === false }">
          <span v-if="s.pending" class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>
          <i v-else :class="s.ok === false ? 'bi bi-x-circle' : 'bi bi-check2'" class="me-1" aria-hidden="true"></i>
          {{ s.summary || TOOL_LABELS[s.name] || s.name }}
        </li>
      </ol>
    </details>

    <div v-for="(a, ai) in artifacts" :key="a.step_id || ai" class="agent-artifact mb-2">
      <!-- Query result: values stay on this screen; the AI only saw a summary. -->
      <div v-if="a.kind === 'table'" class="agent-card">
        <div class="d-flex align-items-center gap-2 mb-1">
          <i class="bi bi-table" aria-hidden="true"></i>
          <span class="fw-semibold text-truncate">{{ a.purpose || 'Query result' }}</span>
          <span class="text-muted ms-auto text-nowrap">
            {{ a.rows.length.toLocaleString() }}{{ a.truncated ? '+' : '' }} rows · {{ a.duration_ms }} ms
          </span>
          <div v-if="a.chart" class="btn-group btn-group-sm" role="group" aria-label="Show as">
            <button type="button" class="btn btn-outline-secondary" :class="{ active: !asTable[ai] }" :aria-pressed="!asTable[ai]" @click="asTable[ai] = false">Chart</button>
            <button type="button" class="btn btn-outline-secondary" :class="{ active: asTable[ai] }" :aria-pressed="!!asTable[ai]" @click="asTable[ai] = true">Table</button>
          </div>
        </div>
        <ChatChart v-if="a.chart && !asTable[ai]" :artifact="a" />
        <div v-else class="agent-table-wrap">
          <table class="table table-sm table-striped mb-0">
            <thead>
              <tr><th v-for="c in a.columns" :key="c.name" scope="col">{{ c.name }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="(row, ri) in shownRows(a, ai)" :key="ri">
                <td v-for="c in a.columns" :key="c.name">{{ cell(row[c.name]) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="d-flex flex-wrap align-items-center gap-2 mt-1">
          <button
            v-if="a.rows.length > PREVIEW_ROWS && !expanded[ai]"
            type="button"
            class="btn btn-link btn-sm p-0"
            @click="expanded[ai] = true"
          >Show all {{ a.rows.length.toLocaleString() }} rows</button>
          <button type="button" class="btn btn-link btn-sm p-0" @click="downloadCsv(a)">
            <i class="bi bi-download me-1" aria-hidden="true"></i>CSV
          </button>
          <details class="agent-sql">
            <summary class="text-muted">SQL</summary>
            <pre class="mb-0">{{ a.sql }}</pre>
          </details>
        </div>
        <div v-if="a.truncated" class="text-muted mt-1">
          Showing the first {{ a.rows.length.toLocaleString() }} rows. Saving as a signal uses all of them.
        </div>
      </div>

      <!-- Action the AI proposed: nothing happens until the user confirms here. -->
      <div v-else-if="a.kind === 'proposal'" class="agent-card agent-card--proposal">
        <div class="fw-semibold mb-1">
          <i class="bi bi-hand-index-thumb me-1" aria-hidden="true"></i>{{ a.title }}
        </div>
        <template v-if="a.action === 'save_signal'">
          <div class="text-muted mb-1">
            Saved as <code>derived_{{ stripDerived(a.name) }}</code> in this dataset, with the query recorded.
            Imported data is never changed.
          </div>
          <div v-if="a.measure" class="text-muted mb-1">Measure: {{ a.measure }}</div>
          <div v-if="a.reviewed_alternative" class="alert alert-warning py-1 px-2 mb-1">
            <i class="bi bi-exclamation-triangle me-1" aria-hidden="true"></i>
            A reviewed method already computes this<template v-if="a.reviewed_alternative.signals?.length">
              (in this dataset as <code>{{ a.reviewed_alternative.signals.map((x) => x.signal).join(', ') }}</code>)</template><template v-else-if="a.reviewed_alternative.contributions?.length">:
              {{ a.reviewed_alternative.contributions.map((c) => c.title).join(', ') }}</template>.
            Prefer it for results you will publish.
          </div>
          <div class="text-muted mb-1">
            Subject <code>{{ a.subject_column }}</code><template v-if="a.time_column"> · time <code>{{ a.time_column }}</code></template>
            · values <code>{{ (a.value_columns || []).join(', ') }}</code>
          </div>
        </template>
        <div v-else-if="a.action === 'save_page'" class="agent-page-preview text-muted mb-1">{{ a.markdown }}</div>
        <div v-else-if="a.action === 'run_analysis'" class="text-muted mb-1">
          Runs as you. It may add a derived signal to the dataset.
        </div>
        <div v-else-if="a.action === 'save_team_module'" class="text-muted mb-1">
          Copies this chat’s files onto the team
          <template v-if="a.module_kind"> ({{ a.module_kind }})</template>.
          Not listed in Contributions yet. Next: zip → GitHub → send the URL to Super admin.
        </div>

        <div v-if="state[ai]?.done" class="text-success" role="status">
          <i class="bi bi-check-circle me-1" aria-hidden="true"></i>{{ state[ai].done }}
          <RouterLink v-if="state[ai].to" :to="state[ai].to" class="ms-1">Open</RouterLink>
          <RouterLink v-if="state[ai].nextDocs" :to="state[ai].nextDocs" class="ms-1">How to list it in Contributions</RouterLink>
        </div>
        <div v-else-if="state[ai]?.dismissed" class="text-muted">Dismissed.</div>
        <div v-else class="d-flex align-items-center gap-2">
          <button
            type="button"
            class="btn btn-primary btn-sm"
            :disabled="state[ai]?.busy || readOnly"
            @click="confirm(a, ai)"
          >
            <span v-if="state[ai]?.busy" class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>
            Confirm
          </button>
          <button
            type="button"
            class="btn btn-outline-secondary btn-sm"
            :disabled="state[ai]?.busy"
            @click="state[ai] = { dismissed: true }"
          >Dismiss</button>
        </div>
        <div v-if="state[ai]?.error" class="text-danger mt-1" role="alert">{{ state[ai].error }}</div>
      </div>

      <ChatChart v-else-if="a.kind === 'chart'" :artifact="a" />

      <div v-else-if="a.kind === 'module_draft'" class="agent-card">
        <div class="fw-semibold mb-1">
          <i class="bi bi-folder me-1" aria-hidden="true"></i>Prototype module
        </div>
        <p class="text-muted mb-1">
          Files in this chat until a team Admin saves them to the team. W4H will not run run.sh.
        </p>
        <ul class="mb-2 ps-3">
          <li v-for="f in a.files" :key="f.path">
            <code>{{ f.path }}</code>
            <span class="text-muted"> · {{ f.bytes }} bytes</span>
          </li>
        </ul>
        <button type="button" class="btn btn-outline-primary btn-sm" :disabled="!a.files?.length" @click="chatStore.downloadDraftZip()">
          <i class="bi bi-download me-1" aria-hidden="true"></i>Download zip
        </button>
      </div>

      <div v-else-if="a.kind === 'team_modules'" class="agent-card">
        <div class="fw-semibold mb-1">Team modules</div>
        <p v-if="!a.modules?.length" class="text-muted mb-0">None yet.</p>
        <ul v-else class="mb-2 ps-3">
          <li v-for="m in a.modules" :key="m.slug">
            <RouterLink :to="{ name: 'teamModuleDetail', params: { slug: m.slug } }">{{ m.title }}</RouterLink>
            <span class="text-muted"> · {{ m.kind || 'sql' }} · {{ m.status }}</span>
          </li>
        </ul>
        <RouterLink class="small" :to="{ name: 'contributions' }">Open Contributions</RouterLink>
      </div>

      <div v-else-if="a.kind === 'link'">
        <RouterLink :to="a.path" class="btn btn-outline-primary btn-sm">
          <i class="bi bi-box-arrow-up-right me-1" aria-hidden="true"></i>{{ a.label || a.path }}
        </RouterLink>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, defineAsyncComponent, reactive } from 'vue';
import { api, authHeaders } from '@/utils/api';
import { useChatStore } from '@/stores/chat';

// ECharts stays out of the main bundle (ADR-029).
const ChatChart = defineAsyncComponent(() => import('@/components/viz/ChatChart.vue'));
const chatStore = useChatStore();

const props = defineProps({
  steps: { type: Array, default: () => [] },
  artifacts: { type: Array, default: () => [] },
  // True while the answer is still being worked out (steps open, confirms off).
  live: { type: Boolean, default: false },
});

const PREVIEW_ROWS = 20;
const TOOL_LABELS = {
  get_project_overview: 'Reading the project',
  list_dataset_signals: 'Listing signals',
  get_dataset_summary: 'Reading the dataset summary',
  list_project_analyses: 'Listing analyses',
  list_contributions: 'Searching contributions',
  search_help: 'Searching Help',
  run_query: 'Running a query',
  ts_resample: 'Resampling a signal',
  ts_align: 'Aligning signals',
  ts_coverage: 'Measuring coverage',
  ts_rolling: 'Computing a rolling statistic',
  ts_compare_periods: 'Comparing periods',
  show_chart: 'Drawing a chart',
  list_module_draft: 'Listing prototype files',
  read_module_file: 'Reading a prototype file',
  write_module_file: 'Writing a prototype file',
  start_contribution: 'Starting a contribution draft',
  start_activpal_importer: 'Starting an activPAL importer',
  list_team_modules: 'Listing team modules',
  propose_save_team_module: 'Proposing a team module',
};

const expanded = reactive({});
const asTable = reactive({});
const state = reactive({});
const readOnly = computed(() => props.live);
const stepsLabel = computed(() => {
  const n = props.steps.length;
  return `${n} step${n === 1 ? '' : 's'}${props.live ? '…' : ''}`;
});

function shownRows(a, ai) {
  return expanded[ai] ? a.rows : a.rows.slice(0, PREVIEW_ROWS);
}

function cell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e4) / 1e4);
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

function stripDerived(name) {
  return String(name || '').replace(/^derived_/, '');
}

function downloadCsv(a) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [a.columns.map((c) => esc(c.name)).join(',')]
    .concat(a.rows.map((r) => a.columns.map((c) => esc(r[c.name])).join(',')));
  const url = URL.createObjectURL(new Blob([`${lines.join('\n')}\n`], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${(a.purpose || 'query').replace(/[^\w-]+/g, '_').slice(0, 40) || 'query'}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

async function confirm(a, ai) {
  state[ai] = { busy: true };
  const h = authHeaders();
  try {
    if (a.action === 'add_analysis') {
      await api.post(`/projects/${a.project_id}/analyses`, { key: a.key }, h);
      state[ai] = { done: 'Added to the Analytics tab.', to: { path: `/projects/${a.project_id}`, query: { tab: 'analytics' } } };
    } else if (a.action === 'run_analysis') {
      const res = await api.post(`/contributions/${a.slug}/run`, { dataset_id: a.dataset_id }, h);
      const st = res.data?.status;
      state[ai] = { done: st === 'succeeded' ? 'Finished.' : 'Started. Progress shows on the Analytics tab.' };
    } else if (a.action === 'save_page') {
      const res = await api.post(`/projects/${a.project_id}/pages`, { title: a.page_title, md: a.markdown }, h);
      state[ai] = {
        done: `Saved as the project page “${res.data?.title || a.page_title}”.`,
        to: { path: `/projects/${a.project_id}`, query: { tab: 'docs' } },
      };
    } else if (a.action === 'save_team_module') {
      const res = await api.post(`/teams/${a.team_id}/modules`, {
        title: a.module_title,
        slug: a.slug,
        summary: a.summary,
        from_conversation_id: a.conversation_id,
      }, h);
      state[ai] = {
        done: `Saved “${res.data?.title || a.module_title}” on the team. Still private — zip, put it on GitHub, then send the URL to Super admin.`,
        to: { name: 'teamModuleDetail', params: { slug: res.data?.slug || a.slug } },
        nextDocs: { name: 'docs', params: { slug: 'submit-a-contribution' } },
      };
    } else if (a.action === 'save_signal') {
      const res = await api.post(`/projects/${a.project_id}/queries/${a.query_id}/save-signal`, {
        name: a.name,
        subject_column: a.subject_column,
        time_column: a.time_column,
        value_columns: a.value_columns,
        description: a.description,
        measure: a.measure || null,
      }, h);
      const d = res.data || {};
      state[ai] = {
        done: `Saved ${Number(d.rows || 0).toLocaleString()} rows as ${d.signal}${d.replaced ? ' (replaced the earlier version)' : ''}. Only this project sees it until a project member validates it and it is shared with the dataset.`,
      };
    } else {
      state[ai] = { error: 'Unknown action.' };
    }
  } catch (e) {
    state[ai] = { error: e.response?.data?.error || e.message || 'That did not work.' };
  }
}
</script>

<style scoped>
.agent-turn {
  max-width: 100%;
}
.agent-steps summary {
  cursor: pointer;
}
.agent-step-list {
  padding-left: 1.25rem;
  margin-top: 0.25rem;
  color: var(--bs-secondary-color);
}
.agent-card {
  border: 1px solid var(--bs-border-color);
  border-radius: 0.5rem;
  padding: 0.5rem 0.65rem;
  background: var(--bs-body-bg);
}
.agent-card--proposal {
  border-color: var(--bs-primary-border-subtle);
  background: var(--bs-primary-bg-subtle);
}
.agent-table-wrap {
  max-height: 18rem;
  overflow: auto;
}
.agent-table-wrap th {
  position: sticky;
  top: 0;
  background: var(--bs-body-bg);
  white-space: nowrap;
}
.agent-table-wrap td {
  white-space: nowrap;
}
.agent-sql summary {
  cursor: pointer;
  display: inline;
}
.agent-sql pre {
  font-size: 0.75rem;
  white-space: pre-wrap;
  background: var(--bs-secondary-bg);
  border-radius: 0.35rem;
  padding: 0.35rem 0.5rem;
}
.agent-page-preview {
  max-height: 8rem;
  overflow: auto;
  white-space: pre-wrap;
}
</style>
