import { notFound } from "next/navigation";
import { EnglishPyqsClient } from "../../EnglishPyqsClient";

export default async function EnglishPyqsSubPage({
  params,
}: {
  params: Promise<{ category: string; subcategory: string }>;
}) {
  const { category, subcategory } = await params;
  if (!/^[a-z-]+$/.test(category) || !/^[a-z0-9-]+$/.test(subcategory)) notFound();
  return <EnglishPyqsClient key={category + "/" + subcategory} category={category} subcategory={subcategory} />;
}
