import type { IntegrationsService } from '../integrations/integrations.service.js';
import type { AiService } from '../support/ai/ai.service.js';
import { aiProviders, type AiProviderName } from '../support/ai/providers.js';

/** Helen's model (`HELEN_MODEL`, provider:model on BitoCard's key), or null when she is off. */
export function helenModel(integrations: IntegrationsService, ai: AiService): { provider: AiProviderName; model: string } | null {
  const setting = String(integrations.config.HELEN_MODEL ?? '').trim();
  const [provider, ...rest] = setting.split(':');
  const model = rest.join(':').trim();
  if (!(aiProviders as readonly string[]).includes(provider) || !model || !ai.hasBitocardKey(provider as AiProviderName)) return null;
  return { provider: provider as AiProviderName, model };
}
