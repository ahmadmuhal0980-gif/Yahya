import {
  appendMobileChunkSafe,
  parseSpokenMobileDigits,
  parseVoiceUtterance,
  selectBestMobileAlternative,
  type VoiceLang,
} from './voiceCommandEngine';

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  0: SpeechRecognitionAlternativeLike;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export type SpeechRecognitionFactory = () => SpeechRecognitionInstance | null;

export interface VoiceStartOptions {
  fieldId: string;
  lang: VoiceLang;
  mode: 'single' | 'sequential' | 'phone';
  /** Existing digits to preserve when continuing chunked mobile number recording after a pause. */
  initialDigits?: string;
  /** Keep listening across short pauses and auto-restart unexpected browser end events until stopped. */
  keepAlive?: boolean;
  /** 'incremental' delivers accumulated text on each finalized phrase; 'complete' delivers once when stopped. */
  emitFinalMode?: 'incremental' | 'complete';
  /** Automatically stop single-field listening if user speaks a navigation command (Next / Next Item). */
  stopOnNavigationCommand?: boolean;
  maxSilentRestarts?: number;
  maxTotalRestarts?: number;
  maxIdleMs?: number;
  onInterim?: (transcript: string) => void;
  onFinal: (transcript: string, latestChunk?: string) => void;
  onUncertainSpeech?: (friendlyMessage: string) => void;
  onSilenceTimeout?: (friendlyMessage: string) => void;
  onError?: (friendlyMessage: string, rawError: string) => void;
  onStop?: () => void;
}

interface ActiveSessionState {
  accumulatedClean: string;
  latestInterim: string;
  accumulatedDigits: string;
  latestInterimDigits: string;
  consecutiveSilentRestarts: number;
  totalRestarts: number;
  lastSpeechAtMs: number;
  deliveredComplete: boolean;
}

const DEFAULT_MAX_SILENT_RESTARTS = 5;
const DEFAULT_MAX_TOTAL_RESTARTS = 20;
const DEFAULT_MAX_IDLE_MS = 30_000;

export function getBrowserSpeechRecognitionFactory(): SpeechRecognitionFactory {
  return () => {
    if (typeof window === 'undefined') return null;
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    return Ctor ? new Ctor() : null;
  };
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

export function mapSpeechErrorToMessage(rawError: string): string {
  switch (rawError) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission denied. Allow microphone access in browser site settings and try again.';
    case 'no-speech':
      return 'No speech detected. Tap the mic and speak clearly near the microphone.';
    case 'audio-capture':
      return 'No working microphone was detected on this device.';
    case 'network':
      return 'Browser speech service hit a network error. You can still type manually.';
    default:
      return `Voice recognition stopped (${rawError}). You can type manually or try again.`;
  }
}

/**
 * Single global coordinator for Web Speech API recognition.
 * Guarantees at most ONE active SpeechRecognition instance across the entire application,
 * preventing Android Chrome InvalidStateError / duplicate audio capture conflicts,
 * while supporting extended listening across pauses with bounded auto-restarts.
 */
export class VoiceCoordinator {
  private factory: SpeechRecognitionFactory;
  private activeRecognition: SpeechRecognitionInstance | null = null;
  private activeOptions: VoiceStartOptions | null = null;
  private activeState: ActiveSessionState | null = null;
  private sessionSeq = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(factory?: SpeechRecognitionFactory) {
    this.factory = factory ?? getBrowserSpeechRecognitionFactory();
  }

  getActiveFieldId(): string | null {
    return this.activeOptions?.fieldId ?? null;
  }

  isRunning(): boolean {
    return this.activeOptions !== null;
  }

  start(options: VoiceStartOptions): boolean {
    // Always terminate any prior session cleanly before opening a new one.
    this.stop();

    const recognition = this.factory();
    if (!recognition) {
      options.onError?.(
        'Live voice input is not supported in this browser. Please use Chrome on desktop/Android or type manually.',
        'unsupported'
      );
      return false;
    }

    const sessionId = ++this.sessionSeq;
    this.activeOptions = options;
    this.activeState = {
      accumulatedClean: '',
      latestInterim: '',
      accumulatedDigits: options.mode === 'phone' ? options.initialDigits?.trim() || '' : '',
      latestInterimDigits: '',
      consecutiveSilentRestarts: 0,
      totalRestarts: 0,
      lastSpeechAtMs: Date.now(),
      deliveredComplete: false,
    };
    this.resetIdleTimer(sessionId);
    this.launchRecognitionInstance(recognition, options, sessionId);
    return true;
  }

