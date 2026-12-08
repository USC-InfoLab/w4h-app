<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { isBlankCell, profileColumns } from '@/utils/columnProfile';

const props = defineProps({
  path: { type: String, default: '' },
  // Which file this is in the list (1-based) and how many; ‹ › step through them.
  fileNumber: { type: Number, default: 0 },
  fileCount: { type: Number, default: 0 },
  kind: { type: String, default: 'text' },
  columns: { type: Array, default: () => [] },
  rows: { type: Array, default: () => [] },
  text: { type: String, default: '' },
  meta: { type: String, default: '' },
  url: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
  peekLines: { type: Number, default: 100 },
  // Avro: every signal in the file (whole-file summary); `signal` is the one in the grid.
  signals: { type: Array, default: () => [] },
  signal: { type: String, default: '' },
  // Column insights already computed over the whole file (Avro); otherwise they come from the rows.
  columnProfiles: { type: Array, default: () => [] },
  // 0–1 while the whole file is being read for column insights; null when not reading.
  profileProgress: { type: Number, default: null },
  // Tables: every row of the file is scrollable. rowCount = data rows in the file (null while
  // counting); fetchRows(start, count) → Promise<rows> reads any of them. `rows` are the first
  // rows, shown while counting.
  rowCount: { type: Number, default: null },
  fetchRows: { type: Function, default: null },
  // Plain text (not a table): more lines load at the end of the scroll.
  hasMore: { type: Boolean, default: false },
  loadingMore: { type: Boolean, default: false },
  capped: { type: Boolean, default: false },
});

const emit = defineEmits(['close', 'signal', 'more', 'file']);

function shortTime(isoText) {
  return String(isoText || '').replace('T', ' ').replace(/\.\d+Z$|Z$/, '');
}

function spanLabel(s) {
  const from = shortTime(s.from);
  const to = shortTime(s.to);
  if (!from) return '';
  if (from === to) return from;
  // Same day: show the date once.
  return from.slice(0, 10) === to.slice(0, 10) ? `${from} – ${to.slice(11)}` : `${from} – ${to}`;
}

function durationLabel(ms) {
  const m = Math.round(ms / 60000);
  if (m >= 120) return `${Math.round(m / 60)} h`;
  if (m >= 1) return `${m} min`;
  return `${Math.max(1, Math.round(ms / 1000))} s`;
}

function qualityLabel(s) {
  const bits = [];
  if (s.missing) {
    const pct = ((s.missing / Math.max(1, s.cells)) * 100).toFixed(s.missing * 1000 < s.cells ? 2 : 1);
    bits.push(`${s.missing.toLocaleString()} missing (${pct}%)${s.missingNote ? `: ${s.missingNote}` : ''}`);
  }
  if (s.gaps) bits.push(`${s.gaps} ${s.gaps === 1 ? 'gap' : 'gaps'} (${durationLabel(s.gapMs)})`);
  return bits.join(' · ') || 'None missing';
}

const selectedSignal = computed(() => props.signals.find((s) => s.key === props.signal) || null);

function onSignal(key) {
  if (key === props.signal) return;
  savedScrollX = 0;
  emit('signal', key);
}

const gridEl = ref(null);
const textEl = ref(null);
let savedScrollX = 0;

function fileName(path) {
  return String(path || '').split('/').pop();
}

function cell(row, i) {
  return row?.[i] ?? '';
}

function colWidth(name) {
  const n = String(name || '').length;
  const rem = Math.min(14, Math.max(10.5, 6 + n * 0.42));
  return `${rem}rem`;
}

const wholeFile = computed(() => props.columnProfiles.length > 0);
const readingWhole = computed(() => !wholeFile.value && props.profileProgress != null);
// Insights are about the whole file. While it is being read, say so instead of showing slice stats.
const profiles = computed(() => {
  if (wholeFile.value) return props.columnProfiles;
  if (readingWhole.value) {
    const pct = Math.round((props.profileProgress || 0) * 100);
    return props.columns.map((name) => ({ name, typeLabel: '', caption: `Reading whole file… ${pct}%`, bins: [], n: 0, missing: 0, title: name }));
  }
  return profileColumns(props.columns, props.rows);
});
function scrollEl() {
  return gridEl.value || textEl.value;
}

