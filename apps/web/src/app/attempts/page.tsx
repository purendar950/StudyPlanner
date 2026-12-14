import { getQuizLookupIndex } from "@/lib/catalog-server";
import { AttemptsClient } from "@/components/AttemptsClient";

export const dynamic = "force-dynamic";

export default function AttemptsPage() {
  const quizIndex = getQuizLookupIndex();
  return <AttemptsClient quizIndex={quizIndex} />;
}
