import { IApiSubscriptionGql } from '../components';
import {
  ApiState,
  IApi,
  IAuthorizedEntities,
  IRotation,
  IValidationStep,
} from './api';
import type { IWorkflowState } from './workflow';
import { ITeamSimple, TeamPermission } from './team';
import { ITenant } from './tenant';

export interface ITeamFullGql {
  _id: string;
  _humanReadableId: string;
  tenant: ITenant & { id: string };
  type: 'Personal' | 'Organization' | 'Admin';
  name: string;
  description: string;
  avatar: string;
  contact: string;
  users: Array<{ user: { userId: string }; teamPermission: TeamPermission }>;
  apiKeyVisibility: TeamPermission;
  apisCreationPermission?: boolean;
  verified: boolean;
  metadata: object;
  authorizedOtoroshiEntities?: Array<{
    otoroshiSettingsId: string;
    authorizedEntities: IAuthorizedEntities;
  }>;
}

type IUsagePlanGQL = {
  _id: string;
  customName: string;
  customDescription: string;
  visibility: 'Public' | 'Private';
  maxPerSecond: number;
  maxPerDay: number;
  maxPerMonth: number;
  subscriptionProcess: Array<{ name: string }>;
  allowMutlipleApikeys: boolean;
  otoroshiTarget: {
    otoroshiSettings: string;
    authorizedEntitites: Array<IAuthorizedEntities>;
  };
  aggregationApiKeysSecurity: boolean;
};
export interface IApiGQL {
  _id: string;
  _humanReadableId: string;
  lastUpdate: number;
  state: ApiState;
  currentVersion: string;
  isDefault: boolean;
  name: string;
  smallDescription: string;
  description: string;
  tags: Array<string>;
  categories: Array<string>;
  visibility: 'Public' | 'Private' | 'PublicWithAuthorisation' | 'AdminOnly';
  team: {
    _id: string;
    _humanReadableId: string;
    name: string;
  };
  possibleUsagePlans: Array<IUsagePlanGQL>;
  defaultUsagePlan: string;
  apis: Array<IApi>;
  authorizedTeams: Array<{ _id: string; name: string }>;
  stars: number;
  metadata?: object;
}

export interface IKeyringGql {
  _id: string;
  customName: string | null;
  apiKey: { clientName: string };
}

export interface IApiSubscriptionDetails {
  apiSubscription: IApiSubscriptionGql;
  keyring?: IKeyringGql;
  accessibleResources: Array<{
    apiSubscription: IApiSubscriptionGql;
    api: IApiGQL;
    usagePlan: IUsagePlanGQL;
  }>;
}

export interface IUserAuditEvent {
  _id: string;
  mail: string;
  name: string;
  isDaikokuAdmin: boolean;
}
export interface IAuditTrailEventGQL {
  _tenant: string;
  event_id: string;
  event_type: string;
  event_userId: string;
  event_tenantId: string;
  event_timestamp: number;
  id: string;
  url: string;
  user: IUserAuditEvent;
  verb: string;
  tenant: {
    id: string;
    name: string;
  };
  authorized: string;
  message: string;
  impersonator?: {
    id: string;
    name: string;
    email: string;
    isDaikokuAdmin: boolean;
  };
}

export interface ICmsPageGQL {
  id: string;
  name: string;
  path: string;
  body: string;
  exact: boolean;
  visible: boolean;
  authenticated: boolean;
  metadata: object;
  contentType: string;
  tags: string[];
  lastPublishedDate: number;
}

export interface ISubscriptionDemandGQL {
  _id: string;
  api: IApiGQL;
  plan: IUsagePlanGQL;
  steps: Array<{
    id: string;
    state: IWorkflowState;
    step: IValidationStep;
  }>;
  state: string;
  team: ITeamFullGql;
  from: {
    name: string;
  };
  date: number;
  motivation?: Record<string, unknown> | null;
}

export interface IAccountCreationGQL {
  id: string;
  randomId: string;
  email: string;
  name: string;
  avatar: string;
  password: string;
  creationDate: number;
  validUntil: number;
  steps: Array<{
    id: string;
    state: IWorkflowState;
    step: IValidationStep;
  }>;
  state: IWorkflowState;
  value: object;
  fromTenant: ITenant;
  metadata: object;
}

export interface ITeamCreationGQL {
  _id: string;
  email: string;
  name: string;
  avatar: string;
  value: object;
  metadata: Record<string, string>;
  authorizedOtoroshiEntities:
    | ITeamFullGql['authorizedOtoroshiEntities']
    | null;
  creationSecurity: boolean;
  steps: Array<{
    step: IValidationStep;
  }>;
}

export interface ApiKeysListForApiProps {
  team: ITeamSimple;
  api: IApi;
  ownerTeam: ITeamSimple;
  linkToChildren?: (api: IApi, teamHrId: string) => string;
}

export interface IKeyringSubscriptionGql {
  _id: string;
  customName: string | null;
  adminCustomName?: string;
  enabled: boolean;
  state: 'active' | 'blocked';
  createdAt: number;
  validUntil?: number;
  tags: Array<string>;
  lastUsage?: number;
  plan: {
    _id: string;
    customName: string;
    isRotationLocked?: boolean;
    paymentSettings?: {
      thirdPartyPaymentSettingsId: string;
    } | null;
  };
  api: {
    _id: string;
    _humanReadableId: string;
    name: string;
    currentVersion: string;
    team: {
      _humanReadableId: string;
    };
  };
}

export interface IKeyringForApiGql {
  _id: string;
  customName: string;
  enabled: boolean;
  integrationToken: string;
  bearerToken?: string;
  apiKey: { clientId: string; clientSecret: string; clientName: string };
  rotation?: IRotation;
  subscriptions: Array<IKeyringSubscriptionGql>;
  team: ITeamSimple;
  subscriptionsCount: number;
  isRotationLocked: boolean;
  environments: Array<string>;
}

export interface IKeyringDemandGql {
  _id: string;
  state: 'waiting' | 'inProgress';
  keyringCustomName?: string | null;
  date: number;
  from: { name: string };
  api: {
    _id: string;
    _humanReadableId: string;
    name: string;
    currentVersion: string;
    team: { _humanReadableId: string };
  };
  plan: { _id: string; customName: string } | null;
  steps: Array<{
    id: string;
    state: IWorkflowState;
    step: { name: string };
  }>;
}

export type IKeyringEntryGql =
  | { _id: string; keyring: IKeyringForApiGql; demand: null; pendingCount: number }
  | { _id: string; keyring: null; demand: IKeyringDemandGql; pendingCount: number };

export type IKeyringRowGql =
  | { _id: string; subscription: IKeyringSubscriptionGql; demand: null }
  | { _id: string; subscription: null; demand: IKeyringDemandGql };

export interface IApiKeyringEntriesGql {
  entries: Array<IKeyringEntryGql>;
  total: number;
  totalFiltered: number;
  keyringsCount: number;
  creationsCount: number;
}
