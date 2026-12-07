import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";

export type MailClass =
  | "first_class"
  | "priority"
  | "certified"
  | "certified_return_receipt"
  | "fedex_ground"
  | "fedex_express"
  | "fedex_2day"
  | "fedex_overnight"
  | "ups_ground"
  | "ups_2day"
  | "ups_next_day";

export interface RecipientAddress {
  name?: string;
  company?: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  zip: string;
  country?: string;
}

export interface ReturnAddress {
  name?: string;
  company?: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  zip: string;
}

export type DocumentInput =
  | { path: string; filename?: string; contentType?: string }
  | { blob: Blob; filename?: string }
  | { bytes: Uint8Array; filename: string; contentType?: string }
  | { text: string; filename?: string };

export interface SendMailOptions {
  document: DocumentInput;
  to: RecipientAddress;
  from?: ReturnAddress;
  mailClass: MailClass;
  color?: boolean;
  duplex?: boolean;
  pageCount?: number;
  dryRun?: boolean;
  requiresApproval?: boolean;
  maxCostCents?: number;
  idempotencyKey?: string;
  mailboxMdVersion?: number | string;
  agentNotes?: string;
  inboundCaptureId?: string;
  postalMailThreadId?: string;
  mailRunId?: string;
  metadata?: Record<string, unknown>;
}

export interface InboundSearchOptions {
  q?: string;
  status?: string;
  kind?: string;
  receivedAfter?: string;
  receivedBefore?: string;
  limit?: number;
  offset?: number;
  searchMode?: string;
}

export interface ProposeInboundActionOptions {
  type: "scan" | "forward" | "discard";
  expected_version: number;
  expected_quote: Record<string, unknown>;
  destination?: Record<string, unknown>;
  mail_class?: string;
  untracked_acknowledged?: boolean;
  confirmed?: boolean;
  idempotencyKey?: string;
}

export interface MailboxBotConfig {
  apiKey?: string;
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  userAgent?: string;
}

export class MailboxBotError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly reason?: string;
  readonly retryable?: boolean;
  readonly suggestedAction?: string;
  readonly billingUrl?: string;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    const obj = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const message =
      (typeof obj.error === "string" && obj.error) ||
      (typeof obj.message === "string" && obj.message) ||
      `mailbox.bot API error (HTTP ${status})`;
    super(message);
    this.name = "MailboxBotError";
    this.status = status;
    this.code = typeof obj.code === "string" ? obj.code : undefined;
    this.reason = typeof obj.reason === "string" ? obj.reason : undefined;
    this.retryable = typeof obj.retryable === "boolean" ? obj.retryable : undefined;
    this.suggestedAction = typeof obj.suggested_action === "string" ? obj.suggested_action : undefined;
    this.billingUrl = typeof obj.billing_url === "string" ? obj.billing_url : undefined;
    this.body = body;
  }
}

const MIME_BY_EXT: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

async function toBlobAndFilename(doc: DocumentInput): Promise<{ blob: Blob; filename: string }> {
  if ("blob" in doc) {
    return { blob: doc.blob, filename: doc.filename ?? "document.pdf" };
  }
  if ("text" in doc) {
    return {
      blob: new Blob([doc.text], { type: "text/plain; charset=utf-8" }),
      filename: doc.filename ?? "letter.txt",
    };
  }
  if ("bytes" in doc) {
    const type = doc.contentType ?? MIME_BY_EXT[extname(doc.filename).toLowerCase()] ?? "application/octet-stream";
    const copy = new Uint8Array(doc.bytes.byteLength);
    copy.set(doc.bytes);
    return { blob: new Blob([copy], { type }), filename: doc.filename };
  }
  const bytes = await readFile(doc.path);
  const filename = doc.filename ?? basename(doc.path);
  const type = doc.contentType ?? MIME_BY_EXT[extname(filename).toLowerCase()] ?? "application/octet-stream";
  return { blob: new Blob([bytes], { type }), filename };
}

