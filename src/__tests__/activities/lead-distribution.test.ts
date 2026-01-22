/**
 * Unit Tests for Lead Distribution Activities
 *
 * Tests all activities that interact with Supabase RPCs for lead distribution.
 * Uses mocked Supabase client to isolate activity logic from database.
 */

import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest';

// Type definitions for mock responses
interface MockRpcResponse<T = unknown> {
  data: T | null;
  error: { message: string; code?: string } | null;
}

// Test data factories
const testData = {
  eligibleAgent: (overrides = {}) => ({
    user_id: 'user-123',
    user_name: 'Test Agent',
    priority: 1,
    current_leads: 0,
    max_leads: 10,
    ...overrides,
  }),
};

// Create mock functions that track calls
const mockRpc = vi.fn();
const mockFrom = vi.fn();
const mockSelect = vi.fn();
const mockEq = vi.fn();
const mockSingle = vi.fn();

// Mock the entire @supabase/supabase-js module BEFORE importing activities
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    rpc: mockRpc,
    from: mockFrom,
  })),
}));

// Now import the activities (after mocking)
import {
  getEligibleAgents,
  createOffer,
  acceptOffer,
  expireOffer,
  escalateToLeader,
  markDeadLetter,
  incrementRetry,
  getOpportunityDetails,
} from '../../activities/lead-distribution';

