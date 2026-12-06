/** Quick column insights for a peek table (Data Wrangler-style). Slice only. */

const MISSING_RE = /^(?:|na|n\/a|nan|null|none|nil)$/i;
const NUM_RE = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const BOOL_TRUE = new Set(['true', 'yes', 'y']);
const BOOL_FALSE = new Set(['false', 'no', 'n']);
const HIST_BINS = 10;
const FREQ_BARS = 8;

export function isBlankCell(value) {
  return MISSING_RE.test(String(value ?? '').trim());
}

function parseNumber(value) {
  const t = String(value ?? '').trim().replace(/,/g, '');
  if (!NUM_RE.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function parseBool(value) {
  const t = String(value ?? '').trim().toLowerCase();
  if (BOOL_TRUE.has(t)) return true;
  if (BOOL_FALSE.has(t)) return false;
  return null;
}

function parseDate(value) {
  const t = String(value ?? '').trim();
  if (!/\d/.test(t) || !/[-/T:]/.test(t)) return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : null;
}

function classify(value) {
  if (isBlankCell(value)) return 'missing';
  if (parseNumber(value) != null) return 'number';
  if (parseBool(value) != null) return 'boolean';
  if (parseDate(value) != null) return 'datetime';
  return 'string';
}

function fmtNum(n) {
  if (!Number.isFinite(n)) return '';
  const abs = Math.abs(n);
  if (Number.isInteger(n) && abs < 1e12) return String(n);
  if (abs >= 1e6 || (abs > 0 && abs < 0.001)) return n.toExponential(2);
  return String(Number(n.toPrecision(4)));
}

function pctLabel(count, total) {
  if (!total || !count) return '0%';
  const p = (count / total) * 100;
  if (p > 0 && p < 1) return '<1%';
  if (p > 99 && p < 100) return '>99%';
  return `${Math.round(p)}%`;
}

function typeLabel(type) {
  if (type === 'number') return 'number';
  if (type === 'datetime') return 'date';
  if (type === 'boolean') return 'boolean';
  if (type === 'empty') return 'empty';
  return 'text';
}

function fmtDate(ms) {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString();
}

function numericBins(nums, fmt = fmtNum) {
  if (!nums.length) return [];
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  if (min === max) {
    return [{ label: `${fmt(min)}: ${nums.length}`, count: nums.length, pct: 100 }];
  }
  const span = max - min;
  const counts = Array(HIST_BINS).fill(0);
  for (const x of nums) {
    let i = Math.floor(((x - min) / span) * HIST_BINS);
    if (i >= HIST_BINS) i = HIST_BINS - 1;
    if (i < 0) i = 0;
    counts[i] += 1;
  }
  const peak = Math.max(...counts, 1);
  const n = nums.length;
  return counts.map((count, i) => {
    const a = min + (span * i) / HIST_BINS;
    const b = min + (span * (i + 1)) / HIST_BINS;
    return {
      label: `${fmt(a)} – ${fmt(b)} · ${count} (${pctLabel(count, n)})`,
      count,
      pct: Math.round((count / peak) * 100),
    };
  });
}

function freqBins(entries) {
  if (!entries.length) return [];
  const sorted = [...entries].sort((a, b) => b[1] - a[1]);
  const top = sorted.slice(0, FREQ_BARS);
  const rest = sorted.slice(FREQ_BARS).reduce((s, [, c]) => s + c, 0);
  const bars = top.map(([label, count]) => ({ label, count }));
  if (rest) bars.push({ label: 'other', count: rest });
  const peak = Math.max(...bars.map((b) => b.count), 1);
  return bars.map((b) => ({
    label: `${b.label}: ${b.count}`,
    count: b.count,
    pct: Math.round((b.count / peak) * 100),
  }));
}

export function profileColumn(name, values) {
  const cells = Array.isArray(values) ? values : [];
  const n = cells.length;
  const kinds = cells.map(classify);
  const missing = kinds.filter((k) => k === 'missing').length;
  const counts = { number: 0, boolean: 0, datetime: 0, string: 0 };
  kinds.forEach((k) => {
    if (k !== 'missing') counts[k] += 1;
  });
  let type = 'empty';
  let best = -1;
  for (const k of ['number', 'datetime', 'boolean', 'string']) {
    if (counts[k] > best) {
      best = counts[k];
      type = k;
    }
  }
  if (n === 0 || missing === n) type = 'empty';
  const valid = type === 'empty' ? 0 : counts[type] || 0;
  const invalid = Math.max(0, n - missing - valid);
  const unique = new Set(
    cells.filter((_, i) => kinds[i] !== 'missing').map((v) => String(v).trim()),
  ).size;

  let bins = [];
  const extra = [];
  if (type === 'number') {
    const nums = cells.map(parseNumber).filter((x) => x != null);
    if (nums.length) {
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
      extra.push(`Min ${fmtNum(min)}`, `Max ${fmtNum(max)}`, `Mean ${fmtNum(mean)}`);
      bins = numericBins(nums);
    }
  } else if (type === 'datetime') {
    const times = cells.map(parseDate).filter((x) => x != null);
    bins = numericBins(times, fmtDate);
  } else if (type !== 'empty') {
    const freq = new Map();
    cells.forEach((v, i) => {
      if (kinds[i] === 'missing') return;
      if (type !== 'string' && kinds[i] !== type) return;
      const key = String(v).trim();
      freq.set(key, (freq.get(key) || 0) + 1);
    });
    bins = freqBins([...freq.entries()]);
  }

  const bits = [];
  if (n) bits.push(`${unique.toLocaleString()} distinct`);
  if (missing) bits.push(`${missing.toLocaleString()} missing (${pctLabel(missing, n)})`);
  if (invalid) bits.push(`${invalid.toLocaleString()} mismatched`);
  const caption = bits.join(' · ') || 'No values in this slice';
  const title = [name, typeLabel(type), caption, extra.join(' · ')].filter(Boolean).join('\n');

  return {
    name,
    type,
    typeLabel: typeLabel(type),
    valid,
    missing,
    invalid,
    unique,
    n,
    bins,
    caption,
    title,
  };
}

export function profileColumns(columns, rows) {
  const cols = Array.isArray(columns) ? columns : [];
  const data = Array.isArray(rows) ? rows : [];
  return cols.map((name, i) => profileColumn(name, data.map((row) => row?.[i])));
}
