import { ReactNode, useContext } from 'react';

import { I18nContext } from '../../../contexts/i18n-context';
import { SideSheet } from '../../utils/SideSheet';

export type NotificationDetailSideSheetProps = {
  onClose: () => void;
  content: ReactNode;
  actions?: (close: () => void) => ReactNode;
};

export const NotificationDetailSideSheet = (props: NotificationDetailSideSheetProps) => {
  const { translate } = useContext(I18nContext);

  return (
    <SideSheet
      title={translate('notifications.page.detail.title')}
      onClose={props.onClose}
      footer={
        props.actions ??
        ((requestClose) => (
          <button type="button" className="btn --secondary" onClick={requestClose}>
            {translate('Close')}
          </button>
        ))
      }
    >
      {props.content}
    </SideSheet>
  );
};
