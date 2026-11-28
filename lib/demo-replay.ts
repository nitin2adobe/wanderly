import type { DemoScenario, DemoStep } from './demo-scenarios.ts';

export type DemoReplaySnapshot = Readonly<{
  runId: number;
  status: 'idle' | 'running' | 'complete' | 'cancelled' | 'error';
  scenario?: DemoScenario;
  stepIndex: number;
  error?: string;
}>;

const initial: DemoReplaySnapshot = { runId: 0, status: 'idle', stepIndex: 0 };
let snapshot = initial;
const listeners = new Set<() => void>();

function publish(next: DemoReplaySnapshot) {
  snapshot = next;
  listeners.forEach(listener => listener());
}

export const getDemoReplaySnapshot = () => snapshot;
export const getServerDemoReplaySnapshot = () => initial;
export const isDemoReplayRunning = () => snapshot.status === 'running';

export function subscribeDemoReplay(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function startDemoReplay(scenario: DemoScenario) {
  publish({ runId: snapshot.runId + 1, scenario, status: 'running', stepIndex: 0 });
  return snapshot.runId;
}

export function resetDemoReplay() {
  publish({ ...initial, runId: snapshot.runId + 1 });
}

export function stopDemoReplay() {
  if (snapshot.status === 'running') publish({ ...snapshot, status: 'cancelled' });
}

export function failDemoReplay(runId: number, error: string) {
  if (snapshot.runId === runId && snapshot.status === 'running') publish({ ...snapshot, status: 'error', error });
}

export function assertDemoReplayActive(runId: number, signal: AbortSignal) {
  signal.throwIfAborted();
  if (snapshot.runId !== runId || snapshot.status !== 'running') throw new DOMException('Scenario replay stopped.', 'AbortError');
}

export function replayDelay(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function runDemoReplay(
  runId: number,
  steps: readonly DemoStep[],
  perform: (step: DemoStep, signal: AbortSignal) => Promise<void>,
  signal: AbortSignal,
) {
  for (let index = 0; index < steps.length; index++) {
    assertDemoReplayActive(runId, signal);
    publish({ ...snapshot, stepIndex: index });
    await perform(steps[index], signal);
  }
  assertDemoReplayActive(runId, signal);
  publish({ ...snapshot, status: 'complete' });
}
