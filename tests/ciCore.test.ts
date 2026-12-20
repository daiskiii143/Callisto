import assert from 'node:assert/strict';
import test from 'node:test';

import {
  waitForCommitChecksWithRequest,
  type GithubRequestLike,
} from '../src/cloud/ciCore';

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('waitForCommitChecksWithRequest requires 2 consecutive green polls >= 10s apart', async () => {
  let fakeNow = 0;
  let checkPolls = 0;
  let deploymentPolls = 0;

  const mockRequest: GithubRequestLike = async (endpoint) => {
    if (endpoint.includes('/check-runs')) {
      checkPolls += 1;
      return jsonResponse({
        check_runs: [
          {
            id: 101,
            name: 'build',
            status: 'completed',
            conclusion: 'success',
          },
        ],
      });
    }
    if (endpoint.includes('/status')) {
      return jsonResponse({ statuses: [] });
    }
    if (endpoint.includes('/actions/runs')) {
      return jsonResponse({ workflow_runs: [] });
    }
    if (endpoint.includes('/deployments?')) {
      deploymentPolls += 1;
      return jsonResponse([]);
    }
    return jsonResponse({});
  };

  const result = await waitForCommitChecksWithRequest(
    mockRequest,
    'owner',
    'repo',
    'abc123',
    {
      intervalMs: 5000,
      timeoutMs: 60_000,
      now: () => fakeNow,
      sleep: async (ms) => {
        fakeNow += ms;
      },
    },
  );

  assert.equal(result.state, 'success');
  assert.equal(checkPolls, 2);
  assert.equal(deploymentPolls, 1); // Only poll #1 fetches deployments (every 3rd poll).
  assert.ok(fakeNow >= 10_000);
});

test('waitForCommitChecksWithRequest fails on failed deployment status', async () => {
  const mockRequest: GithubRequestLike = async (endpoint) => {
    if (endpoint.includes('/deployments?')) {
      return jsonResponse([{ id: 77, environment: 'Preview' }]);
    }
    if (endpoint.includes('/deployments/77/statuses')) {
      return jsonResponse([
        {
          state: 'failure',
          description: 'Build failed on Vercel',
          target_url: 'https://vercel.com/example/build',
        },
      ]);
    }
    if (endpoint.includes('/check-runs')) {
      return jsonResponse({ check_runs: [] });
    }
    if (endpoint.includes('/actions/runs')) {
      return jsonResponse({ workflow_runs: [] });
    }
    return jsonResponse({ statuses: [] });
  };

  const result = await waitForCommitChecksWithRequest(
    mockRequest,
    'owner',
    'repo',
    'def456',
    {
      intervalMs: 5000,
      timeoutMs: 60_000,
      now: () => 0,
      sleep: async () => {},
    },
  );

  assert.equal(result.state, 'failure');
  assert.match(result.errorSnippet ?? '', /Build failed on Vercel/);
  assert.match(result.errorSnippet ?? '', /https:\/\/vercel\.com\/example\/build/);
});
