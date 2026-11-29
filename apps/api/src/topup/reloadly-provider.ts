import { productReceiverQuote, validateReceiverQuote } from './receiver-value.js';
import { reloadlyProducts, assertSameProduct } from './product-catalog.js';
import type {
  MobileTopUpProduct,
  MobileTopUpConfig,
  MobileTopUpCountry,
  MobileTopUpOperator,
  MobileTopUpProvider,
  ProviderTopUpRequest,
  ProviderTopUpResult,
} from './types.js';
import { MobileTopUpError } from './types.js';
import { providerLogoUrl } from './logo-url.js';
import { normalizeTopUpCountryCode } from './validation.js';

type ReloadlyDocument = Record<string, unknown> & {
  content?: unknown[];
  transactionId?: number | string;
  transaction?: unknown;
  status?: string;
};

type ReloadlyDiagnosticFailureCategory =
  | 'OAUTH_REJECTED'
  | 'PROVIDER_UNAUTHORIZED'
  | 'PROVIDER_FORBIDDEN'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_4XX'
  | 'PROVIDER_5XX'
  | 'PROVIDER_TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INVALID_PROVIDER_RESPONSE'
  | 'UNKNOWN';

type ReloadlyDiagnostic = {
  provider: 'RELOADLY';
  environment: 'SANDBOX' | 'PRODUCTION';
  operation: 'OAUTH_TOKEN' | 'COUNTRIES' | 'OPERATORS' | 'OPERATOR_DETECT' | 'FX_RATE' | 'TOPUP_SUBMIT' | 'TOPUP_STATUS' | 'CATALOG';
  failureCategory?: ReloadlyDiagnosticFailureCategory;
  providerHttpStatus?: number;
  providerErrorCode?: string;
  responseContentType?: string;
  durationMs: number;
  catalogRecordCount?: number;
};

function safeResponseContentType(response?: Response): string | undefined {
  const value = response?.headers.get('content-type');
  if (typeof value !== 'string') return undefined;
  const trimmed = value.split(';', 1)[0]?.trim();
  return trimmed && trimmed.length <= 128 ? trimmed : undefined;
}

export function safeProviderErrorCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/[^A-Za-z0-9_-]/g, '').toUpperCase();
  if (!normalized) return undefined;
  if (/TOKEN|SECRET|AUTHORIZATION|BEARER|ACCESS|CLIENT_ID|CLIENT_SECRET/i.test(normalized)) return undefined;
  return normalized.slice(0, 80);
}

export function classifyReloadlyFailure(
  operation: ReloadlyDiagnostic['operation'],
  status?: number,
  code?: unknown,
  cause?: unknown,
): ReloadlyDiagnosticFailureCategory {
  if (cause instanceof Error && /(timeout|timed out|abort|signal)/i.test(`${cause.name} ${cause.message}`)) return 'PROVIDER_TIMEOUT';
  if (status === 401 && operation === 'OAUTH_TOKEN') return 'OAUTH_REJECTED';
  if (status === 401) return 'PROVIDER_UNAUTHORIZED';
  if (status === 403) return 'PROVIDER_FORBIDDEN';
  if (status === 429) return 'PROVIDER_RATE_LIMITED';
  if (typeof status === 'number' && status >= 500) return 'PROVIDER_5XX';
  if (typeof status === 'number' && status >= 400) return 'PROVIDER_4XX';
  if (typeof code === 'string' && /INVALID|MALFORMED|FORMAT|UNSUPPORTED|SCHEMA/i.test(code)) return 'INVALID_PROVIDER_RESPONSE';
  if (typeof code === 'string' && /TIMEOUT|ABORT|RATE|TOO_MANY/i.test(code)) return 'PROVIDER_TIMEOUT';
  if (typeof cause === 'object' && cause !== null && 'cause' in cause) return 'UNKNOWN';
  return 'UNKNOWN';
}

function logReloadlyDiagnostic(diagnostic: ReloadlyDiagnostic) {
  console.warn('Reloadly diagnostics', { ...diagnostic });
}

function numericList(value: unknown): number[] {
  return Array.isArray(value)
    ? value.map(Number).filter((item) => Number.isFinite(item) && item > 0)
    : [];
}

function stringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

function providerCountryCode(value: unknown): string {
  const normalized = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(normalized)) {
    throw new MobileTopUpError(
      'INVALID_PROVIDER_RESPONSE',
      'Reloadly returned an invalid recharge country',
      502,
    );
  }
  return normalized;
}

