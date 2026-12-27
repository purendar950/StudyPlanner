import { MathsPyqsClient } from "../../../MathsPyqsClient";

export default async function MathsTopicExamPage({
  params,
}: {
  params: Promise<{ topic: string; exam: string }>;
}) {
  const { topic, exam } = await params;
  return <MathsPyqsClient mode="topic" topicName={decodeURIComponent(topic)} examName={decodeURIComponent(exam)} />;
}
