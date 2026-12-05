"use client";

import { useParams } from "next/navigation";
import { Landmark, Wallet } from "lucide-react";
import { Card, CardHeader, errorMessage, PageHeader, QueryView, Skeleton, StoreCustomerView } from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  useSignOutStorefrontCustomerMutation,
  useStorefrontCustomerQuery,
  useStorefrontSettingsQuery,
  useUnlockStorefrontCustomerMutation,
  useUpdateStorefrontCustomerMutation,
} from "@bitocard/api-client/admin";
import { WalletTopUp } from "@/components/wallet-top-up";
import { MakeResellerCard } from "@/components/account-switch";

/** The customer's wallets: their own country's currency (the default), US dollars, then any they added. */
function customerWallets(held: string[] | undefined) {
  const [home, ...rest] = held?.length ? held : ["USD"];
  return [
    { code: null, currency: home, label: home === "USD" ? "US dollars (their country)" : `${home} (their country)` },
    ...rest.map(code => ({ code, currency: code, label: code === "USD" ? "US dollars" : code })),
  ];
}

/** One bitocard.com customer: account, identity check and purchases, with operations' and support's actions (audited). */
export default function StorefrontCustomerPage() {
  const { id } = useParams<{ id: string }>();
  const admin = useAdmin();
  const customer = useStorefrontCustomerQuery(id);
  const settings = useStorefrontSettingsQuery();
  const [update, updateState] = useUpdateStorefrontCustomerMutation();
  const [unlock, unlockState] = useUnlockStorefrontCustomerMutation();
  const [signOut, signOutState] = useSignOutStorefrontCustomerMutation();
  const failed = updateState.error ?? unlockState.error ?? signOutState.error;
  // A reseller's store's customer is theirs to change: BitoCard reads them only.
  const ours = !customer.data?.store || customer.data.store.house;
  return (
    <AdminShell
      section="storefront"
      current="/storefront/customers"
      crumbs={[{ label: "Storefront", href: "/storefront" }, { label: "Customers", href: "/storefront/customers" }, { label: customer.data?.name ?? "Customer" }]}
    >
      <PageHeader
        title={customer.data?.name ?? "Customer"}
        description={
          customer.data?.store && !customer.data.store.house ? (
            <>
              A customer of {customer.data.store.name}
              {customer.data.store.reseller ? (
                <>
                  {" "}(
                  <AppLink href={`/resellers/${customer.data.store.reseller.id}`} className="font-semibold text-blue-600 hover:underline">
                    {customer.data.store.reseller.name}
                  </AppLink>
                  )
                </>
              ) : null}
              . Their store looks after them; shown here read only.
            </>
          ) : (
            "A bitocard.com customer."
          )
        }
        actions={(
          <>
            <AppLink href={`/orders/fundings?customer_id=${id}`} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-muted hover:bg-white hover:text-ink"><Wallet className="size-4" aria-hidden />Fundings</AppLink>
            <AppLink href={`/orders/reserved-accounts?customer_id=${id}`} className="inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-muted hover:bg-white hover:text-ink"><Landmark className="size-4" aria-hidden />Static accounts</AppLink>
          </>
        )}
      />
      <QueryView query={customer} message={error => errorMessage(error)} loading={<Skeleton className="h-96 w-full" />}>
        {data => (
          <div className="space-y-6">
          <StoreCustomerView
            customer={data}
            canChange={ours && can(admin, "operations")}
            canUnlock={ours && can(admin, "operations", "support")}
            busy={updateState.isLoading || unlockState.isLoading || signOutState.isLoading}
            error={failed ? errorMessage(failed) : null}
            storeChecksOff={settings.data ? !settings.data.customer_verification : false}
            identityReview={
              data.identity_case ? (
                <AppLink href={`/verifications/verify/${data.identity_case.id}`} className="text-sm font-semibold text-brand-600 hover:underline">
                  Open the BitoCard Verify case
                </AppLink>
              ) : null
            }
            onUpdate={change => void update({ id, ...change })}
            onUnlock={() => void unlock(id)}
            onSignOut={() => void signOut(id)}
            orderLink={purchase =>
              purchase.order_id ? (
                <AppLink href={`/orders/${purchase.order_id}`} className="font-semibold text-brand-600 hover:underline">
                  View order
                </AppLink>
              ) : (
                "—"
              )
            }
          />
          {ours && can(admin, "operations", "support") ? <MakeResellerCard customerId={id} canChange={can(admin, "operations")} /> : null}
          {ours ? (
          <Card>
            <CardHeader title="Wallet top-ups" description="Money added by BitoCard by hand. Spend only: it is never withdrawn." />
            <div className="px-5 pb-5 sm:px-6">
              <WalletTopUp
                target={{ type: "customer", id }}
                targetName={data.name}
                currencies={customerWallets(data.wallet_currencies)}
                modeNote="The wallet is topped up in the store's own mode (live, or the sandbox while checkout is in sandbox): the only one the customer sees."
              />
            </div>
          </Card>
          ) : null}
          </div>
        )}
      </QueryView>
    </AdminShell>
  );
}