function mapCountry(raw: Record<string, unknown>): MobileTopUpCountry {
  const code = providerCountryCode(raw.isoName ?? raw.countryCode ?? raw.code);
  const name = typeof raw.name === 'string'
    ? raw.name.trim()
    : typeof raw.countryName === 'string'
      ? raw.countryName.trim()
      : code;
  return {
    code,
    name: name.slice(0, 160) || code,
  };
}

function mapOperator(raw: Record<string, unknown>): MobileTopUpOperator {
  const id = Number(raw.operatorId ?? raw.id);
  const country = raw.country && typeof raw.country === 'object' && !Array.isArray(raw.country)
    ? raw.country as Record<string, unknown>
    : undefined;
  const countryCode = providerCountryCode(country?.isoName ?? raw.countryCode ?? raw.isoName);
  if (!Number.isInteger(id) || id <= 0) {
    throw new MobileTopUpError(
      'INVALID_PROVIDER_RESPONSE',
      'Reloadly returned an invalid recharge operator',
      502,
    );
  }
  const denominationType = String(raw.denominationType ?? '').toUpperCase() === 'RANGE'
    ? 'RANGE'
    : 'FIXED';
  const minAmount = Number(raw.minAmount);
  const maxAmount = Number(raw.maxAmount);
  return {
    id,
    provider: 'RELOADLY',
    logoUrl: Array.isArray(raw.logoUrls) ? raw.logoUrls.map(providerLogoUrl).find(url => url !== undefined) : undefined,
    name: String(raw.name ?? `Operator ${id}`).slice(0, 160),
    countryCode,
    status: raw.status !== false,
    bundle: raw.bundle === true,
    data: raw.data === true,
    combo: raw.combo === true,
    denominationType,
    senderCurrencyCode: String(raw.senderCurrencyCode ?? '').toUpperCase(),
    destinationCurrencyCode: String(raw.destinationCurrencyCode ?? '').toUpperCase(),
    fixedAmounts: numericList(raw.fixedAmounts),
    localFixedAmounts: Array.isArray(raw.localFixedAmounts) &&
      raw.localFixedAmounts.length === (Array.isArray(raw.fixedAmounts) ? raw.fixedAmounts.length : 0) &&
      raw.localFixedAmounts.every(value => typeof value === 'number' && Number.isFinite(value) && value > 0) &&
      Array.isArray(raw.fixedAmounts) && raw.fixedAmounts.every(value => typeof value === 'number' && Number.isFinite(value) && value > 0)
      ? raw.localFixedAmounts as number[] : [],
    // Reloadly calls denomination labels "Descriptions". Keep our internal
    // PlanNames contract, preferring the documented provider fields.
    fixedAmountsPlanNames: {
      ...stringMap(raw.fixedAmountsPlanNames),
      ...stringMap(raw.fixedAmountsDescriptions),
    },
    localFixedAmountsPlanNames: {
      ...stringMap(raw.localFixedAmountsPlanNames),
      ...stringMap(raw.localFixedAmountsDescriptions),
    },
    minAmount: Number.isFinite(minAmount) && minAmount > 0 ? minAmount : undefined,
    maxAmount: Number.isFinite(maxAmount) && maxAmount > 0 ? maxAmount : undefined,
  };
}

function mapTopUp(raw: ReloadlyDocument): ProviderTopUpResult {
  const nested = raw.transaction && typeof raw.transaction === 'object' && !Array.isArray(raw.transaction)
    ? raw.transaction as ReloadlyDocument
    : undefined;
  const details = nested ?? raw;
  const transactionId = raw.transactionId
    ?? details.transactionId
    ?? (typeof raw.transaction === 'string' || typeof raw.transaction === 'number'
      ? raw.transaction
      : undefined);
  const status = raw.status ?? details.status;
  if (transactionId === undefined || !status) {
    throw new MobileTopUpError('INVALID_PROVIDER_RESPONSE', 'Reloadly omitted recharge status data', 502);
  }
  const requestedAmount = Number(details.requestedAmount ?? details.amount ?? 0);
  const deliveredAmount = Number(details.deliveredAmount);
  const fee = Number(details.fee);
  const providerFailureCode = safeProviderErrorCode(
    details.errorCode ?? details.code ?? details.error ?? raw.errorCode ?? raw.code ?? raw.error,
  );
  return {
    rawStatus: String(status).toUpperCase(),
    ...(providerFailureCode ? { providerFailureCode } : {}),
    transactionId: String(transactionId),
    status: String(status).toUpperCase(),
    operatorTransactionId: details.operatorTransactionId == null
      ? undefined
      : String(details.operatorTransactionId),
    requestedAmount: Number.isFinite(requestedAmount) ? requestedAmount : 0,
    requestedAmountCurrencyCode: String(details.requestedAmountCurrencyCode ?? '').toUpperCase(),
    deliveredAmount: Number.isFinite(deliveredAmount) ? deliveredAmount : undefined,
    deliveredAmountCurrencyCode: details.deliveredAmountCurrencyCode == null
      ? undefined
      : String(details.deliveredAmountCurrencyCode).toUpperCase(),
    fee: Number.isFinite(fee) ? fee : undefined,
  };
}

