import test, { expect } from '@playwright/test';
import otoroshi_data from '../../config/otoroshi/otoroshi-state.json' with { type: "json" };
import { generateApi, generatePlan, saveApi, savePlan } from '../apis';
import { DWIGHT, JIM, MICHAEL } from '../users';
import { ACCUEIL, adminApikeyId, adminApikeySecret, apiDivision, exposedPort, loginAs, otoroshiAdminApikeyId, otoroshiAdminApikeySecret, tenant, tenantAdminTeam, updateUserRightForTeam } from '../utils';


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

test("un admin daikoku peut creer une équipe quelque soit la securité", async ({ page }) => {
  await fetch(`http://localhost:${exposedPort}/admin-api/tenants/${tenant}`, {
    method: 'PATCH',
    headers: {
      "Authorization": `Basic ${btoa(adminApikeyId + ":" + adminApikeySecret)}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify([
      {
        "op": "add",
        "path": "/teamCreationSecurity",
        "value": true
      }
    ])
  })


  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);

  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await expect(page.locator('.modal-footer').getByRole('button', { name: 'Créer une équipe' })).toBeHidden();
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Dunder Mifflin' }).click();
  await page.getByText('Équipes', { exact: true }).click();
  await page.getByRole('button', { name: 'Créer une nouvelle équipe' }).click();
  await page.getByRole('textbox', { name: 'Nom' }).fill('test created team');
  await page.getByRole('button', { name: 'Créer', exact: true }).click();
  await expect(page.getByText("L'équipe test created team a été créée avec succès")).toBeVisible();
  await expect(page.locator('.avatar-with-action', { hasText: 'test created team' })).toBeVisible();
});

test("un admin de tenant peut creer une équipe quelque soit la securité", async ({ page }) => {
  await fetch(`http://localhost:${exposedPort}/admin-api/tenants/${tenant}`, {
    method: 'PATCH',
    headers: {
      "Authorization": `Basic ${btoa(adminApikeyId + ":" + adminApikeySecret)}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify([
      {
        "op": "add",
        "path": "/teamCreationSecurity",
        "value": true
      }
    ])
  })
  //add dwight as tenant admin
  await fetch(`http://localhost:${exposedPort}/admin-api/teams/${tenantAdminTeam}`, {
    method: 'PATCH',
    headers: {
      "Authorization": `Basic ${btoa(adminApikeyId + ":" + adminApikeySecret)}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify([
      {
        "op": "add",
        "path": "/users/2",
        "value": {
          "userId": "1AJMQB27BOOSQJC9xeUEwgDJNC5xuUq4",
          "teamPermission": "Administrator"
        }
      }
    ])
  })

  await page.goto(ACCUEIL);
  await loginAs(DWIGHT, page);

  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await expect(page.locator('.modal-footer').getByRole('button', { name: 'Créer une équipe' })).toBeHidden();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Dunder Mifflin' }).click();
  await page.getByText('Équipes', { exact: true }).click();
  await page.getByRole('button', { name: 'Créer une nouvelle équipe' }).click();
  await page.getByRole('textbox', { name: 'Nom' }).fill('test created team');
  await page.getByRole('button', { name: 'Créer', exact: true }).click();
  await expect(page.locator('.avatar-with-action', { hasText: 'test created team' })).toBeVisible();
});

test("un utilisateur peut creer une équipe si la securité de creation d'équipe est desactivé", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(JIM, page);

  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await expect(page.locator('.modal-footer').getByRole('button', { name: 'Créer une équipe' })).toBeVisible();
  await page.locator('.modal-footer').getByRole('button', { name: 'Créer une équipe' }).click();
  await page.getByRole('textbox', { name: 'Nom' }).fill('test created team');
  await page.getByRole('button', { name: 'Créer', exact: true }).click();
  await expect(page.getByText("L'équipe test created team a été créée avec succès")).toBeVisible();
  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await expect(page.getByRole('link', { name: 'test created team' })).toBeVisible();
});
test("un utilisateur peut creer une équipe si la securité de reation d'équipe est desactivé", async ({ page }) => {
  await fetch(`http://localhost:${exposedPort}/admin-api/tenants/${tenant}`, {
    method: 'PATCH',
    headers: {
      "Authorization": `Basic ${btoa(adminApikeyId + ":" + adminApikeySecret)}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify([
      {
        "op": "add",
        "path": "/teamCreationSecurity",
        "value": true
      }
    ])
  })
  await page.goto(ACCUEIL);
  await loginAs(JIM, page);

  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await expect(page.locator('.modal-footer').getByRole('button', { name: 'Créer une équipe' })).toBeHidden();
});

test("Inviter un utilisateur dans une équipe sans caseSensitive", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await page.locator('#portal-root').getByRole('link', { name: 'API Division' }).click();
  await page.getByText('Membres').click();
  await page.getByRole('button', { name: 'Inviter un collaborateur' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill('Andy.BERNARD@dundermifflin.com');
  await page.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await page.getByRole('button', { name: 'Close toast' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Se connecter' }).click();
  await page.locator('input[name="username"]').click();
  await page.locator('input[name="username"]').fill('Andy.BERNARD@dundermifflin.com');
  await page.locator('input[name="password"]').fill('password');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('link', { name: 'Accès aux notifications' }).click();
  await page.getByRole('button', { name: 'Rejeter' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();


  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Se connecter' }).click();
  await page.locator('input[name="username"]').fill('michael.scott@dundermifflin.com');
  await page.locator('input[name="password"]').fill('password');
  await page.getByRole('button', { name: 'Se connecter' }).click();

  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await page.getByRole('link', { name: 'API Division' }).click();
  await page.getByText('Membres').click();
  await page.getByRole('button', { name: 'Inviter un collaborateur' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill('andy.bernard@dundermifflin.com');
  await page.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await page.getByText('En attente (1)').click();
  await page.getByText('Andy Bernard', { exact: true }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Se connecter' }).click();
  await page.locator('input[name="username"]').fill('Andy.BERNARD@dundermifflin.com');
  await page.locator('input[name="password"]').fill('password');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForTimeout(1000);
  await page.getByRole('link', { name: 'Accès aux notifications' }).click();
  await page.getByRole('button', { name: 'Accepter' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Se connecter' }).click();
  await page.locator('input[name="username"]').fill('michael.scott@dundermifflin.com');
  await page.locator('input[name="password"]').fill('password');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await page.getByRole('link', { name: 'API Division' }).click();
  await page.getByText('Membres').click();
  await page.getByRole('main').getByText('Membres').click();
  await page.getByText('Andy Bernard').click();
  await expect(page.getByRole('listitem', { name: 'Andy Bernard' })).toHaveText('Andy Bernard');

  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Paramètres Daikoku' }).click();
  await page.getByText('Utilisateurs', { exact: true }).click();
  await page.getByText('Andy Bernard').click();
});

test("inviter un utilisateur plusieurs fois en case insensitive ne doit pas créer plusieurs users dans le tenant", async ({ page }) => {

  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await page.locator('#portal-root').getByRole('link', { name: 'API Division' }).click();
  await page.getByText('Membres').click();
  await page.getByRole('button', { name: 'Inviter un collaborateur' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill('andy.bernard@dundermifflin.com');
  await page.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: 'Close toast' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Se connecter' }).click();
  await page.locator('input[name="username"]').fill('andy.bernard@dundermifflin.com');
  await page.locator('input[name="password"]').fill('password');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForTimeout(1000)
  await page.getByRole('link', { name: 'Accès aux notifications' }).click();
  await page.getByRole('button', { name: 'Rejeter' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Déconnexion' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Se connecter' }).click();
  await page.locator('input[name="username"]').fill('michael.scott@dundermifflin.com');
  await page.locator('input[name="password"]').fill('password');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: 'Mes équipes' }).click();
  await page.getByRole('link', { name: 'API Division' }).click();
  await page.getByText('Membres').click();
  await page.getByRole('button', { name: 'Inviter un collaborateur' }).click();
  await page.getByRole('textbox', { name: 'Email' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill('andy.bernard@dundermifflin.com');
  await page.getByRole('button', { name: 'Rechercher', exact: true }).click();
  await page.getByRole('button', { name: 'Close toast' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Dunder Mifflin' }).click();
  await page.getByRole('button', { name: 'user menu' }).click();
  await page.getByRole('link', { name: 'Paramètres Daikoku' }).click();
  await page.getByText('Utilisateurs', { exact: true }).click();
  await expect(page.getByText('Andy Bernard')).toBeVisible();
  await expect(page.getByText('Andy Bernard').nth(1)).not.toBeAttached();
});

test("[#1092] - un membre simple d'une équipe ne peut pas accéder à la page d'édition (redirigé vers le dashboard + toast)", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(JIM, page);

  await page.goto(`/api-division/settings/edition`);

  await expect(page.getByText('Unauthorized').first()).toBeVisible();
  await expect(page).toHaveURL(/\/apis/);
});

test("[#1092] - un administrateur d'équipe peut accéder à la page d'édition", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(JIM, page);

  await page.goto(`/vendeurs/settings/edition`);

  await expect(page).toHaveURL(/\/vendeurs\/settings\/edition/);
  await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible();
});


test("[#1079] - un membre non admin et non api editor d'une équipe ne doit pas voir les entrées de menu vers assets, Information, Revenus et Statistiques", async ({ page }) => {
  await updateUserRightForTeam({
    teamId: apiDivision,
    userId: DWIGHT.id!,
    right: "User"
  });
  await page.goto(ACCUEIL);
  await loginAs(DWIGHT, page);

  await page.goto(`/api-division/settings/dashboard`);

  const sideBarLocator = page.getByText('API DivisionParamètres')
  await expect(sideBarLocator.getByText('Membres')).toBeVisible()
  await expect(sideBarLocator.getByText('Informations')).not.toBeVisible();
  await expect(sideBarLocator.getByText('Assets')).not.toBeVisible();
  await expect(sideBarLocator.getByText('Revenus')).not.toBeVisible();
  await expect(sideBarLocator.getByText('Statistiques')).not.toBeVisible();
})

test("[#1079] - l'admin d'une équipe voit toutes les entrées de menu associée à son équipe", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);

  await page.goto(`/api-division/settings/dashboard`);

  const sideBarLocator = page.getByText('API DivisionParamètres')
  await expect(sideBarLocator.getByText('Informations')).toBeVisible();
  await expect(sideBarLocator.getByText('Assets')).toBeVisible();
  await expect(sideBarLocator.getByText('Consommation')).toBeVisible();
  await expect(sideBarLocator.getByText('Utilisation')).toBeVisible();
  await expect(sideBarLocator.getByText('Paiements')).toBeVisible();
  await expect(sideBarLocator.getByText('Exposition')).toBeVisible();
  await expect(sideBarLocator.getByText('Statistiques')).toBeVisible();
  await expect(sideBarLocator.getByText('Revenus')).toBeVisible();
})

test("la page Revenus dit quand aucune API de l'équipe ne propose de plan payant", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);

  await page.goto(`/api-division/settings/income`);

  const noPaidPlanMessage = page.getByText('Aucune de vos API ne propose encore de plan payant.');
  await expect(page.getByRole('heading', { name: 'Revenus' })).toBeVisible();
  await expect(noPaidPlanMessage).toBeVisible();

  const paidPlan = generatePlan({
    costPerMonth: 10,
  });
  const paidApi = generateApi({
    name: 'API payante',
    team: apiDivision,
    possibleUsagePlans: [paidPlan._id],
  });
  expect((await savePlan(paidPlan)).ok).toBeTruthy();
  expect((await saveApi(paidApi as any)).ok).toBeTruthy();

  await page.reload();

  await expect(page.getByRole('heading', { name: 'Revenus' })).toBeVisible();
  await expect(noPaidPlanMessage).not.toBeVisible();
})

test("le menu d'une équipe mène à ce qu'elle consomme et à ce qu'elle expose", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);

  await page.goto(`/api-division/settings/dashboard`);

  const sideBarLocator = page.getByText('API DivisionParamètres')

  await sideBarLocator.getByText('Consommation').click();
  await expect(page).toHaveURL(/\/api-division\/settings\/consumption$/);

  await sideBarLocator.getByText('Paiements').click();
  await expect(page).toHaveURL(/\/api-division\/settings\/payments$/);
  await expect(page.getByRole('heading', { name: 'Paiements' })).toBeVisible();

  await sideBarLocator.getByText('Utilisation').click();
  await expect(page).toHaveURL(/\/api-division\/settings\/consumption$/);
  await expect(page.getByRole('heading', { name: 'Utilisation' })).toBeVisible();

  await sideBarLocator.getByText('Exposition').click();
  await expect(page).toHaveURL(/\/api-division\/settings\/stats$/);

  await sideBarLocator.getByText('Revenus').click();
  await expect(page).toHaveURL(/\/api-division\/settings\/income$/);
  await expect(page.getByRole('heading', { name: 'Revenus' })).toBeVisible();

  await sideBarLocator.getByText('Statistiques').click();
  await expect(page).toHaveURL(/\/api-division\/settings\/stats$/);
  await expect(page.getByRole('heading', { name: 'Statistiques' })).toBeVisible();
})

test("l'ancienne adresse de la facturation d'une équipe mène à son utilisation", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);

  await page.goto(`/api-division/settings/billing`);

  await expect(page).toHaveURL(/\/api-division\/settings\/consumption$/);
  await expect(page.getByRole('heading', { name: 'Utilisation' })).toBeVisible();
})

test("les pages d'une équipe sans activité disent ce qui s'y affichera", async ({ page }) => {
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);

  await page.goto(`/api-division/settings/consumption`);
  await expect(page.getByText('Aucune utilisation sur ce mois.')).toBeVisible();

  await page.goto(`/api-division/settings/payments`);
  await expect(page.getByText('Aucune souscription payante pour votre équipe.')).toBeVisible();

  await page.goto(`/api-division/settings/stats`);
  await expect(page.getByText('7 derniers jours')).toBeVisible();
  await expect(page.getByText('Aucun appel reçu sur cette période.')).toBeVisible();

  await page.goto(`/api-division/settings/income`);
  await expect(page.getByText('Aucune souscription à vos API sur ce mois.')).toBeVisible();
})
