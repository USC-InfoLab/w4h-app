/** Reply text and stream helpers for PHI-safe AI chat (see POST /ai/chat in w4h-api). */

const SUGGESTIONS_RE = /```suggestions\b\s*([\s\S]*?)(?:```|$)/gi;

/** ```suggestions body → up to 3 short follow-up questions (JSON array, or one per line). */
function parseSuggestions(body) {
  let items;
  try {
    const parsed = JSON.parse(body);
    items = Array.isArray(parsed) ? parsed : [];
  } catch {
    items = body.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, ''));
  }
  return items
    .filter((s) => typeof s === 'string')
    .map((s) => s.trim().replace(/^["“]|["”]$/g, ''))
    .filter(Boolean)
    .slice(0, 3);
}

/** Split a finished reply into its text and its follow-up suggestions. */
export function parseChatReply(content) {
  const suggestions = [];
  const text = String(content || '').replace(SUGGESTIONS_RE, (_m, body) => {
    suggestions.push(...parseSuggestions(body.trim()));
    return '';
  }).trim();
  return { text, suggestions: suggestions.slice(0, 3) };
}

/** Partial reply to show while it streams: hide the suggestions block, even half-written. */
export function visibleStreamText(text) {
  const t = String(text || '');
  const cut = t.search(/```suggestions/i);
  if (cut !== -1) return t.slice(0, cut).trim();
  // The fence itself may have arrived only in part ("```sugg").
  const tail = t.match(/```([a-z]*)$/i);
  if (tail && 'suggestions'.startsWith(tail[1].toLowerCase())) return t.slice(0, tail.index).trim();
  return t.trim();
}

function parseSseBlock(block) {
  const line = block.split('\n').find((l) => l.startsWith('data:'));
  if (!line) return null;
  try { return JSON.parse(line.slice(5).trim()); } catch { return null; }
}

/** Incremental SSE reader over XHR progress text (the whole response so far on each call). */
export function makeSseReader() {
  let consumed = 0;
  return (fullText) => {
    const end = fullText.lastIndexOf('\n\n');
    if (end < consumed) return [];
    const chunk = fullText.slice(consumed, end);
    consumed = end + 2;
    return chunk.split('\n\n').map(parseSseBlock).filter(Boolean);
  };
}

/** The closing done/error event of a streamed response, or null when the connection dropped. */
export function finalSseEvent(raw) {
  const events = String(raw || '').split('\n\n').map(parseSseBlock).filter(Boolean);
  return events.reverse().find((e) => e.type === 'done' || e.type === 'error') || null;
}

/** Errors sent before the stream starts are JSON, which arrives here as text. */
export function parseErrorData(data) {
  if (typeof data !== 'string') return data;
  try { return JSON.parse(data); } catch { return null; }
}
