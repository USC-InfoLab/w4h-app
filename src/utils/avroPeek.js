/**
 * Preview an Avro file in the browser, the way CSVs are previewed: never uploaded.
 *
 * Avro is self-describing (the schema is in the file header), so this decodes any Avro
 * container file (codec null or deflate) and then finds the signals in it:
 *  - sampled signals: a record with `timestampStart` + `samplingFrequency` and its samples
 *    (`values`, or `x`/`y`/`z`), e.g. EmbracePlus `rawData.eda`;
 *  - event signals: an array of times named `…Nanos` / `…Micros` / `…Millis`,
 *    e.g. `systolicPeaks.peaksTimeNanos`, `tags.tagsTimeMicros`.
 * Each signal becomes a time / value table shown in the preview grid. Everything measured
 * (rate, span, missing, gaps, and the column insights: distinct, min / max / mean, histogram)
 * covers the whole file; only the rows on screen are a slice.
 */

import { profileNumbers } from './columnProfile.js';
import { peekAt } from './textPeek.js';

export const AVRO_PREVIEW_MAX_BYTES = 200 * 1024 * 1024;

const MAGIC = [0x4f, 0x62, 0x6a, 0x01]; // "Obj" 1
const textDecoder = new TextDecoder();

// ── Binary reader ─────────────────────────────────────────────────────────────

class Reader {
  constructor(u8) {
    this.u8 = u8;
    this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    this.pos = 0;
  }

  need(n) {
    if (this.pos + n > this.u8.length) throw new Error('The Avro file ends early (truncated or not Avro).');
  }

  /** Zig-zag varint. Plain numbers: exact up to 2^53, close enough beyond (nanosecond times). */
  long() {
    this.need(1);
    let b = this.u8[this.pos++];
    const negative = b & 1;
    let value = (b & 0x7f) >> 1;
    let mult = 64;
    while (b & 0x80) {
      this.need(1);
      b = this.u8[this.pos++];
      value += (b & 0x7f) * mult;
      mult *= 128;
    }
    return negative ? -value - 1 : value;
  }

  float() {
    this.need(4);
    const v = this.dv.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }

  double() {
    this.need(8);
    const v = this.dv.getFloat64(this.pos, true);
    this.pos += 8;
    return v;
  }

