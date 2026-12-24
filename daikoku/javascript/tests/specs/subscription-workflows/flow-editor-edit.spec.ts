import { expect, test } from '../../fixtures/subscriptionProcess';

test('email and HTTP cards open their own editing forms', async ({
  page,
  openProcessEditor,
  readSavedProcess,
  saveProcess,
}) => {
  await openProcessEditor();
  const editor = page.getByRole('region', { name: 'Éditeur de processus' });

  await test.step('Update the email recipient', async () => {
    await editor
      .getByRole('article', { name: 'Courriel', exact: true })
      .getByRole('button', { name: 'Modifier', exact: true })
      .click();
    const dialog = page.getByRole('dialog', {name: 'process'});
    await expect(dialog.getByText('Courriels', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Corps du courriel', { exact: true })).toBeVisible();
    await dialog.locator('input[value="reviewer@example.org"]').fill('updated@example.org');
    await dialog.getByRole('button', { name: 'Mettre à jour', exact: true }).click();
    await expect(editor).toContainText('updated@example.org');
  });

  await test.step('Update the HTTP endpoint', async () => {
    await editor
      .getByRole('article', { name: 'Requête HTTP', exact: true })
      .getByRole('button', { name: 'Modifier', exact: true })
      .click();
    const dialog = page.getByRole('dialog', {name: 'requête HTTP'});
    await expect(
      dialog.getByText('Modifier l’étape de requête HTTP', { exact: true })
    ).toBeVisible();
    await expect(dialog.getByText('En-têtes', { exact: true })).toBeVisible();
    await dialog
      .getByRole('textbox', { name: 'URL', exact: true })
      .fill('https://example.org/updated');
    await dialog.getByRole('button', { name: 'Mettre à jour', exact: true }).click();
    await expect(editor).toContainText('https://example.org/updated');
  });

  await saveProcess();
  await expect
    .poll(async () => (await readSavedProcess()).find((step) => step.type === 'email'))
    .toMatchObject({ emails: ['updated@example.org'] });
  await expect
    .poll(async () => (await readSavedProcess()).find((step) => step.type === 'httpRequest'))
    .toMatchObject({ url: 'https://example.org/updated', headers: { 'X-Source': 'portal' } });
});

test('form cards open the motivation form editor', async ({ page, openProcessEditor }) => {
  await openProcessEditor();
  await page
    .getByRole('article', { name: 'Formulaire', exact: true })
    .getByRole('button', { name: 'Modifier', exact: true })
    .click();

  const dialog = page.getByRole('dialog', { name: 'Paramétrage du formulaire de motivation' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('[[motivation]]', { exact: true }).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toBeHidden();
});

test('moving a card changes the order saved in the process', async ({
  page,
  openProcessEditor,
  saveProcess,
  readSavedProcess,
}) => {
  await openProcessEditor();
  const editor = page.getByRole('region', { name: 'Éditeur de processus' });
  const http = editor.getByRole('article', { name: 'Requête HTTP', exact: true });

  await editor.getByRole('button', { name: 'Réduire le processus' }).click();
  await http
    .getByRole('img', { name: "Déplacer l'étape", exact: true })
    .dragTo(editor.locator('.flow-editor__slot').nth(1));

  await expect(editor.getByRole('article').nth(0)).toHaveAccessibleName('Formulaire');
  await expect(editor.getByRole('article').nth(1)).toHaveAccessibleName('Requête HTTP');
  await expect(editor.getByRole('article').nth(2)).toHaveAccessibleName('Courriel');
  await saveProcess();
  await expect
    .poll(async () => (await readSavedProcess()).map((step) => step.id))
    .toEqual(['form', 'http', 'email', 'admin', 'payment']);
});

test('removing administrator approval makes that type available again', async ({
  page,
  openProcessEditor,
  saveProcess,
  readSavedProcess,
}) => {
  await openProcessEditor();
  const editor = page.getByRole('region', { name: 'Éditeur de processus' });
  const palette = editor.getByRole('group', { name: 'Étapes disponibles' });
  await expect(palette.getByRole('button', { name: 'Admin. équipe', exact: true })).toBeDisabled();

  await editor
    .getByRole('article', { name: 'Admin. équipe', exact: true })
    .getByRole('button', { name: /Supprimer/ })
    .click();

  await expect(palette.getByRole('button', { name: 'Admin. équipe', exact: true })).toBeEnabled();
  await expect(editor.getByRole('article')).toHaveCount(4);
  await saveProcess();
  await expect
    .poll(async () => (await readSavedProcess()).map((step) => step.type))
    .toEqual(['form', 'email', 'httpRequest', 'payment']);
});

test('form cards cannot be moved and payment cards cannot be edited', async ({
  page,
  openProcessEditor,
}) => {
  await openProcessEditor();
  const editor = page.getByRole('region', { name: 'Éditeur de processus' });
  const form = editor.getByRole('article', { name: 'Formulaire', exact: true });
  const payment = editor.getByRole('article', { name: 'Paiement', exact: true });

  await expect(form.getByRole('img', { name: /Déplacer l'étape/ })).toHaveAttribute(
    'draggable',
    'false'
  );
  await expect(payment.getByRole('button', { name: 'Modifier', exact: true })).toHaveCount(0);
});

test('removing the form preserves the remaining process and enables adding a form again', async ({
  page,
  openProcessEditor,
  saveProcess,
  readSavedProcess,
}) => {
  await openProcessEditor();
  const editor = page.getByRole('region', { name: 'Éditeur de processus' });
  const form = editor.getByRole('article', { name: 'Formulaire', exact: true });
  const palette = editor.getByRole('group', { name: 'Étapes disponibles' });

  await form.getByRole('button', { name: /Supprimer/ }).click();
  await expect(form).toHaveCount(0);
  await expect(palette.getByRole('button', { name: 'Formulaire', exact: true })).toBeEnabled();
  await expect(editor.getByRole('article', { name: 'Admin. équipe', exact: true })).toBeVisible();
  await saveProcess();
  await expect
    .poll(async () => (await readSavedProcess()).map((step) => step.type))
    .toEqual(['email', 'httpRequest', 'teamAdmin', 'payment']);
});
