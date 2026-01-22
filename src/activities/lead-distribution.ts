/**
 * Temporal Activities for Lead Distribution
 *
 * These activities call Supabase RPCs to perform database operations.
 * All activities are idempotent and handle errors gracefully.
 *
 * @module activities/lead-distribution
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Types
export interface EligibleAgent {
  user_id: string;
  user_name: string;
  priority: number;
  current_leads: number;
  max_leads: number;
}

export interface CreateOfferResult {
  success: boolean;
  error?: string;
  opportunity_id?: string;
  broker_id?: string;
  expires_at?: string;
}

export interface AcceptOfferResult {
  success: boolean;
  error?: string;
  already_accepted?: boolean;
  accepted_at?: string;
}

export interface ExpireOfferResult {
  success: boolean;
  error?: string;
  expired_broker_id?: string;
}

export interface EscalateToLeaderResult {
  success: boolean;
  error?: string;
  leader_id?: string;
  dead_letter?: boolean;
}

export interface IncrementRetryResult {
  success: boolean;
  error?: string;
  retry_count: number;
  max_retries: number;
  should_continue: boolean;
}

export interface MarkDeadLetterResult {
  success: boolean;
  error?: string;
}

// Supabase client singleton
let supabaseClient: SupabaseClient | null = null;

function getSupabaseClient(): SupabaseClient {
  if (!supabaseClient) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !key) {
      throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
    }

    supabaseClient = createClient(url, key, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return supabaseClient;
}

/**
 * Get eligible agents for a specific queue
 * Calls: salesos_temporal_get_eligible_agents
 */
export async function getEligibleAgents(
  tenantId: string,
  queue: number,
  excludeUserIds: string[] = []
): Promise<EligibleAgent[]> {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.rpc('salesos_temporal_get_eligible_agents', {
    p_tenant_id: tenantId,
    p_queue: queue,
    p_exclude_user_ids: excludeUserIds,
  });

  if (error) {
    console.error('[getEligibleAgents] Error:', error);
    throw new Error(`getEligibleAgents failed: ${error.message}`);
  }

  return data || [];
}

/**
 * Create a lead offer for a broker
 * Calls: salesos_temporal_create_offer
 */
export async function createOffer(
  opportunityId: string,
  userId: string,
  queue: number,
  timeoutSeconds: number,
  temporalWorkflowId: string,
  temporalRunId: string
): Promise<CreateOfferResult> {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.rpc('salesos_temporal_create_offer', {
    p_opportunity_id: opportunityId,
    p_user_id: userId,
    p_queue: queue,
    p_timeout_seconds: timeoutSeconds,
    p_temporal_workflow_id: temporalWorkflowId,
    p_temporal_run_id: temporalRunId,
  });

  if (error) {
    console.error('[createOffer] Error:', error);
    throw new Error(`createOffer failed: ${error.message}`);
  }

  return data;
}

/**
 * Accept a lead offer (called via signal, but can be used directly)
 * Calls: salesos_temporal_accept_offer
 */
export async function acceptOffer(
  opportunityId: string,
  userId: string
): Promise<AcceptOfferResult> {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.rpc('salesos_temporal_accept_offer', {
    p_opportunity_id: opportunityId,
    p_user_id: userId,
  });

  if (error) {
    console.error('[acceptOffer] Error:', error);
    throw new Error(`acceptOffer failed: ${error.message}`);
  }

  return data;
}

/**
 * Expire a lead offer after timeout
 * Calls: salesos_temporal_expire_offer
 */
export async function expireOffer(
  opportunityId: string
): Promise<ExpireOfferResult> {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.rpc('salesos_temporal_expire_offer', {
    p_opportunity_id: opportunityId,
  });

  if (error) {
    console.error('[expireOffer] Error:', error);
    throw new Error(`expireOffer failed: ${error.message}`);
  }

  return data;
}

/**
 * Escalate lead to team leader when all queues are exhausted
 * Calls: salesos_temporal_escalate_to_leader
 */
export async function escalateToLeader(
  opportunityId: string
): Promise<EscalateToLeaderResult> {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.rpc('salesos_temporal_escalate_to_leader', {
    p_opportunity_id: opportunityId,
  });

  if (error) {
    console.error('[escalateToLeader] Error:', error);
    throw new Error(`escalateToLeader failed: ${error.message}`);
  }

  return data;
}

/**
 * Mark lead as dead letter
 * Calls: salesos_temporal_mark_dead_letter
 */
export async function markDeadLetter(
  opportunityId: string,
  reason: string
): Promise<MarkDeadLetterResult> {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.rpc('salesos_temporal_mark_dead_letter', {
    p_opportunity_id: opportunityId,
    p_reason: reason,
  });

  if (error) {
    console.error('[markDeadLetter] Error:', error);
    throw new Error(`markDeadLetter failed: ${error.message}`);
  }

  return data;
}

/**
 * Increment retry count and check if distribution should continue
 * Calls: salesos_temporal_increment_retry
 */
export async function incrementRetry(
  opportunityId: string
): Promise<IncrementRetryResult> {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase.rpc('salesos_temporal_increment_retry', {
    p_opportunity_id: opportunityId,
  });

  if (error) {
    console.error('[incrementRetry] Error:', error);
    throw new Error(`incrementRetry failed: ${error.message}`);
  }

  return data;
}

/**
 * Get opportunity details (helper for workflow context)
 */
export async function getOpportunityDetails(
  opportunityId: string
): Promise<{ tenant_id: string; customer_name: string; assignment_status: string } | null> {
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from('salesos_opportunities')
    .select('tenant_id, customer_name, assignment_status')
    .eq('id', opportunityId)
    .single();

  if (error) {
    console.error('[getOpportunityDetails] Error:', error);
    return null;
  }

  return data;
}
