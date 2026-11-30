<template>
  <!-- A chart in the AI chat (ADR-034 §5a): either a chart-layer result, or a line drawn from a
       time-series query table. Same ECharts layer as the Analytics tab (ADR-029). -->
  <ChartCard
    :title="title"
    :subtitle="subtitle"
    :option="option"
    :table="table"
    :height="260"
    :filename="filename"
    :aria-label="title"
    empty-text="Nothing to draw for this result."
    @theme-changed="themeTick += 1"
  />
</template>

<script setup>
import { computed, ref } from 'vue';
import ChartCard from '@/components/viz/ChartCard.vue';
import {
  heatmapOption, histogramOption, lineOption, readTheme, scatterOption, tableFor, valueAxisName,
} from '@/components/viz/vizOptions';

const props = defineProps({
  // { kind: 'chart', viz_kind, result, title } or a table artifact with a `chart` hint.
  artifact: { type: Object, required: true },
});

const MAX_LINES = 12;
const themeTick = ref(0);
const theme = computed(() => { themeTick.value; return readTheme(); });

// Query times are wall-clock text; the chart layer draws them as UTC-labelled times.
const asUtc = (t) => (typeof t === 'string' && !/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? `${t}Z` : t);

/** Table + hint → series [{ key, points }] (one line per subject and value column). */
const tableSeries = computed(() => {
  const a = props.artifact;
  const hint = a.chart;
  if (a.kind !== 'table' || !hint || hint.type !== 'line') return [];
  const byKey = new Map();
  for (const row of a.rows || []) {
    for (const y of hint.y || []) {
      const v = row[y];
      if (v === null || v === undefined || !Number.isFinite(Number(v))) continue;
      const group = hint.group ? String(row[hint.group]) : 'All';
      const key = (hint.y.length > 1) ? `${group} · ${y}` : group;
      if (!byKey.has(key)) {
        if (byKey.size >= MAX_LINES) continue;
        byKey.set(key, []);
      }
      byKey.get(key).push([asUtc(row[hint.x]), Number(v)]);
    }
  }
  return [...byKey.entries()].map(([key, points]) => ({ key, points }));
});

const result = computed(() => (props.artifact.kind === 'chart' ? props.artifact.result : null));

const option = computed(() => {
  const t = theme.value;
  const r = result.value;
  if (!r) {
    const s = tableSeries.value;
    return s.length ? lineOption(s, t, { yName: (props.artifact.chart?.y || []).join(', ') }) : null;
  }
  if (r.kind === 'series') return r.series?.length ? lineOption(r.series, t, { yName: valueAxisName(r.value, r.unit) }) : null;
  if (r.kind === 'distribution') return r.histogram?.length ? histogramOption(r.histogram, t, { xName: valueAxisName(r.value, r.unit) }) : null;
  if (r.kind === 'coverage') return r.cells?.length ? heatmapOption(r, t) : null;
  if (r.kind === 'scatter') return r.points?.length ? scatterOption(r, t) : null;
  return null;
});

const table = computed(() => {
  const r = result.value;
  if (r) return tableFor(r.kind, r);
  return {
    columns: ['series', 'time', 'value'],
    rows: tableSeries.value.flatMap((s) => s.points.map(([x, v]) => [s.key, x, v])),
  };
});

const title = computed(() => props.artifact.title
  || (result.value ? [result.value.signal, result.value.value].filter(Boolean).join(' · ') : props.artifact.purpose)
  || 'Chart');

const subtitle = computed(() => {
  const r = result.value;
  const bits = [];
  if (r?.kind === 'series' && r.bucket_seconds) bits.push(`${r.agg || 'avg'} per ${Math.round(r.bucket_seconds / 60)} min`);
  if (!r && tableSeries.value.length >= MAX_LINES) bits.push(`first ${MAX_LINES} lines`);
  if (!r && props.artifact.truncated) bits.push(`first ${(props.artifact.rows || []).length.toLocaleString()} rows`);
  if (r?.truncated) bits.push('truncated');
  bits.push('times as recorded');
  return bits.join(' · ');
});

const filename = computed(() => String(title.value).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60) || 'chart');
</script>
