export type CurrentAffairsTone = "amber" | "emerald" | "blue" | "violet" | "teal";
export type CurrentAffairsIcon = "award" | "trophy" | "globe" | "shield" | "rocket";

export interface CurrentAffairsQuestion {
  id: string;
  q: string;
  options: [string, string, string, string];
  /** Index (0-3) of the correct option. */
  answer: 0 | 1 | 2 | 3;
  solution: string;
}

export interface CurrentAffairsQuiz {
  id: string;
  number: number;
  title: string;
  shortTitle: string;
  subtitle: string;
  icon: CurrentAffairsIcon;
  tone: CurrentAffairsTone;
  questions: CurrentAffairsQuestion[];
}
