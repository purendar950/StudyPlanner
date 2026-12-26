import { notFound } from "next/navigation";
import { EnglishPyqsClient } from "../EnglishPyqsClient";

export default async function EnglishPyqsCategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  if (!/^[a-z-]+$/.test(category)) notFound();
  return <EnglishPyqsClient category={category} />;
}
