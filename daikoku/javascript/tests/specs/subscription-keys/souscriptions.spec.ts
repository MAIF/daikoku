import test, { expect, Locator, Page } from '@playwright/test';
import otoroshi_data from '../../config/otoroshi/otoroshi-state.json' with { type: "json" };
import { generateApi, generatePlan, saveApi, savePlan } from '../apis';
import { JIM, MICHAEL, DWIGHT } from '../users';
import { ACCUEIL, adminApikeyId, adminApikeySecret, apiDivision, EMAIL_UI, exposedPort, findAndGoToTeam, HOME, loginAs, logistiqueCommandeProdApiKeyId, logout, otoroshiAdminApikeyId, otoroshiAdminApikeySecret, otoroshiDevCommandRouteId, otoroshiDevPaperRouteId, requestApiKey, expectOtoroshiApiKeyGone, expectOtoroshiApiKeyEntities, updateUserRightForTeam, vendeurs, vendeursPapierExtendedDevApiKeyId } from '../utils';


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

const chooseEnvironmentAction = async (environment: Locator, actionName: string) => {
  await environment.getByRole('button', { name: "Configurer l'environnement" }).click();
  await environment.getByRole('menuitem', { name: actionName }).click();
};

// The sheet preselects the target when a single environment is left to create.
const duplicateToLastAvailableEnvironment = async (page: Page, sourceName: string, targetName: string) => {
  const source = page.getByRole('listitem', { name: sourceName, exact: true });
  const creationSheet = page.getByRole('dialog', { name: 'Créer un environnement' });

  await chooseEnvironmentAction(source, 'Dupliquer');
  await creationSheet.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('listitem', { name: targetName, exact: true })).toBeVisible();
};

test('[ASOAPI-10160] - souscrire à une api',async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);
  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();

  await expect(page.getByRole('listitem', { name: 'prod' }).locator('.tag.--warning')).toHaveCount(0);
  await requestApiKey(page, page.getByRole('listitem', { name: 'prod' }), {
    team: 'Vendeurs',
    keyAttachment: 'Nouvelle',
    motivation: 'please',
  });
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('La demande de clé d\'API au plan prod pour l\'équipe Vendeurs est en attente de validation');
  await expect(page.getByRole('listitem', { name: 'prod' }).locator('.tag.--warning')).toHaveText('1 demande en cours');
  await expect(page.getByRole('listitem', { name: 'dev' }).locator('.tag.--warning')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close toast' }).click();
  await page.route('**/api/me/subscriptions/*/1.0.0', async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, subscriptions: [] } });
  }, { times: 1 });
  await page.goto(`${HOME}api-division/api-papier/1.0.0/apikeys?team=${vendeurs}`);
  const publicPendingCreation = page.locator('.keyring-card-pending');
  await expect(publicPendingCreation).toContainText('Vendeurs');
  await expect(publicPendingCreation).toContainText('Demande en cours');
  await expect(publicPendingCreation.getByLabel('Copier le clientId et le clientSecret')).toHaveCount(0);
  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API papier' }).getByLabel('Voir les clés d\'API').click();
  const pendingCreation = page.locator('.keyring-card-pending').filter({ hasText: 'prod' });
  await expect(pendingCreation).toContainText('Demande en cours');
  await expect(pendingCreation.getByLabel('Copier le clientId et le clientSecret')).toHaveCount(0);
  await expect(pendingCreation.getByLabel('Actions de la clé d\'API')).toHaveCount(0);
  await pendingCreation.getByRole('button', { name: 'Contenu de la clé d\'API' }).click();
  await expect(pendingCreation.locator('.dynamic-table__data')).toContainText('prod');
  // await expect(pendingCreation.locator('.dynamic-table__data')).toContainText('Jim Halpert');
  await expect(pendingCreation.locator('.dynamic-table__data').getByRole('link', {name: 'API papier'})).toBeVisible();
  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('0 notification')).toBeVisible();
  await page.getByRole('img', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();

  await loginAs(MICHAEL, page);

  //todo: acces aux mail et verifier le message
  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('1 notification')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Nouvelle demande de souscription de l’équipe Vendeurs pour l’environnement prod.' }))
    .toBeVisible();
  await page.getByRole('button', { name: 'Accepter' }).click();
  await page.getByLabel('Nom personnalisé de la clé').fill('vendeurs - clé pour API papier');
  await page.getByRole('dialog', { name: 'Métadonnées de souscription' }).getByRole('button', { name: 'Accepter' }).click();

  expect(page.getByRole('region', { name: 'notifications alt+T' }).getByRole('listitem')).toHaveText("La souscription pour le plan prod de l'api API papier pour l'équipe Vendeurs à bien été acceptée.")
  await page.getByRole('button', { name: 'Close toast' }).click();

  await expect(page.getByText('1 notification')).toBeVisible();
  await expect(page.getByText('Nouvelle souscription', { exact: true })).toBeVisible();
  await page.getByRole('img', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();

  await loginAs(JIM, page);

  //todo: acces aux notification et verifier la notification
  //todo: accepter la notification
  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API papier' }).getByLabel('Voir les clés d\'API').click();
  await expect(page.locator('h1')).toContainText('API papier');
  await expect(page.locator('.keyring-card-pending')).toHaveCount(0);
  await page.getByRole('listitem', { name: 'API papier - prod' }).getByLabel('Copier le clientId et le clientSecret').click();
  const apikey = await page.evaluate(() => navigator.clipboard.readText());
  const [clientId, clientSecret] = apikey.split(":", 2)

  const maybeKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${clientId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  })
  await expect(maybeKey.status).toBe(200)
  const otoroshiKey = await maybeKey.json()

  await expect(otoroshiKey.clientId).toBe(clientId)
  await expect(otoroshiKey.clientSecret).toBe(clientSecret)
  await page.getByRole('button', { name: 'Close toast' }).click();

});

