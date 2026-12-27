import { MathsPyqsClient } from "../../../../MathsPyqsClient";

export default async function MathsTopicExamYearPage({
  params,
}: {
  params: Promise<{ topic: string; exam: string; year: string }>;
}) {
  const { topic, exam, year } = await params;
  return <MathsPyqsClient mode="topic" topicName={decodeURIComponent(topic)}
    examName={decodeURIComponent(exam)} year={decodeURIComponent(year)} />;
}
