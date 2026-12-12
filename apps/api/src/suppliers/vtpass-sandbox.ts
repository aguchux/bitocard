import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { randomBytes } from 'node:crypto';
import { IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, personOf, RealmOnly } from '../auth/caller.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma, VtpassSandboxTest } from '../generated/prisma/client.js';
import { inSandbox, urlsFor } from '../integrations/endpoints.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { ProviderError, providerRequest } from '../payments/provider-error.js';
import { ProductOnly } from '../products/product.js';

export const vtpassScenarios = ['success', 'pending', 'unexpected', 'no_response', 'timeout', 'failed'] as const;
export type VtpassScenario = (typeof vtpassScenarios)[number];

/** How a service is paid: which fields VTpass wants and which sandbox number decides the outcome. */
type Kind = 'airtime' | 'data' | 'smile' | 'foreign' | 'jamb' | 'waec' | 'electricity' | 'tv' | 'startimes' | 'other';

type ServiceDef = {
  key: string;
  group: string;
  label: string;
  kind: Kind;
  /** VTpass's serviceID, or the words to find it by in VTpass's own service list when its ID is not documented. */
  serviceId: string;
  find?: { identifier: string; words: string[] };
  /** For Smile: its airtime or its data plans. */
  variation?: 'airtime' | 'plan';
  amount?: number;
};

const electricity = (serviceId: string, label: string, amount = 2000): ServiceDef => ({ key: serviceId, group: 'Electricity Bill', label, kind: 'electricity', serviceId, amount });

/** Every service on VTpass's integration form, in its order. */
export const vtpassSandboxServices: ServiceDef[] = [
  { key: 'airtel', group: 'Airtime Recharge', label: 'Airtel Airtime VTU', kind: 'airtime', serviceId: 'airtel' },
  { key: 'etisalat', group: 'Airtime Recharge', label: 'T2 (9mobile) Airtime VTU', kind: 'airtime', serviceId: 'etisalat' },
  { key: 'foreign-airtime', group: 'Airtime Recharge', label: 'International Airtime', kind: 'foreign', serviceId: 'foreign-airtime' },
  { key: 'glo', group: 'Airtime Recharge', label: 'GLO Airtime VTU', kind: 'airtime', serviceId: 'glo' },
  { key: 'mtn', group: 'Airtime Recharge', label: 'MTN Airtime VTU', kind: 'airtime', serviceId: 'mtn' },
  { key: 'smile-airtime', group: 'Airtime Recharge', label: 'Smile Network Payment', kind: 'smile', serviceId: 'smile-direct', variation: 'airtime' },
  { key: 'airtel-data', group: 'Data Services', label: 'Airtel Data', kind: 'data', serviceId: 'airtel-data' },
  { key: 'etisalat-data', group: 'Data Services', label: 'T2 (9mobile) Data', kind: 'data', serviceId: 'etisalat-data' },
  { key: 'glo-data', group: 'Data Services', label: 'GLO Data', kind: 'data', serviceId: 'glo-data' },
  { key: 'glo-data-best', group: 'Data Services', label: 'GLO Data (Best Value)', kind: 'data', serviceId: 'glo-sme-data', find: { identifier: 'data', words: ['glo', 'best'] } },
  { key: 'mtn-data', group: 'Data Services', label: 'MTN Data', kind: 'data', serviceId: 'mtn-data' },
  { key: 'smile-data', group: 'Data Services', label: 'Smile Payment', kind: 'smile', serviceId: 'smile-direct', variation: 'plan' },
  { key: 'jamb', group: 'Education', label: 'JAMB PIN VENDING (UTME & Direct Entry)', kind: 'jamb', serviceId: 'jamb' },
  { key: 'waec', group: 'Education', label: 'WAEC Result Checker PIN', kind: 'waec', serviceId: 'waec' },
  electricity('aba-electric', 'Aba Electric Payment - APLE'),
  electricity('abuja-electric', 'Abuja Electricity Distribution Company - AEDC'),
  electricity('benin-electric', 'Benin Electricity - BEDC'),
  electricity('eko-electric', 'Eko Electric Payment - EKEDC'),
  electricity('enugu-electric', 'Enugu Electric - EEDC'),
  electricity('ibadan-electric', 'IBEDC - Ibadan Electricity Distribution Company', 5000),
  electricity('ikeja-electric', 'Ikeja Electric Payment'),
  electricity('jos-electric', 'Jos Electric - JED'),
  electricity('kaduna-electric', 'Kaduna Electric - KAEDCO'),
  electricity('kano-electric', 'KEDCO - Kano Electric'),
  electricity('portharcourt-electric', 'PHED - Port Harcourt Electric'),
  electricity('yola-electric', 'Yola Electric Disco Payment - YEDC'),
  { key: 'smsclone', group: 'Other Merchants/Services', label: 'SMSclone.com', kind: 'other', serviceId: 'smsclone', find: { identifier: 'other-services', words: ['smsclone'] }, amount: 100 },
  { key: 'dstv', group: 'TV Subscription', label: 'DSTV Subscription', kind: 'tv', serviceId: 'dstv' },
  { key: 'gotv', group: 'TV Subscription', label: 'Gotv Payment', kind: 'tv', serviceId: 'gotv' },
  { key: 'startimes', group: 'TV Subscription', label: 'Startimes Subscription', kind: 'startimes', serviceId: 'startimes' },
];

