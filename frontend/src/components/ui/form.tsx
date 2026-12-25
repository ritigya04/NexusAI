"use client";

import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown } from "lucide-react";
import {
  Children,
  forwardRef,
  isValidElement,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";

import { cn } from "@/lib/utils";

const control =
  "w-full rounded-md border border-line bg-surface-2/60 px-3 text-sm text-fg shadow-edge placeholder:text-fg-subtle transition-[border-color,box-shadow] hover:border-line-strong focus:border-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] focus:outline-none disabled:opacity-60 aria-[invalid=true]:border-danger sm:text-[13px]";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props },
  ref,
) {
  return <input ref={ref} className={cn(control, "h-11 sm:h-9", className)} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return <textarea ref={ref} className={cn(control, "py-2 leading-relaxed", className)} {...props} />;
  },
);

type Option = { value: string; label: ReactNode; disabled?: boolean };

/** Reads <option> children (also inside fragments and arrays), so call sites keep native-select markup. */
function readOptions(children: ReactNode): Option[] {
  const out: Option[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const el = child as ReactElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>;
    if (el.type === "option") out.push({ value: String(el.props.value ?? ""), label: el.props.children, disabled: el.props.disabled });
    else if (el.props.children) out.push(...readOptions(el.props.children));
  });
  return out;
}

/**
 * A styled single-choice picker with the native select's API (value, onChange(e.target.value), <option>
 * children), built on Radix's menu: keyboard navigation, typeahead, focus return and screen-reader roles.
 */
export function Select({
  value,
  onChange,
  children,
  className,
  id,
  disabled,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
}: {
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  children: ReactNode;
  className?: string;
  id?: string;
  disabled?: boolean;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
}) {
  const options = readOptions(children);
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild disabled={disabled}>
        <button
          type="button"
          id={id}
          aria-label={ariaLabel}
          data-invalid={ariaInvalid ? "true" : undefined}
          className={cn(control, "group data-[invalid=true]:border-danger inline-flex h-11 items-center justify-between gap-2 text-left sm:h-9", className)}
        >
          <span className="min-w-0 truncate">{current?.label}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-fg-subtle transition-transform duration-200 group-data-[state=open]:rotate-180" aria-hidden />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="glass-blur z-[60] max-h-72 min-w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto rounded-lg p-1 shadow-xl shadow-black/30 motion-safe:animate-[nexus-fade-up_120ms_ease-out]"
        >
          <Dropdown.RadioGroup value={value} onValueChange={(v) => onChange({ target: { value: v } })}>
            {options.map((o) => (
              <Dropdown.RadioItem
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                className="relative flex min-h-11 cursor-default items-center rounded-md pr-3 pl-8 text-[13px] text-fg-muted outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent/10 data-[highlighted]:text-fg data-[state=checked]:font-medium data-[state=checked]:text-fg sm:min-h-9"
              >
                <Dropdown.ItemIndicator className="absolute left-2.5 inline-flex">
                  <Check className="h-3.5 w-3.5 text-accent" aria-hidden />
                </Dropdown.ItemIndicator>
                {o.label}
              </Dropdown.RadioItem>
            ))}
          </Dropdown.RadioGroup>
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-fg">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-fg-subtle">{hint}</p>
      ) : null}
    </div>
  );
}
