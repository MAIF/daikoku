import { constraints, type } from '@maif/react-forms';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { ColumnDef, createColumnHelper, RowSelectionState } from '@tanstack/react-table';
import cloneDeep from 'lodash/cloneDeep';
import { CopyPlus, Download, EllipsisVertical, KeyRound, Pencil, Plus, Trash2, Workflow } from 'lucide-react';
import { nanoid } from 'nanoid';
import { useContext, useState } from 'react';
import { createPath, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { QUERY_KEYS } from '../../../../constants/queryKeys';
import { I18nContext, ModalContext } from '../../../../contexts';
import { GlobalContext } from '../../../../contexts/globalContext';
import * as Services from '../../../../services';
import { isBatchPlanAvailable, isPlanSelectableForBatch } from '../../../../services/subscriptions';
import {
  IApi,
  isError,
  IPlansWithCount,
  ISubscription,
  ISubscriptionDemand,
  ITeamSimple,
  IUsagePlan,
  IUsagePlanGQL,
} from '../../../../types';
import { DynamicTable, DynamicTableFeatures, FetchData } from '../../../inputs';
import {
  access,
  api as API,
  apikey,
  CanIDoAction,
  CanIDoActionForOneOfTeams,
  humanReadableBigNumber,
  manage,
  renderPricing,
} from '../../../utils';
import { useExportEntity } from '../../../utils/useExportEntity';
import { SimpleTeamSelector } from '../../api/SimpleTeamSelector';
import { SubscriptionHelp } from '../../api/SubscriptionHelp';
import { getOtoroshiTargetReason, getSubscriptionHelp, isSubscriptionDisabled } from '../../api/subscriptionHelpReasons';
import type { KeyringWorkspaceLocationState } from '../../dashboard/SubscriptionKeyringWorkspace';
import { pendingBatchPlansQuery } from '../../dashboard/useSubscriptionBatch';
import { ApiKeyRequestSideSheet, AskForApikeys } from '../keyRequest/ApiKeyRequestSideSheet';
import { withoutGeneratedKey } from '../sheets/TestingSideSheet';
import { EnvironmentSheetTab, EnvironmentSideSheet } from './EnvironmentSideSheet';
import { candidateTeams, hasTeamLeftToSubscribe, teamsAllowedFor, toUsagePlan } from './planUtils';

type EnvironmentsTabProps = {
  api: IApi;
  ownerTeam: ITeamSimple;
  myTeams: Array<ITeamSimple>;
  subscriptions: Array<ISubscription>;
  pendingDemands: Array<ISubscriptionDemand>;
  askForApikeys: AskForApikeys;
};

type TabSheet =
  | { kind: 'environment'; 
    plan: IUsagePlan; 
    creation: boolean; 
    tab?: EnvironmentSheetTab;
  }
  | { kind: 'request'; plans: Array<IUsagePlanGQL> };

const columnHelper = createColumnHelper<DynamicTableFeatures, IUsagePlanGQL>();

type PlanNameProps = {
  plan: IUsagePlanGQL;
  pendingDemands: Array<ISubscriptionDemand>;
};

const PlanName = ({ plan, pendingDemands }: PlanNameProps) => {
  const { translate } = useContext(I18nContext);

  const pendingDemandsOfPlan = pendingDemands.filter(
    (demand) => demand.plan === plan._id && (demand.state === 'waiting' || demand.state === 'inProgress')
  );
  const pendingCount = pendingDemandsOfPlan.length;

  if (pendingCount === 0) {
    return <span>{plan.customName}</span>;
  }

  return (
    <span className="d-flex align-items-center gap-1">
      {plan.customName}
      <span className="tag --warning">
        {translate({
          key: 'keyring.requests.count',
          plural: pendingCount > 1,
          replacements: [String(pendingCount)],
        })}
      </span>
    </span>
  );
};

type PlanOtoroshiTargetProps = {
  api: IApi;
  plan: IUsagePlanGQL;
};

const PlanOtoroshiTarget = ({ api, plan }: PlanOtoroshiTargetProps) => {
  const { translate } = useContext(I18nContext);
  const { tenant } = useContext(GlobalContext);

  const noTargetLabel = translate('api.pricings.otoroshi.target.value.none');
  const targetBlocker = getOtoroshiTargetReason(api, plan);

  if (targetBlocker) {
    return (
      <SubscriptionHelp help={{ blockers: [targetBlocker] }}>
        <span className="badge bg-danger cursor-forbidden">{noTargetLabel}</span>
      </SubscriptionHelp>
    );
  }

  const otoroshiInstance = tenant.otoroshiSettings.find(
    (settings) => settings._id === plan.otoroshiTarget?.otoroshiSettings
  );

  return <span>{otoroshiInstance?.url ?? noTargetLabel}</span>;
};

export const EnvironmentsTab = (props: EnvironmentsTabProps) => {
  const { api, ownerTeam } = props;

  const { translate } = useContext(I18nContext);
  const { connectedUser, tenant, customGraphQLClient, flags } = useContext(GlobalContext);
  const { openLoginOrRegisterModal, openFormModal, openCustomModal, openApiSelectModal, close } = useContext(ModalContext);

  const { canExport, exportEntity } = useExportEntity();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const selectionQueryKey = ['api-pricing-selection', tenant._id, connectedUser._id, api._id];
  const { data: selectedPlans = [] } = useQuery<IUsagePlanGQL[]>({
    queryKey: selectionQueryKey,
    queryFn: skipToken,
    initialData: [],
    gcTime: Infinity,
  });

  const [sheet, setSheet] = useState<TabSheet>();
  const [rowSelection, setRowSelection] = useState<RowSelectionState>(() =>
    Object.fromEntries(selectedPlans.map(({ _id }) => [_id, true]))
  );

  const byEnvironment = tenant.display === 'environment';
  const isOwner = CanIDoAction(connectedUser, manage, API, ownerTeam);
  const accessContext = { api, ownerTeam, tenant, myTeams: props.myTeams, subscriptions: props.subscriptions };
  const batchEnabled =
    !connectedUser.isGuest &&
    flags.multiPlanSubscriptionEnabled &&
    api.visibility !== 'AdminOnly' &&
    (api.state === 'published' || api.state === 'deprecated');
  const batchTeams = batchEnabled ? candidateTeams(accessContext) : [];
  const batchAvailability = batchTeams.map((team) => ({
    team,
    subscriptions: props.subscriptions.filter((subscription) => subscription.team === team._id),
    pendingPlans: props.pendingDemands.filter((demand) =>
      demand.team === team._id && (demand.state === 'waiting' || demand.state === 'inProgress')
    ),
  }));
  const canRequestPlans = (
    plans: IUsagePlanGQL[],
    { team, subscriptions, pendingPlans }: {
      team: ITeamSimple;
      subscriptions: ISubscription[];
      pendingPlans: Parameters<typeof isBatchPlanAvailable>[0]['pendingPlans'];
    }
  ) => plans.every((plan) =>
    isBatchPlanAvailable({
      apiId: api._id,
      ownerTeamId: ownerTeam._id,
      teamId: team._id,
      plan,
      subscriptions,
      pendingPlans,
    })
  );

  const openBatchWorkspace = async (plans: IUsagePlanGQL[]) => {
    const candidates = batchAvailability.filter((availability) => canRequestPlans(plans, availability));
    try {
      const teams = (await Promise.all(
        candidates.map(async (availability) => ({
          ...availability,
          pendingPlans: await queryClient.fetchQuery(pendingBatchPlansQuery(availability.team._id)),
        }))
      ))
        .filter((availability) => canRequestPlans(plans, availability))
        .map(({ team }) => team);
      if (teams.length === 0) {
        toast.error(translate('subscription.batch.no.available.plan.team'));
        return;
      }
      openCustomModal({
        title: translate('team.selection.title'),
        content: (
          <SimpleTeamSelector
            teams={teams.map((team) => ({ team, disabledFor: [] }))}
            showApiKeySelectModal={(teamId) => {
              const team = teams.find((candidate) => candidate._id === teamId);
              if (!team) return;
              const state: KeyringWorkspaceLocationState = {
                apis: [{ api: { _id: api._id, name: api.name, state: api.state, team: ownerTeam } }],
                team,
                selectionQueryKey,
                source: { path: createPath(location), planIds: plans.map(({ _id }) => _id) },
              };
              close();
              navigate('/apis/subscriptions/keyrings', { state });
            }}
          />
        ),
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : translate('subscription.batch.plans.failed'));
    }
  };

  const availableEnvsQuery = useQuery({
    queryKey: QUERY_KEYS.availableEnvsByApi(api._id),
    queryFn: () => Services.getAllAvailableEnvs(ownerTeam._id, api._id, api.currentVersion),
    enabled: isOwner,
  });
  const canDuplicate = !byEnvironment || (availableEnvsQuery.data?.length ?? 0) > 0;

  const fetchPlans: FetchData<IUsagePlanGQL> = ({ limit, offset, filters, sorting }) =>
    customGraphQLClient
      .request<{ plansByApi: IPlansWithCount }>(Services.graphql.plansByApi, {
        filterTable: JSON.stringify(filters),
        sortingTable: JSON.stringify(sorting),
        limit,
        offset,
        apiId: api._id,
      })
      .then(({ plansByApi }) => ({
        items: plansByApi.plans,
        total: plansByApi.total,
        totalFiltered: plansByApi.totalFiltered,
      }));

  const withOnlyAvailableEnvironment = (plan: IUsagePlan): IUsagePlan => {
    const available = availableEnvsQuery.data ?? [];

    return byEnvironment && available.length === 1 ? { ...plan, customName: available[0] } : plan;
  };

  const editEnvironment = (plan: IUsagePlan, creation: boolean, tab?: EnvironmentSheetTab) =>
  setSheet({ kind: 'environment', plan: creation ? withOnlyAvailableEnvironment(plan) : plan, creation, tab });

  const createEmpty = () =>
    Services.fetchNewPlan().then((plan) => {
      if (isError(plan)) {
        toast.error(plan.error);
        return;
      }
      close();
      editEnvironment(plan, true);
    });

  const createEnvironment = () => {
    if (!api.parent) {
      createEmpty();
      return;
    }

    openCustomModal({
      title: translate('api.home.create.plan.modal.title'),
      content: (
        <div className="d-flex flex-column gap-3">
          <span>{translate('api.home.create.plan.modal.description')}</span>
          <div className="d-flex justify-content-around">
            <button type="button" className="btn --primary" onClick={createEmpty}>
              {translate('api.home.create.plan.modal.create.btn.label')}
            </button>
            <button
              type="button"
              className="btn --primary"
              onClick={() => {
                close();
                openApiSelectModal({
                  api,
                  teamId: ownerTeam._id,
                  onClose: (plan) =>
                    editEnvironment(
                      {
                        ...cloneDeep(plan),
                        _id: nanoid(32),
                        customName: `${plan.customName} (import)`,
                        testing: withoutGeneratedKey(plan.testing),
                      },
                      true
                    ),
                });
              }}
            >
              {translate('api.home.create.plan.modal.import.btn.label')}
            </button>
          </div>
        </div>
      ),
    });
  };

  const deleteEnvironment = (plan: IUsagePlanGQL) => {
    const displayType = byEnvironment ? 'environment' : 'plan';

    openFormModal({
      title: translate('Confirm'),
      description: (
        <div className="alert alert-danger" role="alert">
          <h4 className="alert-heading">{translate('Warning')}</h4>
          <p>{translate(`delete.${displayType}.confirm.modal.description.1`)}</p>
          <ul>
            <li>{translate(`delete.${displayType}.confirm.modal.description.2`)}</li>
          </ul>
        </div>
      ),
      schema: {
        confirm: {
          type: type.string,
          label: translate({ key: 'delete.item.confirm.modal.confirm.label', replacements: [plan.customName] }),
          constraints: [
            constraints.oneOf(
              [plan.customName],
              translate({ key: 'constraints.type.api.name', replacements: [plan.customName] })
            ),
          ],
        },
      },
      onSubmit: () =>
        Services.deletePlan(ownerTeam._id, api._id, api.currentVersion, toUsagePlan(plan))
          .then(() =>
            Promise.all([
              queryClient.invalidateQueries({ queryKey: QUERY_KEYS.availableEnvsByApi(api._id) }),
              queryClient.invalidateQueries({ queryKey: ['plans'] }),
              queryClient.invalidateQueries({ queryKey: ['api'] }),
            ])
          )
          .then(() => {
            toast.success(translate({ key: `delete.${displayType}.successful.toast.label`, replacements: [plan.customName] }));
          }),
      actionLabel: translate('Confirm'),
    });
  };

  const quotasSummary = (plan: IUsagePlanGQL) => {
    if (!plan.maxPerSecond && !plan.maxPerDay && !plan.maxPerMonth) {
      return translate('api.editor.quotas.unlimited');
    }

    const unlimited = translate('plan.limits.unlimited');
    return [
      translate({
        key: 'api.pricings.quotas.sec.value',
        replacements: [plan.maxPerSecond ? humanReadableBigNumber(plan.maxPerSecond, translate) : unlimited],
      }),
      translate({
        key: 'api.pricings.quotas.day.value',
        replacements: [plan.maxPerDay ? humanReadableBigNumber(plan.maxPerDay, translate) : unlimited],
      }),
      translate({
        key: 'api.pricings.quotas.month.value',
        replacements: [plan.maxPerMonth ? humanReadableBigNumber(plan.maxPerMonth, translate) : unlimited],
      }),
    ].join(' · ');
  };

  const renderKeyButton = (plan: IUsagePlanGQL) => {
    const label = translate('Get API key');

    if (connectedUser.isGuest) {
      return (
        <button
          type="button"
          className="btn --tertiary --small --icon-only"
          aria-label={label}
          onClick={() => openLoginOrRegisterModal({ tenant })}
        >
          <KeyRound />
        </button>
      );
    }

    const subscriptionHelp = getSubscriptionHelp({ api, plan, isGuest: false });
    const subscriptionBlocked = isSubscriptionDisabled(subscriptionHelp);

    if (subscriptionBlocked && !isOwner) {
      return null;
    }

    if (subscriptionBlocked) {
      return (
        <span className="d-inline-flex cursor-forbidden">
          <SubscriptionHelp help={subscriptionHelp}>
            <button type="button" className="btn --tertiary --small --icon-only" aria-label={label} disabled>
              <KeyRound />
            </button>
          </SubscriptionHelp>
        </span>
      );
    }

    const canAccessKeys =
      api.visibility === 'AdminOnly' ||
      CanIDoActionForOneOfTeams(connectedUser, access, apikey, teamsAllowedFor(plan, accessContext));

    if (!hasTeamLeftToSubscribe(plan, accessContext) || !canAccessKeys) {
      return null;
    }

    return (
      <button
        type="button"
        className="btn --tertiary --small --icon-only"
        aria-label={label}
        onClick={() => setSheet({ kind: 'request', plans: [plan] })}
      >
        <KeyRound />
      </button>
    );
  };

  const renderActionsMenu = (plan: IUsagePlanGQL) => {
    const buttonId = `plan-actions-${plan._id}`;
    const usagePlan = toUsagePlan(plan);

    return (
      <>
        <button
          id={buttonId}
          type="button"
          className="btn --tertiary --small --icon-only"
          data-bs-toggle="dropdown"
          aria-expanded="false"
          aria-haspopup="menu"
          aria-label={translate(byEnvironment ? 'environment.actions.aria.label' : 'plan.actions.aria.label')}
        >
          <EllipsisVertical />
        </button>
        <ul className="dropdown-menu" role="menu" aria-labelledby={buttonId}>
          <li role="none">
            <button role="menuitem" className="dropdown-item d-flex gap-2 align-items-center" onClick={() => editEnvironment(usagePlan, false)}>
              <Pencil />
              {translate('Edit')}
            </button>
          </li>
          <li role="none">
            <button
              role="menuitem"
              className="dropdown-item d-flex gap-2 align-items-center"
              onClick={() => editEnvironment(usagePlan, false, 'process')}
            >
              <Workflow />
              {translate('pricing.edit.process.btn.label')}
            </button>
          </li>
          {api.visibility !== 'AdminOnly' && (
            <>
              {canDuplicate && (
                <li role="none">
                  <button
                    role="menuitem"
                    className="dropdown-item d-flex gap-2 align-items-center"
                    onClick={() =>
                      editEnvironment(
                        {
                          ...cloneDeep(usagePlan),
                          _id: nanoid(32),
                          customName: '',
                          paymentSettings: undefined,
                          testing: withoutGeneratedKey(usagePlan.testing),
                        },
                        true
                      )
                    }
                  >
                    <CopyPlus />
                    {translate(byEnvironment ? 'pricing.clone.env.btn.label' : 'Duplicate plan')}
                  </button>
                </li>
              )}
              {canExport && (
                <li role="none">
                  <button
                    role="menuitem"
                    className="dropdown-item d-flex gap-2 align-items-center"
                    onClick={() => exportEntity('usage-plan', plan._id)}
                  >
                    <Download />
                    {translate('remote-catalog.exportEntity.button')}
                  </button>
                </li>
              )}
              <li role="none">
                <button
                  role="menuitem"
                  className="dropdown-item d-flex gap-2 align-items-center danger"
                  onClick={() => deleteEnvironment(plan)}
                >
                  <Trash2 />
                  {translate(byEnvironment ? 'pricing.delete.env.btn.label' : 'Delete plan')}
                </button>
              </li>
            </>
          )}
        </ul>
      </>
    );
  };

  const columns = [
    columnHelper.display({
      id: 'plan',
      meta: {
        title: translate(byEnvironment ? 'api.pricings.name.table.env' : 'api.pricings.name.table.title'),
        size: 5,
      },
      cell: ({ row }) => <PlanName plan={row.original} pendingDemands={props.pendingDemands} />,
    }),
    columnHelper.display({
      id: 'description',
      meta: { title: translate('api.pricings.description.table.title'), size: 6 },
      cell: ({ row }) => <span>{row.original.customDescription}</span>,
    }),
    columnHelper.display({
      id: 'quotas',
      meta: { title: translate('api.pricings.quotas.table.title'), size: 5 },
      cell: ({ row }) => <span>{quotasSummary(row.original)}</span>,
    }),
    columnHelper.display({
      id: 'pricing',
      meta: { title: translate('api.pricings.pricing.table.title'), size: 4 },
      cell: ({ row }) => <span>{renderPricing(row.original, translate)}</span>,
    }),
    columnHelper.display({
      id: 'otoroshi-target',
      meta: {
        title: translate('api.pricings.otoroshi.target.table.title'),
        size: 5,
        hidden: !isOwner,
        className: 'otoroshi-cible-cell',
      },
      cell: ({ row }) => <PlanOtoroshiTarget api={api} plan={row.original} />,
    }),
    columnHelper.display({
      id: 'process',
      meta: { title: translate('api.pricings.subscription.process.table.title'), size: 4, hidden: !isOwner },
      cell: ({ row }) => {
        const plan = row.original;
        const steps = tenant.subscriptionProcessTemplates.find(
          (template) => template.id === plan.subscriptionProcessTemplateId
        )?.steps ?? plan.subscriptionProcess;
        return (
          <span>
            {steps.length
              ? translate({
                key: 'api.pricings.process.value',
                replacements: [String(steps.length)],
              })
              : translate('api.pricings.process.value.none')}
          </span>
        );
      },
    }),
    columnHelper.display({
      id: 'actions',
      meta: { title: isOwner ? translate('api.pricings.name.table.actions') : '', size: 3, className: 'text-end' },
      cell: ({ row }) => (
        <div className="d-flex justify-content-end align-items-center gap-2">
          {renderKeyButton(row.original)}
          {isOwner && renderActionsMenu(row.original)}
        </div>
      ),
    }),
  ] as Array<ColumnDef<DynamicTableFeatures, IUsagePlanGQL, any>>;

  return (
    <>
      <DynamicTable<IUsagePlanGQL>
        queryKey={['plans', api._id]}
        columns={columns}
        fetchData={fetchPlans}
        getRowId={(plan) => plan._id}
        persistSelectionAcrossPages
        getRowAriaLabel={(plan) => plan.customName}
        highlightedRowId={location.hash.slice(1)}
        dataClassName="table-rows"
        countLabelKey="Plan"
        isRowSelectable={(plan, selection) =>
          selection.some(({ _id }) => _id === plan._id) ||
          (isPlanSelectableForBatch(plan, selection) &&
            batchAvailability.some((availability) => canRequestPlans([...selection, plan], availability)))
        }
        enableRowSelection={batchEnabled}
        rowSelection={rowSelection}
        setRowSelection={setRowSelection}
        initialSelectedRows={selectedPlans}
        onSelectionChange={(plans) => queryClient.setQueryData(selectionQueryKey, plans)}
        bulkActions={[
          {
            label: translate('api.editor.key.request.bulk'),
            resetSelectionOnSuccess: false,
            onClick: openBatchWorkspace,
          },
        ]}
        toolbar={
          isOwner && (
            <button type="button" className="btn --primary" onClick={createEnvironment}>
              <Plus />
              {translate(
                byEnvironment
                  ? 'api.pricings.creation.environment.button.label'
                  : 'api.pricings.creation.plan.button.label'
              )}
            </button>
          )
        }
      />

      {sheet?.kind === 'environment' && (
        <EnvironmentSideSheet
          api={api}
          ownerTeam={ownerTeam}
          plan={sheet.plan}
          creation={sheet.creation}
          initialTab={sheet.tab}
          onClose={() => setSheet(undefined)}
        />
      )}

      {sheet?.kind === 'request' && (
        <ApiKeyRequestSideSheet
          api={api}
          ownerTeam={ownerTeam}
          plans={sheet.plans}
          myTeams={props.myTeams}
          subscriptions={props.subscriptions}
          pendingDemands={props.pendingDemands}
          askForApikeys={props.askForApikeys}
          onClose={() => setSheet(undefined)}
        />
      )}
    </>
  );
};
