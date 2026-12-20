import { NextRequest } from 'next/server';
import { POST } from '@/app/api/esp32/ai/chat/route';
import { STD_SYSTEM_PROMPT } from '@/lib/ai-tools/std-system-prompt';
import { STD_AI_TOOLS } from '@/lib/ai-tools/voice-tools';

const { auth, time, legacy, execute, pipeline } = vi.hoisted(() => ({
  auth: vi.fn(),
  time: vi.fn(),
  legacy: vi.fn(),
  execute: vi.fn(),
  pipeline: vi.fn(),
}));
vi.mock('@/lib/esp32-device-auth', () => ({ authenticateEsp32Device: auth }));
vi.mock('@/lib/ai-tools/voice-context-server', () => ({
  loadVoiceTimeContext: time,
  loadVoiceContext: legacy,
}));
vi.mock('@/lib/supabase-utils', () => ({ createServiceClient: () => ({}) }));
vi.mock('@/lib/sse-pipeline', () => ({ runStreamingPipeline: pipeline }));
vi.mock('@/app/api/esp32/ai/transcribe-chat/v2-tools', () => ({
  buildAiToolExecutor: () => execute,
}));

const clock = { now: '2026-12-02T12:15:00Z', timezone: 'Asia/Shanghai' };
const deviceId = 'test-std-device';
const requestId = 'request-1234567890';
const text = '你好';
const body = JSON.stringify({ text, confirmed: true });

function request(tier = 'std') {
  return new NextRequest('http://fixture.invalid/api/esp32/ai/chat', {
    method: 'POST',
    body,
    headers: {
      'x-wqn-ai-tier': tier,
      'x-wqn-ai-interaction': '1',
      'x-wqn-request-id': requestId,
    },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ userId: 'owner', deviceId, macAddress: 'test' });
  time.mockResolvedValue(clock);
  legacy.mockResolvedValue({
    ...clock,
    notebooks: [{ id: 'private', title: '数学笔记' }],
    notebooks_available: true,
    notebooks_truncated: false,
  });
  pipeline.mockImplementation(async options => {
    options.writer.emit('final', { success: true });
    options.writer.close();
  });
});

afterEach(() => vi.unstubAllEnvs());

it('activates only on confirmed STD and uses the exact versioned prompt', async () => {
  vi.stubEnv('WQN_ESP32_STD_PROGRESSIVE_DISCLOSURE', 'true');
  vi.stubEnv('WQN_ESP32_STD_SYSTEM_PROMPT', '');
  expect(await (await POST(request())).text()).toContain('event: final');
  expect(legacy).not.toHaveBeenCalled();
  expect(time).toHaveBeenCalledTimes(1);
  expect(pipeline.mock.calls[0][0]).toMatchObject({
    systemPrompt: STD_SYSTEM_PROMPT,
    input: { tier: 'std', confirmedText: text, interactive: true, deviceId },
    stdDisclosure: { time: clock },
    observeStdChat: { requestId, requestBytes: Buffer.byteLength(body) },
  });
  expect((await POST(request('pro'))).status).toBe(422);
});

it('switches back to old context and catalog when disabled', async () => {
  vi.stubEnv('WQN_ESP32_STD_PROGRESSIVE_DISCLOSURE', 'false');
  vi.stubEnv('WQN_ESP32_STD_SYSTEM_PROMPT', 'Only when enabled');
  await (await POST(request())).text();
  expect(time).not.toHaveBeenCalled();
  expect(legacy).toHaveBeenCalledTimes(1);
  expect(pipeline.mock.calls[0][0]).toMatchObject({
    systemPrompt: expect.stringContaining('数学笔记'),
    toolExecutor: execute,
    stdDisclosure: undefined,
  });
  expect(STD_AI_TOOLS.some(tool => tool.function.name === 'create_todo')).toBe(
    true
  );
});

it('reads a one-line STD override only when enabled', async () => {
  vi.stubEnv('WQN_ESP32_STD_PROGRESSIVE_DISCLOSURE', 'true');
  vi.stubEnv('WQN_ESP32_STD_SYSTEM_PROMPT', 'STD prompt override');
  await (await POST(request())).text();
  expect(pipeline.mock.calls[0][0].systemPrompt).toBe('STD prompt override');
});