  fixed(n) {
    this.need(n);
    const out = this.u8.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  bytes() {
    return this.fixed(this.long());
  }

  string() {
    return textDecoder.decode(this.bytes());
  }
}

// ── Schema → decoder ──────────────────────────────────────────────────────────

const PRIMITIVES = {
  null: () => null,
  boolean: (r) => {
    r.need(1);
    return r.u8[r.pos++] !== 0;
  },
  int: (r) => r.long(),
  long: (r) => r.long(),
  float: (r) => r.float(),
  double: (r) => r.double(),
  bytes: (r) => r.bytes(),
  string: (r) => r.string(),
};

function fullName(name, namespace) {
  if (!name) return '';
  if (name.includes('.') || !namespace) return name;
  return `${namespace}.${name}`;
}

function compile(schema, namespace, names) {
  if (typeof schema === 'string') {
    if (PRIMITIVES[schema]) return PRIMITIVES[schema];
    const key = names.has(schema) ? schema : fullName(schema, namespace);
    const short = schema.split('.').pop();
    // Lazy, so a record can refer to itself. Full name first, then as written, then the short name.
    return (r) => {
      const fn = names.get(key) || names.get(schema) || names.get(short);
      if (!fn) throw new Error(`Unknown Avro type "${schema}".`);
      return fn(r);
    };
  }
  if (Array.isArray(schema)) {
    const branches = schema.map((s) => compile(s, namespace, names));
    return (r) => {
      const i = r.long();
      const fn = branches[i];
      if (!fn) throw new Error('Bad Avro union index.');
      return fn(r);
    };
  }
  if (!schema || typeof schema !== 'object') throw new Error('Unreadable Avro schema.');
  const { type } = schema;
  // Avro spec: a dotted name ("empatica.format.avro.AvroRecord") sets the namespace for the
  // types inside it, ahead of the namespace attribute and the enclosing one.
  const dotted = typeof schema.name === 'string' && schema.name.includes('.');
  const ns = dotted ? schema.name.slice(0, schema.name.lastIndexOf('.')) : schema.namespace || namespace;
  const register = (fn) => {
    if (schema.name) {
      const short = schema.name.split('.').pop();
      names.set(fullName(short, ns), fn);
      names.set(schema.name, fn);
      if (!names.has(short)) names.set(short, fn);
    }
    return fn;
  };
  switch (type) {
    case 'record':
    case 'error': {
      let fields = [];
      const fn = register((r) => {
        const out = {};
        for (const [name, read] of fields) out[name] = read(r);
        return out;
      });
      fields = (schema.fields || []).map((f) => [f.name, compile(f.type, ns, names)]);
      return fn;
    }
    case 'enum': {
      const symbols = schema.symbols || [];
      return register((r) => symbols[r.long()]);
    }
    case 'fixed': {
      const size = Number(schema.size) || 0;
      return register((r) => r.fixed(size));
    }
    case 'array': {
      const item = compile(schema.items, ns, names);
      return (r) => {
        const out = [];
        for (;;) {
          let n = r.long();
          if (n === 0) break;
          if (n < 0) {
            n = -n;
            r.long(); // block size in bytes
          }
          for (let i = 0; i < n; i += 1) out.push(item(r));
        }
        return out;
      };
    }
    case 'map': {
      const value = compile(schema.values, ns, names);
      return (r) => {
        const out = {};
        for (;;) {
          let n = r.long();
          if (n === 0) break;
          if (n < 0) {
            n = -n;
            r.long();
          }
          for (let i = 0; i < n; i += 1) {
            const k = r.string();
            out[k] = value(r);
          }
        }
        return out;
      };
    }
    default:
      // { "type": "long", "logicalType": … } and friends.
      return compile(type, ns, names);
  }
}

// ── Container file ────────────────────────────────────────────────────────────

async function inflateRaw(u8) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress Avro (deflate). Try a current Chrome, Edge, Firefox or Safari.');
  }
  const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Decode a whole Avro container file: { schema, codec, records }. */
export async function decodeAvro(arrayBuffer) {
  const u8 = new Uint8Array(arrayBuffer);
  const r = new Reader(u8);
  if (u8.length < 4 || MAGIC.some((b, i) => u8[i] !== b)) {
    throw new Error('This is not an Avro container file.');
  }
  r.pos = 4;
  const meta = {};
  for (;;) {
    let n = r.long();
    if (n === 0) break;
    if (n < 0) {
      n = -n;
      r.long();
    }
    for (let i = 0; i < n; i += 1) {
      const k = r.string();
      meta[k] = r.bytes();
    }
  }
  const sync = r.fixed(16);
  const codec = meta['avro.codec'] ? textDecoder.decode(meta['avro.codec']) : 'null';
  if (codec !== 'null' && codec !== 'deflate') {
    throw new Error(`This Avro file is compressed with ${codec}, which the preview cannot read. The importer still can.`);
  }
  const schema = JSON.parse(textDecoder.decode(meta['avro.schema'] || new Uint8Array()) || 'null');
  const read = compile(schema, '', new Map());

  const records = [];
  while (r.pos < u8.length) {
    const count = r.long();
    const size = r.long();
    let block = r.fixed(size);
    const marker = r.fixed(16);
    if (marker.some((b, i) => b !== sync[i])) throw new Error('The Avro file is damaged (bad block marker).');
    if (codec === 'deflate') block = await inflateRaw(block);
    const br = new Reader(block);
    for (let i = 0; i < count; i += 1) records.push(read(br));
  }
  return { schema, codec, records };
}

// ── Signals ───────────────────────────────────────────────────────────────────

/** Milliseconds per unit, from a field name or, failing that, the size of an epoch time. */
function unitFromName(name) {
  const n = String(name || '').toLowerCase();
  if (n.endsWith('nanos')) return 1e-6;
  if (n.endsWith('micros')) return 1e-3;
  if (n.endsWith('millis')) return 1;
  return null;
}

