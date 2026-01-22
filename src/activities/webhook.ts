/**
 * Temporal Activities for Webhook Execution
 *
 * These activities call the webhook-executor Edge Function to send
 * outbound webhooks to external systems (CRMs, ERPs, Zapier, etc.)
 *
 * @module activities/webhook
 */

// =============================================================================
// TYPES
// =============================================================================

export interface ExecuteWebhookParams {
  /** Tenant ID for multi-tenant isolation */
  tenantId: string;

  /** Option 1: Fetch config from database by ID */
  webhookConfigId?: string;

  /** Option 2: Fetch config from database by key */
  webhookKey?: string;

  /** Option 3: Inline config (for direct workflow usage) */
  inlineConfig?: WebhookInlineConfig;

  /** Context variables to render the payload template */
  context: Record<string, unknown>;

  /** Source identifier for this workflow */
  sourceId?: string;
}

export interface WebhookInlineConfig {
  url: string;
  method?: 'POST' | 'PUT' | 'PATCH';
  headers?: Record<string, string>;
  auth_type?: 'none' | 'bearer' | 'api_key' | 'basic' | 'hmac' | 'oauth2';
  auth_config?: Record<string, string>;
  payload_template: Record<string, unknown>;
  timeout_seconds?: number;
}

export interface WebhookResult {
  success: boolean;
  status_code?: number;
  response_body?: unknown;
  error?: string;
  duration_ms: number;
  webhook_config_id?: string;
}

// =============================================================================
// ACTIVITIES
// =============================================================================

/**
 * Execute a webhook by calling the centralized webhook-executor Edge Function
 *
 * This activity is idempotent in terms of logging - every execution is logged
 * with proper source tracking.
 *
 * @example
 * // Using webhook key (recommended for reusability)
 * await executeWebhook({
 *   tenantId: 'tenant-uuid',
 *   webhookKey: 'crm_lead_sync',
 *   context: {
 *     event_type: 'lead.accepted',
 *     opportunity_id: 'opp-uuid',
 *     broker_name: 'John Doe',
 *   },
 *   sourceId: workflowInfo().workflowId,
 * });
 *
 * @example
 * // Using inline config (for one-off webhooks)
 * await executeWebhook({
 *   tenantId: 'tenant-uuid',
 *   inlineConfig: {
 *     url: 'https://api.example.com/webhook',
 *     method: 'POST',
 *     auth_type: 'bearer',
 *     auth_config: { token: 'xxx' },
 *     payload_template: {
 *       event: '{{ event_type }}',
 *       data: { id: '{{ opportunity_id }}' }
 *     }
 *   },
 *   context: { ... },
 * });
 */
export async function executeWebhook(params: ExecuteWebhookParams): Promise<WebhookResult> {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  }

  // Validate at least one config source is provided
  if (!params.webhookConfigId && !params.webhookKey && !params.inlineConfig) {
    throw new Error('Either webhookConfigId, webhookKey, or inlineConfig is required');
  }

  console.log(
    `[executeWebhook] Executing webhook for tenant ${params.tenantId}`,
    params.webhookKey ? `key=${params.webhookKey}` : params.webhookConfigId ? `id=${params.webhookConfigId}` : 'inline'
  );

  try {
    const response = await fetch(`${supabaseUrl}/functions/v1/webhook-executor`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
        'X-Tenant-Id': params.tenantId,
      },
      body: JSON.stringify({
        webhook_config_id: params.webhookConfigId || null,
        webhook_key: params.webhookKey || null,
        inline_config: params.inlineConfig || null,
        context: params.context,
        source: 'temporal',
        source_id: params.sourceId || null,
      }),
    });

    const result = await response.json() as WebhookResult;

    console.log(
      `[executeWebhook] Result: success=${result.success}, status=${result.status_code}, duration=${result.duration_ms}ms`
    );

    // If the webhook failed with a retriable error, throw to trigger Temporal retry
    if (!result.success && isRetriableError(result)) {
      throw new WebhookRetriableError(
        `Webhook failed with retriable error: ${result.error || `HTTP ${result.status_code}`}`,
        result
      );
    }

    return result;
  } catch (error) {
    // If it's already a WebhookRetriableError, rethrow
    if (error instanceof WebhookRetriableError) {
      throw error;
    }

    // Network errors are retriable
    console.error('[executeWebhook] Network error:', error);
    throw new WebhookRetriableError(
      `Network error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
        duration_ms: 0,
      }
    );
  }
}

/**
 * Execute multiple webhooks in parallel
 *
 * Useful when a single event needs to trigger multiple external systems.
 *
 * @example
 * await executeWebhookBatch({
 *   tenantId: 'tenant-uuid',
 *   webhooks: [
 *     { webhookKey: 'crm_sync', context: { ... } },
 *     { webhookKey: 'analytics', context: { ... } },
 *     { webhookKey: 'slack_notification', context: { ... } },
 *   ],
 *   sourceId: workflowInfo().workflowId,
 * });
 */
export async function executeWebhookBatch(params: {
  tenantId: string;
  webhooks: Array<{
    webhookConfigId?: string;
    webhookKey?: string;
    inlineConfig?: WebhookInlineConfig;
    context: Record<string, unknown>;
  }>;
  sourceId?: string;
}): Promise<WebhookResult[]> {
  console.log(
    `[executeWebhookBatch] Executing ${params.webhooks.length} webhooks for tenant ${params.tenantId}`
  );

  const results = await Promise.all(
    params.webhooks.map((webhook) =>
      executeWebhook({
        tenantId: params.tenantId,
        webhookConfigId: webhook.webhookConfigId,
        webhookKey: webhook.webhookKey,
        inlineConfig: webhook.inlineConfig,
        context: webhook.context,
        sourceId: params.sourceId,
      }).catch((error): WebhookResult => {
        // Convert errors to failed results for batch processing
        return {
          success: false,
          error: error instanceof Error ? error.message : 'Unknown error',
          duration_ms: 0,
        };
      })
    )
  );

  const successCount = results.filter((r) => r.success).length;
  console.log(
    `[executeWebhookBatch] Completed: ${successCount}/${params.webhooks.length} successful`
  );

  return results;
}

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Custom error class for retriable webhook failures
 */
export class WebhookRetriableError extends Error {
  public readonly result: WebhookResult;

  constructor(message: string, result: WebhookResult) {
    super(message);
    this.name = 'WebhookRetriableError';
    this.result = result;
  }
}

/**
 * Determine if a webhook failure is retriable
 *
 * Retriable errors:
 * - 5xx server errors (external server issues)
 * - 429 Too Many Requests (rate limiting)
 * - Network/timeout errors
 *
 * Non-retriable errors:
 * - 4xx client errors (except 429)
 * - Validation errors
 * - Auth errors
 */
function isRetriableError(result: WebhookResult): boolean {
  // Network/timeout errors are retriable
  if (!result.status_code) {
    return true;
  }

  // 5xx server errors are retriable
  if (result.status_code >= 500) {
    return true;
  }

  // 429 Too Many Requests is retriable
  if (result.status_code === 429) {
    return true;
  }

  // 4xx client errors are not retriable (except 429)
  return false;
}
