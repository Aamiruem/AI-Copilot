import React, { useCallback, useEffect, useRef, useState } from "react";

interface Question {
  title: string;
  body?: React.ReactNode;
  action: string;
  danger?: boolean;
}

/** Skydive's own yes/no dialog: browsers block window.confirm() inside a frame. Render `dialog` once. */
export function useAsk(): [React.ReactNode, (q: Question) => Promise<boolean>] {
  const [open, setOpen] = useState<(Question & { done: (ok: boolean) => void }) | null>(null);
  const ask = useCallback(
    (q: Question) =>
      new Promise<boolean>((resolve) => {
        setOpen({
          ...q,
          done: (ok) => {
            setOpen(null);
            resolve(ok);
          },
        });
      }),
    []
  );
  return [open ? <Dialog {...open} /> : null, ask];
}

const Dialog: React.FC<Question & { done: (ok: boolean) => void }> = ({ title, body, action, danger, done }) => {
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => before?.focus?.();
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") done(false);
    if (e.key !== "Tab" || !box.current) return;
    const buttons = [...box.current.querySelectorAll<HTMLButtonElement>("button")];
    e.preventDefault();
    buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + 1) % buttons.length].focus();
  };
  return (
    <div className="ask-back" onMouseDown={(e) => e.target === e.currentTarget && done(false)}>
      <div className="ask-box" role="alertdialog" aria-modal="true" aria-label={title} ref={box} onKeyDown={onKey}>
        <h3>{title}</h3>
        {body && <div className="ask-body">{body}</div>}
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn" onClick={() => done(false)}>
            Cancel
          </button>
          <button className={`btn ${danger ? "btn-danger" : "btn-primary"}`} onClick={() => done(true)}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
};

export type Notice = { text: string; bad?: boolean } | null;

export const NoticeBar: React.FC<{ notice: Notice; onClose: () => void }> = ({ notice, onClose }) =>
  notice && (
    <div className={`notice ${notice.bad ? "bad" : ""}`} role="status">
      <span>{notice.text}</span>
      <button className="btn btn-sm" onClick={onClose}>
        Close
      </button>
    </div>
  );

export const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";

/** Runs fn now and then every `ms` while the page is visible; never starts a run before the last one has ended. */
export function usePolling(fn: () => Promise<void>, ms: number) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const tick = async () => {
      if (!document.hidden) await latest.current().catch(() => undefined);
      if (alive) timer = window.setTimeout(() => void tick(), ms);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [ms]);
}
