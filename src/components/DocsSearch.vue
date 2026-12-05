<template>
  <div class="docs-search px-3 pt-3 pb-4">
    <div class="docs-search-field mb-3">
      <i class="bi bi-search docs-search-field__icon" aria-hidden="true"></i>
      <input
        type="search"
        class="form-control docs-search-field__input"
        placeholder="Search Help by title or content…"
        v-model="searchTerm"
        aria-label="Search Help"
        autofocus
      />
    </div>

    <p v-if="!searchTerm.trim()" class="text-muted small mb-0">
      Type to search guides, FAQs, and release notes.
    </p>
    <p v-else-if="isSearching" class="text-muted small mb-0">Searching…</p>
    <p v-else class="docs-search-count text-muted small mb-2">
      {{ filteredDocs.length }}
      {{ filteredDocs.length === 1 ? 'result' : 'results' }}
    </p>

    <ul v-if="filteredDocs.length" class="docs-search-list list-unstyled mb-0">
      <li v-for="doc in filteredDocs" :key="doc.slug">
        <RouterLink
          :to="{ name: 'docs', params: { slug: doc.slug }, hash: '#top' }"
          class="docs-search-hit"
        >
          <div class="docs-search-hit__meta">
            <span class="docs-type-pill">{{ typeLabel(doc.doc_type) }}</span>
            <span v-if="doc.updated_at" class="docs-search-hit__date">
              {{ formatDate(doc.updated_at) }}
            </span>
          </div>
          <div class="docs-search-hit__title">{{ doc.title }}</div>
          <div
            v-if="doc.snippet"
            class="docs-search-hit__snippet"
            v-html="'…' + cleanSnippet(doc.snippet) + '…'"
          />
        </RouterLink>
      </li>
    </ul>

    <p
      v-else-if="searchTerm.trim() && !isSearching"
      class="text-muted small mb-0"
    >
      No matches. Try another phrase, or turn on
      <strong>Show developer docs</strong> in the menu for ADRs and MVP notes.
    </p>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue';
import { api, authHeaders } from '../utils/api';
import { useDocsAudience } from '@/composables/useDocsAudience';
import { useDocTypes } from '@/composables/useDocTypes';

const { showDeveloperDocs, isDeveloperDoc } = useDocsAudience();
const { formatDocTypeLabel } = useDocTypes();

const debounce = (fn, delay) => {
  let timeoutId;
  return function (...args) {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      fn.apply(this, args);
    }, delay);
  };
};

function cleanSnippet(text) {
  if (!text) return '';

  return text
    .replace(/\{[^}]+\}/g, '')
    .replace(/\{[^}\s]*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)\s]*/g, '$1')
    .replace(/\[/g, '')
    .replace(/\]/g, '')
    .replace(/(?<!<|\/)[#*`_~]+(?![^<>]*>)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function typeLabel(docType) {
  if (!docType) return 'General';
  return formatDocTypeLabel(docType);
}

function formatDate(value) {
  try {
    return new Date(value).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

const searchTerm = ref('');
const filteredDocs = ref([]);
const isSearching = ref(false);

async function performSearch(q) {
  if (!q) {
    filteredDocs.value = [];
    isSearching.value = false;
    return;
  }

  isSearching.value = true;
  try {
    const res = await api.get(
      `/docs/search?term=${encodeURIComponent(q)}${showDeveloperDocs.value ? '&include_dev=1' : ''}`,
      authHeaders()
    );
    const rows = Array.isArray(res.data) ? res.data : [];
    filteredDocs.value = showDeveloperDocs.value ? rows : rows.filter((d) => !isDeveloperDoc(d));
  } catch (err) {
    console.error('Search failed:', err);
    filteredDocs.value = [];
  } finally {
    isSearching.value = false;
  }
}

const debouncedSearch = debounce(performSearch, 300);

watch(searchTerm, (val) => {
  const q = val.trim();
  if (!q) {
    filteredDocs.value = [];
    isSearching.value = false;
  } else {
    debouncedSearch(q);
  }
});

watch(showDeveloperDocs, () => {
  const q = searchTerm.value.trim();
  if (q) performSearch(q);
});
</script>

<style scoped>
.docs-search-field {
  position: relative;
}

.docs-search-field__icon {
  position: absolute;
  left: 0.85rem;
  top: 50%;
  transform: translateY(-50%);
  color: var(--bs-secondary-color);
  pointer-events: none;
}

.docs-search-field__input {
  padding-left: 2.35rem;
  border-radius: 0.65rem;
  min-height: 2.75rem;
}

.docs-search-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.docs-search-hit {
  display: block;
  text-decoration: none;
  color: inherit;
  padding: 0.85rem 1rem;
  border: 1px solid var(--bs-border-color);
  border-radius: 0.65rem;
  background: var(--bs-body-bg);
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}

.docs-search-hit:hover,
.docs-search-hit:focus-visible {
  border-color: color-mix(in srgb, var(--w4h-gold, #ffc72c) 55%, var(--bs-border-color));
  background: var(--bs-tertiary-bg);
  box-shadow: 0 1px 0 rgba(0, 0, 0, 0.04);
  outline: none;
}

.docs-search-hit__meta {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.35rem;
}

.docs-search-hit__date {
  font-size: 0.75rem;
  color: var(--bs-secondary-color);
}

.docs-search-hit__title {
  font-size: 1.05rem;
  font-weight: 600;
  line-height: 1.3;
  color: var(--bs-emphasis-color);
}

.docs-search-hit__snippet {
  margin-top: 0.35rem;
  font-size: 0.875rem;
  color: var(--bs-secondary-color);
  line-height: 1.45;
}

.docs-search-hit__snippet :deep(b) {
  color: var(--bs-emphasis-color);
  background-color: color-mix(in srgb, var(--w4h-gold, #ffc72c) 28%, transparent);
  padding: 0 0.15rem;
  border-radius: 0.2rem;
  font-weight: 600;
}

/* Shared with DocsSidebarNav — category chip */
.docs-type-pill {
  display: inline-flex;
  align-items: center;
  padding: 0.12rem 0.55rem;
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--bs-secondary-color);
  background: var(--bs-tertiary-bg);
  border: 1px solid var(--bs-border-color);
  line-height: 1.4;
}
</style>
