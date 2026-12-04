// The transaction PIN on bitocard.com and resellers' stores: approving with it, and setting one up, are sheets pulled
// up from the bottom on phones and dialogs in the middle of the screen from tablets up; the API's PIN refusals are read
// so the page offers the right one.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { pinMessageFor, pinPromptFor } from "../lib/transaction-pin";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }), redirect: () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

describe("the transaction PIN sheet", () => {
  test("creating a PIN is a sheet from the bottom on phones and centred from tablets up, required on a first visit with no way to close it", async () => {
    const { TransactionPinDialog } = await import("../components/store/account-forms");
    const html = renderToStaticMarkup(createElement(TransactionPinDialog, { configured: false, required: true, id: "required-transaction-pin" }));
    expect(html).toContain("sheet fixed");
    expect(html).toContain("bottom-0");
    expect(html).toContain("rounded-t-3xl");
    expect(html).toContain("sm:my-auto");
    expect(html).toContain("sm:rounded-3xl");
    expect(html).toContain("Create transaction PIN");
    expect(html).not.toContain('aria-label="Close"');
  });

  test("the API's refusals open the matching sheet", () => {
    expect(pinPromptFor(pinMessageFor("transaction_pin_required"))).toBe("unlock");
    expect(pinPromptFor(pinMessageFor("transaction_pin_incorrect"))).toBe("unlock");
    expect(pinPromptFor(pinMessageFor("transaction_pin_setup_required"))).toBe("create");
    expect(pinPromptFor("Your card was declined.")).toBeNull();
  });
});
