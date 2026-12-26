import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "General Awareness — StudyPlanner",
  description: "General Awareness study tool for SSC & Railway exams.",
};

export default function GeneralAwarenessPage() {
  return (
    <div className="spca ca-digest">
      <header className="spca-head">
        <div>
          <h1>General Awareness</h1>
          <p className="spca-sub">Polity · History · Geography · Economy · Science · Static GK</p>
        </div>
      </header>
    </div>
  );
}
