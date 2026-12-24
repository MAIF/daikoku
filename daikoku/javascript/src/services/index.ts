import isEqual from 'lodash/isEqual';

import { TDashboardData } from '../components/frontend/dashboard/Dashboard';
import { SearchResult } from '../components/utils/sidebar/panels/SearchPanel';
import {
  I2FAQrCode,
  IAnonymousState,
  IAsset,
  IAuditTrail,
  IBucketSettings,
  IBucketTestResult,
  IFastApiSubscription,
  ILogger,
  IMailingTranslation,
  IOtoroshiSettings,
  IQuotas,
  IRemoteCatalog,
  IRemoteCatalogSettings,
  ISafeSubscription,
  ISession,
  ISimpleOtoroshiSettings,
  IStateContext,
  ISubscriptionInformation,
  ISubscriptionBatchSubmission,
  ISubscriptionBatchSubmissionReceipt,
  ITeamFull,
  ITeamSimple,
  ITenant,
  ITenantAdministration,
  ITenantFull,
  ITranslation,
  IUsagePlanGQL,
  IUser,
  IUserSimple,
  OAuthSettings,
  ITeamAdminSimple,
} from '../types';
import {
  IApi,
  IApiExtended,
  IApiPost,
  IApiPostCursor,
  IConsumption,
  ISubscriptionBillingState,
  IDocDetail,
  IDocPage,
  IDocumentation,
  IImportingDocumentation,
  IOtoroshiApiKey,
  Issue,
  ISubscription,
  ISubscriptionDemand,
  ISubscriptionExtended,
  ISubscriptionWithApiInfo,
  ITestingConfig,
  ITesting,
  IUsagePlan,
  IAccessScopedUsagePlan,
  isError,
  ResponseDone,
  ResponseError,
} from '../types/api';

const HEADERS = {
  Accept: 'application/json',
  'Content-Type': 'application/json',
};

type PromiseWithError<T> = Promise<ResponseError | T>;
const customFetch = (
  url: string,
  { headers = HEADERS, method = 'GET', body, ...props }: any = {}
) =>
  fetch(url, { headers, method, body, ...props }).then((r) => {
    if (r.status === 503) {
      location.href = '/maintenance';
    }
    if (r.status === 204 || r.headers.get('content-length') === '0') {
      return null;
    }
    return r.json();
  });

export const getTenantAdminTeam = (): PromiseWithError<ITeamAdminSimple> =>
  customFetch("/api/teams/admin")

export const me = (): PromiseWithError<IUser> => customFetch('/api/me');
export const getUserContext = (): PromiseWithError<IStateContext> => customFetch('/api/me/context');

export const getMyVisibleApisLight = (
  research?: string,
  limit: number = 10
): Promise<Array<{ _id: string; name: string }>> =>
  customFetch(`/api/me/visible-apis?research=${encodeURIComponent(research ?? '')}&limit=${limit}`);
export const getVisibleApiWithId = (id: string): PromiseWithError<IApi> =>
  customFetch(`/api/me/visible-apis/${id}`);
export const getVisibleApi = (id: string, version: string): PromiseWithError<IApi> =>
  customFetch(`/api/me/visible-apis/${id}/${version}`);
export const getVisiblePlan = (
  apiId: string,
  version: string,
  planId: string
): PromiseWithError<IUsagePlan> =>
  customFetch(`/api/me/visible-apis/${apiId}/${version}/plans/${planId}`);
export const getVisiblePlans = (
  apiId: string,
  version: string
): PromiseWithError<Array<IAccessScopedUsagePlan>> =>
  customFetch(`/api/me/visible-apis/${apiId}/${version}/plans`);
export const getSwaggerHeaders = (
  url: string
): PromiseWithError<{ headers: Record<string, string> }> => customFetch(url);
export const getTestingConfiguration = (
  url: string
): PromiseWithError<{ testing: ITesting | null }> => customFetch(url);
export const getVisibleApiGroup = (id: any) => customFetch(`/api/me/visible-groups/${id}`);
export const getTeamVisibleApi = (
  teamId: string,
  apiId: string,
  version: string
): PromiseWithError<IApi> =>
  customFetch(`/api/me/teams/${teamId}/visible-apis/${apiId}/${version}`);
export const myTeams = (): Promise<ResponseError | Array<ITeamSimple>> =>
  customFetch('/api/me/teams');

export const myUnreadNotificationsCount = (): Promise<{ toValidateCount: number; count: number }> =>
  fetch('/api/me/notifications/unread-count')
    .then(
      (r) => (r.status === 200 ? r.json() : { toValidateCount: 0, count: 0 }),
      () => ({ toValidateCount: 0, count: 0 })
    )
    .catch(() => ({ toValidateCount: 0, count: 0 }));

export const myDashboard = (): PromiseWithError<TDashboardData> => customFetch('/api/me/dashboard');

export const acceptNotificationOfTeam = (
  notificationId: string,
  values: object = {}
): Promise<ResponseError | ResponseDone> =>
  customFetch(`/api/notifications/${notificationId}/accept`, {
    method: 'PUT',
    body: JSON.stringify(values),
  });

export const acceptNotificationOfTeamByBulk = (
  notificationIds: Array<string>,
  selectAll: boolean
): Promise<ResponseError | ResponseDone> =>
  customFetch(`/api/notifications/accept/bulk`, {
    method: 'PUT',
    body: JSON.stringify({ notificationIds, selectAll }),
  });

export const rejectNotificationOfTeam = (
  notificationId: string,
  message?: string
): Promise<ResponseError | ResponseDone> =>
  customFetch(`/api/notifications/${notificationId}/reject`, {
    method: 'PUT',
    body: JSON.stringify({ message }),
  });

export const subscribedApis = (teamId: string): Promise<ResponseError | Array<IApi>> =>
  customFetch(`/api/teams/${teamId}/subscribed-apis`);
export const getApiDocPage = (api: string, id: string): PromiseWithError<IDocPage> =>
  customFetch(`/api/apis/${api}/pages/${id}`);
export const getApiDocPageRemoteContent = (api: string, id: string): PromiseWithError<any> =>
  fetch(`/api/apis/${api}/pages/${id}/content`);

export const getUsagePlanDocPage = (
  apiId: string,
  planId: string,
  pageId: string
): PromiseWithError<IDocPage> => customFetch(`/api/apis/${apiId}/plan/${planId}/pages/${pageId}`);
export const getDocDetails = (api: string, version: string): Promise<IDocDetail> =>
  customFetch(`/api/apis/${api}/${version}/doc`);

export const getTeamSubscriptions = (
  api: string,
  team: string,
  version: string
): PromiseWithError<Array<ISubscriptionExtended>> =>
  customFetch(`/api/apis/${api}/${version}/subscriptions/teams/${team}`);

export const getTeamSubscriptionsWithPlan = (
  api: string,
  team: string,
  version: string,
  planId: string
): Promise<Array<IFastApiSubscription>> =>
  customFetch(`/api/apis/${api}/${version}/subscriptions/teams/${team}?planId=${planId}`);

export const getMySubscriptions = (
  apiId: string,
  version: string
): Promise<{ subscriptions: Array<ISubscription>; requests: Array<ISubscriptionDemand> }> =>
  customFetch(`/api/me/subscriptions/${apiId}/${version}`);

type CreationDone = { creation: 'done'; subscription: ISubscription };
type CreationWaiting = { creation: 'waiting' };
type CheckoutUrl = { checkoutUrl: string };

export function isCheckoutUrl(obj: any): obj is CheckoutUrl {
  return (<CheckoutUrl>obj)?.checkoutUrl !== undefined;
}

export function isCreationDone(obj: any): obj is CreationDone {
  return (<CreationDone>obj)?.creation === 'done';
}

export function isCreationWaiting(obj: any): obj is CreationWaiting {
  return (<CreationWaiting>obj)?.creation === 'waiting';
}

export function isResponseError(obj: any): obj is ResponseError {
  return obj && 'error' in obj;
}

export type SubscriptionReturn = ResponseError | CreationWaiting | CreationDone | CheckoutUrl;

export const askForApiKey = (
  apiId: string,
  teamId: string,
  planId: string,
  keyringCustomName?: string,
  motivation?: object
): Promise<SubscriptionReturn> => {
  return customFetch(`/api/apis/${apiId}/plan/${planId}/team/${teamId}/_subscribe`, {
    method: 'POST',
    body: JSON.stringify({ motivation, keyringCustomName }),
  });
};

export const submitSubscriptionBatch = (
  teamId: string,
  submission: ISubscriptionBatchSubmission
): PromiseWithError<ISubscriptionBatchSubmissionReceipt> =>
  customFetch(`/api/subscription/team/${teamId}/batches`, {
    method: 'POST',
    body: JSON.stringify(submission),
  });

export const getPendingSubscriptionPlans = (
  teamId: string
): PromiseWithError<Array<{ api: string; plan: string }>> =>
  customFetch(`/api/subscription/team/${teamId}/pending-plans`);

export const initApiKey = (api: any, team: any, plan: string, apikey: any) =>
  customFetch(`/api/apis/${api}/subscriptions/_init`, {
    method: 'POST',
    body: JSON.stringify({ plan, team, apikey }),
  });

export const apisInit = (apis: any) =>
  customFetch('/api/apis/_init', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-type': 'application/json',
    },
    body: JSON.stringify(apis),
  });

