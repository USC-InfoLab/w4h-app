<script setup>
import { computed, ref, watch } from 'vue';

const props = defineProps({
  rows: { type: Array, default: () => [] },
  peekPath: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  showOptionalToggle: { type: Boolean, default: false },
  includeOptional: { type: Boolean, default: false },
  optionalCount: { type: Number, default: 0 },
  optionalBytes: { type: String, default: '' },
  optionalDisabled: { type: Boolean, default: false },
  optionalDocsUrl: { type: String, default: '' },
  optionalDocsLabel: { type: String, default: '' },
});

const emit = defineEmits(['peek', 'update:includeOptional', 'order']);

const query = ref('');
const sortKey = ref('');
const sortDir = ref('asc');

const COLUMNS = [
  { key: 'participant', label: 'Participant' },
  { key: 'kind', label: 'Kind' },
  { key: 'name', label: 'File' },
  { key: 'size', label: 'Size' },
];

const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase();
  const list = props.rows || [];
  if (!needle) return list;
  return list.filter((row) => {
    const blob = `${row.participant} ${row.kind} ${row.name} ${row.folder} ${row.path}`;
    return blob.toLowerCase().includes(needle);
  });
});

const sorted = computed(() => {
  const list = [...filtered.value];
  const key = sortKey.value;
  if (!key) return list;
  const dir = sortDir.value === 'desc' ? -1 : 1;
  list.sort((a, b) => {
    let cmp;
    if (key === 'size') {
      cmp = (Number(a.size) || 0) - (Number(b.size) || 0);
    } else {
      cmp = String(a[key] || '').localeCompare(String(b[key] || ''), undefined, { numeric: true });
    }
    if (cmp) return cmp * dir;
    return String(a.name).localeCompare(String(b.name));
  });
  return list;
});

// The order on screen (search + sort), so the preview can step to the previous / next file.
// Sent only when it changes: the parent re-renders on it and passes `rows` as a fresh array,
// so emitting on every new array would loop forever once a file is open.
let sentOrder = null;
watch(
  () => sorted.value.map((r) => r.path),
  (paths) => {
    if (sentOrder && sentOrder.length === paths.length && sentOrder.every((p, i) => p === paths[i])) return;
    sentOrder = paths;
    emit('order', paths);
  },
  { immediate: true }
);

const participantCount = computed(() => {
  const ids = new Set(filtered.value.map((r) => r.participant).filter((p) => p && p !== '—'));
  return ids.size;
});

function toggleSort(key) {
  if (sortKey.value !== key) {
    sortKey.value = key;
    sortDir.value = key === 'size' ? 'desc' : 'asc';
    return;
  }
  if ((key === 'size' && sortDir.value === 'desc') || (key !== 'size' && sortDir.value === 'asc')) {
    sortDir.value = key === 'size' ? 'asc' : 'desc';
    return;
  }
  sortKey.value = '';
  sortDir.value = 'asc';
}

function sortAria(key) {
  if (sortKey.value !== key) return 'none';
  return sortDir.value === 'desc' ? 'descending' : 'ascending';
}

function formatBytes(n) {
  const x = Number(n) || 0;
  if (x <= 0) return '';
  if (x >= 1024 ** 2) return `${Math.round(x / 1024 ** 2)} MB`;
  if (x >= 1024) return `${Math.round(x / 1024)} KB`;
  return `${x} B`;
}

function omitted(row) {
  return Boolean(row.optional) && !props.includeOptional;
}
</script>

