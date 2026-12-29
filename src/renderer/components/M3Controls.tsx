import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function M3SectionHeader({ children }: { children: ReactNode }) {
  return <h2 className="m3-section-head">{children}</h2>;
}

export function M3ListGroup({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={`m3-list-group ${className}`.trim()}>{children}</div>;
}

function M3CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function M3Switch({
  checked,
  disabled = false,
}: {
  checked: boolean;
  disabled?: boolean;
}) {
  return (
    <span
      className={`m3-switch ${checked ? 'on' : ''} ${disabled ? 'disabled' : ''}`}
      aria-hidden="true"
    >
      <span className="m3-switch-thumb">
        {checked && (
          <span className="m3-switch-check">
            <M3CheckIcon size={13} />
          </span>
        )}
      </span>
    </span>
  );
}

export function M3SwitchBanner({
  label,
  checked,
  disabled = false,
  onToggle,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className={`m3-switch-banner ${checked ? 'on' : ''}`}
      onClick={onToggle}
    >
      <span className="m3-switch-label">{label}</span>
      <M3Switch checked={checked} disabled={disabled} />
    </button>
  );
}

export function M3SwitchRow({
  title,
  subtitle,
  icon,
  checked,
  disabled = false,
  onToggle,
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className="m3-item m3-switch-row"
      onClick={onToggle}
    >
      {icon && <span className="m3-row-icon">{icon}</span>}
      <span className="m3-row-text">
        <span className="m3-row-title">{title}</span>
        {subtitle && <span className="m3-row-sub">{subtitle}</span>}
      </span>
      <M3Switch checked={checked} disabled={disabled} />
    </button>
  );
}

export function M3SegmentedButtons<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
  ariaLabel?: string;
}) {
  return (
    <div className="m3-seg-group" role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`m3-seg-btn ${active ? 'active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {active && <M3CheckIcon size={13} />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export type M3ButtonVariant = 'filled' | 'tonal' | 'outlined' | 'danger';

export function M3Button({
  variant = 'tonal',
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: M3ButtonVariant;
}) {
  return (
    <button
      type={type}
      className={`m3-btn m3-btn-${variant} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export function M3LinearProgress({ percent }: { percent: number }) {
  const safe = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  return (
    <div className="m3-progress-wrap" role="progressbar" aria-valuenow={Math.round(safe)} aria-valuemin={0} aria-valuemax={100}>
      <div
        className="m3-progress-active"
        style={{ width: safe > 0 ? `max(8px, calc(${safe}% - 3px))` : '0px' }}
      />
      <div
        className="m3-progress-inactive"
        style={{ width: safe < 100 ? `max(0px, calc(${100 - safe}% - 3px))` : '0px' }}
      >
        {safe < 98 && <span className="m3-progress-dot" />}
      </div>
    </div>
  );
}
