"use client";

import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX } from "lucide-react";
import { formatHms } from "@/lib/courses-client";

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (sec: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  setPlaybackRate: (rate: number) => void;
  setVolume: (vol: number) => void;
  mute: () => void;
  unMute: () => void;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (el: HTMLElement | string, opts: Record<string, unknown>) => YTPlayerInstance;
      PlayerState?: { PLAYING: number; PAUSED: number; ENDED: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<void> | null = null;
function loadYouTubeApi(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(tag);
    }
  });
  return ytApiPromise;
}

export interface CoursePlayerHandle {
  seekTo: (seconds: number) => void;
  getCurrentTime: () => number;
}

const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];

export const YouTubeCoursePlayer = React.forwardRef<
  CoursePlayerHandle,
  {
    videoId: string;
    initialSeconds?: number;
    onTimeUpdate?: (sec: number, duration: number) => void;
    onEnded?: () => void;
  }
>(function YouTubeCoursePlayer({ videoId, initialSeconds = 0, onTimeUpdate, onEnded }, ref) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const timeCbRef = useRef(onTimeUpdate);
  const endedCbRef = useRef(onEnded);
  const initialSecRef = useRef(initialSeconds);
  timeCbRef.current = onTimeUpdate;
  endedCbRef.current = onEnded;
  initialSecRef.current = initialSeconds;

  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(initialSeconds);
  const [durationSec, setDurationSec] = useState(0);
  const [rate, setRate] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("sp_course_rate") || 1);
      return RATES.includes(v) ? v : 1;
    } catch {
      return 1;
    }
  });
  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sp_course_muted") === "1";
    } catch {
      return false;
    }
  });

  useImperativeHandle(ref, () => ({
    seekTo(sec: number) {
      const s = Math.max(0, Math.floor(sec));
      setCurrentSec(s);
      try {
        playerRef.current?.seekTo(s, true);
        playerRef.current?.playVideo();
      } catch {}
    },
    getCurrentTime() {
      try {
        const t = playerRef.current?.getCurrentTime();
        if (typeof t === "number" && Number.isFinite(t)) return Math.floor(t);
      } catch {}
      return Math.floor(currentSec);
    },
  }));

  useEffect(() => {
    let alive = true;
    setReady(false);
    setPlaying(false);
    setCurrentSec(initialSeconds);
    setDurationSec(0);

    void loadYouTubeApi().then(() => {
      if (!alive || !hostRef.current || !window.YT?.Player) return;
      hostRef.current.innerHTML = "";
      const target = document.createElement("div");
      hostRef.current.appendChild(target);
      try {
        playerRef.current?.destroy();
      } catch {}
      const startAt = Math.max(0, Math.floor(initialSecRef.current || 0));
      playerRef.current = new window.YT.Player(target, {
        host: "https://www.youtube-nocookie.com",
        videoId,
        width: "100%",
        height: "100%",
        playerVars: {
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          iv_load_policy: 3,
          start: startAt,
          origin: typeof window !== "undefined" ? window.location.origin : undefined,
        },
        events: {
          onReady: (ev: { target: YTPlayerInstance }) => {
            if (!alive) return;
            setReady(true);
            try {
              ev.target.setPlaybackRate(rate);
              if (muted) ev.target.mute();
              const targetSec = Math.max(0, Math.floor(initialSecRef.current || 0));
              if (targetSec > 0) {
                ev.target.seekTo(targetSec, true);
                ev.target.playVideo();
              }
              const d = ev.target.getDuration();
              if (Number.isFinite(d) && d > 0) setDurationSec(d);
            } catch {}
          },
          onStateChange: (ev: { data: number }) => {
            if (!alive) return;
            const st = window.YT?.PlayerState;
            setPlaying(ev.data === (st?.PLAYING ?? 1));
            if (ev.data === (st?.ENDED ?? 0)) {
              endedCbRef.current?.();
            }
          },
        },
      });
    });

    return () => {
      alive = false;
      try {
        playerRef.current?.destroy();
      } catch {}
      playerRef.current = null;
    };
  }, [videoId]);

  useEffect(() => {
    if (!ready) return;
    const id = window.setInterval(() => {
      const p = playerRef.current;
      if (!p) return;
      try {
        const cur = p.getCurrentTime();
        const dur = p.getDuration();
        if (Number.isFinite(cur)) setCurrentSec(cur);
        if (Number.isFinite(dur) && dur > 0) setDurationSec(dur);
        if (Number.isFinite(cur)) timeCbRef.current?.(cur, dur || 0);
      } catch {}
    }, 500);
    return () => window.clearInterval(id);
  }, [ready]);

  const togglePlay = () => {
    const p = playerRef.current;
    if (!p) return;
    try {
      if (playing) p.pauseVideo();
      else p.playVideo();
    } catch {}
  };

  const skip = (delta: number) => {
    const p = playerRef.current;
    if (!p) return;
    try {
      const next = Math.max(0, (p.getCurrentTime() || currentSec) + delta);
      setCurrentSec(next);
      p.seekTo(next, true);
    } catch {}
  };

  const cycleRate = () => {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    setRate(next);
    try {
      localStorage.setItem("sp_course_rate", String(next));
      playerRef.current?.setPlaybackRate(next);
    } catch {}
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    try {
      localStorage.setItem("sp_course_muted", next ? "1" : "0");
      if (next) playerRef.current?.mute();
      else playerRef.current?.unMute();
    } catch {}
  };

  const pct = durationSec > 0 ? Math.min(100, (currentSec / durationSec) * 100) : 0;

  return (
    <div style={{ borderRadius: 16, overflow: "hidden", border: "1px solid var(--border)", background: "#090d16" }}>
      <div style={{ position: "relative", aspectRatio: "16/9", width: "100%", background: "#000" }}>
        <div ref={hostRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          padding: "10px 14px",
          background: "linear-gradient(180deg, rgba(15,23,42,0.92), rgba(9,13,22,0.98))",
          borderTop: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <input
          type="range"
          aria-label="Seek video"
          min={0}
          max={Math.max(1, Math.floor(durationSec))}
          value={Math.floor(currentSec)}
          onChange={(e) => {
            const val = Number(e.target.value);
            setCurrentSec(val);
            try {
              playerRef.current?.seekTo(val, true);
            } catch {}
          }}
          style={{
            width: "100%",
            height: 4,
            accentColor: "#10b981",
            cursor: "pointer",
            background: `linear-gradient(90deg, #10b981 ${pct}%, rgba(255,255,255,0.18) ${pct}%)`,
          }}
        />
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", color: "#e2e8f0", fontSize: 12 }}>
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? "Pause" : "Play"}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 30,
              height: 30,
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.12)",
              background: "rgba(16,185,129,0.16)",
              color: "#34d399",
              cursor: "pointer",
            }}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <button
            type="button"
            onClick={() => skip(-10)}
            title="Back 10s"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              padding: "4px 8px",
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.1)",
              background: "rgba(255,255,255,0.05)",
              color: "#cbd5e1",
              cursor: "pointer",
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            <RotateCcw size={12} /> -10s
          </button>
          <button
            type="button"
            onClick={() => skip(10)}
            title="Forward 10s"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              padding: "4px 8px",
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.1)",
              background: "rgba(255,255,255,0.05)",
              color: "#cbd5e1",
              cursor: "pointer",
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            +10s <RotateCw size={12} />
          </button>
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? "Unmute" : "Mute"}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 28,
              height: 28,
              borderRadius: 8,
              border: "none",
              background: "transparent",
              color: muted ? "#f87171" : "#cbd5e1",
              cursor: "pointer",
            }}
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
          <span style={{ fontFamily: "monospace", fontSize: 12, color: "#94a3b8" }}>
            {formatHms(currentSec)} / {formatHms(durationSec)}
          </span>
          <button
            type="button"
            onClick={cycleRate}
            style={{
              marginLeft: "auto",
              padding: "4px 10px",
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.14)",
              background: "rgba(255,255,255,0.06)",
              color: "#f8fafc",
              fontWeight: 700,
              fontSize: 11,
              cursor: "pointer",
            }}
          >
            {rate}x
          </button>
        </div>
      </div>
    </div>
  );
});
