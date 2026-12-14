"use client";

import { useEffect, useState } from "react";
import { BookmarkMinus, Printer, Sparkles } from "lucide-react";
import { apiJson } from "@/lib/api";
import type { QuizQuestion } from "@/lib/types";
import { MathText, pickImg, pickLang } from "@/components/MathText";
import { AiTutorModal } from "@/components/ai/AiTutorModal";

interface SavedTree {
  paid: boolean;
  limit: number;
  total: number;
  folders: Array<[number, string, string]>;
  items: Array<{ fid: number; quid: string; saved_at: string }>;
}

export default function SavedPage() {
  const [tree, setTree] = useState<SavedTree | null>(null);
  const [selectedFid, setSelectedFid] = useState<number | null>(null);
  const [questions, setQuestions] = useState<Record<string, QuizQuestion>>({});
  const [err, setErr] = useState("");
  const [aiTarget, setAiTarget] = useState<{ q: QuizQuestion; num: number } | null>(null);

  useEffect(() => {
    apiJson<SavedTree>("/saved/tree")
      .then((d) => {
        setTree(d);
        if (d.folders.length) setSelectedFid(d.folders[0][0]);
        const quids = d.items.map((i) => i.quid);
        if (quids.length) {
          apiJson<{ questions: Record<string, QuizQuestion> }>("/saved/questions", {
            method: "POST",
            body: JSON.stringify({ quids }),
          }).then((res) => setQuestions(res.questions || {}));
        }
      })
      .catch((e) => setErr(e.message || "Login to view saved questions"));
  }, []);

  const unsave = async (quid: string) => {
    await apiJson("/saved/remove", { method: "POST", body: JSON.stringify({ quids: [quid] }) });
    setTree((prev) => (prev ? { ...prev, items: prev.items.filter((i) => i.quid !== quid) } : prev));
  };

  const visibleItems = (tree?.items || []).filter((it) => selectedFid === null || it.fid === selectedFid);

  return (
    <div className="sp-container" style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24 }}>Saved Questions</h1>
          {tree && (
            <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>
              {tree.total} / {tree.limit} saved ({tree.paid ? "Pro" : "Free"} limit)
            </p>
          )}
        </div>
        <button type="button" className="sp-btn" onClick={() => window.print()}>
          <Printer size={15} /> Print PDF
        </button>
      </div>

      {err && <div className="sp-card" style={{ color: "var(--rose)" }}>{err}</div>}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {(tree?.folders || []).map(([fid, subject, topic]) => (
          <button
            key={fid}
            type="button"
            className={`sp-btn ${selectedFid === fid ? "sp-btn-primary" : ""}`}
            onClick={() => setSelectedFid(fid)}
          >
            {subject} • {topic}
          </button>
        ))}
      </div>

      <div style={{ display: "grid", gap: 12 }}>
        {visibleItems.map((it, idx) => {
          const q = questions[it.quid];
          if (!q) return null;
          return (
            <div key={it.quid} className="sp-card" style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span className="sp-badge sp-badge-new">{it.quid}</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="sp-btn ai-trigger-btn"
                    onClick={() => setAiTarget({ q, num: idx + 1 })}
                  >
                    <Sparkles size={14} /> Ask AI
                  </button>
                  <button type="button" className="sp-btn" onClick={() => unsave(it.quid)}>
                    <BookmarkMinus size={14} /> Remove
                  </button>
                </div>
              </div>
              <MathText html={pickLang(q.question, "en")} />
              {pickImg(q.question_image, "en") && (
                <img src={pickImg(q.question_image, "en")} alt="Question diagram" className="sp-q-img" loading="lazy" />
              )}
              <div style={{ fontSize: 13, color: "var(--emerald)", fontWeight: 700 }}>
                Answer: Option {q.answer}
              </div>
              <MathText html={pickLang(q.solution_text, "en")} />
              {pickImg(q.solution_image, "en") && (
                <img src={pickImg(q.solution_image, "en")} alt="Solution diagram" className="sp-q-img" loading="lazy" />
              )}
            </div>
          );
        })}
      </div>

      <AiTutorModal
        open={!!aiTarget}
        onClose={() => setAiTarget(null)}
        question={aiTarget?.q || null}
        qNum={aiTarget?.num || 1}
        showCheck={true}
        mode="practice"
        lang="en"
      />
    </div>
  );
}
