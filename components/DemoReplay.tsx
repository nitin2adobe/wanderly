'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAaaAvailability } from '@/components/AaaConsent';
import { resetDestinationComparison } from '@/components/DestinationComparison';
import { CONCIERGE_RESET_EVENT, openConciergeManually } from '@/lib/concierge-connector';
import { clearCurrentSession, getSessionId, track } from '@/lib/tracking';
import { assertDemoReplayActive, failDemoReplay, getDemoReplaySnapshot, getServerDemoReplaySnapshot, replayDelay, resetDemoReplay, runDemoReplay, startDemoReplay, stopDemoReplay, subscribeDemoReplay } from '@/lib/demo-replay';
import type { DemoStep } from '@/lib/demo-scenarios';

async function waitFor<T>(read: () => T | undefined, signal: AbortSignal, message: string): Promise<T> {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const value = read();
    if (value !== undefined) return value;
    await replayDelay(80, signal);
  }
  throw new Error(message);
}

function nextDepartureDate(input: HTMLInputElement) {
  const date = new Date(`${input.min}T12:00:00Z`);
  if (!Number.isFinite(date.getTime())) throw new Error('The planning form has no valid earliest departure date.');
  date.setUTCDate(date.getUTCDate() + 14);
  return date.toISOString().slice(0, 10);
}

