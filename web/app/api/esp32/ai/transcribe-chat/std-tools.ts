import 'server-only';
import { z } from 'zod';
import { getAppOrigin } from '@/lib/app-origin';
import { loadOperation, type JsonObject } from '@/lib/mcp/v2-operations';
import { problemText, readV2 } from '@/lib/mcp/v2-readers';
import { findMcpTool, type McpToolContext } from '@/lib/mcp/tool-registry';
import { listAuthorizedNotebooks } from '@/lib/notebooks';
import { createServiceClient } from '@/lib/supabase-utils';
import {
  stdVoiceSchemas,
  type StdDisclosureOptions,
} from '@/lib/ai-tools/std-disclosure';
import {
  localParts,
  type VoiceTimeContext,
} from '@/lib/ai-tools/voice-context';
import { voiceRequestId, voiceWriteResult } from '@/lib/ai-tools/voice-write';
import type { ToolExecutor } from '@/lib/sse-pipeline-chat';
import { buildAiToolExecutor, type V2ToolContext } from './v2-tools';

type ToolResult = Awaited<ReturnType<ToolExecutor>>;
const uuid = z.uuid();
const MAX_CANDIDATES = 8;

function unavailable(
  code: string,
  message: string,
  data?: unknown
): ToolResult {
  return { ok: false, display: message, error: { code, message }, data };
}

function problemSummary(problem: JsonObject) {
  return {
    id: problem.id,
    title: problem.title,
    status: problem.status,
    subject_id: problem.subject_id,
    subject_name: problem.subject_name,
  };
}

function modelProblem(problem: JsonObject) {
  return {
    ...problemSummary(problem),
    content_text: problem.content_text,
    solution_text: problem.solution_text,
    initial_idea: problem.initial_idea,
    exam_source: problem.exam_source,
    evidence: problem.evidence,
    structure_complete: problem.structure_complete,
    image_completion_required: problem.image_completion_required,
    problem_image_count: problem.problem_images?.length ?? 0,
    solution_image_count: problem.solution_images?.length ?? 0,
    extraction_warnings: problem.extraction_warnings,
    parts: (problem.parts ?? []).map((part: JsonObject) => ({
      index: part.index,
      type: part.type,
      label: part.label,
      full_marks: part.full_marks,
      content_text: part.content_text,
      correct_answer:
        part.correct_answer ||
        part.answer_config?.correct_choice_id ||
        part.answer_config?.correct_choice_ids ||
        part.answer_config?.acceptable_answers ||
        part.answer_config?.numeric_config?.correct_value,
      answer_unit: part.answer_config?.numeric_config?.unit,
      mcq_choices: part.mcq_choices ?? part.answer_config?.choices ?? null,
    })),
    web_url: problem.web_url,
  };
}

async function readAtPosition(
  ctx: McpToolContext,
  {
    problem_set,
    subject,
    position,
  }: z.infer<typeof stdVoiceSchemas.read_problem_at_position>
): Promise<ToolResult> {
  const query = ctx.supabase
    .from('problem_sets')
    .select(subject ? 'id,name,subjects!inner(name)' : 'id,name,subjects(name)')
    .eq('user_id', ctx.userId);
  if (subject) query.eq('subjects.name', subject);
  if (uuid.safeParse(problem_set).success) query.eq('id', problem_set);
  else query.eq('name', problem_set);
  const { data: sets, error } = await query
    .order('id')
    .limit(MAX_CANDIDATES + 1);
  if (error) return unavailable('database_error', '错题本暂时无法读取。');
  if (!sets?.length)
    return unavailable(
      'problem_set_not_found',
      '找不到这个错题本，请核对名称和科目。'
    );
  if (sets.length > 1) {
    return unavailable('ambiguous_problem_set', '有多个同名错题本，请选择。', {
      candidates: sets.slice(0, MAX_CANDIDATES).map(set => ({
        id: set.id,
        title: set.name,
        subject_name: set.subjects?.name,
      })),
      has_more: sets.length > MAX_CANDIDATES,
    });
  }
  const [set] = sets;
  const page = (await readV2(ctx, 'list_problem_set_problems', {
    problem_set_id: set.id,
    cursor: String(position - 1),
    limit: 1,
  })) as JsonObject;
  const problemId = page.items?.[0]?.id;
  if (!problemId)
    return unavailable(
      'problem_position_out_of_range',
      '错题本里没有这个序号的题目。',
      { total: page.total }
    );
  const detail = (await readV2(ctx, 'get_problem_detail', {
    problem_id: problemId,
  })) as JsonObject;
  return {
    ok: true,
    display: '已读取错题',
    data: {
      position,
      problem_set: set.name,
      problem: modelProblem(detail.item),
    },
  };
}

