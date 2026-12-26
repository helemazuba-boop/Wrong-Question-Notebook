import 'server-only';
import type { McpToolContext } from '@/lib/mcp/tool-registry';
import { listAuthorizedNotebooks } from '@/lib/notebooks';
import {
  validTimezone,
  type VoiceContext,
  type VoiceTimeContext,
} from './voice-context';
type VoiceContextOwner = Pick<McpToolContext, 'supabase' | 'userId'>;

export async function loadVoiceTimeContext(
  ctx: VoiceContextOwner,
  now = new Date().toISOString()
): Promise<VoiceTimeContext> {
  const profile = await Promise.resolve()
    .then(() =>
      ctx.supabase
        .from('user_profiles')
        .select('timezone,is_active')
        .eq('id', ctx.userId)
        .maybeSingle()
    )
    .catch(() => null);
  if (profile?.data?.is_active === false) throw new Error('Account disabled');
  return {
    now,
    timezone_available: Boolean(profile && !profile.error && profile.data),
    timezone: validTimezone(profile?.data?.timezone),
  };
}

export async function loadVoiceContext(
  ctx: VoiceContextOwner,
  now = new Date().toISOString()
): Promise<VoiceContext> {
  const [time, notebooks] = await Promise.all([
    loadVoiceTimeContext(ctx, now),
    Promise.resolve()
      .then(() => listAuthorizedNotebooks(ctx))
      .catch(() => null),
  ]);
  const rows = notebooks?.notebooks.filter(n => n.permissions.can_create) ?? [];
  return {
    ...time,
    notebooks: rows
      .slice(0, 50)
      .map(n => ({ id: n.id, title: n.title, subject_name: n.subject_name })),
    notebooks_available: notebooks !== null,
    notebooks_truncated: rows.length > 50,
  };
}
