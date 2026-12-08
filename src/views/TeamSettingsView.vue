<template>
  <main class="container-fluid">
    <p class="text-muted">Opening Project settings…</p>
  </main>
</template>

<script setup>
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useTeamContext } from '@/composables/useTeamContext';

const router = useRouter();
const { activeProject, activeProjectId, loadProjects } = useTeamContext();

onMounted(async () => {
  await loadProjects();
  const p = activeProject.value;
  const id = p?.slug || p?.id || activeProjectId.value;
  if (id) {
    router.replace({
      name: 'adminProjectManage',
      params: { id },
    });
    return;
  }
  router.replace({ name: 'home' });
});
</script>
