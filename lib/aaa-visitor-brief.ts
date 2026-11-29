import type { JourneyState } from '../aaa/contracts/types.ts';
import reviewedProfile from '../sites/wanderly/profile.json' with { type: 'json' };
import { validContextualText } from './aaa-contextual-starters.ts';
import { getDestination, getPackage } from './data.ts';

export const VISITOR_BRIEF_MAX_CODE_POINTS = 400;

export type VisitorBriefIdentity = {
  sessionId: string;
  profileId: string;
  profileVersion: string;
};

type LocalizedLabel = Readonly<Record<string, string>>;
type BriefProfile = {
  taxonomy: {
    pageTypes: readonly { id: string; transactional: boolean }[];
    topics: readonly { id: string; label?: LocalizedLabel }[];
  };
  facets: readonly {
    id: string;
    label?: LocalizedLabel;
    values: readonly { id: string; label?: LocalizedLabel }[];
  }[];
};

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;

function sanitizeText(value: string): string {
  return value.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
}

function resolveCatalogEntity(entityId: string, entityType?: string): string | undefined {
  const name = entityType === 'package'
    ? getPackage(entityId)?.packageName
    : entityType === 'destination'
      ? getDestination(entityId)?.name
      : getDestination(entityId)?.name ?? getPackage(entityId)?.packageName;
  return name ? sanitizeText(name) : undefined;
}

function resolveTopicLabel(topicId: string, locale: string, profile: BriefProfile): string | undefined {
  const topic = profile.taxonomy.topics.find(item => item.id === topicId);
  if (!topic) return undefined;
  const label = sanitizeText(topic.label?.[locale] ?? topic.label?.['en-US'] ?? topic.id);
  return validContextualText(label, 80) ? label : undefined;
}

function resolveFacetLabels(journey: JourneyState, profile: BriefProfile): string[] {
  const labels: string[] = [];
  for (const selection of journey.facets) {
    const facet = profile.facets.find(item => item.id === selection.facetId);
    if (!facet) continue;
    const valueLabels: string[] = [];
    for (const valueId of selection.valueIds) {
      if (valueId === 'any') continue;
      const value = facet.values.find(item => item.id === valueId);
      if (!value) continue;
      const cleanValue = sanitizeText(value.label?.[journey.locale] ?? value.label?.['en-US'] ?? value.id);
      if (validContextualText(cleanValue, 60) && !valueLabels.includes(cleanValue)) {
        valueLabels.push(cleanValue);
      }
    }
    if (!valueLabels.length) continue;
    const cleanFacet = sanitizeText(facet.label?.[journey.locale] ?? facet.label?.['en-US'] ?? facet.id);
    if (validContextualText(cleanFacet, 60)) {
      labels.push(`${cleanFacet}: ${valueLabels.join(', ')}`);
    }
  }
  return labels;
}

