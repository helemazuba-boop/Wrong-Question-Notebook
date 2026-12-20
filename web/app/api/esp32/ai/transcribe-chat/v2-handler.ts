// v2-handler.ts
// v2-streaming branch for /api/esp32/ai/transcribe-chat?protocol=v2-streaming.

import { NextRequest, NextResponse } from 'next/server';

import {
  authenticateEsp32Device,
  type Esp32DeviceAuthContext,
} from '@/lib/esp32-device-auth';
import { createSseResponse, SseWriter } from '@/lib/ai-stream';
import { runStreamingPipeline } from '@/lib/sse-pipeline';
import type { ToolExecutor, StdChatObservation } from '@/lib/sse-pipeline-chat';
import { logger } from '@/lib/logger';
import { Esp32AiProviderError } from '@/lib/esp32-ai-provider';
import {
  getEsp32AiAsrSelection,
  type Esp32AiAsrProvider,
} from '@/lib/esp32-ai-asr-selection';
import { buildAiToolExecutor } from './v2-tools';
import {
  loadVoiceContext,
  loadVoiceTimeContext,
} from '@/lib/ai-tools/voice-context-server';
import { createVisualTurn } from '@/lib/ai-visual';
import { STD_SYSTEM_PROMPT } from '@/lib/ai-tools/std-system-prompt';
import type { StdDisclosureOptions } from '@/lib/ai-tools/std-disclosure';
import { buildStdTools } from './std-tools';
import { createServiceClient } from '@/lib/supabase-utils';
import { createVoiceInteractionGateway } from '@/lib/ai-tools/voice-interaction';
import { STD_INTERACTION_PROMPT } from '@/lib/ai-tools/voice-tools';
import { randomUUID } from 'node:crypto';
import { appendAiToolPrompt } from '@/lib/ai-tools/voice-tools';
import {
  createVoiceOperation,
  waitForVoiceOperation,
  VoiceOperationStopped,
} from '@/lib/voice-operation';
import { closeSseWithError, type Esp32AiErrorCode } from '@/lib/ai-errors';

export const RUNTIME_TAG = 'nodejs';

export interface V2RuntimeConfig {
  turnTimeoutMs?: number;
  dashScopeApiKey: string;
  openAiBaseUrlStd: string;
  openAiBaseUrlPro: string;
  chatApiKeyStd: string;
  chatApiKeyPro: string;
  chatModelStd: string;
  chatModelPro: string;
  asrTaskUrl: string;
  asrTaskStatusBaseUrl: string;
  asrModel: string;
  asrLanguageHints: string[];
  asrTimeoutMs: number;
  asrPollIntervalMs: number;
  asrPollAttempts: number;
  llmTimeoutMs: number;
  audioUrlTtlMs: number;
  publicBaseUrl: string;
  systemPrompt: string;
  stdProgressiveDisclosure?: boolean;
  stdSystemPrompt?: string;
  asrProvider: Esp32AiAsrProvider;
  asrFallbackProvider: Esp32AiAsrProvider | null;
  stepfunApiKey: string;
  stepfunAsrUrl: string;
  stepfunAsrModel: string;
  stepfunAsrLanguage: string;
  stepfunAsrHotwords: string[];
  stepfunAsrEnableItn: boolean;
}

export interface V2RequestContext {
  authResult: Esp32DeviceAuthContext;
  audio: ArrayBuffer;
  confirmedText?: string;
  stdObservation?: StdChatObservation;
}

const DEFAULT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const DEFAULT_ASR_TASK_URL =
  'https://dashscope.aliyuncs.com/api/v1/services/audio/asr/transcription';
const DEFAULT_TASK_STATUS_BASE_URL =
  'https://dashscope.aliyuncs.com/api/v1/tasks';
const DEFAULT_STEPFUN_ASR_URL = 'https://api.stepfun.com/v1/audio/asr/sse';
const DEFAULT_STEPFUN_ASR_MODEL = 'stepaudio-2.5-asr';

