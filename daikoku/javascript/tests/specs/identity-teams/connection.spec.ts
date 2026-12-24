import test, { expect } from '@playwright/test';
import { JIM, MICHAEL, PAM } from '../users';
import { ACCUEIL, adminApikeyId, adminApikeySecret, EMAIL_UI, exposedPort, HOME, loginAs, otoroshiAdminApikeyId, otoroshiAdminApikeySecret } from '../utils';
import otoroshi_data from '../../config/otoroshi/otoroshi-state.json' with { type: "json" };

const isLocalLogin = (url: URL) =>
  url.origin === new URL(HOME).origin && url.pathname === '/auth/Local/login';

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

test('[ASOAPI-10358] - Se connecter pour la première fois', async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(PAM, page)
  // await expect(page.getByText(PAM.name)).toBeVisible();
  await page.getByRole('img', { name: 'user menu' }).click();
  await expect(page.locator('#app')).toContainText(PAM.email);
  await page.getByRole('button', { name: 'Taper / pour rechercher' }).click();
  await expect(page.getByRole('link', { name: PAM.name })).toBeVisible();
});
test('[ASOAPI-10359] - Se connecter pour la première fois en tant qu\'administrateur d\'équipe', async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(JIM, page)
  await page.getByRole('button', { name: 'Taper / pour rechercher' }).click();
  await expect(page.getByRole('link', { name: JIM.name })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Vendeurs' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Logistique' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Rechercher une API, équipe,' }).press('Escape');
  await page.getByRole('img', { name: 'user menu' }).click();
  await expect(page.locator('#app')).toContainText(JIM.email);
});

test('Se connecter et se deconnecter depuis une page conserve la localisation', async ({ page }) => {
  await page.goto(`${HOME}api-division/api-papier/1.0.0/pricing`);
  await loginAs(JIM, page, false)
  await expect(page).toHaveURL(`${HOME}api-division/api-papier/1.0.0/pricing`)

  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();
  await expect(page).toHaveURL(`${HOME}api-division/api-papier/1.0.0/pricing`)
});

test('Se connecter depuis la modale de la page des plan de souscription conserve la localisation', async ({ page }) => {
  await page.goto(`${HOME}api-division/api-papier/1.0.0/pricing`);


  await page.getByRole('listitem', { name: 'dev' }).getByRole('button').click();
  await page.getByRole('link', { name: 'Se connecter' }).click();
  await page.locator('input[name="username"]').fill(JIM.email);
  await page.locator('input[name="password"]').fill('password');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page).toHaveURL(`${HOME}api-division/api-papier/1.0.0/pricing`)
});

test("[#1102] - Se connecter ne récupère jamais une session d'impersonation laissée ouverte", async ({ page, browser }) => {
  // Un admin impersonne un user puis abandonne sa session sans quitter
  // l'impersonation : la session d'impersonation (qui porte l'email du user
  // impersonné) reste en base. Le vrai user ne doit jamais la récupérer à la
  // connexion.
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);

  await page.goto(`${HOME}settings/users`);
  const popupPromise = page.waitForEvent('popup');
  await page.getByLabel('Jim Halpert').getByRole('link').filter({ hasText: /^$/ }).click();
  const impersonationPage = await popupPromise;
  await impersonationPage.getByRole('button', { name: 'user menu' }).click();
  await expect(impersonationPage.locator('#app')).toContainText(JIM.email);
  // On laisse volontairement l'impersonation en cours (pas de "Quitter l'impersonation").

  // Le vrai Jim se connecte dans un contexte navigateur isolé (pas de cookie partagé).
  const jimContext = await browser.newContext();
  const jimPage = await jimContext.newPage();
  await jimPage.goto(ACCUEIL);
  await loginAs(JIM, jimPage);

  await jimPage.getByRole('img', { name: 'user menu' }).click();
  await expect(jimPage.locator('#app')).toContainText(JIM.email);
  // La session de Jim doit être une vraie session, sans bannière d'impersonation.
  await expect(jimPage.getByRole('link', { name: 'Quitter l\'impersonation' })).toHaveCount(0);

  // 3 sessions en base (Michael + impersonation orpheline + nouvelle session de Jim).
  const sessions = await fetch(`http://localhost:${exposedPort}/admin-api/sessions`, {
    headers: {
      Authorization: `Basic ${btoa(adminApikeyId + ':' + adminApikeySecret)}`,
    },
  }).then((r) => r.json());
  expect(sessions).toHaveLength(3);

  await jimContext.close();
});