test('[ASOAPI-10160] - souscrire à une api avec template',async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);
  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();

  await expect(page.getByRole('listitem', { name: 'prod' }).locator('.tag.--warning')).toHaveCount(0);
  await requestApiKey(page, page.getByRole('listitem', { name: 'prod' }), {
    team: 'Vendeurs',
    keyAttachment: 'Nouvelle',
    motivation: 'please',
  });
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('La demande de clé d\'API au plan prod pour l\'équipe Vendeurs est en attente de validation');
  await expect(page.getByRole('listitem', { name: 'prod' }).locator('.tag.--warning')).toHaveText('1 demande en cours');
  await expect(page.getByRole('listitem', { name: 'dev' }).locator('.tag.--warning')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close toast' }).click();
  await page.route('**/api/me/subscriptions/*/1.0.0', async route => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, subscriptions: [] } });
  }, { times: 1 });
  await page.goto(`${HOME}api-division/api-papier/1.0.0/apikeys?team=${vendeurs}`);
  const publicPendingCreation = page.locator('.keyring-card-pending');
  await expect(publicPendingCreation).toContainText('Vendeurs');
  await expect(publicPendingCreation).toContainText('Demande en cours');
  await expect(publicPendingCreation.getByLabel('Copier le clientId et le clientSecret')).toHaveCount(0);
  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API papier' }).getByLabel('Voir les clés d\'API').click();
  const pendingCreation = page.locator('.keyring-card-pending').filter({ hasText: 'prod' });
  await expect(pendingCreation).toContainText('Demande en cours');
  await expect(pendingCreation.getByLabel('Copier le clientId et le clientSecret')).toHaveCount(0);
  await expect(pendingCreation.getByLabel('Actions de la clé d\'API')).toHaveCount(0);
  await pendingCreation.getByRole('button', { name: 'Contenu de la clé d\'API' }).click();
  await expect(pendingCreation.locator('.dynamic-table__data')).toContainText('prod');
  // await expect(pendingCreation.locator('.dynamic-table__data')).toContainText('Jim Halpert');
  await expect(pendingCreation.locator('.dynamic-table__data').getByRole('link', {name: 'API papier'})).toBeVisible();
  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('0 notification')).toBeVisible();
  await page.getByRole('img', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();

  await loginAs(MICHAEL, page);

  //todo: acces aux mail et verifier le message
  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('1 notification')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Nouvelle demande de souscription de l’équipe Vendeurs pour l’environnement prod.' }))
    .toBeVisible();
  await page.getByRole('button', { name: 'Accepter' }).click();
  await page.getByLabel('Nom personnalisé de la clé').fill('vendeurs - clé pour API papier');
  await page.getByRole('dialog', { name: 'Métadonnées de souscription' }).getByRole('button', { name: 'Accepter' }).click();

  expect(page.getByRole('region', { name: 'notifications alt+T' }).getByRole('listitem')).toHaveText("La souscription pour le plan prod de l'api API papier pour l'équipe Vendeurs à bien été acceptée.")
  await page.getByRole('button', { name: 'Close toast' }).click();

  await expect(page.getByText('1 notification')).toBeVisible();
  await expect(page.getByText('Nouvelle souscription', { exact: true })).toBeVisible();
  await page.getByRole('img', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();

  await loginAs(JIM, page);

  //todo: acces aux notification et verifier la notification
  //todo: accepter la notification
  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API papier' }).getByLabel('Voir les clés d\'API').click();
  await expect(page.locator('h1')).toContainText('API papier');
  await expect(page.locator('.keyring-card-pending')).toHaveCount(0);
  await page.getByRole('listitem', { name: 'API papier - prod' }).getByLabel('Copier le clientId et le clientSecret').click();
  const apikey = await page.evaluate(() => navigator.clipboard.readText());
  const [clientId, clientSecret] = apikey.split(":", 2)

  const maybeKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${clientId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  })
  await expect(maybeKey.status).toBe(200)
  const otoroshiKey = await maybeKey.json()

  await expect(otoroshiKey.clientId).toBe(clientId)
  await expect(otoroshiKey.clientSecret).toBe(clientSecret)
  await page.getByRole('button', { name: 'Close toast' }).click();

});

test('[ASOAPI-10163] - souscrire à une api avec refus', async ({ page, context }) => {
  test.setTimeout(60_000);

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);
  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();
  await requestApiKey(page, page.getByRole('listitem', { name: 'prod' }), {
    team: 'Vendeurs',
    keyAttachment: 'Nouvelle',
    motivation: 'please',
  });
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('La demande de clé d\'API au plan prod pour l\'équipe Vendeurs est en attente de validation');
  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('0 notification')).toBeVisible();
  await page.getByRole('img', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();

  await loginAs(MICHAEL, page);
  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('1 notification')).toBeVisible();
  await page.getByRole('listitem', { name: 'Demande de souscription par Jim Halpert' })
    .getByRole('button', { name: 'Rejeter' }).click();
  // await page.getByRole('dialog').locator('#message').click();
  await page.getByRole('dialog').locator('#message').fill('désolé');
  await page.getByRole('dialog').getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByText('0 notification')).toBeVisible();
  await page.getByRole('img', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();

  await loginAs(JIM, page);

  const emailPage = await context.newPage();
  await emailPage.goto(EMAIL_UI);
  await expect(emailPage.locator('#root')).toContainText('Votre demande a été rejetée.');
  await emailPage.getByText('Votre demande a été rejetée.').first().click();
  await expect(emailPage.locator('#root')).toContainText('en raison de: désolé.');


  // await page.goto(ACCUEIL);
  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API papier' }).getByLabel('Voir les clés d\'API').click();
  await expect(page.locator('h1')).toContainText('API papier');
  await expect(page.locator('.keyring-card', { hasText: 'prod' })).toBeHidden();
  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('1 notification')).toBeVisible();

  await expect(page.getByRole('list', { name: 'notifications' })).toContainText('Votre demande de souscription (prod) a été refusée.');
  await page.getByRole('listitem', { name: 'Souscription refusée' })
    .getByRole('link', { name: 'Voir plus' }).click();
  await expect(page.getByRole('dialog')).toContainText('désolé');
  //todo: accepter la notification
});

test('[ASOAPI-10161] - Demander une extension d\'apikey - process automatique', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);
  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();
  await requestApiKey(page, page.getByRole('listitem', { name: 'dev' }), {
    team: 'Logistique',
    keyAttachment: 'Existante',
    keyring: 'api commande - dev',
  });

  await page.goto(ACCUEIL);
  await findAndGoToTeam('Logistique', page);
  await page.getByText('Clés d\'API').click();
  await expect(page.getByRole('listitem', { name: 'APi Commande' })).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'APi papier' })).toBeVisible();
  await page.getByRole('listitem', { name: 'API papier' })
    .getByRole('link', { name: 'Voir les clés d\'API' }).click();
  await expect(page.getByRole('main')).toContainText('dev');
  await page.getByRole('button', { name: 'Copier le clientId' }).click();
  const apikey = await page.evaluate(() => navigator.clipboard.readText());
  const papierApiKey = apikey.split(":", 2);
  const [clientId, clientSecret] = papierApiKey;
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API Commande' })
    .getByRole('link', { name: 'Voir les clés d\'API' }).click();
  await expect(page.getByRole('main')).toContainText('dev');
  await page.getByRole('listitem', { name: 'API Commande - dev' }).getByLabel('Copier le clientId et le clientSecret').click();
  const _apikey = await page.evaluate(() => navigator.clipboard.readText());
  const commandeApiKey = _apikey.split(":", 2);

  await expect(commandeApiKey[0]).toBe(papierApiKey[0])
  await expect(commandeApiKey[1]).toBe(papierApiKey[1])

  const maybeKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${clientId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  })
  await expect(maybeKey.status).toBe(200)
  const otoroshiKey = await maybeKey.json()

  await expect(otoroshiKey.clientId).toBe(clientId)
  await expect(otoroshiKey.clientSecret).toBe(clientSecret)
});

