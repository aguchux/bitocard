"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { HumanCheckDialog, type HumanSurface } from "@bitocard/ui/human-check";
import { humanChallenge, humanVerify } from "@/lib/human-actions";

/**
 * A sign-in or sign-up form behind BitoCard's human check: where it is asked, sending first opens the puzzle, and once
 * it is solved the form is sent with its one-time token (`human_token`). If the API still asks (the token expired, or
 * admins switched the check on meanwhile), the puzzle opens again.
 */
export function HumanGatedForm({
  surface,
  required,
  action,
  asked,
  className,
  children,
}: {
  surface: HumanSurface;
  required: boolean;
  action: (form: FormData) => void;
  /** The form's last answer asked for the check (`field: "human_token"`). */
  asked: boolean;
  className?: string;
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  // The token lives in the hidden field itself, so the form can be sent the moment the puzzle is solved.
  const field = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(asked);

  // The API asked for the check: the token used is spent, so solve a new puzzle. (Adjusting state while rendering, as
  // React recommends, rather than in an effect.)
  if (asked !== seen) {
    setSeen(asked);
    if (asked) setOpen(true);
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if ((required || asked) && !field.current?.value) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    // A token works once: the form has read it, so the next send solves a new puzzle.
    queueMicrotask(() => {
      if (field.current) field.current.value = "";
    });
  };

  return (
    <form ref={form} action={action} onSubmit={onSubmit} className={className}>
      <input ref={field} type="hidden" name="human_token" defaultValue="" />
      {children}
      <HumanCheckDialog
        open={open}
        surface={surface}
        start={humanChallenge}
        verify={humanVerify}
        onClose={() => setOpen(false)}
        onPassed={passed => {
          if (field.current) field.current.value = passed;
          setOpen(false);
          form.current?.requestSubmit();
        }}
      />
    </form>
  );
}
