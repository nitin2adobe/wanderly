import assert from 'node:assert/strict';
import test from 'node:test';
import reviewedProfile from '../sites/wanderly/profile.json' with { type: 'json' };
import { createActiveProfileClient } from './aaa-active-profile.ts';
import { fetchActiveProfile, resetServerProfilesForTest, resolveServerProfile } from './aaa-active-profile-service.ts';

function nextProfile(version = '9.9.0') {
  const copy = structuredClone(reviewedProfile);
  copy.profileVersion = version;
  return copy;
}

test('fetchActiveProfile fetches and validates active profile from AAA service', async () => {
  const updated = nextProfile('9.9.0');
  const payload = {
    schemaVersion: 'aaa-active-profile-1',
    profileId: updated.profileId,
    profileVersion: updated.profileVersion,
    contentDigest: 'a'.repeat(64),
    profile: updated,
  };
  let seenUrl = '';
  let seenOrigin: string | null = null;
  const active = await fetchActiveProfile({
    endpoint: 'http://127.0.0.1:8000/aaa/starters',
    origin: 'http://localhost:3000',
    profileId: updated.profileId,
    fetchImpl: async (input, init) => {
      seenUrl = String(input);
      seenOrigin = new Headers(init?.headers).get('origin');
      return Response.json(payload);
    },
  });
  assert.equal(seenUrl, `http://127.0.0.1:8000/aaa/active-profile?profileId=${updated.profileId}`);
  assert.equal(seenOrigin, 'http://localhost:3000');
  assert.equal(active.profileVersion, '9.9.0');
  assert.equal(active.profile.profileVersion, '9.9.0');
});

test('resolveServerProfile resolves bundled version locally and loads newly published versions dynamically', async () => {
  resetServerProfilesForTest();
  try {
    let fetched = 0;
    const bundled = await resolveServerProfile(reviewedProfile.profileId, reviewedProfile.profileVersion, {
      endpoint: 'http://127.0.0.1:8000/aaa/starters',
      origin: 'http://localhost:3000',
      fetchImpl: async () => {
        fetched++;
        throw new Error('should not fetch bundled version');
      },
    });
    assert.equal(bundled?.profileVersion, reviewedProfile.profileVersion);
    assert.equal(fetched, 0);

    const updated = nextProfile('9.9.1');
    const resolved = await resolveServerProfile(updated.profileId, '9.9.1', {
      endpoint: 'http://127.0.0.1:8000/aaa/starters',
      origin: 'http://localhost:3000',
      fetchImpl: async () => {
        fetched++;
        return Response.json({
          schemaVersion: 'aaa-active-profile-1',
          profileId: updated.profileId,
          profileVersion: '9.9.1',
          contentDigest: 'b'.repeat(64),
          profile: updated,
        });
      },
    });
    assert.equal(resolved?.profileVersion, '9.9.1');
    assert.equal(fetched, 1);

    const cached = await resolveServerProfile(updated.profileId, '9.9.1', {
      endpoint: 'http://127.0.0.1:8000/aaa/starters',
      origin: 'http://localhost:3000',
      fetchImpl: async () => {
        fetched++;
        throw new Error('should be cached');
      },
    });
    assert.equal(cached?.profileVersion, '9.9.1');
    assert.equal(fetched, 1);
  } finally {
    resetServerProfilesForTest();
  }
});

test('createActiveProfileClient publishes new profile versions on refresh and ignores transient failures', async () => {
  let time = 1_000;
  let version = reviewedProfile.profileVersion;
  let published: string[] = [];
  let updatedCount = 0;
  let nextResponse: Response = Response.json({
    schemaVersion: 'aaa-active-profile-1',
    profileId: reviewedProfile.profileId,
    profileVersion: reviewedProfile.profileVersion,
    contentDigest: 'c'.repeat(64),
    profile: reviewedProfile,
  });

  const client = createActiveProfileClient({
    profileId: reviewedProfile.profileId,
    enabled: () => true,
    currentVersion: () => version,
    publish: profile => {
      const next = nextProfile((profile as { profileVersion: string }).profileVersion);
      version = next.profileVersion;
      published.push(version);
      return true;
    },
    onUpdated: () => { updatedCount++; },
    now: () => time,
    fetchImpl: async () => nextResponse,
  });

  await client.refresh();
  assert.deepEqual(published, []);

  const updated = nextProfile('9.9.2');
  nextResponse = Response.json({
    schemaVersion: 'aaa-active-profile-1',
    profileId: updated.profileId,
    profileVersion: '9.9.2',
    contentDigest: 'd'.repeat(64),
    profile: updated,
  });
  await client.refresh();
  assert.deepEqual(published, [], 'throttled within 5 seconds');

  time += 5_000;
  await client.refresh();
  assert.deepEqual(published, ['9.9.2']);
  assert.equal(updatedCount, 1);

  nextResponse = new Response('unavailable', { status: 503 });
  await client.refresh(true);
  assert.equal(version, '9.9.2');
});
