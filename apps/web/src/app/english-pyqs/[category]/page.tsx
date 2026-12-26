import { EnglishDirectory } from "../EnglishDirectory";

export default async function EnglishPyqsCategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  return <EnglishDirectory category={category} />;
}
