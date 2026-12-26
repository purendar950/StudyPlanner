import { notFound } from "next/navigation";
import { GeneralAwarenessClient } from "../GeneralAwarenessClient";

export default async function GeneralAwarenessSubjectPage({
  params,
}: {
  params: Promise<{ subject: string }>;
}) {
  const { subject } = await params;
  if (!/^[a-z-]+$/.test(subject)) notFound();
  return <GeneralAwarenessClient subjectKey={subject} />;
}
