/**
 * Vitest Setup File
 *
 * Configures the test environment for Temporal Workers
 */

import { vi, beforeEach, afterEach } from 'vitest';

// Set up environment variables for tests
process.env.SUPABASE_URL = 'https://test.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';

// Reset all mocks before each test
beforeEach(() => {
  vi.clearAllMocks();
});

// Clean up after each test
afterEach(() => {
  vi.restoreAllMocks();
});
