<template>
  <main class="container-fluid">
    <AuditLogPanel v-if="isPlatformAdmin" />
  </main>
</template>

<script setup>
// Platform-wide HIPAA audit log (Super admin, Platform Admin shell).
// Team admins read a project's audit in the project workspace (Audit tab), not here.
import { computed, onMounted } from 'vue';
import { storeToRefs } from 'pinia';
import { useRouter } from 'vue-router';
import { useUserStore } from '@/stores/user';
import { isSuperAdmin } from '@/utils/roles';
import { useTeamContext } from '@/composables/useTeamContext';
import AuditLogPanel from '@/components/audit/AuditLogPanel.vue';

const router = useRouter();
const { user } = storeToRefs(useUserStore());
const isPlatformAdmin = computed(() => isSuperAdmin(user.value?.role));
const { activeProjectId } = useTeamContext();

onMounted(() => {
  document.title = 'Audit log';
  if (isPlatformAdmin.value) return;
  // Old bookmarks / links: open the active project's Audit tab.
  if (activeProjectId.value) {
    router.replace({ name: 'adminProjectsEdit', params: { id: activeProjectId.value }, query: { tab: 'audit' } });
  } else {
    router.replace({ name: 'home' });
  }
});
</script>
