import {
  MoveRight, Pencil, Plus, Trash2,
} from 'lucide-react';
import {I18nContext, ModalContext} from '../../../contexts';
import {GlobalContext} from "../../../contexts/globalContext";

import {IProcessTemplate, isError, ITeamFullGql, ITenantFull, IValidationStep} from '../../../types';
import {Can, manage, tenant as TENANT} from '../../utils';
import {stepIcons, ValidationWorkflowEditor} from "../../backoffice/apis/ValidationWorkflowEditor";
import {Fragment, useContext, useState} from "react";
import {UseMutationResult, useQuery, useQueryClient} from "@tanstack/react-query";
import {clientFetchData, DynamicTable, DynamicTableFeatures} from "../../inputs";
import {QUERY_KEYS} from "../../../constants/queryKeys";
import {createColumnHelper} from "@tanstack/react-table";
import * as Services from "../../../services";
import isEqual from "lodash/isEqual";


type TemplateEditorProps = {
  team: string;
  tenant: ITenantFull;
  save: (name: string, steps: IValidationStep[]) => Promise<void>;
  template?: IProcessTemplate
};

const TemplateEditor = ({ team, tenant, save, template }: TemplateEditorProps) => {

  const [steps, setSteps] = useState(template?.steps ?? []);

  const { translate } = useContext(I18nContext);
  const [name, setName] = useState(template?.name ?? "");

  const nameAlreadyExists = (tenant.subscriptionProcessTemplates ?? []).some(
    (t) => t.id !== template?.id && t.name.trim() === name.trim()
  );
  const nameChanged = name.trim() !== (template?.name ?? '').trim();
  const stepsChanged = !isEqual(steps, template?.steps ?? []);
  const hasChanged = nameChanged || stepsChanged;
  const canSave = name.trim().length > 0 && !nameAlreadyExists && hasChanged;
  return (
    <>
      <input
        className="form-control"
        value={name}
        onChange={event => setName(event.target.value)}
        aria-label={translate('Name')}
        aria-invalid={nameAlreadyExists}
        aria-describedby={nameAlreadyExists ? 'template-name-error' : undefined}
      />

      {nameAlreadyExists && (
        <div id="template-name-error" className="text-danger" role="alert">
          {translate('subscriptionProcessTemplates.name.already.exists')}
        </div>
      )}

      <ValidationWorkflowEditor
        tenant={tenant}
        team={team}
        process={template ? template.steps:[]}
        onChange={setSteps}
        templates={tenant.subscriptionProcessTemplates}
        validationTeamLabel={translate('subscriptionProcessTemplates.api.owner.admins')}
        allowFormDeletion={true}
      />

      <button
        type="button"
        className="btn --primary"
        disabled={!canSave}
        onClick={() => save(name.trim(), steps)}
      >
        {translate('Save')}
      </button>
    </>
  );
};