export const archiveApiKey = (
  teamId: string,
  subscriptionId: string,
  enable: boolean
): PromiseWithError<ISafeSubscription> =>
  customFetch(`/api/teams/${teamId}/subscriptions/${subscriptionId}/_archive?enabled=${enable}`, {
    method: 'PUT',
  });

/** Ends the subscription when the paid period runs out. Passing false takes the
 * cancellation back, which is possible until that last paid day. */
export const cancelApiSubscription = (
  teamId: string,
  subscriptionId: string,
  cancel: boolean
): PromiseWithError<ISafeSubscription> =>
  customFetch(`/api/teams/${teamId}/subscriptions/${subscriptionId}/_cancel?cancel=${cancel}`, {
    method: 'PUT',
  });

export const makeUniqueApiKey = (
  teamId: string,
  subscriptionId: string
): PromiseWithError<ISafeSubscription> =>
  customFetch(`/api/teams/${teamId}/subscriptions/${subscriptionId}/_makeUnique`, {
    method: 'POST',
  });

export const toggleKeyringRotation = (
  teamId: string,
  keyringId: string,
  enabled: boolean,
  rotationEvery: number,
  gracePeriod: number
): PromiseWithError<ISafeSubscription> =>
  customFetch(`/api/teams/${teamId}/keyrings/${keyringId}/_rotation`, {
    method: 'POST',
    body: JSON.stringify({ enabled, rotationEvery, gracePeriod }),
  });

export const regenerateApiKeySecret = (
  teamId: string,
  keyringId: string
): PromiseWithError<ISafeSubscription> =>
  customFetch(`/api/teams/${teamId}/keyrings/${keyringId}/_refresh`, {
    method: 'POST',
  });

export const updateKeyringCustomName = (
  teamId: string,
  keyringId: string,
  customName: string
): PromiseWithError<unknown> =>
  customFetch(`/api/teams/${teamId}/keyrings/${keyringId}/name`, {
    method: 'PUT',
    body: JSON.stringify({ customName }),
  });

export const deleteKeyring = (teamId: string, keyringId: string): PromiseWithError<unknown> =>
  customFetch(`/api/teams/${teamId}/keyrings/${keyringId}`, {
    method: 'DELETE',
  });

export const toggleKeyring = (
  teamId: string,
  keyringId: string,
  enabled: boolean
): PromiseWithError<unknown> =>
  customFetch(`/api/teams/${teamId}/keyrings/${keyringId}/_enable?enabled=${enabled}`, {
    method: 'PUT',
  });

export const member = (teamId: string, userId: string) =>
  customFetch(`/api/teams/${teamId}/members/${userId}`, {});

export const members = (teamId: string): Promise<Array<IUserSimple>> =>
  customFetch(`/api/teams/${teamId}/members`);
export const teamHome = (teamId: string) => customFetch(`/api/teams/${teamId}/home`);

export const teamApi = (
  teamId: string,
  apiId: string,
  version: string
): Promise<ResponseError | IApi> => customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}`);

export const planOfApi = (
  teamId: string,
  apiId: string,
  version: string,
  planId: string
): PromiseWithError<IUsagePlan> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/plans/${planId}`);

export const teamApiGroup = (teamId: string, apiGroupId: string) =>
  customFetch(`/api/teams/${teamId}/apigroups/${apiGroupId}`);

export const teamApis = (teamId: string): Promise<ResponseError | Array<IApi>> =>
  customFetch(`/api/teams/${teamId}/apis`);
export const team = (teamId: string): Promise<ResponseError | ITeamSimple> =>
  customFetch(`/api/teams/${teamId}`);
export const teamFull = (teamId: string): Promise<ResponseError | ITeamFull> =>
  customFetch(`/api/teams/${teamId}/_full`);

export const teams = (team: ITeamSimple): Promise<ResponseError | Array<ITeamSimple>> =>
  customFetch(`/api/teams/${team._id}/teams`);
export const isMaintenanceMode = () => customFetch('/api/state/lock');

export const createTeam = (team: ITeamSimple) =>
  customFetch('/api/teams', {
    method: 'POST',
    body: JSON.stringify(team),
  });

export const sendEmailVerification = (teamId: string) =>
  customFetch(`/api/teams/${teamId}/_sendEmail`, {
    method: 'PUT',
  });

export const updateTeam = (team: ITeamSimple) =>
  customFetch(`/api/teams/${team._id}`, {
    method: 'PUT',
    body: JSON.stringify(team),
  });

export const deleteTeam = (teamId: string): Promise<ResponseDone | ResponseError> =>
  customFetch(`/api/teams/${teamId}`, {
    method: 'DELETE',
  });

export const pendingMembers = (teamId: string) =>
  customFetch(`/api/teams/${teamId}/pending-members`);

export const allOtoroshis = (tenantId: string): Promise<ResponseError | Array<IOtoroshiSettings>> =>
  customFetch(`/api/tenants/${tenantId}/otoroshis`);

export const allSimpleOtoroshis = (
  tenantId: string,
  maybeTeam?: ITeamSimple
): PromiseWithError<Array<ISimpleOtoroshiSettings>> =>
  customFetch(
    `/api/tenants/${tenantId}/otoroshis/simplified${maybeTeam ? `?team=${maybeTeam._id}` : ''}`
  );

export const oneOtoroshi = (tenantId: string, id: string) =>
  customFetch(`/api/tenants/${tenantId}/otoroshis/${id}`);

export const deleteOtoroshiSettings = (tenantId: string, id: string) =>
  customFetch(`/api/tenants/${tenantId}/otoroshis/${id}`, {
    method: 'DELETE',
  });

export const saveOtoroshiSettings = (tenantId: any, oto: any) =>
  customFetch(`/api/tenants/${tenantId}/otoroshis/${oto._id}`, {
    method: 'PUT',
    body: JSON.stringify(oto),
  });

export const createOtoroshiSettings = (tenantId: any, oto: any) =>
  customFetch(`/api/tenants/${tenantId}/otoroshis`, {
    method: 'POST',
    body: JSON.stringify(oto),
  });

export const getOtoroshiGroups = (tenantId: string, otoId: string) =>
  customFetch(`/api/tenants/${tenantId}/otoroshis/${otoId}/groups`);

export const getOtoroshiGroupsAsTeamAdmin = (teamId: string, otoId: string) =>
  customFetch(`/api/teams/${teamId}/tenant/otoroshis/${otoId}/groups`);

export const getOtoroshiServicesAsTeamAdmin = (teamId: string, otoId: string) =>
  customFetch(`/api/teams/${teamId}/tenant/otoroshis/${otoId}/services`);

export const getOtoroshiRoutesAsTeamAdmin = (teamId: string, otoId: string) =>
  customFetch(`/api/teams/${teamId}/tenant/otoroshis/${otoId}/routes`);

export const getOtoroshiServices = (tenantId: string, otoId: string) =>
  customFetch(`/api/tenants/${tenantId}/otoroshis/${otoId}/services`);

export const getOtoroshiRoutes = (tenantId: string, otoId: string) =>
  customFetch(`/api/tenants/${tenantId}/otoroshis/${otoId}/routes`);

export const getOtoroshiApiKeys = (tenantId: string, otoId: string) =>
  customFetch(`/api/tenants/${tenantId}/otoroshis/${otoId}/apikeys`);

export const deleteTeamApi = (teamId: string, id: string, next: string) =>
  customFetch(`/api/teams/${teamId}/apis/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ next }),
  });

export const saveTeamApiWithId = (
  teamId: string,
  api: IApi,
  version: string,
  apiId: string
): PromiseWithError<IApi> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}`, {
    method: 'PUT',
    body: JSON.stringify(api),
  });

export const saveTeamApi = (teamId: string, api: IApi, version: string) =>
  saveTeamApiWithId(teamId, api, version, api._humanReadableId);

export const createTeamApi = (teamId: string, api: IApi): PromiseWithError<IApi> =>
  customFetch(`/api/teams/${teamId}/apis`, {
    method: 'POST',
    body: JSON.stringify(api),
  });

export const removeMemberFromTeam = (teamId: any, userId: any) =>
  customFetch(`/api/teams/${teamId}/members/${userId}`, {
    method: 'DELETE',
  });

export const addMembersToTeam = (teamId: any, members: any) =>
  customFetch(`/api/teams/${teamId}/members`, {
    method: 'POST',
    body: JSON.stringify({ members }),
  });

export const addUncheckedMembersToTeam = (teamId: any, email: any) =>
  customFetch(`/api/teams/${teamId}/unchecked-members`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  });

export const removeInvitation = (teamId: any, userId: any) =>
  customFetch(`/api/teams/${teamId}/members/${userId}/invitations`, {
    method: 'DELETE',
  });

export const updateTeamMemberPermission = (teamId: any, members: any, permission: any) =>
  customFetch(`/api/teams/${teamId}/members/_permission`, {
    method: 'POST',
    body: JSON.stringify({ members, permission }),
  });

export const createDocPage = (teamId: string, page: object): Promise<IDocPage> =>
  customFetch(`/api/teams/${teamId}/pages`, {
    method: 'POST',
    body: JSON.stringify(page),
  });

export const deleteDocPage = (teamId: string, pageId: string): Promise<any> =>
  customFetch(`/api/teams/${teamId}/pages/${pageId}`, {
    method: 'DELETE',
  });

export const saveDocPage = (teamId: string, page: IDocPage): Promise<IDocPage | ResponseError> =>
  customFetch(`/api/teams/${teamId}/pages/${page._id}`, {
    method: 'PUT',
    body: JSON.stringify(page),
  });

