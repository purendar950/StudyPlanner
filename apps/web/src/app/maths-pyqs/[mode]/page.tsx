import { notFound } from "next/navigation";
import { MathsPyqsClient } from "../MathsPyqsClient";

export default async function MathsPyqsModePage({ params }: { params: Promise<{ mode: string }> }) {
  const { mode } = await params;
  if (mode !== "exam" && mode !== "topic") notFound();
  return <MathsPyqsClient mode={mode} />;
}
