import { useQueryClient } from '@tanstack/react-query';
import { useContext } from 'react';
import { toast } from 'sonner';

import { I18nContext } from '../../../../contexts';
import * as Services from '../../../../services';
import { IApi, isError, ITeamSimple, IUsagePlan, IAccessScopedUsagePlan, ResponseError } from '../../../../types';
import { ApiRedoc, ApiTest, TestingKeyOption } from '../../api';
import { useSharedEnvironment } from './sharedEnvironment';

export type EnvironmentScopedTabId = 'swagger' | 'testing';

type EnvironmentScopedTabProps = {
  tab: EnvironmentScopedTabId;
  api: IApi;
  ownerTeam: ITeamSimple;
  environments: Array<IAccessScopedUsagePlan>;
  subscriptionKeys: Array<TestingKeyOption>;
};

export const EnvironmentScopedTab = ({ tab, api, ownerTeam, environments, subscriptionKeys }: EnvironmentScopedTabProps) => {
  const { translate } = useContext(I18nContext);
  const queryClient = useQueryClient();

  const { environment } = useSharedEnvironment(environments, tab);

  if (!environment) {
    return (
      <div className="alert alert-info" role="status">
        {translate('api.editor.environment.none')}
      </div>
    );
  }

  const savePlan = (plan: IAccessScopedUsagePlan) =>
    Services.updateVisiblePlan(ownerTeam._id, api._id, api.currentVersion, environment, plan)
      .then<IUsagePlan | ResponseError>((response) => {
        if (isError(response)) {
          toast.error(response.error);
          return response;
        }

        return queryClient.invalidateQueries({ queryKey: ['plans'] }).then(() => {
          toast.success(translate('update.plan.successful.toast.label'));
          return response;
        });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        toast.error(message);
        return { error: message };
      });

  const swaggerUrl = `/api/teams/${ownerTeam._id}/apis/${api._id}/${api.currentVersion}/plans/${environment._id}/swagger`;

  return (
    <div className="d-flex flex-column">
      {tab === 'swagger' && (
        <ApiRedoc
          key={environment._id}
          save={savePlan}
          entity={environment}
          ownerTeam={ownerTeam}
          swaggerUrl={swaggerUrl}
          swaggerConf={environment.swagger}
        />
      )}

      {tab === 'testing' && (
        <ApiTest
          key={JSON.stringify([environment._id, environment.swagger, environment.testing])}
          _id={api._id}
          testing={environment.testing}
          swagger={environment.swagger}
          swaggerUrl={swaggerUrl}
          callUrl={`/api/teams/${ownerTeam._id}/testing/${api._id}/plans/${environment._id}/call`}
          ownerTeam={ownerTeam}
          entity={environment}
          save={savePlan}
          subscriptionKeys={subscriptionKeys.filter((key) => key.plan === environment._id)}
        />
      )}
    </div>
  );
};
