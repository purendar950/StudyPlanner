"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Play, X } from "lucide-react";
import { parseSolutionVideo } from "@/lib/test-session";

interface SolutionVideoProps {
  url?: string;
}

export function SolutionVideo({ url }: SolutionVideoProps) {
  const parsed = parseSolutionVideo(url);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [url]);

  if (!parsed) return null;

  if (parsed.kind === "link") {
    return (
      <div style={{ marginTop: 10 }}>
        <a
          href={parsed.href}
          target="_blank"
          rel="noopener noreferrer"
          className="sp-btn"
          style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, padding: "6px 12px" }}
        >
          <Play size={13} /> Watch Video Solution <ExternalLink size={12} />
        </a>
      </div>
    );
  }

  return (
    <div style={{ marginTop: 10 }}>
      <button
        type="button"
        className="sp-btn"
        onClick={() => setOpen((v) => !v)}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, padding: "6px 12px" }}
      >
        {open ? <X size={13} /> : <Play size={13} />}
        {open ? "Hide Video Solution" : "Watch Video Solution"}
      </button>

      {open && (
        <div
          style={{
            marginTop: 8,
            borderRadius: 10,
            overflow: "hidden",
            border: "1px solid var(--border)",
            background: "#000",
            maxWidth: 560,
          }}
        >
          {parsed.kind === "youtube" ? (
            <div style={{ position: "relative", paddingTop: "56.25%" }}>
              <iframe
                src={parsed.src}
                title="Solution Video"
                loading="lazy"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  border: 0,
                }}
              />
            </div>
          ) : (
            <video
              src={parsed.src}
              controls
              preload="metadata"
              style={{ width: "100%", maxHeight: 320, display: "block" }}
            />
          )}
        </div>
      )}
    </div>
  );
}
