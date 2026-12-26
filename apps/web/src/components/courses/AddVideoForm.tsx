"use client";

import React, { useState } from "react";
import { Link2, Loader2, Plus } from "lucide-react";
import type { AddCourseVideoResult } from "@/lib/courses-client";
import "./add-video.css";

export function AddVideoForm({
  onAdd,
  onOpen,
}: {
  onAdd: (url: string) => Promise<AddCourseVideoResult>;
  onOpen: (videoId: string) => void;
}) {
  const [url, setUrl] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AddCourseVideoResult | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const link = url.trim();
    if (!link || pending) return;
    setError("");
    setResult(null);
    setPending(true);
    try {
      const saved = await onAdd(link);
      setResult(saved);
      setUrl("");
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401) setError("Sign in again to add this video.");
      else if (status === 429) setError("Too many requests. Try again in a minute.");
      else if (status === 404) setError("Course unavailable. Refresh the page and try again.");
      else if (err instanceof Error && (status === 400 || status === 409 || status === 422 || status === 502))
        setError(err.message);
      else setError("Could not add the video. Check your connection and retry.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="sp-add-video" onSubmit={submit} aria-label="Add video to this course">
      <div className="sp-add-video-row">
        <label>
          <Link2 size={16} aria-hidden="true" />
          <input
            aria-label="YouTube video URL"
            placeholder="Paste a YouTube link"
            inputMode="url"
            type="text"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={2048}
            disabled={pending}
            aria-invalid={Boolean(error)}
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              setError("");
              setResult(null);
            }}
          />
        </label>
        <button type="submit" disabled={!url.trim() || pending}>
          {pending ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
          {pending ? "Adding…" : "Add video"}
        </button>
      </div>
      {error && <div role="alert">{error}</div>}
      {result && (
        <div className="sp-add-video-result" role="status">
          <span>
            <strong>{result.added ? "Added" : "Already in course"}</strong>
            {" · "}{result.video.title}
          </span>
          <button type="button" onClick={() => {
            onOpen(result.video.youtube_video_id);
            setResult(null);
          }}>Open</button>
        </div>
      )}
    </form>
  );
}
