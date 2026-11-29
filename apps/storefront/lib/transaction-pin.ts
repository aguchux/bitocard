/**
 * What the customer reads when a money action needs their transaction PIN on this browser. `customerApi` puts these
 * exact words in place of the API's, so `TransactionPinPrompt` can tell such an error apart wherever a form shows it
 * and offer the PIN there, instead of leaving the customer to find Security. Safe in client bundles.
 */
export const pinRequiredMessage = "Enter your transaction PIN to continue.";
export const pinIncorrectMessage = "Your saved transaction PIN was not accepted. Enter it again to continue.";
export const pinSetupMessage = "Create a transaction PIN to continue.";

export type PinPromptKind = "unlock" | "create";

/** The API's PIN refusals, as the customer should read them, or null for anything else. */
export function pinMessageFor(code: string | null): string | null {
  if (code === "transaction_pin_required") return pinRequiredMessage;
  if (code === "transaction_pin_incorrect") return pinIncorrectMessage;
  if (code === "transaction_pin_setup_required") return pinSetupMessage;
  return null;
}

/** Which prompt a shown error asks for: entering the PIN on this browser, creating one, or none. */
export function pinPromptFor(text: string | null | undefined): PinPromptKind | null {
  if (!text) return null;
  if (text.includes(pinSetupMessage)) return "create";
  if (text.includes(pinRequiredMessage) || text.includes(pinIncorrectMessage)) return "unlock";
  return null;
}
