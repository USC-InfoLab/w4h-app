<script setup>
import { ref } from 'vue';
import DatasetCatalogCard from '@/components/home/DatasetCatalogCard.vue';
import WelcomeNextSteps from '@/components/home/WelcomeNextSteps.vue';
import {
  dismissUserNextSteps,
  isUserNextStepsDismissed,
  userNextStepCards,
} from '@/components/home/nextStepCards';

defineProps({
  activeProjectId: { type: [String, Number], default: '' },
});

const showUserNextSteps = ref(!isUserNextStepsDismissed());

function hideUserNextSteps() {
  dismissUserNextSteps();
  showUserNextSteps.value = false;
}
</script>

<template>
  <div>
    <WelcomeNextSteps
      v-if="showUserNextSteps"
      title="Get started"
      subtitle="Work in your assigned projects. Admins load the data; you analyze and document on loaded tables."
      :cards="userNextStepCards"
      dismissable
      @dismiss="hideUserNextSteps"
    />
    <div class="mb-3">
      <h5 class="mb-0">Your work</h5>
      <p class="text-muted small mb-0">
        Browse available datasets below. A dataset is loaded only when tables show on the overview.
        Use <strong>Project</strong> in the nav for study info, linked datasets, analytics, and project documentation.
        You cannot add datasets or edit raw tables — ask an Admin if you need data loaded.
      </p>
    </div>

    <DatasetCatalogCard :show-owned-filter="false" />
  </div>
</template>
