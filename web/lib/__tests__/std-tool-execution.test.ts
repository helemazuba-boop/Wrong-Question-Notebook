import { beforeEach, expect, it, vi } from 'vitest';
import { buildStdTools } from '@/app/api/esp32/ai/transcribe-chat/std-tools';
import { voiceRequestId } from '@/lib/ai-tools/voice-write';

const { client, read, notebooks, ledger, legacyTool, write } = vi.hoisted(
  () => ({
    client: vi.fn(),
    read: vi.fn(),
    notebooks: vi.fn(),
    ledger: vi.fn(),
    legacyTool: vi.fn(),
    write: vi.fn(),
  })
);
vi.mock('@/lib/supabase-utils', () => ({ createServiceClient: client }));
vi.mock('@/lib/mcp/v2-readers', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/mcp/v2-readers')>()),
  readV2: read,
}));
vi.mock('@/lib/mcp/v2-operations', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/mcp/v2-operations')>()),
  loadOperation: ledger,
}));
vi.mock('@/lib/mcp/tool-registry', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/mcp/tool-registry')>()),
  findMcpTool: legacyTool,
}));
vi.mock('@/lib/notebooks', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/notebooks')>()),
  listAuthorizedNotebooks: notebooks,
}));
vi.mock('@/lib/ai-tools/voice-write', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/ai-tools/voice-write')>()),
  executeVoiceWrite: write,
}));

const noteId = 'e35e67be-fcd2-4ef1-b67c-0be8eda74ae8';
const time = { now: '2026-12-02T15:59:00Z', timezone: 'Asia/Shanghai' };
const ctx = {
  userId: 'owner',
  deviceId: 'device',
  requestId: 'turn-1',
  timeContext: time,
};
const meta = { callId: 'call-1' };

function setRows(
  data: Array<{ id: string; name: string; subjects: { name: string } }>
) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.order.mockReturnValue(query);
  query.limit.mockResolvedValue({ data, error: null });
  const from = vi.fn(() => query);
  client.mockReturnValue({ from });
  return { query, from };
}

beforeEach(() => vi.resetAllMocks());

it('uses the existing owner-scoped set reader and preserves formula, choices and evidence in the model result', async () => {
  const { query, from } = setRows([
    { id: 'set', name: '数学错题本', subjects: { name: '数学' } },
  ]);
  const problem = {
    id: 'problem',
    title: '题目',
    content_html: '<p>duplicate</p>',
    content_text: '计算 $x^2$',
    solution_html: '<p>duplicate</p>',
    solution_text: '解法',
    evidence: { answer_origin: 'printed' },
    parts: [
      {
        content_text: '小题',
        mcq_choices: [{ id: 'A', text: '选项' }],
        answer_config: { large: 'unused', correct_choice_id: 'A' },
      },
    ],
    problem_images: [{ url: 'signed-url' }],
    image_completion_required: true,
  };
  read
    .mockResolvedValueOnce({ items: [{ id: 'problem' }], total: 4 })
    .mockResolvedValueOnce({ item: problem });
  const result = await buildStdTools(ctx).execute(
    'read_problem_at_position',
    JSON.stringify({
      problem_set: '数学错题本',
      subject: '数学',
      position: 3,
    }),
    meta
  );

  expect(from).toHaveBeenCalledWith('problem_sets');
  expect(query.eq).toHaveBeenCalledWith('user_id', 'owner');
  expect(query.eq).toHaveBeenCalledWith('subjects.name', '数学');
  expect(read.mock.calls.map(([, name, args]) => [name, args])).toEqual([
    [
      'list_problem_set_problems',
      { problem_set_id: 'set', cursor: '2', limit: 1 },
    ],
    ['get_problem_detail', { problem_id: 'problem' }],
  ]);
  expect(result).toMatchObject({
    ok: true,
    data: {
      position: 3,
      problem: {
        content_text: '计算 $x^2$',
        evidence: { answer_origin: 'printed' },
        problem_image_count: 1,
        image_completion_required: true,
        parts: [
          { mcq_choices: [{ id: 'A', text: '选项' }], correct_answer: 'A' },
        ],
      },
    },
  });
  expect(JSON.stringify(result)).not.toMatch(
    /content_html|solution_html|signed-url|answer_config/
  );
});