  private resetIdleTimer(sessionId: number) {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const opts = this.activeOptions;
    if (!opts || (!opts.keepAlive && opts.mode === 'single')) return;
    const maxIdleMs = opts.maxIdleMs ?? DEFAULT_MAX_IDLE_MS;
    if (maxIdleMs <= 0) return;

    this.idleTimer = setTimeout(() => {
      if (this.sessionSeq !== sessionId || !this.activeOptions) return;
      const currentOpts = this.activeOptions;
      this.flushPendingBeforeStop(currentOpts);
      this.cleanupCurrent(true);
      currentOpts.onSilenceTimeout?.(
        'Microphone stopped after extended silence. Tap mic to speak again.'
      );
      currentOpts.onStop?.();
    }, maxIdleMs);
  }

  private appendCleanChunk(state: ActiveSessionState, cleanText: string) {
    const trimmed = cleanText.trim();
    if (!trimmed) return;
    state.accumulatedClean = state.accumulatedClean
      ? `${state.accumulatedClean} ${trimmed}`
      : trimmed;
  }

  private flushPendingBeforeStop(opts: VoiceStartOptions) {
    const state = this.activeState;
    if (!state) return;

    if (opts.mode === 'phone') {
      if (state.latestInterimDigits) {
        state.accumulatedDigits = appendMobileChunkSafe(
          state.accumulatedDigits,
          state.latestInterimDigits
        );
        state.latestInterimDigits = '';
      }
      if (state.accumulatedDigits) {
        opts.onFinal(state.accumulatedDigits);
      }
      return;
    }

    if (opts.keepAlive) {
      if (state.latestInterim.trim()) {
        const parsedInterim = parseVoiceUtterance(state.latestInterim);
        if (parsedInterim.cleanedText) {
          this.appendCleanChunk(state, parsedInterim.cleanedText);
        }
        state.latestInterim = '';
      }

      if (opts.emitFinalMode === 'complete') {
        if (!state.deliveredComplete && state.accumulatedClean.trim()) {
          state.deliveredComplete = true;
          opts.onFinal(state.accumulatedClean.trim());
        }
      } else if (state.accumulatedClean.trim()) {
        opts.onFinal(state.accumulatedClean.trim());
      }
    }
  }

  private launchRecognitionInstance(
    recognition: SpeechRecognitionInstance,
    options: VoiceStartOptions,
    sessionId: number
  ) {
    if (this.sessionSeq !== sessionId || !this.activeOptions || !this.activeState) return;
    // Guard against creating duplicate active recognition instances
    if (this.activeRecognition) return;

    const isContinuousSession =
      options.mode === 'sequential' || options.mode === 'phone' || Boolean(options.keepAlive);
    this.activeRecognition = recognition;
    recognition.lang = options.lang;
    recognition.continuous = isContinuousSession;
    recognition.interimResults = true;
    try {
      recognition.maxAlternatives = options.mode === 'phone' ? 5 : 1;
    } catch {
      // ignore read-only maxAlternatives on non-standard browser implementations
    }

    let latestSingleTranscript = '';
    let singleDelivered = false;
    let processedUpToIndex = 0;
    const processedResultIndices = new Set<number>();
    let hadSpeechThisInstance = false;

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (this.sessionSeq !== sessionId || !this.activeOptions || !this.activeState) return;
      const state = this.activeState;

      // Legacy one-shot single mode (used when keepAlive is false)
      if (options.mode === 'single' && !options.keepAlive) {
        let full = '';
        let anyFinal = false;
        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res?.[0]?.transcript ?? '';
          if (text) full += text + ' ';
          if (res?.isFinal) anyFinal = true;
        }
        latestSingleTranscript = full.trim();
        if (latestSingleTranscript) {
          options.onInterim?.(latestSingleTranscript);
        }
        if (anyFinal && latestSingleTranscript && !singleDelivered) {
          singleDelivered = true;
          options.onFinal(latestSingleTranscript);
          this.stop(options.fieldId);
        }
        return;
      }

