import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFallbackVisitorBrief, createVisitorBriefStore, visitorBriefIsFresh } from './aaa-visitor-brief.ts';
import type { CanonicalSignal, JourneyState } from '../aaa/contracts/types.ts';
import { destinations, getDestination, packages } from './data.ts';
import profile from '../sites/wanderly/profile.json' with { type: 'json' };

test('visitor briefs stay in memory only while their activation remains fresh', () => {
  const store = createVisitorBriefStore();
  let fresh = true;
  const token = store.set('Comparing two destinations', () => fresh);
  assert.equal(store.get(), 'Comparing two destinations');
  assert.equal(store.get(false), undefined);
  assert.equal(store.get(true), 'Comparing two destinations');
  fresh = false;
  assert.equal(store.get(), undefined);
  fresh = true;
  assert.equal(store.get(), undefined);
  const next = store.set('New visit', () => true);
  store.clear(token);
  assert.equal(store.get(), 'New visit');
  store.clear(next);
  assert.equal(store.get(), undefined);
  assert.equal(store.set('x'.repeat(401), () => true), undefined);
  assert.equal(store.set('No freshness check'), undefined);
});

test('brief freshness is scoped to the session, profile and expiry rather than page', () => {
  const identity = { sessionId: 'session', profileId: profile.profileId, profileVersion: profile.profileVersion };
  const now = Date.parse('2026-01-01T00:00:00Z');
  const expiry = '2026-01-01T00:01:00Z';
  assert.equal(visitorBriefIsFresh(identity, expiry, identity, now), true);
  assert.equal(visitorBriefIsFresh(identity, expiry, { ...identity, sessionId: 'other' }, now), false);
  assert.equal(visitorBriefIsFresh(identity, expiry, { ...identity, profileVersion: '1.4.0' }, now), false);
  assert.equal(visitorBriefIsFresh(identity, expiry, identity, Date.parse(expiry)), false);
  assert.equal(visitorBriefIsFresh(identity, 'invalid', identity, now), false);
  assert.equal(visitorBriefIsFresh(identity, expiry, undefined, now), false);
});

function makeJourney(overrides: Partial<JourneyState> = {}): JourneyState {
  const page = overrides.page ?? { pageInstanceId: 'page-1', pageRevision: 1, pageType: 'home' };
  return {
    schemaVersion: '1.0.0',
    sessionId: 'session-1',
    profileId: profile.profileId,
    profileVersion: profile.profileVersion,
    locale: 'en-US',
    updatedAt: '2026-11-26T10:00:00Z',
    lastSeq: 1,
    page,
    raw: { signals: [] },
    facets: [],
    derived: {
      hesitation: { status: 'inactive', provenance: 'inferred', basisSignalIds: [] },
      inProgress: { status: 'inactive', provenance: 'inferred', basisSignalIds: [] },
    },
    ...overrides,
  };
}

function makeSignal<K extends CanonicalSignal['kind']>(
  seq: number,
  kind: K,
  entityIds: string[],
  attributes: Extract<CanonicalSignal, { kind: K }>['attributes'],
  pageType = 'destination-detail',
): CanonicalSignal {
  return {
    schemaVersion: '1.0.0',
    signalId: `sig-${seq}`,
    kind,
    sessionId: 'session-1',
    seq,
    ts: '2026-11-26T10:00:00Z',
    profileId: profile.profileId,
    profileVersion: profile.profileVersion,
    pageInstanceId: 'page-1',
    pageRevision: 1,
    pageType,
    locale: 'en-US',
    entityIds,
    provenance: 'explicit',
    source: 'track',
    attributes,
  } as CanonicalSignal;
}

test('buildFallbackVisitorBrief summarizes exploring stage, catalog entities, facets, and sought topics', () => {
  const journey = makeJourney({
    page: { pageInstanceId: 'page-2', pageRevision: 2, pageType: 'package-detail' },
    raw: {
      signals: [
        makeSignal(1, 'entity.viewed', ['japan'], { entityType: 'destination' }, 'destination-detail'),
        makeSignal(2, 'entity.viewed', ['island-rhythm'], { entityType: 'package' }, 'package-detail'),
        makeSignal(3, 'info.sought', ['japan'], { topicId: 'practical-planning' }, 'practical-info'),
      ],
    },
    facets: [
      { facetId: 'pace', valueIds: ['relaxed'], provenance: 'explicit', sourceSignalIds: ['sig-4'], updatedAt: '2026-11-26T10:01:00Z' },
      { facetId: 'priority', valueIds: ['budget'], provenance: 'explicit', sourceSignalIds: ['sig-5'], updatedAt: '2026-11-26T10:01:30Z' },
    ],
  });
  const brief = buildFallbackVisitorBrief(journey);
  assert.ok(brief);
  assert.ok(Array.from(brief).length <= 400);
  assert.equal(/[\u0000-\u001f\u007f-\u009f]/.test(brief), false);
  assert.match(brief, /exploring/i);
  assert.match(brief, /Japan/);
  assert.match(brief, /Island Rhythm/);
  assert.match(brief, /pace:\s*relaxed/i);
  assert.match(brief, /priority:\s*budget/i);
  assert.match(brief, /travel planning/i);
});

