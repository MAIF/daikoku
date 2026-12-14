# CMS authentication pages: switch to path convention, document the pages

Issue: #852 · Branch: `master` (work in progress is uncommitted) · Created on 2026-12-08

## Goal

A tenant can replace its five unauthenticated screens (login, signup, forgotten password, new
password, two-factor) with CMS pages. This works today through five tenant settings. The goal of
this plan is to drop those settings and use a path convention instead, like the footer: if a CMS
page exists at the expected path it is served, otherwise the default React screen is shown. The
model pages are then offered in the documentation, displayed and downloadable as a single zip.

## Current state (uncommitted, in the working tree)

None of this has been compiled or run by the agent: the developer's backend (`sbt ~run`, port 9000)
and frontend (Vite, port 5173) were running, so no `sbt` or `npm` was launched alongside them. The
login page was checked by hand by the developer and worked once the right setting was selected.
Signup, reset and two-factor have never been exercised.

Done and still valid:

- `daikoku/public/javascripts/daikoku-auth.js`: declarative script served at
  `/assets/javascripts/daikoku-auth.js`. Forms are marked with `data-daikoku-auth` (`login`,
  `signup`, `reset`, `reset-validate`, `2fa`, `2fa-backup`). It calls the existing endpoints, shows
  `data-daikoku-auth-error[="code"]` (specific block first, bare attribute as fallback) or
  `data-daikoku-auth-success`, follows redirects, and dispatches `daikoku-auth:error` and
  `daikoku-auth:success`.
- `services/CmsRenderer.scala`: `{{daikoku-auth-script}}` helper, emits the script tag with
  `data-daikoku-auth-provider`.
- `controllers/LoginController.scala`: `findAuthCmsPage`, `renderAuthCmsPage`, `authScreen`, and the
  actions `signupPage`, `resetPage`, `resetValidatePage`, `twoFactorPage`. `loginPage` goes through
  `authScreen` for Local and LDAP. `?native` in the query forces the default screen.
- `conf/routes`: `GET /signup`, `GET /reset`, `GET /reset/password`, `GET /2fa` point to those
  actions.
- `controllers/AppError.scala`: `BadRequestWithCode(code, message)`, rendered as
  `{"error": message, "code": code}` with status 400. Signup errors use it: `name.empty`,
  `email.empty`, `password.mismatch`, `password.empty`, `password.weak`, `email.exists`.
  Behaviour change: an already used email now answers 400 instead of 409, and the message lost its
  "Conflict with" prefix.
- `javascript/vite.config.ts`: dev proxy `cmsAuthScreen` for `^/auth/[^/]+/login`, `^/signup`,
  `^/reset`, `^/2fa`. It forwards to the backend unless the URL contains `native`. In dev, when no
  CMS page is found, `authScreen` redirects to the same URL with `native=true` so Vite serves React.
- The "Authenticated page" label was renamed "Login required page" (en and fr).

Done and to be removed by this plan: the five settings `loginCmsPage`, `signupCmsPage`,
`resetCmsPage`, `resetValidateCmsPage`, `twoFactorCmsPage` (backend model, JSON, UI payload,
frontend types, form selectors, translations) and the tenant-conditional internal links.

## Decisions

- **Convention only, no setting.** Recognised CMS page paths:

  | Screen | Served URL | CMS page path | File in the CMS project |
  |---|---|---|---|
  | Login | `/auth/:provider/login` | `/auth/login` | `src/pages/auth/login.html` |
  | Signup | `/signup` | `/auth/signup` | `src/pages/auth/signup.html` |
  | Forgotten password | `/reset` | `/auth/reset` | `src/pages/auth/reset.html` |
  | New password | `/reset/password` | `/auth/reset-password` | `src/pages/auth/reset-password.html` |
  | Two-factor | `/2fa` | `/auth/2fa` | `src/pages/auth/2fa.html` |

- **No evolution.** Nothing is stored on the tenant, the page is looked up on each request, and no
  tenant has pages under `/auth/` yet, so no existing page is hijacked.
- **Escape hatch unchanged**: `?native=true` forces the default React screen.
- **Internal React links** to these screens always do a full page load, because the frontend no
  longer knows whether a CMS page exists.
- **Model pages live in the documentation only.** The CLI project template (`cms init`) does not
  change, otherwise every new project would replace the auth screens on its first push.
- **The zip is built in the browser** from the same files the documentation displays.
- **The author writes the messages** with the existing `{{translate}}` helper. The script only
  shows and hides blocks.

## Steps

### 1. Backend: look the page up by path

`controllers/LoginController.scala`

- `findAuthCmsPage(ctx, cmsPagePath: String)` uses
  `env.dataStore.cmsRepo.findByPath(ctx.tenant.id, cmsPagePath)` (exists in `storage/api.scala`),
  keeps the `visible` filter and the `?native` short-circuit.
- `authScreen(ctx, cmsPagePath: String)`.
- The five call sites pass `"/auth/login"`, `"/auth/signup"`, `"/auth/reset"`,
  `"/auth/reset-password"`, `"/auth/2fa"`.

### 2. Backend: remove the five settings

