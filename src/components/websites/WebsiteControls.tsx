import { useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import { WebsiteIcon, type WebsiteIconName } from "./WebsiteIcon";
import styles from "./WebsiteEditor.module.css";

export function WebsiteIconButton({
  icon,
  label,
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: WebsiteIconName;
  label: string;
  children?: ReactNode;
}) {
  return (
    <span className={styles.tooltip} data-tooltip={props.title || label}>
      <button
        type="button"
        {...props}
        aria-label={label}
        title={props.title || label}
        className={`${styles.iconButton} ${className}`}
      >
        <WebsiteIcon name={icon} />
        {children}
      </button>
    </span>
  );
}

export function WebsiteDeviceSwitch({
  mobile,
  onChange,
  preview = false,
}: {
  mobile: boolean;
  onChange: (mobile: boolean) => void;
  preview?: boolean;
}) {
  return (
    <div
      className={styles.devices}
      role="group"
      aria-label={preview ? "Dispositivo de vista previa" : "Tamaño del lienzo"}
    >
      <WebsiteIconButton
        icon="desktop"
        label="Computadora"
        title="Vista de computadora"
        aria-pressed={!mobile}
        onClick={() => onChange(false)}
      >
        {preview && <span>Computadora</span>}
      </WebsiteIconButton>
      <WebsiteIconButton
        icon="phone"
        label="Celular"
        title={preview ? "Vista de celular (390 px)" : "Vista de celular"}
        aria-pressed={mobile}
        onClick={() => onChange(true)}
      >
        {preview && <span>Celular</span>}
      </WebsiteIconButton>
    </div>
  );
}

export function WebsiteColorField({
  label,
  value,
  onChange,
  emptyLabel = "Sin fondo",
  fallbackValue = "#ffffff",
}: {
  label: string;
  value: string | null;
  onChange: (value: string) => void;
  emptyLabel?: string;
  fallbackValue?: string;
}) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <span className={styles.colorControl}>
        <input
          type="color"
          aria-label={label}
          value={(value ?? fallbackValue).slice(0, 7)}
          onInput={(event) => onChange(event.currentTarget.value)}
        />
        <span aria-hidden="true">
          {value ? value.slice(0, 7).toUpperCase() : emptyLabel}
        </span>
      </span>
    </label>
  );
}

export function WebsiteSegments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon: WebsiteIconName }[];
  onChange: (value: T) => void;
}) {
  const labelId = useId();
  return (
    <div className={styles.field}>
      <span id={labelId}>{label}</span>
      <div className={styles.segmented} role="group" aria-labelledby={labelId}>
        {options.map((option) => (
          <WebsiteIconButton
            key={option.value}
            icon={option.icon}
            label={`${label}: ${option.label}`}
            title={option.label}
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
          />
        ))}
      </div>
    </div>
  );
}
