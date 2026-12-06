/** SHQ's implementation guides (the API and store wizards), shared by SHQ and the admin app. */
export type GuideKey = 'api' | 'store';
export type GuideCodeLanguage = 'bash' | 'node' | 'python' | 'php' | 'json' | 'dns' | 'text';
export type GuideCheckKey =
  | 'identity_verified'
  | 'test_key'
  | 'test_call'
  | 'sandbox_funded'
  | 'test_order'
  | 'webhook_endpoint'
  | 'webhook_delivered'
  | 'live_active'
  | 'live_key'
  | 'live_funded'
  | 'store_created'
  | 'design_published'
  | 'products_listed'
  | 'prices_set'
  | 'store_published'
  | 'checkout_live'
  | 'domain_connected';

export type GuideStep = {
  id: string;
  title: string;
  summary: string;
  /** Paragraphs separated by a blank line; lines starting "- " are a list; **bold** and `code`. */
  body: string;
  screen: { path: string; label: string } | null;
  shows: string[];
  code: Array<{ language: GuideCodeLanguage; label: string; code: string }>;
  tips: string[];
  links: Array<{ label: string; href: string }>;
  checks: GuideCheckKey[];
};

export type GuideContent = { title: string; intro: string; steps: GuideStep[] };

/** The reseller's own values for a guide's {{placeholders}}. */
export type GuideContext = { api_url: string; docs_url: string; store_url: string; subdomain: string; currency: string; country: string; business: string };

/** Fills a guide's {{placeholders}} with the reseller's values; unknown ones are left as they are. */
export function fillGuide(text: string, context: Partial<GuideContext>) {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (whole, name: string) => (context as Record<string, string | undefined>)[name] ?? whole);
}
