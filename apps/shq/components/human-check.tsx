"use client";

import { useCallback, useRef, useState } from "react";
import { HumanCheckDialog, type HumanChallenge, type HumanCheckResult } from "@bitocard/ui/human-check";
import { type HumanSurface, useHumanCheckStateQuery, useStartHumanChallengeMutation, useVerifyHumanChallengeMutation } from "@bitocard/api-client/reseller";

/**
 * BitoCard's human check for a Seller HQ form: `ask()` opens the puzzle and resolves with its one-time token (null when
 * closed), `required` says whether admins ask for it here now, and `dialog` is drawn once in the page.
 */
export function useHumanCheck(surface: HumanSurface) {
  const state = useHumanCheckStateQuery();
  const [start] = useStartHumanChallengeMutation();
  const [verify] = useVerifyHumanChallengeMutation();
  const [open, setOpen] = useState(false);
  const pending = useRef<((token: string | null) => void) | null>(null);

  const ask = useCallback(
    () =>
      new Promise<string | null>(resolve => {
        pending.current?.(null);
        pending.current = resolve;
        setOpen(true);
      }),
    [],
  );
  const settle = (token: string | null) => {
    pending.current?.(token);
    pending.current = null;
    setOpen(false);
  };

  const dialog = (
    <HumanCheckDialog
      open={open}
      surface={surface}
      start={async asked => (await start({ surface: asked }).unwrap()) as HumanChallenge}
      verify={async (id, x, trace) => (await verify({ id, x, trace }).unwrap()) as HumanCheckResult}
      onPassed={token => settle(token)}
      onClose={() => settle(null)}
    />
  );
  // Unknown (still loading or unreachable): not asked up front; the API decides, and a refusal opens the puzzle.
  return { required: Boolean(state.data?.[surface]), ask, dialog };
}

/** Whether a failed request was refused for the human check (the token expired or was used): ask again. */
export const askedForHuman = (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "human_check_required");