const scenarioLabels: Record<VtpassScenario, string> = {
  success: 'Successful',
  pending: 'Pending',
  unexpected: 'Unexpected response',
  no_response: 'No response',
  timeout: 'Timeout',
  failed: 'Failed',
};

/** VTpass's sandbox numbers for every scenario but success and failed (the same on every page that has the table). */
const eventNumbers: Partial<Record<VtpassScenario, string>> = { pending: '201000000000', unexpected: '500000000000', no_response: '400000000000', timeout: '300000000000' };

/** The number that decides the sandbox's outcome for a kind of service, or null where VTpass's sandbox has no such case. */
export function sandboxNumber(kind: Kind, scenario: VtpassScenario, meterType: 'prepaid' | 'postpaid' = 'prepaid'): string | null {
  if (kind === 'jamb') return scenario === 'success' ? '0123456789' : scenario === 'failed' ? '9876543210' : null;
  if (kind === 'waec') return scenario === 'success' ? '08011111111' : null;
  if (eventNumbers[scenario]) return eventNumbers[scenario];
  const success = kind === 'electricity' ? (meterType === 'postpaid' ? '1010101010101' : '1111111111111') : kind === 'tv' || kind === 'startimes' ? '1212121212' : '08011111111';
  if (scenario === 'success') return success;
  return kind === 'electricity' ? '1234567890123' : kind === 'tv' || kind === 'startimes' ? '1234567890' : '08099999999';
}

export function scenariosFor(kind: Kind) {
  return vtpassScenarios.filter(scenario => sandboxNumber(kind, scenario) !== null);
}

type Variation = { variation_code: string; name: string; variation_amount: string | number };
type PayResponse = { code?: string; response_description?: string; requestId?: string; content?: { transactions?: { status?: string; transactionId?: string | number } } };

/** VTpass's request_id: the Lagos date and time (YYYYMMDDHHmm) first, as VTpass requires, then `BCVT` and random hex. */
export function sandboxRequestId(now = new Date()) {
  const stamp = new Date(now.getTime() + 60 * 60 * 1000).toISOString().replace(/[^0-9]/g, '').slice(0, 12);
  return `${stamp}BCVT${randomBytes(6).toString('hex')}`;
}

const conflict = (code: string, message: string, param?: string) => new ApiError(HttpStatus.CONFLICT, 'conflict_error', code, message, param);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});
const message = (error: unknown) => (error instanceof Error ? error.message.replace(/^vtpass: /, '') : 'unknown error');
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(record) : []);

