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
        <!-- Shown until closed; WELCOME_VERSION brings it back when these rules change. -->
        <section v-if="showWelcome" class="phi-welcome" aria-labelledby="phi-welcome-title">
          <div class="d-flex align-items-center gap-2 mb-2">
            <img class="phi-welcome-icon" src="/w4h-light.svg" alt="" />
            <h6 id="phi-welcome-title" class="mb-0 flex-grow-1">Your W4H assistant</h6>
            <button type="button" class="btn-close btn-sm" aria-label="Close this introduction" @click="closeWelcome"></button>
          </div>
          <ul class="phi-welcome-list">
            <li>
              <strong>What it sees.</strong> Your question, your role and team, and what is shown as chips
              below. For files you drop, only headers, column types and sizes. Query results stay on your
              screen: it gets column names and summary numbers, never rows. Text that looks identifiable is
              stopped before sending, for you to review.
            </li>
            <li>
              <strong>What it does.</strong> In <strong>Agent</strong> it looks up your catalog and stats and
              proposes actions you confirm. <strong>Ask</strong> only answers. Importers, SQL and pages it drafts
              stay private to your team until you submit them.
            </li>
            <li>
              <strong>Who pays.</strong> Your lab's Anthropic key or platform credits. Type <code>/usage</code>
              to see your quota. <strong>Auto</strong> picks a model for each question; choose one to force it.
            </li>
            <li>
              <strong>Check its work.</strong> It can be wrong: compare numbers with your data before you use
              them. Do not paste participant data.
            </li>
          </ul>
          <RouterLink :to="{ name: 'docs', params: { slug: 'ai-chat' } }" class="small">How the PHI-safe chat works</RouterLink>
        </section>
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
          <div v-if="turnModels[turnKey(i)]" class="phi-answered-by">
            Auto · {{ modelName(turnModels[turnKey(i)]) }}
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
          v-if="streamThinking"
          class="phi-thinking"
          role="status"
          aria-live="polite"
        >{{ streamThinking }}</div>
        <div
          v-if="streamVisible"
          class="phi-bubble phi-bubble--assistant rounded px-3 py-2 mb-1"
          v-html="renderChatMarkdown(streamVisible)"
        ></div>
        <div
          v-if="!streamThinking && !streamVisible"
          class="text-muted small"
          role="status"
          aria-live="polite"
        >
          <span class="spinner-border spinner-border-sm me-1"></span>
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
          <span v-for="(f, fi) in files" :key="`file-${fi}`" class="phi-chip" :title="f.dump ? `Profile of ${f.name} (headers only)` : f.name">
            <i :class="f.dump ? 'bi bi-file-earmark-spreadsheet' : 'bi bi-file-earmark-text'" aria-hidden="true"></i>
            <span class="text-truncate">{{ f.dump ? `Profile: ${f.name}` : f.name }}</span>
            <button
              type="button"
              class="phi-chip-dismiss"
              title="Remove file"
              :aria-label="`Remove ${f.name}`"
              @click="files.splice(fi, 1)"
            ><i class="bi bi-x" aria-hidden="true"></i></button>
          </span>
        </div>
        <input ref="fileInputEl" type="file" class="d-none" multiple accept=".txt,.md,.csv,.tsv,.zip,text/csv,application/zip" @change="onFilesPicked">
        <input ref="folderInputEl" type="file" class="d-none" multiple webkitdirectory @change="onFilesPicked">
        <div v-if="slashHits.length" class="phi-slash-menu shadow-sm" role="listbox" aria-label="Slash commands">
          <button
            v-for="(cmd, i) in slashHits"
            :key="cmd.id"
            type="button"
            class="phi-add-item"
            :class="{ 'is-on': i === slashIndex }"
            role="option"
            :aria-selected="i === slashIndex"
            @mousedown.prevent
            @click.prevent="runSlash(cmd.id)"
          >
            <span>
              <strong>{{ cmd.name }}</strong>
              <span class="phi-pick-hint">{{ cmd.hint }}</span>
            </span>
          </button>
        </div>
        <div class="phi-composer-row">
        <textarea
          ref="inputEl"
          v-model="input"
          class="phi-chat-composer-input"
          rows="1"
          :placeholder="placeholder"
          title="Enter to send · Shift+Enter for a new line · ↑ / ↓ for earlier questions · /usage for quota"
          @input="onComposerInput"
          @keydown="onInputKeydown"
          @paste="onPaste"
        ></textarea>
          <!-- Dictation: pinned to the composer's top-right corner. -->
          <button
            type="button"
            class="phi-add-btn phi-mic-btn"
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
        </div>
        <div ref="pickBarEl" class="d-flex align-items-center gap-1">
          <div ref="addMenuWrap" class="phi-add" @keydown.esc.stop="addMenuOpen = false">
            <button
              type="button"
              class="phi-add-btn"
              :aria-expanded="addMenuOpen"
              title="Add files or context"
              aria-label="Add files or context"
              :disabled="!available"
              @click="pickOpen = ''; addMenuOpen = !addMenuOpen"
            ><i class="bi bi-plus-lg" aria-hidden="true"></i></button>
            <div v-if="addMenuOpen" class="phi-add-menu shadow-sm">
              <button type="button" class="phi-add-item" @click="pickFiles">
                <i class="bi bi-upload" aria-hidden="true"></i><span>Choose files (text, CSV, or zip)</span>
              </button>
              <button type="button" class="phi-add-item" @click="pickFolder">
                <i class="bi bi-folder2-open" aria-hidden="true"></i><span>Choose folder</span>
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
          <div class="phi-pick ms-auto" @keydown.esc.stop="pickOpen = ''">
            <button
              type="button"
              class="phi-pick-btn"
              :aria-expanded="pickOpen === 'kind'"
              title="Agent can look up data and propose actions. Ask only answers."
              :disabled="!available"
              @click="togglePick('kind')"
            >
              {{ selectedKind === 'ask' ? 'Ask' : 'Agent' }}
              <i class="bi bi-chevron-down" aria-hidden="true"></i>
            </button>
            <div v-if="pickOpen === 'kind'" ref="pickMenuEl" class="phi-add-menu phi-pick-menu shadow-sm" :style="pickMenuStyle" @mousedown.stop>
              <button type="button" class="phi-add-item" :class="{ 'is-on': selectedKind !== 'ask' }" @click="chooseKind('agent')">
                <span><strong>Agent</strong><span class="phi-pick-hint">Look up data and propose actions</span></span>
              </button>
              <button type="button" class="phi-add-item" :class="{ 'is-on': selectedKind === 'ask' }" @click="chooseKind('ask')">
                <span><strong>Ask</strong><span class="phi-pick-hint">Answer only, no tools</span></span>
              </button>
            </div>
          </div>
          <div class="phi-pick" @keydown.esc.stop="pickOpen = ''">
            <button
              type="button"
              class="phi-pick-btn"
              :aria-expanded="pickOpen === 'model'"
              title="Claude model for this chat"
              :disabled="!modelOptions.length"
              @click="togglePick('model')"
            >
              {{ currentModelLabel }}
              <i class="bi bi-chevron-down" aria-hidden="true"></i>
            </button>
            <div v-if="pickOpen === 'model'" ref="pickMenuEl" class="phi-add-menu phi-pick-menu shadow-sm" :style="pickMenuStyle" @mousedown.stop>
              <button
                v-for="m in modelOptions"
                :key="m.id"
                type="button"
                class="phi-add-item"
                :class="{ 'is-on': selectedModel === m.id }"
                @click="chooseModel(m.id)"
              >
                <span v-if="m.hint || m.description"><strong>{{ shortModelName(m) }}</strong><span class="phi-pick-hint">{{ m.hint || m.description }}</span></span>
                <template v-else>{{ shortModelName(m) }}</template>
              </button>
            </div>
          </div>
          <div v-if="effortOptions.length" class="phi-pick" @keydown.esc.stop="pickOpen = ''">
            <button
              type="button"
              class="phi-pick-btn"
              :aria-expanded="pickOpen === 'effort'"
              title="How much effort Claude spends on the answer"
              @click="togglePick('effort')"
            >
              {{ currentEffortLabel }}
              <i class="bi bi-chevron-down" aria-hidden="true"></i>
            </button>
            <div v-if="pickOpen === 'effort'" ref="pickMenuEl" class="phi-add-menu phi-pick-menu shadow-sm" :style="pickMenuStyle" @mousedown.stop>
              <button type="button" class="phi-add-item" :class="{ 'is-on': !selectedEffort }" @click="chooseEffort('')">Default</button>
              <button
                v-for="e in effortOptions"
                :key="e.id"
                type="button"
                class="phi-add-item"
                :class="{ 'is-on': selectedEffort === e.id }"
                @click="chooseEffort(e.id)"
              >{{ e.name }}</button>
            </div>
          </div>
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
            :disabled="slashHits.length ? false : (!available || (!input.trim() && !files.length))"
            title="Send (Enter)"
            @click="slashHits.length ? runSlash(slashHits[slashIndex]?.id || slashHits[0].id) : send()"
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
  expandDumpSources, filesFromDataTransfer, profileDumpFile, summarizeDumpProfiles,
} from '@/utils/dumpProfile';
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
const {
  status,
  activeMessages,
  activeConversation,
  selectedKind,
  selectedModel,
  selectedEffort,
  modelOptions,
  effortOptions,
} = storeToRefs(chatStore);