export class ReloadlyTopUpProvider implements MobileTopUpProvider {
  readonly name = 'RELOADLY' as const;
  private token?: { value: string; expiresAt: number };

  constructor(
    private readonly config: MobileTopUpConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private runtimeEnvironment() {
    return this.config.environment === 'production' ? 'PRODUCTION' : 'SANDBOX';
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.value;
    if (!this.config.clientId || !this.config.clientSecret) {
      throw new MobileTopUpError('TOPUP_CONFIGURATION_ERROR', 'Reloadly credentials are unavailable', 503);
    }
    const startedAt = Date.now();
    let response: Response;
    try {
      response = await this.fetchImpl(this.config.authUrl, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          grant_type: 'client_credentials',
          audience: this.config.airtimeBaseUrl,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      logReloadlyDiagnostic({
        provider: 'RELOADLY',
        environment: this.runtimeEnvironment(),
        operation: 'OAUTH_TOKEN',
        failureCategory: classifyReloadlyFailure('OAUTH_TOKEN', undefined, undefined, error),
        responseContentType: undefined,
        durationMs: Date.now() - startedAt,
      });
      throw new MobileTopUpError('RELOADLY_UNAVAILABLE', 'Mobile recharge authentication is unavailable', 502);
    }
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    const token = typeof body.access_token === 'string' ? body.access_token : undefined;
    const expiresIn = Number(body.expires_in);
    if (!response.ok || !token || !Number.isFinite(expiresIn)) {
      logReloadlyDiagnostic({
        provider: 'RELOADLY',
        environment: this.runtimeEnvironment(),
        operation: 'OAUTH_TOKEN',
        failureCategory: classifyReloadlyFailure('OAUTH_TOKEN', response.status, body.errorCode ?? body.code ?? body.error, undefined),
        providerHttpStatus: response.status,
        providerErrorCode: safeProviderErrorCode(body.errorCode ?? body.code ?? body.error),
        responseContentType: safeResponseContentType(response),
        durationMs: Date.now() - startedAt,
      });
      throw new MobileTopUpError('RELOADLY_AUTHENTICATION_FAILED', 'Reloadly authentication failed', 502);
    }
    this.token = { value: token, expiresAt: Date.now() + Math.max(1, expiresIn) * 1000 };
    logReloadlyDiagnostic({
      provider: 'RELOADLY',
      environment: this.runtimeEnvironment(),
      operation: 'OAUTH_TOKEN',
      durationMs: Date.now() - startedAt,
    });
    return token;
  }

  private async request(path: string, init: RequestInit = {}, retryCountryLookup = true): Promise<ReloadlyDocument> {
    const token = await this.accessToken();
    const operation: ReloadlyDiagnostic['operation'] =
      path === 'countries' ? 'COUNTRIES' :
      path === 'operators/fx-rate' ? 'FX_RATE' :
      path.startsWith('operators/auto-detect/') ? 'OPERATOR_DETECT' :
      path.startsWith('operators/') ? 'OPERATORS' :
      path === 'topups-async' ? 'TOPUP_SUBMIT' :
      path.includes('/status') || path.startsWith('topups/reports/') ? 'TOPUP_STATUS' :
      'CATALOG';
    const url = new URL(path, `${this.config.airtimeBaseUrl}/`);
    if (url.origin !== this.config.airtimeBaseUrl) {
      throw new MobileTopUpError('INVALID_PROVIDER_URL', 'Refusing an unexpected Reloadly URL', 500);
    }
    const startedAt = Date.now();
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/com.reloadly.topups-v1+json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
        signal: init.signal ?? AbortSignal.timeout(15_000),
      });
    } catch (error) {
      logReloadlyDiagnostic({
        provider: 'RELOADLY',
        environment: this.runtimeEnvironment(),
        operation,
        failureCategory: classifyReloadlyFailure(operation, undefined, undefined, error),
        responseContentType: undefined,
        durationMs: Date.now() - startedAt,
      });
      throw new MobileTopUpError('RELOADLY_UNAVAILABLE', 'Reloadly is temporarily unavailable', 502);
    }
    const body = await response.json().catch(() => ({})) as ReloadlyDocument;
    if (!response.ok) {
      const rawCode = typeof body.errorCode === 'string'
        ? body.errorCode
        : typeof body.code === 'string' ? body.code : 'REQUEST_FAILED';
      const code = rawCode.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80).toUpperCase();
      logReloadlyDiagnostic({
        provider: 'RELOADLY',
        environment: this.runtimeEnvironment(),
        operation,
        failureCategory: classifyReloadlyFailure(operation, response.status, code, undefined),
        providerHttpStatus: response.status,
        providerErrorCode: safeProviderErrorCode(code),
        responseContentType: safeResponseContentType(response),
        durationMs: Date.now() - startedAt,
      });
      if (response.status === 401) {
        if (this.token?.value === token) this.token = undefined;
        if (retryCountryLookup && path === 'countries' && (init.method ?? 'GET') === 'GET') {
          return this.request(path, init, false);
        }
      }
      throw new MobileTopUpError(`RELOADLY_${code}`, 'Reloadly rejected the recharge request', response.status >= 500 ? 502 : 400);
    }
    return body;
  }

  async listCountries(): Promise<MobileTopUpCountry[]> {
    const startedAt = Date.now();
    const body = await this.request('countries');
    const raw = Array.isArray(body) ? body : body.content;
    if (!Array.isArray(raw) || raw.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
      logReloadlyDiagnostic({
        provider: 'RELOADLY',
        environment: this.runtimeEnvironment(),
        operation: 'COUNTRIES',
        failureCategory: 'INVALID_PROVIDER_RESPONSE',
        durationMs: Date.now() - startedAt,
      });
      throw new MobileTopUpError('INVALID_PROVIDER_RESPONSE', 'Reloadly returned an invalid catalog', 502);
    }
    const mapped = raw
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map(mapCountry);
    logReloadlyDiagnostic({
      provider: 'RELOADLY',
      environment: this.runtimeEnvironment(),
      operation: 'COUNTRIES',
      durationMs: Date.now() - startedAt,
      catalogRecordCount: mapped.length,
    });
    return mapped;
  }

  async listOperators(countryCode: string): Promise<MobileTopUpOperator[]> {
    const normalizedCountry = normalizeTopUpCountryCode(countryCode);
    // Fetch the full service catalog: data and bundles can have their own
    // operator IDs, which must survive selection and product revalidation.
    // Do not use dataOnly/bundlesOnly here: this list also serves airtime.
    const query = new URLSearchParams({
      includeData: 'true',
      includeBundles: 'true',
      includeCombo: 'true',
    });
    const body = await this.request(`operators/countries/${normalizedCountry}?${query}`);
    const raw = Array.isArray(body) ? body : body.content;
    if (!Array.isArray(raw) || raw.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
      throw new MobileTopUpError('INVALID_PROVIDER_RESPONSE', 'Reloadly returned an invalid catalog', 502);
    }
    return raw
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map(mapOperator)
      .filter((operator) => operator.status);
  }

  async detectOperator(phone: string, countryCode: string): Promise<MobileTopUpOperator> {
    const normalizedCountry = normalizeTopUpCountryCode(countryCode);
    const providerPhone = phone.replace(/\D/g, '');
    if (!/^[1-9]\d{7,14}$/.test(providerPhone)) {
      throw new MobileTopUpError(
        'INVALID_TOPUP_PHONE',
        'Enter a valid mobile number',
        400,
      );
    }
    const body = await this.request(
      `operators/auto-detect/phone/${providerPhone}/countries/${normalizedCountry}`,
    );
    return mapOperator(body);
  }

  async getOperator(operatorId: number): Promise<MobileTopUpOperator> {
    return mapOperator(await this.request(`operators/${operatorId}`));
  }

  async listProducts(country: string, id: number) {
    const operator = await this.getOperator(id);
    if (operator.id !== id || operator.countryCode !== country || !operator.status) throw new MobileTopUpError('TOPUP_OPERATOR_COUNTRY_MISMATCH', 'Operator is unavailable for this destination', 400);
    return reloadlyProducts(operator);
  }

  async quoteReceiverValue(product: MobileTopUpProduct, amount: number) {
    if (product.amountType === 'FIXED' && product.deliveredValue !== undefined) return productReceiverQuote(product, amount);
    // Read-only provider calculation: fxRate is the receiving value for this requested amount,
    // not a multiplier (Reloadly FX endpoint contract).
    const body = await this.request('operators/fx-rate', {
      method: 'POST', body: JSON.stringify({ operatorId: product.operatorId, amount }),
    });
    if (body.id !== product.operatorId) throw new MobileTopUpError('INVALID_PROVIDER_RESPONSE', 'FX operator mismatch', 502);
    return validateReceiverQuote({ amount: body.fxRate as number, currency: body.currencyCode as string,
      senderAmount: amount, senderCurrency: product.priceCurrency, source: 'RELOADLY_FX',
      quotedAt: new Date().toISOString() }, product, amount);
  }

  async submitTopUp(input: ProviderTopUpRequest): Promise<ProviderTopUpResult> {
    if (input.productSnapshot) {
      const current = (await this.listProducts(input.recipientCountryCode, input.operatorId)).find(p => p.id === input.productId);
      if (!current) throw new MobileTopUpError('TOPUP_QUOTE_CHANGED', 'Product is no longer available', 400);
      assertSameProduct(input.productSnapshot, current);
    }
    const senderPhone = this.config.senderPhoneCountry && this.config.senderPhoneNumber
      ? {
          countryCode: normalizeTopUpCountryCode(this.config.senderPhoneCountry),
          number: this.config.senderPhoneNumber.replace(/\D/g, ''),
        }
      : undefined;
    const recipientCountryCode = normalizeTopUpCountryCode(input.recipientCountryCode);
    // Use Reloadly's asynchronous top-up endpoint so a provider transaction ID
    // is returned immediately and can be persisted before later status polling.
    // This sharply reduces the ambiguous "provider may have accepted it but the
    // synchronous response was lost" window that can otherwise strand a paid
    // recharge in TOPUP_SUBMISSION_UNKNOWN.
    const body = await this.request('topups-async', {
      method: 'POST',
      body: JSON.stringify({
        operatorId: input.operatorId,
        amount: input.amount,
        useLocalAmount: false,
        customIdentifier: input.customIdentifier,
        recipientPhone: {
          countryCode: recipientCountryCode,
          number: input.recipientPhone.replace(/\D/g, ''),
        },
        ...(senderPhone ? { senderPhone } : {}),
      }),
    });
    const transactionId = body.transactionId;
    if (transactionId === undefined || transactionId === null || String(transactionId).trim() === '') {
      throw new MobileTopUpError('INVALID_PROVIDER_RESPONSE', 'Reloadly omitted the asynchronous transaction ID', 502);
    }
    return {
      transactionId: String(transactionId),
      status: 'PROCESSING',
      requestedAmount: input.amount,
      requestedAmountCurrencyCode: input.providerCurrency ?? this.config.billingCurrency,
    };
  }

  async getTopUpStatus(transactionId: string): Promise<ProviderTopUpResult> {
    return mapTopUp(await this.request(`topups/${encodeURIComponent(transactionId)}/status`));
  }

  async findTopUpByCustomIdentifier(customIdentifier: string): Promise<ProviderTopUpResult | undefined> {
    const identifier = customIdentifier.trim();
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(identifier)) {
      throw new MobileTopUpError('INVALID_TOPUP_IDENTIFIER', 'Invalid recharge reconciliation identifier', 400);
    }
    const params = new URLSearchParams({ size: '2', page: '1', customIdentifier: identifier });
    const body = await this.request(`topups/reports/transactions?${params.toString()}`);
    const rows = Array.isArray(body.content) ? body.content : [];
    const exact = rows.filter((row): row is ReloadlyDocument => Boolean(row) && typeof row === 'object' && !Array.isArray(row) &&
      String((row as Record<string, unknown>).customIdentifier ?? '') === identifier);
    if (exact.length === 0) return undefined;
    if (exact.length !== 1) {
      throw new MobileTopUpError('INVALID_PROVIDER_RESPONSE', 'Reloadly returned ambiguous reconciliation results', 502);
    }
    return mapTopUp(exact[0]!);
  }
}

export class ReloadlySandboxTopUpProvider extends ReloadlyTopUpProvider {
  constructor(config: MobileTopUpConfig, fetchImpl: typeof fetch = fetch) {
    if (config.environment !== 'sandbox') {
      throw new MobileTopUpError('TOPUP_CONFIGURATION_ERROR', 'Reloadly sandbox provider requires sandbox configuration', 500);
    }
    super(config, fetchImpl);
  }
}

export class ReloadlyProductionTopUpProvider extends ReloadlyTopUpProvider {
  constructor(config: MobileTopUpConfig, fetchImpl: typeof fetch = fetch) {
    if (config.environment !== 'production') {
      throw new MobileTopUpError('TOPUP_CONFIGURATION_ERROR', 'Reloadly production provider requires production configuration', 500);
    }
    super(config, fetchImpl);
  }
}
