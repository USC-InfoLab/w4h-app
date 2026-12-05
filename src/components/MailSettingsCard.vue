<script setup>
import { onMounted, reactive, ref } from 'vue';
import { api, authHeaders } from '@/utils/api';

// Mail for a pilot install, set by the person who installed it (ADR-031 §7).
// Super admin has the same settings in Platform Admin → Settings.
const form = reactive({ host: '', port: '587', secure: false, user: '', password: '', from: '', replyTo: '' });
const testTo = ref('');
const busy = ref('');
const message = ref('');
const ok = ref(true);
const hasSaved = ref(false);
// 'relay' when mail goes through the W4H mail relay from Compose (ADR-031 §7): nothing to set up.
const via = ref(null);
const relayHost = ref('');
const showOwnServer = ref(false);
const relayAvailable = ref(false);

function say(text, success = true) {
  message.value = text;
  ok.value = success;
}
// No JSON error from the API (expired session, proxy page, no network): name the action and add the browser's reason.
const errorText = (err, fallback) => [err.response?.data?.error || `${fallback} (${err.message})`, err.response?.data?.details]
  .filter(Boolean).join(': ');

function useGmail() {
  Object.assign(form, { host: 'smtp.gmail.com', port: '587', secure: false });
  if (!form.from && form.user) form.from = form.user;
}

async function load() {
  try {
    const { data } = await api.get('config/mailer-settings', authHeaders());
    Object.assign(form, {
      host: data.host || '', port: String(data.port || '587'), secure: !!data.secure,
      user: data.user || '', password: '', from: data.from || '', replyTo: data.replyTo || '',
    });
    hasSaved.value = !!data.host;
    via.value = data.via || null;
    relayHost.value = data.relay_host || '';
    relayAvailable.value = !!data.relay_available;
    return true;
  } catch (err) {
    say(errorText(err, 'Could not load mail settings'), false);
    return false;
  }
}

async function post(path, body, label, done) {
  busy.value = label;
  say('');
  try {
    await api.post(path, body, authHeaders());
    say(done);
    return true;
  } catch (err) {
    say(errorText(err, label === 'save' ? 'Could not save mail settings' : 'Test email failed'), false);
    return false;
  } finally {
    busy.value = '';
  }
}

async function save() {
  if (await post('config/mailer-settings', { ...form }, 'save', 'Mail settings saved.')) {
    form.password = '';
    hasSaved.value = true;
  }
}
const sendTest = () => post('config/mailer-test', { ...form, to: testTo.value }, 'test', `Test email sent to ${testTo.value}.`);
// No form fields: the server sends with whatever is active (the relay here).
async function switchBackToRelay() {
  if (!window.confirm('Forget the saved mail server and send email through the W4H mail service again?')) return;
  busy.value = 'clear';
  say('');
  try {
    await api.delete('config/mailer-settings', authHeaders());
    Object.assign(form, { host: '', port: '587', secure: false, user: '', password: '', from: '', replyTo: '' });
    hasSaved.value = false;
    showOwnServer.value = false;
    if (await load()) say('Email goes through the W4H mail service again.');
  } catch (err) {
    say(errorText(err, 'Could not switch back'), false);
  } finally {
    busy.value = '';
  }
}
const sendRelayTest = () => post('config/mailer-test', { to: testTo.value }, 'test', `Test email sent to ${testTo.value}.`);

onMounted(load);
</script>