      // Dedicated Mobile Digit Sequence Mode: monotonic accumulation + maxAlternatives + resultIndex deduplication
      if (options.mode === 'phone') {
        const startIndex = Math.max(processedUpToIndex, event.resultIndex ?? 0);
        let interimDigitsChunk = '';
        let committedNewFinal = false;
        let lastBestRawChunk = '';
        let shouldStopAfterChunk = false;
        let sawUncertain = false;

        for (let i = startIndex; i < event.results.length; i++) {
          if (processedResultIndices.has(i)) continue;
          const res = event.results[i];
          if (!res) continue;

          const alternatives: string[] = [];
          const altLen = Math.max(1, res.length || 1);
          for (let a = 0; a < altLen; a++) {
            const altText = res[a]?.transcript?.trim();
            if (altText) alternatives.push(altText);
          }
          if (alternatives.length === 0) continue;

          hadSpeechThisInstance = true;
          state.consecutiveSilentRestarts = 0;
          state.lastSpeechAtMs = Date.now();
          this.resetIdleTimer(sessionId);

          const primaryCmdParsed = parseVoiceUtterance(alternatives[0]);
          const commandCleanedAlts =
            primaryCmdParsed.command !== 'NONE'
              ? alternatives.map((alt) => parseVoiceUtterance(alt).cleanedText).filter(Boolean)
              : alternatives;

          const bestAlt = selectBestMobileAlternative(commandCleanedAlts);
          const extractedDigits =
            bestAlt.digits ||
            (commandCleanedAlts[0] ? parseSpokenMobileDigits(commandCleanedAlts[0]) : '');

          if (res.isFinal) {
            processedResultIndices.add(i);
            processedUpToIndex = Math.max(processedUpToIndex, i + 1);
            if (extractedDigits) {
              state.accumulatedDigits = appendMobileChunkSafe(
                state.accumulatedDigits,
                extractedDigits
              );
              committedNewFinal = true;
              lastBestRawChunk = bestAlt.transcript || alternatives[0];
              if (bestAlt.uncertain) sawUncertain = true;
            } else if (primaryCmdParsed.command === 'NONE') {
              sawUncertain = true;
            }
            state.latestInterimDigits = '';

            if (primaryCmdParsed.command === 'STOP') {
              shouldStopAfterChunk = true;
              break;
            }
          } else {
            if (extractedDigits) {
              interimDigitsChunk = appendMobileChunkSafe(interimDigitsChunk, extractedDigits);
            }
          }
        }

        state.latestInterimDigits = interimDigitsChunk;
        const previewDigits = appendMobileChunkSafe(
          state.accumulatedDigits,
          interimDigitsChunk
        );
        options.onInterim?.(previewDigits);

        if (sawUncertain) {
          options.onUncertainSpeech?.(
            'Some spoken words were unclear for a mobile number. Review digits or speak clearly.'
          );
        }

        if (committedNewFinal && state.accumulatedDigits) {
          options.onFinal(state.accumulatedDigits, lastBestRawChunk);
        }

        if (shouldStopAfterChunk) {
          this.cleanupCurrent(true);
          options.onStop?.();
        }
        return;
      }