test('buildFallbackVisitorBrief handles comparing, deciding, and transacting stages and comparison pairs', () => {
  const comparing = makeJourney({
    page: { pageInstanceId: 'page-c', pageRevision: 1, pageType: 'comparison' },
    raw: {
      signals: [
        makeSignal(1, 'entity.compared', ['bali', 'switzerland'], { entityType: 'destination' }, 'comparison'),
      ],
    },
  });
  const compareBrief = buildFallbackVisitorBrief(comparing, ['bali', 'switzerland']);
  assert.ok(compareBrief);
  assert.match(compareBrief, /comparing/i);
  assert.match(compareBrief, /Bali/);
  assert.match(compareBrief, /Switzerland/);

  const deciding = makeJourney({
    page: { pageInstanceId: 'page-d', pageRevision: 1, pageType: 'package-detail' },
    raw: {
      signals: [
        makeSignal(1, 'entity.viewed', ['barefoot-blue'], { entityType: 'package' }, 'package-detail'),
        makeSignal(2, 'info.sought', ['barefoot-blue'], { topicId: 'sample-price' }, 'package-detail'),
      ],
    },
  });
  const decidingBrief = buildFallbackVisitorBrief(deciding);
  assert.ok(decidingBrief);
  assert.match(decidingBrief, /deciding/i);
  assert.match(decidingBrief, /Barefoot Blue/);
  assert.match(decidingBrief, /package price/i);

  const transacting = makeJourney({
    page: { pageInstanceId: 'page-b', pageRevision: 1, pageType: 'booking' },
    raw: {
      signals: [
        makeSignal(1, 'transaction.step', ['maldives'], { phase: 'start', flowId: 'flow-1' }, 'booking'),
      ],
    },
    derived: {
      hesitation: { status: 'inactive', provenance: 'inferred', basisSignalIds: [] },
      inProgress: { status: 'active', provenance: 'inferred', basisSignalIds: ['sig-1'] },
    },
  });
  const bookingBrief = buildFallbackVisitorBrief(transacting);
  assert.ok(bookingBrief);
  assert.match(bookingBrief, /transacting/i);
  assert.match(bookingBrief, new RegExp(getDestination('maldives')!.name));

  const bookingNoEntities = makeJourney({
    page: { pageInstanceId: 'page-b2', pageRevision: 1, pageType: 'booking' },
    derived: {
      hesitation: { status: 'inactive', provenance: 'inferred', basisSignalIds: [] },
      inProgress: { status: 'active', provenance: 'inferred', basisSignalIds: [] },
    },
  });
  const bookingMinimalBrief = buildFallbackVisitorBrief(bookingNoEntities);
  assert.ok(bookingMinimalBrief);
  assert.match(bookingMinimalBrief, /transacting/i);
});

test('buildFallbackVisitorBrief returns undefined without meaningful signals and strips unknown IDs and caps at 400 code points', () => {
  assert.equal(buildFallbackVisitorBrief(makeJourney()), undefined);
  assert.equal(buildFallbackVisitorBrief(makeJourney({
    raw: { signals: [makeSignal(1, 'page.viewed', [], { navigationType: 'navigate' }, 'home')] },
  })), undefined);
  assert.equal(buildFallbackVisitorBrief(makeJourney({
    facets: [{ facetId: 'pace', valueIds: ['any'], provenance: 'explicit', sourceSignalIds: ['sig-1'], updatedAt: '2026-11-26T10:00:00Z' }],
  })), undefined);
  assert.equal(buildFallbackVisitorBrief(makeJourney({
    raw: {
      signals: [
        makeSignal(1, 'entity.viewed', ['unknown-entity', 'visitor@example.com', 'bad\nline'], { entityType: 'destination' }),
        makeSignal(2, 'info.sought', ['secret-id'], { topicId: 'unknown-topic' }),
      ],
    },
  })), undefined);

  const manySignals = [
    ...destinations.map((d, index) => makeSignal(index + 1, 'entity.viewed', [d.slug], { entityType: 'destination' })),
    ...packages.map((p, index) => makeSignal(destinations.length + index + 1, 'entity.viewed', [p.id], { entityType: 'package' })),
    makeSignal(98, 'info.sought', ['japan'], { topicId: 'practical-planning' }),
    makeSignal(99, 'info.sought', ['japan'], { topicId: 'sample-price' }),
  ];
  const crowded = buildFallbackVisitorBrief(makeJourney({
    raw: { signals: manySignals },
    facets: [
      { facetId: 'pace', valueIds: ['relaxed', 'balanced', 'active'], provenance: 'explicit', sourceSignalIds: ['sig-1'], updatedAt: '2026-11-26T10:00:00Z' },
      { facetId: 'priority', valueIds: ['budget', 'activities', 'trip-length'], provenance: 'explicit', sourceSignalIds: ['sig-2'], updatedAt: '2026-11-26T10:00:00Z' },
    ],
  }), destinations.map(d => d.slug));
  assert.ok(crowded);
  assert.ok(Array.from(crowded).length <= 400);
  assert.equal(/[\u0000-\u001f\u007f-\u009f]/.test(crowded), false);
});
