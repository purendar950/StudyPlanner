import "./mock-cards.css";

function MockPlaceholder() {
  return <div className="mmh-mock-card">
    <div className="mmh-mc-top">
      <div className="mmh-mc-info"><i /><i /></div>
      <i className="mb-placeholder-action" />
    </div>
    <div className="mmh-mc-foot"><i /><i /></div>
  </div>;
}

export function MockListSkeleton() {
  return <div className="sp-loading mb-loading" role="status">
    <div className="spca-sub">Loading questions…</div>
    <div className="mb-mocks" aria-hidden="true">
      <div className="mmh-rec-heading"><i /></div>
      <MockPlaceholder />
      <div className="mmh-divider"><i /></div>
      <div className="mmh-mock-list">
        {Array.from({ length: 5 }, (_, i) => <MockPlaceholder key={i} />)}
      </div>
    </div>
  </div>;
}
