import assert from 'node:assert/strict';
import test from 'node:test';
import requestExample from '../aaa/contracts/timing/moment-request-1.example.json' with { type: 'json' };
import resultExample from '../aaa/contracts/timing/moment-result-1.example.json' with { type: 'json' };
import profile from '../sites/wanderly/profile.json' with { type: 'json' };
import { DEFAULT_TIMING_PROXY_TIMEOUT_MS, handleMomentRequest } from './aaa-moment-route.ts';

const requestBody = () => {
  const body = structuredClone(requestExample);
  body.request.journey.profileId = profile.profileId;
  body.request.journey.profileVersion = profile.profileVersion;
  for (const signal of body.request.journey.raw.signals) {
    signal.profileId = profile.profileId;
    signal.profileVersion = profile.profileVersion;
  }
  return body;
};
const request = (body: unknown) => new Request('http://localhost/api/aaa/moment', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

test('timing proxy validates both boundaries and handles an unavailable service', async () => {
  const previousEndpoint = process.env.AAA_STARTER_SERVICE_URL;
  const previousFetch = globalThis.fetch;
  try {
    delete process.env.AAA_STARTER_SERVICE_URL;
    let response = await handleMomentRequest(request(requestBody()));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { reasonCodes: ['timing.unavailable'] });
    response = await handleMomentRequest(request({ ...requestBody(), extra: true }));
    assert.equal(response.status, 400);
    const wrongProfile = requestBody();
    wrongProfile.request.journey.profileVersion = '99.0.0';
    response = await handleMomentRequest(request(wrongProfile));
    assert.equal(response.status, 503);

    process.env.AAA_STARTER_SERVICE_URL = 'http://127.0.0.1:12345/aaa/starters';
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), 'http://127.0.0.1:12345/aaa/moment');
      assert.equal(new Headers(init?.headers).get('origin'), 'http://localhost:3000');
      return Response.json(resultExample, { headers: { 'X-AAA-Trace-Id': resultExample.traceId } });
    };
    response = await handleMomentRequest(request(requestBody()));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-aaa-trace-id'), resultExample.traceId);
    globalThis.fetch = async () => Response.json({ ...resultExample, text: 'not permitted' });
    assert.equal((await handleMomentRequest(request(requestBody()))).status, 502);
    globalThis.fetch = async () => Response.json({ code: 'timing.unavailable', correlationId: 'correlation-test' }, { status: 503 });
    response = await handleMomentRequest(request(requestBody()));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { reasonCodes: ['timing.unavailable'] });
    globalThis.fetch = async () => Response.json({ code: 'profile.unavailable', correlationId: 'correlation-test' }, { status: 503 });
    response = await handleMomentRequest(request(requestBody()));
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { reasonCodes: ['timing.service_failed'] });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    globalThis.fetch = async () => { await gate; return Response.json(resultExample); };
    const pending = handleMomentRequest(request(requestBody()));
    await new Promise(resolve => setTimeout(resolve, 0));
    response = await handleMomentRequest(request(requestBody()));
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), { reasonCodes: ['timing.in_flight'] });
    release();
    assert.equal((await pending).status, 200);
  } finally {
    if (previousEndpoint === undefined) delete process.env.AAA_STARTER_SERVICE_URL;
    else process.env.AAA_STARTER_SERVICE_URL = previousEndpoint;
    globalThis.fetch = previousFetch;
  }
});

test('timing proxy defaults timeout to 7500ms and honors explicit AAA_TIMING_TIMEOUT_MS', async () => {
  assert.equal(DEFAULT_TIMING_PROXY_TIMEOUT_MS, 7500);
  const previousEndpoint = process.env.AAA_STARTER_SERVICE_URL;
  const previousTimeout = process.env.AAA_TIMING_TIMEOUT_MS;
  const previousFetch = globalThis.fetch;
  const originalAbortTimeout = AbortSignal.timeout;
  const recordedTimeouts: number[] = [];
  let lastSignal: AbortSignal | undefined;
  let passedSignal: AbortSignal | null | undefined;
  try {
    process.env.AAA_STARTER_SERVICE_URL = 'http://127.0.0.1:12345/aaa/starters';
    AbortSignal.timeout = ((ms: number) => {
      recordedTimeouts.push(ms);
      lastSignal = originalAbortTimeout.call(AbortSignal, ms);
      return lastSignal;
    }) as typeof AbortSignal.timeout;
    globalThis.fetch = async (_input, init) => {
      passedSignal = init?.signal;
      return Response.json(resultExample);
    };

    delete process.env.AAA_TIMING_TIMEOUT_MS;
    const defaultResponse = await handleMomentRequest(request(requestBody()));
    assert.equal(defaultResponse.status, 200);
    assert.equal(recordedTimeouts[0], DEFAULT_TIMING_PROXY_TIMEOUT_MS);
    assert.ok(recordedTimeouts[0] > 7000);
    assert.equal(passedSignal, lastSignal);

    process.env.AAA_TIMING_TIMEOUT_MS = '8200';
    const configuredResponse = await handleMomentRequest(request(requestBody()));
    assert.equal(configuredResponse.status, 200);
    assert.equal(recordedTimeouts[1], 8200);

    process.env.AAA_TIMING_TIMEOUT_MS = 'invalid';
    const invalidResponse = await handleMomentRequest(request(requestBody()));
    assert.equal(invalidResponse.status, 200);
    assert.equal(recordedTimeouts[2], DEFAULT_TIMING_PROXY_TIMEOUT_MS);
  } finally {
    AbortSignal.timeout = originalAbortTimeout;
    if (previousEndpoint === undefined) delete process.env.AAA_STARTER_SERVICE_URL;
    else process.env.AAA_STARTER_SERVICE_URL = previousEndpoint;
    if (previousTimeout === undefined) delete process.env.AAA_TIMING_TIMEOUT_MS;
    else process.env.AAA_TIMING_TIMEOUT_MS = previousTimeout;
    globalThis.fetch = previousFetch;
  }
});
