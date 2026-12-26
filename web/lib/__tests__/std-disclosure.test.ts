import { afterEach, describe, expect, it, vi } from 'vitest';
import { runPipelineChat, type ToolExecutor } from '@/lib/sse-pipeline-chat';
import { STD_AI_TOOLS } from '@/lib/ai-tools/voice-tools';
import { STD_SYSTEM_PROMPT } from '@/lib/ai-tools/std-system-prompt';
import { PipelinePusher } from '@/lib/sse-pipeline-types';
import { SseEventIdGenerator } from '@/lib/ai-stream';

vi.mock('@/lib/esp32-ai-conversation-store', async importOriginal => ({
  ...(await importOriginal<
    typeof import('@/lib/esp32-ai-conversation-store')
  >()),
  loadTurns: vi.fn(async () => []),
  appendTurns: vi.fn(),
}));

afterEach(() => vi.unstubAllGlobals());

const time = { now: '2026-12-02T12:15:00Z', timezone: 'Asia/Shanghai' };
const call = (name: string, args = {}, id = name) => ({
  id,
  type: 'function' as const,
  function: { name, arguments: JSON.stringify(args) },
});
type Call = ReturnType<typeof call>;
type ModelRequest = {
  messages: Array<{ role: string; content: string; tool_call_id?: string }>;
  tools?: typeof STD_AI_TOOLS;
  stream_options?: { include_usage: boolean };
};
const names = (p: ModelRequest) =>
  p.tools?.map(tool => tool.function.name) ?? [];
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function fixture() {
  const requests: ModelRequest[] = [];
  const emit = vi.fn();
  const responses: Array<string | Call[]> = [];
  const notebookTargets = vi.fn(async () => ({ items: [] }));
  const recoverWrite = vi.fn();
  const modelResult = vi.fn((_name, result) => result);
  const execute = vi.fn<ToolExecutor>(async () => ({
    ok: true,
    display: 'OK',
  }));
  const conversationId = crypto.randomUUID();
  const fetcher = vi.fn(async (_url, options) => {
    requests.push(JSON.parse(options.body));
    const reply = responses.shift();
    if (reply === undefined) throw new Error('Unexpected model request');
    const delta =
      typeof reply === 'string'
        ? { content: reply }
        : {
            tool_calls: reply.map((tool, index) => ({ index, ...tool })),
          };
    const chunks = [
      {
        choices: [
          {
            delta,
            finish_reason: typeof reply === 'string' ? 'stop' : 'tool_calls',
          },
        ],
      },
      {
        choices: [],
        usage: {
          prompt_tokens: 80,
          prompt_tokens_details: { cached_tokens: 0 },
        },
      },
    ];
    return new Response(
      chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') +
        'data: [DONE]\n\n'
    );
  });
  vi.stubGlobal('fetch', fetcher);

  return {
    requests,
    emit,
    execute,
    recoverWrite,
    notebookTargets,
    responses,
    async chat(
      transcript: string,
      options: {
        progressive?: boolean;
        interactive?: boolean;
        deviceId?: string;
      } = {}
    ) {
      return runPipelineChat(
        {
          apiKey: 'test',
          baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
          model: 'test',
          llmTimeoutMs: 2000,
          systemPrompt: STD_SYSTEM_PROMPT,
          interactive: options.interactive ?? true,
          observeStdChat: { requestId: 'fixture', requestBytes: 100 },
          stdDisclosure:
            options.progressive === false
              ? undefined
              : {
                  time,
                  notebookTargets,
                  recoverWrite,
                  modelResult,
                },
        },
        {
          transcript,
          conversationId,
          tier: 'std',
          userId: 'owner',
          deviceId: options.deviceId ?? 'device',
        },
        new PipelinePusher(
          { emit } as never,
          new SseEventIdGenerator(),
          Date.now()
        ),
        execute
      );
    },
  };
}

