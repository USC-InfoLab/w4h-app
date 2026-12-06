# UI Index

Structural map of `w4h-app` for agents and humans. **Index only** — not feature docs.

- Regenerate: `npm run index:ui`
- Generated: 2026-12-06
- Do not hand-edit the lists below; change code, then re-run the script.

## Orientation

| Area | Path |
|------|------|
| Router | `src/router/index.js` |
| Views | `src/views/` |
| Components | `src/components/` |
| Stores | `src/stores/` |
| Utils | `src/utils/` |
| Composables | `src/composables/` |
| Roles | `src/utils/roles.js` |

Shells: app (`NavBar`) vs Platform Admin (`AdminNavBar`). Project workspace: `ProjectWorkspaceView` → `ProjectAdminPanel` / `ProjectUserPanel`.

## Routes

| Path | Name | View | Meta |
|------|------|------|------|
| `/login` | login | `views/LoginView.vue` | guest |
| `/loginCode` | loginCode | `views/LoginWithCode.vue` | guest |
| `/request-access` | requestAccess | `views/RequestAccessView.vue` | guest |
| `/request-access/verify` | requestAccessVerify | `views/RequestAccessVerifyView.vue` | guest |
| `/invite/:token` | acceptInvite | `views/AcceptInviteView.vue` | guest |
| `/logout` | — | `→ /login` | — |
| `/` | default | `views/LoginView.vue` | guest |
| `/home` | home | `views/HomeView.vue` | auth |
| `/projects` | projects | `views/ProjectsView.vue` | auth |
| `/projects/:id` | projectWorkspace | `views/ProjectWorkspaceView.vue` | auth |
| `/contributions` | contributions | `views/ContributionsView.vue` | auth |
| `/contributions/:slug` | contributionDetail | `views/ContributionDetailView.vue` | auth |
| `/team/modules/:slug` | teamModuleDetail | `views/TeamModuleDetailView.vue` | auth |
| `/packages` | — | `→ /contributions` | — |
| `/packages/:slug` | contributionDetail | `—` | — |
| `/userProfileEdit` | userProfileEdit | `views/UserProfileEdit.vue` | auth |
| `/team/new` | newTeam | `views/NewTeamView.vue` | auth |
| `/team/settings` | teamSettings | `views/TeamSettingsView.vue` | auth |
| `/lab/settings` | labSettings | `views/LabSettingsView.vue` | auth, teamAdmin |
| `/teams` | teams | `views/admin/TeamsView.vue` | auth, teamAdmin |
| `/docs/new` | docNew | `→ /docs/home` | — |
| `/docs` | — | `→ /docs/home` | — |
| `/docs/:slug` | docs | `views/docs/DocsView.vue` | auth |
| `/admin/home` | adminHome | `views/admin/HomeView.vue` | auth, adminPage |
| `/admin/access-requests` | adminAccessRequests | `views/admin/AccessRequestsView.vue` | auth, adminPage, superAdmin |
| `/admin/invite-admin` | adminInviteAdmin | `views/admin/UsersAdd.vue` | auth, adminPage, superAdmin |
| `/admin/contributions` | adminContributions | `views/admin/ContributionsAdminView.vue` | auth, adminPage, superAdmin |
| `/admin/settings` | adminSettings | `views/admin/SettingsView.vue` | auth, adminPage, superAdmin |
| `/admin/audit-log` | adminAuditLog | `views/admin/AuditLogView.vue` | auth |
| `/admin/usage` | adminUsage | `views/admin/UsageView.vue` | auth, adminPage, superAdmin |
| `/admin/api-usage` | — | `→ /admin/usage` | — |
| `/admin/style-guide` | adminStyleGuide | `views/admin/StyleGuideView.vue` | auth, adminPage, superAdmin |
| `/admin/database` | adminDatabase | `→ /admin/settings` | — |
| `/admin/accounts` | accounts | `views/admin/AccountsView.vue` | auth, adminPage, superAdmin |
| `/admin/accounts/:id/edit` | accountsEdit | `views/admin/AccountsEdit.vue` | auth, adminPage, superAdmin |
| `/admin/accounts/add` | accountsAdd | `views/admin/AccountsAdd.vue` | auth, adminPage, superAdmin |
| `/admin/teams` | adminTeams | `views/admin/TeamsView.vue` | auth, adminPage, superAdmin |
| `/admin/teams/:id/edit` | adminTeamsEdit | `views/admin/TeamsEdit.vue` | auth |
| `/admin/projects` | adminProjects | `views/admin/ProjectsView.vue` | auth |
| `/admin/projects/add` | adminProjectsAdd | `views/admin/ProjectsAdd.vue` | auth, teamAdmin |
| `/admin/projects/:id/edit` | adminProjectsEdit | `views/admin/ProjectsEdit.vue` | auth |
| `/admin/datasets` | adminDatasets | `views/admin/DatasetsView.vue` | auth |
| `/admin/datasets/add` | adminDatasetsAdd | `views/admin/DatasetsAdd.vue` | auth, teamAdmin |
| `/admin/datasets/shares` | adminDatasetsShares | `views/admin/DatasetsSharesView.vue` | auth, teamAdmin |
| `/admin/datasets/:id/edit` | adminDatasetsEdit | `views/admin/DatasetsEdit.vue` | auth, teamAdmin |
| `/admin/users` | users | `views/admin/UsersView.vue` | auth, teamAdmin |
| `/admin/users/add` | usersAdd | `views/admin/UsersAdd.vue` | auth, teamAdmin |
| `/admin/usersAdd` | — | `→ /admin/users/add` | — |
| `/admin/usersEdit/:email` | usersEdit | `views/admin/UsersEdit.vue` | auth, teamAdmin |
| `/:pathMatch(.*)*` | not-found | `views/LoginView.vue` | guest |