test('Sans auth locale, les pages signup et reset redirigent vers le catalogue', async ({ page }) => {
  await page.goto(`${HOME}signup`);
  await expect(page).toHaveURL(ACCUEIL);
  await expect(page.getByRole('button', { name: 'Création d\'un compte' })).toHaveCount(0);

  await page.goto(`${HOME}reset`);
  await expect(page).toHaveURL(ACCUEIL);
  await expect(page.getByRole('button', { name: 'Réinitialisation' })).toHaveCount(0);
});

test('Sans auth locale, la page de login locale de secours n\'affiche ni reset ni création de compte', async ({ page }) => {
  await page.goto(`${HOME}auth/Local/login`);

  await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mot de passe oublié ?' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Créer un compte' })).toHaveCount(0);
});

test('Sans auth locale, l\'API refuse la création de compte et le reset', async ({ page }) => {
  const accountCreation = await page.request.post(`${HOME}account`, {
    data: {
      name: 'Erin Hannon',
      email: 'erin.hannon@dundermifflin.com',
      password: 'Passw0rd!!!',
      confirmPassword: 'Passw0rd!!!',
    },
  });
  expect(accountCreation.status()).toBe(403);

  const passwordReset = await page.request.post(`${HOME}account/reset`, {
    data: {
      email: MICHAEL.email,
    },
  });
  expect(passwordReset.status()).toBe(403);

  const emails = await fetch(`${EMAIL_UI}/api/emails`).then((r) => r.json());
  expect(emails).toHaveLength(0);
});