// ── Scrolling every row of a table (virtual grid) ────────────────────────────
// The scroll height stands for all rows; only the rows in view are read and drawn.
const ROW_H = 23; // px, fixed row height (see .file-peek-grid tbody td)
const BATCH = 100;
const BUFFER = 20; // rows drawn above and below the view
const MAX_PX = 12_000_000; // browsers cap element height; very long files scale the scrollbar
const MAX_BATCHES = 60;

const virtual = computed(() => props.rowCount != null && typeof props.fetchRows === 'function');
const scrollTop = ref(0);
const viewHeight = ref(400);
const headHeight = ref(0); // the sticky column header covers the top of the view
const batches = shallowRef(new Map()); // batch index → rows
const pending = new Set();
let generation = 0;

const totalPx = computed(() => Math.min(MAX_PX, (props.rowCount || 0) * ROW_H));
const scaled = computed(() => (props.rowCount || 0) * ROW_H > MAX_PX);
const visibleCount = computed(() => Math.ceil(viewHeight.value / ROW_H) + 1);

/** First row in view. */
const firstRow = computed(() => {
  const n = props.rowCount || 0;
  if (!n) return 0;
  if (!scaled.value) return Math.min(n - 1, Math.floor(scrollTop.value / ROW_H));
  // Scaled: scroll position ↦ row, so that the bottom of the scroll shows the last rows.
  const inView = Math.max(1, Math.floor((viewHeight.value - headHeight.value) / ROW_H));
  const range = Math.max(1, totalPx.value - viewHeight.value);
  return Math.min(Math.max(0, n - inView), Math.round((scrollTop.value / range) * Math.max(0, n - inView)));
});

const windowRows = computed(() => {
  const n = props.rowCount || 0;
  const from = Math.max(0, firstRow.value - BUFFER);
  const to = Math.min(n, firstRow.value + visibleCount.value + BUFFER);
  const map = batches.value;
  const out = [];
  for (let i = from; i < to; i += 1) {
    const b = map.get(Math.floor(i / BATCH));
    out.push({ index: i, cells: b ? b[i % BATCH] || [] : null });
  }
  return out;
});

const padTop = computed(() => {
  const from = windowRows.value[0]?.index ?? 0;
  if (!scaled.value) return from * ROW_H;
  // Scaled: the drawn rows sit where the view is, with the buffer above it.
  return Math.max(0, scrollTop.value - (firstRow.value - from) * ROW_H);
});
const padBottom = computed(() => Math.max(0, totalPx.value - padTop.value - windowRows.value.length * ROW_H));

const viewLabel = computed(() => {
  const n = props.rowCount;
  if (n == null) return '';
  if (!n) return 'No rows';
  // Count rows fully in view (not the one half under the header).
  const top = scaled.value ? firstRow.value : Math.min(n - 1, Math.ceil(scrollTop.value / ROW_H));
  const a = top + 1;
  const b = Math.min(n, top + Math.max(1, Math.floor((viewHeight.value - headHeight.value) / ROW_H)));
  return `Rows ${a.toLocaleString()}–${b.toLocaleString()} of ${n.toLocaleString()}`;
});

function loadBatches() {
  if (!virtual.value) return;
  const gen = generation;
  const rows = windowRows.value;
  if (!rows.length) return;
  const first = Math.floor(rows[0].index / BATCH);
  const last = Math.floor(rows[rows.length - 1].index / BATCH);
  for (let b = first; b <= last; b += 1) {
    if (batches.value.has(b) || pending.has(b)) continue;
    pending.add(b);
    props
      .fetchRows(b * BATCH, BATCH)
      .then((data) => {
        if (gen !== generation) return;
        const next = new Map(batches.value);
        next.set(b, data);
        // Keep memory bounded: drop the batches farthest from the view.
        if (next.size > MAX_BATCHES) {
          const here = Math.floor(firstRow.value / BATCH);
          const far = [...next.keys()].sort((x, y) => Math.abs(y - here) - Math.abs(x - here));
          for (const k of far.slice(0, next.size - MAX_BATCHES)) next.delete(k);
        }
        batches.value = next;
      })
      .catch(() => {})
      .finally(() => pending.delete(b));
  }
}

