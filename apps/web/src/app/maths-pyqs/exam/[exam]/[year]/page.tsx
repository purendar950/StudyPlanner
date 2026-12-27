import { MathsPyqsClient } from "../../../MathsPyqsClient";

export default async function MathsExamYearPage({
  params,
}: {
  params: Promise<{ exam: string; year: string }>;
}) {
  const { exam, year } = await params;
  return <MathsPyqsClient mode="exam" examName={decodeURIComponent(exam)} year={decodeURIComponent(year)} />;
}
