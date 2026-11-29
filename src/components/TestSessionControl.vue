<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { api, authHeaders } from '@/utils/api';

// Timed test sessions on pilot installs (ADR-031 §8). Renders nothing elsewhere (API answers 404).
const tasks = ref([]);
const session = ref(null);
const error = ref('');
const now = ref(Date.now());
let timer = null;

const taskLabel = computed(() => tasks.value.find((t) => t.key === session.value?.task_key)?.label || 'Test');
const elapsed = computed(() => {
  if (!session.value) return '';
  const s = Math.max(0, Math.floor((now.value - new Date(session.value.started_at).getTime()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
});

async function load() {
  try {
    const { data } = await api.get('config/test-sessions', authHeaders());
    tasks.value = data.tasks;
    session.value = data.session;
  } catch {
    tasks.value = [];
  }
}

async function act(path, body) {
  error.value = '';
  try {
    const { data } = await api.post(`config/test-sessions/${path}`, body, authHeaders());
    session.value = data.session.ended_at ? null : data.session;
  } catch (err) {
    error.value = err.response?.data?.error || 'Could not reach the API';
    await load(); // started or ended in another tab
  }
}

onMounted(() => {
  load();
  timer = setInterval(() => { now.value = Date.now(); }, 1000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <div v-if="tasks.length" class="dropdown">
    <button
      type="button"
      class="btn btn-sm dropdown-toggle"
      :class="session ? 'btn-warning' : 'btn-outline-light'"
      data-bs-toggle="dropdown"
      aria-expanded="false"
    >{{ session ? `${taskLabel} · ${elapsed}` : 'Start test' }}</button>
    <ul class="dropdown-menu dropdown-menu-end">
      <template v-if="session">
        <li><button type="button" class="dropdown-item" @click="act('end', { reason: 'completed' })">End test: done</button></li>
        <li><button type="button" class="dropdown-item" @click="act('end', { reason: 'abandoned' })">End test: gave up</button></li>
      </template>
      <template v-else>
        <li><h6 class="dropdown-header">What are you testing?</h6></li>
        <li v-for="t in tasks" :key="t.key">
          <button type="button" class="dropdown-item" @click="act('start', { task_key: t.key })">{{ t.label }}</button>
        </li>
      </template>
      <li v-if="error"><span class="dropdown-item-text small text-danger">{{ error }}</span></li>
    </ul>
  </div>
</template>
