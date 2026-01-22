/**
 * Test Script: Start Lead Distribution Workflow
 *
 * Run with: npx ts-node src/test-workflow.ts
 */

import { startLeadDistribution, getWorkflowStatus } from './client';
import * as dotenv from 'dotenv';

dotenv.config();

async function main() {
  // Test opportunity data
  const opportunityId = '9cb147ee-26e2-4404-8f7a-1d919aa38e1f'; // João das Couves
  const tenantId = 'e407e217-dc97-4de3-b173-5e580fa3ce89';

  console.log('Starting lead distribution workflow...');
  console.log('Opportunity:', opportunityId);
  console.log('Tenant:', tenantId);

  try {
    const result = await startLeadDistribution(opportunityId, tenantId, {
      offerTimeoutSeconds: 30, // 30 seconds for testing (instead of 5 min)
    });

    console.log('\n✅ Workflow started successfully!');
    console.log('Workflow ID:', result.workflowId);
    console.log('Run ID:', result.runId);

    // Wait a bit and check status
    console.log('\nWaiting 3 seconds...');
    await new Promise(resolve => setTimeout(resolve, 3000));

    const status = await getWorkflowStatus(result.workflowId);
    console.log('Workflow status:', status.status);

    console.log('\n📊 Check Temporal UI: http://localhost:8081');
    console.log(`   Workflow: ${result.workflowId}`);

  } catch (error) {
    console.error('❌ Error:', error);
  }
}

main();