describe('Lead Distribution Activities', () => {
  beforeEach(() => {
    // Clear all mocks before each test
    vi.clearAllMocks();

    // Reset the chain builder for from() queries
    mockSingle.mockResolvedValue({ data: null, error: null });
    mockEq.mockReturnValue({ eq: mockEq, single: mockSingle });
    mockSelect.mockReturnValue({ eq: mockEq });
    mockFrom.mockReturnValue({ select: mockSelect });
  });

  // ===========================================================================
  // getEligibleAgents Tests
  // ===========================================================================
  describe('getEligibleAgents', () => {
    const tenantId = 'tenant-123';
    const queue = 1;

    it('should return list of eligible agents', async () => {
      const agents = [
        testData.eligibleAgent({ user_id: 'agent-1', user_name: 'Agent One' }),
        testData.eligibleAgent({ user_id: 'agent-2', user_name: 'Agent Two' }),
      ];

      mockRpc.mockResolvedValueOnce({ data: agents, error: null });

      const result = await getEligibleAgents(tenantId, queue);

      expect(result).toHaveLength(2);
      expect(result[0].user_id).toBe('agent-1');
      expect(result[1].user_id).toBe('agent-2');

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_get_eligible_agents', {
        p_tenant_id: tenantId,
        p_queue: queue,
        p_exclude_user_ids: [],
      });
    });

    it('should exclude specified user IDs', async () => {
      const excludeUserIds = ['agent-excluded-1', 'agent-excluded-2'];
      const agents = [testData.eligibleAgent({ user_id: 'agent-3' })];

      mockRpc.mockResolvedValueOnce({ data: agents, error: null });

      const result = await getEligibleAgents(tenantId, queue, excludeUserIds);

      expect(result).toHaveLength(1);
      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_get_eligible_agents', {
        p_tenant_id: tenantId,
        p_queue: queue,
        p_exclude_user_ids: excludeUserIds,
      });
    });

    it('should return empty array when no agents available', async () => {
      mockRpc.mockResolvedValueOnce({ data: [], error: null });

      const result = await getEligibleAgents(tenantId, queue);

      expect(result).toEqual([]);
    });

    it('should return empty array when RPC returns null', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: null });

      const result = await getEligibleAgents(tenantId, queue);

      expect(result).toEqual([]);
    });

    it('should throw error when Supabase RPC fails', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Database connection failed' },
      });

      await expect(getEligibleAgents(tenantId, queue)).rejects.toThrow(
        'getEligibleAgents failed: Database connection failed'
      );
    });
  });

  // ===========================================================================
  // createOffer Tests
  // ===========================================================================
  describe('createOffer', () => {
    const opportunityId = 'opp-123';
    const userId = 'user-456';
    const queue = 1;
    const timeoutSeconds = 300;
    const workflowId = 'workflow-789';
    const runId = 'run-abc';

    it('should create offer successfully', async () => {
      const offerResult = {
        success: true,
        opportunity_id: opportunityId,
        broker_id: userId,
        expires_at: new Date(Date.now() + 300000).toISOString(),
      };

      mockRpc.mockResolvedValueOnce({ data: offerResult, error: null });

      const result = await createOffer(
        opportunityId,
        userId,
        queue,
        timeoutSeconds,
        workflowId,
        runId
      );

      expect(result.success).toBe(true);
      expect(result.opportunity_id).toBe(opportunityId);
      expect(result.broker_id).toBe(userId);

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_create_offer', {
        p_opportunity_id: opportunityId,
        p_user_id: userId,
        p_queue: queue,
        p_timeout_seconds: timeoutSeconds,
        p_temporal_workflow_id: workflowId,
        p_temporal_run_id: runId,
      });
    });

    it('should return already_accepted error when lead is already taken', async () => {
      const offerResult = {
        success: false,
        error: 'already_accepted',
      };

      mockRpc.mockResolvedValueOnce({ data: offerResult, error: null });

      const result = await createOffer(
        opportunityId,
        userId,
        queue,
        timeoutSeconds,
        workflowId,
        runId
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('already_accepted');
    });

    it('should throw error when RPC fails', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Failed to create offer' },
      });

      await expect(
        createOffer(opportunityId, userId, queue, timeoutSeconds, workflowId, runId)
      ).rejects.toThrow('createOffer failed: Failed to create offer');
    });
  });

  // ===========================================================================
  // acceptOffer Tests
  // ===========================================================================
  describe('acceptOffer', () => {
    const opportunityId = 'opp-123';
    const userId = 'user-456';

    it('should accept offer successfully', async () => {
      const acceptResult = {
        success: true,
        accepted_at: new Date().toISOString(),
      };

      mockRpc.mockResolvedValueOnce({ data: acceptResult, error: null });

      const result = await acceptOffer(opportunityId, userId);

      expect(result.success).toBe(true);
      expect(result.accepted_at).toBeDefined();

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_accept_offer', {
        p_opportunity_id: opportunityId,
        p_user_id: userId,
      });
    });

    it('should return already_accepted when offer was already accepted', async () => {
      const acceptResult = {
        success: false,
        error: 'already_accepted',
        already_accepted: true,
      };

      mockRpc.mockResolvedValueOnce({ data: acceptResult, error: null });

      const result = await acceptOffer(opportunityId, userId);

      expect(result.success).toBe(false);
      expect(result.already_accepted).toBe(true);
    });

    it('should throw error when RPC fails', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'User not found' },
      });

      await expect(acceptOffer(opportunityId, userId)).rejects.toThrow(
        'acceptOffer failed: User not found'
      );
    });
  });

  // ===========================================================================
  // expireOffer Tests
  // ===========================================================================
  describe('expireOffer', () => {
    const opportunityId = 'opp-123';

    it('should expire offer successfully', async () => {
      const expireResult = {
        success: true,
        expired_broker_id: 'user-456',
      };

      mockRpc.mockResolvedValueOnce({ data: expireResult, error: null });

      const result = await expireOffer(opportunityId);

      expect(result.success).toBe(true);
      expect(result.expired_broker_id).toBe('user-456');

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_expire_offer', {
        p_opportunity_id: opportunityId,
      });
    });

    it('should handle idempotent expiration (already expired)', async () => {
      const expireResult = {
        success: true,
        error: 'already_expired',
      };

      mockRpc.mockResolvedValueOnce({ data: expireResult, error: null });

      const result = await expireOffer(opportunityId);

      expect(result.success).toBe(true);
    });

    it('should throw error when RPC fails', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Opportunity not found' },
      });

      await expect(expireOffer(opportunityId)).rejects.toThrow(
        'expireOffer failed: Opportunity not found'
      );
    });
  });

  // ===========================================================================
  // escalateToLeader Tests
  // ===========================================================================
  describe('escalateToLeader', () => {
    const opportunityId = 'opp-123';

    it('should escalate to leader successfully', async () => {
      const escalateResult = {
        success: true,
        leader_id: 'leader-789',
      };

      mockRpc.mockResolvedValueOnce({ data: escalateResult, error: null });

      const result = await escalateToLeader(opportunityId);

      expect(result.success).toBe(true);
      expect(result.leader_id).toBe('leader-789');

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_escalate_to_leader', {
        p_opportunity_id: opportunityId,
      });
    });

    it('should return dead_letter flag when no leader found', async () => {
      const escalateResult = {
        success: false,
        error: 'no_leader_found',
        dead_letter: true,
      };

      mockRpc.mockResolvedValueOnce({ data: escalateResult, error: null });

      const result = await escalateToLeader(opportunityId);

      expect(result.success).toBe(false);
      expect(result.dead_letter).toBe(true);
      expect(result.error).toBe('no_leader_found');
    });

    it('should throw error when RPC fails', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Failed to escalate' },
      });

      await expect(escalateToLeader(opportunityId)).rejects.toThrow(
        'escalateToLeader failed: Failed to escalate'
      );
    });
  });

  // ===========================================================================
  // incrementRetry Tests
  // ===========================================================================
  describe('incrementRetry', () => {
    const opportunityId = 'opp-123';

    it('should increment retry and return should_continue true when retries remaining', async () => {
      const retryResult = {
        success: true,
        retry_count: 1,
        max_retries: 3,
        should_continue: true,
      };

      mockRpc.mockResolvedValueOnce({ data: retryResult, error: null });

      const result = await incrementRetry(opportunityId);

      expect(result.success).toBe(true);
      expect(result.retry_count).toBe(1);
      expect(result.max_retries).toBe(3);
      expect(result.should_continue).toBe(true);

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_increment_retry', {
        p_opportunity_id: opportunityId,
      });
    });

    it('should return should_continue false when max retries reached', async () => {
      const retryResult = {
        success: true,
        retry_count: 3,
        max_retries: 3,
        should_continue: false,
      };

      mockRpc.mockResolvedValueOnce({ data: retryResult, error: null });

      const result = await incrementRetry(opportunityId);

      expect(result.success).toBe(true);
      expect(result.retry_count).toBe(3);
      expect(result.max_retries).toBe(3);
      expect(result.should_continue).toBe(false);
    });

    it('should throw error when RPC fails', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Failed to increment retry' },
      });

      await expect(incrementRetry(opportunityId)).rejects.toThrow(
        'incrementRetry failed: Failed to increment retry'
      );
    });
  });

  // ===========================================================================
  // markDeadLetter Tests
  // ===========================================================================
  describe('markDeadLetter', () => {
    const opportunityId = 'opp-123';

    it('should mark as dead letter with reason', async () => {
      const deadLetterResult = { success: true };

      mockRpc.mockResolvedValueOnce({ data: deadLetterResult, error: null });

      const reason = 'max_retries_exceeded_no_leader';
      const result = await markDeadLetter(opportunityId, reason);

      expect(result.success).toBe(true);

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_mark_dead_letter', {
        p_opportunity_id: opportunityId,
        p_reason: reason,
      });
    });

    it('should mark as dead letter with custom reason', async () => {
      const deadLetterResult = { success: true };

      mockRpc.mockResolvedValueOnce({ data: deadLetterResult, error: null });

      const customReason = 'all_brokers_rejected';
      const result = await markDeadLetter(opportunityId, customReason);

      expect(result.success).toBe(true);

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_mark_dead_letter', {
        p_opportunity_id: opportunityId,
        p_reason: customReason,
      });
    });

    it('should throw error when RPC fails', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Failed to mark dead letter' },
      });

      await expect(markDeadLetter(opportunityId, 'test_reason')).rejects.toThrow(
        'markDeadLetter failed: Failed to mark dead letter'
      );
    });
  });

  // ===========================================================================
  // getOpportunityDetails Tests
  // ===========================================================================
  describe('getOpportunityDetails', () => {
    const opportunityId = 'opp-123';

    it('should return opportunity details', async () => {
      const opportunityDetails = {
        tenant_id: 'tenant-abc',
        customer_name: 'John Doe',
        assignment_status: 'pending',
      };

      mockSingle.mockResolvedValueOnce({ data: opportunityDetails, error: null });

      const result = await getOpportunityDetails(opportunityId);

      expect(result).not.toBeNull();
      expect(result?.tenant_id).toBe('tenant-abc');
      expect(result?.customer_name).toBe('John Doe');
      expect(result?.assignment_status).toBe('pending');

      expect(mockFrom).toHaveBeenCalledWith('salesos_opportunities');
    });

    it('should return null when opportunity not found', async () => {
      mockSingle.mockResolvedValueOnce({ data: null, error: null });

      const result = await getOpportunityDetails('non-existent-opp');

      expect(result).toBeNull();
    });

    it('should return null when database error occurs', async () => {
      mockSingle.mockResolvedValueOnce({
        data: null,
        error: { message: 'Database error' },
      });

      const result = await getOpportunityDetails(opportunityId);

      expect(result).toBeNull();
    });
  });

  // ===========================================================================
  // Edge Cases
  // ===========================================================================
  describe('Edge Cases', () => {
    it('should handle empty tenant ID', async () => {
      mockRpc.mockResolvedValueOnce({ data: [], error: null });

      const result = await getEligibleAgents('', 1);

      expect(result).toEqual([]);
      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_get_eligible_agents', {
        p_tenant_id: '',
        p_queue: 1,
        p_exclude_user_ids: [],
      });
    });

    it('should handle queue number boundaries', async () => {
      mockRpc.mockResolvedValue({ data: [], error: null });

      // Queue 1 (Presencial)
      await getEligibleAgents('tenant-1', 1);
      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_get_eligible_agents', {
        p_tenant_id: 'tenant-1',
        p_queue: 1,
        p_exclude_user_ids: [],
      });

      // Queue 2 (Home Office)
      await getEligibleAgents('tenant-1', 2);
      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_get_eligible_agents', {
        p_tenant_id: 'tenant-1',
        p_queue: 2,
        p_exclude_user_ids: [],
      });

      // Queue 3 (Afiliados)
      await getEligibleAgents('tenant-1', 3);
      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_get_eligible_agents', {
        p_tenant_id: 'tenant-1',
        p_queue: 3,
        p_exclude_user_ids: [],
      });
    });

    it('should handle special characters in reason', async () => {
      mockRpc.mockResolvedValueOnce({ data: { success: true }, error: null });

      const specialReason = "Error: Broker 'John O'Brien' rejected - timeout after 300s";
      await markDeadLetter('opp-123', specialReason);

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_mark_dead_letter', {
        p_opportunity_id: 'opp-123',
        p_reason: specialReason,
      });
    });

    it('should handle large exclude list in getEligibleAgents', async () => {
      const largeExcludeList = Array.from({ length: 100 }, (_, i) => `user-${i}`);

      mockRpc.mockResolvedValueOnce({ data: [], error: null });

      await getEligibleAgents('tenant-1', 1, largeExcludeList);

      expect(mockRpc).toHaveBeenCalledWith('salesos_temporal_get_eligible_agents', {
        p_tenant_id: 'tenant-1',
        p_queue: 1,
        p_exclude_user_ids: largeExcludeList,
      });
    });
  });
});
