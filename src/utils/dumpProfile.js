/**
 * PHI-obscured dump profile (ADR-024). Built in the browser. Claude gets headers and
 * types only — never row values, GPS, or wearer folder names.
 */

const HEAD_BYTES = 48 * 1024;
const DELIMS = [',', '\t', ';'];

function canon(h) {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function splitLine(line, delim) {
  return line.split(delim).map((h) => h.trim().replace(/^"|"$/g, ''));
}

function isEventsHeader(headers) {
  const c = new Set(headers.map(canon));
  return c.has('time') && (c.has('activitycode') || c.has('activity'));
}

function obscurePath(raw) {
  const parts = String(raw || '').replace(/\\/g, '/').split('/').filter(Boolean);
  return parts
    .map((seg, i) => {
      if (i === parts.length - 1) return seg.replace(/\d{4,}/g, 'n');
      if (/^(p|participant|subject|sub|id)[-_]?\S*\d/i.test(seg) || /^\d+$/.test(seg)) return '*';
      return seg;
    })
    .join('/') || 'file.csv';
}

function classifyCell(v) {
  const s = String(v || '').trim();
  if (!s) return 'empty';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return 'iso_datetime';
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}/.test(s)) return 'us_datetime';
  if (/^-?\d+\.\d+$/.test(s)) {
    const n = Number(s);
    if (n >= 20000 && n <= 80000) return 'excel_serial';
    return 'number';
  }
  if (/^-?\d+$/.test(s)) return s.length >= 9 ? 'long_number' : 'integer';
  if (/^-?\d{1,2}\.\d{4,}/.test(s)) return 'coordinate_like';
  if (/@/.test(s)) return 'email_like';
  return 'text';
}

function majority(kinds) {
  const counts = {};
  for (const k of kinds) {
    if (k === 'empty') continue;
    counts[k] = (counts[k] || 0) + 1;
  }
  let best = 'text';
  let n = 0;
  for (const [k, c] of Object.entries(counts)) {
    if (c > n) {
      best = k;
      n = c;
    }
  }
  return best;
}

/**
 * @param {File} file
 * @returns {Promise<object>}
 */
export async function profileDumpFile(file) {
  const name = String(file.name || 'file.csv');
  const path = obscurePath(file.webkitRelativePath || name);
  const bytes = Number(file.size) || 0;
  const head = await file.slice(0, HEAD_BYTES).text();
  const lines = head.split(/\r?\n/).filter((l) => l.length);
  let delim = ',';
  let headerIndex = 0;
  let headers = [];
  outer: for (let i = 0; i < Math.min(lines.length, 20); i += 1) {
    for (const d of DELIMS) {
      const cols = splitLine(lines[i], d);
      if (isEventsHeader(cols) || (d !== ',' && cols.length >= 4 && i === 0)) {
        delim = d;
        headerIndex = i;
        headers = cols;
        if (isEventsHeader(cols)) break outer;
      }
    }
  }
  if (!headers.length && lines[0]) {
    delim = DELIMS.reduce((a, d) => (lines[0].split(d).length > lines[0].split(a).length ? d : a), ',');
    headers = splitLine(lines[0], delim);
    headerIndex = 0;
  }
  const sample = [];
  for (let i = headerIndex + 1; i < lines.length && sample.length < 8; i += 1) {
    const cells = splitLine(lines[i], delim);
    if (cells.some((c) => c)) sample.push(cells);
  }
  const kinds = headers.map((_, col) => majority(sample.map((row) => classifyCell(row[col]))));
  const avg = lines.length ? head.length / Math.max(lines.length, 1) : 80;
  const approx_rows = bytes && avg ? Math.max(0, Math.round((bytes / avg) - headerIndex - 1)) : sample.length;
  const looks_like = isEventsHeader(headers) ? 'activpal_events' : 'csv';
  return {
    name: path.split('/').pop(),
    path,
    bytes,
    delimiter: delim === ';' ? 'semicolon' : delim === '\t' ? 'tab' : 'comma',
    headers: headers.slice(0, 40),
    header_line: headers.slice(0, 40).join(','),
    column_kinds: kinds.slice(0, 40),
    approx_rows,
    looks_like,
  };
}

export function isCsvDump(file) {
  return /\.(csv|tsv)$/i.test(file?.name || '');
}

export function isZipDump(file) {
  return /\.zip$/i.test(file?.name || '');
}

export function isDumpFile(file) {
  return isCsvDump(file) || isZipDump(file);
}

function setRel(file, rel) {
  try {
    Object.defineProperty(file, 'webkitRelativePath', { value: rel, configurable: true });
  } catch { /* ignore */ }
  return file;
}

