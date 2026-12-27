import { MathsPyqsClient } from "../../../MathsPyqsClient";

export default async function MathsTopicYearPage({
  params,
}: {
  params: Promise<{ topic: string; year: string }>;
}) {
  const { topic, year } = await params;
  return <MathsPyqsClient mode="topic" topicName={decodeURIComponent(topic)} year={decodeURIComponent(year)} />;
}