function localTimestamp(
  value: string | null | undefined,
  time: VoiceTimeContext
) {
  if (!value || time.timezone_available === false) return;
  const { year, month, day, hour, minute } = localParts(
    new Date(value),
    time.timezone
  );
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}`;
}

export function stdModelResult(
  name: string,
  result: ToolResult,
  time: VoiceTimeContext
): ToolResult {
  if (!result.ok || name === 'ask_question') return result;
  const data = result.data as JsonObject | undefined;
  if (!data) return result;
  const page = (items: unknown) => ({
    items,
    next_cursor: data.next_cursor,
    has_more: data.has_more,
    total: data.total,
  });

  switch (name) {
    case 'get_problem_detail':
      return {
        ok: true,
        display: result.display,
        data: { problem: modelProblem(data.problem) },
      };
    case 'list_problem_sets':
      return {
        ok: true,
        display: result.display,
        data: page(
          data.problem_sets.map((set: JsonObject) => ({
            id: set.id,
            title: set.title,
            subject_name: set.subject_name,
            problem_count: set.problem_count,
            is_smart: set.is_smart,
          }))
        ),
      };
    case 'list_problem_set_problems':
    case 'search_user_problems':
      return {
        ok: true,
        display: result.display,
        data: page(data.problems.map(problemSummary)),
      };
    case 'list_todos':
      return {
        ok: true,
        display: result.display,
        data: {
          local_date: localTimestamp(time.now, time)?.slice(0, 10),
          ...page(
            data.todos.map((todo: JsonObject) => ({
              id: todo.id,
              title: todo.title,
              status: todo.status,
              priority: todo.priority,
              description: todo.description,
              due_at: todo.due_at,
              reminder_at: todo.reminder_at,
              due_local: localTimestamp(todo.due_at, time),
              reminder_local: localTimestamp(todo.reminder_at, time),
            }))
          ),
        },
      };
    case 'create_notebook_note':
      return {
        ok: true,
        display: result.display,
        data: {
          execution_state: 'committed',
          note_id: data.note.id,
          title: data.note.title,
        },
      };
    case 'create_todo':
    case 'update_todo_status':
      return {
        ok: true,
        display: result.display,
        data: {
          execution_state: 'committed',
          todo_id: data.todo.id,
          title: data.todo.title,
          todo_status: data.todo.status,
          due_at: data.todo.due_at,
          reminder_at: data.todo.reminder_at,
          due_local: localTimestamp(data.todo.due_at, time),
          reminder_local: localTimestamp(data.todo.reminder_at, time),
        },
      };
    default:
      return result;
  }
}

export function buildStdTools(
  ctx: V2ToolContext & {
    deviceId: string;
    requestId: string;
    timeContext: VoiceTimeContext;
  }
) {
  const business = buildAiToolExecutor(ctx);
  const toolContext = (signal?: AbortSignal): McpToolContext => ({
    userId: ctx.userId,
    deviceId: ctx.deviceId,
    conversationId: ctx.conversationId,
    origin: getAppOrigin(),
    supabase: createServiceClient({ signal }),
  });

  async function writableNotebooks(signal?: AbortSignal) {
    const { notebooks } = await listAuthorizedNotebooks(toolContext(signal));
    return notebooks
      .filter(n => n.permissions.can_create)
      .map(n => ({
        id: n.id,
        title: n.title,
        subject_name: n.subject_name,
      }));
  }

  const disclosure: StdDisclosureOptions = {
    time: ctx.timeContext,
    modelResult: (name, result) =>
      stdModelResult(name, result, ctx.timeContext),
    async notebookTargets(signal) {
      const rows = await writableNotebooks(signal);
      return {
        items: rows.slice(0, MAX_CANDIDATES),
        has_more: rows.length > MAX_CANDIDATES,
      };
    },
    async recoverWrite(name, callId, signal) {
      const op = await loadOperation(toolContext(signal), {
        tool: name,
        requestId: voiceRequestId(ctx.deviceId, ctx.requestId, callId),
      });
      if (
        op?.credential_device_id !== ctx.deviceId ||
        op.state !== 'committed' ||
        !op.receipt?.row
      )
        return;
      const data = voiceWriteResult(name, op.receipt.row);
      return { ok: true, display: '已核对写入回执', data, action: data.action };
    },
  };

  const execute: ToolExecutor = async (name, rawArgs, meta) => {
    try {
      if (!Object.hasOwn(stdVoiceSchemas, name))
        return business(name, rawArgs, meta);
      let input: unknown;
      try {
        input = JSON.parse(rawArgs);
      } catch {
        return unavailable('invalid_arguments', '工具参数必须是 JSON 对象。');
      }
      if (name === 'create_notebook_note') {
        const { notebook, ...args } =
          stdVoiceSchemas.create_notebook_note.parse(input);
        const notebooks = await writableNotebooks(meta?.signal);
        const candidates = notebook
          ? notebooks.filter(
              row => row.id === notebook || row.title === notebook
            )
          : notebooks;
        if (candidates.length !== 1) {
          return unavailable(
            notebooks.length
              ? 'notebook_target_required'
              : 'notebook_permission_denied',
            notebooks.length
              ? '请从已授权的笔记本中确认目标。'
              : '请先在 WQN 授权新增笔记。',
            {
              candidates: (candidates.length ? candidates : notebooks).slice(
                0,
                MAX_CANDIDATES
              ),
            }
          );
        }
        return business(
          name,
          JSON.stringify({ ...args, notebook_id: candidates[0].id }),
          meta
        );
      }
      const reader = toolContext(meta?.signal);
      if (name === 'read_problem_at_position') {
        return await readAtPosition(
          reader,
          stdVoiceSchemas.read_problem_at_position.parse(input)
        );
      }
      const args = stdVoiceSchemas.search_learning_content.parse(input);
      const result = (await findMcpTool('search_learning_content')!.handler(
        reader,
        {
          ...args,
          types: args.types ?? ['problem', 'note'],
          limit: args.limit ?? 5,
        }
      )) as JsonObject;
      const rows: JsonObject[] = result.results;
      const problemIds = rows
        .filter(item => item.resource_type === 'problem')
        .map(item => item.resource_id);
      const excerpts = new Map<string, string>();
      if (problemIds.length) {
        const { data } = await reader.supabase
          .from('problems')
          .select('id,content')
          .eq('user_id', reader.userId)
          .in('id', problemIds);
        for (const problem of data ?? []) {
          const plain = problemText(problem.content ?? '');
          const matchAt = plain
            .toLocaleLowerCase()
            .indexOf(args.query.toLocaleLowerCase());
          const start = Math.max(0, matchAt - 50);
          const snippet = plain.slice(start, start + 180);
          if (snippet)
            excerpts.set(
              problem.id,
              (start > 0 ? '…' : '') +
                snippet +
                (start + snippet.length < plain.length ? '…' : '')
            );
        }
      }
      return {
        ok: true,
        display: '已搜索学习资料',
        data: {
          items: rows.map(item => ({
            id: item.resource_id,
            type: item.resource_type,
            title: item.title,
            summary: item.summary
              ? problemText(item.summary)
              : excerpts.get(item.resource_id),
            notebook: item.relations?.notebook_title,
            subject_id: item.subject_id,
          })),
          has_more: result.has_more,
        },
      };
    } catch (error) {
      if (meta?.signal?.aborted) throw error;
      if (error instanceof z.ZodError)
        return unavailable('invalid_arguments', '请按工具参数说明修正输入。');
      return unavailable(
        'tool_execution_failed',
        'WQN 资料暂时无法读取，请稍后重试。'
      );
    }
  };

  return { execute, disclosure };
}