it('returns same-name candidates and an out-of-range result before reading detail', async () => {
  const sets = ['a', 'b'].map(id => ({
    id,
    name: '错题',
    subjects: { name: id },
  }));
  const { execute } = buildStdTools(ctx);
  const args = JSON.stringify({ problem_set: '错题', position: 10 });
  setRows(sets);
  expect(await execute('read_problem_at_position', args, meta)).toMatchObject({
    error: { code: 'ambiguous_problem_set' },
    data: { candidates: [{ id: 'a' }, { id: 'b' }] },
  });
  expect(read).not.toHaveBeenCalled();
  setRows([sets[0]]);
  read.mockResolvedValueOnce({ items: [], total: 4 });
  expect(await execute('read_problem_at_position', args, meta)).toMatchObject({
    error: { code: 'problem_position_out_of_range' },
    data: { total: 4 },
  });
  expect(read).toHaveBeenCalledTimes(1);
});

it('rechecks notebook permission when executing, and uses the existing confirmation path', async () => {
  const confirm = vi.fn(async () => 'approve');
  const { execute, disclosure } = buildStdTools({
    ...ctx,
    requireConfirmation: true,
    interaction: { ask: confirm },
  });
  const allowed = {
    id: noteId,
    title: '数学笔记',
    permissions: { can_create: true },
  };
  notebooks
    .mockResolvedValueOnce({ notebooks: [allowed] })
    .mockResolvedValueOnce({ notebooks: [] })
    .mockResolvedValueOnce({ notebooks: [allowed] });
  write.mockResolvedValue({ note: { id: noteId, title: '配方法' } });
  const args = JSON.stringify({ title: '配方法', content: '第一步\n保留换行' });

  expect(await disclosure.notebookTargets()).toMatchObject({
    items: [{ id: noteId }],
  });
  expect(await execute('create_notebook_note', args, meta)).toMatchObject({
    error: { code: 'notebook_permission_denied' },
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect((await execute('create_notebook_note', args, meta)).ok).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ userId: 'owner', deviceId: 'device' }),
    'create_notebook_note',
    { notebook_id: noteId, title: '配方法', content: '第一步\n保留换行' },
    voiceRequestId('device', 'turn-1', meta.callId),
    time
  );
});

it('keeps the original time across device approval and separates committed from pending', async () => {
  const confirm = vi.fn(async (_id, interaction) => ({
    answer: 'approve',
    command: interaction.command,
  }));
  const { execute, disclosure } = buildStdTools({
    ...ctx,
    requireConfirmation: true,
    interaction: { ask: confirm },
  });
  const args = {
    title: '复习配方法',
    reminder: { date: 'tomorrow', time: '20:00' },
  };
  write.mockResolvedValue({
    todo: {
      id: 'todo',
      title: args.title,
      status: 'pending',
      reminder_at: '2026-12-03T12:00:00Z',
    },
    action: { type: 'todo_created', todo_id: 'todo' },
  });
  const result = await execute('create_todo', JSON.stringify(args), meta);
  expect(confirm.mock.calls[0][1]).toMatchObject({
    kind: 'write',
    prompt: expect.stringContaining('20:00'),
    command: { args, time },
  });
  expect(write.mock.calls[0][4]).toEqual(time);
  expect(disclosure.modelResult('create_todo', result)).toMatchObject({
    data: {
      execution_state: 'committed',
      todo_status: 'pending',
      reminder_local: '2026-12-03 20:00',
    },
  });
  expect(disclosure.modelResult('create_todo', result)).not.toHaveProperty(
    'action'
  );
});

it('allows only WQN problem and note searches and projects results to small snippets', async () => {
  const handler = vi.fn(async () => ({
    results: [
      {
        resource_id: 'note',
        resource_type: 'note',
        title: '配方法',
        summary: '<p>提示</p>',
        relations: { notebook_title: '数学' },
      },
    ],
    has_more: false,
  }));
  legacyTool.mockReturnValue({ handler });
  const { execute } = buildStdTools(ctx);
  expect(
    (
      await execute(
        'search_learning_content',
        '{"query":"配方","types":["word"]}'
      )
    ).ok
  ).toBe(false);
  expect(
    await execute('search_learning_content', '{"query":"配方"}')
  ).toMatchObject({
    ok: true,
    data: {
      items: [{ id: 'note', type: 'note', summary: '提示', notebook: '数学' }],
    },
  });
  expect(handler).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ userId: 'owner' }),
    { query: '配方', types: ['problem', 'note'], limit: 5 }
  );
});

