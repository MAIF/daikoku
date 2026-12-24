import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileCode, FlaskConical } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import Select from 'react-select';
import { toast } from 'sonner';
import { SwaggerUIBundle } from 'swagger-ui-dist';

import { I18nContext, ModalContext } from '../../../contexts';
import { GlobalContext } from '../../../contexts/globalContext';
import * as Services from '../../../services';
import { IApi, isError, ISubscription, ISwagger, ITeamSimple, ITesting, IUsagePlan, IAccessScopedUsagePlan, IWithTesting, ResponseError } from '../../../types';
import { api as API, Can, Callout, manage, Spinner } from '../../utils';
import { SpecificationSideSheet } from '../apiEditor/sheets/SpecificationSideSheet';
import { TestingSideSheet } from '../apiEditor/sheets/TestingSideSheet';

//@ts-ignore
import 'swagger-ui-dist/swagger-ui.css';


export type TestingKeyOption =
{
  subscription: string
  plan: string
  label: string
}

export const toTestingKeys = (
  subscriptions: Array<ISubscription>,
  plans: Array<Pick<IUsagePlan, "_id" | "customName">>,
  teams: Array<ITeamSimple>
): Array<TestingKeyOption> =>
  subscriptions
    .filter((sub) => sub.state === 'active')
    .map((sub) => ({
      subscription: sub._id,
      plan: sub.plan,
      label: [
        sub.customName || plans.find((p) => p._id === sub.plan)?.customName,
        teams.find((t) => t._id === sub.team)?.name,
      ].filter(Boolean).join(' · '),
    }))

const TESTING_KEY = 'testing-key'

const serverBasePath = (system: any): string => {
  const server = system.specSelectors.isOAS3()
    ? system.oas3Selectors.selectedServer() || system.specSelectors.servers()?.getIn([0, 'url'])
    : system.specSelectors.basePath();

  try {
    return new URL(server || '', window.location.origin).pathname.replace(/\/$/, '')
  } catch {
    return ''
  }
}

const copyTestingUrlPlugin = (testingUrl?: string) => () => ({
  wrapComponents: {
    CopyToClipboardBtn: (Original: any, system: any) => (props: any) =>
      system.React.createElement(Original, {
        ...props,
        textToCopy: testingUrl
          ? `${testingUrl.replace(/\/$/, '')}${serverBasePath(system)}${props.textToCopy}`
          : props.textToCopy,
      }),
  },
})