<template>
  <div class="import-table">
    <div class="import-table-toolbar">
      <label class="visually-hidden" for="import-file-filter">Filter by participant or file</label>
      <input
        id="import-file-filter"
        v-model="query"
        type="search"
        class="form-control form-control-sm import-table-search"
        placeholder="Filter by participant, file, or kind"
        autocomplete="off"
      />
      <span class="small text-muted">
        {{ filtered.length }} {{ filtered.length === 1 ? 'file' : 'files' }}
        <template v-if="participantCount">
          · {{ participantCount }} {{ participantCount === 1 ? 'participant' : 'participants' }}
        </template>
      </span>
    </div>
    <div v-if="showOptionalToggle" class="import-optional-banner">
      <div class="form-check mb-1">
        <input
          id="optional-include-table"
          class="form-check-input"
          type="checkbox"
          :checked="includeOptional"
          :disabled="busy || optionalDisabled"
          @change="emit('update:includeOptional', $event.target.checked)"
        />
        <label class="form-check-label small" for="optional-include-table">
          Include {{ optionalCount }} raw Avro
          <template v-if="optionalBytes"> ({{ optionalBytes }})</template>
          in this load
        </label>
      </div>
      <p class="small text-muted mb-0">
        Avro files stay in the list as kind <strong>Raw Avro</strong>. Filter or click a row to preview.
        They are not loaded unless you tick Include.
        <a
          v-if="optionalDocsUrl"
          :href="optionalDocsUrl"
          class="import-vendor-link"
          target="_blank"
          rel="noopener noreferrer"
          title="Opens in a new tab"
        >{{ optionalDocsLabel || 'Vendor docs' }}<i class="bi bi-box-arrow-up-right ms-1" aria-hidden="true"></i></a>
      </p>
    </div>
    <div class="import-table-wrap">
      <table class="import-file-grid">
        <thead>
          <tr>
            <th class="import-file-num" scope="col"><span class="visually-hidden">File number</span>#</th>
            <th v-for="col in COLUMNS" :key="col.key" :aria-sort="sortAria(col.key)">
              <button type="button" class="import-sort" @click="toggleSort(col.key)">
                {{ col.label }}
                <i
                  class="bi"
                  :class="{
                    'bi-arrow-down-up': sortKey !== col.key,
                    'bi-caret-up-fill': sortKey === col.key && sortDir === 'asc',
                    'bi-caret-down-fill': sortKey === col.key && sortDir === 'desc',
                    'is-idle': sortKey !== col.key,
                  }"
                  aria-hidden="true"
                ></i>
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!sorted.length">
            <td colspan="5" class="text-muted">No files match that filter.</td>
          </tr>
          <tr
            v-for="(row, n) in sorted"
            :key="row.path"
            class="import-file-grid-row"
            :class="{
              'is-active': peekPath === row.path,
              'is-optional': omitted(row),
            }"
            tabindex="0"
            @click="emit('peek', row.path)"
            @keydown.enter.prevent="emit('peek', row.path)"
          >
            <td class="import-file-num">{{ n + 1 }}</td>
            <td class="text-nowrap">{{ row.participant }}</td>
            <td class="text-nowrap">
              {{ row.kind }}
              <span v-if="omitted(row)" class="import-file-grid-omit"> · not in this load</span>
            </td>
            <td :title="row.path">
              <div class="import-file-grid-name">{{ row.name }}</div>
              <div v-if="row.folder" class="import-file-grid-folder"><bdi>{{ row.folder }}</bdi></div>
            </td>
            <td class="text-nowrap text-muted">{{ formatBytes(row.size) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.import-file-num {
  width: 2.5rem;
  color: var(--bs-secondary-color);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.import-table {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
}

.import-table-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--bs-border-color);
  background: var(--bs-tertiary-bg);
}

.import-table-search {
  width: min(22rem, 100%);
}

.import-vendor-link {
  font-weight: 500;
  white-space: nowrap;
}

.import-optional-banner {
  padding: 0.55rem 0.85rem 0.65rem;
  border-bottom: 1px solid var(--bs-border-color);
}

.import-table-wrap {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}

.import-file-grid {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8125rem;
}

.import-file-grid thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 0;
  font-weight: 600;
  text-align: left;
  background: var(--bs-tertiary-bg);
  border-bottom: 1px solid var(--bs-border-color);
  white-space: nowrap;
}

.import-sort {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  width: 100%;
  margin: 0;
  padding: 0.35rem 0.65rem;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  text-align: left;
}

.import-sort:hover,
.import-sort:focus-visible {
  background: var(--bs-secondary-bg);
}

.import-sort .bi.is-idle {
  opacity: 0.35;
}

.import-file-grid td {
  padding: 0.35rem 0.65rem;
  border-bottom: 1px solid var(--bs-border-color);
  vertical-align: top;
}

.import-file-grid-row {
  cursor: pointer;
}

.import-file-grid-row:hover td {
  background: var(--bs-tertiary-bg);
}

.import-file-grid-row.is-active td {
  background: var(--bs-tertiary-bg);
  box-shadow: inset 3px 0 0 var(--w4h-gold, #ffcc00);
}

.import-file-grid-row.is-optional td {
  color: var(--bs-secondary-color);
}

.import-file-grid-omit {
  font-weight: 400;
  font-size: 0.75rem;
}

.import-file-grid-name {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 28rem;
}

.import-file-grid-folder {
  color: var(--bs-secondary-color);
  font-size: 0.8125em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 28rem;
  direction: rtl;
  text-align: left;
}

.import-file-grid-folder > bdi {
  unicode-bidi: embed;
  direction: ltr;
}
</style>
