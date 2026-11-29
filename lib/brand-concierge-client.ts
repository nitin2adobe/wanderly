export type ConciergeClientEvent = {
  eventType: string;
  timestamp?: number;
  data?: {
    query?: string;
    conversationId?: string;
    interactionId?: string;
    feedbackType?: string;
  };
};

export type ConciergeBootstrapOptions = {
  instanceName: string;
  stylingConfigurations?: object;
  selector: string;
  onEvent: (event: ConciergeClientEvent) => void;
};

export type ConciergeOpenResult = { status: 'opened' | 'submitted' | 'existing' | 'cancelled' };

function welcomeQuestions(question?: string, examples: readonly string[] = []): string[] {
  return [...new Set([question, ...examples].filter((value): value is string => !!value?.trim()).map(value => value.trim()))].slice(0, 3);
}

export function withConciergeSuggestion(configuration: object | undefined, question?: string, examples?: readonly string[], exactExamples = false): object {
  const questions = exactExamples && examples ? [...examples] : welcomeQuestions(question, examples);
  if (!questions.length && examples === undefined) return configuration ?? {};
  const arrays = configuration && 'arrays' in configuration && configuration.arrays && typeof configuration.arrays === 'object'
    ? configuration.arrays : {};
  return { ...configuration, arrays: { ...arrays, 'welcome.examples': questions.map(text => ({ text })) } };
}

