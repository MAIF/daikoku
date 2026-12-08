import type { Page } from '@playwright/test';
import { approvalProcess, expect, test } from '../../fixtures/subscriptionProcess';

// The editor itself lives in a side sheet, which is a dialog too.
const stepModal = (page: Page) =>
  page
    .getByRole('dialog')
    .filter({ hasNot: page.getByRole('region', { name: 'Éditeur de processus' }) });

test('the palette explains unavailable steps without allowing duplicates', async ({
  page,
  openProcessEditor,
}) => {
  await openProcessEditor();
  const palette = page.getByRole('group', { name: 'Étapes disponibles' });

  await expect(palette.getByRole('button', { name: 'Courriel', exact: true })).toBeEnabled();
  await expect(palette.getByRole('button', { name: 'Requête HTTP', exact: true })).toBeEnabled();
  await expect(palette.getByRole('button', { name: 'Formulaire', exact: true })).toBeDisabled();
  await expect(palette.getByRole('button', { name: 'Admin. équipe', exact: true })).toBeDisabled();
  await expect(palette.getByRole('button', { name: 'Paiement', exact: true })).toBeDisabled();
  await expect(palette.getByTitle(/Une seule étape formulaire est autorisée/)).toBeVisible();
  await expect(palette.getByTitle(/configuration de facturation du plan/)).toBeVisible();
});

test('selecting a step shows insertion points and clicking elsewhere cancels', async ({
  page,
  openProcessEditor,
}) => {
  await openProcessEditor();
  const editor = page.getByRole('region', { name: 'Éditeur de processus' });
  const palette = editor.getByRole('group', { name: 'Étapes disponibles' });
  const email = palette.getByRole('button', { name: 'Courriel', exact: true });
  const insertionPoints = editor.getByRole('button', { name: /Insérer en position/ });

  await email.click();
  await expect(email).toHaveAttribute('aria-pressed', 'true');
  await expect(insertionPoints).toHaveCount(4);

  await page.getByRole('heading', {name: 'Modifier l\'environnement'}).click();

  await expect(email).toHaveAttribute('aria-pressed', 'false');
  await expect(insertionPoints).toHaveCount(0);
  await expect(editor.getByRole('article')).toHaveCount(5);
});