/**
 * Runs every service on VTpass's integration form against VTpass's sandbox, one request per scenario (successful,
 * pending, unexpected response, no response, timeout, failed) using VTpass's sandbox numbers, and keeps each request_id
 * with VTpass's answer, so the list VTpass asks for before going live can be copied from one page. Refused unless VTpass's
 * Sandbox switch is on, so it never spends live money. Nothing here touches BitoCard's orders or ledger.
 */
@Injectable()
export class VtpassSandboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    private readonly audit: AuditService,
  ) {}

  private sandboxOn() {
    return inSandbox(this.integrations.config, 'vtpass');
  }

  private configured() {
    const config = this.integrations.config;
    return Boolean(config.VTPASS_API_KEY && config.VTPASS_PUBLIC_KEY && config.VTPASS_SECRET_KEY);
  }

  /** VTpass's sandbox with BitoCard's saved (sandbox) keys; refused while the Sandbox switch is off. */
  private client() {
    const config = this.integrations.config;
    if (!this.sandboxOn()) throw conflict('vtpass_not_in_sandbox', 'Switch VTpass to its sandbox (Settings > Integrations > VTpass) first: these tests never run against live.');
    if (!this.configured()) throw conflict('vtpass_not_configured', 'Save VTpass’s sandbox API key, public key and secret key first (Settings > Integrations > VTpass).');
    const base = String(urlsFor(config, 'sandbox').VTPASS_API_URL).replace(/\/+$/, '');
    const keys = { api: config.VTPASS_API_KEY ?? '', public: config.VTPASS_PUBLIC_KEY ?? '', secret: config.VTPASS_SECRET_KEY ?? '' };
    return {
      get: <T>(path: string) => providerRequest<T>('vtpass', `${base}${path}`, { headers: { 'api-key': keys.api, 'public-key': keys.public } }),
      post: <T>(path: string, body: unknown) => providerRequest<T>('vtpass', `${base}${path}`, { method: 'POST', headers: { 'api-key': keys.api, 'secret-key': keys.secret }, body }),
    };
  }

  /** The services with their scenarios and every run so far. */
  async overview() {
    const tests = await this.prisma.vtpassSandboxTest.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
    return {
      object: 'vtpass_sandbox' as const,
      sandbox: this.sandboxOn(),
      configured: this.configured(),
      services: vtpassSandboxServices.map(service => ({
        key: service.key,
        group: service.group,
        label: service.label,
        service_id: service.serviceId,
        kind: service.kind,
        scenarios: scenariosFor(service.kind),
      })),
      tests: tests.map(test => this.present(test)),
    };
  }

  private service(key: string) {
    const service = vtpassSandboxServices.find(item => item.key === key);
    if (!service) throw conflict('service_unknown', 'No such VTpass service.', 'service');
    return service;
  }

  /** The serviceID to use: VTpass's own list decides where BitoCard does not know it for sure (GLO Best Value, SMSclone). */
  private async serviceId(api: ReturnType<VtpassSandboxService['client']>, service: ServiceDef) {
    if (!service.find) return service.serviceId;
    try {
      const res = await api.get<{ content?: unknown }>(`/services?identifier=${encodeURIComponent(service.find.identifier)}`);
      const found = list(res.content).find(item => {
        const text = `${String(item.serviceID ?? '')} ${String(item.name ?? '')}`.toLowerCase();
        return service.find!.words.every(word => text.includes(word));
      });
      return typeof found?.serviceID === 'string' ? found.serviceID : service.serviceId;
    } catch {
      return service.serviceId;
    }
  }

  private async variationList(api: ReturnType<VtpassSandboxService['client']>, serviceId: string, extra = '') {
    const res = await api.get<{ content?: { variations?: Variation[]; varations?: Variation[] } }>(`/service-variations?serviceID=${encodeURIComponent(serviceId)}${extra}`);
    return res.content?.variations ?? res.content?.varations ?? [];
  }

  /** A service's plans, for the page's variation picker. */
  async variations(key: string) {
    const service = this.service(key);
    const api = this.client();
    if (['airtime', 'electricity', 'foreign'].includes(service.kind)) return { object: 'list' as const, data: [] };
    const serviceId = await this.serviceId(api, service);
    try {
      const data = (await this.variationList(api, serviceId)).map(item => ({ code: item.variation_code, name: item.name, amount: Number(item.variation_amount) || 0 }));
      return { object: 'list' as const, data };
    } catch (error) {
      throw conflict('vtpass_refused', `VTpass’s sandbox did not list the plans (${message(error)}).`);
    }
  }

  /** One test: the account check where the service has one, then the payment with the scenario's sandbox number. */
  async run(adminId: string, input: RunTestDto) {
    const service = this.service(input.service);
    const scenario = input.scenario;
    const meterType = input.meter_type ?? 'prepaid';
    const number = sandboxNumber(service.kind, scenario, meterType);
    if (!number) throw conflict('scenario_unavailable', `VTpass’s sandbox has no “${scenarioLabels[scenario]}” case for ${service.label}.`, 'scenario');
    const api = this.client();
    const phone = this.integrations.config.VTPASS_CONTACT_PHONE || '08011111111';
    const serviceId = await this.serviceId(api, service);
    const details: Record<string, unknown> = { number };
    let body: Record<string, unknown>;
    try {
      body = await this.prepare(api, service, serviceId, number, phone, input, details);
    } catch (error) {
      throw conflict('vtpass_refused', `VTpass’s sandbox could not prepare the test (${message(error)}).`);
    }
    const test = await this.prisma.vtpassSandboxTest.create({
      data: { serviceId, service: service.key, scenario, requestId: sandboxRequestId(), status: 'SENDING', details: details as Prisma.InputJsonValue, createdById: adminId || null },
    });
    let updated: VtpassSandboxTest;
    try {
      const res = await api.post<PayResponse>('/pay', { request_id: test.requestId, serviceID: serviceId, ...body });
      updated = await this.prisma.vtpassSandboxTest.update({ where: { id: test.id }, data: this.answer(res) });
    } catch (error) {
      // No answer is not a failure: VTpass may have the request, and Requery finds it by its request_id.
      const unclear = !(error instanceof ProviderError) || !error.definite;
      updated = await this.prisma.vtpassSandboxTest.update({ where: { id: test.id }, data: { status: unclear ? 'UNCLEAR' : 'ERROR', lastError: message(error) } });
    }
    await this.audit.record({ actorId: adminId || null, action: 'vtpass_sandbox.run', targetType: 'integration', targetId: 'vtpass', before: null, after: { test: test.id, service: service.key, scenario, request_id: test.requestId, status: updated.status } });
    return this.present(updated);
  }

  /** The payment's fields for the service (beside request_id and serviceID), after any lookups and account check. */
  private async prepare(api: ReturnType<VtpassSandboxService['client']>, service: ServiceDef, serviceId: string, number: string, phone: string, input: RunTestDto, details: Record<string, unknown>) {
    const pick = async (filter: (item: Variation) => boolean = () => true, extra = '') => {
      const items = await this.variationList(api, serviceId, extra);
      const chosen = (input.variation_code && items.find(item => item.variation_code === input.variation_code)) || items.find(filter) || items[0];
      if (!chosen) throw new Error('no variation listed');
      details.variation_code = chosen.variation_code;
      details.variation = chosen.name;
      return chosen;
    };
    const amountOf = (variation?: Variation) => input.amount ?? (Number(variation?.variation_amount) || service.amount || 100);
    const verify = async (body: Record<string, unknown>, path = '/merchant-verify') => {
      try {
        const res = await api.post<{ code?: string; content?: Record<string, unknown> }>(path, body);
        const content = record(res.content);
        details.verify = { code: res.code ?? null, name: content.Customer_Name ?? null, error: content.error ?? null };
        return content;
      } catch (error) {
        details.verify = { error: message(error) };
        return {};
      }
    };
    switch (service.kind) {
      case 'airtime': {
        const amount = input.amount ?? 100;
        details.amount = amount;
        return { amount, phone: number };
      }
      case 'data': {
        const variation = await pick();
        details.amount = amountOf(variation);
        return { billersCode: number, variation_code: variation.variation_code, amount: details.amount, phone: number };
      }
      case 'smile': {
        const email = input.email ?? 'tester@sandbox.com';
        details.email = email;
        await verify({ billersCode: email, serviceID: serviceId }, '/merchant-verify/smile/email');
        const airtime = (item: Variation) => /airtime/i.test(`${item.variation_code} ${item.name}`);
        const variation = await pick(service.variation === 'airtime' ? airtime : item => !airtime(item));
        details.amount = amountOf(variation);
        return { billersCode: number, variation_code: variation.variation_code, amount: details.amount, phone: number };
      }
      case 'foreign': {
        const countries = list((await api.get<{ content?: { countries?: unknown } }>('/get-international-airtime-countries')).content?.countries);
        const country = String((countries.find(item => item.code === 'GH') ?? countries[0])?.code ?? '');
        if (!country) throw new Error('no country listed');
        const types = list((await api.get<{ content?: unknown }>(`/get-international-airtime-product-types?code=${country}`)).content);
        const type = String((types.find(item => /top ?up/i.test(String(item.name ?? ''))) ?? types[0])?.product_type_id ?? '');
        if (!type) throw new Error('no product type listed');
        const operators = list((await api.get<{ content?: unknown }>(`/get-international-airtime-operators?code=${country}&product_type_id=${type}`)).content);
        const operator = String(operators[0]?.operator_id ?? '');
        if (!operator) throw new Error('no operator listed');
        const variation = await pick(() => true, `&operator_id=${operator}&product_type_id=${type}`);
        const email = input.email ?? 'sandbox@bitocard.com';
        Object.assign(details, { country_code: country, product_type_id: type, operator_id: operator, email, amount: amountOf(variation) });
        return { billersCode: number, variation_code: variation.variation_code, amount: details.amount, phone: number, operator_id: operator, country_code: country, product_type_id: type, email };
      }
      case 'jamb': {
        const variation = await pick();
        await verify({ billersCode: number, serviceID: serviceId, type: variation.variation_code });
        details.amount = amountOf(variation);
        return { variation_code: variation.variation_code, billersCode: number, amount: details.amount, phone };
      }
      case 'waec': {
        const variation = await pick();
        details.amount = amountOf(variation);
        return { variation_code: variation.variation_code, amount: details.amount, quantity: 1, phone: number };
      }
      case 'electricity': {
        const type = input.meter_type ?? 'prepaid';
        await verify({ billersCode: number, serviceID: serviceId, type });
        const amount = input.amount ?? service.amount ?? 2000;
        Object.assign(details, { meter_type: type, amount });
        return { billersCode: number, variation_code: type, amount, phone };
      }
      case 'tv': {
        const content = await verify({ billersCode: number, serviceID: serviceId });
        const subscription = input.subscription_type ?? 'change';
        details.subscription_type = subscription;
        if (subscription === 'renew') {
          const renewal = Number(content.Renewal_Amount);
          const variation = Number.isFinite(renewal) && renewal > 0 ? undefined : await pick();
          details.amount = input.amount ?? (Number.isFinite(renewal) && renewal > 0 ? renewal : amountOf(variation));
          return { billersCode: number, amount: details.amount, phone, subscription_type: 'renew' };
        }
        const variation = await pick();
        details.amount = amountOf(variation);
        return { billersCode: number, variation_code: variation.variation_code, amount: details.amount, phone, subscription_type: 'change', quantity: 1 };
      }
      case 'startimes': {
        await verify({ billersCode: number, serviceID: serviceId });
        const variation = await pick(item => item.variation_code !== 'ewallet');
        details.amount = amountOf(variation);
        return { billersCode: number, variation_code: variation.variation_code, amount: details.amount, phone };
      }
      default: {
        let variation: Variation | undefined;
        try {
          variation = await pick();
        } catch {
          variation = undefined;
        }
        details.amount = amountOf(variation);
        return { billersCode: number, ...(variation ? { variation_code: variation.variation_code } : {}), amount: details.amount, phone: number };
      }
    }
  }

  /** VTpass's answer as it is kept: its code, words, transaction status and ID. */
  private answer(res: PayResponse) {
    const status = res.content?.transactions?.status ?? (res.code === '000' ? 'delivered' : res.response_description || 'unknown');
    const id = res.content?.transactions?.transactionId;
    return {
      status: String(status).toLowerCase(),
      responseCode: res.code ?? null,
      responseDescription: res.response_description ?? null,
      transactionId: id === undefined || id === null ? null : String(id),
      lastError: null,
      checkedAt: new Date(),
    };
  }

  /** Asks VTpass for a test's state again by its request_id. */
  async requery(id: string) {
    const test = await this.prisma.vtpassSandboxTest.findUnique({ where: { id } });
    if (!test) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such test.');
    const api = this.client();
    let updated: VtpassSandboxTest;
    try {
      const res = await api.post<PayResponse>('/requery', { request_id: test.requestId });
      updated = await this.prisma.vtpassSandboxTest.update({ where: { id }, data: { ...this.answer(res), transactionId: this.answer(res).transactionId ?? test.transactionId } });
    } catch (error) {
      updated = await this.prisma.vtpassSandboxTest.update({ where: { id }, data: { lastError: `Could not requery: ${message(error)}`, checkedAt: new Date() } });
    }
    return this.present(updated);
  }

  present(test: VtpassSandboxTest) {
    const service = vtpassSandboxServices.find(item => item.key === test.service);
    return {
      object: 'vtpass_sandbox_test' as const,
      id: test.id,
      service: test.service,
      service_id: test.serviceId,
      label: service?.label ?? test.service,
      group: service?.group ?? null,
      scenario: test.scenario as VtpassScenario,
      scenario_label: scenarioLabels[test.scenario as VtpassScenario] ?? test.scenario,
      request_id: test.requestId,
      status: test.status,
      response_code: test.responseCode,
      response_description: test.responseDescription,
      transaction_id: test.transactionId,
      details: record(test.details),
      note: test.lastError,
      created_at: test.createdAt.toISOString(),
      checked_at: test.checkedAt?.toISOString() ?? null,
    };
  }
}

