import { Page } from "@playwright/test";
import { IUser } from "./users";

export const adminApikeyId = 'admin_key_client_id';
export const adminApikeySecret = 'admin_key_client_secret';

export const exposedPort = process.env.EXPOSED_PORT || 5173;
export const EMAIL_UI = "http://localhost:1080";
export const ACCUEIL = `http://localhost:${exposedPort}/apis`;
export const HOME = `http://localhost:${exposedPort}/`;

export const tenant = 'default';

export const E2E_REPOSITORY = 'MAIF/daikoku-remote-catalog-e2e';
export const E2E_GITHUB_TOKEN = process.env.E2E_GITHUB_TOKEN;

const adminApiHeaders = {
  "Authorization": `Basic ${btoa(adminApikeyId + ":" + adminApikeySecret)}`,
  "Content-Type": "application/json",
};

/**
 * Reset Daikoku state and clear the fake-SMTP inbox.
 */
export const resetState = async () => {
  await fetch(`http://localhost:${exposedPort}/admin-api/state/reset`, {
    method: 'POST',
    headers: { "Authorization": `Basic ${btoa(adminApikeyId + ":" + adminApikeySecret)}` }
  });
  await fetch(`${EMAIL_UI}/api/emails`, { method: 'DELETE' });
};

export const giveLocalPassword = async (user: IUser) => {
  await fetch(`http://localhost:${exposedPort}/admin-api/users/${user.id}`, {
    method: 'PATCH',
    headers: adminApiHeaders,
    body: JSON.stringify([
      {
        op: "replace",
        path: "/password",
        value: "$2a$10$/Vpj1lFN0AcCfbutd7FJwO0j1vU4X0fR6t.4vvWBqSEqtoUFFxfDG",
      },
      {
        op: "replace",
        path: "/origins/0",
        value: "LOCAL",
      },
    ]),
  });
};

export const deployCatalog = async (path: string) => {
  const catalogs = `http://localhost:${exposedPort}/admin-api/remote-catalogs`;

  await fetch(catalogs, {
    method: 'POST',
    headers: adminApiHeaders,
    body: JSON.stringify({
      _id: path,
      _tenant: tenant,
      name: path,
      source: {
        kind: 'github',
        config: {
          repo: E2E_REPOSITORY,
          branch: 'main',
          path,
          token: E2E_GITHUB_TOKEN,
        },
      },
    }),
  });

  await fetch(`${catalogs}/${path}/_deploy`, {
    method: 'POST',
    headers: adminApiHeaders,
  });
};

type Mail = {
  html: string;
};

export const findLinkInMail = async (email: string, path: string) => {
  const response = await fetch(`${EMAIL_UI}/api/emails?to=${encodeURIComponent(email)}`);
  const mails: Array<Mail> = await response.json();

  const links = mails.flatMap((mail) =>
    Array.from(mail.html.matchAll(/href="([^"]+)"/g), (match) => match[1])
  );

  return links.find((link) => link.includes(path));
};

/**
 * Login on a **private local** tenant: any page redirects an anonymous user
 * straight to the local login form (`/auth/Local/login`), so we fill it directly —
 * there is no guest landing page with a "Se connecter" menu entry (unlike the
 * ldap/oidc suites where the tenant is public).
 */
export const loginLocalAs = async (user: IUser, page: Page) => {
  await page.goto(ACCUEIL);
  const username = page.locator('input[name="username"]');
  await username.waitFor({ state: 'visible' });
  await username.fill(user.email);
  await page.locator('input[name="password"]').fill(user.password ?? 'password');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.getByRole('link', { name: 'API papier' }).waitFor({ state: 'visible' });
};

export const findAndGoToTeam = async (team: string, page: Page) => {
  await page.getByRole('button', { name: 'Taper / pour rechercher' }).click();
  await page.getByRole('textbox', { name: 'Rechercher une API, équipe,' }).fill(team);
  await page.locator('#portal-root').getByRole('link', { name: team, exact: true }).click();
};
