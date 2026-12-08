<template>
  <div class="irb-report-panel">
    <div class="card p-3 mb-3">
      <h5 class="card-title mb-1">IRB access report</h5>
      <p class="small text-muted mb-3">
        Who had access to this study and who accessed or changed its data, for IRB continuing review
        or an audit request. Built from the HIPAA audit log, without IP addresses or event details.
        Generating or downloading the report is recorded.
      </p>
      <form class="row g-2 align-items-end" @submit.prevent="generate">
        <div class="col-6 col-md-3">
          <label class="form-label small mb-0" for="irb-from">From</label>
          <input id="irb-from" v-model="from" type="date" class="form-control form-control-sm" required />
        </div>
        <div class="col-6 col-md-3">
          <label class="form-label small mb-0" for="irb-to">To</label>
          <input id="irb-to" v-model="to" type="date" class="form-control form-control-sm" required />
        </div>
        <div class="col-auto d-flex flex-wrap gap-2">
          <button type="submit" class="btn btn-sm btn-primary" :disabled="loading || downloading">
            <span v-if="loading" class="spinner-border spinner-border-sm me-1" />
            Generate report
          </button>
          <button
            type="button"
            class="btn btn-sm btn-outline-primary"
            :disabled="loading || downloading"
            @click="downloadCsv"
          >
            <span v-if="downloading" class="spinner-border spinner-border-sm me-1" />
            Download CSV
          </button>
          <button
            v-if="report"
            type="button"
            class="btn btn-sm btn-outline-secondary"
            :disabled="loading"
            @click="printReport"
          >
            Print or save as PDF
          </button>
        </div>
      </form>
      <div v-if="error" class="alert alert-danger py-2 small mt-3 mb-0" role="alert">{{ error }}</div>
    </div>

    <div v-if="report" ref="reportEl" class="irb-report">
      <div class="card p-3 mb-3">
        <h5 class="mb-1">IRB access report: {{ report.project.name }}</h5>
        <dl class="row small mb-0">
          <dt class="col-sm-3">IRB protocol</dt>
          <dd class="col-sm-9">
            {{ report.project.irb_protocol_id || 'Not set (Project settings)' }}
            <span v-if="report.project.irb_expiry_date"> · approval expires {{ report.project.irb_expiry_date }}</span>
          </dd>
          <dt class="col-sm-3">Team</dt>
          <dd class="col-sm-9">{{ report.project.team_name || '—' }}</dd>
          <dt class="col-sm-3">Period (UTC)</dt>
          <dd class="col-sm-9">{{ fmtDay(report.period.from) }} to {{ fmtDayInclusive(report.period.to) }}</dd>
          <dt class="col-sm-3">Generated</dt>
          <dd class="col-sm-9">
            {{ fmtTime(report.generated_at) }} by {{ report.generated_by?.name || '' }}
            <span class="text-muted">({{ report.generated_by?.email || '' }})</span>
          </dd>
        </dl>
        <div v-if="report.truncated" class="alert alert-warning py-2 small mt-3 mb-0">
          The period has more events than one report can hold. Choose a shorter period.
        </div>
      </div>

      <div class="row g-2 mb-3">
        <div v-for="t in totalCards" :key="t.label" class="col-6 col-md">
          <div class="card h-100 kpi-card">
            <div class="card-body py-2">
              <div class="text-muted small">{{ t.label }}</div>
              <div class="fs-5 fw-semibold">{{ t.value }}</div>
            </div>
          </div>
        </div>
      </div>

      <section class="card p-3 mb-3">
        <h6>People</h6>
        <p class="small text-muted">
          Current members, the team's admins, and anyone else who accessed the study's data in the period.
        </p>
        <div class="table-responsive">
          <table class="table table-sm align-middle mb-0">
            <thead>
              <tr>
                <th>Person</th>
                <th>Relation</th>
                <th class="text-end">Data access</th>
                <th class="text-end">Data changes</th>
                <th>First / last access</th>
                <th>Datasets</th>
                <th>Via</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in report.people" :key="p.user_id">
                <td>
                  <div class="small fw-semibold">{{ p.name }}</div>
                  <div class="small text-muted">{{ p.email }}</div>
                  <span v-if="p.account_status !== 'active'" class="badge text-bg-secondary">{{ p.account_status }}</span>
                </td>
                <td class="small">
                  {{ p.relation }}
                  <div v-if="p.joined_at" class="text-muted">joined {{ fmtDay(p.joined_at) }}</div>
                </td>
                <td class="text-end">{{ p.data_access_count }}</td>
                <td class="text-end">{{ p.data_change_count }}</td>
                <td class="small text-nowrap">
                  <template v-if="p.first_access">
                    {{ fmtDay(p.first_access) }}<br />{{ fmtDay(p.last_access) }}
                  </template>
                  <span v-else class="text-muted">—</span>
                </td>
                <td class="small">{{ p.datasets.join(', ') || '—' }}</td>
                <td class="small text-nowrap">{{ viaText(p.via) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="card p-3 mb-3">
        <h6>Datasets in scope</h6>
        <ul class="small mb-0">
          <li v-for="d in report.datasets" :key="d.id">
            {{ d.name }}
            <span class="text-muted">
              — {{ d.linked_now ? `linked since ${fmtDay(d.linked_at)}` : d.deleted ? 'deleted' : 'no longer linked' }}
            </span>
          </li>
          <li v-if="!report.datasets.length" class="text-muted">No linked datasets.</li>
        </ul>
      </section>

      <section class="card p-3 mb-3">
        <h6>Access changes</h6>
        <p class="small text-muted">Members, dataset links and shares that changed in the period.</p>
        <EventTable :events="report.access_changes" :people="peopleById" empty="No access changes in this period." />
      </section>

      <section v-if="report.denied.length" class="card p-3 mb-3">
        <h6>Denied or failed attempts</h6>
        <EventTable :events="report.denied" :people="peopleById" empty="" />
      </section>

      <section class="card p-3 mb-3">
        <h6>Data changes</h6>
        <p class="small text-muted">Imports, derived data and signal changes on the study's datasets.</p>
        <EventTable :events="report.data_changes" :people="peopleById" empty="No data changes in this period." :limit="50" />
      </section>

      <section v-if="report.other_activity.length" class="card p-3 mb-3">
        <h6>Other project activity</h6>
        <ul class="small mb-0">
          <li v-for="o in report.other_activity" :key="o.action"><code>{{ o.action }}</code>: {{ o.count }}</li>
        </ul>
      </section>

      <p class="small text-muted">{{ report.coverage }} The CSV lists every event in the period.</p>
    </div>
  </div>
</template>

<script setup>
import { computed, defineComponent, h, ref, watch } from 'vue';
import { api, authHeaders } from '@/utils/api';

const props = defineProps({
  projectId: { type: String, required: true },
});

// Times in the report are UTC so the PI and IRB staff read the same values.
const pad = (n) => String(n).padStart(2, '0');
function fmtDay(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
function fmtDayInclusive(iso) {
  // The API's end is exclusive (midnight after the chosen day).
  const d = new Date(iso);
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) {
    return fmtDay(new Date(d.getTime() - 86400000).toISOString());
  }
  return fmtDay(iso);
}
function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${fmtDay(iso)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}
function viaText(via) {
  const parts = [];
  if (via?.app) parts.push(`app ${via.app}`);
  if (via?.api_key) parts.push(`API key ${via.api_key}`);
  if (via?.unknown) parts.push(`not recorded ${via.unknown}`);
  return parts.join(' · ') || '—';
}

const EventTable = defineComponent({
  props: {
    events: { type: Array, default: () => [] },
    people: { type: Object, default: () => ({}) },
    empty: { type: String, default: '' },
    limit: { type: Number, default: 0 },
  },
  setup(p) {
    return () => {
      if (!p.events.length) return h('div', { class: 'small text-muted' }, p.empty);
      // Group repeats (an import writes one event per 500-row chunk) by day, person, action,
      // dataset and affected person. The CSV keeps every event.
      const groups = [];
      for (const e of p.events) {
        const key = [fmtDay(e.timestamp), e.user_id, e.action, e.dataset_id, e.subject_user_id].join('|');
        const last = groups[groups.length - 1];
        if (last && last.key === key) {
          last.count += 1;
          last.lastTs = e.timestamp;
        } else groups.push({ ...e, key, count: 1, lastTs: e.timestamp });
      }
      const shown = p.limit ? groups.slice(-p.limit) : groups;
      const who = (id) => {
        const u = p.people[String(id)];
        return u ? `${u.name} (${u.email})` : id == null ? 'system' : `#${id}`;
      };
      const rows = shown.map((e, i) =>
        h('tr', { key: i }, [
          h('td', { class: 'small text-nowrap' }, [
            fmtTime(e.timestamp),
            e.count > 1 && e.lastTs !== e.timestamp ? ` – ${fmtTime(e.lastTs).slice(11)}` : '',
          ]),
          h('td', { class: 'small' }, who(e.user_id)),
          h('td', { class: 'small' }, e.count > 1 ? `${e.description} (${e.count} times)` : e.description),
          h('td', { class: 'small' }, [
            e.dataset_name || '',
            e.subject_user_id != null ? ` ${who(e.subject_user_id)}` : '',
          ]),
        ])
      );
      const note =
        p.limit && groups.length > p.limit
          ? h('div', { class: 'small text-muted mt-1' }, `Latest ${p.limit} of ${groups.length} rows; the CSV has every event.`)
          : null;
      return h('div', [
        h('div', { class: 'table-responsive' }, [
          h('table', { class: 'table table-sm mb-0' }, [
            h('thead', [h('tr', [h('th', 'When (UTC)'), h('th', 'By'), h('th', 'What'), h('th', 'Dataset / person')])]),
            h('tbody', rows),
          ]),
        ]),
        note,
      ]);
    };
  },
});

const today = new Date();
const yearAgo = new Date(today.getTime() - 365 * 86400000);
const from = ref(fmtDay(yearAgo.toISOString()));
const to = ref(fmtDay(today.toISOString()));

const report = ref(null);
const loading = ref(false);
const downloading = ref(false);
const error = ref('');
const reportEl = ref(null);

const peopleById = computed(() =>
  Object.fromEntries((report.value?.people || []).map((p) => [String(p.user_id), p]))
);

const totalCards = computed(() => {
  const t = report.value?.totals || {};
  return [
    { label: 'Data access events', value: t.data_access ?? 0 },
    { label: 'Data changes', value: t.data_change ?? 0 },
    { label: 'Access changes', value: t.access_change ?? 0 },
    { label: 'Denied / failed', value: t.denied ?? 0 },
    { label: 'People listed', value: report.value?.people?.length ?? 0 },
  ];
});

const url = () => `projects/${encodeURIComponent(props.projectId)}/irb-report`;

async function generate() {
  loading.value = true;
  error.value = '';
  try {
    const res = await api.get(url(), { ...authHeaders(), params: { from: from.value, to: to.value } });
    report.value = res.data;
  } catch (err) {
    error.value = err.response?.data?.error || err.message || 'Could not generate the report.';
  } finally {
    loading.value = false;
  }
}

async function downloadCsv() {
  downloading.value = true;
  error.value = '';
  try {
    const res = await api.get(url(), {
      ...authHeaders(),
      params: { from: from.value, to: to.value, format: 'csv' },
      responseType: 'blob',
    });
    const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `irb-access-report-${from.value}-to-${to.value}.csv`;
    a.click();
    URL.revokeObjectURL(href);
  } catch (err) {
    let msg = err.message;
    try {
      msg = JSON.parse(await err.response?.data?.text?.())?.error || msg;
    } catch {
      /* keep message */
    }
    error.value = msg || 'Could not download the report.';
  } finally {
    downloading.value = false;
  }
}

/** Print only the report: copy it into a blank window with the app's stylesheets. */
function printReport() {
  const el = reportEl.value;
  if (!el) return;
  const win = window.open('', '_blank', 'noopener=no,width=900,height=1000');
  if (!win) {
    error.value = 'Allow pop-ups for this site to print the report.';
    return;
  }
  const styles = [...document.querySelectorAll('link[rel="stylesheet"], style')]
    .map((n) => n.outerHTML)
    .join('\n');
  win.document.write(
    `<!doctype html><html data-bs-theme="light"><head><meta charset="utf-8"><title>IRB access report</title>${styles}` +
      '<style>body{background:#fff;padding:24px}.card{break-inside:avoid}</style></head>' +
      `<body>${el.innerHTML}</body></html>`
  );
  win.document.close();
  // Print once, after the copied stylesheets load (or after a short wait if load never fires).
  let printed = false;
  const printOnce = () => {
    if (printed) return;
    printed = true;
    win.focus();
    win.print();
  };
  win.addEventListener('load', printOnce);
  setTimeout(printOnce, 800);
}

watch(
  () => props.projectId,
  () => {
    report.value = null;
  }
);
</script>

<style scoped>
.kpi-card {
  border-left: 3px solid var(--bs-primary);
}
</style>
