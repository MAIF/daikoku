import { Check, Minus } from 'lucide-react';
import type { ComponentPropsWithRef } from 'react';
import '../../style/components/checkbox.scss';
import classNames from 'classnames';

export type CheckboxProps = Omit<ComponentPropsWithRef<'input'>, 'type'> & {
  variant?: "default" | "small";
  state?: "default" | "checked" | "partial"
};

export const Checkbox = ({ variant = "default", state = "default", ...props }: CheckboxProps) => (
  <span
    className={classNames("checkbox", {
      "--small": variant === 'small'
    })}>
    <input {...props} type="checkbox" />
    {state !== "partial" && <Check size={variant === "default" ? 20 : 14} strokeWidth={2.5} aria-hidden="true" />}
    {state === "partial" && <Minus size={variant === "default" ? 20 : 14} strokeWidth={2.5} aria-hidden="true" />}
  </span>
);