const input = ref('');
const loading = ref(false);
const error = ref('');
const errorDetail = ref('');
const streamText = ref('');
const streamThinking = ref('');
// Agent steps and their results (tables, confirm cards) for this session only: row values are
// never stored in the conversation or sent back to the model.
const liveSteps = ref([]);
const liveArtifacts = ref([]);
const WELCOME_VERSION = 1;
const welcomeKey = computed(() => `w4h-chat-welcome:v${WELCOME_VERSION}:${user.value?.id || ''}`);
const welcomeClosed = ref(false);
const showWelcome = computed(() => !welcomeClosed.value && localStorage.getItem(welcomeKey.value) !== '1');
function closeWelcome() {
  localStorage.setItem(welcomeKey.value, '1');
  welcomeClosed.value = true;
}
const turnExtras = ref({});
// Auto answers: which model replied, shown under the answer (this session only).
const turnModels = ref({});
function modelName(id) {
  const m = modelOptions.value.find((row) => row.id === id);
  return m ? shortModelName(m) : String(id || '').replace(/^claude-/, '');
}
function turnKey(i) {
  return `${activeConversation.value?.id || ''}:${i}`;
}
// Text files or PHI-obscured dump profiles for the next question only (never CSV rows).
const MAX_FILES = 12;
const MAX_FILE_BYTES = 100_000;
const files = ref([]);
const fileInputEl = ref(null);
const folderInputEl = ref(null);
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
const pickBarEl = ref(null);
const pickOpen = ref('');
const slashIndex = ref(0);
const SLASH_COMMANDS = [
  { id: 'usage', name: '/usage', hint: 'This lab’s quota and billing this month' },
];
const dismissed = ref(new Set());
const historyEl = ref(null);
const inputEl = ref(null);