<template>
  <div v-if="via === 'relay' && !showOwnServer">
    <div class="alert alert-success small mb-2" role="status">
      <i class="bi bi-check-circle me-1" aria-hidden="true"></i>
      Email is set up for you through the W4H mail service<span v-if="relayHost"> ({{ relayHost }})</span>.
      Invitations, email sign-in codes and sending logs work. Nothing to configure.
    </div>
    <div class="input-group">
      <input v-model.trim="testTo" type="email" class="form-control" placeholder="Send a test to…" aria-label="Test recipient">
      <button type="button" class="btn btn-outline-secondary" :disabled="!!busy || !testTo" @click="sendRelayTest">
        {{ busy === 'test' ? 'Sending…' : 'Send test' }}
      </button>
    </div>
    <button type="button" class="btn btn-link btn-sm px-0 mt-2" @click="showOwnServer = true; say('')">
      Use your own mail server instead
    </button>
    <div v-if="message" class="alert small mt-2 mb-0 py-2" :class="ok ? 'alert-success' : 'alert-danger'" :role="ok ? 'status' : 'alert'">{{ message }}</div>
  </div>
  <form v-else @submit.prevent="save">
    <div v-if="via === 'smtp' && relayAvailable" class="alert alert-light border small d-flex flex-wrap align-items-center justify-content-between gap-2">
      <span>This installation uses your own mail server. The W4H mail service is also available.</span>
      <button type="button" class="btn btn-sm btn-outline-secondary" :disabled="!!busy" @click="switchBackToRelay">
        {{ busy === 'clear' ? 'Switching…' : 'Switch back to W4H mail' }}
      </button>
    </div>
    <p v-if="via === 'relay'" class="small mb-2">
      Saving a mail server here replaces the W4H mail service for this installation.
      <button type="button" class="btn btn-link btn-sm p-0 align-baseline" @click="showOwnServer = false; say('')">Keep the W4H mail service</button>
    </p>
    <p class="small text-muted">
      Used for invitations, email sign-in codes and sending logs.
      For Gmail, use your address and a Google <strong>app password</strong> (Google Account → Security →
      2-Step Verification → App passwords), not your normal password.
    </p>
    <button type="button" class="btn btn-sm btn-outline-secondary mb-3" @click="useGmail">Use Gmail</button>
    <div class="row g-2">
      <div class="col-8">
        <label class="form-label small mb-0" for="mailHost">SMTP host</label>
        <input id="mailHost" v-model.trim="form.host" class="form-control" required>
      </div>
      <div class="col-4">
        <label class="form-label small mb-0" for="mailPort">Port</label>
        <input id="mailPort" v-model.trim="form.port" class="form-control" required inputmode="numeric">
      </div>
      <div class="col-12">
        <label class="form-label small mb-0" for="mailUser">Username</label>
        <input id="mailUser" v-model.trim="form.user" class="form-control" autocomplete="off">
      </div>
      <div class="col-12">
        <label class="form-label small mb-0" for="mailPass">Password</label>
        <input
          id="mailPass" v-model="form.password" type="password" class="form-control" autocomplete="new-password"
          :placeholder="hasSaved ? 'Leave blank to keep the saved password' : ''"
        >
      </div>
      <div class="col-12">
        <label class="form-label small mb-0" for="mailFrom">From</label>
        <input id="mailFrom" v-model.trim="form.from" class="form-control" required>
      </div>
      <div class="col-12 form-check ms-2">
        <input id="mailSecure" v-model="form.secure" type="checkbox" class="form-check-input">
        <label class="form-check-label small" for="mailSecure">SSL/TLS from the start (port 465). Leave off for port 587.</label>
      </div>
    </div>
    <button type="submit" class="btn btn-primary mt-2" :disabled="!!busy">Save mail settings</button>
    <div class="input-group mt-3">
      <input v-model.trim="testTo" type="email" class="form-control" placeholder="Send a test to…" aria-label="Test recipient">
      <button type="button" class="btn btn-outline-secondary" :disabled="!!busy || !testTo" @click="sendTest">
        {{ busy === 'test' ? 'Sending…' : 'Send test' }}
      </button>
    </div>
    <div v-if="message" class="alert small mt-2 mb-0 py-2" :class="ok ? 'alert-success' : 'alert-danger'" :role="ok ? 'status' : 'alert'">{{ message }}</div>
  </form>
</template>
