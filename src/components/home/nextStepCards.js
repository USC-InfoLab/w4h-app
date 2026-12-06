export const ADMIN_NEXT_STEPS_KEY = 'w4h.adminNextSteps';
export const USER_NEXT_STEPS_KEY = 'w4h.userNextSteps';

/**
 * @param {{ hasTeam?: boolean, labName?: string }} opts
 * Pilot (ADR-031): team already exists — confirm the lab name, then project → load → analyze.
 * Approved Admin (ADR-028, ADR-036): name the lab first, then the same path.
 * Invite people / extra teams are optional later.
 */
export function getAdminNextStepCards({ hasTeam = false, labName = '' } = {}) {
  const cards = [];
  const name = String(labName || '').trim();

  if (!hasTeam) {
    cards.push({
      title: 'Name your lab',
      text: 'Your lab is the research group you run: its Admins, datasets and projects. Signing in alone does not create one.',
      to: { name: 'newTeam' },
      label: 'Name lab',
    });
  } else {
    cards.push({
      title: 'Your lab',
      text: name
        ? `This lab is named “${name}”. That name was set when the lab was created. Open Lab settings to rename it, add a logo, or set short header text.`
        : 'Open Lab settings to see the lab name, rename it, add a logo, or set short header text.',
      to: { name: 'labSettings' },
      label: 'Lab settings',
    });
  }

  cards.push(
    {
      title: 'Create a project',
      text: 'Your study workspace: linked datasets, analytics, notebooks, and project documentation (protocol and notes) in one place. Inviting colleagues can wait.',
      to: { name: 'adminProjectsAdd' },
      label: 'Add project',
    },
    {
      title: 'Load your data',
      text: 'Open the project → Project datasets, pick the empty dataset and drop your device export on the card (Fitbit, glucose, Empatica, …). The command line is optional. Shared Fitbit/ICDE sample packages are under Contributions for demos. Once tables exist, Re-run import updates them.',
      to: { name: 'adminProjects' },
      label: 'Open projects',
    },
    {
      title: 'Analyze and document',
      text: 'On the project, use Analytics and Contributions for charts and notebooks. Keep protocol and working notes in the same project’s documentation — not a separate Help area.',
      to: { name: 'docs', params: { slug: 'welcome-admin' } },
      label: 'Open guide',
    },
  );

  return cards;
}

/** @deprecated Prefer getAdminNextStepCards({ hasTeam }) */
export const adminNextStepCards = getAdminNextStepCards();

export const userNextStepCards = [
  {
    title: 'Your project',
    text: 'Open Project for study info and which datasets are linked. You cannot add datasets or edit raw tables.',
    to: { name: 'projects' },
    label: 'Open projects',
  },
  {
    title: 'Loaded data',
    text: 'A dataset is loaded when tables show on the overview. Sample data on a demonstration project is read-only.',
    to: { name: 'projects' },
    label: 'View datasets',
  },
  {
    title: 'Analyze and document',
    text: 'Use Project analytics and Contributions for charts and notebooks on loaded tables. Protocol and notes live in that project’s documentation. Ask an Admin if tables are missing.',
    to: { name: 'contributions' },
    label: 'Open Contributions',
  },
];

export function isAdminNextStepsDismissed() {
  return localStorage.getItem(ADMIN_NEXT_STEPS_KEY) === 'dismissed';
}

export function dismissAdminNextSteps() {
  localStorage.setItem(ADMIN_NEXT_STEPS_KEY, 'dismissed');
}

export function restoreAdminNextSteps() {
  localStorage.removeItem(ADMIN_NEXT_STEPS_KEY);
}

export function isUserNextStepsDismissed() {
  return localStorage.getItem(USER_NEXT_STEPS_KEY) === 'dismissed';
}

export function dismissUserNextSteps() {
  localStorage.setItem(USER_NEXT_STEPS_KEY, 'dismissed');
}
