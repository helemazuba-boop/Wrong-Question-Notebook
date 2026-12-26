#!/usr/bin/env python3
"""Print a local validation seed for the verified WQN-JA-HS-2020 archive."""
import argparse
import hashlib
import json
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5
from zipfile import ZipFile

PACK_SHA256 = '85419d2f3f65e31cd894e95df3697552c43dd2dd7bd0823815d799f2ff90ca0c'
PRESET_ID = uuid5(NAMESPACE_URL, 'urn:wqn:word-decks:ja-hs-2020')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pack', type=Path, help='WQN-JA-HS-2020.zip')
    args = parser.parse_args()
    if hashlib.sha256(args.pack.read_bytes()).hexdigest() != PACK_SHA256:
        parser.error('Expected the verified WQN-JA-HS-2020 archive')
    with ZipFile(args.pack) as archive:
        entries = json.loads(archive.read('WQN-JA-HS-2020/wqn_import_all.json'))['entries']
    for entry in entries:
        entry['normalized_word'] = entry['word'].strip().lower()
        entry['id'] = str(uuid5(PRESET_ID, entry['normalized_word']))
    payload = json.dumps(entries, ensure_ascii=False, separators=(',', ':'))

    print(f"""begin;
insert into public.word_decks (
  id, title, description, source, language, target_language, lexicon_type, is_system, metadata
) values (
  '{PRESET_ID}', '高中日语课标词库', '2020 年修订课标附录 4。中文释义为待审核草稿。',
  'system', 'ja', 'zh-CN', 'japanese_word', true,
  '{{"source":"MOE-high-school-Japanese-2017-rev2020-appendix4","meaning_status":"AI_draft_unreviewed"}}'
) on conflict (id) do nothing;

insert into public.word_entries (
  id, deck_id, word, normalized_word, phonetic, meaning, example, example_translation,
  part_of_speech, tags, sort_index, metadata
)
select
  item.id, deck.id, item.word, item.normalized_word, item.phonetic, item.meaning, item.example,
  item.example_translation, item.part_of_speech, item.tags, item.sort_index, item.metadata
from jsonb_to_recordset($wqn_ja_data${payload}$wqn_ja_data$::jsonb) as item(
  id uuid, word text, normalized_word text, phonetic text, meaning text, example text,
  example_translation text, part_of_speech text, tags text[], sort_index integer, metadata jsonb
)
join public.word_decks deck on deck.id = '{PRESET_ID}' and deck.is_system
  and deck.language = 'ja' and deck.lexicon_type = 'japanese_word'
on conflict (deck_id, normalized_word) do nothing;
commit;""")


if __name__ == '__main__':
    main()