let raf = 0;
function onGridScroll(e) {
  const el = e.target;
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    scrollTop.value = el.scrollTop;
    viewHeight.value = el.clientHeight;
    headHeight.value = el.querySelector('thead')?.offsetHeight || 0;
  });
}

function resetGrid() {
  generation += 1;
  pending.clear();
  // The first rows are already known: seed them so the top shows at once.
  const seed = new Map();
  if (props.rows.length) seed.set(0, props.rows.slice(0, BATCH));
  batches.value = seed;
  scrollTop.value = 0;
  nextTick(() => {
    if (gridEl.value) {
      gridEl.value.scrollTop = 0;
      viewHeight.value = gridEl.value.clientHeight || viewHeight.value;
      headHeight.value = gridEl.value.querySelector('thead')?.offsetHeight || 0;
    }
  });
}

watch(() => [props.path, props.signal, props.fetchRows, props.rowCount], resetGrid);
// Measure the view as soon as the grid is on screen (and after the header's stats fill in).
function measure() {
  const el = gridEl.value;
  if (!el) return;
  viewHeight.value = el.clientHeight || viewHeight.value;
  headHeight.value = el.querySelector('thead')?.offsetHeight || 0;
}
watch(() => [gridEl.value, props.columnProfiles, props.rowCount], () => nextTick(measure), { flush: 'post', immediate: true });
watch(windowRows, loadBatches);
onBeforeUnmount(() => {
  if (raf) cancelAnimationFrame(raf);
});

// Load the next batch when the end of the rows scrolls into view.
const sentinelEl = ref(null);
let observer = null;
watch(
  () => [sentinelEl.value, scrollEl()],
  ([el, root]) => {
    observer?.disconnect();
    observer = null;
    if (!el || !root || typeof IntersectionObserver === 'undefined') return;
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && props.hasMore && !props.loadingMore && !props.busy) emit('more');
      },
      { root, rootMargin: '0px 0px 200px 0px' }
    );
    observer.observe(el);
  },
  { flush: 'post' }
);
onBeforeUnmount(() => observer?.disconnect());

watch(
  () => props.path,
  () => {
    savedScrollX = 0;
  },
);

watch(
  () => [props.busy, props.signal],
  async () => {
    if (props.busy) return;
    await nextTick();
    const el = scrollEl();
    if (el) el.scrollLeft = savedScrollX;
  },
);

// A batch that still leaves the end in view (short rows, tall pane): ask for the next one.
watch(
  () => [props.rows.length, props.text.length, props.loadingMore],
  async () => {
    if (!props.hasMore || props.loadingMore || props.busy) return;
    await nextTick();
    const root = scrollEl();
    const el = sentinelEl.value;
    if (!root || !el) return;
    if (el.getBoundingClientRect().top < root.getBoundingClientRect().bottom + 200) emit('more');
  },
);
</script>