const isAdminUI = computed(() => canAccessAdminUi(user.value?.role, user.value?.caps));
const labKeySettingsTo = computed(() => {
  // The Anthropic key and quota are set for the whole lab.
  return { name: 'labSettings' };
});
const messages = computed(() => activeMessages.value);
// Suggestion blocks become buttons, so replies are split before rendering.
const replies = computed(() => messages.value.map((m) => parseChatReply(m.content)));
const streamVisible = computed(() => visibleStreamText(streamText.value));
const available = computed(() => !!status.value?.available);

function shortModelName(m) {
  const name = String(m?.name || m?.id || '').replace(/^Claude\s+/i, '');
  return name || m?.id || 'Model';
}

const emptyHint = computed(() => (isAdminUI.value
  ? 'Ask how to set up and run the platform. For example:'
  : 'Ask about using W4H, importing data, IRB drafting or analysis. For example:'));
const sampleQuestions = computed(() => {
  if (isAdminUI.value) return samples.admin;
  return activeProject.value?.id ? samples.project : samples.app;
});
const placeholder = computed(() => (
  selectedKind.value === 'ask' || isAdminUI.value
    ? 'Ask anything about W4H…'
    : 'Ask or do something in this project…'
));

const currentModelLabel = computed(() => {
  const m = modelOptions.value.find((row) => row.id === selectedModel.value);
  return m ? shortModelName(m) : 'Model';
});

const currentEffortLabel = computed(() => {
  const e = effortOptions.value.find((row) => row.id === selectedEffort.value);
  return e?.name || 'Default';
});