export const allTenants = () => customFetch('/api/tenants');
export const oneTenant = (tenantId: string): Promise<ResponseError | ITenantFull> =>
  customFetch(`/api/tenants/${tenantId}`);

export const getPaymentEnabled = (): Promise<
  {} | (ResponseError & { missing?: Array<string> })
> => customFetch('/api/payment/_enabled');

export const getConsummedQuotasWithSubscriptionId = (
  teamId: string,
  subscriptionId: string
): Promise<IQuotas> => customFetch(`/api/teams/${teamId}/subscription/${subscriptionId}/quotas`);

export const createTenant = (tenant: ITenant) =>
  customFetch('/api/tenants', {
    method: 'POST',
    body: JSON.stringify(tenant),
  });

export const saveTenant = (tenant: ITenantFull) =>
  customFetch(`/api/tenants/${tenant._id}`, {
    method: 'PUT',
    body: JSON.stringify(tenant),
  });

export const resetColorTheme = (tenant: ITenant): PromiseWithError<ResponseDone> =>
  customFetch(`/api/tenants/${tenant._id}/color-theme/_reset`, {
    method: 'PUT',
  });

export const dispatchDefaultAuthEntities = (
  tenant: ITenant,
  mode: 'replace' | 'merge'
): Promise<void> =>
  customFetch(`/api/tenants/${tenant._id}/_dispatch-default-authorized-entities`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ mode }),
  });

export const deleteTenant = (id: string) =>
  customFetch(`/api/tenants/${id}`, {
    method: 'DELETE',
  });

export const askForApiAccess = (teams: string[], apiId: string) =>
  customFetch(`/api/apis/${apiId}/access`, {
    method: 'POST',
    body: JSON.stringify({ teams }),
  });

export const fetchAuditTrail = (
  from: number,
  to: number,
  page: number,
  size: number
): Promise<ResponseError | IAuditTrail> =>
  customFetch(`/api/admin/auditTrail?from=${from}&to=${to}&page=${page}&size=${size}`);

export const fetchAllUsers = (): Promise<ResponseError | Array<IUserSimple>> =>
  customFetch('/api/admin/users');
export const findUserById = (id: string): Promise<IUser> => customFetch(`/api/admin/users/${id}`);

export const deleteUserById = (id: any) =>
  customFetch(`/api/admin/users/${id}`, {
    method: 'DELETE',
  });

export const deleteSelfUserById = () =>
  customFetch('/api/me', {
    method: 'DELETE',
    redirect: 'follow',
  });

export const setAdminStatus = (user: any, isDaikokuAdmin: any) =>
  customFetch(`/api/admin/users/${user._id}/_admin`, {
    method: 'PUT',
    body: JSON.stringify({ isDaikokuAdmin }),
  });

export const updateUserById = (user: any) =>
  customFetch(`/api/admin/users/${user._id}`, {
    method: 'PUT',
    body: JSON.stringify(user),
  });

export const updateMyPassword = (oldPassword: any, newPassword: any) =>
  customFetch(`/api/me/password`, {
    method: 'PUT',
    body: JSON.stringify({
      oldPassword,
      newPassword,
    }),
  });

export const createUser = (user: any) =>
  customFetch('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(user),
  });

export const simpleTenantList = () => customFetch('/api/tenants/simplified');

export const redirectToTenant = (id: any) => customFetch(`/api/tenants/${id}/_redirect`);

export const getTenantNames = (ids: any) =>
  customFetch('/api/tenants/_names', {
    method: 'POST',
    body: JSON.stringify(ids),
  });

export const fetchNewTenant = () => customFetch('/api/entities/tenant');
export const fetchNewTeam = (): Promise<ITeamSimple> => customFetch('/api/entities/team');
export const fetchNewApi = (): Promise<IApi> => customFetch('/api/entities/api');
export const fetchNewApiDoc = (): Promise<IDocumentation> =>
  customFetch('/api/entities/api-documentation');
export const fetchNewApiDocPage = (): Promise<IDocPage> =>
  customFetch('/api/entities/api-documentation-page');
export const fetchNewApiGroup = () => customFetch('/api/entities/apigroup');
export const fetchNewUser = () => customFetch('/api/entities/user');
export const fetchNewOtoroshi = () => customFetch('/api/entities/otoroshi');
export const fetchNewIssue = () => customFetch('/api/entities/issue');
export const fetchNewPlan = (): PromiseWithError<IUsagePlan> =>
  customFetch('/api/entities/plan');

export const checkIfApiNameIsUnique = (name: string, id?: string) =>
  customFetch('/api/apis/_names', {
    method: 'POST',
    body: JSON.stringify({ name, id }),
  });
export const checkIfApiGroupNameIsUnique = (name: any) =>
  customFetch('/api/groups/_names', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });

export const getSessions = (): Promise<ResponseError | Array<ISession>> =>
  customFetch('/api/admin/sessions');

export const deleteSession = (id: any) =>
  customFetch(`/api/admin/sessions/${id}`, {
    method: 'DELETE',
  });

export const deleteSessions = () =>
  customFetch('/api/admin/sessions', {
    method: 'DELETE',
  });

export const getLoggers = (): Promise<ResponseError | Array<ILogger>> =>
  customFetch('/api/admin/loggers');

export const changeLogLevel = (name: string, level: string) =>
  customFetch(`/api/admin/loggers/${name}/level?newLevel=${level}`, {
    method: 'PUT',
    body: '{}',
  });

export const getAnonymousState = (): Promise<IAnonymousState> =>
  customFetch('/api/state/anonymous');
export const updateAnonymousState = (id: string, value: boolean, currentDate?: number) =>
  customFetch('/api/state/anonymous', {
    method: 'POST',
    body: JSON.stringify({ id, value, currentDate }),
  });

export const search = (search: string): Promise<SearchResult> =>
  customFetch('/api/_search', {
    method: 'POST',
    body: JSON.stringify({ search }),
  });

export const subscriptionConsumption = (subscriptionId: any, teamId: any, from: any, to: any) =>
  customFetch(
    `/api/teams/${teamId}/subscription/${subscriptionId}/consumption?from=${from}&to=${to}`,
    {
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    }
  );

export const syncSubscriptionConsumption = (subscriptionId: any, teamId: any) =>
  customFetch(`/api/teams/${teamId}/subscription/${subscriptionId}/consumption/_sync`, {
    method: 'POST',
  });

export const syncApiConsumption = (apiId: any, teamId: any) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/consumption/_sync`, {
    method: 'POST',
  });

export const syncTeamBilling = (teamId: string): PromiseWithError<Array<IConsumption>> =>
  customFetch(`/api/teams/${teamId}/billing/_sync`, {
    method: 'POST',
  });

export const syncTeamIncome = (teamId: any) =>
  customFetch(`/api/teams/${teamId}/income/_sync`, {
    method: 'POST',
  });

export const apiConsumption = (apiId: any, planId: any, teamId: any, from: any, to: any) =>
  customFetch(
    `/api/teams/${teamId}/apis/${apiId}/plan/${planId}/consumption?from=${from}&to=${to}`,
    {
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    }
  );

/* export const apiGlobalConsumption = (apiId: any, teamId: any, from: any, to: any) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/consumption?from=${from}&to=${to}`);
  UNUSED FROM NOW BUT DON'T KNOW IF I HAVE TO REMOVE IT :)
  */

export const apiSubscriptions = (
  apiId: string,
  teamId: string,
  version: string
): Promise<Array<ISafeSubscription>> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/subscriptions`);

export const archiveSubscriptionByOwner = (
  ownerId: string,
  subscriptionId: string,
  enabled: boolean,
  reason?: string
) =>
  customFetch(
    `/api/teams/${ownerId}/subscriptions/${subscriptionId}/_archiveByOwner?enabled=${enabled}`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reason }),
    }
  );

export const getSubscriptionDemand = (
  teamId: string,
  demandId: string
): PromiseWithError<ISubscriptionDemand> =>
  customFetch(`/api/subscription/team/${teamId}/demands/${demandId}`);

export const getSubscriptionInformations = (
  subscription: string,
  teamId: string
): Promise<ISubscriptionInformation> =>
  customFetch(`/api/teams/${teamId}/subscription/${subscription}/informations`);

export const getTeamConsumptions = (teamId: any, from: any, to: any) =>
  customFetch(`/api/teams/${teamId}/consumptions?from=${from}&to=${to}`);

export const getTeamExposedConsumptions = (teamId: string, from: number, to: number) =>
  customFetch(`/api/teams/${teamId}/exposed-consumptions?from=${from}&to=${to}`);

export const getTeamBillings = (
  teamId: string,
  from: number,
  to: number
): Promise<Array<IConsumption> | ResponseError> =>
  customFetch(`/api/teams/${teamId}/billings?from=${from}&to=${to}`);

export const getTeamBillingStates = (
  teamId: string
): PromiseWithError<Array<ISubscriptionBillingState>> =>
  customFetch(`/api/teams/${teamId}/billing/subscriptions`);

/*export const getTeamIncome = (teamId: any, from: any, to: any) =>
  customFetch(`/api/teams/${teamId}/income?from=${from}&to=${to}`);
  UNUSED FROM NOW BUT DON'T KNOW IF I HAVE TO REMOVE IT :)
  */

export const getApiCategories = () => customFetch('/api/categories');

export const getAsset = (teamId: any, assetId: any) =>
  customFetch(`/api/teams/${teamId}/assets/${assetId}`, {
    credentials: 'include',
    headers: {},
  });

export const deleteAsset = (teamId: any, assetId: any) =>
  customFetch(`/api/teams/${teamId}/assets/${assetId}`, {
    method: 'DELETE',
  });

export const listAssets = (teamId: string): Promise<Array<IAsset> | ResponseError> =>
  customFetch(`/api/teams/${teamId}/assets`);

export const storeAsset = (
  teamId: any,
  filename: any,
  title: any,
  desc: any,
  contentType: any,
  formData: any
) =>
  customFetch(`/api/teams/${teamId}/assets?filename=${filename}&title=${title}&desc=${desc}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': contentType,
      'Asset-Content-Type': contentType,
      //'X-Thumbnail': thumbnail
    },
    body: formData,
  });

