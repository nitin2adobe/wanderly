'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAaaAvailability } from '@/components/AaaConsent';
import PresenterToggle from '@/components/PresenterToggle';
import { demoScenarios, type DemoScenario } from '@/lib/demo-scenarios';
import { resetDemoReplay, startDemoReplay } from '@/lib/demo-replay';

export default function DemoPage() {
  const aaa = useAaaAvailability();
  const [error, setError] = useState('');

  const run = (scenario: DemoScenario) => {
    if (!aaa.enabled) {
      console.error('[demo-replay] assistance.unavailable');
      setError('Allow personalised assistance and activate a valid Site Profile before running a scenario.');
      return;
    }
    setError('');
    startDemoReplay(scenario);
  };

  // `/demo?run=<id>` starts a scenario immediately; the live split view embeds the site this way.
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || !aaa.enabled) return;
    const id = new URLSearchParams(window.location.search).get('run');
    if (!id) return;
    const scenario = demoScenarios.find(s => s.id === id);
    autoRan.current = true;
    if (!scenario) {
      console.error('[demo-replay] scenario.unknown');
      setError('That scenario is unavailable. Choose one of the scenarios below.');
      return;
    }
    startDemoReplay(scenario);
  }, [aaa.enabled]);

  return (
    <main className="shell"><section className="section topspace">
      <div className="eyebrow">Demo · Scenario replay</div>
      <h1 className="display">Watch a customer journey.</h1>
      <p className="muted">Each scenario starts on the homepage, navigates through real pages and highlights every click at a slow pace. The replay panel stays visible as you move. Chat opens only when you click Open chat, and a question is sent only when you choose it. A fresh Wanderly session is created; Adobe conversation history is preserved. Open <Link href="/agent">the inspector</Link> in this tab, or use the live split view.</p>
      {!aaa.enabled && <p className="notice" role="status">{aaa.reason === 'profile.unavailable' ? 'A valid Wanderly Site Profile is required to run these scenarios.' : 'Allow personalised assistance using the privacy control before running a scenario. No browsing activity is recorded without your permission.'}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="demoGrid">
        {demoScenarios.map(s => (
          <div className="panel" key={s.id} data-demo-scenario={s.id}>
            <h2>{s.title}</h2>
            <p className="muted">{s.description}</p>
            <p><strong>Expect:</strong> {s.expectation}</p>
            <button className="btn" disabled={!aaa.enabled} onClick={() => run(s)}>Run scenario</button>
          </div>
        ))}
      </div>
      <div className="agentActions" style={{ marginTop: 24 }}>
        <button className="btn ghost" onClick={resetDemoReplay}>Reset demo</button>
        <Link className="btn ghost" href="/agent">Open inspector</Link>
        <Link className="btn" href="/demo/live">Live split view</Link>
        <PresenterToggle />
      </div>
    </section></main>
  );
}
