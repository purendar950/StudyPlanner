import { notFound } from "next/navigation";
import { GeneralAwarenessClient } from "../../../GeneralAwarenessClient";

export default async function GeneralAwarenessTopicPage({
  params,
}: {
  params: Promise<{ subject: string; group: string; topic: string }>;
}) {
  const { subject, group, topic } = await params;
  if (!/^[a-z-]+$/.test(subject) || !/^[a-z0-9-]+$/.test(group) || !/^[a-z0-9-]+$/.test(topic)) notFound();
  return <GeneralAwarenessClient subjectKey={subject} groupSlug={group} topicSlug={topic} />;
}
