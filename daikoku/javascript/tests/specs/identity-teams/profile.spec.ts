import test, { expect } from '@playwright/test';
import { JIM } from '../users';
import { adminApikeyId, adminApikeySecret, exposedPort, HOME, loginAs, loginLocalAs, logout, otoroshiAdminApikeyId, otoroshiAdminApikeySecret } from '../utils';
import otoroshi_data from '../../config/otoroshi/otoroshi-state.json' with { type : "json" };

test.beforeEach(async () => {
  await Promise.all([
    fetch(`http://localhost:${exposedPort}/admin-api/state/reset`, {
      method: 'POST',
      headers: {
        "Authorization": `Basic ${btoa(adminApikeyId + ":" + adminApikeySecret)}`
      }
    }),
    fetch('http://localhost:1080/api/emails', {
      method: 'DELETE'
    }),
    fetch(`http://otoroshi-api.oto.tools:8080/api/otoroshi.json`, {
      method: 'POST',
      headers: {
        "Otoroshi-Client-Id": otoroshiAdminApikeyId,
        "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
        "Host": "otoroshi-api.oto.tools",
      },
      body: JSON.stringify(otoroshi_data)
    })
  ])
})

test("Changer la langue par défaut du profil recharge la page en anglais", async ({ page }) => {
  // Le tenant a "Fr" comme langue par défaut : l'UI démarre donc en français.
  await page.goto(HOME);
  await loginAs(JIM, page);

  await page.goto(`${HOME}me`);

  await expect(page.getByText('Langue par défaut')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible();

  await page.locator('.react-form-select__input-container').click();
  await page.getByRole('option', { name: 'English', exact: true }).click();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Default language')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save' })).toBeVisible();

  await page.locator('.react-form-select__input-container').click();
  await page.getByRole('option', { name: 'Français', exact: true }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Langue par défaut')).toBeVisible();
});

test("Un user LDAP n'a pas de changement de mot de passe dans son profil", async ({ page }) => {
  await page.goto(HOME);
  await loginAs(JIM, page);

  await page.goto(`${HOME}me`);
  await page.getByText('Sécurité', { exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Mettre à jour le mot de passe' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Authentification à deux facteurs (2FA)' })).toBeVisible();
});

test('Un user peut changer son mot de passe sur un tenant en auth locale', async ({ page }) => {
  const NEW_PASSWORD = 'Passw0rd!!!';

  await Promise.all([
    fetch(`http://localhost:${exposedPort}/admin-api/tenants/default`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${btoa(adminApikeyId + ':' + adminApikeySecret)}`,
      },
      body: JSON.stringify([{ op: 'replace', path: '/authProvider', value: 'Local' }]),
    }),
    fetch(`http://localhost:${exposedPort}/admin-api/users/${JIM.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${btoa(adminApikeyId + ':' + adminApikeySecret)}`,
      },
      body: JSON.stringify([{ op: 'replace', path: '/password', value: '$2a$10$/Vpj1lFN0AcCfbutd7FJwO0j1vU4X0fR6t.4vvWBqSEqtoUFFxfDG' }]),
    }),
  ]);

  await page.goto(HOME);
  await loginLocalAs(JIM, page);
  await expect(page.getByRole('button', { name: 'Mes équipes' })).toBeVisible();

  await page.goto(`${HOME}me`);
  await page.getByText('Sécurité', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Ancien mot de passe' }).fill('password');
  await page.getByRole('textbox', { name: 'Nouveau mot de passe' }).fill(NEW_PASSWORD);
  await page.getByRole('textbox', { name: 'Confirmation du mot de passe' }).fill(NEW_PASSWORD);

  const passwordUpdate = page.waitForResponse((response) => response.url().endsWith('/api/me/password'));
  await page.getByRole('button', { name: 'Mettre à jour le mot de passe' }).click();
  expect((await passwordUpdate).status()).toBe(200);

  await logout(page);
  await loginLocalAs({ ...JIM, password: NEW_PASSWORD }, page);
  await expect(page.getByRole('button', { name: 'Mes équipes' })).toBeVisible();
});
