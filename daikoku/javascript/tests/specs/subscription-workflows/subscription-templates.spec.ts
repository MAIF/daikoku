import { expect, Page, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

import type { IProcessTemplate, IUsagePlan } from '../../../src/types/api';
import { generateApi, generatePlan, saveApi, savePlan } from '../apis';
import { MICHAEL } from '../users';
import { ACCUEIL, adminApi, loginAs, tenant } from '../utils';

const templatesPath = '/settings/settings/subscriptions-process-templates';
const testId = randomUUID();
const originalName = `Approval template ${testId}`;
const updatedName = `Updated approval template ${testId}`;
const planTemplateName = `Plan approval template ${testId}`;
let apiId: string | undefined;
let planId: string | undefined;

const processEditor = (page: Page) => page.getByRole('region', { name: 'Éditeur de processus' });

const templateRow = (page: Page, name: string) =>
  page.getByRole('listitem').filter({
    has: page.getByText(name, { exact: true }),
  });

async function readTemplates(): Promise<IProcessTemplate[]> {
  const response = await adminApi(`/tenants/${tenant}`);
  expect(response.ok).toBe(true);

  const savedTenant = await response.json();
  return savedTenant.subscriptionProcessTemplates;
}

async function readPlanProcess(planId: string): Promise<IUsagePlan['subscriptionProcess']> {
  const response = await adminApi(`/usage-plans/${planId}`);
  expect(response.ok).toBe(true);

  const savedPlan = await response.json();
  return savedPlan.subscriptionProcess;
}

async function createTemplate(page: Page, name: string) {
  await page.goto(templatesPath);

  await page
    .getByRole('button', {
      name: 'Créer un template de process de souscription',
      exact: true,
    })
    .click();

  await page
    .getByRole('textbox', {
      name: 'Nom',
      exact: true,
    })
    .fill(name);

  const editor = processEditor(page);

  // Administrator approval also creates its required form.
  await editor
    .getByRole('button', {
      name: 'Admin. équipe',
      exact: true,
    })
    .click();

  await editor
    .getByRole('button', {
      name: 'Insérer en position 1',
      exact: true,
    })
    .click();

  await expect(editor.getByRole('article')).toHaveCount(2);

  await page
    .getByRole('button', {
      name: 'Enregistrer',
      exact: true,
    })
    .click();

  await expect(editor).toBeHidden();
  await expect(templateRow(page, name)).toBeVisible();

  await expect
    .poll(async () => (await readTemplates()).find((template) => template.name === name))
    .toMatchObject({
      name,
      steps: [{ type: 'form' }, { type: 'teamAdmin' }],
    });

  const saved = (await readTemplates()).find((template) => template.name === name);
  if (!saved) throw new Error(`Template "${name}" was not persisted`);

  expect(saved.id).toBeTruthy();
  return saved;
}

async function openPlanProcess(page: Page) {
  await page
    .getByRole('button', {
      name: "Configurer l'environnement",
      exact: true,
    })
    .click();

  await page
    .getByRole('menuitem', {
      name: 'Modifier le processus de souscription',
      exact: true,
    })
    .click();

  await expect(processEditor(page)).toBeVisible();
}

async function savePlanProcess(page: Page, planId: string) {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' && response.url().endsWith(`/plan/${planId}`)
  );

  await page
    .getByRole('button', {
      name: 'Enregistrer',
      exact: true,
    })
    .click();

  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(await response.json()).not.toHaveProperty('error');
  await expect(processEditor(page)).toBeHidden();
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(ACCUEIL);
  await loginAs(MICHAEL, page);
});

test.afterEach(async ({ page }) => {
  try {
    await page.goto(templatesPath);
    const names = [originalName, updatedName, planTemplateName];
    const templates = (await readTemplates()).filter((template) => names.includes(template.name));
    for (const template of templates) {
      const item = templateRow(page, template.name);
      await expect(item).toBeVisible();
      await item
        .getByRole('button', {
          name: 'Supprimer la souscription',
          exact: true,
        })
        .click();
      await expect(item).toHaveCount(0);
    }
  } finally {
    try {
      if (apiId) {
        const response = await adminApi(`/apis/${apiId}`, { method: 'DELETE' });
        expect([200, 204, 404]).toContain(response.status);
      }
    } finally {
      if (planId) {
        const response = await adminApi(`/usage-plans/${planId}`, {
          method: 'DELETE',
        });
        expect([200, 204, 404]).toContain(response.status);
      }
    }
  }
});

