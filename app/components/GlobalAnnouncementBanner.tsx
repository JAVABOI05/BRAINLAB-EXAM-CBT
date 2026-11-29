"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

interface Announcement {
  enabled: boolean;
  message: string;
  severity: "info" | "warning" | "urgent" | "success";
  dismissible: boolean;
  link_url?: string;
  link_label?: string;
}

const LEGACY_TUTORIAL_MESSAGE =
  /welcome to brainlab academy/i.test("Welcome to BrainLab Academy") &&
  /tutorials/i.test("For more details on our tutorials, send a message.");

function isWhatsAppUrl(value?: string): boolean {
  if (!value) return false;

  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ["wa.me", "www.wa.me", "whatsapp.com", "www.whatsapp.com", "api.whatsapp.com"].includes(
        url.hostname.toLowerCase()
      )
    );
  } catch {
    return false;
  }
}

function isLegacyTutorialAnnouncement(announcement: Announcement): boolean {
  return (
    LEGACY_TUTORIAL_MESSAGE &&
    /welcome to brainlab academy/i.test(announcement.message) &&
    /tutorials/i.test(announcement.message) &&
    /send a message/i.test(announcement.message) &&
    isWhatsAppUrl(announcement.link_url)
  );
}

export default function GlobalAnnouncementBanner() {
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkBanner() {
      try {
        const res = await fetch("/api/announcements/active");
        const data = await res.json();
        if (!active) return;

        if (res.ok && data.ok && data.announcement) {
          const ann = data.announcement as Announcement;
          const isDismissed = sessionStorage.getItem(
            `banner_dismissed_${ann.message.slice(0, 20)}`
          );
          if (!isDismissed) {
            setAnnouncement(ann);
          }
        }
      } catch {
        // Keep the public site usable if announcements are temporarily unavailable.
      }
    }

    void checkBanner();

    return () => {
      active = false;
    };
  }, []);

  if (!announcement || dismissed) return null;

  const isLegacyTutorial = isLegacyTutorialAnnouncement(announcement);
  const message = isLegacyTutorial
    ? "Join BrainLab for free and access learning resources, CBT practice and tools to help you excel."
    : announcement.message;
  const linkUrl = isLegacyTutorial ? "/login?mode=signup" : announcement.link_url;
  const linkLabel = isLegacyTutorial
    ? "Create your free account"
    : announcement.link_label || "Learn more";

  const severityStyles = {
    info: "border-blue-400/30 bg-[#0B1536] text-white",
    warning: "border-amber-300 bg-amber-50 text-amber-950",
    urgent: "border-rose-400/40 bg-rose-700 text-white",
    success: "border-emerald-400/30 bg-emerald-700 text-white",
  };

  function handleDismiss() {
    if (announcement) {
      sessionStorage.setItem(
        `banner_dismissed_${announcement.message.slice(0, 20)}`,
        "true"
      );
    }
    setDismissed(true);
  }

  const isExternalLink =
    !!linkUrl && /^https?:\/\//i.test(linkUrl);

  return (
    <aside
      role="region"
      aria-label="Site announcement"
      className={`relative z-40 border-b px-4 py-2.5 text-xs sm:py-3 ${severityStyles[announcement.severity] || severityStyles.info}`}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-2 text-center sm:flex-row sm:gap-3 sm:text-left">
          <span
            aria-hidden="true"
            className="hidden h-2 w-2 shrink-0 rounded-full bg-[#FF5238] sm:block"
          />
          <p className="leading-relaxed">{message}</p>

          {linkUrl && (
            isExternalLink ? (
              <a
                href={linkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-8 shrink-0 items-center justify-center gap-2 rounded-lg border border-current/20 bg-white/10 px-3 py-1.5 font-bold text-inherit transition hover:bg-white/20"
              >
                {linkLabel}
                <span aria-hidden="true">→</span>
              </a>
            ) : (
              <Link
                href={linkUrl}
                className="inline-flex min-h-8 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#FF5238] px-3 py-1.5 font-bold text-white shadow-sm transition hover:bg-[#e9432c]"
              >
                {linkLabel}
                <span aria-hidden="true">→</span>
              </Link>
            )
          )}
        </div>

        {announcement.dismissible && (
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss announcement"
            className="shrink-0 rounded-md p-1.5 text-current/80 transition hover:bg-black/10 hover:text-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
          >
            <span aria-hidden="true">✕</span>
          </button>
        )}
      </div>
    </aside>
  );
}
