import { describe, expect, it, vi } from 'vitest';
import {
  importWordEntriesToDeck,
  loadEsp32WordSync,
  loadWordDecks,
  updateWordEntry,
} from '@/lib/words';

const USER_ID = '22222222-2222-4222-8222-222222222222';
const SYSTEM_DECK_ID = '66666666-6666-4666-8666-666666666666';

const SYSTEM_DECK_ROW = {
  id: SYSTEM_DECK_ID,
  title: 'WQN 预设词库',
  description: '系统预设词库，当前为空',
  source: 'system',
  subject_id: null,
  subjects: null,
  language: 'en',
  target_language: 'zh-CN',
  lexicon_type: 'english_word',
  is_system: true,
  is_active: true,
  revision: 1,
  updated_at: '2026-06-08T00:00:00.000Z',
  word_entries: [{ count: 0 }],
  word_deck_ai_access: [],
};

function createAsyncQuery(result: {
  data?: unknown;
  error?: unknown;
  count?: number | null;
}) {
  const query: any = {
    select: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    gt: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    then: vi.fn((resolve, reject) =>
      Promise.resolve({
        data: result.data ?? null,
        error: result.error ?? null,
        count: result.count ?? null,
      }).then(resolve, reject)
    ),
  };
  return query;
}

describe('Word review helpers', () => {
  it('lists the empty system word deck', async () => {
    const supabase = {
      from: vi.fn((table: string) => {
        expect(table).toBe('word_decks');
        return createAsyncQuery({ data: [SYSTEM_DECK_ROW] });
      }),
    } as any;

    const decks = await loadWordDecks(supabase, USER_ID);

    expect(decks).toEqual([
      expect.objectContaining({
        id: SYSTEM_DECK_ID,
        title: 'WQN 预设词库',
        description: '系统预设词库，当前为空',
        source: 'system',
        is_system: true,
        word_count: 0,
      }),
    ]);
  });

  it('queries English and Japanese presets independently of the personal deck list', async () => {
    const query = createAsyncQuery({
      data: [
        SYSTEM_DECK_ROW,
        {
          ...SYSTEM_DECK_ROW,
          id: '77777777-7777-4777-8777-777777777777',
          title: '高中日语课标',
          language: 'ja',
          lexicon_type: 'japanese_word',
        },
      ],
    });
    const supabase = { from: vi.fn().mockReturnValue(query) } as any;

    const presets = await loadWordDecks(supabase, USER_ID, {
      presetsOnly: true,
    });

    expect(query.eq.mock.calls).toEqual([
      ['is_system', true],
      ['is_active', true],
    ]);
    expect(query.is).toHaveBeenCalledWith('archived_at', null);
    expect(query.in).toHaveBeenCalledWith('lexicon_type', [
      'english_word',
      'japanese_word',
    ]);
    expect(query.or).not.toHaveBeenCalled();
    expect(presets.map(deck => deck.lexicon_type)).toEqual([
      'english_word',
      'japanese_word',
    ]);
  });

  it('syncs the empty system word deck to ESP32 without entries', async () => {
    let deckReads = 0;
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'word_decks') {
          deckReads += 1;
          return createAsyncQuery({
            data:
              deckReads === 1 ? [SYSTEM_DECK_ROW] : [{ id: SYSTEM_DECK_ID }],
          });
        }
        if (table === 'word_entries') {
          return createAsyncQuery({ data: [] });
        }
        if (table === 'word_progress') {
          return createAsyncQuery({ data: [] });
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    } as any;

    const result = await loadEsp32WordSync(supabase, USER_ID);

    expect(result.decks).toEqual([
      expect.objectContaining({
        id: SYSTEM_DECK_ID,
        title: 'WQN 预设词库',
        source: 'system',
        is_system: true,
        deleted: false,
      }),
    ]);
    expect(result.entries).toEqual([]);
  });

  it('imports up to 4000 entries in 500-row chunks and dedupes by normalized word', async () => {
    const upsert = vi.fn((rows: unknown[]) => ({
      select: vi.fn().mockResolvedValue({
        data: rows.map((row: any, index) => ({
          id: `word-${index}`,
          deck_id: row.deck_id,
          word: row.word,
          normalized_word: row.normalized_word,
          phonetic: row.phonetic,
          meaning: row.meaning,
          example: row.example,
          example_translation: row.example_translation,
          part_of_speech: row.part_of_speech,
          tags: row.tags,
          sort_index: row.sort_index,
          revision: 1,
          updated_at: '2026-06-09T00:00:00.000Z',
        })),
        error: null,
      }),
    }));
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'word_decks') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            is: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: SYSTEM_DECK_ID },
              error: null,
            }),
          };
        }
        if (table === 'word_entries') {
          return { upsert };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    } as any;
    const entries = Array.from({ length: 4000 }, (_, index) => ({
      word: `word-${index}`,
      meaning: `meaning-${index}`,
    }));
    entries[3999] = { word: 'WORD-1', meaning: 'updated meaning' };

    const result = await importWordEntriesToDeck(
      supabase,
      USER_ID,
      SYSTEM_DECK_ID,
      entries
    );

    expect(result.imported_count).toBe(3999);
    expect(upsert).toHaveBeenCalledTimes(8);
    const firstChunk = upsert.mock.calls[0]?.[0] as any[];
    expect(firstChunk[1]).toMatchObject({
      normalized_word: 'word-1',
      meaning: 'updated meaning',
    });
  });

  it('rejects imports above 4000 entries', async () => {
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'word_decks') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            is: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: SYSTEM_DECK_ID },
              error: null,
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    } as any;

    await expect(
      importWordEntriesToDeck(
        supabase,
        USER_ID,
        SYSTEM_DECK_ID,
        Array.from({ length: 4001 }, (_, index) => ({
          word: `word-${index}`,
          meaning: `meaning-${index}`,
        }))
      )
    ).rejects.toMatchObject({
      code: 'invalid_request',
      status: 413,
    });
  });

  it('reports revision_conflict when an expected revision CAS misses', async () => {
    let entryReads = 0;
    const revisionEq = vi.fn().mockReturnThis();
    const supabase = {
      from: vi.fn((table: string) => {
        if (table === 'word_decks') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            is: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: SYSTEM_DECK_ID },
              error: null,
            }),
          };
        }
        if (table === 'word_entries') {
          entryReads += 1;
          if (entryReads === 1) {
            return {
              select: vi.fn().mockReturnThis(),
              eq: vi.fn().mockReturnThis(),
              maybeSingle: vi.fn().mockResolvedValue({
                data: { id: 'word-id', deck_id: SYSTEM_DECK_ID },
                error: null,
              }),
            };
          }
          return {
            update: vi.fn().mockReturnThis(),
            eq: revisionEq,
            select: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: null,
              error: null,
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    } as any;

    await expect(
      updateWordEntry(supabase, USER_ID, 'word-id', {
        expected_revision: 7,
        meaning: 'changed',
      })
    ).rejects.toMatchObject({
      code: 'revision_conflict',
      status: 409,
    });
    expect(revisionEq).toHaveBeenCalledWith('revision', 7);
  });
});
