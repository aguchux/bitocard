import { HelenProvider } from "@/components/helen";
import { ShqInstallPrompt } from "@/components/install";
import { ResellerGate } from "@/components/reseller";
import { ShqStoreGuide } from "@/components/store-guide";

/** Every page in this group needs a signed-in reseller (or team member) with a confirmed email; Helen is on hand on each. */
export default function ConsoleLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <ResellerGate>
      <HelenProvider>
        {children}
        <ShqInstallPrompt />
        <ShqStoreGuide />
      </HelenProvider>
    </ResellerGate>
  );
}