export const updateAsset = (teamId: any, assetId: any, contentType: any, formData: any) =>
  customFetch(`/api/teams/${teamId}/assets/${assetId}/_replace`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: contentType,
      'Content-Type': contentType,
    },
    body: formData,
  });

export const getTenantAsset = (assetId: any) =>
  customFetch(`/tenant-assets/${assetId}`, {
    credentials: 'include',
    headers: {},
  });

export const deleteTenantAsset = (assetId: any) =>
  customFetch(`/tenant-assets/${assetId}`, {
    method: 'DELETE',
  });

export const updateTenantAsset = (assetId: any, contentType: any, formData: any) =>
  customFetch(`/tenant-assets/${assetId}/_replace`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: contentType,
      'Content-Type': contentType,
    },
    body: formData,
  });

export const listTenantAssets = (teamId?: string): Promise<Array<IAsset> | ResponseError> => {
  if (teamId) {
    return customFetch(`/tenant-assets?teamId=${teamId}`, {
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    });
  } else {
    return customFetch('/tenant-assets', {
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    });
  }
};

export const storeTenantAsset = (
  filename: any,
  title: any,
  desc: any,
  contentType: any,
  formData: any
) =>
  customFetch(`/tenant-assets?filename=${filename}&title=${title}&desc=${desc}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': contentType,
      'Asset-Content-Type': contentType,
      //'X-Thumbnail': thumbnail
    },
    body: formData,
  });

export const storeUserAvatar = (filename: string, contentType: string, file: File) =>
  customFetch(`/user-avatar?filename=${filename}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': contentType,
      'Asset-Content-Type': contentType,
    },
    body: file,
  });

export const uploadExportFile = (file: any) =>
  customFetch('/api/state/import', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/x-ndjson',
    },
    body: file,
  });

export const updateSubscription = (
  team: ITeamSimple,
  subscription: ISafeSubscription | any
): PromiseWithError<ISafeSubscription> =>
  customFetch(`/api/teams/${team._id}/subscriptions/${subscription._id}`, {
    method: 'PUT',
    body: JSON.stringify(subscription),
  });

export const storeThumbnail = (id: any, formData: any) =>
  customFetch(`/asset-thumbnails/${id}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'image/png',
      'Asset-Content-Type': 'image/png',
    },
    body: formData,
  });

//todo: add api or plan in body
export const createTestingApiKey = (
  teamId: string,
  body: ITestingConfig
): PromiseWithError<IOtoroshiApiKey> =>
  customFetch(`/api/teams/${teamId}/testing/apikeys`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

//todo: add api or plan in body
export const updateTestingApiKey = (
  teamId: string,
  body: ITestingConfig
): PromiseWithError<IOtoroshiApiKey> =>
  customFetch(`/api/teams/${teamId}/testing/apikeys`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });

export const deleteTestingApiKey = (teamId: string, body: any): PromiseWithError<ResponseDone> =>
  customFetch(`/api/teams/${teamId}/testing/apikeys`, {
    method: 'DELETE',
    body: JSON.stringify(body),
  });

export const testingCall = (teamId: any, apiId: any, body: any) =>
  customFetch(`/api/teams/${teamId}/testing/${apiId}/call`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

export const getTranslations = (): Promise<ResponseError | { translations: Array<ITranslation> }> =>
  customFetch(`/api/translations/_all`);
export const getMailTranslations = (
  domain?: string
): Promise<ResponseError | { translations: Array<IMailingTranslation> }> =>
  customFetch(`/api/translations/_mail?domain=${domain || 'mail'}`);

export const getTranslationLanguages = (): Promise<ResponseError | string[]> =>
  customFetch('/api/translations/_languages');

export const saveTranslation = (translation: any) =>
  customFetch('/api/translations', {
    method: 'PUT',
    body: JSON.stringify({
      translation,
    }),
  });

export const deleteTranslation = (translation: any) =>
  customFetch('/api/translations', {
    method: 'DELETE',
    body: JSON.stringify({
      translation,
    }),
  });

export const resetTranslation = (translation: any) =>
  customFetch(`/api/translations/${translation._id}/_reset`, {
    method: 'POST',
    ...HEADERS,
  });

export const sendEmails = (
  subject: string,
  body: string,
  tenantId: string,
  teamId?: string,
  apiId?: string,
  language?: string
) =>
  customFetch(`/api/tenants/${tenantId}/_contact`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-contact-language': language,
    },
    body: JSON.stringify({
      subject,
      body,
      teamId,
      apiId,
    }),
  });

export const tenantAdmins = (tenantId: string): Promise<ResponseError | ITenantAdministration> =>
  customFetch(`/api/tenants/${tenantId}/admins`);

export const tenantSubscriptionsProcessTemplates = () =>
  customFetch(`/api/tenants/admins`, {
    method: 'GET'
    });

export const addableAdminsForTenant = (tenantId: any) =>
  customFetch(`/api/tenants/${tenantId}/addable-admins`);

export const addAdminsToTenant = (tenantId: any, adminIds: any) =>
  customFetch(`/api/tenants/${tenantId}/admins`, {
    method: 'POST',
    body: JSON.stringify(adminIds),
  });

export const removeAdminFromTenant = (tenantId: any, adminId: any) =>
  customFetch(`/api/tenants/${tenantId}/admins/${adminId}`, {
    method: 'DELETE',
  });

export const enableMaintenanceMode = () =>
  customFetch('/api/state/lock', {
    method: 'POST',
    ...HEADERS,
  });

export const disableMaintenanceMode = () =>
  customFetch('/api/state/unlock', {
    method: 'POST',
    ...HEADERS,
  });

export const checkConnection = (config: any, user?: any) =>
  customFetch('/api/auth/ldap/_check', {
    method: 'POST',
    body: user ? JSON.stringify({ config, user }) : JSON.stringify(config),
  });

function updateQueryStringParameter(uri, key, value) {
  const re = new RegExp('([?&])' + key + '=.*?(&|$)', 'i');
  const separator = uri.indexOf('?') !== -1 ? '&' : '?';
  if (uri.match(re)) {
    return uri.replace(re, '$1' + key + '=' + value + '$2');
  } else {
    return uri + separator + key + '=' + value;
  }
}

export const login = (
  username: string,
  password: string,
  action: string,
  redirect?: string | null
) => {
  const body = new URLSearchParams();
  body.append('username', username);
  body.append('password', password);

  const url = redirect ? updateQueryStringParameter(action, 'redirect', redirect) : action;

  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body,
  });
};

export const toggleStar = (apiId: string): Promise<ResponseDone | ResponseError> =>
  customFetch(`/api/apis/${apiId}/stars`, {
    method: 'PUT',
  });

export const searchLdapMember = (teamId: any, email: any) =>
  customFetch(`/api/teams/${teamId}/ldap/users/${email}`);

export const findUserByEmail = (teamId: any, email: any) =>
  customFetch(`/api/teams/${teamId}/users/_search`, {
    method: 'POST',
    body: JSON.stringify({
      attributes: {
        email,
      },
    }),
  });

export const createUserFromLDAP = (teamId: any, email: any) =>
  customFetch(`/api/teams/${teamId}/ldap/users`, {
    method: 'POST',
    body: JSON.stringify({
      email,
      teamId,
    }),
  });

export const getAPIPosts = (
  apiId: string,
  version: string,
  offset: number = 0,
  limit: number = -1
): PromiseWithError<IApiPostCursor> =>
  customFetch(`/api/apis/${apiId}/${version}/posts?offset=${offset}&limit=${limit}`);

export const getAllAPIPosts = (
  apiId: string,
  version: string
): Promise<ResponseError | { total: number; posts: Array<IApiPost> }> =>
  customFetch(`/api/apis/${apiId}/${version}/posts`);

export const publishNewPost = (apiId: string, teamId: string, post: IApiPost) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/posts`, {
    method: 'POST',
    body: JSON.stringify(post),
  });

export const removePost = (apiId: string, teamId: string, postId: string) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/posts/${postId}`, {
    method: 'DELETE',
  });

export const savePost = (apiId: any, teamId: any, postId: any, content: any) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/posts/${postId}`, {
    method: 'PUT',
    body: JSON.stringify(content),
  });

export const getDaikokuVersion = () => customFetch('/api/versions/_daikoku');

export const getAPIIssues = (apiId: string): PromiseWithError<Array<Issue>> =>
  customFetch(`/api/apis/${apiId}/issues`);

export const getAPIIssue = (apiId: string, issueId: string): PromiseWithError<Issue> =>
  customFetch(`/api/apis/${apiId}/issues/${issueId}`);