export function buildFallbackVisitorBrief(
  journey: JourneyState,
  comparisonSelection?: readonly string[],
  profile: BriefProfile = reviewedProfile,
): string | undefined {
  const signals = [...journey.raw.signals].sort((a, b) => a.seq - b.seq);
  const comparisonEntities: string[] = [];
  for (const id of comparisonSelection ?? []) {
    const name = resolveCatalogEntity(id);
    if (name && !comparisonEntities.includes(name)) comparisonEntities.push(name);
  }

  const signalEntities: string[] = [];
  const topicIds = new Set<string>();
  const topicLabels: string[] = [];
  let latestComparedPair: string[] = [];
  let activeTransactionSignal = false;

  for (const signal of signals) {
    if (signal.kind === 'entity.viewed' || signal.kind === 'entity.compared' || signal.kind === 'info.sought' || signal.kind === 'transaction.step') {
      const entityType = signal.kind === 'entity.viewed' || signal.kind === 'entity.compared'
        ? signal.attributes.entityType
        : undefined;
      const resolvedInSignal: string[] = [];
      for (const entityId of signal.entityIds) {
        const name = resolveCatalogEntity(entityId, entityType);
        if (name) {
          if (!signalEntities.includes(name)) signalEntities.push(name);
          if (!resolvedInSignal.includes(name)) resolvedInSignal.push(name);
        }
      }
      if (signal.kind === 'entity.compared') {
        latestComparedPair = resolvedInSignal.length >= 2 ? resolvedInSignal : [];
      }
    }
    if (signal.kind === 'info.sought') {
      const label = resolveTopicLabel(signal.attributes.topicId, journey.locale, profile);
      if (label) {
        topicIds.add(signal.attributes.topicId);
        if (!topicLabels.includes(label)) topicLabels.push(label);
      }
    }
    if (signal.kind === 'transaction.step') {
      activeTransactionSignal = signal.attributes.phase === 'start' || signal.attributes.phase === 'step';
    }
  }

  const entityNames = [...comparisonEntities];
  for (const name of signalEntities) {
    if (!entityNames.includes(name)) entityNames.push(name);
  }
  const facetLabels = resolveFacetLabels(journey, profile);
  const isTransactionalPage = profile.taxonomy.pageTypes.some(
    pageType => pageType.id === journey.page.pageType && pageType.transactional,
  ) || journey.page.pageType === 'booking';
  const isTransacting = journey.derived.inProgress.status === 'active'
    || journey.derived.inProgress.status === 'uncertain'
    || isTransactionalPage
    || activeTransactionSignal;

  if (!isTransacting && !entityNames.length && !facetLabels.length && !topicLabels.length) {
    return undefined;
  }

  const stagePhrase = isTransacting
    ? 'Visitor is transacting (booking in progress)'
    : comparisonEntities.length >= 2 || latestComparedPair.length >= 2
      ? 'Visitor is comparing options'
      : topicIds.has('sample-price')
        ? 'Visitor is deciding on options'
        : 'Visitor is exploring options';

  const render = (entities: readonly string[], facets: readonly string[], topics: readonly string[]) => {
    let text = stagePhrase;
    if (entities.length) text += `, including ${entities.join(', ')}`;
    if (facets.length) text += `; selected preferences: ${facets.join(', ')}`;
    if (topics.length) text += `; sought topics: ${topics.join(', ')}`;
    return sanitizeText(`${text}.`);
  };

  let entities = [...entityNames];
  let facets = [...facetLabels];
  let topics = [...topicLabels];
  let brief = render(entities, facets, topics);

  while (Array.from(brief).length > VISITOR_BRIEF_MAX_CODE_POINTS && entities.length > 2) {
    entities = entities.slice(0, -1);
    brief = render(entities, facets, topics);
  }
  while (Array.from(brief).length > VISITOR_BRIEF_MAX_CODE_POINTS && facets.length > 0) {
    facets = facets.slice(0, -1);
    brief = render(entities, facets, topics);
  }
  while (Array.from(brief).length > VISITOR_BRIEF_MAX_CODE_POINTS && topics.length > 0) {
    topics = topics.slice(0, -1);
    brief = render(entities, facets, topics);
  }
  while (Array.from(brief).length > VISITOR_BRIEF_MAX_CODE_POINTS && entities.length > 0) {
    entities = entities.slice(0, -1);
    brief = render(entities, facets, topics);
  }
  if (Array.from(brief).length > VISITOR_BRIEF_MAX_CODE_POINTS) {
    brief = sanitizeText(Array.from(brief).slice(0, VISITOR_BRIEF_MAX_CODE_POINTS).join(''));
  }

  return validContextualText(brief, VISITOR_BRIEF_MAX_CODE_POINTS) && !/[\u007f-\u009f]/.test(brief)
    ? brief
    : undefined;
}

export function visitorBriefIsFresh(
  identity: VisitorBriefIdentity,
  expiresAt: string,
  current: VisitorBriefIdentity | undefined,
  now = Date.now(),
): boolean {
  const expiry = Date.parse(expiresAt);
  return !!current && Number.isFinite(expiry) && expiry > now
    && identity.sessionId === current.sessionId
    && identity.profileId === current.profileId
    && identity.profileVersion === current.profileVersion;
}

export function createVisitorBriefStore() {
  let current: { token: symbol; text: string; isFresh: () => boolean } | undefined;
  return {
    set(text: unknown, isFresh?: () => boolean): symbol | undefined {
      current = undefined;
      if (!validContextualText(text, 400) || /[\u007f-\u009f]/.test(text) || !isFresh) return;
      const token = Symbol('visitor-brief');
      current = { token, text, isFresh };
      return token;
    },
    get(chatOpen = true): string | undefined {
      if (!current || !chatOpen) return;
      try {
        if (current.isFresh()) return current.text;
      } catch (error) {
        console.error('[aaa-brief] freshness.failed', error);
      }
      current = undefined;
    },
    clear(token?: symbol) {
      if (!token || current?.token === token) current = undefined;
    },
  };
}

export const visitorBriefStore = createVisitorBriefStore();
