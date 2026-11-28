# Step 3 - Adaptive Assistance Decisioning

Historical implementation record: this iteration added an explainable baseline
decision engine on top of the Step 2 Journey Context Builder. Rules/AI comparison
is now a legacy evaluation surface, not the current AAA activation pipeline. See
the [README](README.md#brand-concierge) for the current integration and credentials.

## Original pipeline

Wanderly events -> Journey Context -> Rules or AI Proposal -> Deterministic Browser Policy -> Acknowledged Concierge Suggestion

The rule baseline is an evaluation surface. It is intentionally separate from the
implemented browser execution policy, which governs recommendations with confidence,
dismissal, budget, cooldown, and progression safeguards. Server-authoritative
policy and durable analytics remain future pilot work.

## Phase B — AI reasoner

The server-side `POST /api/assistance/reason` endpoint accepts only the canonical
`JourneyContext`. It selects a provider from environment configuration and
returns validated `AssistanceDecision` data plus safe provider metadata.

By default, or when live configuration is incomplete, the endpoint uses the
clearly labelled deterministic `MockLLMProvider`. Configure a live provider in
`.env.local` using one of the following (see `.env.example`; Next.js does not load the example file):

```text
WANDERLY_LLM_PROVIDER=openai
OPENAI_API_KEY=...
OPENAI_MODEL=approved-model
OPENAI_BASE_URL=https://api.openai.com/v1   # optional
```

```text
WANDERLY_LLM_PROVIDER=http
WANDERLY_LLM_ENDPOINT=https://approved-endpoint.example/reason
WANDERLY_LLM_API_KEY=...
WANDERLY_LLM_MODEL=approved-model
```

```text
WANDERLY_LLM_PROVIDER=bedrock
WANDERLY_LLM_ENDPOINT=https://bedrock-runtime.us-east-2.amazonaws.com/model/us.openai.gpt-6.1-sol/converse
WANDERLY_LLM_MODEL=us.openai.gpt-6.1-sol
AWS_BEARER_TOKEN_BEDROCK=...
```

Bedrock uses the full Converse URL without appending an OpenAI path. Supply a
valid Bedrock bearer token with model access; `WANDERLY_LLM_API_KEY` is also
accepted. AWS SigV4 credentials are not supported by this adapter. It sends a
system instruction and user text blocks, omits `temperature`, and caps output at
1024 tokens. It parses `output.message.content` and records token usage. Restart
the development server after changing provider settings.

The API key and endpoint remain server-side. The browser receives only
`provider.name`, `provider.model`, `mode`, and the validated decision; provider
error details are logged server-side and never returned. Provider calls time out
after 15 seconds, request bodies are capped at 8 KB, and the endpoint is
rate-limited per client (30 requests/minute, in-memory per instance). The
system instruction includes the output schema, and decisions are rejected unless
`assistanceType` is `NONE` for SILENT/WAIT and specific for ASSIST. No final
server-authoritative execution policy is present yet; the browser policy and
acknowledged customer-facing suggestion UI are implemented.

## Phase C — Real-model journey evaluation

The reusable labelled dataset lives in `lib/labelled-journeys.ts` and contains
37 human-authored cases (the six `holdout-*` cases were added after rule tuning and are reported separately) across healthy progression, destination comparison,
package selection, information seeking, ambiguity, false-positive traps, and
disengagement. Labels are independent of both the rule baseline and model.

Run the offline/mock evaluation with:

```bash
npm run evaluate:assistance -- --runs=3
```

For an explicit live run, configure `.env.local` from `.env.example` and use:

```bash
npm run evaluate:assistance -- --live --runs=3
```

The harness reports accuracy, ASSIST precision/recall, ASSIST type accuracy, unnecessary interruption
and missed-assistance rates, WAIT/SILENT accuracy, confusion matrices,
disagreements, stability, and AI latency (average/P50/P95). Mock runs are labelled as a deterministic stand-in, not a real model. Results are written
to `evaluation/results/latest.json`; credentials are never stored. OpenAI and Bedrock token
usage is recorded when the provider returns it, otherwise it is `null`.

## Why deterministic first?

The hackathon hypothesis is that agentic reasoning can make better intervention decisions than simple proactive-chat rules. A deterministic baseline gives us something measurable to compare an LLM reasoner against instead of assuming the LLM is better.

## Decision policy

- Default to silence.
- Positive booking progression overrides earlier uncertainty and results in SILENT.
- Repeated travel-information seeking can result in ASSIST.
- Repeated destination switching plus comparison activity can result in ASSIST.
- Repeated pricing/package exploration waits for more evidence; pricing plus
  comparison activity can result in ASSIST.
- Early/ambiguous signals result in WAIT.

## Acceptance journeys

1. Maldives -> Resort/Package -> Booking => SILENT
2. Bali -> Maldives -> Bali -> Compare -> Maldives (continue switching once more if needed) => ASSIST
3. Japan -> Travel Info -> Japan -> Travel Info/FAQ => ASSIST
4. Maldives -> Package/Pricing -> another package/price => WAIT then ASSIST as evidence accumulates
5. Maldives -> Package -> Pricing -> Hotel -> Pricing -> Compare => ASSIST
6. Bali -> Maldives -> Compare -> Maldives -> Dates -> Booking => SILENT

Phase A now includes executable tests for all six journeys in
`lib/assistance-decision.test.ts`. The visible prototype instruments route
views, comparison actions, travel-information selection/FAQ actions, date
searches, package clicks (`PACKAGE_VIEW` + `PRICE_VIEW` per package), the
packages page (`PRICE_VIEW`), and booking. Direct entry to a package detail page
emits `PACKAGE_VIEW` and `PRICE_VIEW`; opening fictional stay details emits
`HOTEL_VIEW`. FAQ accordions contain complete answers and emit `FAQ_SEARCH` on
opening. Opening `/booking` is not progression; the first form interaction emits
`BOOKING_START`, later ones `BOOKING_STEP`. A `DATE_SEARCH` counts as forward
progression. The richer planning form ends in a local request preview, not a real
reservation, so it does not emit `BOOKING_COMPLETE`; that event remains covered
directly in tests for a future transactional integration.

## Known baseline limits

The rule baseline is tuned to the 31 original cases (100% there) and scores lower on the
six holdout cases (83.3%). The known miss is `holdout-compare-add-remove`: add/remove
actions all count as comparison activity, so backing out of a comparison can still ASSIST.
The mock provider is a deliberately weaker stand-in and is not a measure of a real model.

## Next Step 3 increment

Run a live evaluation (`--live`) to compare a real model with the baseline,
when explicitly authorized. The deterministic browser policy and customer-facing
assistance UI already emit `ASSISTANCE_*` events. Next, publish and ingest the
approved concierge knowledge and plan server-authoritative policy for a pilot.