// Menus open above their button and are placed to stay inside the chat panel (never clipped).
const pickMenuEl = ref(null);
const pickMenuStyle = ref({});
async function togglePick(id) {
  addMenuOpen.value = false;
  pickOpen.value = pickOpen.value === id ? '' : id;
  pickMenuStyle.value = { visibility: 'hidden' };
  if (!pickOpen.value) return;
  await nextTick();
  placePickMenu();
}
function placePickMenu() {
  const menu = Array.isArray(pickMenuEl.value) ? pickMenuEl.value[0] : pickMenuEl.value;
  const anchor = menu?.parentElement;
  const panel = menu?.closest('.phi-chat');
  if (!menu || !anchor || !panel) {
    pickMenuStyle.value = {};
    return;
  }
  const bounds = panel.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  const gap = 6;
  const width = Math.min(menu.offsetWidth, bounds.width - 2 * gap);
  // Start under the button's left edge, then slide left just enough to stay inside the panel.
  let left = 0;
  const overflowRight = a.left + width - (bounds.right - gap);
  if (overflowRight > 0) left -= overflowRight;
  const overflowLeft = bounds.left + gap - (a.left + left);
  if (overflowLeft > 0) left += overflowLeft;
  // Above the button; scroll if taller than the room up to the panel's top.
  const maxHeight = Math.max(120, a.top - bounds.top - gap * 2);
  pickMenuStyle.value = {
    left: `${left}px`,
    right: 'auto',
    maxWidth: `${bounds.width - 2 * gap}px`,
    maxHeight: `${maxHeight}px`,
    overflowY: 'auto',
  };
}

const slashHits = computed(() => {
  const raw = String(input.value || '');
  if (!raw.startsWith('/') || raw.includes('\n') || /\s/.test(raw)) return [];
  const q = raw.toLowerCase();
  return SLASH_COMMANDS.filter((c) => c.name.startsWith(q));
});

watch(slashHits, (hits) => {
  if (!hits.length) slashIndex.value = 0;
  else if (slashIndex.value >= hits.length) slashIndex.value = hits.length - 1;
});

function formatTokens(n) {
  return (Number(n) || 0).toLocaleString();
}

function usageMarkdown() {
  const s = status.value || {};
  const q = s.quota || {};
  const team = s.team || {};
  const byok = s.billing_source === 'byok' || team.has_key;
  const lines = ['**Chat usage this month**'];
  if (byok) {
    const prefix = team.key_prefix ? ` (${team.key_prefix})` : '';
    lines.push(`Lab key${prefix} — this lab pays Anthropic.`);
    if (q.byok_used != null) lines.push(`Tokens: **${formatTokens(q.byok_used)}**. Not drawing platform credits.`);
    else lines.push('Not drawing platform credits.');
  } else if (q.limit != null) {
    lines.push(`Platform credits: **${formatTokens(q.used)}** / ${formatTokens(q.limit)} tokens (${formatTokens(q.remaining)} left).`);
  } else if (q.used != null) {
    lines.push(`Platform credits: **${formatTokens(q.used)}** tokens · no monthly cap.`);
  } else {
    lines.push(s.error || 'No lab quota in this context. Open a project, or use Platform Admin → Usage.');
  }
  if (isAdminUI.value) lines.push('See [Usage](/admin/usage).');
  else if (s.can_manage_team) lines.push('Key and member usage: [Lab settings](/lab/settings).');
  else lines.push('An Admin can change the lab key under Lab settings.');
  return lines.join('\n\n');
}

async function runSlash(id) {
  if (id !== 'usage') return;
  slashIndex.value = 0;
  input.value = '';
  nextTick(resizeInput);
  const conv = chatStore.activeConversation;
  if (!conv) return;
  try {
    await refreshStatus();
  } catch {
    /* refreshStatus already stores an error status */
  }
  conv.messages = [
    ...(conv.messages || []),
    { role: 'user', content: '/usage', local: true },
    { role: 'assistant', content: usageMarkdown(), local: true },
  ];
  await nextTick();
  scrollToBottom();
}

function chooseKind(kind) {
  chatStore.setKind(kind);
  pickOpen.value = '';
}

function chooseModel(id) {
  chatStore.setModel(id);
  pickOpen.value = '';
}

