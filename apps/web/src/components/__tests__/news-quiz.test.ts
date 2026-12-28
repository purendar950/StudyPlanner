import { expect, it } from "vitest";
import { articles } from "../current-affairs/daily-editions";
import { assembleNewsQuiz, sampleNews } from "../current-affairs/news-quiz";
import { escapeHtml } from "../current-affairs/monthly-utils";
import type { QuizQuestion } from "@/lib/types";

const section = "science-technology";
const science = articles.filter(a=>a.topicSlug===section && a.newsMonth.startsWith("2026"));
function group(items:typeof articles) {
  const counts = new Map<string,number>();
  for (const item of items) counts.set(item.newsMonth,(counts.get(item.newsMonth)??0)+1);
  return Array.from(counts,([month,count])=>({month,count}));
}

it("covers disjoint months, preserves specific search matches and balances short samples",()=>{
  const months = group(science).filter(m=>["2026-01","2026-03"].includes(m.month));
  const both = sampleNews({months,section},500);
  expect(both).toHaveLength(months[0].count + months[1].count);
  expect(both.every(a=>a.topicSlug===section && months.some(m=>m.month===a.newsMonth))).toBe(true);
  expect(new Set(both.map(a=>a.id)).size).toEqual(both.length);
  expect(new Set(sampleNews({months,section},2).map(a=>a.newsMonth)).size).toEqual(2);
  const filtered = science.filter(a=>a.summary.includes("ISRO"));
  const exact={months:group(filtered),articleIds:filtered.map(a=>a.id),section};
  expect(new Set(sampleNews(exact,500).map(a=>a.id))).toEqual(new Set(exact.articleIds));
  expect(()=>sampleNews({...exact,articleIds:[]},20)).toThrow(/archive has changed/);
});

it("builds a complete quiz for every archive month, with four choices and a verifiable answer for each article",()=>{
  const quiz=assembleNewsQuiz({months:group(articles)},"All current affairs",articles.length);
  const questions=quiz.sections["Current Affairs"] as QuizQuestion[];
  expect(questions).toHaveLength(articles.length);
  const sources=new Map(articles.map(a=>["ca_"+a.id,a]));
  const invalid=questions.filter(q=>{
    const source=sources.get(q.quid)!;
    const options=[q.option_1.en,q.option_2.en,q.option_3.en,q.option_4.en];
    const answer=options[Number(q.answer)-1];
    const original=escapeHtml(source.summary);
    return options.some(o=>!o.trim()) || new Set(options).size!==4 ||
      !q.question.en.includes("____") || q.question.en.replace("Fill in the blank. ","").replace("____",answer)!==original ||
      !q.solution_text.en.startsWith(original);
  });
  expect(invalid.slice(0,3)).toEqual([]);
  expect(new Set(questions.map(q=>q.quid)).size).toBe(articles.length);
});
