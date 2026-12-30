"use client";

import React, { useEffect, useMemo, useState } from "react";

interface PhetEmbedPlayerProps {
  embedUrl: string;
  title: string;
  instructions?: string[];
  learningObjectives?: string[];
}

function getTrustedEmbedUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "phet.colorado.edu" ||
      !url.pathname.startsWith("/sims/") ||
      url.username ||
      url.password
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

export default function PhetEmbedPlayer({
  embedUrl,
  title,
  instructions,
  learningObjectives,
}: PhetEmbedPlayerProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loading, setLoading] = useState(true);
  const trustedUrl = useMemo(() => getTrustedEmbedUrl(embedUrl), [embedUrl]);

  useEffect(() => {
    setLoading(Boolean(trustedUrl));
    setIsFullscreen(false);
  }, [trustedUrl]);

  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  return (
    <div className="space-y-4">
      <div
        className={`relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 shadow-2xl dark:border-slate-800 ${
          isFullscreen
            ? "fixed inset-0 z-50 h-[100dvh] w-screen rounded-none p-2 sm:p-4"
            : "h-[min(72vh,600px)] min-h-[340px] sm:rounded-3xl"
        }`}
      >
        <div className="absolute right-3 top-3 z-20 flex items-center gap-2">
          <span className="hidden rounded-lg border border-white/10 bg-slate-900/90 px-3 py-1.5 text-[11px] font-bold text-slate-300 backdrop-blur-md sm:inline-flex">
            Interactive PhET Simulation
          </span>
          {trustedUrl && (
            <button
              type="button"
              onClick={() => setIsFullscreen((current) => !current)}
              aria-label={isFullscreen ? "Exit fullscreen" : "Expand simulation"}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-slate-900/90 text-white shadow-md backdrop-blur-md transition hover:bg-slate-800 active:scale-95"
              title={isFullscreen ? "Exit Fullscreen (Esc)" : "Expand Fullscreen"}
            >
              {isFullscreen ? "✕" : "⛶"}
            </button>
          )}
        </div>

        {!trustedUrl ? (
          <div className="flex h-full min-h-[340px] flex-col items-center justify-center gap-3 px-6 text-center text-white">
            <p className="text-sm font-bold text-amber-300">Simulation link unavailable</p>
            <p className="max-w-md text-xs leading-relaxed text-slate-300">
              This simulation has an invalid or untrusted embed address. Please contact the STEM content administrator.
            </p>
          </div>
        ) : (
          <>
            {loading && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center space-y-3 bg-slate-950 text-white">
                <div className="h-10 w-10 animate-spin rounded-full border-3 border-indigo-400 border-t-transparent" />
                <p className="text-xs font-bold tracking-wide text-slate-300">
                  Launching {title}…
                </p>
                <p className="text-[10px] text-slate-500">
                  Connecting to the PhET interactive simulation
                </p>
              </div>
            )}
            <iframe
              src={trustedUrl}
              title={title}
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen"
              allowFullScreen
              onLoad={() => setLoading(false)}
              className="h-full min-h-[340px] w-full border-0"
            />
          </>
        )}
      </div>

      {(instructions?.length || learningObjectives?.length) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {learningObjectives && learningObjectives.length > 0 && (
            <div className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-5 dark:border-indigo-950/60 dark:bg-indigo-950/20">
              <h4 className="mb-2 text-xs font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                🎯 Core Learning Objectives
              </h4>
              <ul className="list-inside list-disc space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                {learningObjectives.map((objective, index) => (
                  <li key={index}>{objective}</li>
                ))}
              </ul>
            </div>
          )}

          {instructions && instructions.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h4 className="mb-2 text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                📋 Virtual Experiment Guidelines
              </h4>
              <ul className="list-inside list-decimal space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                {instructions.map((instruction, index) => (
                  <li key={index}>{instruction}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
