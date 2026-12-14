import classNames from 'classnames';
import { CircleCheckBig, Info, OctagonX, TriangleAlert, } from 'lucide-react';
import { PropsWithChildren, ReactNode, useContext } from 'react';

import { I18nContext } from '../../contexts';

type InfoCalloutProps = {
  title?: string;
  variant?: 'info' | 'warning' | 'danger' | 'success';
  className?: string
};

export const Callout = ({variant = 'info', title, children, className}: PropsWithChildren<InfoCalloutProps>) => {
  const { translate } = useContext(I18nContext);

  let Icon = Info
  if (variant === 'warning' ) {
    Icon = TriangleAlert
  } else if (variant === 'success') {
    Icon = CircleCheckBig
  } else if (variant === 'danger') {
    Icon = OctagonX
  }

  return (
    <div className={classNames('info-callout', className, { 
      '--warning': variant === 'warning',
      '--danger': variant === 'danger',
      '--success': variant === 'success',
      '--info': variant === 'success'
      })} role="note">
      <div className="info-callout__icon">
        <Icon size={20} aria-hidden="true" />
      </div>

      <div className="info-callout__body">
        <p className="info-callout__title">
          {title ?? translate(`callout.${variant}.default.title`)}
        </p>
        <div>{children}</div>
      </div>
    </div>
  );
};
