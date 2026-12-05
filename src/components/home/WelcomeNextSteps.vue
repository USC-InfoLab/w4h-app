<script setup>
defineProps({
  title: { type: String, default: 'Get started' },
  subtitle: { type: String, default: '' },
  cards: { type: Array, required: true },
  dismissable: { type: Boolean, default: false },
});

const emit = defineEmits(['dismiss']);
</script>

<template>
  <div class="w4h-callout mb-3 mt-2" role="status">
    <h5 class="alert-heading mb-1">{{ title }}</h5>
    <p v-if="subtitle" class="mb-3 small">{{ subtitle }}</p>
    <div class="d-flex flex-column gap-2">
      <div v-for="(card, index) in cards" :key="card.title" class="card">
        <div class="card-body d-flex gap-3 align-items-start">
          <div class="welcome-step-dot" aria-hidden="true">{{ index + 1 }}</div>
          <div class="min-w-0 flex-grow-1 d-flex flex-column">
            <h6 class="card-title mb-1">{{ card.title }}</h6>
            <p class="card-text small text-muted flex-grow-1 mb-2">{{ card.text }}</p>
            <router-link v-if="card.to" :to="card.to" class="btn btn-sm btn-primary align-self-start">
              {{ card.label || 'Open' }}
            </router-link>
          </div>
        </div>
      </div>
    </div>
    <button v-if="dismissable" type="button" class="btn btn-sm btn-outline-primary mt-3" @click="emit('dismiss')">
      Got it — hide this guide
    </button>
  </div>
</template>

<style scoped>
.welcome-step-dot {
  flex-shrink: 0;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 1.1rem;
  font-weight: 700;
  line-height: 1;
  color: #fff;
  background-color: var(--bs-primary);
}
</style>
