import { notFound } from "next/navigation";
import { GeneralAwarenessClient } from "../../GeneralAwarenessClient";

export default async function GeneralAwarenessGroupPage({
  params,
}: {
  params: Promise<{ subject: string; group: string }>;
}) {
  const { subject, group } = await params;
  if (!/^[a-z-]+$/.test(subject) || !/^[a-z0-9-]+$/.test(group)) notFound();
  return <GeneralAwarenessClient subjectKey={subject} groupSlug={group} />;
}
