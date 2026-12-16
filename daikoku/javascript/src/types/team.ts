import { IAuthorizedEntities } from './api';

export type TeamPermission = 'Administrator' | 'ApiEditor' | 'User';

export type TeamUser = { userId: string; teamPermission: TeamPermission };

export type TeamType = 'Personal' | 'Organization' | 'Admin';
export interface ITeamSimple {
  _id: string;
  _humanReadableId: string;
  _tenant: string;
  type: TeamType;
  name: string;
  description: string;
  avatar?: string;
  contact: string;
  users: Array<TeamUser>;
  apiKeyVisibility: TeamPermission;
  apisCreationPermission?: boolean;
  verified: boolean;
  authorizedOtoroshiEntities?: Array<{
    otoroshiSettingsId: string;
    authorizedEntities: IAuthorizedEntities;
  }>;
  sellsPaidPlans?: boolean;
}

export interface ITeamAdminSimple extends ITeamSimple {
  type: 'Admin'
}

export interface ITeamFull extends ITeamSimple {
  metadata: object;
}

export interface IUserSimple {
  _id: string;
  _humanReadableId: string;
  email: string;
  picture?: string;
  isDaikokuAdmin: boolean;
  defaultLanguage?: string;
  isGuest: boolean;
  starredApis: Array<string>;
  twoFactorAuthentication: I2FA | null;
  name: string;
  metadata: Array<string>;
}

export interface IUser extends IUserSimple {
  pictureFromProvider: boolean;
  origins: Array<'Local' | 'Otoroshi' | 'LDAP' | 'OAuth2'>;
}

interface I2FA {
  enabled: boolean;
  secret: string;
  token: string;
  backupCodes: string;
}

export interface I2FAQrCode {
  rawSecret: string;
  qrcode: string;
}

export interface IFastTeam {
  _id: string;
  _humanReadableId: string;
  name: string;
}

export interface IFastApiSubscription {
  integrationToken: string;
  apiKey: IFastApiKey;
}

export interface IFastApiKey {
  clientId: string;
  clientName: string;
  clientSecret: string;
}