test('[ASOAPI-10161] - Demander une extension d\'apikey - process manuel', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);
  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();
  await requestApiKey(page, page.getByRole('listitem', { name: 'prod' }), {
    team: 'Logistique',
    keyAttachment: 'Existante',
    keyring: 'prod',
    motivation: 'please',
  });

  await page.reload()
  await page.getByText('Clés d\'API').click();
  await page.getByRole('button', { name: 'Contenu de la clé d\'API' }).click();
  await expect(page.locator('.keyring-card-new').filter({ hasText: 'API Commande - prod' })).toContainText('1 demande en cours');
  await expect(page.locator('.keyring-card-pending')).toHaveCount(0);

  await page.locator('.keyring-card-new').filter({ hasText: 'API Commande - prod' })
  const pendingRow = page.locator('.keyring-card-new').filter({ hasText: 'API Commande - prod' }).locator('li.table-row').filter({ hasText: 'Demande en cours' });
  await expect(pendingRow).toContainText('API papier');
  await expect(pendingRow).toContainText('prod');
  await expect(pendingRow.getByRole('button', {name: 'Actions de la souscription'})).toHaveCount(0);
  await expect(page.locator('.keyring-card-new').filter({ hasText: 'API Commande - prod' }).getByLabel('Copier le clientId et le clientSecret')).toBeVisible();
  await logout(page)

  await loginAs(MICHAEL, page);
  await page.getByLabel('Accès aux notifications').click();

  await expect(page.getByText('1 notification')).toBeVisible();
  await page.getByRole('listitem', { name: 'Demande de souscription par Jim' })
    .getByRole('button', { name: 'Accepter' }).click();
  await page.getByLabel('Nom personnalisé de la clé').fill('veudeurs - clé pour API papier');
  await page.getByRole('dialog').getByRole('button', { name: 'Accepter' }).click();
  await expect(page.getByText('1 notification')).toBeVisible();
  await page.getByRole('button', { name: 'Close toast' }).click();
  await page.getByRole('img', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();

  await loginAs(JIM, page);
  await page.goto(ACCUEIL);
  await findAndGoToTeam('Logistique', page);
  await page.getByText('Clés d\'API').click();

  await expect(page.getByRole('listitem', { name: 'API Commande' })).toBeVisible();
  await page.getByRole('listitem', { name: 'API papier' })
    .getByRole('link', { name: 'Voir les clés d\'API' }).click();

  const keyring = page.getByRole('listitem', { name: 'API Commande - prod' })
  await expect(keyring).toContainText('prod');
  await keyring.getByRole('button', { name: 'Copier le clientId' }).click();
  const apikey = await page.evaluate(() => navigator.clipboard.readText());
  const papierApiKey = apikey.split(":", 2);
  const [clientId, clientSecret] = papierApiKey;
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API Commande' })
    .getByRole('link', { name: 'Voir les clés d\'API' }).click();
  await expect(page.getByRole('main')).toContainText('prod');
  await keyring.getByRole('button', { name: 'Copier le clientId' }).click();
  const _apikey = await page.evaluate(() => navigator.clipboard.readText());
  const commandeApiKey = _apikey.split(":", 2);

  await expect(commandeApiKey[0]).toBe(papierApiKey[0])
  await expect(commandeApiKey[1]).toBe(papierApiKey[1])



  const maybeKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${clientId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  })
  await expect(maybeKey.status).toBe(200)
  const otoroshiKey = await maybeKey.json()

  await expect(otoroshiKey.clientId).toBe(clientId)
  await expect(otoroshiKey.clientSecret).toBe(clientSecret)
});


