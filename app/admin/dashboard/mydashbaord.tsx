"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { CalendarDays, CalendarPlus, Camera, Link2, Users, Video } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import styles from "./mydashbaord.module.css";

type ActiveEvent = {
  id: string;
  event_code: string;
  location: string | null;
  show_name: string | null;
};

const stageImages = [
  "/smiles/one.jpg",
  "/smiles/two.jpg",
  "/smiles/three.jpg",
  "/smiles/four.jpg",
  "/smiles/five.jpg",
  "/smiles/six.jpg",
  "/smiles/seven.jpg",
  "/smiles/eight.jpg",
];

// ── Component ────────────────────────────────────────────────────
export default function MyDashboard() {
  const [hasEvent, setHasEvent] = useState<boolean>(false);
  const [isCheckingEvent, setIsCheckingEvent] = useState<boolean>(true);
  const [toastMessage, setToastMessage] = useState<string>("");
  const [activeEvent, setActiveEvent] = useState<ActiveEvent | null>(null);
  const [isInviteOpen, setIsInviteOpen] = useState<boolean>(false);
  const [joinLink, setJoinLink] = useState<string>("");
  const [copyLabel, setCopyLabel] = useState<string>("Copy link");
  const [pullupUrl, setPullupUrl] = useState<string>("");
  const [stageCountdown, setStageCountdown] = useState(47 * 60 * 60 + 12 * 60 + 33);
  const [isEventSheetOpen, setIsEventSheetOpen] = useState(false);
  const [isPeepSheetOpen, setIsPeepSheetOpen] = useState(false);
  const [isCreatingPeepRequest, setIsCreatingPeepRequest] = useState(false);
  const [peepRequestError, setPeepRequestError] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setStageCountdown((seconds) => (seconds > 0 ? seconds - 1 : 47 * 60 * 60 + 12 * 60 + 33));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  const countdownText = `${String(Math.floor(stageCountdown / 3600)).padStart(2, "0")}:${String(
    Math.floor((stageCountdown % 3600) / 60)
  ).padStart(2, "0")}:${String(stageCountdown % 60).padStart(2, "0")}`;

  useEffect(() => {
    let ignore = false;
    const loadPullupUrl = async () => {
      try {
        const response = await fetch("/api/admin/pullup-url", { cache: "no-store" });
        if (!response.ok) throw new Error("Could not load redirect URL");
        const result: { url?: string } = await response.json();
        if (!ignore) setPullupUrl(result.url || "");
      } catch {
        if (!ignore) setPullupUrl("");
      }
    };

    void loadPullupUrl();
    window.addEventListener("focus", loadPullupUrl);

    return () => {
      ignore = true;
      window.removeEventListener("focus", loadPullupUrl);
    };
  }, []);

  // ── check for existing event ──────────────────────────────────
  useEffect(() => {
    let ignore = false;

    async function checkEvent() {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();

        if (!user || ignore) {
          if (!ignore) {
            setHasEvent(false);
            setIsCheckingEvent(false);
          }
          return;
        }

        const { data, error } = await supabase
          .from("events")
          .select("id, event_code, location, show_name")
          .eq("host_id", user.id)
          .in("status", ["live", "upcoming"])
          .order("created_at", { ascending: false })
          .limit(1);

        if (!ignore) {
          const event = !error && Array.isArray(data) && data.length > 0 ? data[0] : null;
          setHasEvent(Boolean(event));
          setActiveEvent(event);
          setIsCheckingEvent(false);
        }
      } catch {
        if (!ignore) {
          setHasEvent(false);
          setIsCheckingEvent(false);
        }
      }
    }

    checkEvent();

    return () => {
      ignore = true;
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // ── handlers ──────────────────────────────────────────────────
  const handleOpenEventOptions = useCallback(() => {
    setIsEventSheetOpen(true);
  }, []);

  const handleRequestPeep = useCallback(async () => {
    setIsCreatingPeepRequest(true);
    setPeepRequestError(null);
    try {
      const response = await fetch("/api/peep-requests", { method: "POST" });
      const result: { id?: string; error?: string } = await response.json();
      if (!response.ok || !result.id) {
        throw new Error(result.error || "Could not create a Peep request link.");
      }
      window.location.href = `/peep/request/${result.id}`;
    } catch (requestError) {
      setPeepRequestError(requestError instanceof Error ? requestError.message : "Could not create a Peep request link.");
      setIsCreatingPeepRequest(false);
    }
  }, []);

  const handleClockClick = useCallback(() => {
    if (pullupUrl) window.location.assign(pullupUrl);
  }, [pullupUrl]);

  const closeInvite = useCallback(() => {
    setIsInviteOpen(false);
    setCopyLabel("Copy link");
  }, []);

  const copyInviteLink = useCallback(async () => {
    if (!joinLink) return;
    try {
      await navigator.clipboard.writeText(joinLink);
      setCopyLabel("Copied!");
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopyLabel("Copy link"), 1600);
    } catch {
      setCopyLabel("Copy failed");
    }
  }, [joinLink]);

  // ── render ────────────────────────────────────────────────────
  return (
    <div className={styles.page}>
      {toastMessage ? <div className={styles.toast}>{toastMessage}</div> : null}
      <div className={styles.gridGlow} aria-hidden="true" />

      {/* Invite modal */}
      {isInviteOpen && (
        <div className={styles.inviteOverlay} onClick={closeInvite}>
          <div className={styles.inviteCard} onClick={(e) => e.stopPropagation()}>
            <button className={styles.inviteClose} onClick={closeInvite} type="button" aria-label="Close invite">&times;</button>
            <div className={styles.inviteBadge}>Live invite</div>
            <h3 className={styles.inviteTitle}>Share this event</h3>
            <p className={styles.inviteSubtitle}>Send a polished invite so people can join instantly.</p>
            <div className={styles.inviteField}>
              <span className={styles.inviteLabel}>Location</span>
              <div className={styles.inviteValue}>{activeEvent?.location || "Location coming soon"}</div>
            </div>
            <div className={styles.inviteField}>
              <span className={styles.inviteLabel}>Join link</span>
              <div className={styles.inviteLinkBox}>
                <span className={styles.inviteLinkText}>{joinLink || "Preparing link..."}</span>
              </div>
            </div>
            <button className={styles.copyButton} onClick={copyInviteLink} type="button">{copyLabel}</button>
          </div>
        </div>
      )}

      <main className={styles.stageCard} aria-label="Talking Stage dashboard">
        <header className={styles.stageHeader}>
          <h1>TALKINGSTAGE</h1>
          <p>START TALKING</p>
        </header>

        <button
          className={styles.stageButton}
          onClick={handleClockClick}
          type="button"
          disabled={!pullupUrl}
          aria-label={pullupUrl ? "Open stage link" : "Stage countdown"}
        >
          <span className={styles.ringArc} aria-hidden="true" />
          <span className={styles.stagePhoto} aria-hidden="true">
            {stageImages.map((image, index) => (
              <img key={image} src={image} alt="" style={{ animationDelay: `${index * 3}s` }} />
            ))}
          </span>
          <span className={styles.stageContent}>
            <strong>STAGE</strong>
            <b>2 DAYS TO GO</b>
            <span>{countdownText}</span>
          </span>
        </button>

        <div className={styles.buttonRow}>
          <button
            className={styles.actionButtonLink}
            onClick={handleOpenEventOptions}
            type="button"
            title="Open event options"
          >
            <CalendarDays className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            EVENTS
          </button>
          <button
            className={styles.actionButtonShowup}
            onClick={() => {
              setPeepRequestError(null);
              setIsPeepSheetOpen(true);
            }}
            type="button"
            title="Open proof options"
          >
            PROOF
            <Video className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
          </button>
        </div>
      </main>

      <Sheet open={isEventSheetOpen} onOpenChange={setIsEventSheetOpen}>
        <SheetContent
          side="bottom"
          className="rounded-t-3xl border-white/10 bg-zinc-950 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 text-white sm:px-8"
        >
          <SheetHeader className="px-0 text-left">
            <SheetTitle className="text-xl text-white">Events</SheetTitle>
            <SheetDescription className="text-zinc-400">
              Join an existing event or create a new one.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Button
              className="h-auto min-h-20 justify-start rounded-2xl bg-gradient-to-r from-red-600 to-rose-500 px-5 py-4 text-left text-white shadow-lg shadow-red-950/30 hover:from-red-500 hover:to-rose-400"
              onClick={() => {
                setIsEventSheetOpen(false);
                window.location.href = "/events";
              }}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15">
                <Users className="h-5 w-5" />
              </span>
              <span className="flex flex-col items-start gap-1">
                <span className="font-semibold">JOIN AN EVENT</span>
                <span className="text-xs font-normal text-white/80">Find and join an event</span>
              </span>
            </Button>
            <Button
              className="h-auto min-h-20 justify-start rounded-2xl border border-emerald-400/25 bg-gradient-to-r from-emerald-700 to-teal-600 px-5 py-4 text-left text-white shadow-lg shadow-emerald-950/30 hover:from-emerald-600 hover:to-teal-500"
              onClick={() => {
                setIsEventSheetOpen(false);
                window.location.href = "/admin/create";
              }}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15">
                <CalendarPlus className="h-5 w-5" />
              </span>
              <span className="flex flex-col items-start gap-1">
                <span className="font-semibold">CREATE AN EVENT</span>
                <span className="text-xs font-normal text-white/80">Set up your event</span>
              </span>
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={isPeepSheetOpen} onOpenChange={setIsPeepSheetOpen}>
        <SheetContent
          side="bottom"
          className="rounded-t-3xl border-white/10 bg-zinc-950 px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 text-white sm:px-8"
        >
          <SheetHeader className="px-0 text-left">
            <SheetTitle className="text-xl text-white">Choose your Peep</SheetTitle>
            <SheetDescription className="text-zinc-400">
              Record one yourself or invite someone to send you a 3-second video.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <Button
              className="h-auto min-h-20 justify-start rounded-2xl bg-gradient-to-r from-red-600 to-rose-500 px-5 py-4 text-left text-white shadow-lg shadow-red-950/30 hover:from-red-500 hover:to-rose-400"
              onClick={() => {
                setIsPeepSheetOpen(false);
                window.location.href = "/peep/create";
              }}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15">
                <Camera className="h-5 w-5" />
              </span>
              <span className="flex flex-col items-start gap-1">
                <span className="font-semibold">TAKE a PEEP</span>
                <span className="text-xs font-normal text-white/80">Record your own Peep</span>
              </span>
            </Button>
            <Button
              className="h-auto min-h-20 justify-start rounded-2xl border border-emerald-400/25 bg-gradient-to-r from-emerald-700 to-teal-600 px-5 py-4 text-left text-white shadow-lg shadow-emerald-950/30 hover:from-emerald-600 hover:to-teal-500"
              onClick={handleRequestPeep}
              disabled={isCreatingPeepRequest}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15">
                {isCreatingPeepRequest ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <Link2 className="h-5 w-5" />}
              </span>
              <span className="flex flex-col items-start gap-1">
                <span>{isCreatingPeepRequest ? "Creating link..." : "REQUEST a PEEP"}</span>
                <span className="text-xs font-normal text-white/80">Invite someone to record for you</span>
              </span>
            </Button>
          </div>
          {peepRequestError && (
            <p className="mt-3 text-sm text-red-300" role="alert">{peepRequestError}</p>
          )}
        </SheetContent>
      </Sheet>

    </div>
  );
}
