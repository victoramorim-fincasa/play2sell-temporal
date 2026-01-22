/**
 * Supabase Mock for Temporal Activities Testing
 *
 * Provides mock implementations of Supabase client methods
 * for testing activities without real database connections.
 */

import { vi } from 'vitest';

// Type for RPC responses
export interface MockRpcResponse<T = unknown> {
  data: T | null;
  error: { message: string; code?: string } | null;
}

// Type for table query responses
export interface MockQueryResponse<T = unknown> {
  data: T | null;
  error: { message: string; code?: string } | null;
}

// Mock response builders
export const mockRpcResponse = {
  success: <T>(data: T): MockRpcResponse<T> => ({ data, error: null }),
  error: (message: string, code?: string): MockRpcResponse => ({
    data: null,
    error: { message, code },
  }),
};

export const mockQueryResponse = {
  success: <T>(data: T): MockQueryResponse<T> => ({ data, error: null }),
  error: (message: string, code?: string): MockQueryResponse => ({
    data: null,
    error: { message, code },
  }),
};

// Mock RPC function - tracks calls and returns configured responses
export const createMockRpc = () => {
  const rpcResponses: Map<string, MockRpcResponse> = new Map();

  const mockRpc = vi.fn((funcName: string, _params?: Record<string, unknown>) => {
    const response = rpcResponses.get(funcName);
    if (response) {
      return Promise.resolve(response);
    }
    return Promise.resolve(mockRpcResponse.error(`No mock configured for RPC: ${funcName}`));
  });

  return {
    rpc: mockRpc,
    setResponse: <T>(funcName: string, response: MockRpcResponse<T>) => {
      rpcResponses.set(funcName, response as MockRpcResponse);
    },
    reset: () => {
      rpcResponses.clear();
      mockRpc.mockClear();
    },
  };
};

// Mock query builder for table operations
export const createMockQueryBuilder = <T>() => {
  let response: MockQueryResponse<T> = { data: null, error: null };

  const builder = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    neq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    single: vi.fn(() => Promise.resolve(response)),
    maybeSingle: vi.fn(() => Promise.resolve(response)),
  };

  return {
    builder,
    setResponse: (newResponse: MockQueryResponse<T>) => {
      response = newResponse;
    },
    reset: () => {
      response = { data: null, error: null };
      Object.values(builder).forEach((fn) => {
        if (typeof fn.mockClear === 'function') {
          fn.mockClear();
        }
      });
    },
  };
};

// Mock Supabase client factory
export const createMockSupabaseClient = () => {
  const mockRpcHandler = createMockRpc();
  const tableQueryBuilders: Map<string, ReturnType<typeof createMockQueryBuilder>> = new Map();

  const mockFrom = vi.fn((tableName: string) => {
    if (!tableQueryBuilders.has(tableName)) {
      tableQueryBuilders.set(tableName, createMockQueryBuilder());
    }
    return tableQueryBuilders.get(tableName)!.builder;
  });

  return {
    rpc: mockRpcHandler.rpc,
    from: mockFrom,
    setRpcResponse: mockRpcHandler.setResponse,
    setTableResponse: <T>(tableName: string, response: MockQueryResponse<T>) => {
      if (!tableQueryBuilders.has(tableName)) {
        tableQueryBuilders.set(tableName, createMockQueryBuilder<T>());
      }
      tableQueryBuilders.get(tableName)!.setResponse(response as MockQueryResponse<unknown>);
    },
    getTableBuilder: (tableName: string) => tableQueryBuilders.get(tableName),
    reset: () => {
      mockRpcHandler.reset();
      tableQueryBuilders.forEach((builder) => builder.reset());
      tableQueryBuilders.clear();
      mockFrom.mockClear();
    },
  };
};

// Export type for the mock client
export type MockSupabaseClient = ReturnType<typeof createMockSupabaseClient>;

// Sample test data factories
export const testData = {
  eligibleAgent: (overrides = {}) => ({
    user_id: 'user-123',
    user_name: 'Test Agent',
    priority: 1,
    current_leads: 0,
    max_leads: 10,
    ...overrides,
  }),

  createOfferResult: {
    success: (overrides = {}) => ({
      success: true,
      opportunity_id: 'opp-123',
      broker_id: 'user-123',
      expires_at: new Date(Date.now() + 300000).toISOString(),
      ...overrides,
    }),
    alreadyAccepted: () => ({
      success: false,
      error: 'already_accepted',
    }),
    error: (message: string) => ({
      success: false,
      error: message,
    }),
  },

  acceptOfferResult: {
    success: (overrides = {}) => ({
      success: true,
      accepted_at: new Date().toISOString(),
      ...overrides,
    }),
    alreadyAccepted: () => ({
      success: false,
      error: 'already_accepted',
      already_accepted: true,
    }),
    error: (message: string) => ({
      success: false,
      error: message,
    }),
  },

  expireOfferResult: {
    success: (brokerId: string) => ({
      success: true,
      expired_broker_id: brokerId,
    }),
    alreadyExpired: () => ({
      success: true,
      error: 'already_expired',
    }),
  },

  escalateToLeaderResult: {
    success: (leaderId: string) => ({
      success: true,
      leader_id: leaderId,
    }),
    noLeader: () => ({
      success: false,
      error: 'no_leader_found',
      dead_letter: true,
    }),
  },

  incrementRetryResult: {
    shouldContinue: (retryCount: number, maxRetries: number) => ({
      success: true,
      retry_count: retryCount,
      max_retries: maxRetries,
      should_continue: retryCount < maxRetries,
    }),
    maxReached: (maxRetries: number) => ({
      success: true,
      retry_count: maxRetries,
      max_retries: maxRetries,
      should_continue: false,
    }),
  },

  markDeadLetterResult: {
    success: () => ({
      success: true,
    }),
    error: (message: string) => ({
      success: false,
      error: message,
    }),
  },

  opportunityDetails: (overrides = {}) => ({
    tenant_id: 'tenant-123',
    customer_name: 'Test Customer',
    assignment_status: 'pending',
    ...overrides,
  }),
};