test('Demander plusieurs extension d\'apikey jusqu\'aux notifications', async ({ page, context }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();

  await duplicateToLastAvailableEnvironment(page,'prod', 'preprod');

  await logout(page);
  await loginAs(JIM, page);

  await page.getByRole('link', { name: 'API Commande' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();
  await page.getByRole('listitem', { name: 'prod' })
    .getByRole('button', { name: "Obtenir une clé d'API" }).click();
  const requestSheet = page.getByRole('dialog', { name: "Demander une clé d'API" });
  await requestSheet.getByRole('combobox', { name: 'Sélectionnez une équipe' }).click();
  await expect(page.getByRole('option', { name: 'Logistique (déjà souscrite)' })).toBeVisible();
  await page.getByRole('option', { name: 'Vendeurs', exact: true }).click();
  await requestSheet.getByRole('radio', { name: 'Existante' }).click();
  await requestSheet.getByRole('textbox', { name: 'motivation' }).fill("motivation de l'utilisateur");
  await requestSheet.getByRole('button', { name: 'Enregistrer' }).click();

  await logout(page);
  await loginAs(MICHAEL, page);
  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('1 notification')).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Demande de souscription par Jim Halpert' })).toBeVisible

});

test('requests keys for several environments as a single batch', async ({ page }) => {
  test.setTimeout(90_000);

  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();

  await duplicateToLastAvailableEnvironment(page, 'prod', 'preprod');

  await logout(page);
  await loginAs(JIM, page);

  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();
  const pricingUrl = page.url();
  const preprod = page.getByRole('listitem', { name: 'preprod', exact: true }).getByRole('checkbox');
  const prod = page.getByRole('listitem', { name: 'prod', exact: true }).getByRole('checkbox');
  await preprod.check();
  await prod.check();
  const openWorkspace = async () => {
    await page.getByRole('button', { name: 'Obtenir les clés' }).click();
    await page.getByRole('button', { name: 'Vendeurs', exact: true }).click();
    await expect(page).toHaveURL(/\/apis\/subscriptions\/keyrings$/);
  };
  await openWorkspace();
  const available = page.getByRole('region', { name: 'Environnements disponibles', exact: true });
  await expect(available.getByRole('checkbox')).toHaveCount(2);
  await expect(available.getByRole('checkbox', { name: / \/ preprod$/ })).toBeVisible();
  await expect(available.getByRole('checkbox', { name: / \/ prod$/ })).toBeVisible();
  await page.getByRole('link', { name: 'Retour aux environnements de l’API' }).click();
  await expect(page).toHaveURL(pricingUrl);
  await expect(preprod).toBeChecked();
  await expect(prod).toBeChecked();

  await openWorkspace();
  await page.getByRole('button', { name: 'Répartir par environnement', exact: true }).click();
  await page.getByRole('button', { name: 'Vérifier la demande', exact: true }).click();
  await page.getByRole('button', { name: 'Créer la demande groupée', exact: true }).click();
  const motivation = page.getByRole('dialog');
  await motivation.getByRole('textbox', { name: 'motivation' }).fill('please');

  const batchResponse = page.waitForResponse((response) =>
    response.url().endsWith(`/api/subscription/team/${vendeurs}/batches`) &&
    response.request().method() === 'POST'
  );
  await motivation.getByRole('button', { name: 'Envoyer', exact: true }).click();
  expect((await batchResponse).ok()).toBeTruthy();

  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText(
    "Votre demande groupée de souscription à 2 plans pour l'équipe Vendeurs a été envoyée"
  );
  await expect(page).toHaveURL(pricingUrl);
  await expect(preprod).not.toBeChecked();
  await expect(prod).not.toBeChecked();
});

test('Selection de plans limitée', async ({ page, context }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();

  await duplicateToLastAvailableEnvironment(page,'prod', 'preprod');

  await page.getByRole('listitem', { name: 'preprod' }).getByRole('checkbox').check();
  await page.getByRole('listitem', { name: 'prod', exact: true }).getByRole('checkbox').check();
  await expect(page.getByText('2 Plans sélectionnés (sur 3 affichés)')).toBeVisible();

  await page.getByRole('button', { name: 'Close toast' }).click();

  await page.getByRole('listitem', { name: 'dev' }).getByRole('checkbox').check();
  await expect(page.getByText('3 Plans sélectionnés (sur 3 affichés)')).toBeVisible();

});



test('[ASOAPI-10164] - Demander une extension d\'apikey - process manuel - refus', async ({ page, context }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);
  await page.getByRole('link', { name: 'API papier' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();
  await requestApiKey(page, page.getByRole('listitem', { name: 'prod' }), {
    team: 'Logistique',
    keyAttachment: 'Existante',
    keyring: 'prod',
    motivation: 'please',
  });

  await logout(page);

  await loginAs(MICHAEL, page);
  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('1 notification')).toBeVisible();
  await page.getByRole('listitem', { name: 'Demande de souscription par Jim Halpert' })
    .getByLabel('Rejeter').click();
  await page.locator('#message').fill('désolé');
  await page.getByRole('dialog').getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByText('0 notification')).toBeVisible();
  await logout(page);

  await loginAs(JIM, page);
  await page.goto(EMAIL_UI);
  await expect(page.locator('#root')).toContainText('Votre demande a été rejetée.');
  await page.getByText('Votre demande a été rejetée.').first().click();
  await expect(page.locator('#root')).toContainText('en raison de: désolé.');

  await page.goto(ACCUEIL);
  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API papier' }).getByLabel('Voir les clés d\'API').click();
  await expect(page.locator('h1')).toContainText('API papier');
  await expect(page.locator('.keyring-card', { hasText: 'prod' })).toBeHidden();

  await page.getByLabel('Accès aux notifications').click();
  await expect(page.getByText('1 notification')).toBeVisible();
  await expect(page.getByRole('list', { name: 'notifications' }).getByRole('listitem')).toContainText('Votre demande de souscription (prod) a été refusée.');
  await page.getByRole('listitem', { name: 'Souscription refusée' })
    .getByRole('link', { name: 'Voir plus' }).click();
  await expect(page.getByRole('dialog')).toContainText('désolé');

  await page.goto(ACCUEIL);
  await findAndGoToTeam('Logistique', page);
  await page.getByText('Clés d\'API').click();
  await expect(page.getByRole('listitem', { name: 'API Commande' })).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'API papier' })).not.toBeVisible();
  await page.getByRole('listitem', { name: 'API Commande' })
    .getByRole('link', { name: 'Voir les clés d\'API' }).click();
  await expect(page.getByRole('main')).toContainText('prod');
  await page.getByRole('listitem', { name: 'api commande - prod' }).getByLabel('Copier le clientId et le clientSecret').click();
  const apikey = await page.evaluate(() => navigator.clipboard.readText());
  const [clientId, clientSecret] = apikey.split(":", 2);

  const maybeKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${clientId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  })
  await expect(maybeKey.status).toBe(200)
  const otoroshiKey = await maybeKey.json()

  await expect(otoroshiKey.clientId).toBe(clientId)
  await expect(otoroshiKey.clientSecret).toBe(clientSecret)
});


test('[ASOAPI-10414] - [producteur] - Renommer une clé d\'api', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
  await page.getByRole('link', { name: 'API Commande' }).click();
  await page.getByRole('tab', { name: 'Souscriptions' }).click();
  const oldName = await page.getByRole('listitem', { name: 'commande-prod' }).locator('span').nth(0).innerText();

  await expect(page.locator('.table-rows')).toContainText('daikoku-api-key-api-commande-prod-logistique-1737463823426-1.0.0');
  await expect(page.locator('.table-rows')).toContainText(oldName);

  await expect(page.getByRole('button', { name: 'Plus de filtres' })).toBeVisible();

  await page.getByRole('listitem', { name: 'commande-prod' })
    .getByRole('button', { name: 'Mettre à jour les métadonnées' }).click();
  await page.getByLabel('Nom personnalisé de la clé').fill('logistique-commande-dev');
  await page.getByRole('button', { name: 'Mettre à jour', exact: true }).click();
  await expect(page.locator('.table-rows')).toContainText('logistique-commande-dev');
  await expect(page.locator('.table-rows')).not.toContainText(oldName);
})