export function createConciergeClient({
  ready, mount, bootstrap, canOpen, onEvent,
  legacyAutoSubmit = false, timeoutMs = 12_000,
}: {
  ready: Promise<void>;
  mount: Pick<HTMLElement, 'setAttribute' | 'removeAttribute'>;
  bootstrap: (onEvent: (event: ConciergeClientEvent) => void, question?: string, examples?: readonly string[], exactExamples?: boolean) => void | Promise<void>;
  canOpen: (initialMessage: string | undefined, automatic: boolean) => boolean;
  onEvent?: (event: ConciergeClientEvent) => void;
  legacyAutoSubmit?: boolean;
  timeoutMs?: number;
}) {
  let queue = Promise.resolve();
  let initialized = false;
  let configuredQuestion: string | undefined;
  let configuredExamples: string | undefined;
  let hasConversation = false;
  let disposed = false;
  let cancelActive: (() => void) | undefined;
  let blockedMessage: string | undefined;
  let cancellationEpoch = 0;

  return {
    open(initialMessage?: string, signal?: AbortSignal, allowAutoSubmit = true, examples?: readonly string[], stillEligible: () => boolean = () => true, exactExamples = false): Promise<ConciergeOpenResult> {
      const questions = exactExamples && examples ? [...examples] : welcomeQuestions(undefined, examples);
      const examplesKey = JSON.stringify(exactExamples ? questions : welcomeQuestions(initialMessage, questions));
      const epoch = cancellationEpoch;
      const request = queue.then(() => new Promise<ConciergeOpenResult>((resolve, reject) => {
        let settled = false;
        let bootstrapping = false;
        const autoSubmit = legacyAutoSubmit && allowAutoSubmit && !!initialMessage;
        const finish = (result?: ConciergeOpenResult, error?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          signal?.removeEventListener('abort', cancel);
          if (cancelActive === cancel) cancelActive = undefined;
          mount.removeAttribute('data-initial-message');
          // A timeout cannot prove that the SDK did not send. Never automatically replay this question.
          if (autoSubmit && bootstrapping && (error || result?.status === 'cancelled')) blockedMessage = initialMessage;
          if (error) reject(error);
          else if (result) resolve(result);
          else reject(new Error('Brand Concierge returned no opening result.'));
        };
        const cancel = () => finish({ status: 'cancelled' });
        const timeout = setTimeout(() => finish(undefined, new Error('Brand Concierge acknowledgement timed out. Reload or continue manually; do not automatically resend.')), timeoutMs);
        cancelActive = cancel;
        signal?.addEventListener('abort', cancel, { once: true });
        const permitted = () => !disposed && epoch === cancellationEpoch && !signal?.aborted && stillEligible() && canOpen(initialMessage, allowAutoSubmit);
        if (!permitted()) { cancel(); return; }

        const receive = (event: ConciergeClientEvent) => {
          if (disposed) return;
          if (event.eventType === 'query:submitted') hasConversation = true;
          if (event.eventType === 'history:cleared') hasConversation = false;
          try { onEvent?.(event); }
          catch (error) { console.error('Unable to record Brand Concierge lifecycle:', error); }
          if (settled) return;
          if (!permitted()) { cancel(); return; }
          if (event.eventType === 'error:occurred') {
            finish(undefined, new Error('Brand Concierge reported an SDK or service error.'));
          } else if (autoSubmit && event.eventType === 'query:submitted' && event.data?.query === initialMessage) {
            initialized = true;
            finish({ status: 'submitted' });
          } else if (!autoSubmit && event.eventType === 'webclient:initialized') {
            initialized = true;
            configuredQuestion = initialMessage;
            configuredExamples = examplesKey;
            finish({ status: 'opened' });
          }
        };

        ready.then(async () => {
          if (settled) return;
          if (!permitted()) { cancel(); return; }
          if (hasConversation || (initialized && !autoSubmit && initialMessage === configuredQuestion && examplesKey === configuredExamples)) { finish({ status: 'existing' }); return; }
          if (autoSubmit && blockedMessage === initialMessage) {
            finish(undefined, new Error('The previous submission has an unknown outcome. Continue in the existing chat instead of resending.'));
            return;
          }
          bootstrapping = true;
          if (autoSubmit) mount.setAttribute('data-initial-message', initialMessage);
          await bootstrap(receive, autoSubmit ? undefined : initialMessage, questions, exactExamples);
        }).catch(error => finish(undefined, error instanceof Error ? error : new Error('Brand Concierge bootstrap failed.')));
      }));
      queue = request.then(() => undefined, () => undefined);
      return request;
    },
    /**
     * Replaces a personalized welcome even while the chat is hidden.
     * Re-bootstrapping also discards the visible transcript; manual chat remains available.
     */
    resetWelcome(examples: readonly string[]): Promise<'reset' | 'unchanged'> {
      const questions = welcomeQuestions(undefined, examples);
      const examplesKey = JSON.stringify(questions);
      const request = queue.then(() => new Promise<'reset' | 'unchanged'>((resolve, reject) => {
        if (disposed || !initialized || (!hasConversation && configuredQuestion === undefined && configuredExamples === examplesKey)) { resolve('unchanged'); return; }
        let settled = false;
        const finish = (result?: 'reset', error?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          if (error) reject(error);
          else resolve(result!);
        };
        const timeout = setTimeout(() => finish(undefined, new Error('Brand Concierge did not acknowledge the welcome reset.')), timeoutMs);
        // Until acknowledged, the previous welcome must not be treated as configured.
        configuredExamples = undefined;
        const receive = (event: ConciergeClientEvent) => {
          if (disposed) return;
          if (event.eventType === 'query:submitted') hasConversation = true;
          if (event.eventType === 'history:cleared') hasConversation = false;
          try { onEvent?.(event); }
          catch (error) { console.error('Unable to record Brand Concierge lifecycle:', error); }
          if (event.eventType === 'error:occurred') finish(undefined, new Error('Brand Concierge reported an SDK or service error.'));
          else if (event.eventType === 'webclient:initialized') {
            hasConversation = false;
            configuredQuestion = undefined;
            configuredExamples = examplesKey;
            finish('reset');
          }
        };
        Promise.resolve().then(() => bootstrap(receive, undefined, questions))
          .catch(error => finish(undefined, error instanceof Error ? error : new Error('Brand Concierge bootstrap failed.')));
      }));
      queue = request.then(() => undefined, () => undefined);
      return request;
    },
    cancel() { cancellationEpoch++; cancelActive?.(); },
    dispose() { disposed = true; cancelActive?.(); },
  };
}
