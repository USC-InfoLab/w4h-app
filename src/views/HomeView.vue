<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import FeatureCard from '@/components/FeatureCard.vue';
import AdminLabHome from '@/components/home/AdminLabHome.vue';
import ProjectUserHome from '@/components/home/ProjectUserHome.vue';
import WelcomeNextSteps from '@/components/home/WelcomeNextSteps.vue';
import {
  dismissUserNextSteps,
  isUserNextStepsDismissed,
  userNextStepCards,
} from '@/components/home/nextStepCards';
import { storeToRefs } from 'pinia';
import { useUserStore } from '@/stores/user';
import { canManageTeam, isSuperAdmin } from '@/utils/roles';
import { getCards, getFeatureCards } from '@/utils/cards';
import { APP_NAME } from '@/utils/defs';
import { useTeamContext } from '@/composables/useTeamContext';

const userStore = useUserStore();
const { user } = storeToRefs(userStore);
const {
  activeProjectId,
  activeProjectName,
  isActiveProjectAdmin,
  loadProjects,
} = useTeamContext();

/** Team Admin on /home. Last project stays in storage for sign-in. */
const showAdminLabHome = computed(
  () =>
    canManageTeam(user.value?.role, user.value?.caps) &&
    !isSuperAdmin(user.value?.role)
);

const showUserHome = computed(
  () =>
    !!activeProjectName.value &&
    !isActiveProjectAdmin.value &&
    !isSuperAdmin(user.value?.role)
);

const markdownCards = ref([]);
const staticCards = computed(() => getCards());
const showUserWelcome = computed(
  () => !canManageTeam(user.value?.role, user.value?.caps) && !isSuperAdmin(user.value?.role)
);
const showUserNextSteps = ref(!isUserNextStepsDismissed());

function hideUserNextSteps() {
  dismissUserNextSteps();
  showUserNextSteps.value = false;
}

async function refreshHome() {
  document.title = `${APP_NAME} Home`;
  if (showAdminLabHome.value || showUserHome.value) {
    await loadProjects();
    markdownCards.value = [];
  } else {
    markdownCards.value = await getFeatureCards();
  }
}

watch([activeProjectId, isActiveProjectAdmin], () => {
  refreshHome();
});

onMounted(() => {
  refreshHome();
});
</script>

<template>
  <main class="container-fluid">
    <AdminLabHome v-if="showAdminLabHome" />
    <ProjectUserHome
      v-else-if="showUserHome"
      :active-project-id="activeProjectId"
    />
    <template v-else>
      <WelcomeNextSteps
        v-if="showUserWelcome && showUserNextSteps"
        title="Get started"
        subtitle="Work in assigned projects. Admins ingest data; you run analytics on loaded tables."
        :cards="userNextStepCards"
        dismissable
        @dismiss="hideUserNextSteps"
      />
      <div class="row my-2">
        <FeatureCard v-for="card in staticCards" :key="card.card_title" :card="card" />
      </div>

      <hr v-if="markdownCards.length" class="my-4" />

      <div class="row my-2">
        <FeatureCard v-for="card in markdownCards" :key="card.card_title" :card="card" />
      </div>
    </template>
  </main>
</template>