export const createNewIssue = (apiId: string, teamId: string, issue: Issue) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/issues`, {
    method: 'POST',
    body: JSON.stringify(issue),
  });

export const updateIssue = (apiId: any, teamId: any, issueId: any, issue: any) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/issues/${issueId}`, {
    method: 'PUT',
    body: JSON.stringify({
      ...issue,
      by: issue.by._id,
      comments: issue.comments.map((comment: any) => ({
        ...comment,
        by: comment.by._id,
      })),
    }),
  });

export const getQRCode = (): PromiseWithError<I2FAQrCode> => customFetch('/api/me/_2fa');

export const verify2faCode = (token: any, code: any) =>
  fetch(`/api/2fa?token=${token}&code=${code}`);

export const disable2FA = () =>
  customFetch('/api/me/_2fa', {
    method: 'DELETE',
  });

export const reset2faAccess = (backupCodes: any) =>
  customFetch('/api/2fa', {
    method: 'PUT',
    body: JSON.stringify({ backupCodes }),
  });

export const selfVerify2faCode = (code: string) => customFetch(`/api/me/_2fa/enable?code=${code}`);

export const validateInvitationToken = (
  token?: string | null
): PromiseWithError<{ team: string; notificationId: string; user: string }> =>
  customFetch('/api/me/invitation/_check', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });

export const declineMyTeamInvitation = (token: string): PromiseWithError<ResponseDone> =>
  customFetch(`/api/me/invitation?token=${token}`, { method: 'DELETE' });

export const createNewApiVersion = (apiId: string, teamId: string, version: string) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/versions`, {
    method: 'POST',
    body: JSON.stringify({ version }),
  });

export const deleteApiSubscription = (
  teamId: string,
  subscriptionId: string
): Promise<ResponseError | any> =>
  customFetch(`/api/teams/${teamId}/subscriptions/${subscriptionId}`, {
    method: 'DELETE',
  });

export const extendApiKey = (
  apiId: string,
  apiKeyId: string,
  teamId: string,
  planId: string,
  keyringCustomName?: string,
  motivation?: object
): Promise<SubscriptionReturn> =>
  customFetch(`/api/apis/${apiId}/plan/${planId}/team/${teamId}/${apiKeyId}/_extends`, {
    method: 'PUT',
    body: JSON.stringify({ motivation, keyringCustomName }),
  });

export const getAllTeamSubscriptions = (teamId: string): Promise<Array<ISubscriptionWithApiInfo>> =>
  customFetch(`/api/subscriptions/teams/${teamId}`);

export const getAllApiVersions = (teamId: string, apiId: string): Promise<Array<string>> =>
  fetch(`/api/teams/${teamId}/apis/${apiId}/versions`, {
    headers: HEADERS,
  })
    .then((r) => r.json())
    .then((r) => (!r.error ? r.sort((a: any, b: any) => (a < b ? 1 : -1)) : []));

export const getDefaultApiVersion = (apiId: string): Promise<{ defaultVersion: string }> =>
  customFetch(`/api/apis/${apiId}/default_version`);

export const getAllPlanOfApi = (
  teamId: string,
  apiId: string,
  version: string
): PromiseWithError<Array<IUsagePlan>> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/plans`);

export const getRootApi = (apiId: string): PromiseWithError<IApi> =>
  customFetch(`/api/apis/${apiId}/_root`);

export const importApiPages = (
  teamId: string,
  apiId: string,
  pages: Array<string>,
  version: string,
  linked?: boolean
): PromiseWithError<ResponseDone> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/pages`, {
    method: 'PUT',
    body: JSON.stringify({
      pages,
      linked,
    }),
  });

export const importPlanPages = (
  teamId: string,
  apiId: string,
  pages: Array<string>,
  version: string,
  planId: string,
  linked?: boolean
): PromiseWithError<ResponseDone> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/plan/${planId}/pages`, {
    method: 'PUT',
    body: JSON.stringify({
      pages,
      linked,
    }),
  });

export const getAllApiDocumentation = (
  teamId: string,
  apiId: string,
  version: string
): PromiseWithError<Array<IImportingDocumentation>> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/pages/_versions`);

export const getAllPlansDocumentation = (
  teamId: string,
  apiId: string,
  version: string
): PromiseWithError<Array<IImportingDocumentation>> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/pages/_plans`);

export const getMyTeamsStatusAccess = (
  teamId: string,
  apiId: string,
  version: string
): PromiseWithError<IApiExtended> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/access`);

export const getCmsPage = (id: string, fields: any) =>
  fetch(`/cms/pages/${id}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
  }).then((r) => r.text());

export const getCmsPageByPath = (path: string): PromiseWithError<string> =>
  fetch(`/cms/pages?path=${encodeURIComponent(path)}`, {
    method: 'GET',
  }).then((r) => (r.ok ? r.text() : r.json()));

export const createCmsPage = (id: any, cmsPage: any) =>
  customFetch('/api/cms/pages', {
    method: 'POST',
    body: JSON.stringify({
      ...cmsPage,
      id,
      path: cmsPage.isBlockPage ? undefined : cmsPage.path,
    }),
  });

export const createCmsPageWithName = (name: string) =>
  customFetch(`/api/cms/pages/${name}`, { method: 'POST' });

export const removeCmsPage = (id: any) =>
  customFetch(`/api/cms/pages/${id}`, {
    method: 'DELETE',
  });

