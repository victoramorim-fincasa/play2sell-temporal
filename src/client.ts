/**
 * Temporal Client for SalesOS
 *
 * This module provides a client to start and interact with workflows.
 * Used by Edge Functions to trigger lead distribution.
 *
 * @module client
 */

import { Client, Connection } from '@temporalio/client';
import { leadDistributionWorkflow, acceptOfferSignal, cancelDistributionSignal } from './workflows/lead-distribution';

let clientInstance: Client | null = null;

export interface TemporalConfig {
  address: string;
  namespace: string;
  apiKey?: string; // Optional for local development
}

/**
 * Check if running in local development mode
 */
function isLocalDevelopment(): boolean {
  const address = process.env.TEMPORAL_ADDRESS || '';
  return address.includes('localhost') || address.includes('127.0.0.1');
}

/**
 * Get or create Temporal client singleton
 */
export async function getTemporalClient(config?: TemporalConfig): Promise<Client> {
  if (clientInstance) {
    return clientInstance;
  }

  const address = config?.address || process.env.TEMPORAL_ADDRESS;
  const namespace = config?.namespace || process.env.TEMPORAL_NAMESPACE || 'default';
  const apiKey = config?.apiKey || process.env.TEMPORAL_API_KEY;

  if (!address) {
    throw new Error('Missing Temporal configuration: TEMPORAL_ADDRESS is required');
  }

  // For local development, no apiKey or TLS needed
  const isLocal = isLocalDevelopment();

  if (!isLocal && !apiKey) {
    throw new Error('Missing Temporal configuration: TEMPORAL_API_KEY is required for cloud');
  }

  const connection = await Connection.connect({
    address,
    ...(isLocal ? {} : { tls: true, apiKey }), // TLS required for Temporal Cloud with API Key auth
  });

  clientInstance = new Client({
    connection,
    namespace,
  });

  console.log(`[client] Connected to Temporal at ${address} (${isLocal ? 'local' : 'cloud'})`);

  return clientInstance;
}

/**
 * Start a lead distribution workflow
 */
export async function startLeadDistribution(
  opportunityId: string,
  tenantId: string,
  options?: {
    offerTimeoutSeconds?: number;
    retryDelayMs?: number;
  }
): Promise<{ workflowId: string; runId: string }> {
  const client = await getTemporalClient();
  const taskQueue = process.env.TEMPORAL_TASK_QUEUE || 'salesos-lead-distribution';

  // Create deterministic workflow ID for idempotency
  const workflowId = `lead-distribution-${tenantId}-${opportunityId}`;

  const handle = await client.workflow.start(leadDistributionWorkflow, {
    taskQueue,
    workflowId,
    args: [{
      opportunityId,
      tenantId,
      offerTimeoutSeconds: options?.offerTimeoutSeconds,
      retryDelayMs: options?.retryDelayMs,
    }],
    // Workflow execution timeout (15 minutes max including retries)
    workflowExecutionTimeout: '15 minutes',
  });

  console.log('[client] Started workflow', { workflowId, runId: handle.firstExecutionRunId });

  return {
    workflowId: handle.workflowId,
    runId: handle.firstExecutionRunId,
  };
}

/**
 * Send accept signal to workflow
 */
export async function signalAcceptOffer(
  workflowId: string,
  userId: string
): Promise<void> {
  const client = await getTemporalClient();
  const handle = client.workflow.getHandle(workflowId);

  await handle.signal(acceptOfferSignal, userId);
  console.log('[client] Sent acceptOffer signal', { workflowId, userId });
}

/**
 * Cancel a lead distribution workflow
 */
export async function cancelLeadDistribution(workflowId: string): Promise<void> {
  const client = await getTemporalClient();
  const handle = client.workflow.getHandle(workflowId);

  await handle.signal(cancelDistributionSignal);
  console.log('[client] Sent cancelDistribution signal', { workflowId });
}

/**
 * Get workflow status
 */
export async function getWorkflowStatus(workflowId: string): Promise<{
  status: string;
  runId: string;
}> {
  const client = await getTemporalClient();
  const handle = client.workflow.getHandle(workflowId);

  const description = await handle.describe();

  return {
    status: description.status.name,
    runId: description.runId,
  };
}

/**
 * Get workflow result (waits for completion)
 */
export async function getWorkflowResult(workflowId: string): Promise<unknown> {
  const client = await getTemporalClient();
  const handle = client.workflow.getHandle(workflowId);

  return await handle.result();
}