      // Extended keepAlive single-field mode: accumulates across pauses and restarts
      if (options.mode === 'single' && options.keepAlive) {
        const startIndex = Math.max(processedUpToIndex, event.resultIndex ?? 0);
        let interimChunk = '';
        let shouldStopAfterChunk = false;
        let lastFinalRawChunk = '';

        for (let i = startIndex; i < event.results.length; i++) {
          if (processedResultIndices.has(i)) continue;
          const res = event.results[i];
          const text = (res?.[0]?.transcript ?? '').trim();
          if (!text) continue;

          hadSpeechThisInstance = true;
          state.consecutiveSilentRestarts = 0;
          state.lastSpeechAtMs = Date.now();
          this.resetIdleTimer(sessionId);

          if (res.isFinal) {
            processedResultIndices.add(i);
            processedUpToIndex = Math.max(processedUpToIndex, i + 1);
            lastFinalRawChunk = text;
            const parsed = parseVoiceUtterance(text);
            if (parsed.cleanedText) {
              this.appendCleanChunk(state, parsed.cleanedText);
            }
            state.latestInterim = '';

            if (
              parsed.command === 'STOP' ||
              (options.stopOnNavigationCommand && parsed.command !== 'NONE')
            ) {
              shouldStopAfterChunk = true;
              break;
            }
          } else {
            interimChunk += (interimChunk ? ' ' : '') + text;
          }
        }

        state.latestInterim = interimChunk;
        const preview = [state.accumulatedClean, interimChunk].filter(Boolean).join(' ');
        options.onInterim?.(preview);

        if (shouldStopAfterChunk) {
          if (options.emitFinalMode === 'complete') {
            if (!state.deliveredComplete && state.accumulatedClean) {
              state.deliveredComplete = true;
              options.onFinal(state.accumulatedClean, lastFinalRawChunk);
            }
          } else if (state.accumulatedClean || lastFinalRawChunk) {
            options.onFinal(state.accumulatedClean, lastFinalRawChunk);
          }
          this.cleanupCurrent(true);
          options.onStop?.();
          return;
        }

        if (
          options.emitFinalMode !== 'complete' &&
          lastFinalRawChunk &&
          state.accumulatedClean
        ) {
          options.onFinal(state.accumulatedClean, lastFinalRawChunk);
        }
        return;
      }

