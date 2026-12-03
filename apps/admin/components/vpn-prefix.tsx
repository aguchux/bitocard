"use client";

import { useState } from "react";
import { ActionDialog, Button, Field, Input } from "@bitocard/admin-ui";
import { useSetStoreVpnPrefixMutation } from "@bitocard/api-client/admin";

/** BitoCard's own prefix, used by every store without its own. */
export const defaultVpnPrefix = "bito";

/** A prefix typed by an admin: null when blank (back to `bito`), undefined when it breaks the rule. */
export function parseVpnPrefix(value: string): string | null | undefined {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  return /^[a-z][a-z0-9]{1,9}$/.test(trimmed) ? trimmed : undefined;
}

/** What a store's VPN usernames look like (`ada_7YUXFR`), and (operations) Change. */
export function VpnPrefix({ store, resellerId, operator }: { store: { id: string; name: string; vpn_username_prefix?: string | null }; resellerId: string; operator: boolean }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [save] = useSetStoreVpnPrefixMutation();
  const prefix = store.vpn_username_prefix ?? defaultVpnPrefix;
  const parsed = parseVpnPrefix(value);
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs text-muted">
      <span>
        VPN usernames: <span className="font-mono text-ink">{`${prefix}_7YUXFR`}</span>
      </span>
      {operator ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setValue(store.vpn_username_prefix ?? "");
            setOpen(true);
          }}
        >
          Change
        </Button>
      ) : null}
      {open ? (
        <ActionDialog
          open
          onClose={() => setOpen(false)}
          title={`VPN usernames for ${store.name}`}
          description="What usernames of VPN accounts sold through this store start with. Leave it blank to use bito. Accounts already made keep their names."
          confirmLabel="Save"
          onConfirm={async reason => {
            if (parsed === undefined) throw new Error("Use 2 to 10 lower-case letters and digits, starting with a letter, or leave it blank.");
            await save({ id: store.id, resellerId, prefix: parsed, reason }).unwrap();
          }}
        >
          <Field label="Prefix" htmlFor={`vpn-prefix-${store.id}`} hint={`Usernames will look like ${parsed ?? defaultVpnPrefix}_7YUXFR.`}>
            <Input id={`vpn-prefix-${store.id}`} autoComplete="off" maxLength={10} value={value} placeholder={defaultVpnPrefix} onChange={event => setValue(event.target.value)} />
          </Field>
        </ActionDialog>
      ) : null}
    </span>
  );
}
