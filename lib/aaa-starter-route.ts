import { NextResponse } from 'next/server';
import { validateContract } from '@/aaa/contracts/validate';
import { resolveServerProfile } from '@/lib/aaa-active-profile-service';
import { generateContextualStarters, generateStarters, templateStarters } from '@/lib/aaa-starters';
import { createRateLimiter, readJsonBody } from '@/lib/request-guard';

const allow = createRateLimiter(30, 60_000);

export async function handleStarterRequest(request: Request, contextual: boolean, compare = false) {
  const client = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  if (!allow(client)) return NextResponse.json({ reasonCodes: ['service.rate_limited'] }, { status: 429 });
  const body = await readJsonBody(request, 64 * 1024);
  if (!body.ok) return NextResponse.json({ reasonCodes: ['request.invalid'] }, { status: body.status });
  const validated = validateContract('StarterRequest', body.value);
  if (!validated.valid) return NextResponse.json({ reasonCodes: ['request.invalid'] }, { status: 400 });
  const endpoint = process.env.AAA_STARTER_SERVICE_URL;
  const origin = process.env.AAA_STARTER_ORIGIN ?? 'http://localhost:3000';
  const activeProfile = await resolveServerProfile(
    validated.value.journey.profileId,
    validated.value.journey.profileVersion,
    { endpoint, origin },
  );
  if (!activeProfile) {
    return NextResponse.json({ reasonCodes: ['profile.unavailable'] }, { status: 503 });
  }
  const generate = contextual ? generateContextualStarters : generateStarters;
  const response = await generate(validated.value, activeProfile, { endpoint, origin });
  if (compare) return NextResponse.json({
    agent: response,
    templates: templateStarters(validated.value, activeProfile, 'comparison.template'),
  }, { headers: { 'cache-control': 'no-store' } });
  return NextResponse.json(response, {
    headers: { 'cache-control': 'no-store', ...(response.traceId ? { 'X-AAA-Trace-Id': response.traceId } : {}) },
  });
}
