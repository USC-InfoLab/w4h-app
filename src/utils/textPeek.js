/** Read a slice of a dropped File in the browser. Never uploads. */
import { ColumnAccumulator } from './columnProfile.js';

export const PEEK_LINES = 100;

/** 'head' / 'tail' (older callers) or a fraction 0–1. */
export function peekAt(mode) {
  if (mode === 'tail') return 1;
  const x = Number(mode);
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
}

/** First index of a PEEK_LINES window at fraction `at` of n items. */
export function windowStart(n, at) {
  return Math.max(0, Math.round(peekAt(at) * Math.max(0, n - PEEK_LINES)));
}
const PEEK_CHUNK = 128 * 1024;
const HEADER_SCAN = 40;
const COUNT_EXACT_MAX = 32 * 1024 * 1024;

export const BINARY_EXTS = [
  'avro', 'datx', 'gt3x', 'agd', 'cwa', 'fit', 'pml',
  'zip', 'xls', 'xlsx', 'doc', 'docx', 'parquet', 'h5', 'hdf5',
];

export function extOfPath(path) {
  const name = String(path || '').split('/').pop() || '';
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function splitLines(text) {
  return String(text ?? '').split(/\r\n|\n|\r/);
}

export function detectDelimiter(line) {
  const s = String(line || '');
  const counts = [
    ['\t', (s.match(/\t/g) || []).length],
    [',', (s.match(/,/g) || []).length],
    [';', (s.match(/;/g) || []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] >= 2 ? counts[0][0] : ',';
}

/** RFC4180-ish split so quoted commas stay in one column. */
export function parseDelimitedLine(line, delimiter = ',') {
  const raw = String(line ?? '').replace(/^\uFEFF/, '');
  const delim = delimiter || ',';
  if (delim === '\t' || delim === ';') {
    return raw.split(delim).map((c) => c.trim().replace(/^"|"$/g, ''));
  }
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else if (ch === '"' && cur === '') {
      inQuotes = true;
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function parseCsvLine(line) {
  return parseDelimitedLine(line, detectDelimiter(line));
}

export function findCsvHeader(lines) {
  let bestI = 0;
  let best = [];
  let delim = ',';
  const n = Math.min(lines.length, HEADER_SCAN);
  for (let i = 0; i < n; i += 1) {
    const line = String(lines[i] || '').replace(/^\uFEFF/, '');
    if (!line || line.startsWith('#')) continue;
    const d = detectDelimiter(line);
    const cols = parseDelimitedLine(line, d);
    const filled = cols.filter((c) => String(c).trim()).length;
    if (filled > best.filter((c) => String(c).trim()).length && cols.length >= 2) {
      best = cols;
      bestI = i;
      delim = d;
    }
  }
  return { index: bestI, columns: best, delimiter: delim };
}


function tableFromLines(lines, mode, wholeFile) {
  const { index, columns, delimiter } = findCsvHeader(lines);
  if (columns.length < 2) return null;
  const dataLines = lines.slice(index + 1).filter((l) => l !== '');
  const n = dataLines.length;
  const start = windowStart(n, mode);
  const slice = dataLines.slice(start, start + PEEK_LINES);
  return {
    startRow: wholeFile ? start : null,
    kind: 'csv',
    columns,
    rows: slice.map((line) => parseDelimitedLine(line, delimiter)),
    text: '',
    whole: wholeFile && n <= PEEK_LINES,
    lineCount: wholeFile ? n : null,
    delimiter: delimiter === '\t' ? 'tab' : delimiter,
  };
}

function textFromLines(lines, mode, wholeFile) {
  const n = lines.length;
  const whole = wholeFile && n <= PEEK_LINES;
  let shown = lines;
  let start = 0;
  if (!whole) {
    start = windowStart(n, mode);
    shown = lines.slice(start, start + PEEK_LINES);
  }
  return {
    startRow: wholeFile ? start : null,
    kind: 'text',
    columns: [],
    rows: [],
    text: shown.join('\n'),
    whole,
    lineCount: wholeFile ? n : null,
    delimiter: '',
  };
}

function emptyPeek() {
  return {
    kind: 'text',
    columns: [],
    rows: [],
    text: '(empty file)',
    whole: true,
    lineCount: 0,
    estimated: false,
    delimiter: '',
  };
}

export function peekModeLabel(mode, result) {
  const n = result?.lineCount;
  const csv = result?.kind === 'csv';
  const unit = csv ? 'row' : 'line';
  const plural = (k) => `${k.toLocaleString()} ${unit}${k === 1 ? '' : 's'}`;
  const shown = csv ? (result.rows || []).length : (result.text ? splitLines(result.text).length : 0);
  if (result?.whole && n != null) return plural(n);
  const total = n != null ? `${result.estimated ? 'about ' : ''}${plural(n)}` : null;
  const at = peekAt(mode);
  if (result?.startRow != null && total) {
    return `${unit === 'row' ? 'Rows' : 'Lines'} ${(result.startRow + 1).toLocaleString()}–${(result.startRow + shown).toLocaleString()} of ${total}`;
  }
  const where = at === 0 ? 'first' : at === 1 ? 'last' : `${shown} ${unit}s from ${Math.round(at * 100)}% in`;
  if (at === 0 || at === 1) return total ? `${where === 'first' ? 'First' : 'Last'} ${shown} of ${total}` : `${where} ${shown}`;
  return total ? `${where[0].toUpperCase()}${where.slice(1)}, of ${total}` : where;
}

/** Count newline-terminated records. Large files are estimated from the first MB. */
export async function countLines(file) {
  if (!file?.size) return { count: 0, estimated: false };
  const sampleSize = Math.min(file.size, 1024 * 1024);
  if (file.size > COUNT_EXACT_MAX) {
    const bytes = new Uint8Array(await file.slice(0, sampleSize).arrayBuffer());
    let n = 0;
    for (let i = 0; i < bytes.length; i += 1) if (bytes[i] === 10) n += 1;
    const density = n / Math.max(bytes.length, 1);
    return { count: Math.max(1, Math.round(density * file.size)), estimated: true };
  }
  const chunk = 1024 * 1024;
  let n = 0;
  let last = 0;
  for (let offset = 0; offset < file.size; offset += chunk) {
    const bytes = new Uint8Array(await file.slice(offset, offset + chunk).arrayBuffer());
    for (let i = 0; i < bytes.length; i += 1) {
      if (bytes[i] === 10) n += 1;
      last = bytes[i];
    }
  }
  if (file.size > 0 && last !== 10) n += 1;
  return { count: n, estimated: false };
}

function wantsTable(path) {
  const ext = extOfPath(path);
  return ext === 'csv' || ext === 'txt' || ext === 'tsv';
}

/**
 * @param {File} file
 * @param {'head' | 'tail'} mode
 * @param {string} [path]
 */
export async function peekFile(file, mode = 'head', path = '') {
  const size = file?.size || 0;
  if (!file || size === 0) return emptyPeek();
  const name = String(path || file.name || '');
  const at = peekAt(mode);
  const counted = await countLines(file);

  const attachCount = (result) => {
    if (!result) return result;
    if (result.lineCount != null) {
      return { ...result, estimated: false };
    }
    const lineCount = counted.count
      ? (result.kind === 'csv' ? Math.max(0, counted.count - 1) : counted.count)
      : null;
    return { ...result, lineCount, estimated: counted.estimated };
  };

  if (size <= PEEK_CHUNK * 2) {
    const lines = splitLines(await file.text());
    const result = (wantsTable(name) && tableFromLines(lines, at, true)) || textFromLines(lines, at, true);
    // Small files: the next batch continues by row index.
    const total = result.lineCount ?? 0;
    const end = (result.startRow ?? 0) + (result.kind === 'csv' ? result.rows.length : splitLines(result.text).length);
    return attachCount({ ...result, cursor: end < total ? { index: end } : null });
  }

  // Large files: read whole lines at a byte offset, so the next batch starts exactly after this one.
  const header = wantsTable(name) ? await readHeader(file) : null;
  let batch;
  if (at === 1) {
    batch = await readLastLines(file, PEEK_LINES);
  } else {
    const offset = at === 0 ? header?.dataOffset ?? 0 : Math.floor(size * at);
    batch = await readLinesAt(file, offset, PEEK_LINES, { skipPartial: at !== 0 && offset > 0 });
  }
  const cursor = batch.eof ? null : { offset: batch.endOffset };
  if (header) {
    return attachCount({
      kind: 'csv',
      columns: header.columns,
      rows: batch.lines.map((line) => parseDelimitedLine(line, header.delimiter)),
      text: '',
      whole: false,
      lineCount: null,
      startRow: at === 0 ? 0 : null,
      delimiter: header.delimiter === '\t' ? 'tab' : header.delimiter,
      cursor,
    });
  }
  return attachCount({
    kind: 'text',
    columns: [],
    rows: [],
    text: batch.lines.join('\n'),
    whole: false,
    lineCount: null,
    startRow: at === 0 ? 0 : null,
    delimiter: '',
    cursor,
  });
}

/**
 * The next batch after a peek (scrolling down): `cursor` from peekFile or a previous peekMore.
 * @returns {Promise<{ rows: string[][], lines: string[], cursor: object | null }>}
 */
export async function peekMore(file, path, cursor, count = PEEK_LINES) {
  const name = String(path || file?.name || '');
  if (!file || !cursor) return { rows: [], lines: [], cursor: null };
  const table = wantsTable(name);
  if (cursor.index != null) {
    const all = splitLines(await file.text());
    let lines = all;
    let delimiter = ',';
    if (table) {
      const h = findCsvHeader(all);
      if (h.columns.length >= 2) {
        lines = all.slice(h.index + 1).filter((l) => l !== '');
        delimiter = h.delimiter;
      } else {
        lines = all;
      }
    }
    const picked = lines.slice(cursor.index, cursor.index + count);
    const end = cursor.index + picked.length;
    return {
      lines: picked,
      rows: table ? picked.map((l) => parseDelimitedLine(l, delimiter)) : [],
      cursor: end < lines.length ? { index: end } : null,
    };
  }
  const header = table ? await readHeader(file) : null;
  const batch = await readLinesAt(file, cursor.offset, count);
  return {
    lines: batch.lines,
    rows: header ? batch.lines.map((l) => parseDelimitedLine(l, header.delimiter)) : [],
    cursor: batch.eof ? null : { offset: batch.endOffset },
  };
}

const NL = 10;
const READ_STEP = 256 * 1024;
const lineDecoder = new TextDecoder();

/** Header row, delimiter and the byte offset where data rows start (large delimited files). */
async function readHeader(file) {
  const bytes = new Uint8Array(await file.slice(0, PEEK_CHUNK).arrayBuffer());
  const lines = [];
  const ends = [];
  let start = 0;
  for (let i = 0; i < bytes.length && lines.length < 64; i += 1) {
    if (bytes[i] === NL) {
      lines.push(lineDecoder.decode(bytes.subarray(start, i)).replace(/\r$/, ''));
      ends.push(i + 1);
      start = i + 1;
    }
  }
  const { index, columns, delimiter } = findCsvHeader(lines);
  if (columns.length < 2) return null;
  return { columns, delimiter, dataOffset: ends[index] ?? 0 };
}

/**
 * `count` whole lines starting at byte `offset` (after the first newline when `skipPartial`).
 * Blank lines are skipped. endOffset is the byte just after the last line returned, so the
 * next batch starts exactly there. Lines longer than one read are carried across reads.
 */
async function readLinesAt(file, offset, count, { skipPartial = false } = {}) {
  const lines = [];
  let pos = offset;
  let carry = new Uint8Array(0);
  let skipping = skipPartial;
  let endOffset = offset;
  while (lines.length < count && pos < file.size) {
    const chunk = new Uint8Array(await file.slice(pos, Math.min(file.size, pos + READ_STEP)).arrayBuffer());
    let buf = chunk;
    if (carry.length) {
      buf = new Uint8Array(carry.length + chunk.length);
      buf.set(carry);
      buf.set(chunk, carry.length);
    }
    const base = pos - carry.length; // file offset of buf[0]
    let start = 0;
    for (let i = 0; i < buf.length && lines.length < count; i += 1) {
      if (buf[i] !== NL) continue;
      if (skipping) skipping = false;
      else {
        const text = lineDecoder.decode(buf.subarray(start, i)).replace(/\r$/, '');
        if (text !== '') lines.push(text);
      }
      start = i + 1;
      endOffset = base + start;
    }
    pos += chunk.length;
    carry = lines.length < count ? buf.slice(start) : new Uint8Array(0);
  }
  if (lines.length < count && pos >= file.size && carry.length && !skipping) {
    // The file's last line has no newline.
    const text = lineDecoder.decode(carry).replace(/\r$/, '');
    if (text !== '') lines.push(text);
    endOffset = file.size;
  }
  return { lines, endOffset, eof: endOffset >= file.size };
}

/** The last `count` non-blank lines of a file. */
async function readLastLines(file, count) {
  const offset = Math.max(0, file.size - PEEK_CHUNK);
  const batch = await readLinesAt(file, offset, Number.MAX_SAFE_INTEGER, { skipPartial: offset > 0 });
  return { lines: batch.lines.slice(-count), endOffset: file.size, eof: true };
}

/**
 * Column insights over the whole of a delimited text file, read in chunks (never uploaded).
 * @param {(fraction: number) => void} [onProgress]
 * @returns {Promise<object[] | null>} one profile per column, or null when the file is not a table
 */
export async function profileWholeFile(file, path = '', onProgress = () => {}) {
  const name = String(path || file?.name || '');
  if (!file?.size || !wantsTable(name)) return null;
  const head = splitLines(await file.slice(0, PEEK_CHUNK).text());
  const { index, columns, delimiter } = findCsvHeader(head);
  if (columns.length < 2) return null;
  const accs = columns.map((c) => new ColumnAccumulator(c));
  const CHUNK = 4 * 1024 * 1024;
  const decoder = new TextDecoder();
  let carry = '';
  let lineNo = 0;
  const take = (line) => {
    const i = lineNo;
    lineNo += 1;
    if (i <= index || line === '') return;
    const cells = parseDelimitedLine(line, delimiter);
    for (let c = 0; c < accs.length; c += 1) accs[c].add(cells[c]);
  };
  for (let offset = 0; offset < file.size; offset += CHUNK) {
    const bytes = new Uint8Array(await file.slice(offset, offset + CHUNK).arrayBuffer());
    const text = carry + decoder.decode(bytes, { stream: offset + CHUNK < file.size });
    const lines = text.split(/\r\n|\n|\r/);
    carry = lines.pop();
    for (const line of lines) take(line);
    onProgress(Math.min(1, (offset + CHUNK) / file.size));
    // Let the page repaint between chunks.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (carry) take(carry);
  return accs.map((a) => a.finish());
}

/** Rows between checkpoints in a row index. */
const INDEX_STEP = 1000;

/**
 * Where rows start in a file, for scrolling anywhere in it: a quick pass that only looks for
 * line breaks (no parsing). Keeps the byte offset of every INDEX_STEP-th row. Blank lines are
 * not rows (same rule as readLinesAt).
 * @returns {Promise<{ table: boolean, columns: string[], delimiter: string, count: number, checkpoints: number[] }>}
 */
export async function buildRowIndex(file, path = '', onProgress = () => {}) {
  const name = String(path || file?.name || '');
  const header = wantsTable(name) ? await readHeader(file) : null;
  const start = header ? header.dataOffset : 0;
  const checkpoints = [];
  let count = 0;
  let lineStart = start;
  let content = 0; // bytes on this line other than a trailing \r
  let pendingCr = false;
  const CHUNK = 8 * 1024 * 1024;
  for (let offset = start; offset < file.size; offset += CHUNK) {
    const bytes = new Uint8Array(await file.slice(offset, Math.min(file.size, offset + CHUNK)).arrayBuffer());
    for (let i = 0; i < bytes.length; i += 1) {
      const b = bytes[i];
      if (b === NL) {
        if (content > 0) {
          if (count % INDEX_STEP === 0) checkpoints.push(lineStart);
          count += 1;
        }
        lineStart = offset + i + 1;
        content = 0;
        pendingCr = false;
      } else if (b === 13) {
        if (pendingCr) content += 1;
        pendingCr = true;
      } else {
        if (pendingCr) content += 1;
        pendingCr = false;
        content += 1;
      }
    }
    onProgress(Math.min(1, (offset + CHUNK) / file.size));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (content > 0) {
    if (count % INDEX_STEP === 0) checkpoints.push(lineStart);
    count += 1;
  }
  return {
    table: !!header,
    columns: header?.columns || [],
    delimiter: header?.delimiter || '',
    count,
    checkpoints,
  };
}

/** Rows start … start+count-1 (0-based, data rows only), parsed when the file is a table. */
export async function readRows(file, index, start, count) {
  if (!index || start >= index.count) return [];
  const k = Math.floor(start / INDEX_STEP);
  const skip = start - k * INDEX_STEP;
  const batch = await readLinesAt(file, index.checkpoints[k], skip + Math.min(count, index.count - start));
  const lines = batch.lines.slice(skip);
  return index.table ? lines.map((line) => parseDelimitedLine(line, index.delimiter)) : lines.map((line) => [line]);
}