test('[ASOAPI-10398 ASOAPI-10399] - [producteur] - désactiver/activer une clé d\'api', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
  await page.getByRole('link', { name: 'API commande' }).click();
  await expect(page.locator('.api-editor__header')).toBeAttached()
  await page.getByRole('tab', { name: 'Souscriptions' }).click();

  await expect(page.getByRole('button', { name: 'Plus de filtres' })).toBeVisible();
  await page.getByRole('listitem', { name: 'api-commande-prod-logistique' })
    .getByRole('switch', { name: 'Désactiver la souscription' }).click();
  await page
    .getByRole('dialog', { name: 'Bloquer la souscription' })
    .getByRole('button', { name: 'Bloquer' })
    .click();
  await expect(page.getByRole('listitem', { name: 'api-commande-prod-logistique' }))
    .toContainText('Désactivée');

  await page.getByRole('listitem', { name: 'api-commande-prod-logistique' })
    .getByRole('switch', { name: 'Activer la souscription' }).click();
  await expect(page.getByRole('listitem', { name: 'api-commande-prod-logistique' }))
    .toContainText('Activée');
})

test('[ASOAPI-10400] - [producteur] - supprimer definitivement une clé d\'api', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
  await page.getByRole('link', { name: 'API Commande' }).click();
  await page.getByRole('tab', { name: 'Souscriptions' }).click();
  await expect(page.getByRole('button', { name: 'Plus de filtres' })).toBeVisible();
  await page.getByRole('listitem', { name: 'api-commande-prod' })
    .getByRole('button', { name: 'Supprimer la souscription' })
    .click();
  await expect(page.locator('h5')).toContainText('Suppression d\'une souscription');
  await page.getByRole('button', { name: 'Oui' }).click();
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('Souscription supprimée.');
  //test in otoroshi
  await expectOtoroshiApiKeyGone(logistiqueCommandeProdApiKeyId);
})

