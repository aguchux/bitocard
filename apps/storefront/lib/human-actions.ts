"use server";

import { headers } from "next/headers";
import type { HumanChallenge, HumanCheckResult, HumanSurface } from "@bitocard/ui/human-check";
import { customerApi } from "@/lib/customer";

const surfaces: HumanSurface[] = ["customer_signin", "customer_signup"];

/** The shopper's own browser, so admins see who solved (or skipped) the puzzle, not this server. */
async function agent() {
  const value = (await headers()).get("user-agent");
  return value ? { "bitocard-client-agent": value.slice(0, 300) } : undefined;
}

/** A new human-check puzzle, asked by this site's server (the browser never calls the API). */
export async function humanChallenge(surface: HumanSurface): Promise<HumanChallenge> {
  if (!surfaces.includes(surface)) throw new Error("Unknown surface");
  const result = await customerApi<HumanChallenge>("POST", "/v1/human/challenges", { surface }, { headers: await agent() });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

/** Where the piece was dropped and how it got there; the API decides. */
export async function humanVerify(id: string, x: number, trace: Array<[number, number]>): Promise<HumanCheckResult> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isFinite(x) || !Array.isArray(trace)) return { passed: false, retry: false, attempts_left: 0 };
  const points = trace.slice(0, 600).map(point => [Number(point?.[0]), Number(point?.[1])] as [number, number]).filter(point => point.every(Number.isFinite));
  const result = await customerApi<HumanCheckResult>("POST", `/v1/human/challenges/${id}/verify`, { x, trace: points }, { headers: await agent() });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}
