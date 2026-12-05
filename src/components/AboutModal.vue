<template>
  <div
    v-if="open"
    class="modal fade show d-block"
    tabindex="-1"
    role="dialog"
    aria-modal="true"
    aria-labelledby="aboutModalTitle"
  >
    <div class="modal-dialog modal-lg modal-dialog-centered">
      <div class="modal-content">
        <div class="modal-header">
          <h5 id="aboutModalTitle" class="modal-title">About W4H</h5>
          <button type="button" class="btn-close" aria-label="Close" @click="$emit('close')" />
        </div>
        <div class="modal-body">
          <p class="mb-2">
            <strong>W4H Toolkit</strong> — Wearables for Health and Disease Knowledge.<br>
            A research platform for wearable data workflows in clinical trials.
          </p>
          <dl class="row small mb-3">
            <dt class="text-end col-sm-3">Version</dt>
            <dd class="text-start col-sm-9">{{ appVersion }}</dd>
            <dt v-if="gitBranch" class="text-end col-sm-3">Source branch</dt>
            <dd v-if="gitBranch" class="text-start col-sm-9"><code>{{ gitBranch }}</code></dd>
          </dl>

          <p class="small mb-2">
            Something wrong or missing?
            <button type="button" class="btn btn-link btn-sm p-0 align-baseline about-inline-link" @click="onReportIssue">
              Report an issue
            </button>
            — emails the W4H team. Do not include PHI or identifiable study data.
          </p>

          <p class="small text-muted mb-1">
            For developers who want to file a GitHub issue on the matching source repo:
          </p>
          <ul class="list-unstyled small mb-3">
            <li v-for="repo in repoLinks" :key="repo.key" class="mb-1">
              <a :href="repo.treeUrl" target="_blank" rel="noopener noreferrer">{{ repo.label }}</a>
              <span class="text-muted"> ({{ repo.key }})</span>
              —
              <a :href="repo.issuesUrl" target="_blank" rel="noopener noreferrer">Issues</a>
            </li>
          </ul>

          <div class="about-logos" aria-label="Sponsoring organizations">
            <div class="about-logo-frame">
              <img
                class="about-logo about-logo-ctsi"
                src="/about/sc-ctsi-2023.png"
                alt="Southern California Clinical and Translational Science Institute"
              />
            </div>
            <div class="about-logo-frame">
              <img
                class="about-logo about-logo-imsc"
                src="/about/usc-viterbi-imsc.jpg"
                alt="USC Viterbi School of Engineering, Integrated Media Systems Center"
              />
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-primary" @click="$emit('close')">Close</button>
        </div>
      </div>
    </div>
  </div>
  <div v-if="open" class="modal-backdrop fade show" @click="$emit('close')" />
</template>

<script setup>
import { computed } from 'vue';
import { formatReleaseLabel, gitBranch } from '@/utils/release';

defineProps({
  open: { type: Boolean, default: false },
});
const emit = defineEmits(['close', 'report-issue']);

const appVersion = formatReleaseLabel();

const REPO_BASE = {
  docs: {
    key: 'w4h-docs',
    label: 'Help & guides',
    url: 'https://github.com/USC-InfoLab/w4h-docs',
  },
  app: {
    key: 'w4h-app',
    label: 'Web app',
    url: 'https://github.com/USC-InfoLab/w4h-app',
  },
  api: {
    key: 'w4h-api',
    label: 'API server',
    url: 'https://github.com/USC-InfoLab/w4h-api',
  },
};

function treeUrl(base) {
  const branch = String(gitBranch || '').trim();
  if (!branch) return base;
  return `${base}/tree/${encodeURIComponent(branch).replace(/%2F/g, '/')}`;
}

const repoLinks = computed(() =>
  Object.values(REPO_BASE).map((repo) => ({
    ...repo,
    treeUrl: treeUrl(repo.url),
    issuesUrl: `${repo.url}/issues`,
  }))
);

function onReportIssue() {
  emit('report-issue');
  emit('close');
}
</script>

<style scoped>
.about-inline-link {
  vertical-align: baseline;
  text-decoration: underline;
}

.about-logos {
  display: flex;
  flex-wrap: nowrap;
  align-items: stretch;
  justify-content: space-between;
  gap: 1rem;
  padding-top: 0.25rem;
}

.about-logo-frame {
  display: inline-flex;
  flex: 1 1 0;
  align-items: center;
  justify-content: center;
  min-width: 0;
  height: 5rem;
  padding: 0.5rem 0.75rem;
  background: #fff;
  border: 1px solid var(--bs-border-color, #dee2e6);
  border-radius: 0.375rem;
}

.about-logo {
  display: block;
  width: auto;
  max-width: 100%;
  object-fit: contain;
}

/* CTSI is a dense mark; IMSC has baked-in padding — balance optical size. */
.about-logo-ctsi {
  height: 1.75rem;
}

.about-logo-imsc {
  height: 4.6rem;
}
</style>
