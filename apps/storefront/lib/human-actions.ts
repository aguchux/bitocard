"use server";

import { headers } from "next/headers";
import type { HumanChallenge, HumanCheckResult, HumanSurface } from "@bitocard/ui/human-check";
import { customerApi } from "@/lib/customer";

const surfaces: HumanSurface[] = ["customer_signin", "customer_signup"];

/** The shopper's own browser, so admins see who passed (or skipped) the check, not this server. */
async function agent() {
  const value = (await headers()).get("user-agent");
  return value ? { "bitocard-client-agent": value.slice(0, 300) } : undefined;
}

/** A new human-check code, asked by this site's server (the browser never calls the API). */
export async function humanChallenge(surface: HumanSurface): Promise<HumanChallenge> {
  if (!surfaces.includes(surface)) throw new Error("Unknown surface");
  const result = await customerApi<HumanChallenge>("POST", "/v1/human/challenges", { surface }, { headers: await agent() });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

/** What the shopper typed; the API decides. */
export async function humanVerify(id: string, code: string): Promise<HumanCheckResult> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || typeof code !== "string" || !code.trim()) return { passed: false, retry: false, attempts_left: 0 };
  const result = await customerApi<HumanCheckResult>("POST", `/v1/human/challenges/${id}/verify`, { code: code.trim().slice(0, 20) }, { headers: await agent() });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}
