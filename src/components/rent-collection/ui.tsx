"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertIcon, CheckIcon, XIcon } from "@/components/rent-collection/icons";
import { statusLabel } from "@/lib/format";

export interface ToastState {
  id: number;
  type: "success" | "error" | "info";
  title: string;
  message?: string;
}

export function Toast({
  toast,
  onDismiss,
}: {
  toast: ToastState | null;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(onDismiss, 5000);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) {
    return null;
  }

  return (
    <div className="rc-toast-wrap" aria-live="polite" aria-atomic="true">
      <div className={`rc-toast is-${toast.type}`}>
        <div className="rc-toast-icon">
          {toast.type === "success" ? (
            <CheckIcon size={15} />
          ) : toast.type === "error" ? (
            <AlertIcon size={15} />
          ) : (
            <AlertIcon size={15} />
          )}
        </div>
        <div className="rc-toast-copy">
          <div className="rc-toast-title">{toast.title}</div>
          {toast.message ? (
            <div className="rc-toast-message">{toast.message}</div>
          ) : null}
        </div>
        <button
          type="button"
          className="rc-toast-close"
          onClick={onDismiss}
          aria-label="Dismiss notification"
        >
          <XIcon size={14} />
        </button>
      </div>
    </div>
  );
}

export function Modal({
  open,
  title,
  description,
  children,
  footer,
  onClose,
  wide = false,
}: {
  open: boolean;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    const focusTimer = window.setTimeout(() => {
      const focusable = dialogRef.current?.querySelector<HTMLElement>(
        "input, select, textarea, button",
      );
      focusable?.focus();
    }, 40);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(focusTimer);
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      className="rc-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={`rc-modal${wide ? " rc-modal-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
      >
        <div className="rc-modal-head">
          <div className="rc-modal-head-copy">
            <h2 className="rc-modal-title" id={titleId}>
              {title}
            </h2>
            {description ? (
              <p className="rc-modal-sub" id={descriptionId}>
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="rc-modal-close"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <XIcon size={15} />
          </button>
        </div>
        <div className="rc-modal-body">{children}</div>
        {footer ? <div className="rc-modal-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`rc-badge is-${status}`}>{statusLabel(status)}</span>
  );
}

export function EmptyState({
  icon,
  title,
  copy,
  action,
}: {
  icon: ReactNode;
  title: string;
  copy: string;
  action?: ReactNode;
}) {
  return (
    <div className="rc-empty">
      <div className="rc-empty-icon">{icon}</div>
      <h3 className="rc-empty-title">{title}</h3>
      <p className="rc-empty-copy">{copy}</p>
      {action}
    </div>
  );
}

export function LoadingPanel({ rows = 3 }: { rows?: number }) {
  return (
    <div className="rc-loading-panel" aria-label="Loading">
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          className="rc-skeleton"
          style={{
            height: index === 0 ? 19 : 13,
            width: index === 0 ? "38%" : `${72 - index * 9}%`,
          }}
        />
      ))}
    </div>
  );
}
