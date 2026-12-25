import { createHash } from 'crypto';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { WordToolError } from '../words';
import {
  WORD_PACK_MAGIC,
  WORD_PACK_MAX_LINE_BYTES,
  buildDeterministicWordPackBytes,
  getDownloadableWordPack,
  loadWordStudyManifest,
} from '../word-packs';

const deck = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Stable words',
  description: null,
  source: 'manual',
  language: 'en',
  target_language: 'zh-CN',
  subject_id: null,
  lexicon_type: 'english_word',
  is_system: false,
  revision: 7,
  created_at: '2026-07-20T00:00:00.000Z',
  updated_at: '2026-07-20T12:00:00.000Z',
};

const entry = {
  id: '22222222-2222-4222-8222-222222222222',
  deck_id: deck.id,
  word: 'baseline',
  normalized_word: 'baseline',
  phonetic: '/ˈbeɪslaɪn/',
  meaning: '基线',
  example: 'The behavior has a stable baseline.',
  example_translation: '这一行为有稳定的基线。',
  part_of_speech: 'noun',
  tags: ['architecture'],
  sort_index: 3,
  revision: 2,
  updated_at: '2026-07-20T12:00:00.000Z',
};

describe('word pack v2', () => {
  it('emits byte-identical content for the same content revision', () => {
    const first = buildDeterministicWordPackBytes(deck, [entry]);
    const second = buildDeterministicWordPackBytes(
      { ...deck, updated_at: '2099-01-01T00:00:00.000Z' },
      [{ ...entry, updated_at: '2099-01-01T00:00:00.000Z' }]
    );

    expect(second.equals(first)).toBe(true);
    expect(createHash('sha256').update(first).digest('hex')).toBe(
      createHash('sha256').update(second).digest('hex')
    );
    expect(first.toString('utf8').split('\n')[0]).toBe(WORD_PACK_MAGIC);
    expect(first.toString('utf8')).not.toContain('generated_at');
    expect(first.toString('utf8')).not.toContain('updated_at');
  });

  it('rejects a JSONL record beyond the device line bound', () => {
    expect(() =>
      buildDeterministicWordPackBytes(deck, [
        { ...entry, meaning: 'x'.repeat(WORD_PACK_MAX_LINE_BYTES) },
      ])
    ).toThrowError(WordToolError);
  });

  it('preserves Japanese provenance and readings in the device pack', () => {
    const bytes = buildDeterministicWordPackBytes(
      { ...deck, language: 'ja', lexicon_type: 'japanese_word' },
      [
        {
          ...entry,
          word: '紅葉',
          normalized_word: '紅葉',
          phonetic: 'こうよう・もみじ',
        },
      ]
    );
    const [, header, row] = bytes.toString('utf8').split('\n');
    expect(JSON.parse(header)).toMatchObject({
      language: 'ja',
      lexicon_type: 'japanese_word',
    });
    expect(JSON.parse(row)).toMatchObject({
      word: '紅葉',
      phonetic: 'こうよう・もみじ',
    });
  });

  it('filters the Japanese manifest before pagination and carries a scoped tombstone', async () => {
    const query = {
      select: vi.fn().mockReturnThis(),
      gt: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      then(resolve: (value: unknown) => void) {
        resolve({
          data: [
            {
              sequence: 19,
              deck_id: deck.id,
              entity_kind: 'deck',
              operation: 'delete',
              payload: {
                lexicon_type: 'japanese_word',
                title: '高中日语课标词库',
              },
            },
          ],
          error: null,
        });
      },
    };
    const lookup = {
      ...query,
      then(resolve: (value: unknown) => void) {
        resolve({ data: [], error: null });
      },
    };
    const supabase = {
      from: (table: string) => (table === 'word_change_log' ? query : lookup),
    } as unknown as SupabaseClient;
    const result = await loadWordStudyManifest(
      supabase,
      'user',
      'https://wqn.test',
      0,
      100,
      'ja'
    );
    expect(query.eq).toHaveBeenCalledWith(
      'payload->>lexicon_type',
      'japanese_word'
    );
    expect(result).toMatchObject({
      word_language: 'ja',
      cursor: '19',
      decks: [{ deck_id: deck.id, deleted: true, pack: null }],
    });
  });

  it('rejects an English pack download for the Japanese edition before touching storage', async () => {
    const download = vi.fn();
    const supabase = {
      from: (table: string) => {
        const result =
          table === 'word_packs'
            ? { deck_id: deck.id }
            : { ...deck, is_system: true, is_active: true, archived_at: null };
        const chain = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: () => Promise.resolve({ data: result, error: null }),
        };
        return chain;
      },
      storage: { from: () => ({ download }) },
    } as unknown as SupabaseClient;
    await expect(
      getDownloadableWordPack(supabase, 'user', 'pack', 'ja')
    ).rejects.toMatchObject({ code: 'pack_not_found' });
    expect(download).not.toHaveBeenCalled();
  });
});