- `domain/tenantEntities.scala`: the five `DaikokuStyle` fields and the three keys exposed in the UI
  payload (`loginCmsPage`, `signupCmsPage`, `resetCmsPage`).
- `domain/json.scala`: read and write of the five fields.

Styles already saved in a dev database carry those keys. They are simply ignored on read.

### 3. Frontend: remove the settings, always reload

- `types/tenant.ts`: remove the fields from both interfaces.
- `components/adminbackoffice/tenants/forms/CustomizationForm.tsx`: remove the five selectors and
  their entries in the `flow`.
- `locales/en|fr/translation.json`: remove `tenant_edit.login_cmspage*`, `signup_cmspage*`,
  `reset_cmspage`, `reset_validate_cmspage*`, `two_factor_cmspage`. Keep the renamed
  `authenticated_cmspage` label.
- Internal links, no longer conditional on the tenant:
  - `components/utils/login.tsx`: `reloadDocument` on both `<Link>`, drop the `GlobalContext` import
    and read.
  - `components/utils/sidebar/panels/GuestPanel.tsx`: `reloadDocument`.
  - `contexts/modals/JoinTeamInvitationModal.tsx`: `window.location.href` in both branches.
  - `apps/DaikokuApp.tsx`, `ToLogin`: full page load outside maintenance mode.

### 4. Documentation: displayed pages and zip

- Model pages, single source: `manual/src/cms-auth-pages/` with `login.html`, `signup.html`,
  `reset.html`, `reset-password.html`, `2fa.html`. Each starts with the CMS header
  (`_authenticated: false`, `_exact: true`, `---`) and contains `{{daikoku-auth-script}}`.
- Component `manual/src/components/CmsAuthPages/index.js`, next to `DocumentationThemeHub`: imports
  the five files as text (`raw-loader`), shows each in a Docusaurus `CodeBlock`, and a button builds
  `daikoku-auth-pages.zip` with `jszip`. The zip holds `src/pages/auth/...` so it unzips at the root
  of a CMS project.
- `manual/package.json`: add `jszip` and `raw-loader`.
- New page `manual/docs/04-cli/042-apis-to-business-website/13-customize-authentication-pages.mdx`:
  the path convention, the helper, the script attributes, the error codes, `?native=true`, the
  endpoint table below for authors who write their own JavaScript, then the component.

  | Form | Endpoint | Body |
  |---|---|---|
  | `login` | `POST /auth/:provider/callback?redirect=` | form-urlencoded `username`, `password` |
  | `signup` | `POST /account` | JSON, every form field (`name`, `email`, `password`, `confirmPassword` required) |
  | `reset` | `POST /account/reset` | JSON `email` |
  | `reset-validate` | `POST /account/reset/validate?id=` | JSON `email`, `password`, `confirmPassword` |
  | `2fa` | `GET /api/2fa?token=&code=` | |
  | `2fa-backup` | `PUT /api/2fa` | JSON `backupCodes` |

### 5. Tests

- Backend spec: a page at `/auth/login` is served on `/auth/Local/login`. Without the page, or with
  `?native=true`, the default screen is served.
- Playwright, with helpers extracted so the test body reads as a scenario: login through the CMS
  page, failure then success, and the escape hatch.

## To verify while implementing

- A file `src/pages/auth/login.html` pushed by the CLI really gets the path `/auth/login`. Check in
  the database after `push`. A page pushed as `src/pages/login.html` got the id `-login` and the
  path `/login`.
- Private tenant: CSS and JS blocks referenced by an auth page (`/cms/pages/:id`) are served to an
  anonymous visitor. `/_/`, `/signup`, `/reset`, `/2fa`, `/account` and `/assets/` already pass the
  login filter (`login/api.scala`, `handleWhitelistedRoute`).
- `raw-loader` accepts `.html` imports from `manual/src` with Docusaurus 3.9.
- `daikoku-auth.js` is loaded with `type="module"`. Confirm it runs on the CLI `watch` preview too.

## Working rules for this repository

- The developer reviews every edit: one explanation in the chat, then one small edit, then the
  next. A new file is built piece by piece, never in one write.
- Any design choice (where a file lives, touching the build, a new route) is discussed in the chat
  with its alternatives before the first edit.
- When the dev backend and frontend are running, do not run `sbt`, `npm` or `curl` against them.
  They reload on their own. Check ports 9000, 5173 and 5432 before any `sbt` or `docker` command.
- Chat in French, repository content in English, no em dash or en dash anywhere.

## Verification

- `sbt ~run` terminal: no compilation error after steps 1 and 2.
- By hand on `http://localhost:5173`: unzip the pages into a CMS project, run `cargo run -- push`
  from `cli/`, then `/auth/Local/login`, `/signup`, `/reset`, `/reset/password?id=...` and
  `/2fa?token=...` show the CMS pages with nothing to configure. Deleting a page brings the React
  screen back, and so does `?native=true`.
- Documentation: `mise run doc`, the page shows the five files and the button downloads a zip that
  contains `src/pages/auth/*.html`.
- `mise run test:back` and the Playwright suite once the dev stack is stopped.