type ApiTestProps<T extends IWithTesting> = {
  testing?: ITesting,
  swagger?: ISwagger,
  swaggerUrl: string,
  callUrl: string,
  _id: string
  ownerTeam: ITeamSimple
  entity: T
  save: (d: T) => Promise<any>
  subscriptionKeys?: Array<TestingKeyOption>
}
export function ApiTest<T extends IWithTesting>(props: ApiTestProps<T>) {

  const { tenant, connectedUser } = useContext(GlobalContext)

  const { translate } = useContext(I18nContext);
  const { alert, openLoginOrRegisterModal } = useContext(ModalContext);


  const [state, setState] = useState<{ error?: string, info?: string }>({});
  const [sheet, setSheet] = useState<'specification' | 'testing'>();

  const hasTestingKey = props.testing?.hasTestingKey ?? !!props.testing?.username;
  const keyOptions = [
    ...(hasTestingKey ? [{ value: TESTING_KEY, label: translate('testing.key.option') }] : []),
    ...(props.testing?.allowSubscriberKeys
      ? (props.subscriptionKeys ?? []).map((key) => ({ value: key.subscription, label: key.label }))
      : []),
  ];

  const [selectedKey, setSelectedKey] = useState(keyOptions[0]?.value);
  const selectedKeyRef = useRef(selectedKey);

  const selectKey = (key: string) => {
    selectedKeyRef.current = key;
    setSelectedKey(key);
  };


  useEffect(() => {
    if (props.testing?.enabled) {
      fetch(`${props.swaggerUrl}.json`)
        .then((res) => {
          if (res.status > 300) {
            setState({
              ...state,
              error: translate('api_swagger.failed_to_retrieve_swagger'),
            });
          } else {
            drawSwaggerUi();
          }
          setTimeout(() => {
            [...document.querySelectorAll<HTMLElement>('.scheme-container')].map((i) => (i.style.display = 'none'));
            [...document.querySelectorAll<HTMLElement>('.information-container')].map((i) => (i.style.display = 'none'));
            handleAuthorize(false);
          }, 500);
        });
    } else {
      setState({ ...state, info: translate('api_swagger.try_it_error') })
    };
  }, [props.swaggerUrl]);

  const drawSwaggerUi = () => {
    if (props.swagger) {
      window.ui = SwaggerUIBundle({
        // TODO: this current team is actually needed by the api
        url: props.swaggerUrl,
        dom_id: '#swagger-ui',
        deepLinking: true,
        docExpansion: 'list',
        presets: [SwaggerUIBundle.presets.apis, SwaggerUIBundle.SwaggerUIStandalonePreset],
        plugins: [SwaggerUIBundle.plugins.DownloadUrl, copyTestingUrlPlugin(props.testing?.url)],
        requestInterceptor: (req: any) => {
          if (req.loadSpec)
            return req;
          const body = JSON.stringify({
            credentials: req.credentials,
            url: req.url,
            method: req.method,
            body: req.body,
            headers: req.headers,
            subscription: selectedKeyRef.current !== TESTING_KEY ? selectedKeyRef.current : undefined,
          });
          const newReq = {
            url: props.callUrl,
            method: 'POST',
            body,
            headers: {
              accept: 'application/json',
              'content-type': 'application/json',
            },
          };
          return newReq;
        },
      });
    }
  };

  const handleAuthorize = (canCreate: any) => {
    // TODO: at start, try to see if user has test key for it and use it
    //if (canCreate && props.testing.auth === "ApiKey") {
    //  // TODO: create a key dedicated for tests and use it
    //} else if (canCreate && props.testing.auth === "Basic") {
    //  // TODO: create a key dedicated for tests and use it
    //} else
    if (props.testing?.auth === 'ApiKey') {
      // window.ui.preauthorizeApiKey('api_key', 'hello');
      // console.log('ApiKey', props.testing.name, props.testing.username)
      // window.ui.preauthorizeApiKey(props.testing.name, props.testing.username);
      window.ui.preauthorizeApiKey(props.testing.name, 'fake-' + props._id);
    } else if (props.testing?.auth === 'Basic') {
      // window.ui.preauthorizeBasic('api_key', 'user', 'pass');
      // console.log('Baisc', props.testing.name, props.testing.username, props.testing.password)
      // window.ui.preauthorizeBasic(props.testing.name, props.testing.username, props.testing.password);
      window.ui.preauthorizeBasic(props.testing.name, 'fake-' + props._id, 'fake-' + props._id);
    } else {
      if (canCreate) {
        alert({ message: 'Unknown authentication type' });
      } else {
        console.log('Unknown authentication type');
      }
    }
  };

  if (connectedUser.isGuest && tenant.apiReferenceHideForGuest)
    openLoginOrRegisterModal({
      tenant,
      showOnlyMessage: true,
      message: translate('api_swagger.guest_user')
    })

  const openApiDocForm = () => setSheet('specification')

  const openTestingForm = () => setSheet('testing')

  const testingConfigured = !!props.swagger && !!props.testing

  return (
    <div className="d-flex justify-content-center w-10 p-3" style={{ position: 'relative' }}>
      {testingConfigured && <Can I={manage} a={API} team={props.ownerTeam}>
        {/* <div className="mb-2 d-flex justify-content-end"> */}
        <button
          className="btn --primary"
          aria-label={translate('update.api.testing.btn.label')}
          data-bs-toggle="dropdown"
          aria-expanded="false"
          id={`${props.entity._id}-dropdownMenuButton`}
          style={{ position: 'absolute', right: 0, zIndex: 100 }}>
          {translate('api.home.config.api.test.btn.label')}
        </button>
        {/* </div> */}

        <div className="dropdown-menu" aria-labelledby={`${props.entity._id}-dropdownMenuButton`}>
          <span
            onClick={openTestingForm}
            className="dropdown-item cursor-pointer"
          >
            {translate('api.home.config.api.test.menu.edit')}
          </span>
          {props.entity.testing && <div className="dropdown-divider" />}
          {props.entity.testing && <span
            onClick={() => props.save({ ...props.entity, testing: null })}
            className="dropdown-item cursor-pointer danger"
          >
            {translate('api.home.config.api.test.menu.delete')}
          </span>}
        </div>
      </Can>}
      {!props.swagger && (
        <Can I={manage} a={API} team={props.ownerTeam}>
          <div className="api-doc__empty">
            <FileCode size={32} aria-hidden="true" />
            <h3 className="api-doc__empty-title">{translate('update.api.openapi.not.found.alert')}</h3>
            <button type="button" className="btn --primary" onClick={openApiDocForm}>
              {translate('update.api.openapi.btn.label')}
            </button>
          </div>
        </Can>
      )}
      {props.swagger && !props.testing && (
        <Can I={manage} a={API} team={props.ownerTeam}>
          <div className="api-doc__empty">
            <FlaskConical size={32} aria-hidden="true" />
            <h3 className="api-doc__empty-title">{translate('update.api.testing.not.found.alert')}</h3>
            <button type="button" className="btn --primary" onClick={openTestingForm}>
              {translate('update.api.testing.btn.label')}
            </button>
          </div>
        </Can>
      )}
      {props.swagger && props.testing?.enabled && (
        <div className="d-flex flex-column gap-3 w-100">
          {keyOptions.length > 0 && (
            <div className="api-test__key d-flex align-items-center gap-3">
              <label className="form-label" htmlFor="testing-key-select">{translate('testing.key.select.label')}</label>
              <Select
                inputId="testing-key-select"
                classNamePrefix="reactSelect"
                options={keyOptions}
                value={keyOptions.find((option) => option.value === selectedKey)}
                onChange={(option) => option && selectKey(option.value)}
                components={{ IndicatorSeparator: () => null }}
              />
            </div>
          )}
          {keyOptions.length === 0 && props.testing.allowSubscriberKeys && (
            <Callout>{translate('testing.subscribe.to.test')}</Callout>
          )}
          <div id="swagger-ui" style={{ width: '100%' }} />
        </div>
      )}
      {(!props.swagger || !props.testing?.enabled) && null}

      {sheet === 'specification' && (
        <SpecificationSideSheet
          entity={props.entity}
          swaggerUrl={props.swaggerUrl}
          save={props.save}
          onClose={() => setSheet(undefined)}
        />
      )}
      {sheet === 'testing' && (
        <TestingSideSheet
          entity={props.entity}
          entityId={props._id}
          configurationUrl={`${props.swaggerUrl.split('?')[0].replace(/\/swagger$/, '')}/testing/configuration`}
          ownerTeam={props.ownerTeam}
          save={props.save}
          onClose={() => setSheet(undefined)}
        />
      )}
    </div>
  );
}