class RunTestDto {
  @IsString() @MaxLength(40) service: string;
  @IsIn(vtpassScenarios) scenario: VtpassScenario;
  @IsOptional() @IsString() @Matches(/^[A-Za-z0-9._-]{1,80}$/) variation_code?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000) amount?: number;
  @IsOptional() @IsIn(['prepaid', 'postpaid']) meter_type?: 'prepaid' | 'postpaid';
  @IsOptional() @IsIn(['change', 'renew']) subscription_type?: 'change' | 'renew';
  @IsOptional() @IsEmail() @MaxLength(120) email?: string;
}

/** Admins: runs against VTpass's sandbox (operations and finance), with the request_ids VTpass asks for at sign-off. */
@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin/vtpass-sandbox')
@ProductOnly('bitocard')
export class AdminVtpassSandboxController {
  constructor(private readonly sandbox: VtpassSandboxService) {}

  @Get()
  @AdminRoles('operations', 'finance')
  overview() {
    return this.sandbox.overview();
  }

  @Get('services/:key/variations')
  @AdminRoles('operations', 'finance')
  variations(@Param('key') key: string) {
    return this.sandbox.variations(key);
  }

  @Post('tests')
  @AdminRoles('operations', 'finance')
  run(@CurrentCaller() caller: Caller, @Body() body: RunTestDto) {
    return this.sandbox.run(personOf(caller), body);
  }

  @Post('tests/:id/requery')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations', 'finance')
  requery(@Param('id', ParseUUIDPipe) id: string) {
    return this.sandbox.requery(id);
  }
}