      // Sequential continuous mode: only process newly finalized segments
      const startIndex = Math.max(processedUpToIndex, event.resultIndex ?? 0);
      let interimChunk = '';
      for (let i = startIndex; i < event.results.length; i++) {
        if (processedResultIndices.has(i)) continue;
        const res = event.results[i];
        const text = (res?.[0]?.transcript ?? '').trim();
        if (!text) continue;

        hadSpeechThisInstance = true;
        state.consecutiveSilentRestarts = 0;
        state.lastSpeechAtMs = Date.now();
        this.resetIdleTimer(sessionId);

        if (res.isFinal) {
          processedResultIndices.add(i);
          processedUpToIndex = Math.max(processedUpToIndex, i + 1);
          state.latestInterim = '';
          options.onInterim?.('');
          options.onFinal(text);
          // Callback might have stopped the session via "Stop" / "بند"
          if (this.sessionSeq !== sessionId || !this.activeOptions) return;
        } else {
          interimChunk += (interimChunk ? ' ' : '') + text;
        }
      }
      if (interimChunk) {
        state.latestInterim = interimChunk;
        options.onInterim?.(interimChunk);
      }
    };

    recognition.onerror = (event: { error: string }) => {
      if (this.sessionSeq !== sessionId || !this.activeState) return;
      const errCode = event?.error || 'unknown';
      if (errCode === 'aborted') return;

      const maxSilent = options.maxSilentRestarts ?? DEFAULT_MAX_SILENT_RESTARTS;
      // During keepAlive, phone, or sequential mode, brief silences emit 'no-speech' before onend;
      // allow bounded restarts without raising a premature error.
      if (
        (options.mode === 'sequential' || options.mode === 'phone' || options.keepAlive) &&
        errCode === 'no-speech' &&
        this.activeOptions?.fieldId === options.fieldId &&
        this.activeState.consecutiveSilentRestarts < maxSilent
      ) {
        return;
      }

      const opts = this.activeOptions;
      if (opts?.keepAlive || opts?.mode === 'phone') {
        this.flushPendingBeforeStop(opts);
      }
      this.cleanupCurrent(false);
      opts?.onError?.(mapSpeechErrorToMessage(errCode), errCode);
      opts?.onStop?.();
    };

    recognition.onend = () => {
      if (this.sessionSeq !== sessionId || !this.activeState) return;
      const state = this.activeState;

      // Legacy one-shot single mode
      if (options.mode === 'single' && !options.keepAlive) {
        if (latestSingleTranscript && !singleDelivered) {
          singleDelivered = true;
          options.onFinal(latestSingleTranscript);
        }
        const opts = this.activeOptions;
        this.cleanupCurrent(false);
        opts?.onStop?.();
        return;
      }

      // Dedicated phone mode: preserve unfinalized interim digits before seamless restart
      if (options.mode === 'phone' && state.latestInterimDigits) {
        state.accumulatedDigits = appendMobileChunkSafe(
          state.accumulatedDigits,
          state.latestInterimDigits
        );
        state.latestInterimDigits = '';
        if (state.accumulatedDigits) {
          options.onFinal(state.accumulatedDigits);
        }
      }

      // Extended keepAlive or sequential mode: preserve any unfinalized interim words before restarting
      if (options.mode !== 'phone' && options.keepAlive && state.latestInterim.trim()) {
        const parsedInterim = parseVoiceUtterance(state.latestInterim);
        if (parsedInterim.cleanedText) {
          this.appendCleanChunk(state, parsedInterim.cleanedText);
        }
        state.latestInterim = '';
        if (options.emitFinalMode !== 'complete' && state.accumulatedClean) {
          options.onFinal(state.accumulatedClean);
        }
      }

      if (this.activeOptions && this.activeOptions.fieldId === options.fieldId) {
        if (!hadSpeechThisInstance) {
          state.consecutiveSilentRestarts += 1;
        }
        state.totalRestarts += 1;

        const maxSilent = options.maxSilentRestarts ?? DEFAULT_MAX_SILENT_RESTARTS;
        const maxTotal = options.maxTotalRestarts ?? DEFAULT_MAX_TOTAL_RESTARTS;
        const maxIdleMs = options.maxIdleMs ?? DEFAULT_MAX_IDLE_MS;
        const exceededIdle = Date.now() - state.lastSpeechAtMs >= maxIdleMs;

        if (
          state.consecutiveSilentRestarts > maxSilent ||
          state.totalRestarts > maxTotal ||
          exceededIdle
        ) {
          const opts = this.activeOptions;
          if (opts.keepAlive && opts.emitFinalMode === 'complete' && !state.deliveredComplete && state.accumulatedClean) {
            state.deliveredComplete = true;
            opts.onFinal(state.accumulatedClean);
          }
          this.cleanupCurrent(false);
          opts.onSilenceTimeout?.(
            'Microphone paused after extended silence. Tap mic to speak again.'
          );
          opts.onStop?.();
          return;
        }

        // Detach old recognition instance and schedule bounded seamless restart
        this.detachRecognitionHandlers(this.activeRecognition);
        this.activeRecognition = null;

        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          if (this.sessionSeq !== sessionId || !this.activeOptions || this.activeRecognition) {
            return;
          }
          const nextRec = this.factory();
          if (!nextRec) {
            const opts = this.activeOptions;
            this.cleanupCurrent(false);
            opts?.onError?.(
              'Live voice input is unavailable in this browser.',
              'unsupported'
            );
            opts?.onStop?.();
            return;
          }
          this.launchRecognitionInstance(nextRec, options, sessionId);
        }, 120);
      }
    };

    try {
      recognition.start();
    } catch (err) {
      const opts = this.activeOptions;
      this.cleanupCurrent(false);
      opts?.onError?.(
        err instanceof Error ? err.message : 'Unable to start speech recognition.',
        'start-failed'
      );
      opts?.onStop?.();
    }
  }

  stop(onlyIfFieldId?: string): void {
    if (onlyIfFieldId && this.activeOptions?.fieldId !== onlyIfFieldId) {
      return;
    }
    const prevOpts = this.activeOptions;
    if (prevOpts) {
      this.flushPendingBeforeStop(prevOpts);
    }
    this.cleanupCurrent(true);
    prevOpts?.onStop?.();
  }

  private detachRecognitionHandlers(rec: SpeechRecognitionInstance | null) {
    if (!rec) return;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
  }

  private cleanupCurrent(abortRecognition: boolean) {
    this.sessionSeq++;
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const rec = this.activeRecognition;
    this.activeRecognition = null;
    this.activeOptions = null;
    this.activeState = null;

    if (rec) {
      this.detachRecognitionHandlers(rec);
      if (abortRecognition) {
        try {
          if (rec.abort) rec.abort();
          else rec.stop();
        } catch {
          // ignore already-stopped recognition errors
        }
      }
    }
  }
}

export const globalVoiceCoordinator = new VoiceCoordinator();