test('[ASOAPI-10457 ASOAPI-10458] - [Consommateur] - desactiver/reactiver un clé', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(ACCUEIL);
  await loginAs(JIM, page);
  await findAndGoToTeam('Logistique', page);
  await page.getByText('Clés d\'API').click();
  //Voir les clé d'api pour api Commande
  await page.getByRole('listitem', { name: 'API Commande' }).getByLabel('Voir les clés d\'API').click();
  // On va manipuler la clé pour l'environnement de prod
  //Vérifier que la clé est activé
  await expect(page.getByRole('listitem', { name: 'API Commande - prod' })).toContainText("Activé")
  await page
    .getByRole('listitem', { name: 'API Commande - prod' })
    .getByRole('button', { name: 'Contenu de la clé d\'API' })
    .click()
  await expect(page
    .getByRole('listitem', { name: 'API Commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByLabel('Etat'))
    .toContainText('Activée');
  //desactiver la clé
  await page
    .getByRole('listitem', { name: 'API Commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Actions de la souscription' })
    .click();
  await page
    .getByRole('listitem', { name: 'API Commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByText('API CommandeActivéeprod21')
    .getByRole('button', { name: 'Désactiver la souscription' }).
    click();

  expect(page.getByText('Êtes-vous sûr de vouloir dé')).toBeVisible;
  await page.getByRole('button', { name: 'Ok', exact: true }).click()

  //verifier que la clé est désactivée
  await expect(page
    .getByRole('listitem', { name: 'API Commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByLabel('Etat'))
    .toContainText('Désactivé');
  const maybeKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${logistiqueCommandeProdApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  await expect(maybeKey.status).toBe(200);
  const apikey = await maybeKey.json()
  await expect(apikey.enabled).toBe(false)

  //activer la clés
  await page
    .getByRole('listitem', { name: 'API Commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Actions de la souscription' })
    .click();
  await page
    .getByRole('listitem', { name: 'API Commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Activer la souscription' }).
    click();
  await expect(page
    .getByRole('listitem', { name: 'API Commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByLabel('Etat'))
    .toContainText('Activée');
  const _maybeKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${logistiqueCommandeProdApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  await expect(_maybeKey.status).toBe(200);
  const _apikey = await _maybeKey.json()
  await expect(_apikey.enabled).toBe(true)
})

test('[ASOAPI-10600 ASOAPI-10601] - [Consommateur] - desactiver/reactiver un clé etendue', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const MaybeControlApiKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${vendeursPapierExtendedDevApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  await expect(MaybeControlApiKey.status).toBe(200);
  const controlApiKey = await MaybeControlApiKey.json()
  await expect(controlApiKey.enabled).toBe(true)
  await expect(controlApiKey.authorizedEntities.length).toBe(2)
  await expect(controlApiKey.authorizedEntities).toEqual(
    expect.arrayContaining([otoroshiDevPaperRouteId, otoroshiDevCommandRouteId])
  );

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);

  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  //Voir les clé d'api pour api Commande
  await page.getByRole('listitem', { name: 'API Commande' }).getByLabel('Voir les clés d\'API').click();
  // On va manipuler la souscription Commande/dev (faisant partie d'une aggregation)
  //Vérifier que la clé est activé

  await page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('button', { name: 'Contenu de la clé d\'API' })
    .click()

  await expect(page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByLabel('Etat'))
    .toContainText('Activée');

  await page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Actions de la souscription' })
    .click();

  await page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Désactiver la souscription' })
    .click();
  //verifier que la clé est désactiver

  expect(page.getByText('Êtes-vous sûr de vouloir dé')).toBeVisible;
  await page.getByRole('button', { name: 'Ok', exact: true }).click()
  await page.waitForResponse(r => r.url().includes('/_archive?enabled=false') && r.status() === 200);

  //verifier que la clé est désactiver
  await expect(page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByLabel('Etat'))
    .toContainText('Désactivé')
  const maybeDeactivatedKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${vendeursPapierExtendedDevApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  await expect(maybeDeactivatedKey.status).toBe(200);
  const deactivatedApikey = await maybeDeactivatedKey.json()
  await expect(deactivatedApikey.enabled).toBe(true)
  await expect(deactivatedApikey.authorizedEntities.length).toBe(1)
  await expect(controlApiKey.authorizedEntities).toEqual(
    expect.arrayContaining([otoroshiDevPaperRouteId])
  );
  await page.waitForTimeout(500);

  //activer la clé
  await page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Actions de la souscription' })
    .click();

  await page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Activer la souscription' })
    .click();

  await page.waitForResponse(r => r.url().includes('/_archive?enabled=true') && r.status() === 200);

  //verifier que la clé est réactivée
  await expect(page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByLabel('Etat'))
    .toContainText('Activée');

  const maybeActivatedApiKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${vendeursPapierExtendedDevApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  await expect(maybeActivatedApiKey.status).toBe(200);
  const activatedApikey = await maybeActivatedApiKey.json()
  await expect(activatedApikey.enabled).toBe(true)
  await expect(activatedApikey.authorizedEntities.length).toBe(2)
  await expect(controlApiKey.authorizedEntities).toEqual(
    expect.arrayContaining([otoroshiDevPaperRouteId, otoroshiDevCommandRouteId])
  );
})

test('[ASOAPI-10602] - [Consommateur] - supprimer un extension de clé', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const MaybeControlApiKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${vendeursPapierExtendedDevApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  await expect(MaybeControlApiKey.status).toBe(200);
  const controlApiKey = await MaybeControlApiKey.json()
  await expect(controlApiKey.enabled).toBe(true)
  await expect(controlApiKey.authorizedEntities.length).toBe(2)
  await expect(controlApiKey.authorizedEntities).toEqual(
    expect.arrayContaining([otoroshiDevPaperRouteId, otoroshiDevCommandRouteId])
  );

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);

  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  //Voir les clé d'api pour api Commande
  await page.getByRole('listitem', { name: 'API Commande' }).getByLabel('Voir les clés d\'API').click();
  // Ligne API Commande/dev de l'agrégat (la clé d'api porte aussi API papier/dev).

  await expect(page.getByRole('listitem', { name: 'API Papier - dev' }))
    .toContainText("Activé")
  await page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('button', { name: 'Contenu de la clé d\'API' })
    .click()
  //Vérifier que la clé est activé
  await expect(page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByLabel('Etat'))
    .toContainText('Activé')
  //supprimer la souscription Commande/dev
  await page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Actions de la souscription' })
    .click();

  await page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByText('Supprimer').click()

  await page.getByLabel('Pour confirmer la suppression').fill('API Commande/dev');
  await page.getByRole('button', { name: 'Confirmation' }).click();
  await page.waitForResponse(r => r.request().method() === 'DELETE' && r.status() === 200);

  // la clé d'API ne porte plus de souscription API Commande -> plus de carte ici
  await expect(page.locator('.keyring-card')).toBeHidden();
  await expectOtoroshiApiKeyEntities(vendeursPapierExtendedDevApiKeyId, 1);
})

test('[ASOAPI-10603] - [Consommateur] - supprimer une clé avec extension en cascade', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const MaybeControlApiKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${vendeursPapierExtendedDevApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  await expect(MaybeControlApiKey.status).toBe(200);
  const controlApiKey = await MaybeControlApiKey.json()
  await expect(controlApiKey.enabled).toBe(true)
  await expect(controlApiKey.authorizedEntities.length).toBe(2)
  await expect(controlApiKey.authorizedEntities).toEqual(
    expect.arrayContaining([otoroshiDevPaperRouteId, otoroshiDevCommandRouteId])
  );

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);

  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  //Voir les clé d'api pour api Commande
  await page.getByRole('listitem', { name: 'API Papier' }).getByLabel('Voir les clés d\'API').click();
  // Le nouveau modèle n'a plus de suppression « en cascade » : pour retirer toute
  // la clé Otoroshi, on supprime chaque souscription de cla clé d'API. La carte de
  // l'agrégat liste ses deux souscriptions (API papier/dev + API Commande/dev).

  await page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByRole('button', { name: 'Contenu de la clé d\'API' })
    .click()

  await page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Actions de la souscription' })
    .click();
  await page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByText('Supprimer')
    .click();
  await page.getByLabel('Pour confirmer la suppression').fill('API Commande/dev');
  await page.getByRole('button', { name: 'Confirmation' }).click();
  await page.waitForResponse(r => r.request().method() === 'DELETE' && r.status() === 200);
  // 2) supprimer la dernière souscription (API papier/dev) -> clé d'API vide -> le
  // backend supprime la clé d'API et sa clé Otoroshi
  await page.getByRole('button', { name: 'Close toast' }).click();

  await page
    .getByRole('listitem', { name: 'API Papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API papier' })
    .getByRole('button', { name: 'Actions de la souscription' })
    .click();
  await page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByRole('listitem').filter({ hasText: 'API papier' })
    .getByText('Supprimer')
    .click();
  await page.getByLabel('Pour confirmer la suppression').fill('API papier/dev');
  await page.getByRole('button', { name: 'Confirmation' }).
    click();
  await page.waitForResponse(r => r.request().method() === 'DELETE' && r.status() === 200);
  //plus aucune carte -> clé d'API supprimée
  await expect(page.locator('.keyring-card')).toBeHidden();
  await expectOtoroshiApiKeyGone(vendeursPapierExtendedDevApiKeyId);

})


test('[ASOAPI-10605] - [Consommateur] - supprimer une clé d\'API complete en une action', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  // the aggregated otoroshi key exists before deletion
  const MaybeControlApiKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${vendeursPapierExtendedDevApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  await expect(MaybeControlApiKey.status).toBe(200);

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);

  await findAndGoToTeam('Vendeurs', page);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API Papier' }).getByLabel('Voir les clés d\'API').click();

  const keyringName = (await page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByRole('heading', { name: 'api papier - dev' })
    .textContent())?.trim() ?? '';
  await page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByLabel('Actions de la clé d\'API')
    .click();
  await page
    .getByRole('listitem', { name: 'api papier - dev' })
    .getByText('Supprimer la clé d\'API')
    .click();
  await page.getByLabel('Pour confirmer la suppression').fill(keyringName);
  await page.getByRole('button', { name: 'Confirmation' }).click();
  await page.waitForResponse(r => r.request().method() === 'DELETE' && r.status() === 200);

  // no more keyring card -> keyring deleted
  await expect(page.locator('.keyring-card')).toBeHidden();
  // the otoroshi key is gone
  await expectOtoroshiApiKeyGone(vendeursPapierExtendedDevApiKeyId);
})

test('[ASOAP-10604] - [Consommateur] - transférer une clé d\'api à une autre équipe', async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);
  await findAndGoToTeam('Logistique', page);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API Commande' }).getByLabel('Voir les clés d\'API').click();

  await page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByLabel('Contenu de la clé d\'API')
    .click();

  //Vérifier que la clé est activé
  await expect(page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByLabel('Etat'))
    .toContainText('Activé')

  // réactiver la clé d\'API -> la clé Otoroshi est réactivée (la souscription est active)

  await page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByRole('button', { name: 'Actions de la souscription' })
    .click();
  await page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByText('Transférer la souscription').click();
  await page.getByRole('button', { name: 'Copier le lien' })
    .click();

  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto(link);
  await page.getByText('Vendeurs').click();
  await page.getByRole('button', { name: 'Confirmer le transfert' }).click();
  await page.getByRole('link', { name: 'API papier' }).isVisible();
  await page.goto(`${HOME}vendeurs/settings/dashboard`);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API Commande' }).getByLabel('Voir les clés d\'API').click();

  await page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByLabel('Contenu de la clé d\'API')
    .click();
  await expect(page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })).toBeVisible();
})

test('[#1096] - visibilité du bouton de souscription selon la visibilité API/plan', async ({ page }) => {
  // JIM est membre de Vendeurs (équipe autorisée) mais pas de "API Division" (équipe non autorisée).
  // On construit 3 APIs (en mode environment, les plans s'appellent dev/preprod/prod) pour couvrir
  // toute la matrice : visibilité API x visibilité plan x autorisation de l'équipe, en un seul test.
  const publicApiPlans = [
    generatePlan({ customName: 'dev', visibility: 'Public' }),                                      // api pub + plan pub
    generatePlan({ customName: 'preprod', visibility: 'Private', authorizedTeams: [vendeurs] }),    // cas 1 : pub + privé + autorisé
    generatePlan({ customName: 'prod', visibility: 'Private', authorizedTeams: [apiDivision] }),    // cas 2 : pub + privé + non autorisé
  ];
  const privateAuthorizedPlans = [
    generatePlan({ customName: 'dev', visibility: 'Public' }),                                      // cas 3 : privé + plan pub + autorisé
    generatePlan({ customName: 'prod', visibility: 'Private', authorizedTeams: [vendeurs] }),       // cas 5 : privé + privé + autorisé
  ];
  const privateForbiddenPlans = [
    generatePlan({ customName: 'dev', visibility: 'Public' }),                                      // cas 4 & 6 : API privée non autorisée
  ];
  // API possédée par Vendeurs avec un plan ultra privé qui n'autorise QUE API Division :
  // JIM (membre de Vendeurs = proprio, non super-admin) ne le voit que via l'échappatoire ownerTeam.
  const ownerApiPlans = [
    generatePlan({ customName: 'prod', visibility: 'Private', authorizedTeams: [apiDivision] }),    // cas proprio : ultra privé
  ];

  await Promise.all(
    [...publicApiPlans, ...privateAuthorizedPlans, ...privateForbiddenPlans, ...ownerApiPlans].map(savePlan)
  );

  const apis = [
    generateApi({
      name: 'API test publique', _humanReadableId: 'api-test-publique',
      visibility: 'Public', possibleUsagePlans: publicApiPlans.map((p) => p._id),
    }),
    generateApi({
      name: 'API test privée autorisée', _humanReadableId: 'api-test-privee-autorisee',
      visibility: 'Private', authorizedTeams: [vendeurs], possibleUsagePlans: privateAuthorizedPlans.map((p) => p._id),
    }),
    generateApi({
      name: 'API test privée interdite', _humanReadableId: 'api-test-privee-interdite',
      visibility: 'Private', authorizedTeams: [apiDivision], possibleUsagePlans: privateForbiddenPlans.map((p) => p._id),
    }),
    generateApi({
      name: 'API test proprio', _humanReadableId: 'api-test-proprio',
      team: vendeurs, visibility: 'Public', possibleUsagePlans: ownerApiPlans.map((p) => p._id),
    }),
  ];
  await Promise.all(apis.map((a) => saveApi(a as any)));

  // process automatique (subscriptionProcess vide) => le bouton porte ce libellé
  const getKey = 'Obtenir une clé d\'API';

  await page.goto(ACCUEIL);
  await loginAs(JIM, page);

  // cas 4 & 6 : une API privée dont aucune équipe de JIM n'est autorisée n'apparaît pas du tout
  await expect(page.getByRole('link', { name: 'API test publique' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'API test privée autorisée' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'API test privée interdite' })).toBeHidden();

  // === API publique ===
  await page.getByRole('link', { name: 'API test publique' }).click();
  await page.getByText('Environnements').click();
  // api publique + plan public => bouton visible
  await expect(page.getByRole('button').filter({ hasText: /^$/ }).nth(4)).toBeVisible()
  // cas 1 : api publique + plan privé + équipe autorisée => bouton visible
  await expect(page.getByRole('button').filter({ hasText: /^$/ }).nth(5)).toBeVisible();
  // cas 2 : api publique + plan privé + équipe non autorisée => la carte du plan n'est pas affichée
  await expect(page.locator('article.table-row').filter({ has: page.locator('.plan-cell div', { hasText: /^prod$/ }) }).getByRole('button', { name: getKey })).toBeHidden();

  // === API privée autorisée ===
  await page.goto(ACCUEIL);
  await page.getByRole('link', { name: 'API test privée autorisée' }).click();
  await page.getByText('Environnements').click();
  // cas 3 : api privée + plan public + équipe autorisée => bouton visible
  await expect(page.getByRole('button').filter({ hasText: /^$/ }).nth(4)).toBeVisible()

  // cas 5 : api privée + plan privé + équipe autorisée => bouton visible
  await expect(page.getByRole('button').filter({ hasText: /^$/ }).nth(5)).toBeVisible();


  // === équipe propriétaire : accède à TOUS les plans, même ultra privés ===
  // "API test proprio" est possédée par Vendeurs. Son plan "prod" est privé et n'autorise
  // QUE API Division (ni Vendeurs ni Logistique). JIM est admin de Vendeurs mais n'est PAS
  // super-admin Daikoku : s'il voit ce plan, c'est uniquement via l'échappatoire ownerTeam.
  await page.goto(ACCUEIL);
  await page.getByRole('link', { name: 'API test proprio' }).click();
  await page.getByText('Environnements').click();
  await expect(page.getByRole('button').filter({ hasText: /^$/ }).nth(4)).toBeVisible();
})
test("[] - [Consommateur] - les actions d'administration des clés doivent être accessibles uniquement aux admins d'une équipe", async ({ page, context }) => {

  async function checkBurgerButtonVisibility(visible: boolean) {
    const keyUrl = `${HOME}vendeurs/settings/apikeys/api-commande/1.0.0`
    const card = page.getByRole('listitem', { name: 'api papier - dev' })

    const keyringMenuButton = card.getByRole('button', { name: 'Actions de la clé d\'API' });
    const keyringSwitchButton = await card.getByRole('button', { name: 'Désactiver la clé d\'API' });

    await page.goto(keyUrl)

    if (visible) {
      await expect(keyringMenuButton).toBeVisible();
      await keyringMenuButton.click();
      await expect(keyringSwitchButton).toBeVisible();
      await page.keyboard.press('Escape');
    } else {
      // Ensure that api key card is displayed before asserting on burger button absence
      await expect(page.getByRole("button", { name: "Copier le clientId et le clientSecret" })).toBeVisible()
      await expect(keyringMenuButton).not.toBeVisible()
      // non-admin : pas de switch, mais le statut de la clé d\'API reste visible
      await expect(keyringSwitchButton).not.toBeVisible()
      await page
        .getByRole('listitem', { name: 'api papier - dev' })
        .getByRole('button', { name: 'Contenu de la clé d\'API' })
        .click()

      const states = card.locator('[class~="--state"]')
      await expect(states).toHaveCount(3)
      for (const state of await states.all()) {
        await expect(state).toBeVisible()
      }
    }
  }


  await page.goto(ACCUEIL);
  await loginAs(DWIGHT, page);
  await checkBurgerButtonVisibility(false);
  await logout(page)

  await updateUserRightForTeam({
    teamId: vendeurs,
    userId: DWIGHT.id!,
    right: "ApiEditor"
  });

  await loginAs(DWIGHT, page);
  await checkBurgerButtonVisibility(false);
  await logout(page)

  await updateUserRightForTeam({
    teamId: vendeurs,
    userId: DWIGHT.id!,
    right: "Administrator"
  });

  await loginAs(DWIGHT, page);
  await checkBurgerButtonVisibility(true);
})

test("[#1086] - une clé d\'API désactivée ne doit pas pouvoir être paramétrée (rotation + réinit. secret grisés)", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
  await page.goto(`http://localhost:${exposedPort}/api-division/api-papier/1.0.0/apikeys`);

  const card = page.getByRole('listitem', { name: 'api papier - dev' })

  // désactivation de la clé d\'API via le switch (admin)
  await card.getByRole('button', { name: 'Actions de la clé d\'API' }).click();
  await card.getByRole('button', { name: 'Désactiver la clé d\'API' }).click();
  expect(page.getByText('Êtes-vous sûr de vouloir dé')).toBeVisible;
  await page.getByRole('button', { name: 'Ok', exact: true }).click()

  await page.waitForResponse(r => r.url().includes('/_enable?enabled=false') && r.status() === 200)
  // await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('clé d\'API désactivé');

  // menu keyring : rotation + réinit. secret grisés tant que la clé d\'API est désactivé
  await card.locator('[id^="keyring-dropdown-"]').click();

  await page.getByRole('button', { name: 'Actions de la clé d\'API' }).click();
  await expect(page.getByRole("button", { name: "Paramétrer la rotation" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Réinit. le secret" })).toBeDisabled();
})

test("[Consommateur] - désactiver/réactiver une clé d\'API bascule la clé Otoroshi sans toucher aux souscriptions", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(JIM, page);
  await findAndGoToTeam('Logistique', page);
  await page.getByText('Clés d\'API').click();
  await page.getByRole('listitem', { name: 'API Commande' }).getByLabel('Voir les clés d\'API').click();

  // désactiver la clé d\'API -> la clé Otoroshi est désactivée

  await page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByRole('button', { name: 'Actions de la clé d\'API' })
    .click();
  await page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByRole('button', { name: 'Désactiver la clé d\'API' })
    .click();
  expect(page.getByText('Êtes-vous sûr de vouloir dé')).toBeVisible;
  await page.getByRole('button', { name: 'Ok', exact: true }).click()

  await page.waitForResponse(r => r.url().includes('/_enable?enabled=false') && r.status() === 200)

  const disabledKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${logistiqueCommandeProdApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  expect(disabledKey.status).toBe(200);
  expect((await disabledKey.json()).enabled).toBe(false);
  // la souscription de la clé d\'API reste activée côté Daikoku

  //Vérifier que la souscription est activé
  await page.reload()
  await page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByLabel('Contenu de la clé d\'API')
    .click();
  await expect(page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByRole('listitem').filter({ hasText: 'API Commande' })
    .getByLabel('Etat'))
    .toContainText('Activé')

  await expect(page
    .getByRole('listitem', { name: 'api commande - prod' }).getByText('Désactivée')).toBeVisible();

  // réactiver la clé d\'API -> la clé Otoroshi est réactivée (la souscription est active)
  await page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByRole('button', { name: 'Actions de la clé d\'API' })
    .click();
  await page
    .getByRole('listitem', { name: 'api commande - prod' })
    .getByRole('button', { name: 'Activer la clé d\'API' })
    .click();
  await page.waitForResponse(r => r.url().includes('/_enable?enabled=true') && r.status() === 200)

  const enabledKey = await fetch(`http://otoroshi-api.oto.tools:8080/api/apikeys/${logistiqueCommandeProdApiKeyId}`, {
    method: 'GET',
    headers: {
      "Otoroshi-Client-Id": otoroshiAdminApikeyId,
      "Otoroshi-Client-Secret": otoroshiAdminApikeySecret,
    },
  });
  await expect(enabledKey.status).toBe(200);
  await expect((await enabledKey.json()).enabled).toBe(true);
})


test("Ne peux plus dupliquer un environnement si plus d'environnements disponibles", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);

  await page.locator('body').press('Escape');
  await page.getByRole('link', { name: 'API Commande' }).click();
  await page.getByRole('tab', { name: 'Environnements' }).click();

  const prod = page.getByRole('listitem', { name: 'prod', exact: true });
  const preprod = page.getByRole('listitem', { name: 'preprod', exact: true });
  const openMenu = (environment: Locator) =>
    environment.getByRole('button', { name: "Configurer l'environnement" }).click();

  await duplicateToLastAvailableEnvironment(page,'prod', 'preprod');

  await openMenu(preprod);
  await expect(preprod.getByRole('menuitem', { name: 'Supprimer' })).toBeVisible();
  await expect(preprod.getByRole('menuitem', { name: 'Dupliquer' })).toBeHidden();
  await preprod.getByRole('menuitem', { name: 'Supprimer' }).click();
  await page.getByRole('textbox', { name: 'Saisissez preprod pour' }).fill('preprod');
  await page.getByRole('button', { name: 'Confirmation' }).click();
  await expect(preprod).toBeHidden();

  await openMenu(prod);
  await expect(prod.getByRole('menuitem', { name: 'Dupliquer' })).toBeVisible();

})
