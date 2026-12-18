import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query"
import { createColumnHelper, RowSelectionState } from "@tanstack/react-table"
import { HelpCircle, MessageCircleMore, MoreVertical, X } from "lucide-react"
import { useContext, useEffect, useMemo, useRef, useState } from "react"
import { Joyride, STATUS, type Step, type TooltipRenderProps } from "react-joyride"
import { Link, useNavigate } from "react-router-dom"
import { toast } from "sonner"

import { I18nContext, ModalContext } from "../../../contexts"
import { GlobalContext } from "../../../contexts/globalContext"
import * as Services from '../../../services'
import { IApiAuthoWithCount, IApiWithAuthorization, TOption } from "../../../types"
import { isError } from "../../../types/api"
import { DynamicTable, FetchData, FetchResult, FilterDef, type DynamicTableFeatures } from "../../inputs/DynamicTable"
import { ActionWithTeamSelector, TabItem, Tabs } from "../../utils"
import { arrayStringToTOps } from "../../utils/function"
import { Spinner } from "../../utils/Spinner"
import StarsButton from "../api/StarsButton"
import { SimpleTeamSelector } from "../api/SimpleTeamSelector"
import { eligibleBatchTeams } from "../../utils/teams"
import { QUERY_KEYS } from "../../../constants/queryKeys"
import { Checkbox } from "../../inputs/Checkbox"

// ─── Types ───────────────────────────────────────────────────────────────────

type ApiListProps = {
  apiGroupId?: string
}

type DashboardView = 'all' | 'fav' | 'help'

const DASHBOARD_TOUR_DISMISSED_KEY = 'dashboard-tour-dismissed'

const DashboardTourTooltip = ({
  backProps, closeProps, index, isLastStep, primaryProps, size, step, tooltipProps,
}: TooltipRenderProps) => {
  const { translate } = useContext(I18nContext)
  const [dismissOnFinish, setDismissOnFinish] = useState(false)

  return (
    <div
      className="react-joyride__tooltip dashboard-tour"
      style={step.styles.tooltip}
      {...tooltipProps}
      aria-labelledby="dashboard-tour-title"
      aria-describedby="dashboard-tour-content"
    >
      <div style={step.styles.tooltipContainer}>
        <h4 id="dashboard-tour-title" className="dashboard-tour__title">{step.title}</h4>
        <div id="dashboard-tour-content" className="dashboard-tour__content" style={step.styles.tooltipContent}>{step.content}</div>
      </div>
      {isLastStep && (
        <label className="dashboard-tour__dismiss">
          <Checkbox
            variant="small"
            checked={dismissOnFinish}
            onChange={event => setDismissOnFinish(event.target.checked)}
          />
          {translate('dashboard.tour.dismiss')}
        </label>
      )}
      <div className="dashboard-tour__footer">
        <div
          className="dashboard-tour__steps"
          role="img"
          aria-label={translate({
            key: 'dashboard.tour.progress',
            replacements: [String(index + 1), String(size)],
          })}
        >
          {Array.from({ length: size }, (_, stepIndex) => (
            <span
              key={stepIndex}
              className={`dashboard-tour__step${stepIndex === index ? ' --active' : ''}`}
            />
          ))}
        </div>
        {index > 0 && <button type="button" className="btn --secondary" {...backProps} />}
        <button
          type="button"
          className="btn --primary"
          {...primaryProps}
          onClick={event => {
            if (isLastStep && dismissOnFinish) {
              localStorage.setItem(DASHBOARD_TOUR_DISMISSED_KEY, 'true')
            }
            primaryProps.onClick(event)
          }}
        />
      </div>
      <button
        type="button"
        style={{ ...step.styles.buttonClose, width: 'auto', height: 'auto' }}
        {...closeProps}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  )
}

// ─── Component ───────────────────────────────────────────────────────────────

