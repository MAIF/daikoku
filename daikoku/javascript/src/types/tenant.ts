import {IAuthorizedEntities, IProcessTemplate, IValidationStep} from './api';
import { ITeamSimple, IUser, IUserSimple } from './team';
import { Language } from './types';

export enum TenanMode {
  maintenance = 'Maintenance',
  construction = 'Construction',
  translation = 'Translation',
  default = 'Default',
}

export enum Display {
  default = 'default',
  environment = 'environment',
}

export enum AuthProvider {
  otoroshi = 'Otoroshi',
  LDAP = 'LDAP',
  OAuth2 = 'OAuth2',
  local = 'Local',
}

export enum DaikokuMode {
  dev = 'Dev',
  prod = 'Prod',
}

interface IAuditWebhook {
  url: string;
  headers?: { [key: string]: string };
}

interface IElasticConfig {
  clusterUri: string;
  index?: string;
  type?: string;
  user?: string;
  password?: string;
  headers?: { [key: string]: string };
}

interface IKafkaConfig {
  servers: Array<string>;
  keyPass: string;
  keyStore: string;
  truststore: string;
  auditTopic: string;
  hostValidation?: boolean;
}
interface IAuditTrailConfig {
  alertEmails: Array<string>;
  auditWebhooks: Array<IAuditWebhook>;
  elasticConfigs?: IElasticConfig;
  kafkaConfig?: IKafkaConfig;
}

export interface IBucketSettings {
  access: string;
  bucket: string;
  chunkSize: number;
  endpoint: string;
  region: string;
  secret: string;
  v4auth: boolean;
}

export type BucketTestStepName = 'write' | 'read' | 'list' | 'delete';
export type BucketTestStepStatus = 'success' | 'failed' | 'skipped';

export interface IBucketTestStep {
  name: BucketTestStepName;
  status: BucketTestStepStatus;
  error: string | null;
}

export interface IBucketTestResult {
  success: boolean;
  steps: Array<IBucketTestStep>;
}

export enum ThirdPartyPaymentType {
  stripe = 'Stripe',
}

export interface IThirdPartyPaymentSettings {
  _id: string;
  name: string;
  type: ThirdPartyPaymentType;
}

export type MailerType =
  'console' | 'mailgun' | 'mailjet' | 'sendgrid' | 'smtpClient' | 'smtpOAuthClient';

export interface IMailerSettings {
  type: MailerType;
  template?: string;
}

export interface ISafeOtoroshiSettings {
  _id: string;
  url: string;
  host: string;
}
export interface IOtoroshiSettings {
  _id: string;
  url: string;
  host: string;
  clientId: string;
  clientSecret: string;
}
export interface ISimpleOtoroshiSettings {
  _id: string;
  url: string;
  host: string;
}

interface ITenantStyle {
  js: string;
  css: string;
  colorTheme: string;
  jsUrl?: string;
  cssUrl?: string;
  faviconUrl?: string;
  fontFamilyUrl?: string;
  title: string;
  description: string;
  unloggedHome: string;
  homePageVisible: boolean;
  homeCmsPage?: string;
  notFoundCmsPage?: string;
  authenticatedCmsPage?: string;
  logo: string;
  footer?: string;
}

export interface ITenant {
  _humanReadableId: string;
  _id: string;
  name: string;
  title?: string;
  description?: string;
  contact: string;
  unloggedHome?: string;
  footer?: string;
  logo?: string;
  logoMin?: string;
  logoDark?: string;
  logoMinDark?: string;
  defaultLanguage?: Language;
  creationSecurity: boolean;
  subscriptionSecurity: boolean;
  aggregationApiKeysSecurity: boolean;
  environmentAggregationApiKeysSecurity: boolean;
  apiReferenceHideForGuest: boolean;
  authProvider: AuthProvider;
  homePageVisible: boolean;
  homeCmsPage?: string;
  mode: DaikokuMode;
  tenantMode: TenanMode;
  display: Display;
  environments: Array<string>;
  loginProvider: 'Otoroshi' | 'Local' | 'OAuth2' | 'LDAP';
  colorTheme?: string;
  css?: string;
  cssUrl?: string;
  js?: string;
  jsUrl?: string;
  faviconUrl?: string;
  fontFamilyUrl?: string;
  otoroshiSettings: Array<ISafeOtoroshiSettings>;
  thirdPartyPaymentSettings: Array<IThirdPartyPaymentSettings>;
  accountCreationProcess: Array<IValidationStep>;
  teamCreationProcess: Array<IValidationStep>;
  isPrivate: boolean;
  defaultAuthorizedOtoroshiEntities?: Array<{
    otoroshiSettingsId: string;
    authorizedEntities: IAuthorizedEntities;
  }>;
  subscriptionProcessTemplates: Array<IProcessTemplate>;
  teamCreationSecurity?: boolean;
}

