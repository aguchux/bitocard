"use client";

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { ActionDialog, Badge, Button, Card, CardHeader, DataTable, errorMessage, FilterSelect, formatMoney, type Column } from "@bitocard/admin-ui";
import { AppLink } from "@bitocard/admin-ui/shell";
import { type Mode, type SpinAllowanceRow, useResetFinishedSpinsMutation, useResetSpinAllowanceMutation, useSpinAllowancesQuery } from "@bitocard/api-client/admin";

type Progress = "all" | "spinning" | "finished";

/**
 * Customers' progress towards their market's total: each spin wins at random until they reach it, then their spins
 * stop until an operations admin resets them (one, or everyone who has reached it), which lets them win it again.
 */
export function CustomerProgress({ mode, customer, editable }: { mode: Mode; customer?: string; editable: boolean }) {
  const [progress, setProgress] = useState<Progress>("all");
  const allowances = useSpinAllowancesQuery({ mode, ...(progress === "all" ? {} : { finished: progress === "finished" }), ...(customer ? { customer_id: customer } : {}) });
  const [resetOne] = useResetSpinAllowanceMutation();
  const [resetAll] = useResetFinishedSpinsMutation();
  const [resetting, setResetting] = useState<SpinAllowanceRow | null>(null);
  const [resettingAll, setResettingAll] = useState(false);
  const finished = allowances.data?.finished ?? 0;
  const columns: Array<Column<SpinAllowanceRow>> = [
    {
      key: "customer",
      header: "Customer",
      cell: row => (
        <AppLink href={`/storefront/customers/${row.customer.id}`} className="text-brand-600 hover:underline">
          {row.customer.email}
        </AppLink>
      ),
    },
    {
      key: "won",
      header: "Won",
      cell: row => (
        <span className="font-semibold text-ink">
          {formatMoney(row.won, row.currency)} <span className="font-normal text-muted">of {formatMoney(row.goal, row.currency)}</span>
        </span>
      ),
    },
    { key: "spins", header: "Spins", hideOnMobile: true, cell: row => row.spins.toLocaleString("en-GB") },
    { key: "state", header: "Status", cell: row => (row.finished ? <Badge tone="green">Won it all</Badge> : <Badge tone="blue">Spinning</Badge>) },
    {
      key: "reset",
      header: "",
      cell: row =>
        editable && row.finished ? (
          <Button size="sm" variant="secondary" icon={<RotateCcw className="size-4" />} onClick={() => setResetting(row)}>
            Reset
          </Button>
        ) : null,
    },
  ];
  return (
    <Card className="mt-4">
      <CardHeader
        title="Customers"
        description="Each spin wins at random until the customer reaches their market's total, however many spins it takes. Their spins then stop until you reset them, which lets them win it again."
        actions={
          editable ? (
            <Button size="sm" variant="secondary" icon={<RotateCcw className="size-4" />} disabled={!finished} onClick={() => setResettingAll(true)}>
              Reset everyone who won ({finished.toLocaleString("en-GB")})
            </Button>
          ) : null
        }
      />
      <div className="px-5 py-3 sm:px-6">
        <FilterSelect
          id="spins-progress"
          label="Show"
          value={progress}
          onChange={value => setProgress(value as Progress)}
          options={[
            { value: "all", label: "Everyone" },
            { value: "spinning", label: "Still spinning" },
            { value: "finished", label: "Won it all" },
          ]}
        />
      </div>
      <DataTable columns={columns} rows={allowances.data?.data} rowKey={row => row.id} loading={allowances.isLoading} error={allowances.error ? errorMessage(allowances.error) : null} onRetry={allowances.refetch} empty="No customers here yet." />
      <ActionDialog
        open={resetting !== null}
        onClose={() => setResetting(null)}
        title="Reset this customer's Spin and win?"
        description={resetting ? `${resetting.customer.email} has won ${formatMoney(resetting.won, resetting.currency)}. Their spins open again and they can win their market's total again, within the daily limit.` : null}
        confirmLabel="Reset"
        onConfirm={reason => resetOne({ id: resetting!.id, reason }).unwrap()}
      />
      <ActionDialog
        open={resettingAll}
        onClose={() => setResettingAll(false)}
        title={`Reset everyone who won it all (${mode})?`}
        description={`${finished.toLocaleString("en-GB")} ${finished === 1 ? "customer" : "customers"} can spin again and win their market's total again. Customers still spinning are not changed.`}
        confirmLabel="Reset everyone"
        onConfirm={reason => resetAll({ mode, reason }).unwrap()}
      />
    </Card>
  );
}
