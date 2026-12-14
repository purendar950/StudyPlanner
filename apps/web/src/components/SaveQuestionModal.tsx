"use client";

import { useEffect, useMemo, useState } from "react";
import { Bookmark, FolderPlus, X } from "lucide-react";
import { apiJson } from "@/lib/api";
import type { QuizQuestion } from "@/lib/types";
import { stripHtmlPlain } from "@/lib/ai-client";

const SUBJECT_LOOK: Record<string, { color: string; label: string }> = {
  MATHS: { color: "#2563eb", label: "Maths" },
  "QUANTITATIVE APTITUDE": { color: "#2563eb", label: "Maths" },
  REASONING: { color: "#7c3aed", label: "Reasoning" },
  GK: { color: "#d97706", label: "GK / GS" },
  "GENERAL AWARENESS": { color: "#d97706", label: "GK / GS" },
  SCIENCE: { color: "#0d9488", label: "Science" },
  ENGLISH: { color: "#059669", label: "English" },
  COMPUTER: { color: "#0891b2", label: "Computer" },
};

function normSubject(raw?: string): string {
  const s = (raw || "").trim();
  if (!s) return "General";
  const u = s.toUpperCase();
  if (u.includes("QUANT") || u === "MATH" || u === "MATHS") return "Maths";
  if (u.includes("REASON")) return "Reasoning";
  if (u.includes("GENERAL AWARENESS") || u === "GK" || u === "GS" || u.includes("GENERAL KNOWLEDGE")) return "GK";
  if (u.includes("ENGLISH")) return "English";
  if (u.includes("SCIENCE") || u.includes("PHYS") || u.includes("CHEM") || u.includes("BIO")) return "Science";
  if (u.includes("COMP")) return "Computer";
  return s;
}

export function SaveQuestionModal({
  open,
  onClose,
  question,
  fallbackSubject,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  question: QuizQuestion | null;
  fallbackSubject: string;
  onSaved: (quid: string, subject: string, topic: string) => void;
}) {
  const [folders, setFolders] = useState<Array<[number, string, string]>>([]);
  const [subject, setSubject] = useState("Maths");
  const [topic, setTopic] = useState("General");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [usage, setUsage] = useState<{ total: number; limit: number; paid: boolean } | null>(null);

  useEffect(() => {
    if (!open || !question) return;
    setSubject(normSubject(question.subject || fallbackSubject));
    setTopic((question.topic || "General").trim() || "General");
    setErr("");
    apiJson<{ folders: Array<[number, string, string]>; total: number; limit: number; paid: boolean }>("/saved/tree")
      .then((d) => {
        setFolders(d.folders || []);
        setUsage({ total: d.total, limit: d.limit, paid: d.paid });
      })
      .catch(() => {});
  }, [open, question, fallbackSubject]);

  const subjectChoices = useMemo(() => {
    const base = ["Maths", "Reasoning", "GK", "English", "Science", "Computer"];
    const set = new Set(base);
    folders.forEach(([, s]) => { if (s) set.add(s); });
    if (subject) set.add(subject);
    return Array.from(set);
  }, [folders, subject]);

  const topicChoices = useMemo(() => {
    const set = new Set<string>();
    folders
      .filter(([, s]) => s.toLowerCase() === subject.toLowerCase())
      .forEach(([, , t]) => { if (t) set.add(t); });
    if (question?.topic) set.add(question.topic);
    if (topic) set.add(topic);
    return Array.from(set).slice(0, 12);
  }, [folders, subject, question?.topic, topic]);

  if (!open || !question) return null;

  const submitSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setErr("");
    try {
      await apiJson("/saved/save", {
        method: "POST",
        body: JSON.stringify({
          quid: question.quid,
          subject: subject.trim() || "General",
          topic: topic.trim() || "Misc",
        }),
      });
      onSaved(question.quid, subject.trim() || "General", topic.trim() || "Misc");
      onClose();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Failed to save question");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ai-pop-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={submitSave} className="ai-set-card">
        <div className="ai-pop-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="ai-pop-logo"><Bookmark size={15} /></span>
            <div>
              <div className="ai-pop-title">Save Question to Library</div>
              {usage && (
                <div className="ai-pop-sub">
                  {usage.total} / {usage.limit} saved ({usage.paid ? "Pro" : "Free"})
                </div>
              )}
            </div>
          </div>
          <button type="button" className="ai-pop-iconbtn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="ai-set-body">
          <div className="ai-pop-qctx">
            <div className="ai-pop-qctx-lbl">{question.quid}</div>
            <div className="ai-pop-qctx-txt">{stripHtmlPlain(question.question?.en || question.question?.hi || "")}</div>
          </div>

          <div className="ai-set-field">
            <label>Subject Folder</label>
            <div className="ai-set-presets">
              {subjectChoices.map((s) => {
                const look = SUBJECT_LOOK[s.toUpperCase()];
                const active = subject.toLowerCase() === s.toLowerCase();
                return (
                  <button
                    key={s}
                    type="button"
                    className={`ai-pop-pill ${active ? "is-accent" : ""}`}
                    style={active && look ? { borderColor: look.color, color: look.color } : undefined}
                    onClick={() => setSubject(s)}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              placeholder="Or type custom subject..."
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
            />
          </div>

          <div className="ai-set-field">
            <label>Topic Folder</label>
            {topicChoices.length > 0 && (
              <div className="ai-set-presets">
                {topicChoices.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`ai-pop-pill ${topic.toLowerCase() === t.toLowerCase() ? "is-accent" : ""}`}
                    onClick={() => setTopic(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            )}
            <input
              type="text"
              placeholder="Topic name (e.g. Percentage, Polity)..."
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              required
            />
          </div>

          {err && <div style={{ fontSize: 12.5, color: "var(--rose)", fontWeight: 600 }}>{err}</div>}

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
            <button type="button" className="sp-btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="sp-btn sp-btn-primary" disabled={saving}>
              <FolderPlus size={15} /> {saving ? "Saving..." : "Save Question"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