## Views (38)

### `src/views/`
- AcceptInviteView.vue
- ContributionDetailView.vue
- ContributionsView.vue
- HomeView.vue
- LabSettingsView.vue
- LoginView.vue
- LoginWithCode.vue
- NewTeamView.vue
- ProjectsView.vue
- ProjectWorkspaceView.vue
- RequestAccessVerifyView.vue
- RequestAccessView.vue
- TeamModuleDetailView.vue
- TeamSettingsView.vue
- UserProfileEdit.vue

### `src/views/admin/`
- AccessRequestsView.vue
- AccountsAdd.vue
- AccountsEdit.vue
- AccountsView.vue
- AuditLogView.vue
- ContributionsAdminView.vue
- DatasetsAdd.vue
- DatasetsEdit.vue
- DatasetsSharesView.vue
- DatasetsView.vue
- HomeView.vue
- ProjectsAdd.vue
- ProjectsEdit.vue
- ProjectsView.vue
- SettingsView.vue
- StyleGuideView.vue
- TeamsEdit.vue
- TeamsView.vue
- UsageView.vue
- UsersAdd.vue
- UsersEdit.vue
- UsersView.vue

### `src/views/docs/`
- DocsView.vue

## Components (65)

### `src/components/`
- AboutModal.vue
- AdminNavBar.vue
- AiSecretKeyField.vue
- ApiCredentialCard.vue
- ChatAgentTurn.vue
- CopyBox.vue
- CopyCode.vue
- DocsAddNewDoc.vue
- DocsDeleteDocModal.vue
- DocsHome.vue
- DocsPageToc.vue
- DocsRefreshModal.vue
- DocsSearch.vue
- DocsSettingsModal.vue
- DocsSidebarNav.vue
- FeatureCard.vue
- GlobalChatPanel.vue
- GuestAuthLayout.vue
- InstallRecoveryCard.vue
- InviteRolePicks.vue
- MailSettingsCard.vue
- MdDocEditable.vue
- NavBar.vue
- PhiSafeChat.vue
- ReportIssueModal.vue
- RichDocEditor.vue
- TeamAiSettings.vue
- TeamProjectSwitcher.vue
- UsageExportCard.vue
- WhatsNewModal.vue

### `src/components/audit/`
- AuditLogPanel.vue

### `src/components/contributions/`
- ContributionKindBadges.vue
- ContributionRolesNote.vue

### `src/components/dataset/`
- DatasetClearDataModal.vue

### `src/components/home/`
- AdminLabHome.vue
- DatasetCatalogCard.vue
- ProjectAdminHome.vue
- ProjectUserHome.vue
- WelcomeNextSteps.vue

### `src/components/project/`
- AskSqlCard.vue
- CachedCohortSummary.vue
- CategoryManager.vue
- CategoryPicker.vue
- CohortAnalyticsPanel.vue
- CohortLineChart.vue
- FilePeekPane.vue
- ImportFileTable.vue
- OwningTeamPanel.vue
- ProjectAdminPanel.vue
- ProjectAnalyticsPanel.vue
- ProjectDatasetMasterDetail.vue
- ProjectDocsCard.vue
- ProjectHomePanel.vue
- ProjectHub.vue
- ProjectIrbReportPanel.vue
- ProjectRedcapCard.vue
- ProjectReportsPanel.vue
- ProjectUserPanel.vue
- RunContributionDialog.vue
- SignalProvenanceList.vue

### `src/components/richdoc/`
- TableSizePicker.vue
- WzMenu.vue

### `src/components/viz/`
- ChartCard.vue
- ChatChart.vue
- SignalExplorer.vue

## Supporting modules

**Stores:** `stores/chat.js`, `stores/counter.js`, `stores/ui.js`, `stores/user.js`

**Utils:** `utils/api.js`, `utils/browserCredentials.js`, `utils/cards.js`, `utils/chatMarkdown.js`, `utils/chatReply.js`, `utils/clientUsage.js`, `utils/columnProfile.js`, `utils/contributionKinds.js`, `utils/defs.js`, `utils/docMedia.js`, `utils/docsHeadingId.js`, `utils/dumpProfile.js`, `utils/format.js`, `utils/fs.js`, `utils/importerDetect.js`, `utils/importerSlugForDataset.js`, `utils/knownWearables.js`, `utils/loginRemember.js`, `utils/pageCategories.js`, `utils/password-validator.js`, `utils/projectAnalyses.js`, `utils/release.js`, `utils/roles.js`, `utils/textPeek.js`, `utils/toc.js`

**Composables:** `composables/useDictation.js`, `composables/useDocsAudience.js`, `composables/useDocTypes.js`, `composables/useProjectNav.js`, `composables/useTeamContext.js`, `composables/useVgtTheme.js`
