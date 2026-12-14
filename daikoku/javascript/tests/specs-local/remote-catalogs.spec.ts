import { expect, Page, test } from '@playwright/test';
import { E2E_GITHUB_TOKEN, E2E_REPOSITORY, resetState } from './utils';

test.beforeEach(async () => {
  await resetState();
});

const loginAsTenantAdmin = async (page: Page) => {
  await page.goto('/auth/Local/login');
  await page.locator('input[name="username"]:visible').fill('admin@foo.bar');
  await page.locator('input[name="password"]:visible').fill('password');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/auth'));
};

const openResourceLoader = async (page: Page) => {
  await loginAsTenantAdmin(page);
  await page.goto('/settings/settings/resource-loader');
};

const checkResources = async (page: Page, yaml: string) => {
  await page.locator('.cm-content').click();
  await page.keyboard.insertText(yaml);
  await page.getByRole('button', { name: 'Vérifier' }).click();
};

const openReport = (page: Page) =>
  page.getByRole('button', { name: 'Rapport complet' }).click();

// react-forms renders the label of a checkbox next to it, without linking them
const checkOption = (page: Page, label: string) =>
  page
    .locator('div')
    .filter({ has: page.getByText(label, { exact: true }) })
    .filter({ has: page.getByRole('checkbox') })
    .last()
    .getByRole('checkbox')
    .click();

// e.g. createSlugFolderCatalog(page, 'valid') reads the valid/ folder of the repository
const createSlugFolderCatalog = async (page: Page, scenario: string) => {
  await page.goto('/settings/settings/remote-catalogs');
  await page.getByRole('button', { name: 'Créer un catalogue' }).click();
  await page.getByLabel('Nom').fill(scenario);
  await page.locator('.react-form-select__dropdown-indicator').first().click();
  await page.getByText('github', { exact: true }).click();
  await page.getByLabel('Dépôt').fill(E2E_REPOSITORY);
  await page.getByLabel('Branche').fill('main');
  await page.getByLabel('Chemin').fill(scenario);

  if (E2E_GITHUB_TOKEN) {
    await page.getByLabel('Jeton', { exact: true }).fill(E2E_GITHUB_TOKEN);
  }

  await checkOption(page, 'Un dossier par équipe');
  await checkOption(page, "Dossiers nommés d'après l'équipe");
  await page.getByRole('button', { name: 'Créer', exact: true }).click();
};

const testCatalog = async (page: Page, name: string) => {
  const catalog = page.getByRole('listitem', { name });

  await catalog.getByRole('button', { name: 'Actions' }).click();
  await catalog.getByText('Tester', { exact: true }).click();
};

test('A listing read outside the path of a source explains why it is not followed', async ({ page }) => {
  const listing = [
    'apiVersion: daikoku.io/v1',
    'kind: RemoteCatalogListing',
    'spec:',
    '  catalog_listing:',
    '    - team.yaml',
  ].join('\n');

  await openResourceLoader(page);
  await checkResources(page, listing);
  await openReport(page);

  await expect(page.locator('.catalog-report')).toContainText(
    'This listing is not followed. A listing is followed only when it is the path of the source and the only document of its file.'
  );
});

test('A team folder named after the slug of its team is accepted', async ({ page }) => {
  await loginAsTenantAdmin(page);
  await createSlugFolderCatalog(page, 'valid');
  await testCatalog(page, 'valid');

  const report = page.locator('.catalog-report');

  await expect(report).toContainText('Équipe Catalogue');
  await expect(report).toContainText('Catalogue E2E');
  await expect(report).not.toContainText('Erreurs');
});

test('An entity of another team in a team folder is refused', async ({ page }) => {
  await loginAsTenantAdmin(page);
  await createSlugFolderCatalog(page, 'other-team');
  await testCatalog(page, 'other-team');

  await expect(page.locator('.catalog-report')).toContainText(
    "Belongs to team 'team-e2e-autre', not to 'teams/equipe-catalogue'"
  );
});

test('A team folder named by id is refused when folders are named after the team', async ({ page }) => {
  await loginAsTenantAdmin(page);
  await createSlugFolderCatalog(page, 'folder-by-id');
  await testCatalog(page, 'folder-by-id');

  await expect(page.locator('.catalog-report')).toContainText(
    "Folder 'teams/team-e2e-catalogue' does not match any team"
  );
});

test('A personal team of two members is refused', async ({ page }) => {
  const team = [
    'kind: team',
    '_id: team-pair',
    '_tenant: default',
    'type: Personal',
    'name: Pair',
    'contact: pair@acme.io',
    'users:',
    '  - email: admin@foo.bar',
    '    teamPermission: Administrator',
    '  - email: nobody@acme.io',
    '    teamPermission: User',
  ].join('\n');

  await openResourceLoader(page);
  await checkResources(page, team);
  await openReport(page);

  await expect(page.locator('.catalog-report')).toContainText(
    'A personal team has a single member.'
  );
});
