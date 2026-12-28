import {archive} from "@/data/current-affairs/archive";
import {buildDaily} from "./daily-core";
export { practice, editionQuestions, quizCount, type Article, type PracticeQuestion } from "./daily-core";

export const {articles, editions, dates} = buildDaily(archive);
