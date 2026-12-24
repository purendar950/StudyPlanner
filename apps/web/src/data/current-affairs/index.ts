import type { CurrentAffairsQuiz } from "./types";
import { awardsQuiz } from "./awards-2026";
import { sportsQuiz } from "./sports-2026";
import { summitsQuiz } from "./summits-reports-days";
import { defenceQuiz } from "./defence-appointments";
import { spaceQuiz } from "./space-missiles-technology";

export type {
  CurrentAffairsIcon,
  CurrentAffairsQuestion,
  CurrentAffairsQuiz,
  CurrentAffairsTone,
} from "./types";

export const CURRENT_AFFAIRS_QUIZZES: CurrentAffairsQuiz[] = [
  awardsQuiz,
  sportsQuiz,
  summitsQuiz,
  defenceQuiz,
  spaceQuiz,
];

export const CURRENT_AFFAIRS_TOTAL_QUESTIONS = CURRENT_AFFAIRS_QUIZZES.reduce(
  (sum, quiz) => sum + quiz.questions.length,
  0
);

export function getCurrentAffairsQuiz(id: string): CurrentAffairsQuiz | undefined {
  return CURRENT_AFFAIRS_QUIZZES.find((quiz) => quiz.id === id);
}