function buildQuery(params?: Record<string, string | number | boolean | undefined>): string {
  if (!params) return "";
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") search.set(k, String(v));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}

export class MailboxBot {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly userAgent: string;
  private cachedMailboxMdVersion?: string;

  constructor(config: MailboxBotConfig = {}) {
    const key = config.apiKey ?? process.env.MAILBOX_BOT_API_KEY;
    if (!key) {
      throw new Error(
        "Missing mailbox.bot API key. Pass { apiKey } or set MAILBOX_BOT_API_KEY (use sk_agent_test_... for zero-charge sandbox testing).",
      );
    }
    this.apiKey = key;
    this.baseUrl = (config.baseUrl ?? process.env.MAILBOX_BOT_URL ?? "https://mailbox.bot/api").replace(/\/+$/, "");
    this.fetchImpl = config.fetch ?? globalThis.fetch;
    this.userAgent = config.userAgent ?? "@mailbox-bot/sdk/0.1.0";
  }

  get isSandbox(): boolean {
    return this.apiKey.startsWith("sk_agent_test_");
  }

  async request<T = Record<string, unknown>>(
    method: string,
    path: string,
    options: {
      headers?: Record<string, string>;
      json?: unknown;
      body?: BodyInit;
      rawResponse?: boolean;
    } = {},
  ): Promise<T> {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = `${this.baseUrl}${normalizedPath}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      "User-Agent": this.userAgent,
      ...(options.headers ?? {}),
    };

    let body = options.body;
    if (options.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.json);
    }

    const res = await this.fetchImpl(url, { method, headers, body });

    if (options.rawResponse) {
      if (!res.ok) {
        let errBody: unknown;
        try {
          errBody = await res.json();
        } catch {
          errBody = await res.text();
        }
        throw new MailboxBotError(res.status, errBody);
      }
      return res as unknown as T;
    }

    const contentType = res.headers.get("content-type") ?? "";
    const parsed = contentType.includes("application/json") ? await res.json() : await res.text();

    if (!res.ok) {
      throw new MailboxBotError(res.status, parsed);
    }
    return parsed as T;
  }

  readonly instructions = {
    get: async (agentId = "me") => {
      const data = await this.request<Record<string, unknown>>(
        "GET",
        `/v1/agents/${encodeURIComponent(agentId)}/instructions`,
      );
      if (data.version !== undefined && data.version !== null) {
        this.cachedMailboxMdVersion = String(data.version);
      }
      return data;
    },
  };

  readonly credits = {
    get: () => this.request<Record<string, unknown>>("GET", "/v1/credits"),
  };

  readonly usage = {
    get: () => this.request<Record<string, unknown>>("GET", "/v1/usage"),
  };

  private async resolveMailboxMdVersion(explicit?: number | string): Promise<string> {
    if (explicit !== undefined) return String(explicit);
    if (this.cachedMailboxMdVersion) return this.cachedMailboxMdVersion;
    const data = await this.instructions.get("me");
    if (data.version === undefined || data.version === null) {
      throw new Error("GET /v1/agents/me/instructions did not return a version");
    }
    return String(data.version);
  }

  private async submitMailOnce(options: SendMailOptions, version: string, idempotencyKey: string) {
    const { blob, filename } = await toBlobAndFilename(options.document);
    const form = new FormData();
    form.append("document", blob, filename);

    if (!options.to.name && !options.to.company) {
      throw new Error("Recipient requires at least to.name or to.company");
    }
    if (options.to.name) form.append("recipient_name", options.to.name);
    if (options.to.company) form.append("recipient_company", options.to.company);
    form.append("recipient_line1", options.to.line1);
    if (options.to.line2) form.append("recipient_line2", options.to.line2);
    form.append("recipient_city", options.to.city);
    form.append("recipient_state", options.to.state);
    form.append("recipient_zip", options.to.zip);
    if (options.to.country) form.append("recipient_country", options.to.country);

    if (options.from) {
      if (options.from.name) form.append("return_name", options.from.name);
      if (options.from.company) form.append("return_company", options.from.company);
      form.append("return_line1", options.from.line1);
      if (options.from.line2) form.append("return_line2", options.from.line2);
      form.append("return_city", options.from.city);
      form.append("return_state", options.from.state);
      form.append("return_zip", options.from.zip);
    }

    form.append("mail_class", options.mailClass);
    if (options.color !== undefined) form.append("color", String(options.color));
    if (options.duplex !== undefined) form.append("duplex", String(options.duplex));
    if (options.pageCount !== undefined) form.append("page_count", String(options.pageCount));
    if (options.dryRun) form.append("dry_run", "true");
    if (options.requiresApproval) form.append("requires_approval", "true");
    if (options.agentNotes) form.append("agent_notes", options.agentNotes);
    if (options.inboundCaptureId) form.append("inbound_capture_id", options.inboundCaptureId);
    if (options.postalMailThreadId) form.append("postal_mail_thread_id", options.postalMailThreadId);
    if (options.mailRunId) form.append("mail_run_id", options.mailRunId);
    if (options.metadata) form.append("metadata", JSON.stringify(options.metadata));

    const headers: Record<string, string> = {
      "X-Mailbox-MD-Version": version,
      "Idempotency-Key": idempotencyKey,
    };
    if (options.maxCostCents !== undefined) {
      headers["X-Max-Cost-Cents"] = String(options.maxCostCents);
    }

    return this.request<Record<string, unknown>>("POST", "/v1/mail", { headers, body: form });
  }

  readonly mail = {
    dryRun: (options: Omit<SendMailOptions, "dryRun">) =>
      this.mail.send({ ...options, dryRun: true }),

    send: async (options: SendMailOptions) => {
      const idempotencyKey = options.idempotencyKey ?? `mbx_${randomUUID()}`;
      const version = await this.resolveMailboxMdVersion(options.mailboxMdVersion);
      try {
        return await this.submitMailOnce(options, version, idempotencyKey);
      } catch (err) {
        if (
          err instanceof MailboxBotError &&
          err.status === 409 &&
          err.code === "MAILBOX_MD_VERSION_MISMATCH" &&
          options.mailboxMdVersion === undefined
        ) {
          this.cachedMailboxMdVersion = undefined;
          const freshVersion = await this.resolveMailboxMdVersion();
          return this.submitMailOnce(options, freshVersion, idempotencyKey);
        }
        throw err;
      }
    },

    list: (params?: { q?: string; status?: string; limit?: number; offset?: number }) =>
      this.request<Record<string, unknown>>("GET", `/v1/mail${buildQuery(params)}`),

    get: (id: string) =>
      this.request<Record<string, unknown>>("GET", `/v1/mail/${encodeURIComponent(id)}`),

    cancel: (id: string) =>
      this.request<Record<string, unknown>>("DELETE", `/v1/mail/${encodeURIComponent(id)}`),

    downloadDocument: async (id: string): Promise<ArrayBuffer> => {
      const res = await this.request<Response>(
        "GET",
        `/v1/mail/${encodeURIComponent(id)}/document`,
        { rawResponse: true },
      );
      return res.arrayBuffer();
    },
  };

  readonly inboundItems = {
    search: (params: InboundSearchOptions = {}) =>
      this.request<Record<string, unknown>>(
        "GET",
        `/v1/inbound-items${buildQuery({
          q: params.q,
          status: params.status,
          kind: params.kind,
          received_after: params.receivedAfter,
          received_before: params.receivedBefore,
          limit: params.limit,
          offset: params.offset,
          search_mode: params.searchMode,
        })}`,
      ),

    get: (id: string) =>
      this.request<Record<string, unknown>>("GET", `/v1/inbound-items/${encodeURIComponent(id)}`),

    pages: (id: string) =>
      this.request<Record<string, unknown>>("GET", `/v1/inbound-items/${encodeURIComponent(id)}/pages`),

    quoteForward: (id: string) =>
      this.request<Record<string, unknown>>(
        "GET",
        `/v1/inbound-items/${encodeURIComponent(id)}/forward-quote`,
      ),

    requestAction: (id: string, options: ProposeInboundActionOptions) => {
      const { idempotencyKey, ...payload } = options;
      return this.request<Record<string, unknown>>(
        "POST",
        `/v1/inbound-items/${encodeURIComponent(id)}/actions`,
        {
          headers: { "Idempotency-Key": idempotencyKey ?? `act_${randomUUID()}` },
          json: payload,
        },
      );
    },

    activity: () => this.request<Record<string, unknown>>("GET", "/v1/inbound-activity"),
  };

  readonly batchMail = {
    estimate: (body: Record<string, unknown>) =>
      this.request<Record<string, unknown>>("POST", "/v1/batch-mail/estimate", { json: body }),
    create: (body: Record<string, unknown>, idempotencyKey?: string) =>
      this.request<Record<string, unknown>>("POST", "/v1/batch-mail", {
        headers: { "Idempotency-Key": idempotencyKey ?? `batch_${randomUUID()}` },
        json: body,
      }),
    list: () => this.request<Record<string, unknown>>("GET", "/v1/batch-mail"),
    get: (id: string) =>
      this.request<Record<string, unknown>>("GET", `/v1/batch-mail/${encodeURIComponent(id)}`),
    proof: (id: string) =>
      this.request<Record<string, unknown>>("GET", `/v1/batch-mail/${encodeURIComponent(id)}/proof`),
    confirm: (id: string) =>
      this.request<Record<string, unknown>>("POST", `/v1/batch-mail/${encodeURIComponent(id)}/confirm`),
    cancel: (id: string) =>
      this.request<Record<string, unknown>>("DELETE", `/v1/batch-mail/${encodeURIComponent(id)}`),
    verifyCode: (body: Record<string, unknown>) =>
      this.request<Record<string, unknown>>("POST", "/v1/batch-mail/verify", { json: body }),
  };

  readonly webhooks = {
    getSettings: () => this.request<Record<string, unknown>>("GET", "/v1/webhooks/settings"),
    updateSettings: (body: Record<string, unknown>) =>
      this.request<Record<string, unknown>>("PUT", "/v1/webhooks/settings", { json: body }),
    listEndpoints: () => this.request<Record<string, unknown>>("GET", "/v1/webhooks/endpoints"),
    createEndpoint: (body: Record<string, unknown>) =>
      this.request<Record<string, unknown>>("POST", "/v1/webhooks/endpoints", { json: body }),
    testEndpoint: (id: string) =>
      this.request<Record<string, unknown>>(
        "POST",
        `/v1/webhooks/endpoints/${encodeURIComponent(id)}/test`,
      ),
  };

  readonly sandbox = {
    createTestMail: (body: Record<string, unknown> = {}) =>
      this.request<Record<string, unknown>>("POST", "/v1/test/mail", { json: body }),
    advanceTestMail: (id: string) =>
      this.request<Record<string, unknown>>("POST", `/v1/test/mail/${encodeURIComponent(id)}/advance`),
    testWebhook: () => this.request<Record<string, unknown>>("POST", "/v1/test/webhook"),
    resetInboundSample: (id: string) =>
      this.request<Record<string, unknown>>(
        "POST",
        `/v1/inbound-items/${encodeURIComponent(id)}/reset-sample`,
      ),
  };
}

/**
 * Verifies the `X-Mailbox-Signature` webhook header against the raw request body.
 * Format: `<key_prefix>:t=<unix_seconds>,v1=<hex_hmac_sha256>`
 */
export function verifyWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  secret: string,
  options: { toleranceSeconds?: number; nowSeconds?: number } = {},
): boolean {
  if (!signatureHeader || !secret) return false;
  const timestampStr = /t=(\d+)/.exec(signatureHeader)?.[1];
  const sentHex = /v1=([0-9a-f]{64})/i.exec(signatureHeader)?.[1];
  if (!timestampStr || !sentHex) return false;

  if (options.toleranceSeconds !== undefined) {
    const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
    const ts = Number(timestampStr);
    if (!Number.isFinite(ts) || Math.abs(now - ts) > options.toleranceSeconds) {
      return false;
    }
  }

  const bodyText = typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString("utf8");
  const expectedHex = createHmac("sha256", secret)
    .update(`${timestampStr}.${bodyText}`)
    .digest("hex");

  const sentBuf = Buffer.from(sentHex, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (sentBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(sentBuf, expectedBuf);
}
