import { expect, test } from '@playwright/test';
import { IUser } from './users';
import {
  EMAIL_UI, adminApikeyId, adminApikeySecret, exposedPort,
  findAndGoToTeam, resetState, tenant
} from './utils';

// a member that a catalog created from an unknown email, without a password
const CATALOG_MEMBER: IUser = {
  id: 'catalog-member',
  email: 'catalog.member@dundermifflin.com',
  name: 'Catalog Member',
  password: 'Pa$$w0rd',
};

const postToAdminApi = (path: string, body: object) =>
  fetch(`http://localhost:${exposedPort}/admin-api/${path}`, {
    method: 'POST',
    headers: {
      "Authorization": `Basic ${btoa(adminApikeyId + ":" + adminApikeySecret)}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });

test.beforeEach(async () => {
  await resetState();
});

test('A member created by a catalog signs up with its email and finds its team', async ({ page }) => {
  await postToAdminApi('users', {
    _id: CATALOG_MEMBER.id,
    name: CATALOG_MEMBER.email,
    email: CATALOG_MEMBER.email,
    tenants: [tenant],
    metadata: { created_by: 'remote_catalog=cat-1' },
  });
  await postToAdminApi('teams', {
    _id: 'team-catalog',
    _tenant: tenant,
    type: 'Organization',
    name: 'Catalog Team',
    description: '',
    contact: 'catalog.team@dundermifflin.com',
    verified: true,
    users: [{ userId: CATALOG_MEMBER.id, teamPermission: 'User' }],
  });

  await page.goto('/signup');
  await page.getByRole('textbox', { name: 'Nom' }).fill(CATALOG_MEMBER.name);
  await page.getByRole('textbox', { name: 'Courriel' }).fill(CATALOG_MEMBER.email);
  await page.locator('input[name="password"]:visible').fill(CATALOG_MEMBER.password!);
  await page.getByRole('textbox', { name: 'Confirmation du mot de passe' }).fill(CATALOG_MEMBER.password!);
  await page.getByRole('button', { name: "Création d'un compte" }).click();
  await expect(page.getByRole('heading', { name: 'Confirmation de votre compte' })).toBeVisible();

  await page.goto(EMAIL_UI);
  await page.getByText('Confirmez votre adresse e-mail pour activer votre compte Dunder Mifflin', { exact: true }).click();
  const confirmationPagePromise = page.waitForEvent('popup');
  await page.getByRole('link', { name: '👉 [Confirmer mon adresse e-mail' }).click();
  const confirmationPage = await confirmationPagePromise;
  await expect(confirmationPage.getByRole('heading', { name: 'Création de compte approuvée' })).toBeVisible();

  await confirmationPage.goto('/auth/Local/login');
  await confirmationPage.locator('input[name="username"]:visible').fill(CATALOG_MEMBER.email);
  await confirmationPage.locator('input[name="password"]:visible').fill(CATALOG_MEMBER.password!);
  await confirmationPage.getByRole('button', { name: 'Se connecter' }).click();
  await confirmationPage.waitForURL((url) => !url.pathname.startsWith('/auth'));
  await findAndGoToTeam('Catalog Team', confirmationPage);
  await expect(confirmationPage.getByRole('heading', { name: 'Catalog Team' })).toBeVisible();
});