async function filesFromEntry(entry, prefix) {
  if (!entry) return [];
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    const rel = `${prefix}${entry.name}`.replace(/^\/+/, '');
    return [setRel(file, rel)];
  }
  if (!entry.isDirectory) return [];
  const reader = entry.createReader();
  const children = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    children.push(...batch);
  }
  const relDir = `${prefix}${entry.name}/`;
  const out = [];
  for (const child of children) out.push(...await filesFromEntry(child, relDir));
  return out;
}

/** Same as Import…: dropped files or a folder. */
export async function filesFromDataTransfer(dt) {
  const items = [...(dt?.items || [])];
  const entries = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) {
    const collected = [];
    for (const entry of entries) collected.push(...await filesFromEntry(entry, ''));
    if (collected.length) return collected;
  }
  return [...(dt?.files || [])];
}

async function inflateHead(packed, maxBytes) {
  if (typeof DecompressionStream !== 'function') return packed.slice(0, maxBytes);
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  const writeP = writer.write(packed).then(() => writer.close()).catch(() => {});
  const chunks = [];
  let n = 0;
  try {
    while (n < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      n += value.length;
      if (n >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  } catch {
    /* truncated zip member */
  }
  await writeP;
  const out = new Uint8Array(Math.min(n, maxBytes));
  let o = 0;
  for (const c of chunks) {
    const take = Math.min(c.length, out.length - o);
    out.set(c.subarray(0, take), o);
    o += take;
    if (o >= out.length) break;
  }
  return out;
}

function u16(dv, o) { return dv.getUint16(o, true); }
function u32(dv, o) { return dv.getUint32(o, true); }

/** First HEAD_BYTES of each CSV/TSV inside a zip. Never sends zip bytes to the API. */
export async function csvFilesFromZip(file, { limit = 40 } = {}) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  const start = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= start; i -= 1) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('That zip could not be read in the browser.');
  const count = u16(dv, eocd + 10);
  let off = u32(dv, eocd + 16);
  const out = [];
  for (let n = 0; n < count && out.length < limit; n += 1) {
    if (u32(dv, off) !== 0x02014b50) break;
    const method = u16(dv, off + 10);
    const comp = u32(dv, off + 20);
    const nameLen = u16(dv, off + 28);
    const extraLen = u16(dv, off + 30);
    const commentLen = u16(dv, off + 32);
    const localOff = u32(dv, off + 42);
    const name = new TextDecoder().decode(buf.subarray(off + 46, off + 46 + nameLen)).replace(/\\/g, '/');
    off += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || name.includes('__MACOSX') || name.split('/').pop()?.startsWith('.')) continue;
    if (!/\.(csv|tsv)$/i.test(name)) continue;
    const nameLenL = u16(dv, localOff + 26);
    const extraLenL = u16(dv, localOff + 28);
    const dataStart = localOff + 30 + nameLenL + extraLenL;
    const packed = buf.subarray(dataStart, dataStart + comp);
    let head;
    if (method === 0) head = packed.subarray(0, HEAD_BYTES);
    else if (method === 8) head = await inflateHead(packed, HEAD_BYTES);
    else continue;
    const leaf = name.split('/').pop() || 'file.csv';
    const sliced = new File([head], leaf, { type: 'text/csv' });
    out.push(setRel(sliced, `${file.name}/${name}`));
  }
  return out;
}

const MAX_PROFILE = 40;
const MAX_ZIP_BYTES = 80 * 1024 * 1024;

/** Turn picked files / folder / zip into CSV File objects to profile locally. */
export async function expandDumpSources(list) {
  const csvs = [];
  let skipped = 0;
  for (const file of list || []) {
    if (isZipDump(file)) {
      if (file.size > MAX_ZIP_BYTES) throw new Error(`${file.name} is too large to open in the browser (80 MB).`);
      const inner = await csvFilesFromZip(file);
      csvs.push(...inner);
      if (!inner.length) skipped += 1;
    } else if (isCsvDump(file)) {
      csvs.push(file);
    } else if (!/\.(txt|md)$/i.test(file.name) && file.name !== '.DS_Store') {
      skipped += 1;
    }
  }
  return { csvs: csvs.slice(0, MAX_PROFILE), skipped, truncated: csvs.length > MAX_PROFILE };
}

/** Collapse same-header files so Claude sees one shape, not a wearer list. */
export function summarizeDumpProfiles(profiles) {
  const groups = new Map();
  for (const p of profiles) {
    const key = `${p.looks_like}|${p.delimiter}|${p.header_line}`;
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { ...p, file_count: 1 });
    } else {
      g.file_count += 1;
      g.bytes += p.bytes || 0;
      g.approx_rows += p.approx_rows || 0;
    }
  }
  return [...groups.values()].slice(0, 20);
}

