<template>
  <div class="phi-chat d-flex flex-column h-100">
    <div
      ref="historyEl"
      class="phi-chat-history flex-grow-1 overflow-auto small px-3 py-2"
      @click="onHistoryClick"
    >
      <div v-if="!available" class="text-muted">
        <p class="mb-2">{{ status?.error || 'AI chat is not configured for this context.' }}</p>
        <p v-if="status?.can_manage_platform" class="mb-0">
          Add a platform Claude key under Settings.
        </p>
        <p v-else-if="status?.can_manage_team" class="mb-0">
          Add a lab Anthropic key under
          <RouterLink :to="labKeySettingsTo">Project settings</RouterLink>,
          or ask a Super admin to provision platform credits.
        </p>
        <p v-else class="mb-0">Ask an Admin to enable AI chat for this team.</p>
      </div>

      <div v-else-if="messages.length === 0" class="text-muted">
        <p class="mb-2 fst-italic">{{ emptyHint }}</p>
        <div class="phi-suggestions" role="group" aria-label="Suggested questions">
          <button
            v-for="sample in sampleQuestions"
            :key="sample"
            type="button"
            class="phi-suggestion"
            :disabled="loading"
            @click="send(sample)"
          >{{ sample }}</button>
        </div>
      </div>

      <div v-for="(msg, i) in messages" :key="i" class="mb-3">
        <template v-if="msg.role === 'user'">
          <div class="d-flex justify-content-end">
            <div class="phi-bubble phi-bubble--user rounded px-3 py-2">{{ msg.content }}</div>
          </div>
          <div v-if="msg.ctx?.pills?.length" class="phi-sent-pills" aria-label="Shared with this question">
            <span v-for="p in msg.ctx.pills" :key="p.key" class="phi-sent-pill" :title="p.title">
              <i :class="p.icon" aria-hidden="true"></i><span class="text-truncate">{{ p.label }}</span>
            </span>
          </div>
        </template>
        <template v-else>
          <div class="d-flex justify-content-start">
            <div
              class="phi-bubble phi-bubble--assistant rounded px-3 py-2"
              v-html="renderChatMarkdown(replies[i].text)"
            ></div>
          </div>
          <ChatAgentTurn
            v-if="turnExtras[turnKey(i)]"
            class="mt-2"
            :steps="turnExtras[turnKey(i)].steps"
            :artifacts="turnExtras[turnKey(i)].artifacts"
          />
          <div
            v-if="available && !loading && i === messages.length - 1 && replies[i].suggestions.length"
            class="phi-suggestions mt-2"
            role="group"
            aria-label="Suggested follow-ups"
          >
            <button
              v-for="s in replies[i].suggestions"
              :key="s"
              type="button"
              class="phi-suggestion"
              @click="send(s)"
            >{{ s }}</button>
          </div>
        </template>
      </div>

      <div v-if="loading" class="mb-3">
        <ChatAgentTurn
          v-if="liveSteps.length"
          class="mb-2"
          :steps="liveSteps"
          :artifacts="liveArtifacts"
          live
        />
        <div
          v-if="streamVisible"
          class="phi-bubble phi-bubble--assistant rounded px-3 py-2 mb-1"
          v-html="renderChatMarkdown(streamVisible)"
        ></div>
        <div class="text-muted small fst-italic" role="status" aria-live="polite">
          <span class="spinner-border spinner-border-sm me-1"></span>{{ streamVisible ? 'Writing…' : 'Thinking…' }}
        </div>
      </div>
    </div>

    <div class="phi-chat-composer-wrap flex-shrink-0">
      <div
        class="phi-chat-composer"
        :class="{ 'is-drop-target': dragOver }"
        @dragover="onDragOver"
        @dragleave.self="dragOver = false"
        @drop="onDrop"
      >
        <div v-if="chips.length || files.length" class="phi-chips" aria-label="Shared with your next question">
          <span v-for="chip in chips" :key="chip.key" class="phi-chip" :title="chip.title">
            <i :class="chip.icon" aria-hidden="true"></i>
            <span class="text-truncate">{{ chip.label }}</span>
            <button
              type="button"
              class="phi-chip-dismiss"
              title="Don't share this with the assistant"
              :aria-label="`Don't share ${chip.title}`"
              @click="dismissChip(chip.key)"
            ><i class="bi bi-x" aria-hidden="true"></i></button>
          </span>
          <span v-for="(f, fi) in files" :key="`file-${fi}`" class="phi-chip" :title="f.name">
            <i class="bi bi-file-earmark-text" aria-hidden="true"></i>
            <span class="text-truncate">{{ f.name }}</span>
            <button
              type="button"
              class="phi-chip-dismiss"
              title="Remove file"
              :aria-label="`Remove ${f.name}`"
              @click="files.splice(fi, 1)"
            ><i class="bi bi-x" aria-hidden="true"></i></button>
          </span>
        </div>
        <input ref="fileInputEl" type="file" class="d-none" multiple accept=".txt,.md" @change="onFilesPicked">
        <textarea
          ref="inputEl"
          v-model="input"
          class="phi-chat-composer-input"
          rows="1"
          :placeholder="placeholder"
          :disabled="!available"
          title="Enter to send · Shift+Enter for a new line · ↑ / ↓ for earlier questions"
          @input="onComposerInput"
          @keydown="onInputKeydown"
          @paste="onPaste"
        ></textarea>
        <div class="d-flex align-items-center">
          <div ref="addMenuWrap" class="phi-add" @keydown.esc.stop="addMenuOpen = false">
            <button
              type="button"
              class="phi-add-btn"
              :aria-expanded="addMenuOpen"
              title="Add files or context"
              aria-label="Add files or context"
              :disabled="!available"
              @click="addMenuOpen = !addMenuOpen"
            ><i class="bi bi-plus-lg" aria-hidden="true"></i></button>
            <div v-if="addMenuOpen" class="phi-add-menu shadow-sm">
              <button type="button" class="phi-add-item" @click="pickFiles">
                <i class="bi bi-upload" aria-hidden="true"></i><span>Upload text or Markdown</span>
              </button>
              <div class="phi-add-heading">Add context</div>
              <div v-if="!removedChips.length" class="phi-add-note">Everything on this page is already shared.</div>
              <button
                v-for="chip in removedChips"
                :key="chip.key"
                type="button"
                class="phi-add-item"
                @click="restoreChip(chip.key)"
              ><i :class="chip.icon" aria-hidden="true"></i><span class="text-truncate">{{ chip.title }}</span></button>
            </div>
          </div>
          <button
            type="button"
            class="phi-add-btn ms-auto me-1"
            :class="{ 'phi-mic-on': listening }"
            :disabled="!available || loading || preparing"
            :title="micTitle"
            :aria-label="micTitle"
            :aria-pressed="listening"
            @click="toggleDictation"
          >
            <span v-if="preparing" class="spinner-border spinner-border-sm" aria-hidden="true"></span>
            <i v-else :class="listening ? 'bi bi-mic-fill' : 'bi bi-mic'" aria-hidden="true"></i>
          </button>
          <button
            v-if="loading"
            type="button"
            class="phi-chat-send"
            title="Stop (Esc)"
            aria-label="Stop the answer"
            @click="stopAnswer"
          ><i class="bi bi-stop-fill" aria-hidden="true"></i></button>
          <button
            v-else
            type="button"
            class="phi-chat-send"
            :disabled="!available || (!input.trim() && !files.length)"
            title="Send (Enter)"
            @click="send()"
          >
            <i class="bi bi-arrow-up"></i>
          </button>
        </div>
      </div>
      <div v-if="speechError" class="text-muted small mt-1" role="status">{{ speechError }}</div>
      <div v-if="review" class="alert py-2 px-3 small mt-2 mb-0" :class="review.canSend ? 'alert-warning' : 'alert-danger'" role="alert">
        <div class="fw-semibold">{{ review.message }}</div>
        <ul class="mb-2 ps-3">
          <li v-for="(f, fi) in review.findings" :key="fi">
            {{ PHI_REASONS[f.reason] || f.reason }}: <code>{{ f.match }}</code> in {{ f.where }}
          </li>
        </ul>
        <button type="button" class="btn btn-sm btn-primary me-2" @click="editReviewed">Edit</button>
        <button
          v-if="review.canSend"
          type="button"
          class="btn btn-sm btn-outline-secondary"
          @click="send(review.text, { confirmed: true, reviewedFiles: review.files })"
        >Not PHI, send anyway</button>
      </div>
      <div v-if="error" class="text-danger small mt-1" role="alert">
        <div>{{ error }}</div>
        <pre v-if="errorDetail" class="phi-error-detail mb-0 mt-1">{{ errorDetail }}</pre>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { api, authHeaders } from '@/utils/api';