function unitFromMagnitude(v) {
  const a = Math.abs(Number(v) || 0);
  if (a > 1e17) return 1e-6; // ns
  if (a > 1e14) return 1e-3; // µs
  if (a > 1e11) return 1; // ms
  return 1000; // s
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Uint8Array);

function isMissing(v) {
  return v == null || (typeof v === 'number' && Number.isNaN(v));
}

/** Samples stored as 32-bit floats print as 0.14000000059604645; 7 significant digits is what they hold. */
function cellValue(v) {
  if (isMissing(v)) return '';
  if (typeof v === 'number' && !Number.isInteger(v)) return +v.toPrecision(7);
  return v;
}

function labelOf(path) {
  return path.filter((p) => p !== 'rawData').join('.') || path.join('.');
}

/** Walk one record and add its signals to `acc` (Map key → signal). */
/**
 * Motion sensors store raw digital counts with the range to convert them (Empatica `imuParams`):
 * physical = physicalMin + (count − digitalMin) × (physicalMax − physicalMin) / (digitalMax − digitalMin).
 */
function imuScale(params) {
  if (!isObj(params)) return null;
  const pMin = Number(params.physicalMin);
  const pMax = Number(params.physicalMax);
  const dMin = Number(params.digitalMin);
  const dMax = Number(params.digitalMax);
  if (![pMin, pMax, dMin, dMax].every(Number.isFinite) || dMax === dMin) return null;
  return { physicalMin: pMin, physicalMax: pMax, digitalMin: dMin, digitalMax: dMax };
}

function toPhysical(scale, v) {
  if (!scale || isMissing(v) || typeof v !== 'number') return v;
  return scale.physicalMin + ((v - scale.digitalMin) * (scale.physicalMax - scale.physicalMin)) / (scale.digitalMax - scale.digitalMin);
}

/** Unit of a converted motion signal, from its name. */
function physicalUnit(label) {
  if (/acc/i.test(label)) return 'g';
  if (/gyr/i.test(label)) return '°/s';
  return 'physical units';
}

function collect(node, path, acc) {
  if (!isObj(node)) return;
  // Rates are often 32-bit floats (0.2 reads as 0.200000003): keep 7 significant digits.
  const hz = +Number(node.samplingFrequency).toPrecision(7);
  const hasStart = node.timestampStart != null;
  const axes = ['x', 'y', 'z'].filter((k) => Array.isArray(node[k]));
  const sampleKeys = Array.isArray(node.values) ? ['values'] : axes;
  if (hasStart && hz > 0 && sampleKeys.length) {
    const key = path.join('.');
    if (!acc.has(key)) {
      acc.set(key, {
        key,
        label: labelOf(path),
        kind: 'sampled',
        sampleKeys,
        unitMs: unitFromName('timestampStart') ?? unitFromMagnitude(node.timestampStart),
        segments: [],
      });
    }
    const sig = acc.get(key);
    const n = Math.max(...sampleKeys.map((k) => node[k].length));
    const scale = imuScale(node.imuParams);
    if (n) sig.segments.push({ start: Number(node.timestampStart) * sig.unitMs, hz, n, arrays: sampleKeys.map((k) => node[k]), scale });
    return;
  }
  for (const [k, v] of Object.entries(node)) {
    if (Array.isArray(v) && v.length && typeof v[0] === 'number' && unitFromName(k) != null) {
      const key = [...path, k].join('.');
      if (!acc.has(key)) {
        acc.set(key, { key, label: labelOf(path.length ? path : [k]), kind: 'events', field: k, unitMs: unitFromName(k), segments: [] });
      }
      // One segment per recording: like the importer, the interval restarts in each one.
      const sig = acc.get(key);
      sig.segments.push(v.map((t) => Number(t) * sig.unitMs));
    } else if (isObj(v)) {
      collect(v, [...path, k], acc);
    }
  }
}

function rateLabel(hz) {
  if (!hz) return '';
  const periodMs = 1000 / hz;
  const period = periodMs >= 1000 ? `${+(periodMs / 1000).toPrecision(3)} s` : `${+periodMs.toPrecision(3)} ms`;
  return `${+hz.toPrecision(4)} Hz (every ${period})`;
}

