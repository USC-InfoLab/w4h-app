import pkg from '../../package.json';

export const releaseName =
  import.meta.env.VITE_RELEASE_NAME || pkg.releaseName || '';

export const appVersion =
  import.meta.env.VITE_VERSION || import.meta.env.VITE_APP_VERSION || pkg.version;

export const gitHash = import.meta.env.VITE_GIT_HASH || '';

/** Optional build-time branch (e.g. luciano/docker-pilot-install). Used for About → GitHub tree links. */
export const gitBranch = String(import.meta.env.VITE_GIT_BRANCH || '').trim();

export function formatReleaseLabel() {
  return [releaseName, appVersion].filter(Boolean).join(' ');
}