import { useChatStore } from '@/stores/chat';
import { useUserStore } from '@/stores/user';
import { useUIStore } from '@/stores/ui';
import { useTeamContext } from '@/composables/useTeamContext';
import { canAccessAdminUi } from '@/utils/roles';
import { useDictation } from '@/composables/useDictation';
import ChatAgentTurn from '@/components/ChatAgentTurn.vue';
import { renderChatMarkdown, rewriteChatHref } from '@/utils/chatMarkdown';
import {
  finalSseEvent, makeSseReader, parseChatReply, parseErrorData, visibleStreamText,
} from '@/utils/chatReply';

const samples = {
  app: [
    'How do I invite a student to my project?',
    'How do I import Fitbit CSV into my team catalog?',
    'Help me draft wearable-data privacy language for IRB.',
    'Give a notebook snippet to plot a mapped heart-rate column.',
  ],
  // In a project the assistant can look at the data (ADR-034): it sees summaries, you see the rows.
  project: [
    'What data does this project have?',
    'Average heart rate per subject per day, as a table.',
    'Compute METs per minute from calories and keep them as a signal.',
  ],
  admin: [
    'How do I set up SMTP for the platform?',
    'How do I approve an access request?',
    'How do I add a Contribution to the catalog?',
  ],
};

const chatStore = useChatStore();
const userStore = useUserStore();
const uiStore = useUIStore();
const route = useRoute();
const router = useRouter();
const { activeProject } = useTeamContext();
const { user } = storeToRefs(userStore);
const { status, activeMessages, activeConversation } = storeToRefs(chatStore);

