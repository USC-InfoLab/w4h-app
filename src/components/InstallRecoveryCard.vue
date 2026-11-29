<script setup>
// ADR-031 §6: the install owner downloads the recovery record (Super admin and database
// credentials) any time, after re-entering their own password. Masked by default and
// auto-hidden, like the API key reveal.
import { computed, onBeforeUnmount, ref } from 'vue';
import { api, authHeaders } from '@/utils/api';
import CopyBox from '@/components/CopyBox.vue';

const APP_NAME = 'W4H';
const HIDE_AFTER_MS = 2 * 60 * 1000;

const password = ref('');
const record = ref(null);
const status = ref('');
const busy = ref('');
const error = ref('');
let hideTimer = null;

const fields = computed(() => {
  const r = record.value || {};
  return [
    { key: 'super_admin_email', label: 'Super admin email', value: r.super_admin_email || '' },
    { key: 'super_admin_password', label: 'Super admin password', value: r.super_admin_password || '' },
    { key: 'db_user', label: 'Database user', value: r.db_user || '' },
    { key: 'db_password', label: 'Database password', value: r.db_password || '' },
    { key: 'version', label: 'W4H version', value: r.version || '' },
  ].filter((f) => f.value);
});

const passwordMissing = computed(() => record.value && !record.value.super_admin_password);
const missingText = computed(() => (status.value === 'changed'
  ? 'The Super admin password was changed since it was saved, so W4H can no longer show it.'
  : 'This installation was set up before W4H kept a copy of the Super admin password.'));

function hide() {
  record.value = null;
  status.value = '';
  window.clearTimeout(hideTimer);
}

function show(data) {
  record.value = data.recovery;
  status.value = data.super_admin_password_status || '';
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(hide, HIDE_AFTER_MS);
}

async function request(path, label) {
  busy.value = label;
  error.value = '';
  try {
    const { data } = await api.post(`config/install-credentials/${path}`, { password: password.value }, authHeaders());
    password.value = '';
    show(data);
  } catch (err) {
    error.value = err.response?.data?.error || 'Request failed';
  } finally {
    busy.value = '';
  }
}

const reveal = () => request('reveal', 'reveal');

function resetSuperAdmin() {
  if (!window.confirm('Set a new random Super admin password? The old one stops working.')) return;
  // The record is on screen, so the password was just checked; ask again for this change.
  const pw = window.prompt('Enter your own password to confirm');
  if (!pw) return;
  password.value = pw;
  request('reset-super-admin', 'reset');
}

function download() {
  const lines = [
    `${APP_NAME} recovery record`,
    '',
    ...fields.value.map((f) => `${f.label}: ${f.value}`),
    `Downloaded: ${new Date().toISOString()}`,
    '',
    'You can download this record again any time: Profile → Recovery record.',
    '',
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `W4H-recovery-${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

onBeforeUnmount(() => window.clearTimeout(hideTimer));
</script>

<template>
  <div>
    <p class="small text-muted">
      The Super admin account manages this installation; the database credentials are for backups or
      support. Keep them in a password manager. Every download is recorded in the audit log.
    </p>

    <form v-if="!record" class="input-group" @submit.prevent="reveal">
      <input
        v-model="password"
        type="password"
        class="form-control"
        autocomplete="current-password"
        placeholder="Your password"
        aria-label="Your password, to show the recovery record"
        required
      >
      <button type="submit" class="btn btn-outline-primary" :disabled="!!busy || !password">
        {{ busy === 'reveal' ? 'Checking…' : 'Show recovery record' }}
      </button>
    </form>

    <div v-else>
      <div v-if="passwordMissing" class="alert alert-warning small d-flex flex-wrap align-items-center justify-content-between gap-2" role="status">
        <span>{{ missingText }}</span>
        <button type="button" class="btn btn-sm btn-outline-dark" :disabled="!!busy" @click="resetSuperAdmin">
          {{ busy === 'reset' ? 'Setting…' : 'Set a new Super admin password' }}
        </button>
      </div>
      <dl class="mb-2">
        <template v-for="field in fields" :key="field.key">
          <dt class="small text-muted fw-normal">{{ field.label }}</dt>
          <dd class="mb-2"><CopyBox :data="field.value" /></dd>
        </template>
      </dl>
      <div class="d-flex flex-wrap gap-2">
        <button type="button" class="btn btn-sm btn-primary" @click="download">
          <i class="bi bi-download me-1" aria-hidden="true"></i>Download recovery record
        </button>
        <button type="button" class="btn btn-sm btn-outline-secondary" @click="hide">Hide</button>
      </div>
      <p class="small text-muted mt-2 mb-0">Hides by itself after two minutes.</p>
    </div>

    <div v-if="error" class="small text-danger mt-2" role="alert">{{ error }}</div>
  </div>
</template>
