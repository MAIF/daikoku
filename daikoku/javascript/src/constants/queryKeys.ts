export const QUERY_KEYS = {
  availableEnvsByApi: (apiId: string) => ['apiPricing', 'availableEnvs', apiId] as const,
  plansByApi: () => ['apiPricing', 'plans'] as const,
  apiSubscriptions: (apiId: string, teamId: string) => ['api-subscription', apiId, teamId],
  subscriptionDemand: (teamId: string, demandId: string) => ['subscription-demand', teamId, demandId] as const,
  teamPendingDemands: (teamId: string) => ['team-pending-demands', teamId],
  teamReceivedDemands: (teamId: string) => ['team-received-demands', teamId],
  visibleApiById: (apiId: string) => ['visible-api', apiId] as const,
  visiblePlan: (apiId: string, planId: string) => ['visible-plan', apiId, planId] as const,
  paymentEnabled: () => ['payment-enabled'] as const,
  remoteCatalogs: (tenantId: string) => ['remote-catalogs', tenantId],
  remoteCatalogSettings: (tenantId: string) => ['remote-catalog-settings', tenantId],
  remoteCatalogHistory: (tenantId: string, catalogId: string) => [
    'remote-catalog-history',
    tenantId,
    catalogId,
  ],
  remoteCatalogEntities: (tenantId: string, catalogId: string) => [
    'remote-catalog-entities',
    tenantId,
    catalogId,
  ],
  keyringSubscriptions: (keyringId: string) => ['keyring-subscription', keyringId],
  apiKeyringRows: (teamId: string, apiId: string, entryId: string) => [
    'api-keyring-rows',
    teamId,
    apiId,
    entryId,
  ],
  apiKeyrings: (teamId: string, apiId: string) => ['keyrings', teamId, apiId],
  mySubscriptions: () => ['mySubscription'] as const,
  teamSubscriptionsWithApis: (teamId?: string) => ['team-subscriptions-with-apis', teamId] as const,
  subscriptionProcessTemplates: () => ['subscription-process-templates']
} as const;
