import { MathsPyqsClient } from "../../MathsPyqsClient";

export default async function MathsTopicDetailPage({ params }: { params: Promise<{ topic: string }> }) {
  const { topic } = await params;
  return <MathsPyqsClient mode="topic" topicName={decodeURIComponent(topic)} />;
}
