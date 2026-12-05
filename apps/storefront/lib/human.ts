import "server-only";
import { storeApi } from "@/lib/api";

export type HumanCheckState = { customer_signin: boolean; customer_signup: boolean };

/** Whether signing in and up ask for the human check now (admins switch each; asked fresh, so a change shows at once). */
export async function humanCheckState(): Promise<HumanCheckState> {
  const result = await storeApi<HumanCheckState>("/v1/human", { fresh: true });
  // Unknown (the API unreachable): ask for it, and the API decides anyway.
  return result.ok ? { customer_signin: result.data.customer_signin, customer_signup: result.data.customer_signup } : { customer_signin: true, customer_signup: true };
}
