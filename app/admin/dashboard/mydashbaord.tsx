"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { CalendarDays, CalendarPlus, Camera, Link2, Pointer, Users, Video } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import InstallApp from "@/components/InstallApp";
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

type StageAccess = {
  url: string;
  activeUntil: string | null;
  nextActivationAt: string;
  nextTransitionAt: string;
  source: "instant" | "scheduled" | null;
};

const emptyStageAccess: StageAccess = {
  url: "",
  activeUntil: null,
  nextActivationAt: "",
  nextTransitionAt: "",
  source: null,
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
  const [stageAccess, setStageAccess] = useState<StageAccess>(emptyStageAccess);
  const [stageLoadError, setStageLoadError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const [isEventSheetOpen, setIsEventSheetOpen] = useState(false);
  const [isPeepSheetOpen, setIsPeepSheetOpen] = useState(false);
  const [isCreatingPeepRequest, setIsCreatingPeepRequest] = useState(false);
  const [peepRequestError, setPeepRequestError] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const intervalId = window.setInterval(() => setCurrentTime(Date.now()), 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  const activeUntil = stageAccess.activeUntil ? Date.parse(stageAccess.activeUntil) : 0;
  const isStageActive = Boolean(stageAccess.url && activeUntil > currentTime);
  const nextActivationAt = Date.parse(stageAccess.nextActivationAt);
  const isStageStartingSoon = Boolean(
    !isStageActive &&
      Number.isFinite(nextActivationAt) &&
      nextActivationAt > currentTime &&
      nextActivationAt - currentTime <= 60 * 60 * 1000,
  );
  const stageButtonClassName = isStageActive
    ? `${styles.stageButton} ${styles.stageButtonActive}`
    : isStageStartingSoon
      ? `${styles.stageButton} ${styles.stageButtonSoon}`
      : styles.stageButton;
  const countdownTarget = isStageActive
    ? activeUntil
    : nextActivationAt;
  const stageCountdown = Math.max(0, Math.ceil((countdownTarget - currentTime) / 1000)) || 0;
  const countdownDays = Math.floor(stageCountdown / (24 * 60 * 60));
  const countdownHours = Math.floor((stageCountdown % (24 * 60 * 60)) / (60 * 60));
  const countdownMinutes = Math.floor((stageCountdown % (60 * 60)) / 60);
  const countdownSeconds = stageCountdown % 60;

  useEffect(() => {
    let ignore = false;
    let requestSequence = 0;
    let transitionTimeout: number | undefined;
    const loadStageAccess = async () => {
      const sequence = ++requestSequence;
      try {
        const response = await fetch("/api/admin/pullup-url", { cache: "no-store" });
        const result: StageAccess & { error?: string } = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load stage link status.");
        if (!ignore && sequence === requestSequence) {
          setStageAccess(result);
          setStageLoadError(null);
          if (transitionTimeout !== undefined) window.clearTimeout(transitionTimeout);
          const transitionAt = Date.parse(result.nextTransitionAt);
          if (Number.isFinite(transitionAt)) {
            transitionTimeout = window.setTimeout(
              loadStageAccess,
              Math.max(100, transitionAt - Date.now() + 100),
            );
          }
        }
      } catch (loadError) {
        if (!ignore && sequence === requestSequence) {
          setStageAccess(emptyStageAccess);
          setStageLoadError(
            loadError instanceof Error ? loadError.message : "Could not load stage link status.",
          );
        }
      }
    };

    void loadStageAccess();
    const pollInterval = window.setInterval(loadStageAccess, 5_000);
    window.addEventListener("focus", loadStageAccess);

    return () => {
      ignore = true;
      window.clearInterval(pollInterval);
      if (transitionTimeout !== undefined) window.clearTimeout(transitionTimeout);
      window.removeEventListener("focus", loadStageAccess);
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
        throw new Error(result.error || "Could not create a Proof request link.");
      }
      window.location.href = `/peep/request/${result.id}`;
    } catch (requestError) {
      setPeepRequestError(requestError instanceof Error ? requestError.message : "Could not create a Proof request link.");
      setIsCreatingPeepRequest(false);
    }
  }, []);

  const handleClockClick = useCallback(() => {
    if (isStageActive) window.location.assign(stageAccess.url);
  }, [isStageActive, stageAccess.url]);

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

      <div className={styles.dashboardStack}>
        <main className={styles.stageCard} aria-label="Candy Swap Dashboard">
          <header className={styles.stageHeader}>
            <h1>CANDYSWAP</h1>
            <p>SWAP TO TALK</p>
          </header>

          <div className={styles.stageButtonWrap}>
            {isStageActive && <Pointer className={styles.liveHand} aria-hidden="true" />}
            <button
              className={stageButtonClassName}
              onClick={handleClockClick}
              type="button"
              disabled={!isStageActive}
              aria-label={isStageActive ? "Open live stage link" : "Countdown to Sunday at 3 PM"}
            >
              <span className={styles.ringArc} aria-hidden="true" />
              <span className={styles.stagePhoto} aria-hidden="true">
                {stageImages.map((image, index) => (
                  <img key={image} src={image} alt="" style={{ animationDelay: `${index * 3}s` }} />
                ))}
              </span>
              <span className={styles.stageContent}>
                <strong>PULL UP</strong>
                <span className={styles.countdownGrid} aria-label={`${countdownDays} days, ${countdownHours} hours, ${countdownMinutes} minutes, ${countdownSeconds} seconds`}>
                  <span className={styles.countdownUnit}>
                    <b>{String(countdownDays).padStart(2, "0")}</b>
                    <small>Days</small>
                  </span>
                  <span className={styles.countdownUnit}>
                    <b>{String(countdownHours).padStart(2, "0")}</b>
                    <small>Hours</small>
                  </span>
                  <span className={styles.countdownUnit}>
                    <b>{String(countdownMinutes).padStart(2, "0")}</b>
                    <small>Mins</small>
                  </span>
                  <span className={styles.countdownUnit}>
                    <b>{String(countdownSeconds).padStart(2, "0")}</b>
                    <small>Sec</small>
                  </span>
                </span>
                {stageLoadError ? <small role="alert">{stageLoadError}</small> : null}
              </span>
            </button>
          </div>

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
        <div className={styles.installButtonRow}>
          <InstallApp />
        </div>
      </div>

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
            <SheetTitle className="text-xl text-white">Choose your Proof</SheetTitle>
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
                <span className="font-semibold">TAKE a PROOF</span>
                <span className="text-xs font-normal text-white/80">Record your own Proof</span>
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
                <span>{isCreatingPeepRequest ? "Creating link..." : "REQUEST a PROOF"}</span>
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