export const getAllAvailableEnvs = (teamId: string, apiId: string, version: string) => {
  return customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/available_envs`, {
    method: 'GET',
  }).then((r) => (r.ok ? r.json() : r));
};

const keyringDemandFields = `
  _id state date keyringCustomName
  from { name }
  api { _id _humanReadableId name currentVersion team { _humanReadableId } }
  plan { _id customName }
  steps { id state step { name } }
`;

export const graphql = {
  getApiKeyringEntries: `
    query getApiKeyringEntries($apiId: String!, $teamId: String!, $filter: String, $keyringId: String, $limit: Int!, $offset: Int!, $creationLabel: String!, $unavailablePlanLabel: String!) {
      apiKeyringEntries(id: $apiId, teamId: $teamId, filter: $filter, keyringId: $keyringId, limit: $limit, offset: $offset, creationLabel: $creationLabel, unavailablePlanLabel: $unavailablePlanLabel) {
        entries {
          _id pendingCount
          demand { ${keyringDemandFields} }
          keyring {
            _id customName enabled integrationToken bearerToken
            apiKey { clientId clientSecret clientName }
            team { name }
            rotation { enabled rotationEvery gracePeriod pendingRotation }
            subscriptionsCount isRotationLocked environments
            subscriptions { state }
          }
        }
        total totalFiltered keyringsCount creationsCount
      }
    }
  `,
  getApiKeyringRows: `
    query getApiKeyringRows($entryId: String!, $apiId: String!, $teamId: String!, $filterTable: JsArray, $sortingTable: JsArray, $limit: Int!, $offset: Int!) {
      apiKeyringRows(id: $entryId, apiId: $apiId, teamId: $teamId, filterTable: $filterTable, sortingTable: $sortingTable, limit: $limit, offset: $offset) {
        rows {
          _id
          demand { ${keyringDemandFields} }
          subscription {
            _id customName adminCustomName enabled state createdAt validUntil tags lastUsage
            plan { _id customName paymentSettings { thirdPartyPaymentSettingsId } }
            api { _id _humanReadableId name currentVersion team { _humanReadableId } }
          }
        }
        total
      }
    }
  `,
  getCmsPageByName: `
    query CmsPage($name: String, $path: String) {
      page(name: $name, path: $path) {
        id
        name
        path
        body
        exact
        visible
        authenticated
        metadata
        contentType
        tags
        lastPublishedDate
      }
    }
  `,
  myTeams: `
    query MyTeams {
      myTeams {
        name
        _humanReadableId
        _id
        type
        apiKeyVisibility
        apisCreationPermission
        verified
        users {
          user {
            userId: id
          }
          teamPermission
        }
      }
    }
  `,
  apisByIds: `
      query filteredApis ($ids: [String!]) {
        apis (ids: $ids) {
          _id
          _humanReadableId
          currentVersion
          name
          team {
            name
            _humanReadableId
          }
          apis {
            _id
            _humanReadableId
            name
          }
        }
      }
    `,
  apisByIdsWithPlans: `
      query filteredApis ($ids: [String!]) {
        apis (ids: $ids) {
          _id
          _humanReadableId
          currentVersion
          name
          possibleUsagePlans {
            _id
            customName
            otoroshiTarget {
              otoroshiSettings
              apikeyCustomization {
                readOnly
              }
            }
            aggregationApiKeysSecurity
            paymentSettings {
              thirdPartyPaymentSettingsId
            }
          }
        }
      }
    `,
  apiByIdsWithPlans: `
      query filteredApi ($id: String!) {
        api (id: $id) {
          _id
          _humanReadableId
          lastUpdate
          state
          currentVersion
          name
          smallDescription
          description
          tags
          categories
          visibility
          stars
          team {
            _id
            _humanReadableId
            name
          }
          defaultUsagePlan {
            _id
          }
          possibleUsagePlans {
            _id
            customName
            customDescription
            visibility
            maxPerSecond
            maxPerDay
            maxPerMonth
            subscriptionProcess {
              name
                ... on TeamAdmin {
                  team
                  schema
                }
            }
            allowMultipleKeys
            otoroshiTarget {
              otoroshiSettings
              authorizedEntities {
                groups
                services
                routes
              }
            }
            aggregationApiKeysSecurity
          }
          apis {
            api {
              _id
              _humanReadableId
              name
              smallDescription
              tags
              categories
              currentVersion
              swagger { content }
              testing { enabled }
              posts { _id }
              issues { _id }
              team {
                _id
                _humanReadableId
                name
              }
            }
            authorizations {
              team
              authorized
              pending
            }
          }
          authorizedTeams {
            _id
            name
          }
        }
      }
    `,

  plansByApi: `
    query plansByApiFront ($filterTable: JsArray, $sortingTable: JsArray, $limit: Int, $offset: Int, $apiId: String!) {
      plansByApi (filterTable: $filterTable, sortingTable: $sortingTable, limit: $limit, offset: $offset, apiId : $apiId) {
        plans {
          _id
          _tenant
          aggregationApiKeysSecurity
          allowMultipleKeys
          authorizedTeams {
            _id
            name
          }
          autoRotation
          costPerMonth
          costPerRequest
          currency {
            code
          }
          customDescription
          customName
          effectiveSubscriptionProcess {
            name
              ... on Form {
                id
                title
                schema
                formatter
                type
                formKeysToMetadata
                info
              }
              ... on Email {
                id
                title
                emails
                type
              }
              ... on TeamAdmin {
                id
                title
                team
                type
              }
              ... on Payment {
                id
                title
                thirdPartyPaymentSettingsId
                type
              }
              ... on HttpRequest {
                id
                title
                url
                headers
                type
              }
            }
          integrationProcess
          maxPerDay
          maxPerMonth
          includedRequestsPerMonth
          maxPerSecond
          metadata
          otoroshiTarget {
            otoroshiSettings
            authorizedEntities {
              services
              groups
              routes
            }
            apikeyCustomization {
              tags
              metadata
              readOnly
              clientIdOnly
              constrainedServicesOnly
              customMetadata {
                key
                possibleValues
              }
              restrictions {
                enabled
                allowLast
                forbidden {
                  method
                  path
                  authorizedEntity {
                    kind
                    id
                  }
                }
                notFound {
                  method
                  path
                  authorizedEntity {
                    kind
                    id
                  }
                }
                allowed {
                  method
                  path
                  authorizedEntity {
                    kind
                    id
                  }
                }
              }
            }
          }
          paymentSettings {
            thirdPartyPaymentSettingsId
            ... on Stripe {
              thirdPartyPaymentSettingsId
              productId
              priceIds {
                basePriceId
                additionalPriceId
              }
            }
          }
          subscriptionProcess {
            name
            ... on Form {
              id
              title
              schema
              formatter
              type
              formKeysToMetadata
            }
            ... on Email {
              id
              title
              emails
              type
            }
            ... on TeamAdmin {
              id
              title
              team
              type
            }
            ... on Payment {
              id
              title
              thirdPartyPaymentSettingsId
              type
            }
            ... on HttpRequest {
              id
              title
              url
              headers
              type
            }
          }
          subscriptionProcessTemplateId
          subscriptionProcessChecksum
          subscriptionBatchProcessChecksum
          visibility
        }
        total
        totalFiltered
      }
    }
  `,

  myVisibleApis: `
    query AllVisibleApis ($filterTable: JsArray, $sortingTable: JsArray, $limit: Int, $offset: Int, $groupId: String) {
      visibleApis (filterTable: $filterTable, sortingTable: $sortingTable, limit: $limit, offset: $offset, groupId: $groupId) {
        apis {
          api {
            name
            _humanReadableId
            _id
            tags
            categories
            stars
            state
            parent {
              _id
              currentVersion
            }
            smallDescription
            isDefault
            visibility
            possibleUsagePlans {
              _id
              customName
              currency {
                code
              }
              visibility
            }
            currentVersion
            team {
              _id
              _humanReadableId
              tenant {
                id
                name
              }
              type
              name
              description
              avatar
              contact
              apiKeyVisibility
              apisCreationPermission
              verified
              users {
                user {
                  userId: id
                  name
                  email
                }
                teamPermission
              }
            }
            apis {
              _id
              _humanReadableId
              name
            }
          }
          authorizations {
            team
            authorized
            pending
          }
          subscriptionDemands {
            _id
            team {
              _id
              _humanReadableId
              name
            }
            api {
              _id
              _humanReadableId
              name
            }
          }
          subscriptionCount,
          expireCount
        }
        producers {
          team {
            _id
            name
          }
          total
        }
        tags {
          value
          total
        }
        categories {
          value
          total
        }
        total
        totalFiltered
      }
    }`,
  getAllTags: `
    query getAllTags ($research: String, $groupId: String, $selectedTeam: String, $selectedTag: String, $selectedCategory: String, $filter: String, $limit: Int, $offset: Int){
      allTags (research: $research, groupId: $groupId, selectedTeam: $selectedTeam, selectedTag: $selectedTag, selectedCategory: $selectedCategory, filter: $filter, limit: $limit, offset: $offset)
    }`,
  getAllCategories: `
    query getAllCategories ($research: String, $groupId: String, $selectedTeam: String, $selectedTag: String, $selectedCategory: String, $filter: String, $limit: Int, $offset: Int){
      allCategories (research: $research, groupId: $groupId, selectedTeam: $selectedTeam, selectedTag: $selectedTag, selectedCategory: $selectedCategory, filter: $filter, limit: $limit, offset: $offset)
    }`,
  getAllTeams: `
  query getAllteams ($research: String, $limit: Int, $offset: Int) {
    teamsPagination (research: $research, limit: $limit, offset: $offset){
      teams {
        _id
        _humanReadableId
        tenant {
          id
        }
        name
        type
        avatar
        description
        contact
        users {
          user {
            userId: id
          }
          teamPermission
        }
        apiKeyVisibility
        apisCreationPermission
        verified
        metadata
        authorizedOtoroshiEntities {
          otoroshiSettingsId
          authorizedEntities {
            routes
            groups
            services
          }
        }
      }
      total
    }
  }`,
  getTeamIncome: `
  query getTeamIncome ($teamId: String!, $from: Long, $to: Long) {
    teamIncomes (teamId: $teamId, from: $from, to: $to) {
      _id
      api {
        _id
        name
      }
      plan {
        _id
        customName
      }
      team {
        _id
        name
      }
      billing {
        hits
        total
      }
      from
      to
    }
  }`,
  getApiConsumptions: `
  query getApiConsumptions ($apiId: String!, $teamId: String!, $from: Long, $to: Long, $planId: String) {
    apiConsumptions (id: $apiId, teamId: $teamId, from: $from, to: $to, planIdOpt: $planId) {
      _id
      clientId
      tenant {
        id
      }
      team {
        _id
        name
      }
      api {
        _id
      }
      plan {
        _id
        customName
      }
      globalInformations {
        hits
        dataIn
        dataOut
        avgDuration
        avgOverhead
      }
      billing {
        hits
        total
      }
      from
      to
    }
  }`,
  getApiSubscriptions: `
    query getApiSubscriptions ($apiId: String!, $teamId: String!, $version: String!, $filterTable: JsArray, $sortingTable: JsArray, $limit: Int!, $offset: Int!) {
      apiApiSubscriptions (id: $apiId, teamId: $teamId, version: $version, filterTable: $filterTable, sortingTable: $sortingTable,  limit: $limit, offset: $offset) {
        subscriptions {
          _id
          lastUsage
          plan {
            _id
            customName
          }
          team {
            _id
            name
            type
          }
          createdAt
          validUntil
          api {
            _id
            name
          }
          customName
          enabled
          state
          blockedBy
          tags
          metadata
          customMetadata
          customMaxPerSecond
          customMaxPerDay
          customMaxPerMonth
          customReadOnly
          adminCustomName
          keyring {
            _id
            customName
            apiKey {
              clientName
            }
          }
        }
        total
      }
    }
    `,
  getKeyringSubscriptions: `
    query getKeyringSubscriptions ($keyringId: String!, $teamId: String!, $filterTable: JsArray, $sortingTable: JsArray, $limit: Int!, $offset: Int!) {
      keyringSubscriptions (id: $keyringId, teamId: $teamId, filterTable: $filterTable, sortingTable: $sortingTable,  limit: $limit, offset: $offset) {
        subscriptions {
          _id
          lastUsage
          plan {
            _id
            customName
            costPerMonth
          }
          team {
            _id
            name
            type
          }
          createdAt
          validUntil
          api {
            _id
            name
          }
          customName
          enabled
          state
          tags
          metadata
          customMetadata
          customMaxPerSecond
          customMaxPerDay
          customMaxPerMonth
          customReadOnly
          adminCustomName
          keyring {
            _id
            customName
            apiKey {
              clientName
            }
          }
        }
        total
      }
    }
    `,
  getApiKeyrings: `
    query getApiKeyrings ($apiId: String!, $teamId: String!,$filter: String, $limit: Int!, $offset: Int!) {
      keyrings (id: $apiId, teamId: $teamId, filter: $filter, limit: $limit, offset: $offset) {
        keyringsWithSubCountAndRotation {
          _id
          customName
          enabled
          integrationToken
          bearerToken
          apiKey {
            clientId
            clientSecret
            clientName
          }
          team {
            name
          }
          rotation {
            enabled
            rotationEvery
            gracePeriod
            pendingRotation
          }
          subscriptionsCount
          isRotationLocked
          environments
        }
        totalFiltered
        total
      }
    }
    `,
  getApiSubscriptionsTotal: `
    query getApiSubscriptionsTotal ($apiId: String!, $teamId: String!, $version: String!, $filterTable: JsArray, $sortingTable: JsArray, $limit: Int!, $offset: Int!) {
      apiApiSubscriptions (id: $apiId, teamId: $teamId, version: $version, filterTable: $filterTable, sortingTable: $sortingTable,  limit: $limit, offset: $offset) {
        total
      }
    }
    `,
  getMyNotifications: `
    query getMyNotifications ($limit : Int, $offset: Int, $filterTable: JsArray) {
      myNotifications (limit: $limit, offset: $offset, filterTable: $filterTable) {
        notifications {
          _id
          tenant {
            id
          }
          team {
            _id
            name
          }
          sender {
            id
            name
          }
          action {
            ... on ApiDepreciationWarning {
              __typename
              api {
                _id
                name
                currentVersion
              }
            }
            ... on ApiBlockingWarning {
              __typename
              api {
                _id
                name
                currentVersion
              }
            }
            ... on ApiAccess {
              __typename
              api {
                _id
                name
              }
              team {
                _id
                name
              }
            }
            ... on TeamInvitation {
            __typename
              team {
                _id
                name
              }
              user {
                id
                name
              }
            }
            ... on NewSubscription {
            __typename
              api {
                _id
                name
                currentVersion
              }
              team {
                _id
                name
                type
              }
              plan {
                _id
                customName
              }
            }
            ... on ApiSubscription {
            __typename
              api {
                _id
                name
                currentVersion
              }
              team {
                _id
                name
                type
              }
              plan {
                _id
                customName
              }
              keyring {
                _id
                customName
                apiKey {
                  clientName
                  clientId
                  clientSecret
                }
              }
              motivation
              demand {
                _id
                motivation
              }
            }
            ... on ApiSubscriptionBatch {
              __typename
              api {
                _id
                _humanReadableId
                name
                currentVersion
              }
              team {
                _id
                name
              }
              phase
              motivation
              items {
                item
                demand
                step
                plan {
                  _id
                  customName
                }
              }
            }
            ... on NewCommentOnIssue {
            __typename
              linkTo
              apiName
            }
            ... on NewCommentOnIssueV2 {
            __typename
              api {
                _id
                _humanReadableId
                name
                currentVersion
                team {
                  _humanReadableId
                  name
                }
              }
              issue {
                _id
              }
            }
            ... on NewPostPublished {
            __typename
              apiName
              team {
                name
              }
            }
            ... on NewPostPublishedV2 {
            __typename
              api {
                _id
                _humanReadableId
                name
                currentVersion
                team {
                  _humanReadableId
                }
              }
              post {
                _id
              }
            }
            ... on ApiKeyRefresh {
            __typename
              subscriptionName
              apiName
              planName
            }
            ... on ApiKeyRefreshV2 {
            __typename
              keyring {
                _id
                customName
                apiKey {
                  clientName
                  clientId
                  clientSecret
                }
                integrationToken
                bearerToken
                rotation {
                  enabled
                  rotationEvery
                  gracePeriod
                  pendingRotation
                }
                subscriptions {
                  _id
                  api {
                    _humanReadableId
                    currentVersion
                  }
                  team {
                    _humanReadableId
                  }
                }
              }
              message
            }
            ... on ApiKeyDeletionInformation {
            __typename
              apiName
              clientId
            }
            ... on ApiKeyDeletionInformationV2 {
            __typename
              clientId
              api {
                _id
                _humanReadableId
                name
                team {
                  _id
                  _humanReadableId
                  name
                }
              }
            }
            ... on ApiSubscriptionExpired {
            __typename
              clientId
              api {
                _id
                _humanReadableId
                name
                team {
                  _id
                  _humanReadableId
                  name
                }
              }
            }
            ... on TransferApiOwnership {
            __typename
              api {
                _id
                name
              }
              team {
                _id
                name
              }
            }
            ... on ApiSubscriptionAccept {
            __typename
              team {
                _id
                _humanReadableId
                name
              }
              api {
                _id
                _humanReadableId
                name
                currentVersion
              }
              plan {
                _id
                customName
              }
            }
            ... on ApiSubscriptionReject {
            __typename
              team {
                _id
                name
              }
              api {
                _id
                name
                currentVersion
              }
              plan {
                _id
                customName
              }
              message
            }
            ... on OtoroshiSyncSubscriptionError {
            __typename
              message
            }
            ... on OtoroshiSyncApiError {
            __typename
              message,
              api {
                _id,
                name
              }
            }
            ... on ApiKeyRotationInProgress {
            __typename
              clientId
              apiName
              planName
            }
            ... on ApiKeyRotationInProgressV2 {
            __typename
              subscription {
                _id
                plan {
                  _id
                  customName
                }
                createdAt
                validUntil
                by {
                  id
                  name
                  email
                }
                customName
                adminCustomName
                enabled
                keyring {
                  apiKey {
                    clientName
                    clientId
                    clientSecret
                  }
                  rotation {
                    enabled
                    rotationEvery
                    gracePeriod
                    pendingRotation
                  }
                  integrationToken
                }
              }
              api {
                _humanReadableId
                name
              }
              plan {
                _id
                customName
              }
            }
            ... on ApiKeyRotationEnded {
            __typename
              clientId
              apiName
              planName
            }
            ... on ApiKeyRotationEndedV2 {
            __typename
              subscription {
                _id
                plan {
                  _id
                  customName
                }
                createdAt
                validUntil
                by {
                  id
                  name
                  email
                }
                customName
                adminCustomName
                enabled
                keyring {
                  apiKey {
                    clientName
                    clientId
                    clientSecret
                  }
                  rotation {
                    enabled
                    rotationEvery
                    gracePeriod
                    pendingRotation
                  }
                  integrationToken
                }
              }
              api {
                _humanReadableId
                name
              }
              plan {
                _id
                customName
              }
            }
            ... on NewIssueOpen {
            __typename
              linkTo
              apiName
            }
            ... on NewIssueOpenV2 {
            __typename
              api {
                _id
                _humanReadableId
                name
                currentVersion
                team {
                  _humanReadableId
                  name
                }
              }
              issue {
                _id
              }
            }
            ... on CheckoutForSubscription {
            __typename
              demand {
                _id
                team {
                  _id
                  _humanReadableId
                  name
                }
              }
              plan {
                _id
                customName
              }
              api {
                _id
                name
                currentVersion
              }
            }
            ... on AccountCreationAttempt {
            __typename
              demand {
                _id
                email
                name
                value
                steps {
                  step {
                    ... on Form {
                      __typename
                      formatter
                      type
                    }
                    ... on Email {
                      __typename
                      type
                    }
                    ... on TeamAdmin {
                      __typename
                      type
                    }
                    ... on Payment {
                      __typename
                      type
                    }
                    ... on HttpRequest {
                      __typename
                      type
                    }
                  }
                }
              }
              motivation
            }
            ... on TeamCreationAttempt {
            __typename
              demand {
                _id
                email
                name
                avatar
                metadata
                creationSecurity
                authorizedOtoroshiEntities {
                  otoroshiSettingsId
                  authorizedEntities {
                    groups
                    services
                    routes
                  }
                }
                value
                steps {
                  step {
                    ... on Form {
                      __typename
                      formatter
                      type
                    }
                    ... on Email {
                      __typename
                      type
                    }
                    ... on TeamAdmin {
                      __typename
                      type
                    }
                    ... on Payment {
                      __typename
                      type
                    }
                    ... on HttpRequest {
                      __typename
                      type
                    }
                  }
                }
              }
            }
            ... on SubscriptionPriceChangeScheduled {
            __typename
              api {
                _id
                _humanReadableId
                name
                currentVersion
                team {
                  _humanReadableId
                }
              }
              plan {
                _id
                customName
              }
              costPerMonth
              costPerRequest
              currency {
                code
              }
              effectiveAt
            }
            ... on SubscriptionCancellationScheduled {
            __typename
              api {
                _id
                _humanReadableId
                name
                currentVersion
              }
              plan {
                _id
                customName
              }
              effectiveAt
            }
            ... on SubscriptionBlockedByOwner {
              __typename
              api {
                _id
                _humanReadableId
                name
                currentVersion
                team {
                  _humanReadableId
                }
              }
              plan {
                _id
                customName
              }
              reason
            }
            ... on SubscriptionUnblockedByOwner {
              __typename
              api {
                _id
                _humanReadableId
                name
                currentVersion
                team {
                  _humanReadableId
                }
              }
              plan {
                _id
                customName
              }
            }
          }
          date
          notificationType {
            value
          }
          status {
            ... on NotificationStatusAccepted {
            __typename
              date
              status
            }
            ... on NotificationStatusRejected {
            __typename
              date
              status
            }
            ... on NotificationStatusPending {
            __typename
              status
            }

          }

        }
        total,
        totalFiltered,
        totalByTeams,
        totalByTypes,
        totalByApis,
        totalByNotificationTypes,
        totalSelectable
      }
    }
    `,
  getApisWithSubscription: `
    query AccessibleApis ($teamId: String!, $research: String, $apiSubOnly: Boolean, $limit: Int, $offset: Int) {
      accessibleApis (teamId: $teamId, research: $research, apiSubOnly: $apiSubOnly , limit: $limit, offset: $offset) {
        apis {
          api {
            name
            _humanReadableId
            _id
            isDefault
            visibility
            parent {
              _id
              currentVersion
            }
            possibleUsagePlans {
              _id
              customName
              customDescription
              otoroshiTarget {
                otoroshiSettings
                authorizedEntities {
                  services
                  groups
                  routes
                }
              }
              currency {
                code
              }
              subscriptionProcess {
                name
                ... on Form {
                  schema
                }
                ... on TeamAdmin {
                  team
                }
              }
              allowMultipleKeys
              aggregationApiKeysSecurity
             }
            currentVersion
            team {
              _id
              _humanReadableId
              name
            }
            apis {
              api {
                _id
              }
            }
          }
          subscriptionsWithPlan {
            planId
            isPending
            subscriptionsCount
          }
        }
        total
      }

    }`,
  getCmsPage: (id: string) => `
    query GetCmsPage {
        cmsPage(id: "${id}") {
            name
            path
            body
            exact
            visible
            authenticated
            metadata
            contentType
            tags
            lastPublishedDate
        }
    }
  `,
  getCmsPageHistory: (id: string) => `
  query GetCmsPage {
      cmsPage(id: "${id}") {
          name
          history {
            id
            date
            user {
              name
            }
          }
      }
  }
`,
  cmsPages: `
    query CmsPages {
      pages {
        id
        name
        path
        contentType
        lastPublishedDate
        metadata
      }
    }
  `,
  getAuditTrail: `
  query getAuditTrail ($from: Long!, $to: Long!, $filterTable: JsArray, $sortingTable: JsArray, $limit: Int!, $offset: Int!) {
    auditTrail (from: $from, to: $to, filterTable: $filterTable, sortingTable: $sortingTable, limit: $limit, offset: $offset) {
      events {
        event_id
        event_type
        event_timestamp
        url
        verb
        authorized
        tenant {
          _id
          name
        }
        message
        user {
          _id
          name
        }
        impersonator {
          _id
          name
        }
      }
      total
    }
  }
`,
};

export const getDiffOfCmsPage = (id: any, diffId: any, showDiffs: any) =>
  customFetch(`/api/cms/pages/${id}/diffs/${diffId}?showDiffs=${showDiffs}`);

export const restoreCmsDiff = (id: any, diffId: any) =>
  customFetch(`/api/cms/pages/${id}/diffs/${diffId}`, {
    method: 'POST',
  });

export const uploadZip = (file: any) => {
  const formData = new FormData();
  formData.append('file', file);

  return fetch('/api/cms/import', {
    method: 'POST',
    credentials: 'include',
    body: formData,
  });
};

export const transferApiOwnership = (newTeamName: any, teamId: any, apiId: any) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/_transfer`, {
    method: 'POST',
    body: JSON.stringify({ team: newTeamName }),
  });

