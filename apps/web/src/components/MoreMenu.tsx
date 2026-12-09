import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Ellipsis } from 'lucide-react';

export function MoreMenu({ children }: { children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current!;
    const panel = popup.current!;
    const position = () => {
      const anchor = button.getBoundingClientRect();
      const gap = 6;
      const margin = 8;
      const above = anchor.top - gap - margin;
      const below = window.innerHeight - anchor.bottom - gap - margin;
      const naturalHeight = panel.scrollHeight + panel.offsetHeight - panel.clientHeight;
      const opensUp = above >= naturalHeight || above >= below;
      panel.style.maxHeight = `${Math.max(0, opensUp ? above : below)}px`;
      panel.style.left = `${Math.max(margin, Math.min(anchor.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - margin))}px`;
      panel.style.top = `${opensUp ? anchor.top - gap - panel.offsetHeight : anchor.bottom + gap}px`;
    };
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!button.contains(target) && !panel.contains(target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.focus();
      }
    };
    position();
    panel.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const resizeObserver = new ResizeObserver(position);
    resizeObserver.observe(button);
    resizeObserver.observe(panel);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <div className="more-menu">
      <button type="button" className="more-menu-trigger" ref={trigger} aria-label="更多操作" title="更多操作" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        更多 <Ellipsis size={18} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div id={id} className="more-menu-items" ref={popup} onClick={(event) => {
          if ((event.target as Element).closest('button:not(:disabled)')) {
            setOpen(false);
            trigger.current?.focus({ preventScroll: true });
          }
        }}>
          {children}
        </div>,
        document.body,
      )}
    </div>
  );
}
