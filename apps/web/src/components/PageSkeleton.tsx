type Props = {
  title: string;
  inline?: boolean;
  search?: boolean;
  rows?: number;
};

export function PageSkeleton({ title, inline, search, rows = 6 }: Props) {
  return (
    <div role="status" className={inline ? "sp-loading" : "sp-loading mmh-wrap"}>
      {!inline && <div className="sp-loading-title" aria-hidden="true">{title}</div>}
      <div className="sp-loading-caption">Loading {title}…</div>
      {search && <div className="sp-loading-search" aria-hidden="true"><i /></div>}
      <div className="mmh-nav-list" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <div className="sp-loading-card" key={index}>
            <i />
            <span><i /><i /></span>
          </div>
        ))}
      </div>
    </div>
  );
}
