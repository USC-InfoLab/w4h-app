<template>
  <div
    v-if="open"
    class="modal fade show d-block"
    tabindex="-1"
    role="dialog"
    aria-modal="true"
    aria-labelledby="aboutModalTitle"
  >
    <div class="modal-dialog modal-dialog-centered">
      <div class="modal-content">
        <div class="modal-header">
          <h5 id="aboutModalTitle" class="modal-title">About W4H</h5>
          <button type="button" class="btn-close" aria-label="Close" @click="$emit('close')" />
        </div>
        <div class="modal-body">
          <p class="mb-2">
            <strong>W4H Toolkit</strong> — Wearables for Health and Disease Knowledge.
            A research platform for wearable data workflows in clinical trials.
          </p>
          <dl class="row small mb-3">
            <dt class="text-end col-sm-4">Version</dt>
            <dd class="text-start col-sm-8">{{ appVersion }}</dd>
            <dt v-if="gitBranch" class="text-end col-sm-4">Source branch</dt>
            <dd v-if="gitBranch" class="text-start col-sm-8"><code>{{ gitBranch }}</code></dd>
            <dt class="text-end col-sm-4">Funding</dt>
            <dd class="text-start col-sm-8">SC-CTSI Pilot Funding Program</dd>
            <dt class="text-end col-sm-4">Principal PI</dt>
            <dd class="text-start col-sm-8">Cyrus Shahabi, PhD</dd>
            <dt class="text-end col-sm-4">Co-Investigator</dt>
            <dd class="text-start col-sm-8">Luciano Nocera, PhD</dd>
          </dl>

          <p class="small mb-2">
            Something wrong or missing?
            <button type="button" class="btn btn-link btn-sm p-0 align-baseline about-inline-link" @click="onReportIssue">
              Report an issue
            </button>
            — emails the W4H team. Do not include PHI or identifiable study data.
          </p>

          <p class="small text-muted mb-1">
            For developers who want to file a GitHub issue on the matching source repo
            <span v-if="gitBranch"> (this build: <code>{{ gitBranch }}</code>)</span>:
          </p>
          <ul class="list-unstyled small mb-0">
            <li v-for="repo in repoLinks" :key="repo.key" class="mb-1">
              <a :href="repo.treeUrl" target="_blank" rel="noopener noreferrer">{{ repo.label }}</a>
              <span class="text-muted"> ({{ repo.key }})</span>
              —
              <a :href="repo.issuesUrl" target="_blank" rel="noopener noreferrer">Issues</a>
            </li>
          </ul>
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
</style>
