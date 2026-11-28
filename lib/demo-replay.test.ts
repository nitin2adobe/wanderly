import assert from 'node:assert/strict';
import test from 'node:test';
import { demoScenarios } from './demo-scenarios.ts';
import { getDemoReplaySnapshot, replayDelay, resetDemoReplay, runDemoReplay, startDemoReplay, stopDemoReplay } from './demo-replay.ts';

test.afterEach(resetDemoReplay);

test('replay performs one real action at a time and completes only after the last action', async () => {
  const scenario = demoScenarios[0];
  const runId = startDemoReplay(scenario);
  const steps = scenario.steps.slice(0, 2);
  const performed: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const task = runDemoReplay(runId, steps, async step => {
    performed.push(step.label);
    if (performed.length === 1) await pending;
  }, new AbortController().signal);
  assert.deepEqual(performed, [steps[0].label]);
  assert.equal(getDemoReplaySnapshot().status, 'running');
  release();
  await task;
  assert.deepEqual(performed, steps.map(step => step.label));
  assert.equal(getDemoReplaySnapshot().status, 'complete');
});

test('stopping a replay prevents its delayed action from continuing to later pages', async () => {
  const scenario = demoScenarios[0];
  const runId = startDemoReplay(scenario);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let performed = 0;
  const task = runDemoReplay(runId, scenario.steps, async () => { performed++; await pending; }, new AbortController().signal);
  stopDemoReplay();
  release();
  await assert.rejects(task, { name: 'AbortError' });
  assert.equal(performed, 1);
  assert.equal(getDemoReplaySnapshot().status, 'cancelled');
});

test('a superseded replay cannot overwrite or advance a new scenario', async () => {
  const old = startDemoReplay(demoScenarios[0]);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const task = runDemoReplay(old, demoScenarios[0].steps, () => pending, new AbortController().signal);
  const current = startDemoReplay(demoScenarios[1]);
  release();
  await assert.rejects(task, { name: 'AbortError' });
  assert.equal(getDemoReplaySnapshot().runId, current);
  assert.equal(getDemoReplaySnapshot().scenario?.id, 'package-selection');
  assert.equal(getDemoReplaySnapshot().stepIndex, 0);
  assert.equal(getDemoReplaySnapshot().status, 'running');
});

test('cancellation interrupts a slow-motion delay immediately', async () => {
  const controller = new AbortController();
  const pending = replayDelay(10_000, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('every visible story starts at home, reaches its stated destination, and never clicks chat', () => {
  for (const scenario of demoScenarios) {
    assert.equal(scenario.steps[0].nextPage, '/', scenario.id);
    assert.equal(scenario.steps.findLast(step => step.nextPage)?.nextPage, scenario.landingPage, scenario.id);
    for (const step of scenario.steps) assert.doesNotMatch(`${step.selector} ${step.label}`, /concierge|open chat|send message/i, scenario.id);
  }
});
