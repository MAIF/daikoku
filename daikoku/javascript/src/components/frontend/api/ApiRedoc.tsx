import AsyncApiComponent from "@asyncapi/react-component/browser/index.js";
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileCode } from 'lucide-react';
import { useContext, useEffect, useState } from 'react';
import Select from 'react-select';
import { RedocStandalone, SideNavStyleEnum } from 'redoc';

import { I18nContext, ModalContext } from '../../../contexts';
import { GlobalContext } from '../../../contexts/globalContext';
import * as Services from '../../../services';
import { IApi, isError, ISwagger, ITeamSimple, IUsagePlan, IAccessScopedUsagePlan, IWithSwagger, ResponseError, SpecificationType } from '../../../types';
import { SpecificationSideSheet } from '../apiEditor/sheets/SpecificationSideSheet';
import { api as API, Can, manage } from '../../utils';
import { Option } from '../../utils/Option';
import { Spinner } from '../../utils/Spinner';

//@ts-ignore
import "@asyncapi/react-component/styles/default.min.css";
import { toast } from "sonner";

type ApiRedocProps<T extends IWithSwagger> = {
  swaggerUrl: string,
  swaggerConf?: ISwagger,
  ownerTeam: ITeamSimple,
  entity: T,
  save: (d: T) => Promise<any>
}
export function ApiRedoc<T extends IWithSwagger>(props: ApiRedocProps<T>) {
  const [spec, setSpec] = useState<string>()
  const [revision, setRevision] = useState(0)
  const [editing, setEditing] = useState(false)

  const { connectedUser, tenant } = useContext(GlobalContext)
  const { translate } = useContext(I18nContext);
  const { openLoginOrRegisterModal } = useContext(ModalContext);

  const specUrl = `${props.swaggerUrl}${props.swaggerUrl.includes('?') ? '&' : '?'}revision=${revision}`

  const save = (entity: T) => props.save(entity).then((result) => {
    if (!result || !isError(result)) setRevision((current) => current + 1)
    return result
  })

  useEffect(() => {
    if (props.swaggerConf?.specificationType === SpecificationType.asyncapi) {
      fetch(specUrl, {
        credentials: 'include'
      })
        .then(res => res.blob())
        .then(blob => blob.text())
        .then(setSpec)
    }
  }, [specUrl])


  const config = {
    schemaID: 'custom-spec',
    show: {
      operations: true,
      errors: true,
    },
  };

  const downloadFileName = Option<string>(props.swaggerConf?.url)
    .map(url => url.substring(url.lastIndexOf('/') + 1))
    .orElse(props.swaggerConf?.content)
    .map(c => {
      if (c.match(/^[\w\-. ]+\.[A-Za-z]{2,5}$/)) {
        return c
      }
      try {
        JSON.parse(c);
        return "openAPI.json";
      } catch {
        return "openAPI.yaml";
      }
    })
    .getOrElse("openAPI")

  if (connectedUser.isGuest && tenant.apiReferenceHideForGuest) {
    openLoginOrRegisterModal({
      tenant,
      showOnlyMessage: true,
      message: translate('api_redoc.guest_user')
    })
    return <></>
  } else {
    const openApiDocForm = () => setEditing(true)


    return <div className="d-flex col flex-column section" style={{ position: 'relative' }}>
      {props.swaggerConf && <Can I={manage} a={API} team={props.ownerTeam}>
        <button
          className="btn --primary"
          aria-label={translate('update.api.openapi.btn.label')}
          data-bs-toggle="dropdown"
          aria-expanded="false"
          id={`${props.entity._id}-dropdownMenuButton`}
          style={{ position: 'absolute', top: 10, right: 10, zIndex: 100 }}>
          {translate('api.home.config.api.spec.btn.label')}
        </button>
        <div className="dropdown-menu" aria-labelledby={`${props.entity._id}-dropdownMenuButton`}>
          <span
            onClick={() => openApiDocForm()}
            className="dropdown-item cursor-pointer"
          >
            {translate('api.home.config.api.spec.menu.edit')}
          </span>
          {props.entity.swagger && <div className="dropdown-divider" />}
          {props.entity.swagger && <span
            onClick={() => save({ ...props.entity, swagger: null })}
            className="dropdown-item cursor-pointer danger"
          >
            {translate('api.home.config.api.spec.menu.delete')}
          </span>}
        </div>
      </Can>}
      <div>
        {props.swaggerConf?.specificationType === SpecificationType.openapi &&
          <div onClickCapture={event => {
            const link = event.target instanceof Element && event.target.closest('a[href^="#"]');
            if (link && event.currentTarget.contains(link)) {
              // Swagger UI's global zenscroll handler otherwise intercepts ReDoc's anchors.
              link.classList.add('noZensmooth');
            }
          }}>
            <RedocStandalone
              specUrl={specUrl}
              options={{ downloadFileName, pathInMiddlePanel: true, sideNavStyle: SideNavStyleEnum.PathOnly, ...props.swaggerConf?.additionalConf }} />
          </div>}
        {props.swaggerConf?.specificationType === SpecificationType.asyncapi && <AsyncApiComponent schema={spec} config={config} />}
        {!props.swaggerConf && (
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
      </div>

      {editing && (
        <SpecificationSideSheet
          entity={props.entity}
          swaggerUrl={props.swaggerUrl}
          save={save}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  }
}
type EnvironmentsRedocProps = {
  api: IApi
  ownerTeam: ITeamSimple
}
export const EnvironmentsRedoc = (props: EnvironmentsRedocProps) => {
  const { translate } = useContext(I18nContext);
  const { closeRightPanel } = useContext(ModalContext);

  const [selectedEnvironment, setSelectedEnvironment] = useState<IAccessScopedUsagePlan>()

  const queryClient = useQueryClient();
  const environmentsQuery = useQuery({
    queryKey: ['environments', props.api._id],
    queryFn: () => Services.getVisiblePlans(props.api._id, props.api.currentVersion)
      .then(r => {
        if (isError(r)) {
          return []
        } else {
          setSelectedEnvironment(prev => prev ? r.find(e => e._id === prev._id) : r.find(e => !!e.swagger) || r[0])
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
            closeRightPanel();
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
            menu: (baseStyles) => ({
              ...baseStyles,
              zIndex: 10
            }),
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
                <span className={`badge --primary`}>
                  {'ENV'}
                </span>{props.data.label}
              </div>
            }
          }} />

        <ApiRedoc
          save={(updatedPlan) => savePlan(updatedPlan)}
          entity={selectedEnvironment}
          ownerTeam={props.ownerTeam}
          swaggerUrl={`/api/teams/${props.ownerTeam._id}/apis/${props.api._id}/${props.api.currentVersion}/plans/${selectedEnvironment._id}/swagger?timestamp=${new Date().getTime()}`}
          swaggerConf={selectedEnvironment.swagger} />
      </div>
    )
  } else {
    return <div>An error occured while fetching environments </div>
  }
}
