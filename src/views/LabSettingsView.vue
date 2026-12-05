<template>
  <main role="main" class="container py-3" style="max-width: 880px;">
    <div v-if="!labId" class="text-muted">No lab to configure yet.</div>
    <div v-else-if="!canEdit" class="alert alert-warning">
      Only the lab’s Admins can change its branding and AI key.
    </div>
    <template v-else>
      <h5 class="mb-1">Lab settings</h5>
      <p class="text-muted small mb-3">
        Name of this research group, its mark in the header, and the Anthropic key everyone here uses for chat.
      </p>

      <div v-if="loadError" class="alert alert-danger py-2 small" role="alert">{{ loadError }}</div>

      <section class="card p-3 mb-3" aria-labelledby="lab-identity-heading">
        <h5 id="lab-identity-heading" class="card-title mb-1">Name and mark</h5>
        <p class="text-muted small mb-3">
          Lab name is the group (not a project). You can rename it. The logo is what appears next to W4H.
        </p>
        <div class="row g-3">
          <div class="col-12 col-md-7">
            <div class="mb-3">
              <label class="form-label" for="lab-name">Lab name</label>
              <input id="lab-name" v-model.trim="form.name" class="form-control" maxlength="120" required />
              <div class="form-text">
                Copied from a team when labs were first created. Change it to the group’s name.
              </div>
            </div>
            <div class="mb-3">
              <label class="form-label" for="lab-wordmark">Header text (optional)</label>
              <input
                id="lab-wordmark"
                v-model.trim="form.wordmark"
                class="form-control"
                :maxlength="WORDMARK_MAX"
                placeholder="Used only if there is no logo"
                aria-describedby="lab-wordmark-help"
              />
              <div id="lab-wordmark-help" class="form-text">
                Short text in the header when there is no logo.
                <template v-if="showsLogo"> You already have a logo, so you can leave this blank.</template>
              </div>
            </div>
            <div class="d-flex justify-content-end">
              <button
                type="button"
                class="btn btn-primary"
                :disabled="saving || !form.name || !identityChanged"
                @click="saveIdentity"
              >
                {{ saving ? 'Saving…' : 'Save' }}
              </button>
            </div>
          </div>
          <div class="col-12 col-md-5">
            <div class="form-label" id="lab-logo-label">Logo</div>
            <input
              ref="fileEl"
              id="lab-logo"
              type="file"
              class="visually-hidden"
              accept="image/png,image/jpeg,image/webp"
              aria-labelledby="lab-logo-label"
              aria-describedby="lab-logo-help"
              :disabled="saving"
              @change="onLogoPicked"
            />
            <div
              class="lab-logo-drop"
              :class="{ 'lab-logo-drop--over': dragOver, 'lab-logo-drop--disabled': saving }"
              @dragenter.prevent="dragDepth += 1"
              @dragover.prevent="dragDepth = Math.max(dragDepth, 1)"
              @dragleave.prevent="dragDepth = Math.max(0, dragDepth - 1)"
              @drop.prevent="onLogoDrop"
            >
              <div class="lab-logo-preview">
                <img v-if="previewUrl" :src="previewUrl" alt="" class="lab-logo-img" />
                <span v-else-if="form.wordmark" class="fw-semibold">{{ form.wordmark }}</span>
                <span v-else class="text-muted small">Drop an image here</span>
              </div>
              <p id="lab-logo-help" class="small text-muted mb-2">
                PNG, JPEG or WebP, up to 256 KB.
              </p>
              <div class="d-flex flex-wrap justify-content-center gap-2">
                <button
                  type="button"
                  class="btn btn-sm btn-outline-secondary"
                  :disabled="saving"
                  @click="fileEl?.click()"
                >
                  Choose file
                </button>
                <button
                  v-if="showsLogo"
                  type="button"
                  class="btn btn-sm btn-outline-danger"
                  :disabled="saving"
                  @click="stageRemoveLogo"
                >
                  Remove logo
                </button>
              </div>
            </div>
          </div>
        </div>
        <div
          v-if="identityMessage"
          class="alert py-2 small mt-3 mb-0"
          :class="identityOk ? 'alert-success' : 'alert-danger'"
          role="status"
        >
          {{ identityMessage }}
        </div>
      </section>

      <TeamAiSettings v-if="labId" :lab-id="labId" :can-edit="true" />
    </template>
  </main>
</template>

<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { api, authHeaders } from '@/utils/api';
import { useUserStore } from '@/stores/user';
import { useTeamContext } from '@/composables/useTeamContext';
import TeamAiSettings from '@/components/TeamAiSettings.vue';

const WORDMARK_MAX = 24;
const LOGO_MAX_BYTES = 256 * 1024;

const userStore = useUserStore();
const { user } = storeToRefs(userStore);
const { activeLab, isActiveLabAdmin, loadLabLogo } = useTeamContext();

const loadError = ref('');
const labId = ref('');
const hasLogo = ref(false);
const savedLogoUrl = ref('');
const pendingFile = ref(null);
const pendingPreviewUrl = ref('');
const pendingRemove = ref(false);
const form = reactive({ name: '', wordmark: '' });
const savedIdentity = reactive({ name: '', wordmark: '' });
const saving = ref(false);
const identityMessage = ref('');
const identityOk = ref(false);
const fileEl = ref(null);
const dragDepth = ref(0);
const dragOver = computed(() => dragDepth.value > 0);

