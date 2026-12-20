import { z } from 'zod';
import { visualSchema, type VisualTurn } from '../ai-visual';
import type { ToolExecutor } from '../sse-pipeline-chat';
import { VOICE_CONVERSATION_CACHE_TTL_MS } from '../esp32-ai-conversation-store';
import { findCatalogTool } from '../mcp/tool-catalog';
import { STD_AI_TOOLS, type VoiceToolDefinition } from './voice-tools';
import { type VoiceTimeContext } from './voice-context';

type ToolResult = Awaited<ReturnType<ToolExecutor>>;

const abilities = {
  ask_drawing_ability: {
    description: '绘制教学插图、公式或完整图文讲义。',
    guidance:
      '使用静态 SVG 或 HTML 片段。正文最大 384×256 px，整页用 384×256。黑白绘制，正文文字宜 16px。HTML 使用行内样式，支持 flex、grid、段落和表格。禁止脚本、外部资源和字体引用。先画图，再在对应段落之间独立一行引用返回的 fig_N。除非需要图示，直接用文字回答。',
    tools: ['render_visual'],
  },
  ask_problem_ability: {
    description: '获取按本浏览、查找和读取错题的工具。',
    guidance:
      '按某本的第几题找题时用该本的顺序。区分记录里的参考答案和自己的推导。图中有必要条件时，请用户补充。',
    tools: [
      'read_problem_at_position',
      'list_problem_sets',
      'list_problem_set_problems',
      'search_user_problems',
      'get_problem_detail',
    ],
  },
  ask_notebook_ability: {
    description: '获取在已授权笔记本中新增笔记的工具。',
    guidance: '按本名或科目确定目标。要求原样保存时保留措辞、公式和换行。',
    tools: ['create_notebook_note'],
  },
  ask_todo_ability: {
    description: '获取查询、创建和更新个人待办的工具。',
    guidance:
      '更新状态前辨明原条目。明天做只安排截止日期。明确要求提醒才设置提醒，按日期提醒缺钟点时先问几点。相对时间交给服务端换算。',
    tools: ['list_todos', 'create_todo', 'update_todo_status'],
  },
  ask_research_ability: {
    description: '获取 WQN 站内检索工具，按关键词查本人错题和授权笔记。',
    guidance:
      '按学习主题检索，只根据实际命中回答。区分原文和自己的归纳。未命中时说明查了什么。',
    tools: ['search_learning_content'],
  },
} as const;

type Ability = keyof typeof abilities;
const abilityNames = Object.keys(abilities) as Ability[];

export const stdVoiceSchemas = {
  read_problem_at_position: z.strictObject({
    problem_set: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .describe('错题本的精确名称或已知 ID'),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe('可选的精确科目名称'),
    position: z
      .number()
      .int()
      .min(1)
      .max(10001)
      .describe('以 1 开始的题目顺序'),
  }),
  search_learning_content: z.strictObject({
    query: z.string().trim().min(1).max(200).describe('搜索关键词'),
    types: z
      .array(z.enum(['problem', 'note']))
      .min(1)
      .max(2)
      .optional(),
    limit: z.number().int().min(1).max(5).optional(),
  }),
  create_notebook_note: z.strictObject({
    notebook: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('已知笔记本名称或 ID，唯一授权目标时可省略'),
    title: z.string().trim().min(1).max(120),
    content: z.string().min(1).max(4000).describe('纯文本，保留换行'),
    linked_problem_id: z.uuid().optional(),
  }),
};

const discoverySchemas = {
  ask_drawing_ability: z.strictObject({}),
  ask_problem_ability: z.strictObject({}),
  ask_notebook_ability: z.strictObject({}),
  ask_todo_ability: z.strictObject({}),
  ask_research_ability: z.strictObject({
    sources: z.array(z.literal('wqn')).length(1),
  }),
};

function fromSchema(
  name: string,
  description: string,
  schema: z.ZodType
): VoiceToolDefinition {
  const { $schema, ...parameters } = z.toJSONSchema(schema, { io: 'output' });
  void $schema;
  return { type: 'function', function: { name, description, parameters } };
}

const entryDefinitions = abilityNames.map(name =>
  fromSchema(name, abilities[name].description, discoverySchemas[name])
);
const businessTools = new Map(
  STD_AI_TOOLS.map(tool => [tool.function.name, tool])
);
for (const tool of [
  fromSchema(
    'render_visual',
    '绘制插图或整页。窄图可选择左右位置，将紧随引用行的普通段落与图并排。',
    visualSchema
  ),
  fromSchema(
    'read_problem_at_position',
    '按指定错题本和真实题序直接读取完整题面。问“某本第几题”时优先用它。',
    stdVoiceSchemas.read_problem_at_position
  ),
  fromSchema(
    'search_learning_content',
    '搜索本人错题和可读取的笔记，返回标题、来源与短摘要。',
    stdVoiceSchemas.search_learning_content
  ),
  fromSchema(
    'create_notebook_note',
    '在已授权的空白笔记本新增笔记，用户将在设备上确认。',
    stdVoiceSchemas.create_notebook_note
  ),
])
  businessTools.set(tool.function.name, tool);

