import { expect, Page, test } from '@playwright/test';
import { MICHAEL } from './users';
import { deployCatalog, findLinkInMail, giveLocalPassword, resetState } from './utils';

const HOLLY = {
  name: 'Holly Flax',
  email: 'holly.flax@dundermifflin.com',
  password: 'Pa$$w0rd',
};

const cmsForm = (page: Page, kind: string) =>
  page.locator(`form[data-daikoku-auth="${kind}"]`);

const submitCmsForm = async (page: Page, fields: Record<string, string>) => {
  for (const [name, value] of Object.entries(fields)) {
    await page.locator(`input[name="${name}"]`).fill(value);
  }

  await page.locator('button[type="submit"]').click();
};

const signInWithCmsPage = async (page: Page, email: string, password: string) => {
  await page.goto('/auth/Local/login');
  await expect(cmsForm(page, 'login')).toBeVisible();

  await submitCmsForm(page, {
    username: email,
    password,
  });
};

const expectSignedIn = async (page: Page) => {
  await page.waitForURL((url) => !url.pathname.startsWith('/auth'));

  await page.goto('/apis');
  await page.getByRole('link', { name: 'API papier' }).waitFor({ state: 'visible' });
};

test.beforeEach(async () => {
  await resetState();
  await giveLocalPassword(MICHAEL);
  await deployCatalog('cms-auth-pages');
});

test('[#852] Sign in through the CMS login page', async ({ page }) => {
  await signInWithCmsPage(page, MICHAEL.email, 'wrong password');
  await expect(page.locator('[data-daikoku-auth-error]')).toBeVisible();

  await submitCmsForm(page, {
    username: MICHAEL.email,
    password: 'password',
  });
  await expectSignedIn(page);
});

test('[#852] Sign up through the CMS signup page', async ({ page }) => {
  await page.goto('/signup');
  await expect(cmsForm(page, 'signup')).toBeVisible();

  await submitCmsForm(page, {
    name: HOLLY.name,
    email: HOLLY.email,
    password: HOLLY.password,
    confirmPassword: HOLLY.password,
  });
  await expect(page.locator('[data-daikoku-auth-success]')).toBeVisible();

  const confirmationLink = await findLinkInMail(HOLLY.email, '/api/account/_validate');
  await page.goto(confirmationLink!);

  await signInWithCmsPage(page, HOLLY.email, HOLLY.password);
  await expectSignedIn(page);
});

test('[#852] Reset a password through the CMS reset pages', async ({ page }) => {
  const newPassword = 'N3w-Pa$$w0rd';

  await page.goto('/reset');
  await expect(cmsForm(page, 'reset')).toBeVisible();

  await submitCmsForm(page, {
    email: MICHAEL.email,
  });
  await expect(page.locator('[data-daikoku-auth-success]')).toBeVisible();

  const resetLink = await findLinkInMail(MICHAEL.email, '/reset/password');
  await page.goto(resetLink!);
  await expect(cmsForm(page, 'reset-validate')).toBeVisible();

  await submitCmsForm(page, {
    email: MICHAEL.email,
    password: newPassword,
    confirmPassword: newPassword,
  });
  await expect(page.locator('[data-daikoku-auth-success]')).toBeVisible();

  await signInWithCmsPage(page, MICHAEL.email, newPassword);
  await expectSignedIn(page);
});

test('[#852] ?native=true brings the default login screen back', async ({ page }) => {
  await page.goto('/auth/Local/login?native=true');

  await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  await expect(cmsForm(page, 'login')).toBeHidden();
});
