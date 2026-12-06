<script setup>
defineProps({
  modelValue: { type: [String, Number], default: '' },
  label: { type: String, default: 'Role' },
  options: { type: Array, default: () => [] },
  help: { type: String, default: '' },
});

defineEmits(['update:modelValue']);
</script>

<template>
  <div>
    <div v-if="label" class="form-label">{{ label }}</div>
    <div class="row g-2">
      <div v-for="opt in options" :key="opt.value" class="col-12 col-sm-6">
        <button
          type="button"
          class="invite-pick"
          :class="{ 'is-selected': modelValue === opt.value }"
          @click="$emit('update:modelValue', opt.value)"
        >
          <span class="invite-pick-title">{{ opt.title }}</span>
          <span v-if="opt.hint" class="invite-pick-hint">{{ opt.hint }}</span>
        </button>
      </div>
    </div>
    <div v-if="help" class="invite-info mt-2">{{ help }}</div>
    <slot />
  </div>
</template>

<style scoped>
.invite-pick {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.15rem;
  width: 100%;
  padding: 0.75rem 0.9rem;
  border: 1px solid var(--bs-border-color);
  border-radius: 0.5rem;
  background: var(--bs-body-bg);
  color: inherit;
  text-align: left;
}

.invite-pick:hover,
.invite-pick:focus-visible {
  border-color: var(--bs-primary);
}

.invite-pick.is-selected {
  border-color: var(--bs-primary);
  box-shadow: 0 0 0 1px var(--bs-primary);
}

.invite-pick-title {
  font-weight: 600;
}

.invite-pick-hint {
  font-size: 0.8rem;
  color: var(--bs-secondary-color);
}

.invite-info {
  padding: 0.65rem 0.8rem;
  border-radius: 0.4rem;
  background: var(--bs-tertiary-bg);
  color: var(--bs-secondary-color);
  font-size: 0.875rem;
  line-height: 1.4;
}
</style>