const createTodo = businessTools.get('create_todo')!;
businessTools.set('create_todo', {
  ...createTodo,
  function: {
    ...createTodo.function,
    description: abilities.ask_todo_ability.guidance,
  },
});

const abilityByTool = new Map<string, Ability>();
for (const ability of abilityNames)
  for (const name of abilities[ability].tools) abilityByTool.set(name, ability);

export function isStdWrite(name: string): boolean {
  return (
    abilityByTool.has(name) &&
    findCatalogTool(name)?.annotations?.readOnlyHint === false
  );
}

export interface StdDisclosureOptions {
  visual?: VisualTurn;
  time: VoiceTimeContext;
  modelResult(name: string, result: ToolResult): ToolResult;
  notebookTargets(signal?: AbortSignal): Promise<unknown>;
  recoverWrite(
    name: string,
    callId: string,
    signal?: AbortSignal
  ): Promise<ToolResult | undefined>;
}

export function stdClockFact(
  transcript: string,
  time: VoiceTimeContext
): string | undefined {
  if (
    !/(?:现在|今天|当地)(?:的|是)?[\s，,]*(?:几点|什么时间|几月几号|几号|星期几|周几|什么日期)|(?:明天|后天|昨天|前天)(?:是)?(?:几号|星期几|周几)|(?:当前|当地)(?:时间|日期)|\b(?:what time is it|what day is it|what(?:'s| is) today'?s date)\b/i.test(
      transcript
    )
  )
    return;
  if (time.timezone_available === false)
    return '本轮服务端事实：用户当地时区暂不可用。';
  const date = new Intl.DateTimeFormat('zh-CN', {
    timeZone: time.timezone,
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(new Date(time.now));
  return `本轮服务端事实：用户当地时间 ${date}（${time.timezone}）。`;
}

const CATALOG_VERSION = 1;
const MAX_WARM_CONVERSATIONS = 512;

interface WarmEntry {
  groups: Set<Ability>;
  expires: number;
}

const warm = new Map<string, WarmEntry>();

export function createStdDisclosure(
  owner: { userId: string; deviceId: string; conversationId: string },
  interactive: boolean,
  options: StdDisclosureOptions
) {
  const key = JSON.stringify([
    CATALOG_VERSION,
    owner.userId,
    owner.deviceId,
    owner.conversationId,
    interactive,
    Boolean(options.visual),
  ]);
  const previous = warm.get(key);
  const now = Date.now();
  const loaded = new Set(
    previous && previous.expires > now ? previous.groups : []
  );
  const used = new Set<Ability>();
  const entry = {
    groups: new Set<Ability>(),
    expires: now + VOICE_CONVERSATION_CACHE_TTL_MS,
  };

  // A later admitted turn owns the cache, even if this turn settles after it.
  warm.delete(key);
  warm.set(key, entry);
  if (warm.size > MAX_WARM_CONVERSATIONS)
    warm.delete(warm.keys().next().value!);

  const entries = entryDefinitions
    .filter(
      tool => options.visual || tool.function.name !== 'ask_drawing_ability'
    )
    .filter(
      tool => interactive || tool.function.name !== 'ask_notebook_ability'
    )
    .map(tool =>
      !interactive && tool.function.name === 'ask_todo_ability'
        ? {
            ...tool,
            function: { ...tool.function, description: '获取查询待办的工具。' },
          }
        : tool
    );
  return {
    snapshot(writesAllowed: boolean) {
      const tools = interactive
        ? [businessTools.get('ask_question')!, ...entries]
        : [...entries];
      for (const group of abilityNames) {
        if (!loaded.has(group)) continue;
        for (const name of abilities[group].tools)
          if ((interactive && writesAllowed) || !isStdWrite(name))
            tools.push(businessTools.get(name)!);
      }
      return tools;
    },
    isDiscovery(name: string): name is Ability {
      return Object.hasOwn(abilities, name);
    },
    async discover(
      name: Ability,
      rawArgs: string,
      signal?: AbortSignal
    ): Promise<ToolResult> {
      try {
        discoverySchemas[name].parse(JSON.parse(rawArgs));
      } catch {
        return {
          ok: false,
          display: '能力请求参数有误',
          error: {
            code: 'invalid_arguments',
            message: '请按能力入口的参数格式调用。',
          },
        };
      }
      if (name === 'ask_drawing_ability' && !options.visual)
        return { ok: false, display: '当前设备不支持绘图' };
      if (loaded.has(name))
        return { ok: true, display: '已提供该能力，请直接使用工具。' };
      loaded.add(name);
      const data: Record<string, unknown> = {
        guidance: abilities[name].guidance,
      };
      if (name === 'ask_notebook_ability') {
        try {
          data.targets = await options.notebookTargets(signal);
        } catch {
          data.targets_unavailable = true;
        }
      }
      return { ok: true, display: '已提供能力', data };
    },
    markUsed(name: string) {
      const group = abilityByTool.get(name);
      if (group) used.add(group);
    },
    finish() {
      if (warm.get(key) !== entry) return;
      if (used.size === 0) warm.delete(key);
      else {
        entry.groups = used;
        entry.expires = Date.now() + VOICE_CONVERSATION_CACHE_TTL_MS;
      }
    },
  };
}