describe('confirmed STD progressive disclosure', () => {
  it('sends only the initial entries for ordinary chat and preserves the off path', async () => {
    const f = fixture();
    f.responses.push('配方法把表达式化为平方。', '可以。');
    await f.chat('配方法是什么？');
    expect(names(f.requests[0])).toEqual([
      'ask_question',
      'ask_problem_ability',
      'ask_notebook_ability',
      'ask_todo_ability',
      'ask_research_ability',
    ]);
    expect(f.requests[0].stream_options?.include_usage).toBe(true);
    expect(bytes(f.requests[0].tools)).toBeLessThan(bytes(STD_AI_TOOLS) / 2);
    expect(f.requests[0].messages).toEqual([
      { role: 'system', content: STD_SYSTEM_PROMPT },
      { role: 'user', content: '配方法是什么？' },
    ]);
    expect(f.execute).not.toHaveBeenCalled();
    expect(f.notebookTargets).not.toHaveBeenCalled();
    await f.chat('配方法是什么？', { progressive: false });
    expect(f.requests[1].tools).toEqual(STD_AI_TOOLS);
  });

  it('runs cold Todo in three generations, reuses it across turns, then clears on plain chat', async () => {
    const f = fixture();
    const reminder = {
      title: '复习配方法',
      reminder: { date: 'tomorrow', time: '20:00' },
    };
    f.responses.push(
      [call('ask_todo_ability')],
      [call('create_todo', reminder)],
      '提醒已保存。'
    );
    await f.chat('明晚八点提醒我复习配方法');
    expect(f.requests).toHaveLength(3);
    expect(names(f.requests[0])).not.toContain('create_todo');
    expect(names(f.requests[1])).toContain('create_todo');
    expect(names(f.requests[1])).not.toContain('get_problem_detail');
    expect(f.requests[1].messages.at(-1)).toMatchObject({
      role: 'tool',
      tool_call_id: 'ask_todo_ability',
    });
    expect(f.execute).toHaveBeenCalledExactlyOnceWith(
      'create_todo',
      JSON.stringify(reminder),
      expect.objectContaining({ callId: 'create_todo' })
    );
    expect(
      f.emit.mock.calls.filter(([name]) => name === 'tool.start')
    ).toHaveLength(1);

    f.responses.push([call('list_todos')], '你有一条待办。');
    await f.chat('有哪些待办？');
    expect(f.requests).toHaveLength(5);
    expect(names(f.requests[3])).toContain('list_todos');
    f.responses.push('是。', '可以。');
    await f.chat('配方法能求二次函数顶点吗？');
    await f.chat('谢谢');
    expect(names(f.requests[6])).not.toContain('list_todos');
  });

  it('accepts multiple discoveries per batch and rejects a business call outside that snapshot', async () => {
    const f = fixture();
    f.responses.push(
      [
        call('ask_problem_ability'),
        call('ask_research_ability', { sources: ['wqn'] }),
        call('get_problem_detail', {}, 'premature'),
      ],
      [
        call('read_problem_at_position', {
          problem_set: '数学错题本',
          position: 3,
        }),
      ],
      '这是第三题。'
    );
    await f.chat('读数学错题本第三题');
    expect(f.requests).toHaveLength(3);
    expect(names(f.requests[1])).toEqual(
      expect.arrayContaining([
        'search_learning_content',
        'read_problem_at_position',
      ])
    );
    expect(
      f.requests[1].messages.find(
        message => message.tool_call_id === 'premature'
      )?.content
    ).toContain('tool_unavailable');
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(f.execute.mock.calls[0][0]).toBe('read_problem_at_position');
  });

  it('does not expose Web, Practice or device writes without an interactive client', async () => {
    const f = fixture();
    f.responses.push(
      [
        call('ask_research_ability', { sources: ['web'] }),
        call('ask_todo_ability'),
      ],
      '我可以查询待办。'
    );
    await f.chat('找资料并看看待办', { interactive: false });
    expect(names(f.requests[0])).not.toContain('ask_question');
    expect(names(f.requests[0])).not.toContain('ask_notebook_ability');
    expect(names(f.requests[1])).not.toContain('search_learning_content');
    expect(names(f.requests[1])).not.toContain('create_todo');
    expect(names(f.requests[1])).toContain('list_todos');
  });

  it('rechecks only the original write receipt and blocks later writes once the outcome is unknown', async () => {
    const f = fixture();
    f.execute.mockResolvedValueOnce({
      ok: false,
      display: '结果待确认',
      error: { code: 'unknown_outcome', message: '结果待确认' },
    });
    f.responses.push(
      [call('ask_todo_ability')],
      [
        call('create_todo', {}, 'original'),
        call('create_todo', {}, 'duplicate'),
      ],
      '保存结果待确认。'
    );
    await f.chat('创建提醒');
    expect(f.recoverWrite).toHaveBeenCalledExactlyOnceWith(
      'create_todo',
      'original',
      expect.any(AbortSignal)
    );
    expect(f.execute).toHaveBeenCalledTimes(1);
    expect(names(f.requests[2])).not.toContain('create_todo');
    expect(
      f.requests[2].messages.find(
        message => message.tool_call_id === 'duplicate'
      )?.content
    ).toContain('tool_unavailable');
  });

  it('delivers explicit date facts separately from the stable prompt', async () => {
    const f = fixture();
    f.responses.push('现在是晚上八点十五。');
    await f.chat('现在几点？');
    expect(f.requests[0].messages[0].content).toBe(STD_SYSTEM_PROMPT);
    expect(f.requests[0].messages[1]).toMatchObject({
      role: 'system',
      content: expect.stringContaining('Asia/Shanghai'),
    });
  });

  it('keeps reused groups isolated by device', async () => {
    const f = fixture();
    f.responses.push(
      [call('ask_todo_ability')],
      [call('list_todos')],
      '已查到。',
      '可以。'
    );
    await f.chat('查待办');
    await f.chat('继续', { deviceId: 'other-device' });
    expect(names(f.requests[3])).not.toContain('list_todos');
  });
});