const canEdit = computed(() => isActiveLabAdmin.value);
const previewUrl = computed(() => {
  if (pendingRemove.value) return '';
  return pendingPreviewUrl.value || savedLogoUrl.value;
});
const showsLogo = computed(() => !!previewUrl.value);
const identityChanged = computed(
  () =>
    form.name !== savedIdentity.name
    || form.wordmark !== savedIdentity.wordmark
    || !!pendingFile.value
    || pendingRemove.value
);

function errorText(e, fallback) {
  return e.response?.data?.error || fallback;
}

function revokeUrl(url) {
  if (url) URL.revokeObjectURL(url);
}

function clearPendingLogo() {
  revokeUrl(pendingPreviewUrl.value);
  pendingPreviewUrl.value = '';
  pendingFile.value = null;
  pendingRemove.value = false;
}

function revokeSavedLogoUrl() {
  revokeUrl(savedLogoUrl.value);
  savedLogoUrl.value = '';
}

async function refreshSession() {
  const session = await api.get('users/me/session', authHeaders());
  await userStore.setUser({ ...user.value, ...session.data });
}

async function loadLogo(id) {
  revokeSavedLogoUrl();
  if (!hasLogo.value) return;
  try {
    const res = await api.get(`labs/${id}/logo`, { ...authHeaders(), responseType: 'blob' });
    savedLogoUrl.value = URL.createObjectURL(res.data);
  } catch {
    savedLogoUrl.value = '';
  }
}

async function ensureLabId() {
  if (activeLab.value?.id) {
    labId.value = activeLab.value.id;
    return;
  }
  const res = await api.get('labs', authHeaders());
  const rows = Array.isArray(res.data) ? res.data : [];
  const branded = rows.find((l) => l.has_logo) || rows.find((l) => l.role === 'admin') || rows[0];
  labId.value = branded?.id ? String(branded.id) : '';
  if (rows.length) {
    await userStore.setUser({ ...user.value, labs: rows });
  }
}

async function load() {
  loadError.value = '';
  clearPendingLogo();
  try {
    await ensureLabId();
    const id = labId.value;
    if (!id) return;
    const res = await api.get(`labs/${id}`, authHeaders());
    form.name = savedIdentity.name = res.data.name || '';
    form.wordmark = savedIdentity.wordmark = res.data.wordmark || '';
    hasLogo.value = !!res.data.has_logo;
    await loadLogo(id);
  } catch (e) {
    loadError.value = errorText(e, 'Could not load the lab.');
  }
}

async function saveIdentity() {
  saving.value = true;
  identityMessage.value = '';
  try {
    await api.patch(`labs/${labId.value}`, { name: form.name, wordmark: form.wordmark }, authHeaders());
    savedIdentity.name = form.name;
    savedIdentity.wordmark = form.wordmark;
    if (pendingFile.value) {
      const dataUrl = await readAsDataUrl(pendingFile.value);
      const saved = await api.put(`labs/${labId.value}/logo`, { data_url: dataUrl }, authHeaders());
      hasLogo.value = !!saved.data?.has_logo;
    } else if (pendingRemove.value) {
      await api.delete(`labs/${labId.value}/logo`, authHeaders());
      hasLogo.value = false;
    }
    clearPendingLogo();
    await loadLogo(labId.value);
    await refreshSession();
    await loadLabLogo({ force: true });
    identityOk.value = true;
    identityMessage.value = 'Saved.';
  } catch (e) {
    identityOk.value = false;
    identityMessage.value = errorText(e, 'Could not save.');
  } finally {
    saving.value = false;
  }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function onLogoPicked(event) {
  const file = event.target.files?.[0];
  if (file) stageLogoFile(file);
  if (fileEl.value) fileEl.value.value = '';
}

function onLogoDrop(event) {
  dragDepth.value = 0;
  const file = event.dataTransfer?.files?.[0];
  if (file) stageLogoFile(file);
}

function stageLogoFile(file) {
  identityMessage.value = '';
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    identityOk.value = false;
    identityMessage.value = 'Use a PNG, JPEG or WebP image.';
    return;
  }
  if (file.size > LOGO_MAX_BYTES) {
    identityOk.value = false;
    identityMessage.value = 'The logo must be 256 KB or smaller.';
    return;
  }
  clearPendingLogo();
  pendingFile.value = file;
  pendingPreviewUrl.value = URL.createObjectURL(file);
}

function stageRemoveLogo() {
  identityMessage.value = '';
  clearPendingLogo();
  pendingRemove.value = hasLogo.value;
  if (!hasLogo.value) revokeSavedLogoUrl();
}

watch(() => activeLab.value?.id, load, { immediate: true });
onBeforeUnmount(() => {
  clearPendingLogo();
  revokeSavedLogoUrl();
});
</script>

<style scoped>
.lab-logo-drop {
  border: 1px dashed var(--bs-border-color);
  border-radius: 0.375rem;
  padding: 0.75rem;
  text-align: center;
  background: var(--bs-tertiary-bg);
}

.lab-logo-drop--over {
  border-color: var(--w4h-gold, var(--bs-primary));
}

.lab-logo-drop--disabled {
  opacity: 0.65;
  pointer-events: none;
}

.lab-logo-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 5rem;
  margin-bottom: 0.75rem;
  border-radius: 0.25rem;
  background: var(--w4h-nav-bg);
  color: #fff;
}

.lab-logo-img {
  max-height: 4rem;
  max-width: 100%;
  object-fit: contain;
}
</style>
