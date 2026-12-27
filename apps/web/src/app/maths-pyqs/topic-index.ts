import type { BoardData, ExamNode } from "./MathsPyqsClient";
import changes from "./topic-moves.json";

export type Board = keyof typeof changes;

// Rebuild both topic views from the original paper listings. A question can
// appear in multiple papers. Move every occurrence and keep examTree intact.
export function correctTopics(data: BoardData, board: Board): BoardData {
  const targets = new Map<string, string>();
  const topics = new Map(data.topicTree.map(t => [t.name, { ...t, total: 0, questions: 0, exams: [] as ExamNode[] }]));
  for (const [name, ids] of Object.entries(changes[board])) {
    if (topics.has(name)) for (const id of ids) targets.set(id, name);
  }
  const topicTree = [...topics.values()];
  // Process original groups first to preserve the order of existing exam links.
  const exams = new Map<string, ExamNode>();
  const years = new Map<string, ExamNode["years"][number]>();
  type Mock = ExamNode["years"][number]["mocks"][number];
  const papers = new Map<string, Mock>();
  for (const moved of [false, true]) {
    for (const src of data.topicTree) for (const e of src.exams) for (const y of e.years) for (const m of y.mocks) {
      for (const id of m.ids) {
        const name = targets.get(id) ?? src.name;
        if ((name !== src.name) !== moved) continue;
        const topic = topics.get(name)!;
        const ek = name + "\0" + e.name;
        let exam = exams.get(ek);
        if (!exam) {
          exam = { ...e, years: [], total: 0, questions: 0 };
          topic.exams.push(exam);
          exams.set(ek, exam);
        }
        const yk = ek + "\0" + y.year;
        let year = years.get(yk);
        if (!year) {
          year = { ...y, mocks: [] };
          exam.years.push(year);
          years.set(yk, year);
        }
        const key = yk + "\0" + m.id;
        let mock = papers.get(key);
        if (!mock) {
          mock = { ...m, ids: [] };
          year.mocks.push(mock);
          papers.set(key, mock);
          topic.total++;
          exam.total++;
        }
        mock.ids.push(id);
        topic.questions++;
        exam.questions = (exam.questions ?? 0) + 1;
      }
    }
  }
  const groups = new Map<string, BoardData["topic"][number]>();
  for (const row of data.topic ?? []) for (const id of row.ids) {
    const name = targets.get(id) ?? row.name;
    const key = name + "\0" + row.year;
    let group = groups.get(key);
    if (!group) {
      group = { ...row, name, ids: [] };
      groups.set(key, group);
    }
    group.ids.push(id);
  }
  return { ...data, topicTree, topic: [...groups.values()] };
}
