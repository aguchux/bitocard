"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

/** A puzzle from `POST /v1/human/challenges`: a picture with a gap, and the piece to slide into it. */
export type HumanChallenge = {
  id: string;
  width: number;
  height: number;
  piece_size: number;
  piece_y: number;
  image: string;
  piece: string;
  attempts_left: number;
};

/** What `POST /v1/human/challenges/:id/verify` answers. */
export type HumanCheckResult = { passed: true; token: string } | { passed: false; retry: boolean; attempts_left: number };

export type HumanSurface = "customer_signin" | "customer_signup" | "reseller_signin" | "reseller_signup";

type Props = {
  open: boolean;
  surface: HumanSurface;
  /** Asks for a new puzzle (the site's own server, or the API). */
  start: (surface: HumanSurface) => Promise<HumanChallenge>;
  /** Sends where the piece was dropped and how it got there. */
  verify: (id: string, x: number, trace: Array<[number, number]>) => Promise<HumanCheckResult>;
  onPassed: (token: string) => void;
  onClose: () => void;
};

/**
 * BitoCard's own human check: slide the piece into the gap. The picture is drawn by the API, which alone knows where the
 * gap is; the drop and the drag's path (time and position) are checked there. Works with a mouse, a finger and the
 * keyboard (arrow keys move the piece, Enter drops it).
 */
export function HumanCheckDialog({ open, surface, start, verify, onPassed, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [challenge, setChallenge] = useState<HumanChallenge | null>(null);
  const [x, setX] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "checking" | "failed" | "error" | "passed">("loading");
  const [message, setMessage] = useState<string | null>(null);
  const trace = useRef<Array<[number, number]>>([]);
  const began = useRef<number | null>(null);
  const dragging = useRef(false);
  const scale = useRef(1);

  const load = useCallback(async () => {
    setStatus("loading");
    setX(0);
    trace.current = [];
    began.current = null;
    try {
      setChallenge(await start(surface));
      setStatus("ready");
    } catch {
      setStatus("error");
      setMessage("The puzzle could not be loaded. Check your connection and try again.");
    }
  }, [start, surface]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal?.();
      setMessage(null);
      void load();
    }
    if (!open && element.open) element.close?.();
  }, [open, load]);

  const max = challenge ? challenge.width - challenge.piece_size : 0;
  const note = (next: number) => {
    const now = performance.now();
    if (began.current === null) began.current = now;
    trace.current.push([Math.round(now - began.current), Math.round(next)]);
    if (trace.current.length > 590) trace.current.splice(1, 1);
  };
  const move = (next: number) => {
    const clamped = Math.max(0, Math.min(max, next));
    setX(clamped);
    note(clamped);
  };

  const drop = async () => {
    if (!challenge || status !== "ready" || !trace.current.length) return;
    setStatus("checking");
    note(x);
    try {
      const result = await verify(challenge.id, Math.round(x), trace.current);
      if (result.passed) {
        setStatus("passed");
        setMessage("Thanks, you are through.");
        onPassed(result.token);
        return;
      }
      trace.current = [];
      began.current = null;
      setX(0);
      if (result.retry) {
        setStatus("failed");
        setMessage(`Not quite. Slide the piece so it fills the gap exactly (${result.attempts_left} ${result.attempts_left === 1 ? "try" : "tries"} left).`);
        setTimeout(() => setStatus(current => (current === "failed" ? "ready" : current)), 400);
      } else {
        setMessage("Here is a new puzzle.");
        await load();
      }
    } catch {
      setStatus("ready");
      setMessage("Could not check that. Try again.");
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (status !== "ready" || !frame.current || !challenge) return;
    dragging.current = true;
    scale.current = frame.current.getBoundingClientRect().width / challenge.width;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    trace.current = [];
    began.current = null;
    note(x);
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!dragging.current || !frame.current) return;
    const box = frame.current.getBoundingClientRect();
    move((event.clientX - box.left) / scale.current - (challenge?.piece_size ?? 0) / 2);
  };
  const onPointerUp = () => {
    if (!dragging.current) return;
    dragging.current = false;
    void drop();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (status !== "ready") return;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      move(x + (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 10 : 2));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      void drop();
    }
  };

  const percent = max ? (x / max) * 100 : 0;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="human-check-title"
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(92vw,360px)] rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/50"
    >
      <div className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="human-check-title" className="text-lg font-bold">
              Quick check: are you human?
            </h2>
            <p className="mt-1 text-sm text-slate-600">Slide the piece into the gap.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 rounded-full p-1.5 text-slate-500 hover:bg-slate-100">
            ✕
          </button>
        </div>

        <div ref={frame} className="relative mt-4 w-full overflow-hidden rounded-xl bg-slate-100" style={{ aspectRatio: challenge ? `${challenge.width} / ${challenge.height}` : "300 / 160" }}>
          {challenge ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL drawn by the API */}
              <img src={challenge.image} alt="A picture with a piece-shaped gap" className="absolute inset-0 size-full select-none" draggable={false} />
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL drawn by the API */}
              <img
                src={challenge.piece}
                alt=""
                draggable={false}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                className="absolute cursor-grab touch-none select-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)] active:cursor-grabbing"
                style={{
                  left: `${(x / challenge.width) * 100}%`,
                  top: `${(challenge.piece_y / challenge.height) * 100}%`,
                  width: `${(challenge.piece_size / challenge.width) * 100}%`,
                }}
              />
            </>
          ) : (
            <div className="absolute inset-0 grid place-items-center text-sm text-slate-500">{status === "error" ? "Could not load" : "Loading…"}</div>
          )}
        </div>

        <div
          role="slider"
          tabIndex={0}
          aria-label="Move the piece"
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={Math.round(x)}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className={`relative mt-4 h-11 touch-none select-none rounded-full border ${status === "failed" ? "border-red-300 bg-red-50" : status === "passed" ? "border-emerald-300 bg-emerald-50" : "border-slate-200 bg-slate-100"} outline-none focus-visible:ring-2 focus-visible:ring-[#ff2382]`}
        >
          <div className="absolute inset-y-0 left-0 rounded-full bg-[#ff2382]/15" style={{ width: `calc(${percent}% + 2.75rem * ${1 - percent / 100})` }} />
          <div
            className="absolute top-0 grid size-11 cursor-grab place-items-center rounded-full bg-[#070f4c] text-lg text-white shadow active:cursor-grabbing"
            style={{ left: `calc(${percent}% - 2.75rem * ${percent / 100})` }}
            aria-hidden
          >
            ⟶
          </div>
          <span className="pointer-events-none absolute inset-0 grid place-items-center pl-10 text-xs font-medium text-slate-500">
            {status === "checking" ? "Checking…" : status === "passed" ? "Done" : "Drag to fit the piece"}
          </span>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3">
          <p role="status" className={`text-sm ${status === "failed" ? "text-red-600" : status === "passed" ? "text-emerald-700" : "text-slate-600"}`}>
            {message ?? " "}
          </p>
          <button type="button" onClick={() => void load()} disabled={status === "loading" || status === "checking"} className="shrink-0 text-sm font-semibold text-[#070f4c] hover:underline disabled:opacity-50">
            New puzzle
          </button>
        </div>
      </div>
    </dialog>
  );
}