export default function DemoReplay() {
  const replay = useSyncExternalStore(subscribeDemoReplay, getDemoReplaySnapshot, getServerDemoReplaySnapshot);
  const aaa = useAaaAvailability();
  const initialized = useRef(0);
  const [highlight, setHighlight] = useState<{ element: HTMLElement; clicked: boolean }>();
  const [bounds, setBounds] = useState<DOMRect>();
  const [chatOpening, setChatOpening] = useState(false);
  const [chatError, setChatError] = useState('');
  const chatRequest = useRef<AbortController | undefined>(undefined);

  useLayoutEffect(() => {
    if (!highlight) { setBounds(undefined); return; }
    const update = () => setBounds(highlight.element.getBoundingClientRect());
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [highlight?.element]);

  useEffect(() => {
    if (!replay.runId) return;
    if (initialized.current !== replay.runId) {
      initialized.current = replay.runId;
      chatRequest.current?.abort();
      chatRequest.current = undefined;
      setChatOpening(false);
      setChatError('');
      window.dispatchEvent(new Event(CONCIERGE_RESET_EVENT));
      clearCurrentSession(getSessionId());
      resetDestinationComparison();
      if (aaa.enabled) track('SESSION_START', window.location.pathname);
    }
    if (replay.status !== 'running' || !replay.scenario) return;
    if (!aaa.enabled) {
      failDemoReplay(replay.runId, 'Allow personalised assistance and activate a valid Site Profile before running a scenario.');
      return;
    }
    const controller = new AbortController();
    const perform = async (step: DemoStep, signal: AbortSignal) => {
      const element = await waitFor(() => {
        const candidates = document.querySelectorAll<HTMLElement>(step.selector);
        return [...candidates].find(candidate => {
          const rect = candidate.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && getComputedStyle(candidate).visibility !== 'hidden'
            && !(candidate instanceof HTMLButtonElement && candidate.disabled);
        });
      }, signal, `Could not find the page control for "${step.label}". Reload and run the scenario again.`);
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await replayDelay(500, signal);
      assertDemoReplayActive(replay.runId, signal);
      setHighlight({ element, clicked: false });
      await replayDelay(1200, signal);
      setHighlight({ element, clicked: true });
      await replayDelay(180, signal);
      assertDemoReplayActive(replay.runId, signal);
      element.click();
      if (step.action === 'date') {
        if (!(element instanceof HTMLInputElement) || element.type !== 'date') throw new Error('The departure-date control is unavailable.');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (!setter) throw new Error('The departure-date control cannot be updated.');
        setter.call(element, nextDepartureDate(element));
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      }
      setHighlight(undefined);
      if (step.nextPage) {
        await waitFor(() => `${window.location.pathname}${window.location.search}` === step.nextPage ? true : undefined,
          signal, `Navigation did not finish for "${step.label}". Reload and run the scenario again.`);
      }
      await replayDelay(900, signal);
    };
    void runDemoReplay(replay.runId, replay.scenario.steps, perform, controller.signal).catch(error => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('[demo-replay] scenario.failed', error);
      failDemoReplay(replay.runId, error instanceof Error ? error.message : 'The scenario could not finish.');
    });
    return () => {
      controller.abort();
      setHighlight(undefined);
    };
  }, [replay.runId, replay.status, aaa.enabled]);

  useEffect(() => {
    if (replay.status !== 'running') return;
    const interrupt = (event: PointerEvent) => {
      if (event.isTrusted && event.target instanceof Element && !event.target.closest('.demoReplay')) stopDemoReplay();
    };
    window.addEventListener('pointerdown', interrupt, true);
    return () => window.removeEventListener('pointerdown', interrupt, true);
  }, [replay.status]);

  useEffect(() => () => chatRequest.current?.abort(), []);

  const openChat = async () => {
    if (chatRequest.current) return;
    const controller = new AbortController();
    chatRequest.current = controller;
    setChatOpening(true);
    setChatError('');
    try {
      const result = await openConciergeManually({ signal: controller.signal });
      if (chatRequest.current === controller && result.status === 'cancelled') setChatError('Chat opening was cancelled. You can try again.');
    } catch (error) {
      if (chatRequest.current !== controller) return;
      console.error('[demo-replay] concierge.open_failed', error);
      setChatError('Brand Concierge could not open. Check your connection and try again.');
    } finally {
      if (chatRequest.current === controller) {
        chatRequest.current = undefined;
        setChatOpening(false);
      }
    }
  };

  if (replay.status === 'idle' || !replay.scenario) return null;
  const scenario = replay.scenario;
  return <>
    {highlight && bounds && <div className={`demoReplayHighlight${highlight.clicked ? ' clicked' : ''}`} aria-hidden="true"
      style={{ left: bounds.left - 5, top: bounds.top - 5, width: bounds.width + 10, height: bounds.height + 10 }}>
      <span>{highlight.clicked ? 'Click' : 'Next click'}</span>
      <svg viewBox="0 0 24 24"><path d="M3 2v18l5-5 4 7 4-2-4-7 7-1z" /></svg>
    </div>}
    <aside className="demoReplay" aria-label="Scenario replay" data-demo-replay-status={replay.status} data-demo-step={replay.stepIndex}>
      <strong>{scenario.title}</strong>
      <p role="status" aria-live="polite">{replay.status === 'running'
        ? `Step ${replay.stepIndex + 1} of ${scenario.steps.length}: ${scenario.steps[replay.stepIndex].label}`
        : replay.status === 'complete' ? 'Journey complete. Chat has not been opened automatically.'
          : replay.status === 'cancelled' ? 'Replay stopped. You can browse normally or run it again.' : 'The replay could not finish.'}</p>
      {replay.error && <p role="alert">{replay.error}</p>}
      {chatError && <p role="alert">{chatError}</p>}
      {replay.status === 'complete' && <p className="muted">An AAA invitation depends on the current service and safeguards. Open chat below to continue manually; choosing a question sends it.</p>}
      <div className="demoReplayActions">
        {replay.status === 'running' ? <button type="button" className="btn ghost" onClick={stopDemoReplay}>Stop replay</button> : <>
          <button type="button" className="btn" disabled={chatOpening} onClick={() => void openChat()}>{chatOpening ? 'Opening chat...' : 'Open chat'}</button>
          <button type="button" className="btn ghost" disabled={!aaa.enabled || chatOpening} onClick={() => startDemoReplay(scenario)}>Run again</button>
        </>}
        <Link className="btn ghost" href="/demo" onClick={resetDemoReplay}>All scenarios</Link>
      </div>
    </aside>
  </>;
}