test('the horizontal scroll area fills the available panel space', async ({
  page,
  openProcessEditor,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await openProcessEditor();
  const editor = page.getByRole('region', { name: 'Éditeur de processus' });
  const viewport = editor.locator('.flow-editor__viewport');
  const zoom = editor.getByRole('group', { name: 'Zoom du processus' });
  const bounds = await viewport.evaluate((element) => {
    const body = element.closest('.side-sheet__body')!;
    const viewportRect = element.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    return {
      bodyBottom: bodyRect.bottom,
      cardBottom: element.querySelector('article')!.getBoundingClientRect().bottom,
      viewportBottom: viewportRect.bottom,
      viewportRight: viewportRect.right,
      hasHorizontalOverflow: element.scrollWidth > element.clientWidth,
    };
  });
  const zoomBox = (await zoom.boundingBox())!;

  expect(bounds.bodyBottom - bounds.viewportBottom).toBeGreaterThanOrEqual(0);
  expect(bounds.bodyBottom - bounds.viewportBottom).toBeLessThanOrEqual(26);
  expect(bounds.viewportBottom - zoomBox.y - zoomBox.height).toBeCloseTo(24, 0);
  expect(bounds.viewportRight - zoomBox.x - zoomBox.width).toBeCloseTo(16, 0);
  await expect(viewport.getByRole('group', { name: 'Zoom du processus' })).toHaveCount(0);
  expect(bounds.viewportBottom - bounds.cardBottom).toBeGreaterThan(50);
  expect(bounds.hasHorizontalOverflow).toBe(true);

  const box = (await viewport.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 25);
  await page.mouse.wheel(300, 0);
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect((await zoom.boundingBox())!.x).toBe(zoomBox.x);
});

test('zoom controls scale the flow and stop at their limits', async ({
  page,
  openProcessEditor,
}) => {
  await openProcessEditor();
  const editor = page.getByRole('region', { name: 'Éditeur de processus' });
  const zoom = editor.getByRole('group', { name: 'Zoom du processus' });
  const zoomOut = zoom.getByRole('button', { name: 'Réduire le processus' });
  const zoomIn = zoom.getByRole('button', { name: 'Agrandir le processus' });
  const card = editor.getByRole('article').first();
  const initialWidth = (await card.boundingBox())!.width;

  await expect(zoom.locator('output')).toHaveText('100%');
  await zoomOut.click();
  await expect(zoom.locator('output')).toHaveText('90%');
  expect((await card.boundingBox())!.width).toBeLessThan(initialWidth);
  for (let i = 0; i < 4; i++) await zoomOut.click();
  await expect(zoom.locator('output')).toHaveText('50%');
  await expect(zoomOut).toBeDisabled();
  for (let i = 0; i < 10; i++) await zoomIn.click();
  await expect(zoom.locator('output')).toHaveText('150%');
  await expect(zoomIn).toBeDisabled();
});

test.describe('a tall process step', () => {
  test.use({
    initialProcess: approvalProcess.map((step) =>
      step.type === 'form' ? { ...step, info: 'Long explanation '.repeat(500) } : step
    ),
  });

  test('keeps the bottom of the scroll area reachable', async ({ page, openProcessEditor }) => {
    await openProcessEditor();
    const body = page.locator('.side-sheet__body');
    const viewport = page.locator('.flow-editor__viewport');
    expect(await body.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);

    await body.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    const bottomGap = await viewport.evaluate((element) =>
      element.closest('.side-sheet__body')!.getBoundingClientRect().bottom -
      element.getBoundingClientRect().bottom
    );
    expect(bottomGap).toBeGreaterThanOrEqual(0);
    expect(bottomGap).toBeLessThanOrEqual(26);
  });
});

test.describe('creating a process from scratch', () => {
  test.use({ initialProcess: [] });

  test('cancelling email creation leaves the process empty', async ({
    page,
    openProcessEditor,
  }) => {
    await openProcessEditor();
    const editor = page.getByRole('region', { name: 'Éditeur de processus' });
    await editor.getByRole('button', { name: 'Courriel', exact: true }).click();
    await editor.getByRole('button', { name: 'Insérer en position 1', exact: true }).click();

    const dialog = stepModal(page);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Annuler', exact: true }).click();

    await expect(editor.getByRole('article')).toHaveCount(0);
  });

  test('email creation can require approval from each recipient', async ({
    page,
    openProcessEditor,
    saveProcess,
    readSavedProcess,
  }) => {
    await openProcessEditor();
    const editor = page.getByRole('region', { name: 'Éditeur de processus' });
    await editor.getByRole('button', { name: 'Courriel', exact: true }).click();
    await editor.getByRole('button', { name: 'Insérer en position 1', exact: true }).click();

    const dialog = stepModal(page);
    await dialog.getByRole('textbox', { name: 'Sujet', exact: true }).fill('Review the request');
    await dialog.getByRole('textbox').nth(1).fill('first@example.org');
    await dialog.getByRole('button', { name: 'Ajouter', exact: true }).click();
    await dialog.getByRole('textbox').nth(2).fill('second@example.org');
    await expect(dialog.getByText('Validations requises', { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Un seul destinataire', exact: true })
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Chaque destinataire', exact: true }).click();
    await dialog.getByRole('button', { name: 'Créer', exact: true }).click();

    await expect(editor.getByRole('article')).toHaveCount(2);
    await expect(editor).toContainText('first@example.org');
    await expect(editor).toContainText('second@example.org');
    await saveProcess();
    await expect
      .poll(async () =>
        (await readSavedProcess())
          .filter((step) => step.type === 'email')
          .map((step) => step.emails)
      )
      .toEqual([['second@example.org'], ['first@example.org']]);
  });

  test('adding administrator approval also adds its required form', async ({
    page,
    openProcessEditor,
    readSavedProcess,
    saveProcess,
  }) => {
    await openProcessEditor();
    const editor = page.getByRole('region', { name: 'Éditeur de processus' });
    await editor.getByRole('button', { name: 'Admin. équipe', exact: true }).click();
    await editor.getByRole('button', { name: 'Insérer en position 1', exact: true }).click();

    await expect(
      page.getByText('Une étape formulaire a été ajoutée car elle est nécessaire à la validation par les administrateurs de l’équipe.')
    ).toBeVisible();
    await expect(editor.getByRole('article')).toHaveCount(2);
    await expect(editor.getByRole('article').nth(0)).toHaveAccessibleName('Formulaire');
    await expect(editor.getByRole('article').nth(1)).toHaveAccessibleName('Admin. équipe');
    await saveProcess();
    await expect
      .poll(async () => (await readSavedProcess()).map((step) => step.type))
      .toEqual(['form', 'teamAdmin']);
  });

  test('dragging a form from the palette inserts it at the beginning of the workflow', async ({
    page,
    openProcessEditor,
    saveProcess,
    readSavedProcess,
  }) => {
    await openProcessEditor();
    const editor = page.getByRole('region', { name: 'Éditeur de processus' });

    await test.step('Create an HTTP approval step', async () => {
      await editor.getByRole('button', { name: 'Requête HTTP', exact: true }).click();
      await editor.getByRole('button', { name: 'Insérer en position 1', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox', { name: 'Titre', exact: true }).fill('Check the request');
      await dialog
        .getByRole('textbox', { name: 'URL', exact: true })
        .fill('https://example.org/check');
      await dialog.getByRole('button', { name: 'Créer', exact: true }).click();
    });

    await editor
      .getByRole('button', { name: 'Formulaire', exact: true })
      .dragTo(editor.locator('.flow-editor__slot').first());

    await expect(editor.getByRole('article')).toHaveCount(2);
    await expect(editor.getByRole('article').first()).toHaveAccessibleName('Formulaire');
    await expect(editor.getByRole('article').last()).toHaveAccessibleName('Requête HTTP');
    await saveProcess();
    await expect
      .poll(async () => (await readSavedProcess()).map((step) => step.type))
      .toEqual(['form', 'httpRequest']);
  });
});