test.describe('Tenant privé', () => {
  const setTenantPrivate = async (isPrivate: boolean) =>
    fetch(`http://localhost:${exposedPort}/admin-api/tenants/default`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${btoa(adminApikeyId + ':' + adminApikeySecret)}`,
      },
      body: JSON.stringify([{ op: 'replace', path: '/isPrivate', value: isPrivate }]),
    });

  const setTenantAuthLocal = async () =>
    Promise.all([
      fetch(`http://localhost:${exposedPort}/admin-api/tenants/default`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${btoa(adminApikeyId + ':' + adminApikeySecret)}`,
        },
        body: JSON.stringify([{ op: 'replace', path: '/authProvider', value: 'Local' }]),
      }),
      fetch(`http://localhost:${exposedPort}/admin-api/users/${MICHAEL.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${btoa(adminApikeyId + ':' + adminApikeySecret)}`,
        },
        body: JSON.stringify([{ op: 'replace', path: '/password', value: '"$2a$10$/Vpj1lFN0AcCfbutd7FJwO0j1vU4X0fR6t.4vvWBqSEqtoUFFxfDG"' }]),
      }),
    ]);

  // test.afterEach(async () => {
  //   await setTenantPrivate(false);
  // });

  test('Un tenant privé redirige vers la page de login', async ({ page }) => {
    await setTenantPrivate(true);
    await page.goto(ACCUEIL);
    await expect(page).toHaveURL(/\/auth\/.*\/login/);
    await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  });

  test('Un user peut se connecter et se déconnecter sur un tenant privé', async ({ page }) => {
    await setTenantPrivate(true);
    await page.goto(ACCUEIL);
    await expect(page).toHaveURL(/\/auth\/.*\/login/);

    await page.locator('input[name="username"]').fill(JIM.email);
    await page.locator('input[name="password"]').fill('password');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.getByRole('link', { name: 'API papier' })).toBeVisible();

    await page.getByRole('img', { name: 'user menu' }).click();
    await page.getByRole('link', { name: 'Déconnexion' }).click();
    await expect(page).toHaveURL(/\/auth\/.*\/login/);
  });

  test('La page reset password est accessible sur un tenant privé avec auth locale', async ({ page }) => {
    await setTenantAuthLocal();
    await setTenantPrivate(true);

    await page.goto(ACCUEIL)
    await expect(page).toHaveURL(isLocalLogin);
    await page.getByRole('link', { name: 'Mot de passe oublié ?' }).click();
    await page.getByRole('textbox', { name: 'Courriel' }).fill(MICHAEL.email);
    await page.getByRole('button', { name: 'Réinitialisation' }).click();
    await expect(page.getByText('Vous recevrez un courrier')).toBeVisible();
    await page.goto(EMAIL_UI);
    await page.locator('div').filter({ hasText: /^no-reply@dundermifflin\.com$/ }).click();
    const page4Promise = page.waitForEvent('popup');
    await page.getByRole('link', { name: 'Réinitialiser' }).click();
    const page4 = await page4Promise;
    await page4.getByRole('textbox', { name: 'Courriel' }).fill(MICHAEL.email);
    await page4.getByRole('textbox', { name: 'Courriel' }).press('Tab');
    const NEW_PASSWORD = 'Passw0rd!!!'
    await page4.locator('form').locator('#password').fill(NEW_PASSWORD);
    await page4.getByRole('textbox', { name: 'Confirmation de mot de passe' }).fill(NEW_PASSWORD);
    await page4.getByRole('button', { name: 'Réinitialisation' }).click();
    await expect(page4).toHaveURL(isLocalLogin);
    await page4.locator('input[type="text"]').fill('michael.scott@dundermifflin.com');
    await page4.locator('form').locator('input[name="password"]').fill('Passw0rd!!!');
    await page4.getByRole('button', { name: 'Se connecter' }).click();
    await page4.getByRole('button', { name: 'user menu' }).click();
    await expect(page4.locator('#app')).toContainText(MICHAEL.email);
  });

  test('Le reset avec un courriel inconnu affiche le même message sans envoyer de courrier', async ({ page }) => {
    await setTenantAuthLocal();
    await setTenantPrivate(true);

    await page.goto(ACCUEIL)
    await expect(page).toHaveURL(isLocalLogin);
    await page.getByRole('link', { name: 'Mot de passe oublié ?' }).click();
    await page.getByRole('textbox', { name: 'Courriel' }).fill('inconnu@dundermifflin.com');
    await page.getByRole('button', { name: 'Réinitialisation' }).click();
    await expect(page.getByText('Vous recevrez un courrier')).toBeVisible();

    const emails = await fetch(`${EMAIL_UI}/api/emails`).then((r) => r.json());
    expect(emails).toHaveLength(0);
  });

  test('La page signup password est accessible sur un tenant privé avec auth locale', async ({ page }) => {
    await setTenantAuthLocal();
    await setTenantPrivate(true);

    const PASSWORD = 'Passw0rd!!!'
    const MAIL = 'erin.hannon@dundermifflin.com'

    await page.goto(`${ACCUEIL}`);

    await page.getByRole('link', { name: 'Créer un compte' }).click();
    await page.getByRole('textbox', { name: 'Nom' }).fill('Erin Hannon');
    await page.getByRole('textbox', { name: 'Courriel' }).fill(MAIL);
    await page.getByRole('textbox', { name: 'Mot de passe', exact: true }).fill(PASSWORD);
    await page.getByRole('textbox', { name: 'Confirmation du mot de passe' }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Création d\'un compte' }).click();
    await expect(page.getByRole('heading', { name: 'Confirmation de votre compte' })).toBeVisible();
    await page.goto(EMAIL_UI);
    await page.getByText('Confirmez votre adresse e-mail pour activer votre compte Dunder Mifflin', { exact: true }).click();
    const newPagePromise = page.waitForEvent('popup');
    await page.getByRole('link', { name: '👉 [Confirmer mon adresse e-mail' }).click();
    const page2 = await newPagePromise;
    await expect(page2.getByRole('heading', { name: 'Création de compte approuvée' })).toBeVisible();
    await page2.getByText('Revenir au catalogue d\'APIs').click();
    await page2.locator('input[name="username"]').fill(MAIL);
    await page2.locator('input[name="password"]').fill(PASSWORD);
    await page2.getByRole('button', { name: 'Se connecter' }).click();
    await page2.getByRole('button', { name: 'user menu' }).click();
    await expect(page2.getByText(MAIL)).toBeVisible();
  });

  test("L'impersonation fonctionne sur un tenant privé", async ({ page }) => {
    await setTenantPrivate(true);
    await page.goto(ACCUEIL);
    await expect(page).toHaveURL(/\/auth\/.*\/login/);

    await page.locator('input[name="username"]').fill(MICHAEL.email);
    await page.locator('input[name="password"]').fill('password');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.getByRole('link', { name: 'API papier' })).toBeVisible();

    await page.goto(`${HOME}settings/users`);
    const page1Promise = page.waitForEvent('popup');
    await page.getByLabel('Jim Halpert').getByRole('link').filter({ hasText: /^$/ }).click();
    const page1 = await page1Promise;
    await page1.getByRole('button', { name: 'user menu' }).click();
    await expect(page1.locator('#app')).toContainText(JIM.email);


    await page1.getByRole('link', { name: 'Quitter l\'impersonation' }).click();
    await expect(page.locator('#app')).toContainText(MICHAEL.email);
  });
});

