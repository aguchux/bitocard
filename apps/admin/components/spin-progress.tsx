"use client";

import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { ActionDialog, Badge, Button, Card, CardHeader, DataTable, errorMessage, FilterSelect, type Column } from "@bitocard/admin-ui";
import { AppLink } from "@bitocard/admin-ui/shell";
import { type Mode, type SpinAllowanceRow, useResetFinishedSpinsMutation, useResetSpinAllowanceMutation, useSpinAllowancesQuery } from "@bitocard/api-client/admin";

const dollars = (value: string) => `$${Number(value).toFixed(2)}`;

type Progress = "all" | "spinning" | "finished";

/**
 * Customers' progress towards their $1: each spin wins at random until they reach it, then their spins stop until an
 * operations admin resets them (one, or everyone who has reached it), which lets them win another $1.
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
          {dollars(row.won_usd)} <span className="font-normal text-muted">of {dollars(row.goal_usd)}</span>
        </span>
      ),
    },
    { key: "spins", header: "Spins", hideOnMobile: true, cell: row => row.spins.toLocaleString("en-GB") },
    { key: "state", header: "Status", cell: row => (row.finished ? <Badge tone="green">Won the $1</Badge> : <Badge tone="blue">Spinning</Badge>) },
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
        description="Each spin wins at random until the customer reaches $1, however many spins it takes. Their spins then stop until you reset them, which lets them win another $1."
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
            { value: "finished", label: "Won the $1" },
          ]}
        />
      </div>
      <DataTable columns={columns} rows={allowances.data?.data} rowKey={row => row.id} loading={allowances.isLoading} error={allowances.error ? errorMessage(allowances.error) : null} onRetry={allowances.refetch} empty="No customers here yet." />
      <ActionDialog
        open={resetting !== null}
        onClose={() => setResetting(null)}
        title="Reset this customer's Spin and win?"
        description={resetting ? `${resetting.customer.email} has won ${dollars(resetting.won_usd)}. Their spins open again and they can win another $1, within the daily limit.` : null}
        confirmLabel="Reset"
        onConfirm={reason => resetOne({ id: resetting!.id, reason }).unwrap()}
      />
      <ActionDialog
        open={resettingAll}
        onClose={() => setResettingAll(false)}
        title={`Reset everyone who won their $1 (${mode})?`}
        description={`${finished.toLocaleString("en-GB")} ${finished === 1 ? "customer" : "customers"} can spin again and win another $1 each. Customers still spinning are not changed.`}
        confirmLabel="Reset everyone"
        onConfirm={reason => resetAll({ mode, reason }).unwrap()}
      />
    </Card>
  );
}
