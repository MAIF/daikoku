import { FormRef } from '@maif/react-forms';
import { useQuery } from '@tanstack/react-query';
import { useContext, useRef } from 'react';

import { QUERY_KEYS } from '../../../../constants/queryKeys';
import { I18nContext } from '../../../../contexts';
import * as Services from '../../../../services';
import { IWithSwagger, isError } from '../../../../types';
import { TeamApiSwagger } from '../../../backoffice/apis/TeamApiSwagger';
import { Callout, SideSheet, SideSheetActions, Spinner } from '../../../utils';

type SpecificationSideSheetProps<T extends IWithSwagger> = {
  entity: T;
  swaggerUrl: string;
  save: (entity: T) => Promise<unknown>;
  onClose: () => void;
};

export const SpecificationSideSheet = <T extends IWithSwagger>(props: SpecificationSideSheetProps<T>) => {
  const { translate } = useContext(I18nContext);

  const formRef = useRef<FormRef | undefined>(undefined);
  const headersUrl = `${props.swaggerUrl.split('?')[0]}/headers`;
  const headersQuery = useQuery({
    queryKey: QUERY_KEYS.swaggerHeaders(headersUrl),
    queryFn: async () => {
      const response = await Services.getSwaggerHeaders(headersUrl);
      if (isError(response)) {
        throw new Error(response.error);
      }
      return response.headers;
    },
  });

  const entity = props.entity.swagger
    ? {
        ...props.entity,
        swagger: { ...props.entity.swagger, headers: headersQuery.data },
      }
    : props.entity;

  return (
    <SideSheet
      title={translate('api.home.spec.right.panel.title')}
      size="wide"
      onClose={props.onClose}
      isDirty={() => !!formRef.current?.methods.formState.isDirty}
      footer={(requestClose) => (
        <SideSheetActions onCancel={requestClose} onSave={() => formRef.current?.handleSubmit()} />
      )}
    >
      {headersQuery.isLoading && <Spinner />}
      {headersQuery.isError && (
        <Callout variant="danger">
          {translate('swagger.headers.load.error')}
          <button type="button" className="btn --secondary ms-2" onClick={() => headersQuery.refetch()}>
            {translate('keyring.requests.retry')}
          </button>
        </Callout>
      )}
      {headersQuery.isSuccess && (
        <TeamApiSwagger
          value={entity}
          reference={formRef}
          save={(updatedEntity) => props.save(updatedEntity).then(props.onClose)}
        />
      )}
    </SideSheet>
  );
};
