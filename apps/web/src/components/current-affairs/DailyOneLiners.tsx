import { type Article } from "./daily-editions";
import { highlightTextHtml } from "./monthly-utils";

export function RevisionBadge({ item }: { item: Article }) {
  const label = item.weight ? "Revision priority" : "Suggested revision based on summary length";
  return (
    <span className="daily-revisions" title={label + " · " + item.revisions + "×"}>
      <span aria-hidden="true">🔥</span>{item.revisions}×
    </span>
  );
}

type Props = {
  items: Article[];
  open: (index: number) => void;
  quizLabel: string;
  startQuiz: () => void;
  previous?: () => void;
  next?: () => void;
};

export function DailyOneLiners({ items, open, quizLabel, startQuiz, previous, next }: Props) {
  const edition = new Date(items[0].edition + "T00:00:00").toLocaleDateString("en-GB", {
    day: "2-digit", month: "short", year: "numeric",
  });
  return (
    <>
      <h2 className="daily-lines-title">One-liners · {edition} edition</h2>
      <ul className="daily-lines" aria-label="Edition one-liners">
        {items.map((article, index) => (
          <li key={article.id}>
            <button type="button" onClick={() => open(index)} title="Read this update in detail">
              <span dangerouslySetInnerHTML={{ __html: highlightTextHtml(article.summary) }} />{" "}
              <RevisionBadge item={article} />
            </button>
          </li>
        ))}
      </ul>
      <button className="daily-action" onClick={startQuiz}>{quizLabel}</button>
      <footer className="daily-tools">
        <button disabled={!previous} onClick={previous}>‹ Previous day</button>
        <small className="daily-key-tip">Use <kbd>←</kbd> <kbd>→</kbd> to change editions</small>
        <button disabled={!next} onClick={next}>Next day ›</button>
      </footer>
    </>
  );
}
