"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** A code from `POST /v1/human/challenges`: a picture of random characters to type. */
export type HumanChallenge = {
  id: string;
  width: number;
  height: number;
  /** How many characters the picture holds. */
  length: number;
  image: string;
  attempts_left: number;
};

/** What `POST /v1/human/challenges/:id/verify` answers. */
export type HumanCheckResult = { passed: true; token: string } | { passed: false; retry: boolean; attempts_left: number };

export type HumanSurface = "customer_signin" | "customer_signup" | "reseller_signin" | "reseller_signup";

type Props = {
  open: boolean;
  surface: HumanSurface;
  /** Asks for a new code (the site's own server, or the API). */
  start: (surface: HumanSurface) => Promise<HumanChallenge>;
  /** Sends what was typed. */
  verify: (id: string, code: string) => Promise<HumanCheckResult>;
  onPassed: (token: string) => void;
  onClose: () => void;
};

/**
 * BitoCard's own human check: type the characters in the picture. The picture is drawn by the API, which alone knows
 * the code and checks what was typed (any case). A plain text field, so it works on every phone and browser, with a
 * screen reader's own keyboard, and without dragging anything.
 */
export function HumanCheckDialog({ open, surface, start, verify, onPassed, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [challenge, setChallenge] = useState<HumanChallenge | null>(null);
  const [code, setCode] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "checking" | "failed" | "error" | "passed">("loading");
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setStatus("loading");
    setCode("");
    try {
      setChallenge(await start(surface));
      setStatus("ready");
      setTimeout(() => input.current?.focus(), 0);
    } catch {
      setStatus("error");
      setMessage("The code could not be loaded. Check your connection and try again.");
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

  const submit = async () => {
    const typed = code.replace(/\s/g, "");
    if (!challenge || (status !== "ready" && status !== "failed") || !typed) return;
    setStatus("checking");
    try {
      const result = await verify(challenge.id, typed);
      if (result.passed) {
        setStatus("passed");
        setMessage("Thanks, you are through.");
        onPassed(result.token);
        return;
      }
      setCode("");
      if (result.retry) {
        setStatus("failed");
        setMessage(`That does not match. Try again (${result.attempts_left} ${result.attempts_left === 1 ? "try" : "tries"} left).`);
        input.current?.focus();
      } else {
        setMessage("Here is a new code.");
        await load();
      }
    } catch {
      setStatus("ready");
      setMessage("Could not check that. Try again.");
    }
  };

  const length = challenge?.length ?? 5;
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
      {/* Not a form of its own: sign-in forms draw the dialog inside theirs, and forms cannot nest. Enter is caught here. */}
      <div className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="human-check-title" className="text-lg font-bold">
              Quick check: are you human?
            </h2>
            <p className="mt-1 text-sm text-slate-600">Type the {length} characters you see.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 rounded-full p-1.5 text-slate-500 hover:bg-slate-100">
            ✕
          </button>
        </div>

        <div className="relative mt-4 w-full overflow-hidden rounded-xl bg-slate-100" style={{ aspectRatio: challenge ? `${challenge.width} / ${challenge.height}` : "240 / 80" }}>
          {challenge ? (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL drawn by the API
            <img src={challenge.image} alt="The characters to type" className="absolute inset-0 size-full select-none" draggable={false} />
          ) : (
            <div className="absolute inset-0 grid place-items-center text-sm text-slate-500">{status === "error" ? "Could not load" : "Loading…"}</div>
          )}
        </div>

        <label htmlFor="human-check-code" className="mt-4 block text-sm font-semibold text-slate-700">
          Characters
        </label>
        <input
          ref={input}
          id="human-check-code"
          name="human_check_code"
          value={code}
          onChange={event => setCode(event.target.value.toUpperCase().slice(0, 12))}
          onKeyDown={event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            void submit();
          }}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          inputMode="text"
          maxLength={12}
          disabled={status === "loading" || status === "checking" || status === "passed"}
          aria-invalid={status === "failed"}
          className={`mt-1 h-12 w-full rounded-xl border bg-white px-3 text-center font-mono text-xl tracking-[0.4em] uppercase text-slate-900 outline-none focus:ring-2 focus:ring-[#ff2382]/40 ${status === "failed" ? "border-red-300" : status === "passed" ? "border-emerald-300" : "border-slate-300 focus:border-[#ff2382]"}`}
        />

        <button
          type="button"
          onClick={() => void submit()}
          disabled={!challenge || !code.trim() || status === "loading" || status === "checking" || status === "passed"}
          className="mt-3 h-11 w-full rounded-xl bg-[#070f4c] text-sm font-bold text-white hover:bg-[#0b1766] disabled:opacity-50"
        >
          {status === "checking" ? "Checking…" : status === "passed" ? "Done" : "Continue"}
        </button>

        <div className="mt-3 flex items-center justify-between gap-3">
          <p role="status" className={`text-sm ${status === "failed" ? "text-red-600" : status === "passed" ? "text-emerald-700" : "text-slate-600"}`}>
            {message ?? " "}
          </p>
          <button type="button" onClick={() => void load()} disabled={status === "loading" || status === "checking"} className="shrink-0 text-sm font-semibold text-[#070f4c] hover:underline disabled:opacity-50">
            New code
          </button>
        </div>
      </div>
    </dialog>
  );
}