export const setupPayment = (
  teamId: string,
  apiId: string,
  version: string,
  plan: IUsagePlan
): PromiseWithError<IUsagePlan> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/plan/${plan._id}/_payment`, {
    method: 'PUT',
    body: JSON.stringify(plan),
  });

export const createPlan = (
  teamId: string,
  apiId: string,
  version: string,
  plan: IUsagePlan
): PromiseWithError<IUsagePlan> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/plan`, {
    method: 'POST',
    body: JSON.stringify(plan),
  });

export const updatePlan = (
  teamId: string,
  apiId: string,
  version: string,
  plan: IUsagePlan
): PromiseWithError<IUsagePlan> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/plan/${plan._id}`, {
    method: 'PUT',
    body: JSON.stringify(plan),
  });

export const updatePlanFields = (
  teamId: string,
  apiId: string,
  version: string,
  planId: string,
  changes: Partial<Pick<IUsagePlan, 'swagger' | 'testing' | 'documentation'>>
): PromiseWithError<IUsagePlan> =>
  planOfApi(teamId, apiId, version, planId).then((plan) =>
    isError(plan) ? plan : updatePlan(teamId, apiId, version, { ...plan, ...changes })
  );

export const updateVisiblePlan = (
  teamId: string,
  apiId: string,
  version: string,
  original: IAccessScopedUsagePlan,
  modified: IAccessScopedUsagePlan
): PromiseWithError<IUsagePlan> =>
  updatePlanFields(teamId, apiId, version, modified._id, {
    ...(!isEqual(modified.swagger, original.swagger) && { swagger: modified.swagger }),
    ...(!isEqual(modified.testing, original.testing) && { testing: modified.testing }),
  });

export const deletePlan = (
  teamId: string,
  apiId: string,
  version: string,
  plan: IUsagePlan
): PromiseWithError<IApi> =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/${version}/plan/${plan._id}`, {
    method: 'DELETE',
  });