export interface ITenantFull extends ITenant {
  adminApi: string;
  adminSubscription: Array<string>;
  auditTrailConfig: IAuditTrailConfig;
  authProviderSettings: any; //todo handle different case of authprovider
  bucketSettings: IBucketSettings;
  daikokuHeader: { name: string; value: string };
  domain: string;
  additionalDomains: Array<string>;
  enabled: boolean;
  isPrivate: boolean;
  mailerSettings: IMailerSettings;
  otoroshiSettings: Array<IOtoroshiSettings>;
  style: ITenantStyle;
  translation: any;
  thirdPartyPaymentSettings: Array<IThirdPartyPaymentSettings>;
}

export type RemoteCatalogSourceKind = 'file' | 'http' | 'github' | 'gitlab';

export interface IFileSourceConfig {
  path: string;
  pre_command?: Array<string>;
}
export interface IHttpSourceConfig {
  url: string;
  headers?: { [key: string]: string };
  timeout?: number;
}
export interface IGitSourceConfig {
  repo: string;
  branch?: string;
  path?: string;
  token?: string;
  base_url?: string;
  repo_patterns?: Array<string>;
}
export type IRemoteCatalogSourceConfig = IFileSourceConfig | IHttpSourceConfig | IGitSourceConfig;

export interface IRemoteCatalogSource {
  kind: RemoteCatalogSourceKind;
  config: IRemoteCatalogSourceConfig;
}
export interface IRemoteCatalogScheduling {
  enabled: boolean;
}
export interface IRemoteCatalog {
  _id: string;
  _tenant: string;
  name: string;
  enabled: boolean;
  source: IRemoteCatalogSource;
  scheduling: IRemoteCatalogScheduling;
  allowedKinds: Array<string>;
  maxDeletionPercent: number;
  adoptExisting: boolean;
  folderPerTeam: boolean;
  teamFoldersBySlug: boolean;
  allowDeletions: boolean;
  token: string;
}
export interface IRemoteCatalogSettings {
  allowFileSource: boolean;
  allowPreCommand: boolean;
  allowedHosts: Array<string>;
}

export type TranslationItem = string | { s: string; p: string };
export interface ITranslation {
  _id: string;
  _tenant: string;
  default?: TranslationItem;
  key: string;
  language: string;
  lastModificationAt?: number;
  value: TranslationItem;
}

export interface IMailingTranslation {
  _id: string;
  translations: Array<ITranslation>;
  content: string;
}

export interface IAsset {
  label: string;
  value: string;
  filename: string;
  title: string;
  desc: string;
  contentType: string;
  meta: { [key: string]: string };
  link: string;
  slug?: string;
}

export interface ITenantAdministration {
  team: ITeamSimple;
  admins: Array<IUser>;
}

export interface IAuditTrail {
  size: number;
  events: Array<IAuditTrailEvent>;
}

enum AuditEventType {
  AuditTrailEvent = 'AuditTrailEvent',
  AlertEvent = 'AlertEvent',
  JobEvent = 'JobEvent',
  ApiKeyRotationEvent = 'ApiKeyRotationEvent',
}
export interface IAuditTrailEvent {
  _id: string;
  '@type': AuditEventType;
  '@id': string;
  '@timestamp': number | { $long: number };
  '@tenantId': string;
  '@userId': string;
  message: string;
  url: string;
  verb: string;
  user: IUserSimple;
  tenant: {
    id: string;
    name: string;
  };
  authorized: string;
  impersonator?: {
    id: string;
    name: string;
    email: string;
    isDaikokuAdmin: boolean;
  };
  details: object;
}

export interface ISession {
  _id: string;
  sessionId: string;
  userId: string;
  userName: string;
  userEmail: string;
  impersonatorId?: string;
  impersonatorName?: string;
  impersonatorEmail?: string;
  impersonatorSessionId?: string;
  created: number;
  expires: number;
  ttl: number;
}

export interface ISimpleSession {
  created: number;
  expires: number;
  ttl: number;
}

export interface ILogger {
  name: string;
  level: string;
}

type AlgoSettings =
  | {
      type: 'HSAlgoSettings';
      size: number;
      secret: string;
    }
  | {
      type: 'RSAlgoSettings';
      size: number;
      publicKey: string;
      privateKey?: string;
    }
  | {
      type: 'ESAlgoSettings';
      size: number;
      publicKey: string;
      privateKey?: string;
    }
  | {
      type: 'JWKSAlgoSettings';
      url: string;
      timeout: number;
      headers: { [x: string]: string };
      ttl: number;
      kty: string;
    };

export type OAuthSettings = {
  sessionMaxAge: number;
  clientId: string;
  clientSecret: string;
  tokenUrl: string;
  authorizeUrl: string;
  userInfoUrl: string;
  loginUrl: string;
  logoutUrl: string;
  scope: string;
  useJson: boolean;
  readProfileFromToken: boolean;
  jwtVerifier?: AlgoSettings;
  accessTokenField: string;
  nameField: string;
  emailField: string;
  pictureField: string;
  callbackUrl: string;
  daikokuAdmins: string[];
  selectedMetadata?: string;
};
