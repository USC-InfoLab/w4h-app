<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { isBlankCell, profileColumns } from '@/utils/columnProfile';

const props = defineProps({
  path: { type: String, default: '' },
  mode: { type: String, default: 'head' },
  kind: { type: String, default: 'text' },
  columns: { type: Array, default: () => [] },
  rows: { type: Array, default: () => [] },
  text: { type: String, default: '' },
  meta: { type: String, default: '' },
  url: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
  peekLines: { type: Number, default: 100 },
});

const emit = defineEmits(['close', 'slice']);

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

const profiles = computed(() => profileColumns(props.columns, props.rows));

function scrollEl() {
  return gridEl.value || textEl.value;
}

function onSlice(mode) {
  savedScrollX = scrollEl()?.scrollLeft ?? 0;
  emit('slice', mode);
}

watch(
  () => props.path,
  () => {
    savedScrollX = 0;
  },
);

watch(
  () => [props.busy, props.mode, props.rows, props.text],
  async () => {
    if (props.busy) return;
    await nextTick();
    const el = scrollEl();
    if (el) el.scrollLeft = savedScrollX;
  },
);
</script>

<template>
  <div class="file-peek" role="region" :aria-label="`Peek at ${fileName(path)}`">
    <div class="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-2">
      <div class="small fw-semibold text-break pe-2">{{ fileName(path) }}</div>
      <button type="button" class="btn btn-link btn-sm p-0 flex-shrink-0" @click="$emit('close')">
        Back to files
      </button>
    </div>
    <p class="small text-muted mb-2">
      {{ meta }}
      Not uploaded.
      <template v-if="kind === 'csv' && columns.length"> Insights are this slice.</template>
    </p>
    <div
      v-if="kind === 'csv' || kind === 'text'"
      class="btn-group btn-group-sm mb-2"
      role="group"
      :aria-label="`Which end of the file to show`"
    >
      <button
        type="button"
        class="btn"
        :class="mode === 'head' ? 'btn-secondary' : 'btn-outline-secondary'"
        :disabled="busy"
        @click="onSlice('head')"
      >
        First {{ peekLines }}
      </button>
      <button
        type="button"
        class="btn"
        :class="mode === 'tail' ? 'btn-secondary' : 'btn-outline-secondary'"
        :disabled="busy"
        @click="onSlice('tail')"
      >
        Last {{ peekLines }}
      </button>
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
    >
      <table class="file-peek-grid">
        <colgroup>
          <col
            v-for="(col, i) in columns"
            :key="i"
            :style="{ width: colWidth(col), minWidth: colWidth(col) }"
          />
        </colgroup>
        <thead>
          <tr>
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
        <tbody>
          <tr v-for="(row, r) in rows" :key="r">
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
    <pre v-else-if="text" ref="textEl" class="file-peek-body mb-0" :class="{ 'is-busy': busy }">{{ text }}</pre>
  </div>
</template>

<style scoped>
.file-peek {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  padding: 0.65rem 0.8rem 0.8rem;
}

.file-peek-body {
  flex: 1 1 auto;
  min-height: 8rem;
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
  flex: 1 1 auto;
  min-height: 16rem;
  width: 100%;
  border: 0;
  background: var(--bs-tertiary-bg);
}

.file-peek-grid-wrap {
  flex: 1 1 auto;
  min-height: 8rem;
  overflow: auto;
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
