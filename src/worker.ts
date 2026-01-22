/**
 * Temporal Worker for SalesOS Lead Distribution
 *
 * This worker executes lead distribution workflows and activities.
 * It connects to Temporal Cloud and processes tasks from the queue.
 *
 * @module worker
 */

import { Worker, NativeConnection } from '@temporalio/worker';
import * as leadDistributionActivities from './activities/lead-distribution';
import * as webhookActivities from './activities/webhook';
import * as dotenv from 'dotenv';
import * as path from 'path';
import * as http from 'http';

// Load environment variables
dotenv.config();

/**
 * Health server for Railway health checks
 */
let healthServer: http.Server | null = null;

/**
 * Check if running in local development mode
 */
function isLocalDevelopment(): boolean {
  const address = process.env.TEMPORAL_ADDRESS || '';
  return address.includes('localhost') || address.includes('127.0.0.1');
}

async function run() {
  const isLocal = isLocalDevelopment();

  // Validate required environment variables
  const requiredEnvVars = [
    'TEMPORAL_ADDRESS',
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
  ];

  // Cloud requires additional vars
  if (!isLocal) {
    requiredEnvVars.push('TEMPORAL_NAMESPACE', 'TEMPORAL_API_KEY');
  }

  for (const envVar of requiredEnvVars) {
    if (!process.env[envVar]) {
      throw new Error(`Missing required environment variable: ${envVar}`);
    }
  }

  const taskQueue = process.env.TEMPORAL_TASK_QUEUE || 'salesos-lead-distribution';
  const namespace = process.env.TEMPORAL_NAMESPACE || 'default';

  console.log('[worker] Starting Temporal worker...');
  console.log('[worker] Mode:', isLocal ? 'LOCAL' : 'CLOUD');
  console.log('[worker] Connecting to:', process.env.TEMPORAL_ADDRESS);
  console.log('[worker] Namespace:', namespace);
  console.log('[worker] Task Queue:', taskQueue);

  // Create connection - different config for local vs cloud
  const connection = await NativeConnection.connect(
    isLocal
      ? {
          address: process.env.TEMPORAL_ADDRESS!,
        }
      : {
          address: process.env.TEMPORAL_ADDRESS!,
          tls: true, // TLS required for Temporal Cloud with API Key auth
          apiKey: process.env.TEMPORAL_API_KEY!,
        }
  );

  // Merge all activities
  const activities = {
    ...leadDistributionActivities,
    ...webhookActivities,
  };

  // Create worker
  const worker = await Worker.create({
    connection,
    namespace,
    taskQueue,
    workflowsPath: path.resolve(__dirname, './workflows'),
    activities,
    maxConcurrentActivityTaskExecutions: parseInt(
      process.env.WORKER_MAX_CONCURRENT_ACTIVITIES || '10'
    ),
    maxConcurrentWorkflowTaskExecutions: parseInt(
      process.env.WORKER_MAX_CONCURRENT_WORKFLOWS || '100'
    ),
  });

  console.log('[worker] Worker created successfully');
  console.log('[worker] Waiting for tasks...');

  // Health check server for Railway
  const port = parseInt(process.env.PORT || '8080');
  healthServer = http
    .createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('OK');
    })
    .listen(port, '0.0.0.0', () => {
      console.log(
        `[worker] ✓ Health server listening on 0.0.0.0:${port} (REQUIRED by Railway)`
      );
    });

  // Handle shutdown signals - only initiate shutdown, don't close connection
  const shutdown = () => {
    console.log('[worker] Shutting down gracefully...');
    if (healthServer) {
      healthServer.close(() => {
        console.log('[worker] Health server closed');
      });
    }
    worker.shutdown();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // Run worker (blocks until shutdown completes)
  await worker.run();

  // Close connection after worker has fully stopped
  console.log('[worker] Worker stopped, closing connection...');
  await connection.close();
  console.log('[worker] Shutdown complete');
}

run().catch((err) => {
  console.error('[worker] Fatal error:', err);
  process.exit(1);
});
