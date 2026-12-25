// sse-pipeline.ts
// Top-level v2-streaming SSE orchestrator. Called by the v2 branch of
// `app/api/esp32/ai/transcribe-chat/route.ts`. Drives:
//   ready -> stage(audio_received) -> stage(asr_started)
//   asr.delta* -> asr.complete -> stage(chat_started)
//   text.start -> text.delta* -> (tool.start -> tool.result)* -> text.end
//   -> stage(chat_done) -> final
// On failure emits `asr.failed` then `error` and closes the stream.

import { randomUUID } from 'node:crypto';

import type { SseWriter } from './ai-stream';
import { SseEventIdGenerator } from './ai-stream';
import { closeSseWithError, type Esp32AiErrorCode } from './ai-errors';
import { Esp32AiProviderError } from './esp32-ai-provider';
import { logger } from './logger';
import {
  createVoiceOperation,
  combineVoiceSignals,
  throwIfVoiceStopped,
  VoiceOperationStopped,
} from './voice-operation';
import { runPipelineAsr } from './sse-pipeline-asr';
import type { Esp32AiAsrProvider } from './esp32-ai-asr-selection';
import {
  runPipelineChat,
  type ToolExecutor,
  type StdChatObservation,
} from './sse-pipeline-chat';
import type { StdDisclosureOptions } from './ai-tools/std-disclosure';
import {
  PipelinePusher,
  type StreamingPipelineInput,
  type StreamingPipelineResult,
} from './sse-pipeline-types';

export interface RunStreamingPipelineOptions {
  signal?: AbortSignal;
  turnTimeoutMs?: number;
  writer: SseWriter;
  input: StreamingPipelineInput;
  asrModel: string;
  chatModelStd: string;
  chatModelPro: string;
  openAiBaseUrlStd: string;
  openAiBaseUrlPro: string;
  dashScopeApiKey: string;
  chatApiKeyStd: string;
  chatApiKeyPro: string;
  asrTaskUrl: string;
  asrTaskStatusBaseUrl: string;
  asrLanguageHints: string[];
  asrTimeoutMs: number;
  asrPollIntervalMs: number;
  asrPollAttempts: number;
  llmTimeoutMs: number;
  audioUrlTtlMs: number;
  publicBaseUrl: string;
  systemPrompt: string;
  toolExecutor?: ToolExecutor;
  stdDisclosure?: StdDisclosureOptions;
  observeStdChat?: StdChatObservation;
  asrProvider: Esp32AiAsrProvider;
  asrFallbackProvider: Esp32AiAsrProvider | null;
  stepfunApiKey: string;
  stepfunAsrUrl: string;
  stepfunAsrModel: string;
  stepfunAsrLanguage: string;
  stepfunAsrHotwords: string[];
  stepfunAsrEnableItn: boolean;
}

export async function runStreamingPipeline(
  options: RunStreamingPipelineOptions
): Promise<StreamingPipelineResult> {
  const operation = createVoiceOperation(
    options.turnTimeoutMs ?? options.asrTimeoutMs + options.llmTimeoutMs,
    combineVoiceSignals(options.signal, options.writer.signal)
  );
  const started = performance.now();
  let outcome = 'completed';
  const observeStop = () =>
    logger.info('ESP32 voice operation stop observed', {
      component: 'Esp32AiTranscribeChat',
      reason: (operation.signal.reason as VoiceOperationStopped)?.reason,
      elapsed_ms: Math.round(performance.now() - started),
    });
  operation.signal.addEventListener('abort', observeStop, { once: true });
  try {
    throwIfVoiceStopped(operation.signal);
    return await runScopedStreamingPipeline({
      ...options,
      signal: operation.signal,
    });
  } catch (error) {
    outcome = error instanceof VoiceOperationStopped ? 'cancelled' : 'failed';
    if (!(
      error instanceof VoiceOperationStopped && error.reason === 'cancelled'
    )) {
      const code: Esp32AiErrorCode =
        error instanceof Esp32AiProviderError
          ? (error.code as Esp32AiErrorCode)
          : error instanceof VoiceOperationStopped
            ? 'chat_timeout'
            : 'model_failed';
      await closeSseWithError(
        options.writer,
        code,
        error instanceof Error ? error.message : 'Voice pipeline failed',
        {
          stage:
            code.startsWith('asr') || code === 'no_speech'
              ? 'asr_pipeline'
              : 'chat_pipeline',
          latency_ms: Math.round(performance.now() - started),
        }
      );
    }
    throw error;
  } finally {
    operation.signal.removeEventListener('abort', observeStop);
    operation.dispose();
    logger.info('ESP32 voice operation settled', {
      component: 'Esp32AiTranscribeChat',
      outcome: operation.signal.aborted ? 'settled_after_stop' : outcome,
      reason: operation.signal.aborted
        ? (operation.signal.reason as VoiceOperationStopped)?.reason
        : undefined,
      elapsed_ms: Math.round(performance.now() - started),
    });
  }
}

