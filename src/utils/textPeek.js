/** Read a slice of a dropped File in the browser. Never uploads. */

export const PEEK_LINES = 100;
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

function dropIncompleteLast(lines, truncated) {
  if (!truncated || lines.length < 2) return lines;
  return lines.slice(0, -1);
}

function tableFromLines(lines, mode, wholeFile) {
  const { index, columns, delimiter } = findCsvHeader(lines);
  if (columns.length < 2) return null;
  const dataLines = lines.slice(index + 1).filter((l) => l !== '');
  const n = dataLines.length;
  const slice = mode === 'tail' ? dataLines.slice(-PEEK_LINES) : dataLines.slice(0, PEEK_LINES);
  return {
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
  if (!whole) {
    shown = mode === 'tail' ? lines.slice(-PEEK_LINES) : lines.slice(0, PEEK_LINES);
  }
  return {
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
  const shown = csv ? (result.rows || []).length : (result.text ? splitLines(result.text).length : 0);
  const total = n != null
    ? `${result.estimated ? 'about ' : ''}${n.toLocaleString()} ${unit}${n === 1 ? '' : 's'}`
    : null;
  if (result?.whole && n != null) {
    return `${n.toLocaleString()} ${unit}${n === 1 ? '' : 's'}`;
  }
  const which = mode === 'tail' ? 'Last' : 'First';
  if (total) return `${which} ${shown} of ${total}`;
  return `${which} ${PEEK_LINES} ${csv ? 'rows' : 'lines'}`;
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
  const headMode = mode === 'tail' ? 'tail' : 'head';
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
    if (wantsTable(name)) {
      return attachCount(tableFromLines(lines, headMode, true) || textFromLines(lines, headMode, true));
    }
    return attachCount(textFromLines(lines, headMode, true));
  }

  if (wantsTable(name) && headMode === 'tail') {
    const [headChunk, tailChunk] = await Promise.all([
      file.slice(0, PEEK_CHUNK).text(),
      file.slice(Math.max(0, size - PEEK_CHUNK)).text(),
    ]);
    const headLines = dropIncompleteLast(splitLines(headChunk), true);
    const parsed = tableFromLines(headLines, 'head', false);
    const columns = parsed?.columns || [];
    const delim = parsed?.delimiter === 'tab' ? '\t' : (parsed?.delimiter || ',');
    let tailLines = splitLines(tailChunk);
    if (tailLines.length > 1) tailLines.shift();
    const rows = tailLines.filter((l) => l !== '').slice(-PEEK_LINES).map((line) => parseDelimitedLine(line, delim));
    return attachCount({
      kind: columns.length >= 2 ? 'csv' : 'text',
      columns,
      rows: columns.length >= 2 ? rows : [],
      text: columns.length >= 2 ? '' : tailLines.slice(-PEEK_LINES).join('\n'),
      whole: false,
      lineCount: null,
      delimiter: parsed?.delimiter || '',
    });
  }

  const chunk = headMode === 'tail'
    ? await file.slice(Math.max(0, size - PEEK_CHUNK)).text()
    : await file.slice(0, PEEK_CHUNK).text();
  let lines = splitLines(chunk);
  if (headMode === 'tail' && lines.length > 1) lines.shift();
  else lines = dropIncompleteLast(lines, size > PEEK_CHUNK);
  if (wantsTable(name)) {
    return attachCount(tableFromLines(lines, headMode, false) || textFromLines(lines, headMode, false));
  }
  return attachCount(textFromLines(lines, headMode, false));
}
