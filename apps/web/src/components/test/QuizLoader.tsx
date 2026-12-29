"use client";

export function QuizLoader({
  title,
  qs,
  mins,
  marks,
  progress = 22,
  status = "Preparing your test...",
  error = "",
  onRetry,
  onBack,
  help,
  backLabel = "Back",
}: {
  title: string;
  qs?: number;
  mins?: number;
  marks?: number;
  progress?: number;
  status?: string;
  error?: string;
  onRetry?: () => void;
  onBack?: () => void;
  help?: React.ReactNode;
  backLabel?: string;
}) {
  const chips: string[] = [];
  if (qs && qs > 0) chips.push(`${qs} Questions`);
  if (mins && mins > 0) chips.push(`${mins} Minutes`);
  if (marks && marks > 0) chips.push(`${Number.isInteger(marks) ? marks : Number(marks.toFixed(1))} Marks`);

  const clampedPct = Math.max(6, Math.min(100, progress));

  return (
    <div className="sp-ld-overlay" role="status" aria-live="polite">
      <div className="sp-ld">
        <div className="sp-ld-logo">
          <div className="sp-ld-ring" />
          <div className="sp-ld-disc" />
          <img src="/icon.svg" alt="StudyPlanner" width={97} height={97} />
        </div>

        <div className="sp-ld-brand">
          Study <b>Planner</b>
        </div>
        <div className="sp-ld-tag">PRACTICE TO PERFECTION</div>

        <div className="sp-ld-dots" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>

        {title && <h1 className="sp-ld-title">{title}</h1>}

        {chips.length > 0 && (
          <div className="sp-ld-chips">
            {chips.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        )}

        {!error ? (
          <>
            <div className="sp-ld-bar">
              <div style={{ width: `${clampedPct}%` }} />
            </div>
            <div className="sp-ld-status">{status}</div>
          </>
        ) : (
          <div className="sp-ld-error-box">
            <p className="sp-ld-error-msg">{error}</p>
            <div className="sp-ld-error-actions">
              {help}
              {onRetry && (
                <button type="button" className="sp-btn sp-btn-primary" onClick={onRetry}>
                  Retry
                </button>
              )}
              {onBack && (
                <button type="button" className="sp-btn" onClick={onBack}>
                  ← {backLabel}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