async function runScopedStreamingPipeline(
  options: RunStreamingPipelineOptions
): Promise<StreamingPipelineResult> {
  const startedAt = Date.now();
  const idGen = new SseEventIdGenerator();
  const pusher = new PipelinePusher(options.writer, idGen, startedAt);

  const tier: 'std' | 'pro' = options.input.tier === 'pro' ? 'pro' : 'std';
  const turnId = randomUUID();

  pusher.emitReady({
    turn_id: turnId,
    conversation_id: options.input.conversationId || null,
    ai_tier: tier,
    started_at_ms: startedAt,
  });

  // ---- 1. ASR ----
  let asrResult: {
    transcript: string;
    requestId: string | null;
    elapsedMs: number;
    provider: Esp32AiAsrProvider;
    model: string;
  };
  try {
    if (options.input.confirmedText !== undefined) {
      asrResult = {
        transcript: options.input.confirmedText,
        requestId: null,
        elapsedMs: 0,
        provider: options.asrProvider,
        model: 'confirmed-input',
      };
    } else {
      asrResult = await runPipelineAsr(
        {
          asrProvider: options.asrProvider,
          diagnosticTurnId: turnId,
          signal: options.signal,
          asrFallbackProvider: options.asrFallbackProvider,
          dashScopeApiKey: options.dashScopeApiKey,
          asrTaskUrl: options.asrTaskUrl,
          asrTaskStatusBaseUrl: options.asrTaskStatusBaseUrl,
          asrModel: options.asrModel,
          asrLanguageHints: options.asrLanguageHints,
          asrTimeoutMs: options.asrTimeoutMs,
          asrPollIntervalMs: options.asrPollIntervalMs,
          asrPollAttempts: options.asrPollAttempts,
          audioUrlTtlMs: options.audioUrlTtlMs,
          publicBaseUrl: options.publicBaseUrl,
          stepfunApiKey: options.stepfunApiKey,
          stepfunAsrUrl: options.stepfunAsrUrl,
          stepfunAsrModel: options.stepfunAsrModel,
          stepfunAsrLanguage: options.stepfunAsrLanguage,
          stepfunAsrHotwords: options.stepfunAsrHotwords,
          stepfunAsrEnableItn: options.stepfunAsrEnableItn,
        },
        options.input.audio,
        options.input.sampleRate,
        options.input.channels,
        pusher
      );
    }
    throwIfVoiceStopped(
      options.signal,
      () =>
        new Esp32AiProviderError('asr_timeout', 'ASR deadline exceeded', 504)
    );
  } catch (error) {
    if (error instanceof VoiceOperationStopped && error.reason === 'cancelled')
      throw error;
    const code: Esp32AiErrorCode =
      error instanceof Esp32AiProviderError
        ? (error.code as Esp32AiErrorCode)
        : 'asr_failed';
    pusher.emitAsrFailed(
      code,
      'asr_pipeline',
      String((error as Error)?.message || 'ASR failed')
    );
    throw error;
  }
  pusher.emitAsrComplete(
    asrResult.transcript,
    asrResult.model,
    asrResult.provider
  );
  // Stage telemetry: turns that "end silently" were previously impossible to
  // attribute — this line pins how far the pipeline got before the stream died.
  logger.info('ESP32 AI pipeline ASR completed', {
    component: 'Esp32AiTranscribeChat',
    provider: asrResult.provider,
    model: asrResult.model,
    elapsed_ms: asrResult.elapsedMs,
    transcript_bytes: Buffer.byteLength(asrResult.transcript, 'utf8'),
  });

  // ---- 2. Chat (streaming) ----
  const chatModel =
    tier === 'pro' ? options.chatModelPro : options.chatModelStd;
  const baseUrl =
    tier === 'pro' ? options.openAiBaseUrlPro : options.openAiBaseUrlStd;
  const apiKey = tier === 'pro' ? options.chatApiKeyPro : options.chatApiKeyStd;
  throwIfVoiceStopped(
    options.signal,
    () =>
      new Esp32AiProviderError(
        'chat_timeout',
        'Voice turn deadline exceeded',
        504
      )
  );
  const chat = await runPipelineChat(
    {
      apiKey,
      stdDisclosure: options.stdDisclosure,
      observeStdChat: options.observeStdChat,
      interactive: options.input.interactive,
      signal: options.signal,
      baseUrl,
      model: chatModel,
      llmTimeoutMs: options.llmTimeoutMs,
      systemPrompt:
        !options.stdDisclosure &&
        options.input.enableThinking !== false &&
        options.input.reasoningEffort === 'high'
          ? `${options.systemPrompt}\nThink carefully, validate key assumptions, and prioritize correctness.`
          : options.systemPrompt,
      enableThinking: options.input.enableThinking,
      reasoningEffort: options.input.reasoningEffort,
      thinkingBudget:
        options.input.enableThinking === false
          ? undefined
          : options.input.reasoningEffort === 'low'
            ? 1024
            : options.input.reasoningEffort === 'high'
              ? 8192
              : options.input.reasoningEffort === 'medium'
                ? 4096
                : undefined,
    },
    {
      transcript: asrResult.transcript,
      conversationId: options.input.conversationId,
      tier: options.input.tier,
      userId: options.input.userId,
      deviceId: options.input.deviceId,
    },
    pusher,
    options.toolExecutor
  );

  const latencyMs = Date.now() - startedAt;
  logger.info('ESP32 AI pipeline chat completed', {
    component: 'Esp32AiTranscribeChat',
    model: chat.model,
    finish_reason: chat.finishReason,
    elapsed_ms: latencyMs,
    reply_bytes: Buffer.byteLength(chat.replyText, 'utf8'),
    reasoning_bytes: chat.reasoningBytes,
    function_calls: chat.functionCalls?.length ?? 0,
  });
  pusher.emitFinal({
    success: true,
    conversation_id: chat.conversationId,
    latency_ms: latencyMs,
    transcript: asrResult.transcript,
    reply_text: chat.replyText,
    actions: chat.actions,
    function_calls: chat.functionCalls,
    status_trace: [],
  });

  return {
    turnId,
    conversationId: chat.conversationId,
    latencyMs,
    transcript: asrResult.transcript,
    replyText: chat.replyText,
    actions: chat.actions,
    functionCalls: chat.functionCalls,
    statusTrace: [],
  };
}
