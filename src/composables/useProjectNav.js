import { shallowRef } from 'vue';

// The open project's sections, shown as tabs in the top bar (NavBar) while a ProjectHub is mounted.
// ProjectHub publishes { items: [{ id, label, icon }], section }; null means no project is open.
const projectNav = shallowRef(null);
// Last project chrome — kept so Help (and similar side trips) can keep the same tabs
// instead of swapping to the global Datasets / Contributions / Help layout.
const lastProjectNav = shallowRef(null);

export function useProjectNav() {
  return {
    projectNav,
    lastProjectNav,
    setProjectNav(value) {
      projectNav.value = value;
      if (value) lastProjectNav.value = value;
    },
    clearProjectNav() {
      projectNav.value = null;
    },
    /** Drop remembered project chrome (e.g. leaving for app home). */
    clearLastProjectNav() {
      projectNav.value = null;
      lastProjectNav.value = null;
    },
  };
}
