"use client";

import { SpinWheelSlots, wheelKey } from "@/components/spin-wheel-slots";
import {
  Card,
  CardHeader,
  errorMessage,
  Notice,
  PageHeader,
  Select,
  Skeleton,
  Toggle,
} from "@bitocard/admin-ui";
import { AdminShell, AppLink, can, useAdmin } from "@bitocard/admin-ui/shell";
import {
  useCountriesQuery,
  useSetSwitchMutation,
  useSwitchesQuery,
  useUpdateCountryMutation,
} from "@bitocard/api-client/admin";

/**
 * Settings > Spin and win: the promotion's switches (global and per market), each market's daily and visitor spins,
 * its public page and its wheel (10 slots in its own currency and what each customer can win in all; a market without
 * them has no Spin and win). What customers won is on Storefront > Spin and win.
 */
export default function SpinSettingsPage() {
  const admin = useAdmin();
  const countries = useCountriesQuery();
  const switches = useSwitchesQuery();
  const [setSwitch, switchState] = useSetSwitchMutation();
  const [updateCountry, countryState] = useUpdateCountryMutation();
  const editable = can(admin, "operations");
  const switchValue = (country?: string) =>
    switches.data?.data.find(
      (row) =>
        row.key === "spin_rewards" &&
        (country ? row.country_code === country : row.scope === "global"),
    )?.enabled;
  const spinDefault = switches.data?.definitions.spin_rewards?.default ?? false;
  return (
    <AdminShell
      section="settings"
      current="/settings/spin-and-win"
      crumbs={[
        { label: "Settings", href: "/settings" },
        { label: "Spin and win" },
      ]}
    >
      <PageHeader
        title="Spin and win"
        description="Each market's wheel in its own currency, whether it runs there, daily spins, visitor spins and the public page."
        actions={
          <AppLink
            href="/storefront/spins"
            className="text-sm font-semibold text-brand-600 hover:underline"
          >
            See spins and winners
          </AppLink>
        }
      />
      {countries.error && !countries.data ? (
        <Notice tone="red">{errorMessage(countries.error)}</Notice>
      ) : null}
      {!countries.data && countries.isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : null}
      <Card>
        <CardHeader
          title="Customer Catcher settings"
          description="The public /spin page is BitoCard-only. Each visitor gets a server-owned claim in an HttpOnly cookie; account eligibility is checked again before wallet credit."
        />
        {switchState.error || countryState.error ? (
          <div className="px-5 pb-3 sm:px-6">
            <Notice tone="red">
              {errorMessage(switchState.error ?? countryState.error)}
            </Notice>
          </div>
        ) : null}
        <div className="border-t border-line px-5 py-4 sm:px-6">
          <div className="flex min-h-12 items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-ink">Spin and win globally</p>
              <p className="text-xs text-muted">
                Country overrides below still win.
              </p>
            </div>
            <Toggle
              label="Spin and win globally"
              checked={switchValue() ?? spinDefault}
              disabled={!editable}
              onChange={(enabled) =>
                setSwitch({ key: "spin_rewards", enabled })
              }
            />
          </div>
        </div>
        <ul className="divide-y divide-line border-t border-line">
          {countries.data?.data.map((country) => {
            const countrySwitch = switchValue(country.code);
            const enabled = countrySwitch ?? switchValue() ?? spinDefault;
            return (
              <li
                key={country.code}
                className="grid gap-4 px-5 py-4 sm:grid-cols-[minmax(10rem,1fr)_auto_auto_auto] sm:items-end sm:px-6"
              >
                <div>
                  <p className="font-semibold text-ink">{country.name}</p>
                  <p className="text-xs text-muted">
                    {countrySwitch === undefined
                      ? "Uses global promotion switch"
                      : "Country override set"}
                  </p>
                </div>
                <label className="text-xs font-semibold text-muted">
                  Registered / day
                  <Select
                    className="mt-1 w-24"
                    value={country.spin_daily_limit ?? 2}
                    disabled={!editable}
                    onChange={(event) =>
                      updateCountry({
                        code: country.code,
                        spin_daily_limit: Number(event.target.value),
                      })
                    }
                  >
                    {Array.from({ length: 10 }, (_, i) => i + 1).map(
                      (value) => (
                        <option key={value}>{value}</option>
                      ),
                    )}
                  </Select>
                </label>
                <label className="text-xs font-semibold text-muted">
                  Visitor spins
                  <Select
                    className="mt-1 w-24"
                    value={country.public_spin_limit ?? 6}
                    disabled={!editable}
                    onChange={(event) =>
                      updateCountry({
                        code: country.code,
                        public_spin_limit: Number(event.target.value),
                      })
                    }
                  >
                    {Array.from({ length: 10 }, (_, i) => i + 1).map(
                      (value) => (
                        <option key={value}>{value}</option>
                      ),
                    )}
                  </Select>
                </label>
                <div className="flex items-center gap-5 pb-2">
                  <Toggle
                    label={`Promotion in ${country.name}`}
                    checked={enabled}
                    disabled={!editable}
                    onChange={(value) =>
                      setSwitch({
                        key: "spin_rewards",
                        country_code: country.code,
                        enabled: value,
                      })
                    }
                  />
                  <Toggle
                    label={`Public page in ${country.name}`}
                    checked={country.public_spins_enabled ?? false}
                    disabled={!editable}
                    onChange={(value) =>
                      updateCountry({
                        code: country.code,
                        public_spins_enabled: value,
                      })
                    }
                  />
                </div>
                <SpinWheelSlots
                  key={wheelKey(country)}
                  country={country}
                  editable={editable}
                />
              </li>
            );
          })}
        </ul>
      </Card>
    </AdminShell>
  );
}
