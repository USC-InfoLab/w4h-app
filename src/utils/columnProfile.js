/**
 * Column insights for the import preview (Data Wrangler-style), one builder for every format:
 * ColumnAccumulator takes values one at a time, so the same stats come from 100 rows, a whole
 * CSV read in chunks, or a decoded Avro signal.
 * Exact: rows, missing, mismatched, distinct (up to DISTINCT_CAP), min / max / mean.
 * Histograms: from a uniform sample of up to SAMPLE_CAP values, counts scaled and marked ≈.
 */

const MISSING_RE = /^(?:|na|n\/a|nan|null|none|nil)$/i;
const NUM_RE = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const BOOL_TRUE = new Set(['true', 'yes', 'y']);
const BOOL_FALSE = new Set(['false', 'no', 'n']);
const HIST_BINS = 10;
const FREQ_BARS = 8;
const DISTINCT_CAP = 10000;
const SAMPLE_CAP = 20000;
const FREQ_CAP = 2000;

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

function minMax(nums) {
  // A loop, not Math.min(...nums): spreading 100k+ values overflows the call stack.
  let min = Infinity;
  let max = -Infinity;
  for (const x of nums) {
    if (x < min) min = x;
    if (x > max) max = x;
  }
  return [min, max];
}

function approx(count, scale) {
  if (scale <= 1) return count.toLocaleString();
  return `≈${Math.round(count * scale).toLocaleString()}`;
}

/** Histogram of `nums` over [min, max]; `scale` turns sample counts into whole-column estimates. */
function numericBins(nums, { fmt = fmtNum, min, max, total, scale = 1 } = {}) {
  if (!nums.length) return [];
  if (min == null || max == null) [min, max] = minMax(nums);
  const n = total ?? nums.length;
  if (min === max) {
    return [{ label: `${fmt(min)}: ${n.toLocaleString()}`, count: n, pct: 100 }];
  }
  const span = max - min;
  const counts = Array(HIST_BINS).fill(0);
  for (const x of nums) {
    let i = Math.floor(((x - min) / span) * HIST_BINS);
    if (i >= HIST_BINS) i = HIST_BINS - 1;
    if (i < 0) i = 0;
    counts[i] += 1;
  }
  let peak = 1;
  for (const c of counts) if (c > peak) peak = c;
  return counts.map((count, i) => {
    const a = min + (span * i) / HIST_BINS;
    const b = min + (span * (i + 1)) / HIST_BINS;
    return {
      label: `${fmt(a)} – ${fmt(b)} · ${approx(count, scale)} (${pctLabel(count, nums.length)})`,
      count,
      pct: Math.round((count / peak) * 100),
    };
  });
}

function freqBins(entries, otherCount = 0) {
  if (!entries.length) return [];
  const sorted = [...entries].sort((a, b) => b[1] - a[1]);
  const top = sorted.slice(0, FREQ_BARS);
  const rest = sorted.slice(FREQ_BARS).reduce((s, [, c]) => s + c, 0) + otherCount;
  const bars = top.map(([label, count]) => ({ label, count }));
  if (rest) bars.push({ label: 'other', count: rest });
  let peak = 1;
  for (const b of bars) if (b.count > peak) peak = b.count;
  return bars.map((b) => ({
    label: `${b.label}: ${b.count.toLocaleString()}`,
    count: b.count,
    pct: Math.round((b.count / peak) * 100),
  }));
}

/** Uniform random sample of a stream (reservoir sampling). */
class Reservoir {
  constructor(cap = SAMPLE_CAP) {
    this.cap = cap;
    this.seen = 0;
    this.items = [];
  }

  add(x) {
    this.seen += 1;
    if (this.items.length < this.cap) this.items.push(x);
    else {
      const j = Math.floor(Math.random() * this.seen);
      if (j < this.cap) this.items[j] = x;
    }
  }

  get scale() {
    return this.items.length ? this.seen / this.items.length : 1;
  }
}

class Range {
  constructor() {
    this.min = Infinity;
    this.max = -Infinity;
    this.sum = 0;
    this.count = 0;
    this.sample = new Reservoir();
  }

  add(x) {
    if (x < this.min) this.min = x;
    if (x > this.max) this.max = x;
    this.sum += x;
    this.count += 1;
    this.sample.add(x);
  }
}

/**
 * Column stats built one value at a time.
 * add(text) for CSV cells (type is detected); addNumber(x) / addTime(ms) for decoded values.
 */