<template>
  <div class="file-peek" role="region" :aria-label="`Peek at ${fileName(path)}`">
    <div class="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-2">
      <div class="d-flex align-items-center gap-2 min-w-0">
        <div v-if="fileCount > 1" class="btn-group btn-group-sm flex-shrink-0" role="group" aria-label="Previous or next file">
          <button
            type="button"
            class="btn btn-outline-secondary py-0"
            :disabled="fileNumber <= 1"
            title="Previous file"
            aria-label="Previous file"
            @click="emit('file', -1)"
          ><i class="bi bi-chevron-left" aria-hidden="true"></i></button>
          <button
            type="button"
            class="btn btn-outline-secondary py-0"
            :disabled="fileNumber >= fileCount"
            title="Next file"
            aria-label="Next file"
            @click="emit('file', 1)"
          ><i class="bi bi-chevron-right" aria-hidden="true"></i></button>
        </div>
        <div class="small min-w-0">
          <span v-if="fileCount" class="text-muted text-nowrap me-1">File {{ fileNumber }} of {{ fileCount }} ·</span>
          <span class="fw-semibold text-break">{{ fileName(path) }}</span>
        </div>
      </div>
      <button type="button" class="btn btn-link btn-sm p-0 flex-shrink-0" @click="$emit('close')">
        Back to files
      </button>
    </div>
    <p class="small text-muted mb-2">
      <template v-if="meta">{{ meta }}. </template>Not uploaded.
      <template v-if="kind === 'csv' && columns.length && wholeFile">
        Column insights cover the whole file.
      </template>
      <template v-else-if="kind === 'csv' && columns.length && readingWhole">
        Reading the whole file for column insights…
      </template>
      <template v-else-if="kind === 'csv' && columns.length"> Insights are the rows shown.</template>
    </p>
    <!-- Avro: pick a signal; its whole-file stats sit right above the grid of its samples. -->
    <div v-if="signals.length" class="file-peek-signals mb-2">
      <div class="d-flex flex-wrap gap-1 mb-1" role="tablist" aria-label="Signals in this file">
        <button
          v-for="s in signals"
          :key="s.key"
          type="button"
          role="tab"
          class="btn btn-sm py-0"
          :class="s.key === signal ? 'btn-secondary' : 'btn-outline-secondary'"
          :aria-selected="s.key === signal"
          :disabled="busy"
          @click="onSignal(s.key)"
        >
          {{ s.label }}
          <i v-if="s.missing || s.gaps" class="bi bi-exclamation-circle-fill text-warning ms-1" aria-label="has missing values or gaps"></i>
        </button>
      </div>
      <div v-if="selectedSignal" class="file-peek-signal-stats small">
        <span class="fw-semibold">Whole file</span>
        <span><span class="text-muted">Resolution</span> {{ selectedSignal.rate }}</span>
        <span><span class="text-muted">UTC</span> {{ spanLabel(selectedSignal) }}</span>
        <span><span class="text-muted">Samples</span> {{ selectedSignal.count.toLocaleString() }}</span>
        <span :class="selectedSignal.missing || selectedSignal.gaps ? 'text-warning-emphasis' : ''">
          <span class="text-muted">Missing</span> {{ qualityLabel(selectedSignal) }}
        </span>
      </div>
      <!-- Motion sensors: raw counts converted with the conversion range stored in each recording. -->
      <div v-if="selectedSignal?.imuParams?.length" class="small text-muted mt-1">
        <i class="bi bi-arrow-left-right me-1" aria-hidden="true"></i>
        Values in <strong>{{ selectedSignal.unit }}</strong>, converted from raw sensor counts with the file's
        <code>imuParams</code>:
        <template v-for="(p, n) in selectedSignal.imuParams" :key="n">
          <span v-if="n"> · </span>
          <span class="text-nowrap">
            counts {{ p.digitalMin.toLocaleString() }} … {{ p.digitalMax.toLocaleString() }}
            → {{ p.physicalMin.toLocaleString() }} … {{ p.physicalMax.toLocaleString() }} {{ selectedSignal.unit }}
          </span>
        </template>
        <template v-if="selectedSignal.imuParams.length > 1"> (differs between recordings)</template>
      </div>
    </div>
    <!-- Fixed minimum height: stepping between files never collapses and regrows the pane. -->
    <div class="file-peek-stage">
    <div v-if="kind === 'csv' && columns.length" class="d-flex justify-content-between small text-muted mb-1">
      <span>{{ virtual ? viewLabel : 'Counting rows…' }}</span>
      <span v-if="virtual && rowCount > 0">Scroll or drag the scrollbar to any row</span>
    </div>
    <p v-if="error" class="small text-danger mb-1">{{ error }}</p>
    <p v-else-if="busy && !(kind === 'csv' && columns.length) && !text" class="small text-muted mb-1">
      Reading…
    </p>
    <iframe
      v-else-if="kind === 'pdf' && url"
      class="file-peek-pdf"
      :src="url"
      title="PDF preview"
    />
    <p v-else-if="kind === 'binary'" class="small mb-0">{{ text }}</p>
    <div
      v-else-if="kind === 'csv' && columns.length"
      ref="gridEl"
      class="file-peek-grid-wrap"
      :class="{ 'is-busy': busy }"
      @scroll.passive="onGridScroll"
    >
      <table class="file-peek-grid">
        <colgroup>
          <col class="col-rownum" />
          <col
            v-for="(col, i) in columns"
            :key="i"
            :style="{ width: colWidth(col), minWidth: colWidth(col) }"
          />
        </colgroup>
        <thead>
          <tr>
            <th class="th-rownum" scope="col"><span class="visually-hidden">Row</span>#</th>
            <th
              v-for="(col, i) in columns"
              :key="i"
            >
              <div class="col-head-name" :title="profiles[i]?.title || col">{{ col }}</div>
              <div class="col-head-type">{{ profiles[i]?.typeLabel }}</div>
              <div class="col-head-caption">{{ profiles[i]?.caption }}</div>
              <div
                class="col-quality"
                aria-hidden="true"
              >
                <span
                  v-if="profiles[i]?.valid"
                  class="is-valid"
                  :style="{ flexGrow: profiles[i].valid }"
                />
                <span
                  v-if="profiles[i]?.missing"
                  class="is-missing"
                  :style="{ flexGrow: profiles[i].missing }"
                />
                <span
                  v-if="profiles[i]?.invalid"
                  class="is-invalid"
                  :style="{ flexGrow: profiles[i].invalid }"
                />
              </div>
              <div class="col-hist">
                <span
                  v-for="(bin, b) in profiles[i]?.bins || []"
                  :key="b"
                  class="col-hist-col"
                  :class="{ 'is-empty': !bin.count }"
                  :title="bin.label"
                >
                  <span
                    class="col-hist-bar"
                    :style="{ height: `${Math.max(bin.pct, bin.count ? 8 : 0)}%` }"
                  />
                </span>
              </div>
            </th>
          </tr>
        </thead>
        <tbody v-if="virtual">
          <tr v-if="padTop" aria-hidden="true"><td :colspan="columns.length + 1" class="pad" :style="{ height: `${padTop}px` }"></td></tr>
          <tr v-for="row in windowRows" :key="row.index">
            <td class="td-rownum">{{ (row.index + 1).toLocaleString() }}</td>
            <template v-if="row.cells">
              <td
                v-for="(col, i) in columns"
                :key="i"
                :class="{ 'is-blank': isBlankCell(cell(row.cells, i)) }"
                :title="cell(row.cells, i)"
              >{{ cell(row.cells, i) }}</td>
            </template>
            <td v-else :colspan="columns.length" class="is-loading">…</td>
          </tr>
          <tr v-if="padBottom" aria-hidden="true"><td :colspan="columns.length + 1" class="pad" :style="{ height: `${padBottom}px` }"></td></tr>
        </tbody>
        <!-- While rows are being counted: the first rows. -->
        <tbody v-else>
          <tr v-for="(row, r) in rows" :key="r">
            <td class="td-rownum">{{ (r + 1).toLocaleString() }}</td>
            <td
              v-for="(col, i) in columns"
              :key="i"
              :class="{ 'is-blank': isBlankCell(cell(row, i)) }"
              :title="cell(row, i)"
            >{{ cell(row, i) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <pre v-else-if="text" ref="textEl" class="file-peek-body mb-0" :class="{ 'is-busy': busy }">{{ text }}<span ref="sentinelEl" class="d-block small text-muted file-peek-more">{{ loadingMore ? 'Loading more lines…' : capped ? 'Line limit reached for this preview.' : hasMore ? 'Scroll for more' : 'End of file' }}</span></pre>
    </div>
  </div>
</template>

<style scoped>
.file-peek-signals {
  flex: 0 0 auto;
}

.file-peek-signal-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 0.15rem 1rem;
}

.file-peek {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  padding: 0.65rem 0.8rem 0.8rem;
}

.file-peek-stage {
  display: flex;
  flex-direction: column;
  /* The row label line plus the 15-row grid (see .file-peek-grid-wrap). */
  min-height: calc(1.5rem + 6.25rem + 15 * 23px + 2px);
}

.file-peek-more {
  padding: 0.4rem 0.5rem;
  font-family: var(--bs-body-font-family);
  white-space: normal;
  position: sticky;
  left: 0;
}

.file-peek-body {
  /* Same height as the table grid: about 15 lines plus room. */
  flex: 0 0 auto;
  height: calc(6.25rem + 15 * 23px + 2px);
  overflow: auto;
  margin: 0;
  padding: 0;
  font-size: 0.75rem;
  line-height: 1.4;
  white-space: pre;
  background: transparent;
  border: 0;
}

.file-peek-pdf {
  flex: 0 0 auto;
  height: 40rem;
  width: 100%;
  border: 0;
  background: var(--bs-tertiary-bg);
}

.file-peek-grid-wrap {
  /* Always 15 rows in view: column header (stats + histogram, ~6.25rem) + 15 × 23px rows. */
  flex: 0 0 auto;
  height: calc(6.25rem + 15 * 23px + 2px);
  overflow: auto;
  /* Rows are swapped as you scroll; the browser must not shift the scroll to compensate. */
  overflow-anchor: none;
}

.file-peek-grid-wrap.is-busy,
.file-peek-body.is-busy {
  opacity: 0.65;
}

.file-peek-grid {
  table-layout: fixed;
  width: max-content;
  min-width: 100%;
  border-collapse: collapse;
  font-size: 0.75rem;
  line-height: 1.3;
  white-space: nowrap;
}

.file-peek-grid th,
.file-peek-grid td {
  box-sizing: border-box;
  padding: 0.2rem 0.55rem;
  border-bottom: 1px solid var(--bs-border-color);
  border-right: 1px solid var(--bs-border-color);
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: top;
}

.file-peek-grid tbody td {
  height: 23px;
  max-height: 23px;
  padding-top: 0;
  padding-bottom: 0;
  line-height: 22px;
  vertical-align: middle;
}

.file-peek-grid tbody td.pad {
  height: auto;
  max-height: none;
  padding: 0;
  border: 0;
}

.file-peek-grid tbody td.is-loading {
  color: var(--bs-secondary-color);
}

.file-peek-grid .col-rownum {
  width: 4.5rem;
}

.file-peek-grid .td-rownum,
.file-peek-grid .th-rownum {
  color: var(--bs-secondary-color);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.file-peek-grid td.is-blank {
  color: var(--bs-secondary-color);
  font-style: italic;
}

.file-peek-grid th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding-top: 0.35rem;
  padding-bottom: 0.4rem;
  font-weight: 600;
  white-space: normal;
  background: var(--bs-tertiary-bg);
}

.col-head-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.col-head-type {
  font-size: 0.65rem;
  font-weight: 500;
  color: var(--bs-secondary-color);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.col-head-caption {
  font-size: 0.65rem;
  font-weight: 400;
  color: var(--bs-secondary-color);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.col-quality {
  display: flex;
  height: 4px;
  margin: 0.3rem 0 0.35rem;
  overflow: hidden;
  background: var(--bs-border-color);
}

.col-quality .is-valid {
  background: #2e9e6b;
}

.col-quality .is-missing {
  background: #8a929a;
}

.col-quality .is-invalid {
  background: var(--bs-danger);
}

.col-hist {
  display: flex;
  align-items: stretch;
  gap: 1px;
  height: 1.7rem;
}

.col-hist-col {
  flex: 1 1 0;
  min-width: 2px;
  display: flex;
  align-items: flex-end;
  cursor: default;
}

.col-hist-bar {
  width: 100%;
  background: var(--bs-secondary-color);
  opacity: 0.85;
  pointer-events: none;
}

.col-hist-col:hover:not(.is-empty) .col-hist-bar {
  background: var(--bs-primary);
  opacity: 1;
}

.file-peek-grid tbody tr:hover td {
  background: var(--bs-tertiary-bg);
}
</style>
