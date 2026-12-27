import { MathsPyqsClient } from "../../MathsPyqsClient";

export default async function MathsExamDetailPage({ params }: { params: Promise<{ exam: string }> }) {
  const { exam } = await params;
  return <MathsPyqsClient mode="exam" examName={decodeURIComponent(exam)} />;
}