export function loadV2RuntimeConfig(): V2RuntimeConfig {
  const asrSelection = getEsp32AiAsrSelection();
  if (!asrSelection) {
    throw new Error('Invalid ESP32 AI ASR provider selection');
  }
  const apiKey = (process.env.DASHSCOPE_API_KEY || '').trim();
  const baseUrl = (
    process.env.DASHSCOPE_OPENAI_BASE_URL || DEFAULT_BASE_URL
  ).replace(/\/+$/, '');
  const chatKeyStd = (
    process.env.DASHSCOPE_CHAT_API_KEY_STD ||
    process.env.DASHSCOPE_CHAT_API_KEY ||
    apiKey
  ).trim();
  const chatKeyPro = (
    process.env.DASHSCOPE_CHAT_API_KEY_PRO ||
    process.env.DASHSCOPE_CHAT_API_KEY ||
    apiKey
  ).trim();
  const publicBaseUrl = (
    process.env.WQN_ESP32_AI_PUBLIC_BASE_URL ||
    process.env.SITE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  const asrLangHints = (process.env.DASHSCOPE_ASR_LANGUAGE_HINTS || '')
    .split(',')
    .map(function (v) {
      return v.trim();
    })
    .filter(Boolean);
  const asrTimeoutMs = positiveInt(
    process.env.WQN_ESP32_AI_ASR_TIMEOUT_MS,
    90000
  );
  const llmTimeoutMs = positiveInt(
    process.env.WQN_ESP32_AI_LLM_TIMEOUT_MS,
    360000
  );
  return {
    turnTimeoutMs: positiveInt(
      process.env.WQN_ESP32_AI_TURN_TIMEOUT_MS,
      asrTimeoutMs + llmTimeoutMs
    ),
    dashScopeApiKey: apiKey,
    // Per-tier base URL overrides mirror getProviderConfig() in
    // lib/esp32-ai-provider.ts: _STD/_PRO win over the shared base URL.
    openAiBaseUrlStd: (process.env.DASHSCOPE_OPENAI_BASE_URL_STD || baseUrl)
      .trim()
      .replace(/\/+$/, ''),
    openAiBaseUrlPro: (process.env.DASHSCOPE_OPENAI_BASE_URL_PRO || baseUrl)
      .trim()
      .replace(/\/+$/, ''),
    chatApiKeyStd: chatKeyStd,
    chatApiKeyPro: chatKeyPro,
    chatModelStd:
      process.env.DASHSCOPE_CHAT_MODEL_STD ||
      process.env.DASHSCOPE_CHAT_MODEL ||
      'qwen-plus',
    chatModelPro: process.env.DASHSCOPE_CHAT_MODEL_PRO || 'qwen-max',
    asrTaskUrl: process.env.DASHSCOPE_ASR_TASK_URL || DEFAULT_ASR_TASK_URL,
    asrTaskStatusBaseUrl: (
      process.env.DASHSCOPE_TASK_STATUS_BASE_URL || DEFAULT_TASK_STATUS_BASE_URL
    ).replace(/\/+$/, ''),
    asrModel: process.env.DASHSCOPE_ASR_MODEL || 'paraformer-v2',
    asrLanguageHints: asrLangHints,
    asrTimeoutMs,
    asrPollIntervalMs: positiveInt(
      process.env.DASHSCOPE_ASR_POLL_INTERVAL_MS,
      1000
    ),
    asrPollAttempts: positiveInt(process.env.DASHSCOPE_ASR_POLL_ATTEMPTS, 90),
    llmTimeoutMs,
    audioUrlTtlMs: positiveInt(
      process.env.WQN_ESP32_AI_AUDIO_URL_TTL_MS,
      300000
    ),
    publicBaseUrl: publicBaseUrl,
    stdProgressiveDisclosure:
      process.env.WQN_ESP32_STD_PROGRESSIVE_DISCLOSURE === 'true',
    stdSystemPrompt:
      process.env.WQN_ESP32_STD_SYSTEM_PROMPT?.trim() || STD_SYSTEM_PROMPT,
    systemPrompt:
      process.env.WQN_ESP32_AI_SYSTEM_PROMPT ||
      'You are a learning assistant on a WQN e-ink notebook.',
    asrProvider: asrSelection.primary,
    asrFallbackProvider: asrSelection.fallback,
    stepfunApiKey: (process.env.STEPFUN_API_KEY || '').trim(),
    stepfunAsrUrl: (
      process.env.STEPFUN_ASR_URL || DEFAULT_STEPFUN_ASR_URL
    ).replace(/\/+$/, ''),
    stepfunAsrModel: process.env.STEPFUN_ASR_MODEL || DEFAULT_STEPFUN_ASR_MODEL,
    stepfunAsrLanguage: process.env.STEPFUN_ASR_LANGUAGE || 'zh',
    stepfunAsrHotwords: (process.env.STEPFUN_ASR_HOTWORDS || '')
      .split(',')
      .map(function (v) {
        return v.trim();
      })
      .filter(Boolean),
    stepfunAsrEnableItn: process.env.STEPFUN_ASR_ENABLE_ITN !== 'false',
  };
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export async function handleV2Streaming(
  req: NextRequest,
  config?: V2RuntimeConfig,
  requestContext?: V2RequestContext
): Promise<NextResponse> {
  const resolvedConfig = config || loadV2RuntimeConfig();

  const authResult =
    requestContext?.authResult ?? (await authenticateEsp32Device(req));
  if (authResult instanceof Response) return authResult;

  const audio = requestContext?.audio ?? (await req.arrayBuffer());
  const enableThinkingHeader = req.headers.get('x-wqn-enable-thinking');
  const reasoningEffortHeader = req.headers.get('x-wqn-reasoning-effort');
  const enableThinking =
    enableThinkingHeader === null ? undefined : enableThinkingHeader === 'true';
  const reasoningEffort =
    reasoningEffortHeader === 'low' ||
    reasoningEffortHeader === 'medium' ||
    reasoningEffortHeader === 'high'
      ? reasoningEffortHeader
      : undefined;

  const pipelineStartedAtMs = Date.now();
  const sse = createSseResponse(
    async function (writer: SseWriter) {
      const operation = createVoiceOperation(
        resolvedConfig.turnTimeoutMs ??
          resolvedConfig.asrTimeoutMs + resolvedConfig.llmTimeoutMs,
        writer.signal
      );
      const startedAt = performance.now();
      let stage = 'context';
      try {
        let toolExecutor: ToolExecutor | undefined;
        let stdDisclosure: StdDisclosureOptions | undefined;
        let systemPrompt = resolvedConfig.systemPrompt;
        const confirmedStd =
          Boolean(requestContext?.confirmedText) &&
          req.headers.get('x-wqn-ai-tier') === 'std';
        if (authResult.userId) {
          const owner = {
            userId: authResult.userId,
            supabase: createServiceClient({ signal: operation.signal }),
          };
          const interactive = req.headers.get('x-wqn-ai-interaction') === '1';
          const requestId = req.headers.get('x-wqn-request-id') ?? randomUUID();
          const toolContext = {
            userId: authResult.userId,
            conversationId: req.headers.get('x-wqn-conversation-id'),
            deviceId: authResult.deviceId,
            requestId,
            requireConfirmation: true,
            interaction: interactive
              ? createVoiceInteractionGateway(
                  {
                    userId: owner.userId,
                    deviceId: authResult.deviceId,
                    origin: '',
                    supabase: createServiceClient(),
                  },
                  requestId,
                  writer,
                  operation.remainingMs
                )
              : undefined,
          };
          if (confirmedStd && resolvedConfig.stdProgressiveDisclosure) {
            const timeContext = await waitForVoiceOperation(
              loadVoiceTimeContext(owner),
              operation.signal
            );
            const tools = buildStdTools({ ...toolContext, timeContext });
            const visual =
              req.headers.get('x-wqn-ai-visual') === '1'
                ? createVisualTurn(authResult)
                : undefined;
            stdDisclosure = { ...tools.disclosure, visual };
            toolExecutor = (name, args, meta) =>
              name === 'render_visual' && visual
                ? visual.render(name, args, meta)
                : tools.execute(name, args, meta);
            systemPrompt = resolvedConfig.stdSystemPrompt || STD_SYSTEM_PROMPT;
          } else {
            const voiceContext = await waitForVoiceOperation(
              loadVoiceContext(owner),
              operation.signal
            );
            systemPrompt = appendAiToolPrompt(systemPrompt, voiceContext);
            if (interactive) systemPrompt += '\n' + STD_INTERACTION_PROMPT;
            toolExecutor = buildAiToolExecutor({
              ...toolContext,
              notebooks: voiceContext.notebooks,
              timeContext: voiceContext,
            });
          }
        }
        stage = 'pipeline';
        await runStreamingPipeline({
          signal: operation.signal,
          turnTimeoutMs: operation.remainingMs(),
          writer: writer,
          input: {
            audio: audio,
            confirmedText: requestContext?.confirmedText,
            interactive: req.headers.get('x-wqn-ai-interaction') === '1',
            sampleRate: 16000,
            channels: 1,
            sampleFormat: 's16le',
            conversationId: req.headers.get('x-wqn-conversation-id'),
            tier: req.headers.get('x-wqn-ai-tier'),
            userId: authResult.userId,
            deviceId: authResult.deviceId,
            enableThinking,
            reasoningEffort,
          },
          asrModel: resolvedConfig.asrModel,
          chatModelStd: resolvedConfig.chatModelStd,
          chatModelPro: resolvedConfig.chatModelPro,
          openAiBaseUrlStd: resolvedConfig.openAiBaseUrlStd,
          openAiBaseUrlPro: resolvedConfig.openAiBaseUrlPro,
          dashScopeApiKey: resolvedConfig.dashScopeApiKey,
          chatApiKeyStd: resolvedConfig.chatApiKeyStd,
          chatApiKeyPro: resolvedConfig.chatApiKeyPro,
          asrTaskUrl: resolvedConfig.asrTaskUrl,
          asrTaskStatusBaseUrl: resolvedConfig.asrTaskStatusBaseUrl,
          asrLanguageHints: resolvedConfig.asrLanguageHints,
          asrTimeoutMs: resolvedConfig.asrTimeoutMs,
          asrPollIntervalMs: resolvedConfig.asrPollIntervalMs,
          asrPollAttempts: resolvedConfig.asrPollAttempts,
          llmTimeoutMs: resolvedConfig.llmTimeoutMs,
          audioUrlTtlMs: resolvedConfig.audioUrlTtlMs,
          publicBaseUrl: resolvedConfig.publicBaseUrl,
          systemPrompt,
          toolExecutor,
          stdDisclosure,
          observeStdChat: requestContext?.stdObservation,
          asrProvider: resolvedConfig.asrProvider,
          asrFallbackProvider: resolvedConfig.asrFallbackProvider,
          stepfunApiKey: resolvedConfig.stepfunApiKey,
          stepfunAsrUrl: resolvedConfig.stepfunAsrUrl,
          stepfunAsrModel: resolvedConfig.stepfunAsrModel,
          stepfunAsrLanguage: resolvedConfig.stepfunAsrLanguage,
          stepfunAsrHotwords: resolvedConfig.stepfunAsrHotwords,
          stepfunAsrEnableItn: resolvedConfig.stepfunAsrEnableItn,
        });
      } catch (error) {
        if (
          error instanceof VoiceOperationStopped &&
          error.reason === 'cancelled'
        ) {
          logger.info('v2-streaming operation cancelled', {
            component: 'Esp32AiTranscribeChat',
            stage,
          });
        } else if (
          error instanceof Esp32AiProviderError &&
          error.code === 'no_speech'
        ) {
          // Expected outcome for a button tap or near-silence, not a failure.
          logger.warn('v2-streaming pipeline: no speech in audio', {
            component: 'Esp32AiTranscribeChat',
            code: error.code,
            status: error.status,
            message: error.message,
          });
        } else {
          logger.error('v2-streaming pipeline failed', error, {
            component: 'Esp32AiTranscribeChat',
          });
        }
        if (!(
          error instanceof VoiceOperationStopped && error.reason === 'cancelled'
        )) {
          const code: Esp32AiErrorCode =
            error instanceof Esp32AiProviderError
              ? (error.code as Esp32AiErrorCode)
              : error instanceof VoiceOperationStopped
                ? stage === 'context'
                  ? 'asr_timeout'
                  : 'chat_timeout'
                : 'internal';
          await closeSseWithError(writer, code, 'Voice operation failed', {
            stage,
          });
        }
      } finally {
        const observation = requestContext?.stdObservation;
        if (observation) {
          logger.info('STD device chat transfer', {
            stdRequestId: observation.requestId,
            deviceRequestBytes: observation.requestBytes,
            deviceResponseBytes: writer.bytesWritten,
            elapsedMs: Math.round(performance.now() - startedAt),
          });
        }
        operation.dispose();
      }
      if (writer.isClosed()) {
        // The relay/device gave up before the pipeline finished (turn timeout,
        // WS drop). Without this line a turn that completes into a closed
        // stream is invisible: no failure log, no device output, no trace.
        logger.warn(
          'v2-streaming pipeline finished after client stream closed',
          {
            component: 'Esp32AiTranscribeChat',
            elapsed_since_start_ms: Date.now() - pipelineStartedAtMs,
          }
        );
      }
    },
    { signal: req.signal }
  );
  return new NextResponse(sse.body, {
    status: sse.status,
    statusText: sse.statusText,
    headers: sse.headers,
  });
}

export function isV2StreamingRequest(req: NextRequest): boolean {
  if (req.nextUrl.searchParams.get('protocol') === 'v2-streaming') return true;
  if (req.headers.get('x-wqn-protocol') === 'v2-streaming') return true;
  if (req.headers.get('x-wqn-accept') === 'text/event-stream') return true;
  return false;
}