function chooseEffort(id) {
  chatStore.setEffort(id);
  pickOpen.value = '';
}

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
  const arr = Array.from(list || []);
  try {
    const { csvs, skipped, truncated } = await expandDumpSources(arr);
    const profiles = [];
    for (const csv of csvs) profiles.push(await profileDumpFile(csv));
    const grouped = summarizeDumpProfiles(profiles);
    for (const profile of grouped) {
      if (files.value.length >= MAX_FILES) {
        error.value = `Attach up to ${MAX_FILES} items per question.`;
        break;
      }
      const n = profile.file_count || 1;
      const label = n > 1 ? `${n}× ${profile.name}` : profile.name;
      files.value.push({ name: label, dump: true, profile });
    }
    if (truncated) {
      error.value = 'Profiled the first 40 CSVs in this dump (same headers are grouped).';
    } else if (skipped && !csvs.length) {
      error.value = 'No CSV or TSV in that dump. Drop files, a folder, or a zip of CSVs.';
    }
  } catch (e) {
    error.value = e.message || 'Could not read that dump.';
  }
  for (const file of arr) {
    if (!/\.(txt|md)$/i.test(file.name)) continue;
    if (files.value.length >= MAX_FILES) {
      error.value = `Attach up to ${MAX_FILES} items per question.`;
      break;
    }
    if (file.size > MAX_FILE_BYTES) {
      error.value = `${file.name} is too long (100 KB at most).`;
      continue;
    }
    try {
      files.value.push({ name: file.name, text: await file.text() });
    } catch {
      error.value = `Could not read ${file.name}.`;
    }
  }
}

function pickFiles() {
  addMenuOpen.value = false;
  fileInputEl.value?.click();
}