test('create, update and delete a subscription template', async ({ page }) => {
  const template = await test.step('Create the template', async () => {
    return createTemplate(page, originalName);
  });

  await test.step('Update its name and steps', async () => {
    await templateRow(page, originalName)
      .getByRole('button', {
        name: 'Mettre à jour les métadonnées',
        exact: true,
      })
      .click();

    await page
      .getByRole('textbox', {
        name: 'Nom',
        exact: true,
      })
      .fill(updatedName);

    const editor = processEditor(page);

    await editor
      .getByRole('article', {
        name: 'Admin. équipe',
        exact: true,
      })
      .getByRole('button', {
        name: /Supprimer/,
      })
      .click();

    await expect(editor.getByRole('article')).toHaveCount(1);

    await page
      .getByRole('button', {
        name: 'Enregistrer',
        exact: true,
      })
      .click();

    await expect(editor).toBeHidden();

    await expect
      .poll(async () => (await readTemplates()).find((saved) => saved.id === template.id))
      .toMatchObject({
        id: template.id,
        name: updatedName,
        steps: [template.steps[0]],
      });

    await page.reload();
    await expect(templateRow(page, updatedName)).toBeVisible();
    await expect(templateRow(page, originalName)).toHaveCount(0);
  });

  await test.step('Remove the form from the template', async () => {
    await templateRow(page, updatedName)
      .getByRole('button', {
        name: 'Mettre à jour les métadonnées',
        exact: true,
      })
      .click();

    const editor = processEditor(page);
    await editor
      .getByRole('article', { name: 'Formulaire', exact: true })
      .getByRole('button', { name: /Supprimer/ })
      .click();
    await expect(editor.getByRole('article', { name: 'Formulaire', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Enregistrer', exact: true }).click();
    await expect(editor).toBeHidden();
    await expect
      .poll(async () => (await readTemplates()).find((saved) => saved.id === template.id))
      .toMatchObject({ steps: [] });
  });

  await test.step('Delete the template', async () => {
    await templateRow(page, updatedName)
      .getByRole('button', {
        name: 'Supprimer la souscription',
        exact: true,
      })
      .click();

    await expect(templateRow(page, updatedName)).toHaveCount(0);

    await expect
      .poll(async () => (await readTemplates()).some((saved) => saved.id === template.id))
      .toBe(false);

    await page.reload();
    await expect(templateRow(page, updatedName)).toHaveCount(0);
  });
});

test('persist the selected template ID and clear it after extracting and editing the plan process', async ({
  page,
}) => {
  const plan = generatePlan({
    subscriptionProcess: { templateId: null, steps: [] },
  });
  const api = generateApi({
    name: `API subscription template ${testId}`,
    possibleUsagePlans: [plan._id],
  });
  apiId = api._id;
  planId = plan._id;

  await test.step('Prepare an API and its plan', async () => {
    expect((await savePlan(plan)).ok).toBe(true);
    expect((await saveApi(api)).ok).toBe(true);
  });

  const template = await test.step('Save a template on the tenant', async () => {
    return createTemplate(page, planTemplateName);
  });

  await test.step('Apply the template to the plan', async () => {
    await page.goto(ACCUEIL);

    await page
      .getByRole('link', {
        name: api.name,
        exact: true,
      })
      .click();

    await page.getByText('Environnements', { exact: true }).click();

    await openPlanProcess(page);

    await processEditor(page).getByRole('combobox').click();
    await page.getByRole('option', { name: template.name, exact: true }).click();

    await expect(processEditor(page).getByRole('article')).toHaveCount(2);
    await savePlanProcess(page, plan._id);
    await expect(page.getByRole('listitem', { name: 'dev' }).getByText('2 étapes')).toBeVisible();

    await expect
      .poll(() => readPlanProcess(plan._id))
      .toMatchObject({
        templateId: template.id,
        steps: [],
      });
  });

  await test.step('Extract and edit the saved process, then verify templateId is null', async () => {
    await page.reload();
    await openPlanProcess(page);

    const editor = processEditor(page);
    const adminStep = editor.getByRole('article', {
      name: 'Admin. équipe',
      exact: true,
    });

    await expect(editor.getByRole('article')).toHaveCount(2);
    await expect(adminStep.getByRole('button', { name: /Supprimer/ })).toHaveCount(0);
    await editor.getByRole('button', { name: 'Extraire du modèle', exact: true }).click();
    await adminStep.getByRole('button', { name: /Supprimer/ }).click();

    await expect(editor.getByRole('article')).toHaveCount(1);
    await savePlanProcess(page, plan._id);

    await expect
      .poll(() => readPlanProcess(plan._id))
      .toMatchObject({
        templateId: null,
        steps: [template.steps[0]],
      });

    await page.reload();
    await openPlanProcess(page);
    await expect(processEditor(page).getByRole('article')).toHaveCount(1);
    await expect(
      processEditor(page).getByRole('article', {
        name: 'Formulaire',
        exact: true,
      })
    ).toBeVisible();

    const unchangedTemplate = (await readTemplates()).find((saved) => saved.id === template.id);
    expect(unchangedTemplate).toEqual(template);
  });
});