type EnvironmentsSwaggerProps = {
  api: IApi
  ownerTeam: ITeamSimple
}
export const EnvironmentsTest = (props: EnvironmentsSwaggerProps) => {
  const { translate } = useContext(I18nContext);

  const [selectedEnvironment, setSelectedEnvironment] = useState<IAccessScopedUsagePlan>()

  const queryClient = useQueryClient();
  const environmentsQuery = useQuery({
    queryKey: ['environments', props.api._id],
    queryFn: () => Services.getVisiblePlans(props.api._id, props.api.currentVersion)
      .then(r => {
        if (isError(r)) {
          return []
        } else {
          setSelectedEnvironment(r.find(e => e.testing?.enabled) || r[0])
          return r
        }
      }),
  })

  if (!selectedEnvironment && environmentsQuery.isLoading) {
    return <Spinner />
  } else if (selectedEnvironment && environmentsQuery.data) {
    const environments: IAccessScopedUsagePlan[] = environmentsQuery.data
    const savePlan = (plan: IAccessScopedUsagePlan) =>
      Services.updateVisiblePlan(props.ownerTeam._id, props.api._id, props.api.currentVersion, selectedEnvironment, plan)
        .then<IUsagePlan | ResponseError>((response) => {
          if (isError(response)) {
            toast.error(response.error);
            return response;
          }
          return queryClient.invalidateQueries({ queryKey: ['environments'] }).then(() => {
            toast.success(translate('update.plan.successful.toast.label'));
            return response;
          });
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          toast.error(message);
          return { error: message };
        });
    return (
      <div className='d-flex flex-column'>
        <Select
          className='col-3'
          classNamePrefix="reactSelect"
          placeholder={translate('api.subscriptions.team.select.placeholder')}
          options={environments.map(value => ({ label: value.customName, value }))}
          onChange={t => setSelectedEnvironment(t!.value)}
          value={{ label: selectedEnvironment.customName, value: selectedEnvironment }}
          styles={{
            valueContainer: (baseStyles) => ({
              ...baseStyles,
              display: 'flex'
            }),
          }}
          components={{
            IndicatorSeparator: () => null,
            SingleValue: (props) => {
              return <div className='d-flex align-items-center m-0' style={{
                gap: '.5rem'
              }}>
                <span className={`badge --primary text-uppercase`}>
                  {translate('api.home.config.api.test.env.badge')}
                </span>{props.data.label}
              </div>
            }
          }} />


        <ApiTest
          _id={props.api._id}
          testing={selectedEnvironment.testing}
          swagger={selectedEnvironment.swagger}
          swaggerUrl={`/api/teams/${props.ownerTeam._id}/apis/${props.api._id}/${props.api.currentVersion}/plans/${selectedEnvironment._id}/swagger?timestamp=${new Date().getTime()}`}
          callUrl={`/api/teams/${props.ownerTeam._id}/testing/${props.api._id}/plans/${selectedEnvironment._id}/call`}
          ownerTeam={props.ownerTeam}
          entity={selectedEnvironment}
          save={savePlan}
        />
      </div>
    )
  } else {
    return <div>An error occured while fetching environments </div>
  }
}
