import { expect, Page, test } from '@playwright/test';

const api = {
  _id: 'api',
  _humanReadableId: 'api',
  name: 'Example API',
  currentVersion: '1.0.0',
  team: { _humanReadableId: 'producer' },
};
const team = { _id: 'consumer', name: 'Consumer team' };
const plan = { _id: 'one', customName: 'Development' };

const notification = (
  id: string,
  action: Record<string, unknown>,
  status = 'Pending',
  notificationType = 'AcceptOrReject'
) => ({
  _id: id,
  tenant: { id: 'default' },
  team: { _id: 'producer', name: 'Producer team' },
  sender: { id: 'requester', name: 'Requesting user' },
  action,
  date: Date.now(),
  notificationType: { value: notificationType },
  status: { status },
});

const groupedNotification = (id: string, motivation: string | null, status = 'Pending') =>
  notification(
    id,
    {
      __typename: 'ApiSubscriptionBatch',
      api,
      team,
      phase: 0,
      motivation,
      items: [
        { item: 'one', demand: 'demand-one', step: 'step-one', plan },
        {
          item: 'two',
          demand: 'demand-two',
          step: 'step-two',
          plan: { _id: 'two', customName: 'Production' },
        },
      ],
    },
    status
  );

const mockContext = async (page: Page, language = 'Fr') => {
  await page.route('**/api/me/context', async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    const context = await response.json();
    await route.fulfill({
      json: {
        ...context,
        connectedUser: {
          _id: 'notification-reviewer',
          _humanReadableId: 'notification-reviewer',
          name: 'Notification reviewer',
          email: 'reviewer@example.test',
          picture: '',
          isGuest: false,
          isDaikokuAdmin: false,
          starredApis: [],
          metadata: {},
          defaultLanguage: language,
        },
        isTenantAdmin: false,
      },
    });
  });
};

test.beforeEach(async ({ page }) => {
  await mockContext(page);
  await page.route('**/api/me/teams', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/me/notifications/unread-count', (route) =>
    route.fulfill({ json: { count: 0, toValidateCount: 0 } })
  );
  await page.route('**/api/translations/_all', (route) =>
    route.fulfill({ json: { translations: [] } })
  );
});