export const rerunProcess = (teamId: string, demandId: string) =>
  customFetch(`/api/subscription/team/${teamId}/demands/${demandId}/_run`);

export const cancelProcess = (teamId: string, demandId: string) =>
  customFetch(`/api/subscription/team/${teamId}/demands/${demandId}/_cancel`, {
    method: 'DELETE',
  });

export const fetchInvoices = (teamId: string, apiId: string, planId: string, callback: string) =>
  customFetch(`/api/teams/${teamId}/apis/${apiId}/plan/${planId}/invoices?callback=${callback}`);

export type ILastUsage = {
  clientName: string;
  date: number;
  subscription: string;
};
export const getSubscriptionsLastUsages = (
  teamId: string,
  subscriptions: Array<string>
): PromiseWithError<Array<ILastUsage>> =>
  customFetch(`/api/teams/${teamId}/subscriptions/_lastUsage`, {
    method: 'POST',
    body: JSON.stringify({ subscriptions }),
  });

export const getSubscriptionTransferLink = (
  teamId: string,
  subscriptionId: string
): PromiseWithError<{ link: string }> =>
  customFetch(`/api/teams/${teamId}/subscriptions/${subscriptionId}/_transfer`);

export const checkTransferlink = (
  token: string
): PromiseWithError<{ subscription: ISubscription; api: IApi; plan: IUsagePlan }> =>
  customFetch(`/api/me/subscription/_retrieve?token=${token}`);

export const retrieveSubscription = (
  token: string,
  teamId: string,
  subscription: string
): PromiseWithError<ResponseDone> =>
  customFetch(`/api/teams/${teamId}/subscriptions/${subscription}/_retrieve`, {
    method: 'PUT',
    body: JSON.stringify({ token }),
  });

export const testMailConnection = (
  tenantId: string,
  mailerType: string,
  mailerConfiguration: object
): PromiseWithError<ResponseDone> => {
  return customFetch(`/api/tenants/${tenantId}/mailers/_test-connection`, {
    method: 'POST',
    body: JSON.stringify({ ...mailerConfiguration, type: mailerType }),
  });
};

export const testBucketConfiguration = (
  tenantId: string,
  bucketSettings: IBucketSettings
): PromiseWithError<IBucketTestResult> =>
  customFetch(`/api/tenants/${tenantId}/bucket/_test`, {
    method: 'POST',
    body: JSON.stringify(bucketSettings),
  });

export const testAuthProviderConfiguration = (
  authProvider: 'ldap' | 'oauth',
  config: object
): PromiseWithError<{ works: boolean }> => {
  return customFetch(`/api/auth/${authProvider}/_check`, {
    method: 'POST',
    body: JSON.stringify(config),
  });
};
export const fetchOAuthConfiguration = (
  url: string,
  clientId?: string,
  clientSecret?: string
): PromiseWithError<OAuthSettings> => {
  return customFetch(`/api/auth/oauth/_fetch-configuration`, {
    method: 'POST',
    body: JSON.stringify({ url, clientId, clientSecret }),
  });
};

export const getRemoteCatalogs = (tenantId: string): PromiseWithError<Array<IRemoteCatalog>> =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs`);
export const getRemoteCatalogSettings = (
  tenantId: string
): PromiseWithError<IRemoteCatalogSettings> =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/_settings`);
export const createRemoteCatalog = (
  tenantId: string,
  catalog: Partial<IRemoteCatalog>
): PromiseWithError<IRemoteCatalog> =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs`, {
    method: 'POST',
    body: JSON.stringify(catalog),
  });
export const updateRemoteCatalog = (
  tenantId: string,
  catalog: IRemoteCatalog
): PromiseWithError<IRemoteCatalog> =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/${catalog._id}`, {
    method: 'PUT',
    body: JSON.stringify(catalog),
  });
export const regenerateRemoteCatalogToken = (
  tenantId: string,
  catalogId: string
): PromiseWithError<IRemoteCatalog> =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/${catalogId}/_regenerate-token`, {
    method: 'POST',
  });
export const deleteRemoteCatalog = (tenantId: string, catalogId: string) =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/${catalogId}`, {
    method: 'DELETE',
  });
export const getRemoteCatalogHistory = (tenantId: string, catalogId: string) =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/${catalogId}/history`);
export const getRemoteCatalogEntities = (tenantId: string, catalogId: string) =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/${catalogId}/entities`);
export const deployRemoteCatalog = (tenantId: string, catalogId: string) =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/${catalogId}/_deploy`, { method: 'POST' });
export const testRemoteCatalog = (tenantId: string, catalogId: string) =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/${catalogId}/_test`, { method: 'POST' });
export const undeployRemoteCatalog = (tenantId: string, catalogId: string) =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/${catalogId}/_undeploy`, {
    method: 'POST',
  });
export const loadResources = (
  tenantId: string,
  files: Array<{ path: string; content: string }>,
  dryRun: boolean
) =>
  customFetch(`/api/tenants/${tenantId}/remote-catalogs/_load?dryRun=${dryRun}`, {
    method: 'POST',
    body: JSON.stringify(files),
  });