export const SubscriptionsProcessTemplates = (props: {
  tenant: ITenantFull;
  updateTenant: UseMutationResult<any, unknown, ITenantFull, unknown>;
}) => {

  const {customGraphQLClient, tenant} = useContext(GlobalContext);
  const {translate} = useContext(I18nContext);
  const {openRightPanel, closeRightPanel} = useContext(ModalContext);
  const queryClient = useQueryClient();
  const teamQuery = useQuery({
    queryKey: ["admin-team"],
    queryFn: () => {
      return customGraphQLClient.request<{ teamsPagination: { teams: Array<ITeamFullGql>, total: number } }>(
        `query getAllteams ($research: String, $limit: Int, $offset: Int) {
          teamsPagination (research: $research, limit: $limit, offset: $offset){
            teams {
              _id
              type
            }
            total
          }
        }`,
        {
          research: "admin-team",
          limit: 1,
          offset: 0
        })
    },
    select: data => data.teamsPagination.teams[0]
  })

  const fetchProcessTemplates = clientFetchData<IProcessTemplate>(async () => {
    const result = await Services.oneTenant(props.tenant._id);
    if (isError(result)) {
      throw new Error(result.error);
    }
    return result.subscriptionProcessTemplates;
  });

  const buildTenantWithTemplate = (
    template: IProcessTemplate | undefined,
    name: string,
    steps: IValidationStep[]
  ) => {
    return {
      ...props.tenant,
      subscriptionProcessTemplates:
        template ?
          (props.tenant.subscriptionProcessTemplates ?? []).map(templateToEdit =>
            templateToEdit.id === template.id ? {...templateToEdit, name, steps} :
              templateToEdit
          ) :
          [
            ...(props.tenant.subscriptionProcessTemplates ?? []),
            {id: `subscriptionProcessTemplateId-${crypto.randomUUID()}`, name, steps},
          ]
    }
  }

  const save = (
    template: IProcessTemplate | undefined,
    name: string,
    steps: IValidationStep[]
  ) => {
    return props.updateTenant
      .mutateAsync(buildTenantWithTemplate(template, name, steps))
      .then(() =>
        queryClient.invalidateQueries({
          queryKey: QUERY_KEYS.subscriptionProcessTemplates(),
        })
      )
      .then(() => closeRightPanel())
  }

  const deleteTemplate = (template: IProcessTemplate) => {
    const subscriptionProcessTemplates = props.tenant.subscriptionProcessTemplates
      .filter(processTemplate => processTemplate.id !== template.id)
    return props.updateTenant
      .mutateAsync({
        ...props.tenant,
        subscriptionProcessTemplates
      })
      .then(() => {
          queryClient.invalidateQueries({
            queryKey: QUERY_KEYS.subscriptionProcessTemplates(),
          })
        }
      );
  }

  const editSubscriptionProcessTemplate = (template?: IProcessTemplate) => {
    const team = teamQuery.data;
    if (!team || teamQuery.isError) return;
    openRightPanel({
      title: template ? translate('Edit template') : translate('Create template'),
      content: (
        <TemplateEditor
          template ={template}
          tenant={props.tenant}
          team={team._id}
          save={(name, steps) =>
            save(template, name, steps)
          }
        />
      ),
      defaultSize: 90,
    });
  }

  const editorUnavailable = teamQuery.isPending || teamQuery.isError || !teamQuery.data;
  const columnHelper = createColumnHelper<DynamicTableFeatures, IProcessTemplate>();
  const columns = [
    columnHelper.display({
      id: 'name',
      meta: {title: translate('Name'), size: 2},
      cell: (info) => <span className="text-break">{info.row.original.name}</span>,
    }),
    columnHelper.display({
      id: 'steps',
      meta: {title: translate('steps'), size: 8},
      cell: (info) => <span className="d-inline-flex flex-wrap align-items-center gap-2">
    {info.row.original.steps.map((step, index) => {
      const Icon = stepIcons[step.type];
      return (
        <Fragment key={step.id}>
          {index > 0 && <MoveRight size={16} aria-hidden="true" />}
          <span className="badge rounded-3 bg-light text-dark border p-2 d-inline-flex align-items-center gap-1">
        <Icon size={16} aria-hidden="true" />
            {step.title}
      </span>
        </Fragment>
      );
    })}
  </span>,
    }),
    columnHelper.display({
      id: 'actions',
      enableSorting: false,
      meta: {title: translate('Actions'), size: 4, className: 'text-end'},
      cell: ({row}) => (
        <div className="d-flex justify-content-end gap-1">
          <button
            type="button"
            disabled={editorUnavailable}
            className="btn --tertiary --small --icon-only"
            aria-label={translate('Update metadata')}
            title={translate('Update metadata')}
            onClick={() => editSubscriptionProcessTemplate(row.original)}
          >
            <Pencil size={16}/>
          </button>
          <button
            type="button"
            className="btn --tertiary --small --icon-only"
            aria-label={translate('api.delete.subscription')}
            title={translate('api.delete.subscription')}
            onClick={() => deleteTemplate(row.original)}
          >
            <Trash2 size={16}/>
          </button>
        </div>
      ),
    }),
  ];

  return (
    <Can I={manage} a={TENANT} dispatchError>
      {teamQuery.isError && <p role="alert">{translate('admin.team.load.error')}</p>}
      {teamQuery.isSuccess && !teamQuery.data && (
        <p role="alert">{translate('admin.team.not.found')}</p>
      )}
      <div className = "m-3">
        <button
          className='btn --primary'
          disabled={editorUnavailable}
          onClick={() => {
            editSubscriptionProcessTemplate()
          }
        }>
        <Plus size={16}/>
          {translate('subscriptionProcessTemplates.create.btn.label')}
        </button>
      </div>
      <div>
        <DynamicTable<IProcessTemplate>
          queryKey={QUERY_KEYS.subscriptionProcessTemplates()}
          columns={columns}
          fetchData={fetchProcessTemplates}
        >
        </DynamicTable>
      </div>

    </Can>
  );
};

