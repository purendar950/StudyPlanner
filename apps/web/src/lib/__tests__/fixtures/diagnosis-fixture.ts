import { buildTestAnalysis } from "@/lib/analysis";
import type { QuizQuestion, RankSummary } from "@/lib/types";

/** A UP-Police-Computer-Operator-like mock: GA fully skipped, Reasoning mostly skipped, Computer attempted. */
export function makeMock(seed = 7) {
  let s = seed;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const lt = (en: string) => ({ en, hi: "" });
  const sections: Record<string, QuizQuestion[]> = {};
  const answers: Record<string, string> = {};
  const qTime: Record<string, number> = {};
  const plan: Array<[string, string[], number, (i: number) => "r" | "w" | "s"]> = [
    ["General Awareness", ["General Awareness: History", "General Awareness: Polity", "General Awareness: Geography", "General Awareness: Current Affairs"], 25, () => "s"],
    ["Mental Reasoning and Intelligence", ["Reasoning: Coding-Decoding", "Reasoning: Blood Relations", "Reasoning: Series"], 25, (i) => (i < 4 ? (i % 2 ? "w" : "r") : "s")],
    [
      "Computer",
      ["Computer: MS Excel", "Computer: Networking", "Computer: Operating System", "Computer: Computer Fundamentals", "Computer: Internet & Security"],
      50,
      (i) => {
        const x = rnd();
        if (i % 5 === 1) return x < 0.35 ? "r" : x < 0.8 ? "w" : "s"; // Networking weak
        return x < 0.72 ? "r" : x < 0.9 ? "w" : "s";
      },
    ],
  ];
  const stems = [
    "Which of the following is NOT a valid Excel function?",
    "Which layer of the OSI model is responsible for routing?",
    "Which shortcut key is used to create a new folder in Windows?",
    "What is the full form of BIOS?",
    "Which protocol is used to send email?",
    "Consider the following statements about RAM and ROM.",
  ];
  let id = 0;
  for (const [sec, topics, n, pick] of plan) {
    sections[sec] = [];
    for (let i = 0; i < n; i++) {
      id++;
      const qid = `q${id}`;
      const ans = String(1 + (id % 4));
      sections[sec].push({
        id: qid,
        quid: qid,
        topic: topics[i % topics.length],
        question: lt(`${stems[id % stems.length]} (${sec} #${i + 1})`),
        option_1: lt("Option A"),
        option_2: lt("Option B"),
        option_3: lt("Option C"),
        option_4: lt("Option D"),
        answer: ans,
        solution_text: lt("Because the standard definition says so."),
        correct_score: 2,
        negative_score: 0.5,
      });
      const st = pick(i);
      if (st === "r") {
        answers[qid] = ans;
        qTime[qid] = 8 + Math.round(rnd() * 60);
      } else if (st === "w") {
        answers[qid] = String(1 + ((id + 1) % 4));
        qTime[qid] = 4 + Math.round(rnd() * 50);
      } else qTime[qid] = Math.round(rnd() * 6);
    }
  }
  const sectionNames = Object.keys(sections);
  const all = sectionNames.flatMap((k) => sections[k]);
  const correct = all.filter((q) => answers[q.id] === q.answer).length;
  const wrong = all.filter((q) => answers[q.id] && answers[q.id] !== q.answer).length;
  const score = correct * 2 - wrong * 0.5;
  const maxScore = all.length * 2;
  const rankData: RankSummary = { rank: 0, percentile: "", total: 0, avgScore: null };
  const analysis = buildTestAnalysis({ sectionNames, sections, answers, qTime, rankData, score, maxScore, correct, wrong });
  return { sections, sectionNames, answers, qTime, analysis, score, maxScore, correct, wrong, rankData };
}