it('only reconciles a committed receipt for the original device and operation', async () => {
  const { disclosure } = buildStdTools(ctx);
  const op = {
    state: 'committed',
    receipt: { row: { id: 'todo', title: '复习', status: 'pending' } },
  };
  ledger
    .mockResolvedValueOnce({ ...op, credential_device_id: 'another-device' })
    .mockResolvedValueOnce({ ...op, credential_device_id: 'device' });
  expect(
    await disclosure.recoverWrite('create_todo', 'call-1')
  ).toBeUndefined();
  expect(await disclosure.recoverWrite('create_todo', 'call-1')).toMatchObject({
    ok: true,
    action: { type: 'todo_created', todo_id: 'todo' },
  });
  expect(ledger.mock.calls[0][1]).toEqual({
    tool: 'create_todo',
    requestId: voiceRequestId('device', 'turn-1', 'call-1'),
  });
  expect(write).not.toHaveBeenCalled();
});

it('enriches authorized problem hits with a bounded plain-text excerpt', async () => {
  const problemId = 'problem';
  const query = { select: vi.fn(), eq: vi.fn(), in: vi.fn() };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.in.mockResolvedValue({
    data: [
      {
        id: problemId,
        content:
          '<p>' + '无关'.repeat(100) + '配方法' + '详细'.repeat(100) + '</p>',
      },
    ],
  });
  const from = vi.fn(() => query);
  client.mockReturnValue({ from });
  const handler = vi.fn(async () => ({
    results: [
      {
        resource_id: problemId,
        resource_type: 'problem',
        title: '一元二次方程',
        summary: '',
      },
    ],
  }));
  legacyTool.mockReturnValue({ handler });
  const result = await buildStdTools(ctx).execute(
    'search_learning_content',
    '{"query":"配方法"}'
  );
  expect(query.eq).toHaveBeenCalledWith('user_id', 'owner');
  expect(query.in).toHaveBeenCalledWith('id', [problemId]);
  const [item] = (result.data as { items: Array<{ summary: string }> }).items;
  expect(item.summary).toContain('配方法');
  expect(item.summary.length).toBeLessThanOrEqual(182);
  expect(item.summary).not.toContain('<p>');
});

it('rejects an unspecified reminder clock before confirmation and respects device cancellation', async () => {
  const confirm = vi.fn(async () => 'reject');
  const { execute } = buildStdTools({
    ...ctx,
    requireConfirmation: true,
    interaction: { ask: confirm },
  });
  const title = '复习配方法';
  expect(
    await execute(
      'create_todo',
      JSON.stringify({ title, reminder: { date: 'tomorrow' } }),
      meta
    )
  ).toMatchObject({
    error: { code: 'reminder_time_required' },
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(
    await execute(
      'create_todo',
      JSON.stringify({ title, due: { date: 'tomorrow' } }),
      meta
    )
  ).toMatchObject({
    error: { code: 'user_cancelled' },
  });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(confirm.mock.calls)).not.toContain('提醒：');
  expect(write).not.toHaveBeenCalled();
});

it('provides the local date with Todo lists so the model can answer date-relative queries', () => {
  const { disclosure } = buildStdTools({
    ...ctx,
    timeContext: { ...time, now: '2026-12-02T16:01:00Z' },
  });
  expect(
    disclosure.modelResult('list_todos', {
      ok: true,
      display: '已读取待办',
      data: {
        todos: [
          {
            id: 'todo',
            title: '复习',
            due_at: '2026-12-03T12:00:00Z',
          },
        ],
      },
    })
  ).toMatchObject({
    data: {
      local_date: '2026-12-03',
      items: [{ due_local: '2026-12-03 20:00' }],
    },
  });
});
