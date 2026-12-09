import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { TIME_CONTROLS } from '@xq/core';

export function TimeControlPicker({ value, onChange, disabled }: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<(HTMLButtonElement | null)[]>([]);
  const selectedIndex = TIME_CONTROLS.findIndex((control) => control.key === value);

  useEffect(() => {
    if (!open) return;
    options.current[selectedIndex]?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open, selectedIndex]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const focusOption = (index: number) => {
    options.current[(index + TIME_CONTROLS.length) % TIME_CONTROLS.length]?.focus();
  };

  const onOptionKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusOption(index + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusOption(event.key === 'Home' ? 0 : TIME_CONTROLS.length - 1);
    } else if (event.key === 'Escape') {
      setOpen(false);
      trigger.current?.focus();
    }
  };

  return (
    <div
      className="time-control-picker"
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        type="button"
        className="time-control-trigger"
        ref={trigger}
        data-value={value}
        aria-label="选择时限"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
          } else if (event.key === 'Escape') setOpen(false);
        }}
      >
        <span>{TIME_CONTROLS[selectedIndex]?.label}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      {open && (
        <div className="time-control-options" id={menuId} role="menu" aria-label="时限">
          {TIME_CONTROLS.map((control, index) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={control.key === value}
              data-value={control.key}
              key={control.key}
              ref={(element) => { options.current[index] = element; }}
              onKeyDown={(event) => onOptionKeyDown(event, index)}
              onClick={() => {
                onChange(control.key);
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <span className="time-control-check">{control.key === value && <Check size={16} aria-hidden="true" />}</span>
              <span>{control.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