const input = ref('');
const loading = ref(false);
const error = ref('');
const errorDetail = ref('');
const streamText = ref('');
// Agent steps and their results (tables, confirm cards) for this session only: row values are
// never stored in the conversation or sent back to the model.
const liveSteps = ref([]);
const liveArtifacts = ref([]);
const turnExtras = ref({});
function turnKey(i) {
  return `${activeConversation.value?.id || ''}:${i}`;
}
// Text files for the next question only; w4h-api scans them and rejects data rows.
const MAX_FILES = 5;
const MAX_FILE_BYTES = 100_000;
const files = ref([]);
const fileInputEl = ref(null);
const dragOver = ref(false);
const {
  listening, preparing, error: speechError, toggle: toggleDictation, cancel: cancelDictation,
} = useDictation(input, { onText: () => { recallIndex.value = -1; nextTick(resizeInput); } });
const micTitle = computed(() => {
  if (preparing.value) return 'Downloading the on-device speech model…';
  return listening.value ? 'Stop dictation' : 'Dictate (audio stays on this device)';
});
// What the PHI filter found in a question that was not sent: { text, files, message, findings, canSend }.
const review = ref(null);
const PHI_REASONS = {
  email: 'Email address',
  ssn: 'Social Security number',
  mrn: 'Medical record number',
  subject_id: 'Subject identifier',
  gps: 'Coordinates',
  mrn_mention: 'Possible medical record',
  long_identifier: 'Long number (possible identifier)',
  raw_signal_or_location: 'Possible raw samples or location',
};
const addMenuOpen = ref(false);
const addMenuWrap = ref(null);
const dismissed = ref(new Set());
const historyEl = ref(null);
const inputEl = ref(null);