const mockNotifications = async (page: Page, notifications: ReturnType<typeof notification>[]) => {
  await page.route('**/api/search', async (route) => {
    const { query } = route.request().postDataJSON();
    if (!query.includes('query getMyNotifications')) return route.continue();
    expect(query).toMatch(/\.\.\. on ApiSubscriptionBatch\s*\{[\s\S]*?\bmotivation\b/);
    await route.fulfill({
      json: {
        data: {
          myNotifications: {
            notifications,
            total: notifications.length,
            totalFiltered: notifications.length,
            totalSelectable: 0,
            totalByTypes: [],
            totalByNotificationTypes: [],
            totalByTeams: [],
            totalByApis: [],
          },
        },
      },
    });
  });
  await page.goto('/notifications');
};

test('shows the requesting team and motivation in grouped notification details', async ({
  page,
}) => {
  await mockNotifications(page, [
    groupedNotification(
      'with-motivation',
      JSON.stringify({ motivation: 'Access for testing', project: 'My project' })
    ),
    groupedNotification('without-motivation', null),
    groupedNotification('legacy-motivation', 'Free text'),
    groupedNotification('empty-motivation', '{}'),
  ]);

  const rows = page.getByRole('list', { name: 'notifications' }).getByRole('listitem');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText('Consumer team');
  await expect(rows.first()).toContainText('Example API');
  await expect(rows.first()).toContainText('Development, Production');
  await rows
    .nth(0)
    .getByRole('link', { name: 'Voir les détails de la demande de souscription' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveClass(/side-sheet/);
  await expect(dialog.getByRole('heading', { name: 'Détail', exact: true })).toBeVisible();
  await expect(dialog.locator('.side-sheet__footer').getByRole('button')).toHaveText([
    'Rejeter',
    'Accepter',
  ]);
  await expect(dialog).toContainText('Consumer team');
  await expect(dialog).toContainText('Requesting user');
  await expect(dialog).toContainText('Access for testing');
  await expect(dialog).toContainText('My project');
  await dialog.getByRole('button', { name: 'Fermer' }).click();

  await rows
    .nth(1)
    .getByRole('link', { name: 'Voir les détails de la demande de souscription' })
    .click();
  await expect(dialog).toContainText('Aucune motivation renseignée.');
  await dialog.getByRole('button', { name: 'Fermer' }).click();

  await rows
    .nth(2)
    .getByRole('link', { name: 'Voir les détails de la demande de souscription' })
    .click();
  await expect(dialog).toContainText('Free text');
  await dialog.getByRole('button', { name: 'Fermer' }).click();
  await rows
    .nth(3)
    .getByRole('link', { name: 'Voir les détails de la demande de souscription' })
    .click();
  await expect(dialog).toContainText('Aucune motivation renseignée.');
});

test('displays individual subscription form answers as labeled fields', async ({ page }) => {
  const action = {
    __typename: 'ApiSubscription',
    api,
    team,
    plan,
    motivation: 'Access for testing',
    demand: {
      _id: 'demand',
      motivation: {
        project: 'My project\nSecond line',
        count: 0,
        approved: false,
        optional: null,
        environments: ['development', 'production'],
        details: { owner: 'Example owner' },
      },
    },
  };
  await mockNotifications(page, [
    notification('subscription', action, 'Accepted'),
    notification('empty', { ...action, demand: { _id: 'empty', motivation: null } }, 'Accepted'),
  ]);
  const rows = page.getByRole('list', { name: 'notifications' }).getByRole('listitem');
  await rows
    .first()
    .getByRole('link', { name: 'Voir les détails de la demande de souscription' })
    .click();
  const dialog = page.getByRole('dialog');
  for (const [label, value] of [
    ['project', 'My project\nSecond line'],
    ['count', '0'],
    ['approved', 'false'],
    ['optional', 'null'],
    ['environments', '[\n  "development",\n  "production"\n]'],
    ['details', '{\n  "owner": "Example owner"\n}'],
  ]) {
    const field = dialog.locator('.notification-subscription-demand-summary').filter({
      has: page.locator('.label').getByText(label, { exact: true }),
    });
    await expect(field.locator('span').nth(1)).toHaveText(value);
  }
  await expect(dialog.locator('.accordion')).toHaveCount(0);
  await dialog.locator('.side-sheet__footer').getByRole('button', { name: 'Fermer' }).click();
  await rows
    .nth(1)
    .getByRole('link', { name: 'Voir les détails de la demande de souscription' })
    .click();
  await expect(dialog).toContainText('Access for testing');
  await expect(dialog.locator('.notification-subscription-demand-summary')).toHaveCount(6);
});

for (const { language, title, close } of [
  { language: 'Fr', title: 'Détail', close: 'Fermer' },
  { language: 'En', title: 'Details', close: 'Close' },
]) {
  test(`shows read-only notification details with a working Close button in ${language}`, async ({
    page,
  }) => {
    await mockContext(page, language);
    const demand = {
      _id: 'demand',
      motivation: { project: 'My project' },
      value: { project: 'My project' },
      steps: [{ step: { type: 'form', formatter: 'Project: [[project]]' } }],
    };
    const cases = [
      {
        notification: notification(
          'subscription',
          {
            __typename: 'ApiSubscription',
            api,
            team,
            plan,
            demand,
            motivation: 'Access for testing',
          },
          'Accepted'
        ),
        text: 'Access for testing',
      },
      {
        notification: groupedNotification('batch', null, 'Rejected'),
        text: 'Development, Production',
      },
      {
        notification: notification(
          'rejected',
          { __typename: 'ApiSubscriptionReject', api, team, plan, message: 'Not authorized' },
          'Pending',
          'AcceptOnly'
        ),
        text: 'Not authorized',
      },
      ...['ApiKeyDeletionInformationV2', 'ApiSubscriptionExpired'].map((type) => ({
        notification: notification(
          type,
          { __typename: type, api, clientId: 'example-client' },
          'Pending',
          'AcceptOnly'
        ),
        text: 'example-client',
      })),
      ...['ApiKeyRotationInProgressV2', 'ApiKeyRotationEndedV2'].map((type) => ({
        notification: notification(
          type,
          {
            __typename: type,
            api,
            plan,
            subscription: { customName: 'Rotation key', createdAt: Date.now() },
          },
          'Pending',
          'AcceptOnly'
        ),
        text: 'Rotation key',
      })),
      ...['AccountCreationAttempt', 'TeamCreationAttempt'].map((type) => ({
        notification: notification(type, { __typename: type, demand }, 'Accepted'),
        text: 'Project: My project',
      })),
    ];
    await mockNotifications(
      page,
      cases.map((detail) => detail.notification)
    );
    const rows = page
      .getByRole('list', { name: 'notifications', exact: true })
      .getByRole('listitem');
    await expect(rows).toHaveCount(cases.length);

    for (const [index, detail] of cases.entries()) {
      await rows.nth(index).locator('.notification__description').getByRole('link').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toHaveClass(/side-sheet/);
      await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(dialog).toContainText(detail.text);
      const footer = dialog.locator('.side-sheet__footer');
      await expect(footer.getByRole('button')).toHaveCount(1);
      await footer.getByRole('button', { name: close, exact: true }).click();
      await expect(dialog).toHaveCount(0);
    }
  });
}

test('keeps the side sheet open on acceptance errors and closes it after a successful retry', async ({
  page,
}) => {
  let canAccept = false;
  await page.route('**/api/notifications/batch/accept', (route) =>
    route.fulfill({ json: canAccept ? { done: true } : { error: 'Request cannot be accepted' } })
  );
  await mockNotifications(page, [groupedNotification('batch', null)]);
  await page.getByRole('link', { name: 'Voir les détails de la demande de souscription' }).click();
  const dialog = page.getByRole('dialog');
  const accept = dialog
    .locator('.side-sheet__footer')
    .getByRole('button', { name: 'Accepter', exact: true });
  await accept.click();
  await expect(dialog).toContainText('Request cannot be accepted');
  canAccept = true;
  const request = page.waitForRequest('**/api/notifications/batch/accept');
  await accept.click();
  expect((await request).method()).toBe('PUT');
  await expect(dialog).toHaveCount(0);
});

test('preserves subscription metadata customization when accepting from the side sheet', async ({
  page,
}) => {
  await mockContext(page, 'En');
  const demand = { _id: 'demand', motivation: { project: 'My project' }, customMetadata: {} };
  await page.route('**/api/subscription/team/producer/demands/demand', (route) =>
    route.fulfill({ json: demand })
  );
  await page.route('**/api/me/visible-apis/api', (route) => route.fulfill({ json: api }));
  await page.route('**/api/me/visible-apis/api/1.0.0/plans/one', (route) =>
    route.fulfill({ json: plan })
  );
  await mockNotifications(page, [
    notification('subscription', {
      __typename: 'ApiSubscription',
      api,
      team,
      plan,
      demand,
      motivation: 'Access for testing',
    }),
  ]);
  await page.getByRole('link', { name: 'Show subscription request details' }).click();
  await page
    .locator('.side-sheet__footer')
    .getByRole('button', { name: 'Accept', exact: true })
    .click();
  await expect(page.locator('.side-sheet')).toHaveCount(0);
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByRole('heading', { name: 'Subscription metadata', exact: true })
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Accept', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

for (const type of ['ApiSubscription', 'ApiSubscriptionBatch']) {
  test(`requests a rejection message from ${type} details`, async ({ page }) => {
    const item =
      type === 'ApiSubscriptionBatch'
        ? groupedNotification('to-reject', null)
        : notification('to-reject', {
            __typename: type,
            api,
            team,
            plan,
            demand: { _id: 'demand', motivation: {} },
            motivation: 'Access for testing',
          });
    await page.route('**/api/notifications/to-reject/reject', (route) =>
      route.fulfill({ json: { done: true } })
    );
    await mockNotifications(page, [item]);
    await page
      .getByRole('link', { name: 'Voir les détails de la demande de souscription' })
      .click();
    await page
      .locator('.side-sheet__footer')
      .getByRole('button', { name: 'Rejeter', exact: true })
      .click();
    await expect(page.locator('.side-sheet')).toHaveCount(0);
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Message', exact: true })).toBeVisible();
    await dialog.getByRole('textbox').fill('Missing project information');
    const request = page.waitForRequest('**/api/notifications/to-reject/reject');
    await dialog.getByRole('button', { name: 'Envoyer', exact: true }).click();
    expect((await request).postDataJSON()).toEqual({ message: 'Missing project information' });
    await expect(dialog).toHaveCount(0);
  });
}
