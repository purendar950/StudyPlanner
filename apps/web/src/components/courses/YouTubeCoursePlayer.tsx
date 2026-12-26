"use client";

import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { Maximize2, Minimize2, Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX } from "lucide-react";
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
  const wrapRef = useRef<HTMLDivElement | null>(null);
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
  const [isFullscreen, setIsFullscreen] = useState(false);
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

  // Publish manual seeks to the card and chapters together with the slider,
  // including paused seeks that may not produce a player event.
  const seek = (seconds: number, play = false) => {
    const target = Math.max(0, Math.floor(seconds));
    const s = durationSec > 0 ? Math.min(target, Math.floor(durationSec)) : target;
    setCurrentSec(s);
    timeCbRef.current?.(s, durationSec);
    try {
      playerRef.current?.seekTo(s, true);
      if (play) playerRef.current?.playVideo();
    } catch {}
  };

  useImperativeHandle(ref, () => ({
    seekTo: (sec) => seek(sec, true),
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
          controls: 0,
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

  const skip = (delta: number) => seek(currentSec + delta);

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

  useEffect(() => {
    // Only THIS player going fullscreen changes its layout. Reacting to any
    // fullscreen element (e.g. the Notes Focus split container) dropped the
    // 16/9 aspect-ratio and collapsed the floating player to zero height.
    const onFs = () => setIsFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = () => {
    try {
      if (document.fullscreenElement === wrapRef.current) {
        void document.exitFullscreen();
      } else {
        void wrapRef.current?.requestFullscreen();
      }
    } catch {}
  };

  const pct = durationSec > 0 ? Math.min(100, (currentSec / durationSec) * 100) : 0;

  return (
    <div
      ref={wrapRef}
      data-course-playing={playing || undefined}
      style={{
        display: "flex",
        flexDirection: "column",
        borderRadius: isFullscreen ? 0 : 16,
        overflow: "hidden",
        border: isFullscreen ? "none" : "1px solid var(--border)",
        background: "#000",
        width: "100%",
        height: isFullscreen ? "100%" : undefined,
      }}
    >
      <div
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: isFullscreen ? undefined : "16/9",
          flex: isFullscreen ? 1 : undefined,
          minHeight: isFullscreen ? 0 : undefined,
          background: "#000",
        }}
      >
        <div ref={hostRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      </div>

      {/* Control bar placed below the video so it never overlaps YouTube's "More videos" panel or lecture captions */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          padding: "8px 12px 10px",
          background: "rgba(10, 15, 30, 0.96)",
          borderTop: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <input
          type="range"
          aria-label="Seek video"
          min={0}
          max={Math.max(1, Math.floor(durationSec))}
          value={Math.floor(currentSec)}
          onChange={(e) => seek(Number(e.target.value))}
          style={{
            width: "100%",
            height: 4,
            accentColor: "#10b981",
            cursor: "pointer",
            background: `linear-gradient(90deg, #10b981 ${pct}%, rgba(255,255,255,0.22) ${pct}%)`,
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
              width: 28,
              height: 28,
              borderRadius: 8,
              border: "none",
              background: "rgba(16,185,129,0.2)",
              color: "#34d399",
              cursor: "pointer",
            }}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            type="button"
            onClick={() => skip(-10)}
            title="Back 10s"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              padding: "3px 7px",
              borderRadius: 7,
              border: "none",
              background: "rgba(255,255,255,0.08)",
              color: "#e2e8f0",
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
              padding: "3px 7px",
              borderRadius: 7,
              border: "none",
              background: "rgba(255,255,255,0.08)",
              color: "#e2e8f0",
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
              width: 26,
              height: 26,
              borderRadius: 7,
              border: "none",
              background: "transparent",
              color: muted ? "#f87171" : "#e2e8f0",
              cursor: "pointer",
            }}
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
          <span style={{ fontFamily: "monospace", fontSize: 12, color: "#cbd5e1" }}>
            {formatHms(currentSec)} / {formatHms(durationSec)}
          </span>
          <div style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              onClick={cycleRate}
              style={{
                padding: "3px 9px",
                borderRadius: 7,
                border: "1px solid rgba(255,255,255,0.16)",
                background: "rgba(255,255,255,0.08)",
                color: "#f8fafc",
                fontWeight: 700,
                fontSize: 11,
                cursor: "pointer",
              }}
            >
              {rate}x
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 28,
                height: 28,
                borderRadius: 7,
                border: "none",
                background: "rgba(255,255,255,0.08)",
                color: "#f8fafc",
                cursor: "pointer",
              }}
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
