import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function DashboardDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => dialog.close();
  }, []);

  return <dialog ref={ref} aria-labelledby={id} onCancel={close} onClick={e => {
    if (e.target === e.currentTarget) close();
  }}>
    <div className="dash-dialog-content">
      <div className="dash-row">
        <h2 id={id}>{title}</h2>
        <button className="dash-icon-button" onClick={close} aria-label="Close"><X size={20} /></button>
      </div>
      {children}
    </div>
  </dialog>;
}
