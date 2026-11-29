import { validateContract } from '../aaa/contracts/validate.ts';
import type { SiteProfile } from '../aaa/contracts/types.ts';
import { createProfileRegistry, DEMO_EXPOSURE_POLICY } from '../aaa/profile/loader.ts';
import reviewedProfile from '../sites/wanderly/profile.json' with { type: 'json' };

export type ActiveProfileDocument = Readonly<{
  schemaVersion: 'aaa-active-profile-1';
  profileId: string;
  profileVersion: string;
  contentDigest: string;
  profile: Readonly<SiteProfile>;
}>;

const keyOf = (profileId: string, profileVersion: string) => `${profileId}\u0000${profileVersion}`;

function validateActiveProfileDocument(value: unknown, expectedProfileId: string): ActiveProfileDocument | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 'aaa-active-profile-1'
    || record.profileId !== expectedProfileId
    || typeof record.profileVersion !== 'string'
    || typeof record.contentDigest !== 'string'
    || !record.profile) return;
  const check = createProfileRegistry({ policy: DEMO_EXPOSURE_POLICY }).publish(record.profile);
  if (!check.ok) return;
  const profile = check.active.profile;
  if (profile.profileId !== expectedProfileId || profile.profileVersion !== record.profileVersion) return;
  return {
    schemaVersion: 'aaa-active-profile-1',
    profileId: profile.profileId,
    profileVersion: profile.profileVersion,
    contentDigest: record.contentDigest,
    profile,
  };
}

export async function fetchActiveProfile({ endpoint, origin, profileId, fetchImpl = fetch }: {
  endpoint?: string;
  origin: string;
  profileId: string;
  fetchImpl?: typeof fetch;
}): Promise<ActiveProfileDocument> {
  if (!endpoint) throw new Error('active_profile.unconfigured');
  const url = new URL('./active-profile', endpoint);
  url.searchParams.set('profileId', profileId);
  const response = await fetchImpl(url, {
    headers: { Origin: origin }, cache: 'no-store', signal: AbortSignal.timeout(2_000),
  });
  if (!response.ok) throw new Error('active_profile.unavailable');
  const parsed = validateActiveProfileDocument(await response.json(), profileId);
  if (!parsed) throw new Error('active_profile.invalid');
  return parsed;
}

const serverProfiles = new Map<string, Readonly<SiteProfile>>();
function seedDefaultProfile() {
  const result = createProfileRegistry({ policy: DEMO_EXPOSURE_POLICY }).publish(reviewedProfile);
  if (result.ok) {
    const profile = result.active.profile;
    serverProfiles.set(keyOf(profile.profileId, profile.profileVersion), profile);
  }
}
seedDefaultProfile();

export function resetServerProfilesForTest() {
  serverProfiles.clear();
  seedDefaultProfile();
}

export function getSeededServerProfile(profileId: string, profileVersion: string): Readonly<SiteProfile> | undefined {
  return serverProfiles.get(keyOf(profileId, profileVersion));
}

export async function resolveServerProfile(profileId: string, profileVersion: string, options: {
  endpoint?: string;
  origin: string;
  fetchImpl?: typeof fetch;
}): Promise<Readonly<SiteProfile> | undefined> {
  const existing = serverProfiles.get(keyOf(profileId, profileVersion));
  if (existing) return existing;
  if (!options.endpoint) return undefined;
  try {
    const active = await fetchActiveProfile({
      endpoint: options.endpoint,
      origin: options.origin,
      profileId,
      fetchImpl: options.fetchImpl,
    });
    const validated = validateContract('SiteProfile', active.profile);
    if (!validated.valid) return undefined;
    serverProfiles.set(keyOf(active.profileId, active.profileVersion), active.profile);
    return serverProfiles.get(keyOf(profileId, profileVersion));
  } catch {
    return undefined;
  }
}