function pickFolder() {
  addMenuOpen.value = false;
  folderInputEl.value?.click();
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

async function onDrop(event) {
  dragOver.value = false;
  event.preventDefault();
  if (!available.value) return;
  const list = await filesFromDataTransfer(event.dataTransfer);
  if (list.length) addFiles(list);
}

function closeAddMenuOnOutside(event) {
  if (addMenuOpen.value && !addMenuWrap.value?.contains(event.target)) addMenuOpen.value = false;
  if (pickOpen.value && !pickBarEl.value?.contains(event.target)) pickOpen.value = '';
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
  const max = 160;
  const next = Math.min(el.scrollHeight, max);
  el.style.height = `${next}px`;
  el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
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
  if (slashHits.value.length) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      slashIndex.value = (slashIndex.value + 1) % slashHits.value.length;
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      slashIndex.value = (slashIndex.value - 1 + slashHits.value.length) % slashHits.value.length;
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      input.value = '';
      nextTick(resizeInput);
      return;
    }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      e.preventDefault();
      runSlash(slashHits.value[slashIndex.value]?.id || slashHits.value[0].id);
      return;
    }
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
    if (ev.ui?.kind === 'module_draft' && chatStore.activeConversation) {
      const files = {};
      for (const f of ev.ui.files || []) files[f.path] = true;
      chatStore.activeConversation.draftFiles = files;
    }
    if (nearBottom()) nextTick(scrollToBottom);
    return;
  }
  if (ev.type === 'thinking') {
    const follow = nearBottom();
    streamThinking.value += ev.text || '';
    if (follow) nextTick(scrollToBottom);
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
    || (sentFiles.some((f) => f.dump)
      ? 'Draft an importer from this dump profile (headers and types only).'
      : sentFiles.length ? 'Please look at the attached file.' : '');
  if (!text || loading.value || !available.value) return;
  const conv = chatStore.activeConversation;
  if (!conv) return;

  cancelDictation();
  const ctx = questionContext();
  ctx.pills.push(...sentFiles.map((f, i) => ({
    key: `file-${i}`,
    icon: f.dump ? 'bi bi-file-earmark-spreadsheet' : 'bi bi-file-earmark-text',
    label: f.dump ? `Profile: ${f.name}` : f.name,
    title: f.dump ? `PHI-obscured profile of ${f.name}` : `File: ${f.name}`,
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
  streamThinking.value = '';
  liveSteps.value = [];
  liveArtifacts.value = [];
  addMenuOpen.value = false;
  pickOpen.value = '';
  conv.messages = [...(conv.messages || []), { role: 'user', content: text, ctx }];
  loading.value = true;
  stoppedByUser = false;
  answerAbort = new AbortController();
  await nextTick();
  scrollToBottom();

  try {
    const payload = {
      conversation_id: conv.id,
      messages: conv.messages
        .filter((m) => !m.local)
        .map(({ role, content }) => ({ role, content })),
      previous_context: changedContext(askedFrom, ctx),
      ...contextPayload(),
    };
    if (selectedModel.value) payload.model = selectedModel.value;
    if (selectedEffort.value) payload.effort = selectedEffort.value;
    payload.agent = selectedKind.value !== 'ask';
    const textFiles = sentFiles.filter((f) => !f.dump);
    const dumpFiles = sentFiles.filter((f) => f.dump && f.profile);
    if (textFiles.length) payload.attachments = textFiles.map(({ name, text }) => ({ name, text }));
    if (dumpFiles.length) payload.dump_profiles = dumpFiles.map((f) => f.profile);
    if (confirmed) payload.confirm_not_phi = true;
    const done = await postChat(payload);
    // Closed or switched tabs while waiting: store the answer without pulling the user back.
    if (done.conversation) chatStore.applyConversation(done.conversation, { activate: mounted });
    const answerCount = done.conversation?.messages?.length ?? conv.messages.length + 1;
    keepAgentTurn(conv.id, answerCount);
    if (done.auto && done.model) {
      turnModels.value = { ...turnModels.value, [`${conv.id}:${answerCount - 1}`]: done.model };
    }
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
    streamThinking.value = '';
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
  overflow-x: auto;
}
.phi-bubble--user {
  background: var(--bs-primary);
  color: var(--bs-white);
}
.phi-welcome {
  margin: 0 0 0.9rem;
  padding: 0.75rem 0.85rem 0.65rem;
  border: 1px solid var(--bs-border-color);
  border-radius: 0.75rem;
  background: var(--bs-secondary-bg);
  color: var(--bs-body-color);
}
/* The W4H app icon: its own red tile and yellow mark keep contrast in light and dark themes. */
.phi-welcome-icon {
  width: 1.75rem;
  height: 1.75rem;
  flex: 0 0 auto;
  border-radius: 0.4rem;
}
.phi-welcome-list {
  padding-left: 1.1rem;
  margin: 0 0 0.5rem;
}
.phi-welcome-list li {
  margin-bottom: 0.4rem;
}
.phi-answered-by {
  margin: 0.2rem 0 0 0.25rem;
  font-size: 0.7rem;
  color: var(--bs-secondary-color);
}
.phi-thinking {
  white-space: pre-wrap;
  color: var(--bs-secondary-color);
  font-size: 0.8rem;
  line-height: 1.45;
  max-height: 10rem;
  overflow: auto;
  margin: 0 0 0.5rem;
  padding: 0.15rem 0 0.15rem 0.65rem;
  border-left: 2px solid var(--bs-border-color);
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
  bottom: calc(100% + 0.25rem);
  left: 0;
  z-index: 20;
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
  position: relative;
  border: 1px solid var(--bs-border-color);
  border-radius: 0.75rem;
  background: var(--bs-secondary-bg);
  padding: 0.5rem 0.65rem 0.45rem;
}
.phi-slash-menu {
  margin-bottom: 0.35rem;
  padding: 0.25rem;
  border: 1px solid var(--bs-border-color);
  border-radius: 0.5rem;
  background: var(--bs-body-bg);
}
/* The mic is pinned to the composer's top-right corner; text and chips keep clear of it. */
.phi-composer-row,
.phi-chat-composer > .phi-chips {
  padding-right: 2rem;
}

.phi-mic-btn {
  position: absolute;
  top: 0.35rem;
  right: 0.4rem;
}

.phi-chat-composer-input {
  width: 100%;
  border: none;
  outline: none;
  background: transparent;
  color: var(--bs-body-color);
  resize: none;
  overflow-y: hidden;
  min-height: 1.5rem;
  max-height: 10rem;
  font-size: 0.875rem;
  line-height: 1.45;
}
.phi-pick {
  position: relative;
}
.phi-pick-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  max-width: 7.5rem;
  height: 1.75rem;
  margin: 0;
  padding: 0 0.2rem;
  border: none;
  background: transparent;
  color: var(--bs-secondary-color);
  font-size: 0.75rem;
  line-height: 1.2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.phi-pick-btn:hover:not(:disabled),
.phi-pick-btn:focus-visible,
.phi-pick-btn[aria-expanded="true"] {
  color: var(--bs-body-color);
}
.phi-pick-btn .bi {
  font-size: 0.65rem;
  opacity: 0.7;
}
.phi-pick-menu {
  left: 0;
  right: auto;
  width: max-content;
  min-width: 11rem;
}
.phi-pick-menu--end {
  left: auto;
  right: 0;
}
.phi-pick-hint {
  display: block;
  white-space: normal;
  font-size: 0.7rem;
  font-weight: 400;
  color: var(--bs-secondary-color);
}
.phi-add-item.is-on {
  background: var(--bs-secondary-bg);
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