const isAdminUI = computed(() => canAccessAdminUi(user.value?.role, user.value?.caps));
const labKeySettingsTo = computed(() => {
  const p = activeProject.value;
  if (!p) return { name: 'home' };
  return {
    name: 'adminProjectsEdit',
    params: { id: p.slug || p.id },
    query: { tab: 'settings' },
  };
});
const messages = computed(() => activeMessages.value);
// Suggestion blocks become buttons, so replies are split before rendering.
const replies = computed(() => messages.value.map((m) => parseChatReply(m.content)));
const streamVisible = computed(() => visibleStreamText(streamText.value));
const available = computed(() => !!status.value?.available);

const emptyHint = computed(() => (isAdminUI.value
  ? 'Ask how to set up and run the platform. For example:'
  : 'Ask about using W4H, importing data, IRB drafting or analysis. For example:'));
const sampleQuestions = computed(() => {
  if (isAdminUI.value) return samples.admin;
  return activeProject.value?.id ? samples.project : samples.app;
});
const placeholder = 'Ask anything about W4H…';

/** "adminProjectsEdit" → "Admin projects edit". */
const routeLabel = computed(() => {
  const words = String(route.name || '').replace(/([A-Z])/g, ' $1').toLowerCase().trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : route.path;
});

const contextItems = computed(() => {
  const p = activeProject.value;
  // Shell and team are always sent (they select the role rules and the API key), so they are not pills.
  const items = [];
  const add = (key, icon, label, title) => items.push({ key, icon, label, title });
  if (route.path) add('route', 'bi bi-window', routeLabel.value, `Page: ${route.path}`);
  if (p?.name) add('project', 'bi bi-folder', p.name, `Project: ${p.name}`);
  if (route.name === 'docs' && route.params.slug) {
    add('doc', 'bi bi-book', String(route.params.slug), `Help: ${route.params.slug}`);
  }
  if (route.name === 'contributionDetail' && route.params.slug) {
    add('contribution', 'bi bi-box-seam', route.params.slug, `Contribution: ${route.params.slug}`);
  }
  return items;
});
const chips = computed(() => contextItems.value.filter((c) => !dismissed.value.has(c.key)));
const removedChips = computed(() => contextItems.value.filter((c) => dismissed.value.has(c.key)));

function dismissChip(key) {
  dismissed.value = new Set([...dismissed.value, key]);
}

function restoreChip(key) {
  dismissed.value = new Set([...dismissed.value].filter((k) => k !== key));
  addMenuOpen.value = false;
}

async function addFiles(list) {
  error.value = '';
  for (const file of Array.from(list || [])) {
    if (!/\.(txt|md)$/i.test(file.name)) {
      error.value = `${file.name}: only text (.txt) and Markdown (.md) files. Images, PDFs and data files cannot be checked for PHI.`;
    } else if (files.value.length >= MAX_FILES) {
      error.value = `Attach up to ${MAX_FILES} files per question.`;
    } else if (file.size > MAX_FILE_BYTES) {
      error.value = `${file.name} is too long (100 KB at most).`;
    } else {
      try {
        files.value.push({ name: file.name, text: await file.text() });
      } catch {
        error.value = `Could not read ${file.name}.`;
      }
    }
  }
}

function pickFiles() {
  addMenuOpen.value = false;
  fileInputEl.value?.click();
}

async function onFilesPicked(event) {
  await addFiles(event.target.files);
  event.target.value = '';
  inputEl.value?.focus();
}

function onPaste(event) {
  if (!event.clipboardData?.files?.length) return;
  event.preventDefault();
  addFiles(event.clipboardData.files);
}

function onDragOver(event) {
  if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
  event.preventDefault();
  dragOver.value = true;
}

function onDrop(event) {
  dragOver.value = false;
  if (!event.dataTransfer?.files?.length) return;
  event.preventDefault();
  if (available.value) addFiles(event.dataTransfer.files);
}

function closeAddMenuOnOutside(event) {
  if (addMenuOpen.value && !addMenuWrap.value?.contains(event.target)) addMenuOpen.value = false;
}

// Each question remembers where it was asked, so the assistant can be told when the user
// moves to another project or shell mid-conversation. Removed pills are never recorded.
function questionContext() {
  const p = activeProject.value;
  const skip = dismissed.value;
  return {
    shell: isAdminUI.value ? 'admin' : 'app',
    team_name: p?.teamName || null,
    project_name: skip.has('project') ? null : (p?.name || null),
    pills: chips.value.map(({ key, icon, label, title }) => ({ key, icon, label, title })),
  };
}