export const ApiList = (props: ApiListProps) => {
  const pageSize = 20;

  const { customGraphQLClient, connectedUser, tenant } = useContext(GlobalContext)
  const { translate } = useContext(I18nContext)
  const { openCustomModal, close } = useContext(ModalContext)
  const navigate = useNavigate()

  const queryClient = useQueryClient()
  const selectionQueryKey = [
    'api-catalog-selection', tenant._id, connectedUser._id, props.apiGroupId ?? '',
  ]
  const { data: selectedApis = [] } = useQuery<IApiWithAuthorization[]>({
    queryKey: selectionQueryKey,
    initialData: [],
    queryFn: skipToken,
    gcTime: Infinity,
  })
  const [rowSelection, setRowSelection] = useState<RowSelectionState>(() =>
    Object.fromEntries(selectedApis.map(({ api }) => [api._id, true]))
  )

  const myTeamsRequest = useQuery({
    queryKey: ['myTeams'],
    queryFn: () => Services.myTeams(),
  })

  // producers and tags are populated as a side-effect of fetchData
  const [producers, setProducers] = useState<Array<TOption>>([])
  const [tags, setTags] = useState<Array<string>>([])

  const [tab, setTab] = useState<DashboardView>('all')
  const [catalogTab, setCatalogTab] = useState<Exclude<DashboardView, 'help'>>('all')
  const [tourSteps, setTourSteps] = useState<Step[]>([])
  const [tourDismissed, setTourDismissed] = useState(
    () => localStorage.getItem(DASHBOARD_TOUR_DISMISSED_KEY) === 'true'
  )
  const catalogPanel = useRef<HTMLDivElement>(null)
  const catalogTabs = useRef<HTMLDivElement>(null)
  const tourRunning = tourSteps.length > 0

  const endTour = () => {
    setTourSteps([])
    setTourDismissed(localStorage.getItem(DASHBOARD_TOUR_DISMISSED_KEY) === 'true')
    catalogPanel.current?.focus()
  }

  useEffect(() => {
    if (!tourRunning) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') endTour()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [tourRunning])

  const startTour = () => {
    const steps: Step[] = [{
      target: () => catalogTabs.current?.querySelector<HTMLElement>('[role="tablist"]') ?? null,
      title: translate('dashboard.tour.tabs.title'),
      content: translate('dashboard.tour.tabs.description'),
    }, {
      target: () => catalogPanel.current?.querySelector<HTMLElement>('[data-table-filters]') ?? null,
      title: translate('dashboard.help.filters.title'),
      content: translate(connectedUser.isGuest
        ? 'dashboard.tour.filters.guest'
        : 'dashboard.tour.filters.signed-in'),
    }]
    if (!connectedUser.isGuest) {
      steps.push({
        target: () => catalogPanel.current?.querySelector<HTMLElement>(
          '[data-table-row-selection]:enabled'
        ) ?? null,
        title: translate('dashboard.help.batch.title'),
        content: translate('dashboard.help.batch.select'),
        placement: 'right',
      })
    }
    setCatalogTab('all')
    setTab('all')
    setTourSteps(steps)
  }

  const askForApiAccess = (apiWithAuth: IApiWithAuthorization, teams: string[]) =>
    Services.askForApiAccess(teams, apiWithAuth.api._id).then(() => {
      toast.info(translate({ key: 'ask.api.access.info', replacements: [apiWithAuth.api.name] }))
      queryClient.invalidateQueries({ queryKey: ['apis'] })
    })

  // ─── Table columns ──────────────────────────────────────────────────────

  const columnHelper = createColumnHelper<DynamicTableFeatures, IApiWithAuthorization>()

  const columns = useMemo(() => {
    const myTeams = myTeamsRequest.data && !isError(myTeamsRequest.data) ? myTeamsRequest.data : []

    return [
      columnHelper.display({
        id: 'favorite',
        enableColumnFilter: false,
        meta: { className: 'favorite-cell', title: translate(''), size: 1 },
        cell: (info) => {
          const api = info.row.original.api
          const starred = connectedUser.starredApis.includes(api._id)
          return (
            <div className='notification__actions d-flex flex-row gap-1 justify-content-end'>
              <StarsButton
                starred={starred}
                classnames="notification-link-color"
                toggleStar={() => Services.toggleStar(api._id)}
              />
            </div>
          )
        },
      }),
      columnHelper.display({
        id: 'api',
        meta: { className: 'api-cell', title: translate('dashboard.apis.table.header.label.api'), size: 15 },
        cell: (info) => {
          const api = info.row.original.api
          const authorizations = info.row.original.authorizations
          const isApiGroup = !!info.row.original.api.apis?.length
          const path = isApiGroup ? 'apis' : 'description'
          if (api.visibility === 'Public' || authorizations.some((a) => a.authorized)) {
            return (
              <div className="d-flex gap-2 align-items-center">
                <Link id={`api-${api._humanReadableId}`} to={`/${api.team._humanReadableId}/${api._humanReadableId}/${api.currentVersion}/${path}`}>
                  {api.name}
                </Link>
                {!!api.apis?.length && <span className="tag --primary --ghost">Groupe</span>}
              </div>
            )
          }
          return <div className="d-flex gap-2 v">
            <p id={`api-${api._humanReadableId}`}>{api.name}</p>
            {!!api.apis?.length && <span className="tag --primary --ghost">Groupe</span>}
          </div>
        },
      }),
      columnHelper.accessor('api.tags', {
        id: 'tags',
        meta: { className: 'tags-cell', title: translate('dashboard.apis.table.header.label.tags'), size: 15 },
        cell: (info) => (
          <div className="d-flex gap-1">
            {info.getValue().map((tag, idx) => (
              <span key={`${tag}-${idx}`}
                className="tag --primary"
                style={{ fontWeight: 'normal' }}
                onClick={() => {
                  // handled via filter toolbar; clicking badge is a shortcut
                }}>
                {tag}
              </span>
            ))}
          </div>
        ),
      }),
      columnHelper.display({
        id: 'team',
        meta: { className: 'team-cell', title: translate('dashboard.apis.table.header.label.team'), size: 15 },
        cell: (info) => {
          const team = info.row.original.api.team
          return <span>{team.name}</span>
        },
      }),
      columnHelper.display({
        id: 'Status',
        meta: { className: 'status-cell', title: translate('dashboard.apis.table.header.label.status'), size: 15 },
        cell: (info) => {
          const api = info.row.original.api
          const apiState = api.state
          return (
            <div className="d-flex gap-1 status">
              {(apiState === 'created') && (
                <span className="badge --inactive --state d-flex align-items-center gap-2" style={{ border: 'none' }}>
                  {translate('api.created')}
                </span>
              )}
              {(apiState === 'published') && (
                <span className="badge --success --state d-flex align-items-center gap-2" style={{ border: 'none' }}>
                  {translate('api.published')}
                </span>
              )}
              {apiState === 'deprecated' && (
                <span className="badge --warning --state d-flex align-items-center gap-2" style={{ border: 'none' }}>
                  {translate('api.deprecated')}
                </span>
              )}
              {(apiState === 'blocked') && (
                <span className="badge --inactive --state d-flex align-items-center gap-2" style={{ border: 'none' }}>
                  {translate('api.blocked')}
                </span>
              )}
            </div>
          )
        },
      }),
      ...(connectedUser.isGuest ? [] : [columnHelper.display({
        id: translate('dashboard.apis.table.header.label.subscriptions'),
        meta: { className: 'subscription-cell d-flex gap-2 align-items-center', title: translate('dashboard.apis.table.header.label.subscriptions'), size: 15 },
        cell: (info) => {
          const subscriptionCount = info.row.original.subscriptionCount
          const subscriptionDemandsCount = info.row.original.subscriptionDemands.length
          const api = info.row.original.api
          return (
            <div className="d-flex align-items-center gap-1">
              <Link to={`/${api.team._humanReadableId}/${api._humanReadableId}/${api.currentVersion}/apikeys`}>
                {`${subscriptionCount} ${translate({ key: 'dashboard.apis.table.header.label.subscriptions.cells' })}${subscriptionCount > 1 || subscriptionCount === 0 ? 's' : ''}`}
              </Link>
              {subscriptionDemandsCount > 0 && (
                <span className="tag --warning">{subscriptionDemandsCount} en attente</span>
              )}
            </div>
          )
        },
      }),
      columnHelper.display({
        id: 'action',
        enableColumnFilter: false,
        meta: { className: 'action-cell', title: translate('dashboard.apis.table.header.label.actions'), size: 5 },
        cell: (info) => {
          const api = info.row.original.api
          const authorizations = info.row.original.authorizations
          const allTeamsAreAuthorized =
            api.visibility === 'Public' ||
            (authorizations.length === myTeams.length && authorizations.every((a) => a.authorized))
          const isPending =
            authorizations.length === myTeams.length &&
            authorizations.every((a) => a.pending && !a.authorized)
          const canRequestAccess = !allTeamsAreAuthorized && !['Private', 'AdminOnly'].includes(api.visibility)

          if (canRequestAccess) {
            return (
              <div className="dropdown d-flex justify-content-end">
                <button
                  type="button"
                  className="btn --tertiary --icon-only"
                  data-bs-toggle="dropdown"
                  aria-expanded="false"
                  aria-label={translate('dashboard.more.creation.option.button.label')}
                >
                  <MoreVertical />
                </button>
                <div className="dropdown-menu dropdown-menu-end">
                  <ActionWithTeamSelector
                    title={translate('api.access.modal.title')}
                    description={translate({ key: 'api.access.request', replacements: [api.name] })}
                    pendingTeams={authorizations.filter((a: any) => a.pending).map((a: any) => a.team)}
                    acceptedTeams={authorizations.filter((a) => a.authorized).map((a) => a.team)}
                    teams={myTeams.filter((t) => t.type !== 'Admin')}
                    action={(teams) => askForApiAccess(info.row.original, teams)}
                    actionLabel={translate('Ask access to API')}
                    allTeamSelector={true}
                  >
                    <button className="dropdown-item">
                      <MessageCircleMore className="me-1" />
                      {isPending ? translate('Pending request') : translate('Access')}
                    </button>
                  </ActionWithTeamSelector>
                </div>
              </div>
            )
          }
        },
      })]),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myTeamsRequest.data, connectedUser.starredApis])

  // ─── fetchData ──────────────────────────────────────────────────────────

  const fetchData: FetchData<IApiWithAuthorization> = ({ limit, offset, filters, sorting }) =>
    customGraphQLClient
      .request<{ visibleApis: IApiAuthoWithCount }>(Services.graphql.myVisibleApis, {
        filterTable: JSON.stringify([...filters, { id: 'onlyFavorite', value: catalogTab === 'fav' }]),
        sortingTable: JSON.stringify(sorting),
        groupId: props.apiGroupId,
        limit,
        offset,
      })
      .then(({ visibleApis }): FetchResult<IApiWithAuthorization> => {
        setProducers(
          visibleApis.producers
            .map(p => ({ label: p.team.name, value: p.team._id }))
            .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
        )
        setTags(visibleApis.tags.map(p => p.value))
        return {
          items: visibleApis.apis,
          total: visibleApis.total,
          totalFiltered: visibleApis.totalFiltered,
        }
      })

  // ─── Filters ────────────────────────────────────────────────────────────

  const filters: FilterDef[] = [
    {
      id: 'research',
      type: 'text',
      placeholder: translate('Search your API...'),
      debounceMs: 500,
    },
    {
      id: 'team',
      type: 'multiselect',
      labelKey: 'notifications.page.filters.team.label',
      labelKeyAll: 'notifications.page.filters.all.team.label',
      options: producers,
      isLoading: myTeamsRequest.isLoading,
    },
    {
      id: 'tag',
      type: 'multiselect',
      labelKey: 'dashboard.filters.tag.label',
      labelKeyAll: 'dashboard.filters.all.tags.label',
      options: arrayStringToTOps(tags),
    }
  ]

  if (!connectedUser.isGuest) {
    filters.push({
      id: 'subscribedOnly',
      type: 'boolean',
      style: 'checkbox',
      onLabel: translate('dashboard.filters.subscribe.apis.only.label'),
      offLabel: translate('dashboard.filters.all.apis.label'),
    })
  }

  // ─── Render ─────────────────────────────────────────────────────────────

  if (myTeamsRequest.isLoading) return <Spinner />
  if (!myTeamsRequest.data || isError(myTeamsRequest.data)) return <div>oops</div>

  const myTeams = myTeamsRequest.data

  const tabs: Array<TabItem<DashboardView>> = [
    { id: 'all', label: translate('dashboard.tab.all.label') },
    { id: 'fav', label: translate('dashboard.tab.favorite.label') },
  ]

  const queryKey = QUERY_KEYS.apiList(catalogTab === 'fav')

  return (
    <>
      {tourRunning && (
        <Joyride
          run
          continuous
          scrollToFirstStep
          steps={tourSteps}
          tooltipComponent={DashboardTourTooltip}
          locale={{
            back: translate('Back'),
            close: translate('Close'),
            last: translate('dashboard.tour.finish'),
            next: translate('Next'),
          }}
          options={{
            skipBeacon: true,
            blockTargetInteraction: true,
            closeButtonAction: 'skip',
            dismissKeyAction: false,
            overlayClickAction: false,
            primaryColor: 'var(--primary-color, var(--primitive-primary-600, #29438d))',
            zIndex: 1050,
          }}
          onEvent={({ status }) => {
            if (status === STATUS.FINISHED || status === STATUS.SKIPPED) endTour()
          }}
        />
      )}
      <div ref={catalogTabs} className="api-catalog-tabs">
        <Tabs
          idPrefix="api-editor"
          label={translate('dashboard.api.list.title')}
          tabs={tabs}
          activeTab={tab}
          onChange={t => {
            setTourSteps([])
            setTab(t)
            if (t !== 'help') setCatalogTab(t)
          }}
        />
      </div>
      <div
        ref={catalogPanel}
        tabIndex={-1}
        role="tabpanel"
        id={`api-editor-panel-${tab}`}
        aria-labelledby={`api-editor-tab-${tab}`}
      >
        <DynamicTable<IApiWithAuthorization>
          queryKey={queryKey}
          columns={columns}
          fetchData={fetchData}
          filters={filters}
          pageSize={pageSize}
          getRowId={row => row.api._id}
          getRowAriaLabel={row => row.api.name}
          getRowSelectionAriaLabel={row => translate({
            key: 'table.select.row.label',
            replacements: [row.api.name],
          })}
          countLabelKey="API"
          enableRowSelection={!connectedUser.isGuest}
          persistSelectionAcrossPages
          rowSelection={rowSelection}
          setRowSelection={setRowSelection}
          initialSelectedRows={selectedApis}
          onSelectionChange={(apis) => queryClient.setQueryData(selectionQueryKey, apis)}
          isRowSelectable={(row) =>
            ['published', 'deprecated'].includes(row.api.state) &&
            row.api.possibleUsagePlans.length > 0 &&
            eligibleBatchTeams(myTeams, [row], tenant.subscriptionSecurity).length > 0
          }
          bulkActions={[
            {
              label: translate('subscription.batch.select.apis.action'),
              resetSelectionOnSuccess: false,
              onClick: async (selectedApis) => {
                const teams = eligibleBatchTeams(myTeams, selectedApis, tenant.subscriptionSecurity);
                openCustomModal({
                  title: translate('team.selection.title'),
                  content: (
                    teams.length === 0 ? (
                      <p>{translate('subscription.batch.no.available.team')}</p>
                    ) : (
                      <SimpleTeamSelector
                        teams={teams.map((team) => ({ team, disabledFor: [] }))}
                        showApiKeySelectModal={(teamId) => {
                          const team = teams.find((candidate) => candidate._id === teamId);
                          if (!team) return;
                          close();
                          navigate('/apis/subscriptions/keyrings', {
                            state: { apis: selectedApis, team, selectionQueryKey },
                          });
                        }}
                      />
                    )
                  ),
                })
              },
            },
          ]}
        />
      </div>
      {!tourDismissed && (
        <button
          type="button"
          className="btn --icon-only btn-help"
          aria-label={translate('dashboard.tour.start')}
          onClick={startTour}
        >
          <HelpCircle />
        </button>
      )}
    </>
  )
}
