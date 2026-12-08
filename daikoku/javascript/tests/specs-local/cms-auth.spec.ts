import { expect, Page, test } from '@playwright/test';
import { MICHAEL } from './users';
import { createCmsPage, exposedPort, giveLocalPassword, resetState } from './utils';

const cmsLoginPage = `
<html>
  <head>{{daikoku-auth-script}}</head>
  <body>
    <h1>CMS login</h1>
    <form data-daikoku-auth="login">
      <input type="text" name="username">
      <input type="password" name="password">
      <p data-daikoku-auth-error hidden>Wrong credentials</p>
      <button type="submit">Enter</button>
    </form>
  </body>
</html>`;

const submitCmsLogin = async (page: Page, password: string) => {
  await page.locator('input[name="username"]').fill(MICHAEL.email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Enter' }).click();
};

test.beforeEach(async () => {
  await resetState();
  await giveLocalPassword(MICHAEL);
  await createCmsPage('/auth/login', cmsLoginPage);
});

test('[#852] Sign in through the CMS login page', async ({ page }) => {
  await page.goto(`http://localhost:${exposedPort}/auth/Local/login`);
  await expect(page.getByRole('heading', { name: 'CMS login' })).toBeVisible();

  await submitCmsLogin(page, 'wrong password');
  await expect(page.getByText('Wrong credentials')).toBeVisible();

  await submitCmsLogin(page, 'password');
  await page.getByRole('link', { name: 'API papier' }).waitFor({ state: 'visible' });
});

test('[#852] ?native=true brings the default login screen back', async ({ page }) => {
  await page.goto(`http://localhost:${exposedPort}/auth/Local/login?native=true`);

  await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'CMS login' })).toBeHidden();
});