function changedContext(prev, now) {
  if (!prev) return null;
  const same = ['shell', 'team_name', 'project_name'].every((k) => prev[k] === now[k]);
  return same ? null : { shell: prev.shell, team_name: prev.team_name, project_name: prev.project_name };
}

function onHistoryClick(event) {
  const a = event.target.closest?.('a');
  if (!a || !historyEl.value?.contains(a)) return;
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (a.target === '_blank') return;
  const href = a.getAttribute('href');
  if (!href || href.startsWith('#') || href.startsWith('mailto:')) return;
  if (/^https?:\/\//i.test(href)) return;
  if (!href.startsWith('/')) return;
  event.preventDefault();
  router.push(rewriteChatHref(href));
}

function contextPayload() {
  const skip = dismissed.value;
  return {
    shell: isAdminUI.value ? 'admin' : 'app',
    route: skip.has('route') ? '' : route.fullPath,
    team_id: (uiStore.activeTeamId || activeProject.value?.teamId || null),
    team_name: activeProject.value?.teamName || null,
    project_id: skip.has('project') ? null : (activeProject.value?.id || uiStore.activeProjectId || null),
    doc_slug: skip.has('doc') ? null : (route.name === 'docs' ? route.params.slug : null),
    contribution_slug: skip.has('contribution')
      ? null
      : (route.name === 'contributionDetail' ? route.params.slug : null),
  };
}

async function refreshStatus() {
  try {
    await chatStore.fetchStatus(contextPayload());
  } catch {
    chatStore.status = {
      available: false,
      error: 'Could not load AI status.',
    };
  }
}

function resizeInput() {
  const el = inputEl.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
}

// Terminal-style recall of earlier questions in this conversation: ↑ / ↓ in the composer.
// -1 = not browsing; otherwise an index into userQuestions (0 = oldest).
const recallIndex = ref(-1);
let recallDraft = '';
const userQuestions = computed(() => (messages.value || [])
  .filter((m) => m.role === 'user' && String(m.content || '').trim())
  .map((m) => String(m.content)));

function setInputFromRecall(text) {
  input.value = text;
  nextTick(() => {
    resizeInput();
    const el = inputEl.value;
    if (el) el.setSelectionRange(text.length, text.length);
  });
}

function recallPrevious() {
  const list = userQuestions.value;
  if (!list.length) return false;
  if (recallIndex.value === -1) {
    recallDraft = input.value;
    recallIndex.value = list.length - 1;
  } else if (recallIndex.value > 0) {
    recallIndex.value -= 1;
  } else {
    return true; // already at the oldest question
  }
  setInputFromRecall(list[recallIndex.value]);
  return true;
}

function recallNext() {
  if (recallIndex.value === -1) return false;
  const list = userQuestions.value;
  if (recallIndex.value < list.length - 1) {
    recallIndex.value += 1;
    setInputFromRecall(list[recallIndex.value]);
  } else {
    recallIndex.value = -1;
    setInputFromRecall(recallDraft);
  }
  return true;
}

function onComposerInput() {
  recallIndex.value = -1; // editing a recalled question makes it the new draft
  resizeInput();
}

function onInputKeydown(e) {
  if (e.isComposing) return;
  if (e.key === 'Escape' && loading.value) {
    e.preventDefault();
    e.stopPropagation();
    stopAnswer();
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send();
    return;
  }
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const el = e.target;
  const caret = el.selectionStart;
  const collapsed = caret === el.selectionEnd;
  // Only when the caret is on the first / last line, so ↑ / ↓ still move inside multi-line text.
  if (e.key === 'ArrowUp' && collapsed && !input.value.slice(0, caret).includes('\n')) {
    if (recallPrevious()) e.preventDefault();
  } else if (e.key === 'ArrowDown' && collapsed && !input.value.slice(caret).includes('\n')) {
    if (recallNext()) e.preventDefault();
  } else if (e.key === 'Escape' && recallIndex.value !== -1) {
    e.preventDefault();
    e.stopPropagation();
    recallIndex.value = -1;
    setInputFromRecall(recallDraft);
  }
}

watch(() => activeConversation.value?.id, () => {
  recallIndex.value = -1;
  recallDraft = '';
});

// The decision covers exactly the text and files that were checked.
watch([input, files], () => { review.value = null; }, { deep: true });

function editReviewed() {
  const { text, files: checked } = review.value;
  input.value = text;
  files.value = checked;
  review.value = null;
  nextTick(() => {
    resizeInput();
    inputEl.value?.focus();
  });
}

let answerAbort = null;
let stoppedByUser = false;
let mounted = true;

/** Stop the answer being written: keeps the text so far, or gives the question back to edit. */
function stopAnswer() {
  if (!loading.value || !answerAbort) return;
  stoppedByUser = true;
  answerAbort.abort();
}

function scrollToBottom() {
  if (historyEl.value) historyEl.value.scrollTop = historyEl.value.scrollHeight;
}

function nearBottom() {
  const el = historyEl.value;
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 60;
}

function onStreamEvent(ev) {
  if (ev.type === 'tool_start') {
    liveSteps.value = [...liveSteps.value, { id: ev.id, name: ev.name, pending: true }];
    if (nearBottom()) nextTick(scrollToBottom);
    return;
  }
  if (ev.type === 'tool_end') {
    const step = { id: ev.id, name: ev.name, ok: ev.ok, summary: ev.summary, ms: ev.ms };
    const idx = liveSteps.value.findIndex((x) => x.id === ev.id);
    liveSteps.value = idx >= 0
      ? liveSteps.value.map((x, j) => (j === idx ? step : x))
      : [...liveSteps.value, step];
    if (ev.ui) liveArtifacts.value = [...liveArtifacts.value, { ...ev.ui, tool: ev.name, step_id: ev.id }];
    if (nearBottom()) nextTick(scrollToBottom);
    return;
  }
  if (ev.type !== 'delta') return;
  const follow = nearBottom(); // do not pull back someone reading earlier text
  streamText.value += ev.text || '';
  if (follow) nextTick(scrollToBottom);
}

async function postChat(payload) {
  const readEvents = makeSseReader();
  try {
    const res = await api.post('ai/chat', { ...payload, stream: true }, {
      ...authHeaders(),
      signal: answerAbort.signal,
      responseType: 'text',
      onDownloadProgress: (e) => {
        const xhr = e?.event?.target;
        if (xhr?.status !== 200) return;
        readEvents(xhr.responseText || '').forEach(onStreamEvent);
      },
    });
    const done = finalSseEvent(res.data);
    if (!done) throw new Error('The connection dropped before the answer finished.');
    if (done.type === 'error') {
      const err = new Error(done.error || 'Chat failed');
      err.response = { data: done };
      throw err;
    }
    return done;
  } catch (err) {
    if (err.response) err.response.data = parseErrorData(err.response.data);
    throw err;
  }
}

/** Attach this answer's steps and results to its message (index = count - 1). */
function keepAgentTurn(convId, messageCount) {
  if (!liveSteps.value.length && !liveArtifacts.value.length) return;
  turnExtras.value = {
    ...turnExtras.value,
    [`${convId}:${messageCount - 1}`]: {
      steps: liveSteps.value.map((x) => ({ ...x, pending: false })),
      artifacts: liveArtifacts.value,
    },
  };
}

async function send(preset, { confirmed = false, reviewedFiles = null } = {}) {
  // A clicked suggestion leaves the draft and its files in place.
  const sentFiles = reviewedFiles || (preset ? [] : [...files.value]);
  const text = String(preset || input.value || '').trim()
    || (sentFiles.length ? 'Please look at the attached file.' : '');
  if (!text || loading.value || !available.value) return;
  const conv = chatStore.activeConversation;
  if (!conv) return;

  cancelDictation();
  const ctx = questionContext();
  ctx.pills.push(...sentFiles.map((f, i) => ({
    key: `file-${i}`, icon: 'bi bi-file-earmark-text', label: f.name, title: `File: ${f.name}`,
  })));
  const askedFrom = [...(conv.messages || [])].reverse().find((m) => m.role === 'user')?.ctx;

  error.value = '';
  errorDetail.value = '';
  review.value = null;
  let found = null;
  if (!preset || (confirmed && input.value.trim() === text)) {
    input.value = '';
    files.value = [];
  }
  recallIndex.value = -1;
  recallDraft = '';
  nextTick(resizeInput);
  streamText.value = '';
  liveSteps.value = [];
  liveArtifacts.value = [];
  addMenuOpen.value = false;
  conv.messages = [...(conv.messages || []), { role: 'user', content: text, ctx }];
  loading.value = true;
  stoppedByUser = false;
  answerAbort = new AbortController();
  await nextTick();
  scrollToBottom();

  try {
    const payload = {
      conversation_id: conv.id,
      messages: conv.messages.map(({ role, content }) => ({ role, content })),
      previous_context: changedContext(askedFrom, ctx),
      ...contextPayload(),
    };
    if (sentFiles.length) payload.attachments = sentFiles;
    if (confirmed) payload.confirm_not_phi = true;
    const done = await postChat(payload);
    // Closed or switched tabs while waiting: store the answer without pulling the user back.
    if (done.conversation) chatStore.applyConversation(done.conversation, { activate: mounted });
    keepAgentTurn(conv.id, done.conversation?.messages?.length ?? conv.messages.length + 1);
    if (mounted) await refreshStatus();
  } catch (err) {
    const partial = stoppedByUser ? streamVisible.value : '';
    if (partial || (stoppedByUser && liveSteps.value.length)) {
      conv.messages = [...conv.messages, { role: 'assistant', content: `${partial}\n\n_Stopped._`.trim() }];
      keepAgentTurn(conv.id, conv.messages.length);
    } else {
      conv.messages = conv.messages.slice(0, -1);
      // Nothing was answered: give the question back so it can be edited and resent.
      if (!input.value.trim()) input.value = text;
      if (!files.value.length) files.value = sentFiles;
      const data = err.response?.data;
      if (data?.findings?.length) {
        found = {
          text, files: sentFiles, message: data.error, findings: data.findings, canSend: data.code === 'PHI_REVIEW',
        };
      } else if (!stoppedByUser) {
        error.value = err.response?.data?.error || err.message || 'Chat failed';
        errorDetail.value = err.response?.data?.error_detail || '';
      }
    }
  } finally {
    loading.value = false;
    streamText.value = '';
    liveSteps.value = [];
    liveArtifacts.value = [];
    answerAbort = null;
    await nextTick();
    // After the watcher above has seen the question go back into the box.
    review.value = found;
    if (mounted) {
      resizeInput();
      scrollToBottom();
      inputEl.value?.focus();
    }
  }
}

watch(() => [route.fullPath, uiStore.activeTeamId, uiStore.activeProjectId], () => {
  dismissed.value = new Set();
  refreshStatus();
});

watch(activeConversation, async () => {
  await nextTick();
  if (historyEl.value) historyEl.value.scrollTop = historyEl.value.scrollHeight;
});

onMounted(() => {
  document.addEventListener('mousedown', closeAddMenuOnOutside);
  refreshStatus();
});

onBeforeUnmount(() => {
  mounted = false;
  document.removeEventListener('mousedown', closeAddMenuOnOutside);
});
</script>

<style scoped>
.phi-chat {
  min-height: 0;
}
.phi-chat-history {
  min-height: 0;
}
.phi-bubble {
  max-width: 90%;
  text-align: left;
}
.phi-bubble--user {
  background: var(--bs-primary);
  color: var(--bs-white);
}
.phi-bubble--assistant {
  border: 1px solid var(--bs-border-color);
  background: var(--bs-body-bg);
}
.phi-bubble--assistant :deep(> *:first-child) {
  margin-top: 0;
}
.phi-bubble--assistant :deep(> *:last-child) {
  margin-bottom: 0;
}
.phi-bubble--assistant :deep(h1),
.phi-bubble--assistant :deep(h2),
.phi-bubble--assistant :deep(h3) {
  font-size: 1rem;
  font-weight: 600;
  margin: 0.65rem 0 0.35rem;
}
.phi-bubble--assistant :deep(p) {
  margin-bottom: 0.5rem;
}
.phi-bubble--assistant :deep(ul),
.phi-bubble--assistant :deep(ol) {
  padding-left: 1.25rem;
  margin-bottom: 0.5rem;
}
.phi-bubble--assistant :deep(pre) {
  font-size: 0.8em;
  padding: 0.5rem 0.65rem;
  overflow-x: auto;
  border-radius: 0.35rem;
  background: var(--bs-secondary-bg);
  margin-bottom: 0.5rem;
}
.phi-bubble--assistant :deep(code) {
  font-size: 0.85em;
}
.phi-bubble--assistant :deep(a) {
  word-break: break-word;
}
.phi-suggestions {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.35rem;
}
.phi-suggestion {
  border: 1px solid var(--bs-border-color);
  border-radius: 1rem;
  background: var(--bs-body-bg);
  color: var(--bs-body-color);
  padding: 0.25rem 0.75rem;
  text-align: left;
}
.phi-suggestion:hover:not(:disabled),
.phi-suggestion:focus-visible {
  border-color: var(--bs-primary);
  background: var(--bs-secondary-bg);
}
.phi-sent-pills {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.25rem 0.5rem;
  margin-top: 0.2rem;
  font-size: 0.7rem;
  color: var(--bs-secondary-color);
}
.phi-sent-pill,
.phi-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  min-width: 0;
  max-width: 13rem;
}
.phi-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  margin-bottom: 0.4rem;
}
.phi-chip {
  border: 1px solid var(--bs-border-color);
  border-radius: 0.5rem;
  background: var(--bs-body-bg);
  padding: 0.05rem 0.4rem;
  font-size: 0.75rem;
}
.phi-chip-dismiss,
.phi-add-btn {
  border: none;
  background: transparent;
  color: var(--bs-secondary-color);
  padding: 0;
  line-height: 1;
}
.phi-chat-composer.is-drop-target {
  border-color: var(--bs-primary);
}
.phi-mic-on {
  color: var(--bs-danger);
}
.phi-add-heading,
.phi-add-note {
  padding: 0.3rem 0.5rem 0.1rem;
  font-size: 0.75rem;
  color: var(--bs-secondary-color);
}
.phi-add-heading {
  font-weight: 600;
}
.phi-add {
  position: relative;
}
.phi-add-btn {
  width: 1.75rem;
  height: 1.75rem;
}
.phi-add-menu {
  position: absolute;
  bottom: 100%;
  left: 0;
  z-index: 5;
  width: 15rem;
  padding: 0.25rem;
  border: 1px solid var(--bs-border-color);
  border-radius: 0.5rem;
  background: var(--bs-body-bg);
}
.phi-add-item {
  display: flex;
  gap: 0.5rem;
  width: 100%;
  border: none;
  border-radius: 0.35rem;
  background: transparent;
  color: var(--bs-body-color);
  padding: 0.3rem 0.5rem;
  font-size: 0.8rem;
  text-align: left;
}
.phi-add-item:hover,
.phi-add-item:focus-visible {
  background: var(--bs-secondary-bg);
}
.phi-error-detail {
  white-space: pre-wrap;
  font-size: 0.75rem;
}
.phi-chat-composer-wrap {
  padding: 0.5rem 0.75rem 0.75rem;
}
.phi-chat-composer {
  border: 1px solid var(--bs-border-color);
  border-radius: 0.75rem;
  background: var(--bs-secondary-bg);
  padding: 0.5rem 0.65rem 0.45rem;
}
.phi-chat-composer-input {
  width: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--bs-body-color);
  resize: none;
  min-height: 1.5rem;
  max-height: 10rem;
  font-size: 0.875rem;
  line-height: 1.45;
}
.phi-chat-send {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  border: none;
  border-radius: 50%;
  background: var(--bs-primary);
  color: var(--bs-white);
}
.phi-chat-send:disabled {
  opacity: 0.4;
}
</style>
