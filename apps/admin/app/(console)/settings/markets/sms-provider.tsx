"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { errorMessage, Notice, Toggle } from "@bitocard/admin-ui";
import { useUpdateCountryMutation } from "@bitocard/api-client/admin";

type Provider = "termii" | "africas_talking";

const providerNames: Record<Provider, string> = { termii: "Termii", africas_talking: "Africa’s Talking" };
const allProviders: Provider[] = ["termii", "africas_talking"];

/**
 * A market's SMS providers for phone codes, ranked: a code goes through the first one switched on that is set up, then
 * the next when it refuses. None switched on: no phone codes (and no phone check) in this market.
 */
export function SmsProvider({ code, providers, editable }: { code: string; providers: Provider[]; editable: boolean }) {
  const [update, state] = useUpdateCountryMutation();
  const rows: Provider[] = [...providers, ...allProviders.filter(provider => !providers.includes(provider))];
  const save = (next: Provider[]) => void update({ code, sms_providers: next });
  const move = (provider: Provider, by: -1 | 1) => {
    const next = [...providers];
    const at = next.indexOf(provider);
    const to = at + by;
    if (at < 0 || to < 0 || to >= next.length) return;
    [next[at], next[to]] = [next[to], next[at]];
    save(next);
  };

  return (
    <div className="space-y-3 px-4 pb-5 sm:px-6">
      <div>
        <p className="text-sm font-semibold text-ink">SMS providers for phone codes</p>
        <p className="text-xs text-muted">Codes go through the first provider switched on, then the next if it refuses or cannot be reached.</p>
      </div>
      <ol className="max-w-md divide-y divide-line rounded-xl border border-line" aria-label="SMS providers, first choice first">
        {rows.map(provider => {
          const rank = providers.indexOf(provider);
          const on = rank >= 0;
          return (
            <li key={provider} className="flex items-center gap-3 px-3 py-2.5">
              <span className="w-6 text-center text-xs font-semibold text-muted">{on ? rank + 1 : "–"}</span>
              <span className={`flex-1 text-sm ${on ? "font-medium text-ink" : "text-muted"}`}>{providerNames[provider]}</span>
              {on ? (
                <span className="flex gap-1">
                  <button type="button" aria-label={`Move ${providerNames[provider]} up`} disabled={!editable || state.isLoading || rank === 0} onClick={() => move(provider, -1)} className="rounded-md p-1 text-muted hover:bg-slate-100 disabled:opacity-40">
                    <ArrowUp className="size-4" aria-hidden />
                  </button>
                  <button type="button" aria-label={`Move ${providerNames[provider]} down`} disabled={!editable || state.isLoading || rank === providers.length - 1} onClick={() => move(provider, 1)} className="rounded-md p-1 text-muted hover:bg-slate-100 disabled:opacity-40">
                    <ArrowDown className="size-4" aria-hidden />
                  </button>
                </span>
              ) : null}
              <Toggle
                label={`Use ${providerNames[provider]}`}
                checked={on}
                disabled={!editable || state.isLoading}
                onChange={value => save(value ? [...providers, provider] : providers.filter(item => item !== provider))}
              />
            </li>
          );
        })}
      </ol>
      {!providers.length ? <Notice tone="amber">No provider is on: this market sends no phone codes, so nobody here is asked to confirm a number.</Notice> : null}
      <p className="text-xs text-muted">Set each provider’s credentials in Integrations. Numbers already confirmed stay on profiles.</p>
      {state.error ? <Notice tone="red">{errorMessage(state.error)}</Notice> : null}
    </div>
  );
}