export class ColumnAccumulator {
  constructor(name) {
    this.name = name;
    this.n = 0;
    this.missing = 0;
    this.counts = { number: 0, boolean: 0, datetime: 0, string: 0 };
    this.distinct = new Set();
    this.distinctOver = false;
    this.numbers = new Range();
    this.times = new Range();
    this.freq = new Map();
    this.freqOther = 0;
  }

  noteDistinct(key) {
    if (this.distinctOver) return;
    this.distinct.add(key);
    if (this.distinct.size > DISTINCT_CAP) this.distinctOver = true;
  }

  noteFreq(key) {
    if (this.freq.has(key)) this.freq.set(key, this.freq.get(key) + 1);
    else if (this.freq.size < FREQ_CAP) this.freq.set(key, 1);
    else this.freqOther += 1;
  }

  add(value) {
    this.n += 1;
    const kind = classify(value);
    if (kind === 'missing') {
      this.missing += 1;
      return;
    }
    this.counts[kind] += 1;
    const key = String(value).trim();
    this.noteDistinct(key);
    if (kind === 'number') this.numbers.add(parseNumber(value));
    else if (kind === 'datetime') this.times.add(parseDate(value));
    else this.noteFreq(key);
  }

  addNumber(x) {
    this.n += 1;
    if (x == null || Number.isNaN(x)) {
      this.missing += 1;
      return;
    }
    this.counts.number += 1;
    this.noteDistinct(x);
    this.numbers.add(x);
  }

  addTime(ms) {
    this.n += 1;
    if (ms == null || Number.isNaN(ms)) {
      this.missing += 1;
      return;
    }
    this.counts.datetime += 1;
    this.noteDistinct(ms);
    this.times.add(ms);
  }

  finish() {
    const { n, missing, counts, name } = this;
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
    const unique = this.distinct.size;

    let bins = [];
    const extra = [];
    const range = type === 'number' ? this.numbers : type === 'datetime' ? this.times : null;
    if (range?.count) {
      const { sample } = range;
      if (type === 'number') {
        extra.push(`Min ${fmtNum(range.min)}`, `Max ${fmtNum(range.max)}`, `Mean ${fmtNum(range.sum / range.count)}`);
      } else {
        extra.push(`From ${fmtDate(range.min)}`, `To ${fmtDate(range.max)}`);
      }
      bins = numericBins(sample.items, {
        fmt: type === 'number' ? fmtNum : fmtDate,
        min: range.min,
        max: range.max,
        total: range.count,
        scale: sample.scale,
      });
      if (sample.scale > 1) extra.push(`Histogram from a random sample of ${sample.items.length.toLocaleString()} values`);
    } else if (type !== 'empty') {
      bins = freqBins([...this.freq.entries()], this.freqOther);
    }

    const bits = [];
    if (n) bits.push(`${this.distinctOver ? `${DISTINCT_CAP.toLocaleString()}+` : unique.toLocaleString()} distinct`);
    if (missing) bits.push(`${missing.toLocaleString()} missing (${pctLabel(missing, n)})`);
    if (invalid) bits.push(`${invalid.toLocaleString()} mismatched`);
    const caption = bits.join(' · ') || 'No values';
    const title = [name, typeLabel(type), `${n.toLocaleString()} values`, caption, extra.join(' · ')]
      .filter(Boolean)
      .join('\n');

    return { name, type, typeLabel: typeLabel(type), valid, missing, invalid, unique, n, bins, caption, title };
  }
}

/** Stats for the text cells of one column (e.g. 100 rows on screen). */
export function profileColumn(name, values) {
  const acc = new ColumnAccumulator(name);
  for (const v of Array.isArray(values) ? values : []) acc.add(v);
  return acc.finish();
}

export function profileColumns(columns, rows) {
  const cols = Array.isArray(columns) ? columns : [];
  const data = Array.isArray(rows) ? rows : [];
  return cols.map((name, i) => profileColumn(name, data.map((row) => row?.[i])));
}

/**
 * Stats for a whole decoded column (numbers, or times in ms). Missing = null / NaN.
 * @param {'number' | 'datetime'} [type]
 */
export function profileNumbers(name, values, type = 'number') {
  const acc = new ColumnAccumulator(name);
  const n = values?.length || 0;
  for (let i = 0; i < n; i += 1) {
    if (type === 'datetime') acc.addTime(values[i]);
    else acc.addNumber(values[i]);
  }
  return acc.finish();
}