function iso(ms) {
  if (!Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toISOString();
  } catch {
    return '';
  }
}

/** Summaries over the whole file, plus a row reader for the grid. */
function finish(sig) {
  if (sig.kind === 'sampled') {
    sig.segments.sort((a, b) => a.start - b.start);
    const count = sig.segments.reduce((s, g) => s + g.n, 0);
    let missing = 0;
    let gaps = 0;
    let gapMs = 0;
    let prevEnd = null;
    const rates = new Set();
    for (const g of sig.segments) {
      rates.add(g.hz);
      for (const arr of g.arrays) for (let i = 0; i < g.n; i += 1) if (isMissing(arr[i])) missing += 1;
      const period = 1000 / g.hz;
      if (prevEnd != null && g.start - prevEnd > 1.5 * period) {
        gaps += 1;
        gapMs += g.start - prevEnd;
      }
      prevEnd = g.start + g.n * period;
    }
    const first = sig.segments[0];
    const last = sig.segments[sig.segments.length - 1];
    const hz = first?.hz || 0;
    // Converted to physical units when the recordings carry their conversion range.
    const scales = [...new Map(sig.segments.filter((g) => g.scale).map((g) => [JSON.stringify(g.scale), g.scale])).values()];
    const converted = scales.length > 0;
    const unit = converted ? physicalUnit(sig.label) : '';
    const valueNames = sig.sampleKeys[0] === 'values' ? [sig.label.split('.').pop()] : sig.sampleKeys;
    return {
      ...sig,
      count,
      missing,
      cells: count * sig.sampleKeys.length,
      gaps,
      gapMs,
      hz,
      rate: rates.size > 1 ? `${rates.size} rates` : rateLabel(hz),
      from: first ? first.start : null,
      to: last ? last.start + (last.n - 1) * (1000 / last.hz) : null,
      columns: ['time', ...valueNames.map((name) => (unit ? `${name} (${unit})` : name))],
      unit,
      imuParams: scales,
      /** Every sample as columns: time (ms) then each value array; missing → NaN. */
      columnData() {
        const time = new Float64Array(count);
        const vals = sig.sampleKeys.map(() => new Float64Array(count));
        let o = 0;
        for (const g of sig.segments) {
          const period = 1000 / g.hz;
          for (let i = 0; i < g.n; i += 1) {
            time[o + i] = g.start + i * period;
            g.arrays.forEach((a, j) => {
              const v = a[i];
              vals[j][o + i] = isMissing(v) || typeof v !== 'number' ? NaN : toPhysical(g.scale, v);
            });
          }
          o += g.n;
        }
        return [time, ...vals];
      },
      rowAt(i) {
        let k = i;
        for (const g of sig.segments) {
          if (k < g.n) return [iso(g.start + (k * 1000) / g.hz), ...g.arrays.map((a) => cellValue(toPhysical(g.scale, a[k])))];
          k -= g.n;
        }
        return null;
      },
    };
  }
  const segments = sig.segments.map((t) => [...t].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
  const count = segments.reduce((n, t) => n + t.length, 0);
  const intervals = segments.flatMap((t) => t.slice(1).map((x, i) => x - t[i]));
  const median = intervals.length ? [...intervals].sort((a, b) => a - b)[Math.floor(intervals.length / 2)] : 0;
  const last = segments[segments.length - 1];
  // Beat-to-beat intervals are a signal of their own (the importer loads them for peaks);
  // other events (tags, button presses) are just times.
  const withInterval = /peak/i.test(sig.field);
  return {
    ...sig,
    count,
    // The first event of each recording has no interval: blank in the grid and in the loaded table.
    missing: withInterval ? segments.length : 0,
    missingNote: !withInterval ? '' : segments.length === 1 ? 'the first peak has no interval' : 'the first peak of each recording has no interval',
    cells: count,
    gaps: 0,
    gapMs: 0,
    hz: 0,
    rate: count > 1 ? `events · median ${+median.toPrecision(3)} ms apart` : 'events',
    from: segments[0]?.[0] ?? null,
    to: last ? last[last.length - 1] : null,
    columns: withInterval ? ['time', 'interval_ms'] : ['time'],
    columnData() {
      const time = Float64Array.from(segments.flat());
      if (!withInterval) return [time];
      const gap = Float64Array.from(segments.flatMap((t) => t.map((x, k) => (k ? +(x - t[k - 1]).toFixed(3) : NaN))));
      return [time, gap];
    },
    rowAt(i) {
      let k = i;
      for (const t of segments) {
        if (k < t.length) return withInterval ? [iso(t[k]), k ? +(t[k] - t[k - 1]).toFixed(3) : ''] : [iso(t[k])];
        k -= t.length;
      }
      return null;
    },
  };
}

export function avroSignals(records) {
  const acc = new Map();
  for (const rec of records) collect(rec, [], acc);
  return [...acc.values()].map(finish).filter((s) => s.count > 0);
}

// ── Peek ──────────────────────────────────────────────────────────────────────

const decoded = new WeakMap(); // File → Promise<signals>
const profiled = new WeakMap(); // File → Map(signal key → column profiles)

/** Column insights over every sample of the signal, not the 100 rows on screen. */
function wholeFileProfiles(file, sig) {
  if (!profiled.has(file)) profiled.set(file, new Map());
  const cache = profiled.get(file);
  if (!cache.has(sig.key)) {
    const data = sig.columnData();
    cache.set(
      sig.key,
      sig.columns.map((name, i) => profileNumbers(name, data[i], i === 0 ? 'datetime' : 'number'))
    );
  }
  return cache.get(sig.key);
}

function signalsFor(file) {
  if (!decoded.has(file)) {
    decoded.set(
      file,
      (async () => {
        if (file.size > AVRO_PREVIEW_MAX_BYTES) {
          throw new Error('This Avro file is too large to preview here. The importer still reads it.');
        }
        const { records } = await decodeAvro(await file.arrayBuffer());
        return { records: records.length, signals: avroSignals(records) };
      })().catch((e) => {
        decoded.delete(file);
        throw e;
      })
    );
  }
  return decoded.get(file);
}

/**
 * The preview for one Avro file: a signal summary and the chosen signal as a table slice.
 * @returns {{ records, signals: object[], signal: string, columns: string[], rows: any[][] }}
 */
export async function peekAvro(file, mode = 'head', signalKey = '', lines = 100, from = null) {
  const { records, signals } = await signalsFor(file);
  const summary = signals.map((s) => ({
    key: s.key,
    label: s.label,
    kind: s.kind,
    rate: s.rate,
    from: iso(s.from),
    to: iso(s.to),
    count: s.count,
    missing: s.missing,
    cells: s.cells,
    gaps: s.gaps,
    gapMs: s.gapMs,
    missingNote: s.missingNote || '',
    unit: s.unit || '',
    imuParams: s.imuParams || [],
  }));
  const chosen = signals.find((s) => s.key === signalKey) || signals[0];
  if (!chosen) return { records, signals: summary, signal: '', columns: [], rows: [], profiles: [], startRow: 0, cursor: null };
  // `from`: the next batch when scrolling (a cursor index); otherwise a position in the file.
  const start = from != null ? from : Math.max(0, Math.round(peekAt(mode) * Math.max(0, chosen.count - lines)));
  const end = Math.min(chosen.count, start + lines);
  const rows = [];
  for (let i = start; i < end; i += 1) rows.push(chosen.rowAt(i));
  return {
    records,
    signals: summary,
    signal: chosen.key,
    columns: chosen.columns,
    rows,
    startRow: start,
    cursor: end < chosen.count ? { index: end } : null,
    profiles: wholeFileProfiles(file, chosen),
  };
}

/** Rows start … start+count-1 of one signal, for scrolling anywhere in it. */
export async function readAvroRows(file, signalKey, start, count) {
  const { signals } = await signalsFor(file);
  const sig = signals.find((s) => s.key === signalKey);
  if (!sig) return [];
  const rows = [];
  const end = Math.min(sig.count, start + count);
  for (let i = start; i < end; i += 1) rows.push(sig.rowAt(i));
  return rows;
}

