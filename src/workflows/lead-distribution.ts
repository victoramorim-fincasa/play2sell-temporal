/**
 * Lead Distribution Workflow
 *
 * Distributes leads across 3 queues (Presencial -> Home Office -> Afiliados)
 * with configurable timeouts and retry logic.
 *
 * Features:
 * - Signal-based acceptance (broker can accept via signal)
 * - Timeout handling per offer
 * - Queue cascade (1 -> 2 -> 3)
 * - Leader escalation when all queues exhausted
 * - Dead letter handling after max retries
 *
 * @module workflows/lead-distribution
 */

import {
  proxyActivities,
  sleep,
  defineSignal,
  setHandler,
  condition,
  workflowInfo,
  continueAsNew,
  log,
} from '@temporalio/workflow';

import type * as activities from '../activities/lead-distribution';

// Proxy activities with retry configuration
const {
  getEligibleAgents,
  createOffer,
  expireOffer,
  escalateToLeader,
  markDeadLetter,
  incrementRetry,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: '30 seconds',
  retry: {
    initialInterval: '1 second',
    backoffCoefficient: 2,
    maximumAttempts: 3,
    maximumInterval: '30 seconds',
  },
});

// Signal definitions
export const acceptOfferSignal = defineSignal<[string]>('acceptOffer');
export const cancelDistributionSignal = defineSignal('cancelDistribution');

// Configuration (can be overridden via workflow input)
const DEFAULT_OFFER_TIMEOUT_SECONDS = 300; // 5 minutes
const DEFAULT_RETRY_DELAY_MS = 60 * 1000; // 1 minute
const QUEUES = [1, 2, 3];

// Workflow input type
export interface LeadDistributionInput {
  opportunityId: string;
  tenantId: string;
  offerTimeoutSeconds?: number;
  retryDelayMs?: number;
  /** Internal: tracks brokers already tried across retries */
  _triedBrokers?: string[];
  /** Internal: current retry count */
  _currentRetry?: number;
}

// Workflow result type
export interface LeadDistributionResult {
  status: 'accepted' | 'escalated' | 'dead_letter' | 'cancelled';
  assignedTo?: string;
  assignedToName?: string;
  queue?: number;
  retryCount?: number;
  reason?: string;
}

/**
 * Lead Distribution Workflow
 *
 * Distributes a lead through 3 queues, offering to each eligible broker
 * with a configurable timeout. If all brokers timeout or reject, escalates
 * to leader. If leader not found, marks as dead letter.
 */
export async function leadDistributionWorkflow(
  input: LeadDistributionInput
): Promise<LeadDistributionResult> {
  const {
    opportunityId,
    tenantId,
    offerTimeoutSeconds = DEFAULT_OFFER_TIMEOUT_SECONDS,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    _triedBrokers = [],
    _currentRetry = 0,
  } = input;

  const { workflowId, runId } = workflowInfo();
  const triedBrokers = [..._triedBrokers];

  // State for signal handling
  let offerAccepted = false;
  let acceptedByUserId: string | null = null;
  let acceptedByUserName: string | null = null;
  let cancelled = false;

  // Signal handlers
  setHandler(acceptOfferSignal, (userId: string) => {
    log.info('Received acceptOffer signal', { userId });
    offerAccepted = true;
    acceptedByUserId = userId;
  });

  setHandler(cancelDistributionSignal, () => {
    log.info('Received cancelDistribution signal');
    cancelled = true;
  });

  log.info('Starting lead distribution', {
    opportunityId,
    tenantId,
    workflowId,
    retry: _currentRetry,
  });

  // Iterate through queues
  for (const queue of QUEUES) {
    if (cancelled) {
      return { status: 'cancelled', reason: 'cancelled_by_signal' };
    }

    log.info('Trying queue', { queue });

    // Get eligible agents for this queue
    const agents = await getEligibleAgents(tenantId, queue, triedBrokers);

    log.info('Found eligible agents', { queue, count: agents.length });

    // Try each agent in the queue
    for (const agent of agents) {
      if (cancelled) {
        return { status: 'cancelled', reason: 'cancelled_by_signal' };
      }

      triedBrokers.push(agent.user_id);

      log.info('Creating offer for agent', {
        agentId: agent.user_id,
        agentName: agent.user_name,
        queue,
      });

      // Create offer
      const offerResult = await createOffer(
        opportunityId,
        agent.user_id,
        queue,
        offerTimeoutSeconds,
        workflowId,
        runId
      );

      if (!offerResult.success) {
        log.warn('Failed to create offer', {
          error: offerResult.error,
          agentId: agent.user_id,
        });

        // If already accepted, workflow is complete
        if (offerResult.error === 'already_accepted') {
          return {
            status: 'accepted',
            reason: 'accepted_externally',
          };
        }
        continue;
      }

      // Store agent name for result
      acceptedByUserName = agent.user_name;

      // Wait for acceptance signal or timeout
      const accepted = await condition(
        () => offerAccepted || cancelled,
        offerTimeoutSeconds * 1000
      );

      if (cancelled) {
        return { status: 'cancelled', reason: 'cancelled_by_signal' };
      }

      if (accepted && offerAccepted && acceptedByUserId === agent.user_id) {
        log.info('Lead accepted by agent', {
          agentId: agent.user_id,
          agentName: agent.user_name,
          queue,
        });

        return {
          status: 'accepted',
          assignedTo: agent.user_id,
          assignedToName: agent.user_name,
          queue,
          retryCount: _currentRetry,
        };
      }

      // Timeout - expire the offer
      log.info('Offer timed out, expiring', { agentId: agent.user_id });

      await expireOffer(opportunityId);

      // Reset state for next iteration
      offerAccepted = false;
      acceptedByUserId = null;
      acceptedByUserName = null;
    }
  }

  // All queues exhausted - try to escalate to leader
  log.info('All queues exhausted, escalating to leader');

  const escalateResult = await escalateToLeader(opportunityId);

  if (escalateResult.success && escalateResult.leader_id) {
    log.info('Lead escalated to leader', { leaderId: escalateResult.leader_id });

    return {
      status: 'escalated',
      assignedTo: escalateResult.leader_id,
      retryCount: _currentRetry,
    };
  }

  // Leader escalation failed - check if we should retry
  log.info('Leader escalation failed, checking retry');

  const retryResult = await incrementRetry(opportunityId);

  if (retryResult.should_continue) {
    log.info('Retrying distribution', {
      retryCount: retryResult.retry_count,
      maxRetries: retryResult.max_retries,
    });

    // Wait before retrying
    await sleep(retryDelayMs);

    // Continue as new workflow to avoid history growth
    await continueAsNew<typeof leadDistributionWorkflow>({
      opportunityId,
      tenantId,
      offerTimeoutSeconds,
      retryDelayMs,
      _triedBrokers: [], // Reset tried brokers for new cycle
      _currentRetry: retryResult.retry_count,
    });
  }

  // Max retries exceeded - dead letter
  log.info('Max retries exceeded, marking as dead letter');

  await markDeadLetter(opportunityId, 'max_retries_exceeded_no_leader');

  return {
    status: 'dead_letter',
    retryCount: _currentRetry,
    reason: 'max_retries_exceeded_no_leader',
  };
}
