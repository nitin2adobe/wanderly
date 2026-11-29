import { NextResponse } from 'next/server';
import { fetchActiveProfile } from '@/lib/aaa-active-profile-service';
import reviewedProfile from '@/sites/wanderly/profile.json';

export async function GET() {
  try {
    const active = await fetchActiveProfile({
      endpoint: process.env.AAA_STARTER_SERVICE_URL,
      origin: process.env.AAA_STARTER_ORIGIN ?? 'http://localhost:3000',
      profileId: reviewedProfile.profileId,
    });
    return NextResponse.json(active, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    console.warn('[aaa-profile] service.failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ reasonCodes: ['active_profile.unavailable'] }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
