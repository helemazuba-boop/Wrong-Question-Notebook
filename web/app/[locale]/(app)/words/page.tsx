import { getTranslations as getFeatureTranslations } from 'next-intl/server';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/supabase/requireUser';
import { createServiceClient } from '@/lib/supabase-utils';
import { loadWordDecks } from '@/lib/words';
import {
  loadResumableWebWordStudySessions,
  loadWordDeckStudySummaries,
} from '@/lib/word-study-web';
import WordsPageClient from './words-page-client';

export async function generateMetadata(): Promise<Metadata> {
  const tFeature = await getFeatureTranslations('Words');

  return { title: tFeature('vocabularyStudy') };
}

export default async function WordsPage() {
  const { user, supabase } = await requireUser();
  if (!user) redirect('/auth/login?redirect=/words');

  const [decks, presets] = await Promise.all([
    loadWordDecks(supabase, user.id, { includeSystem: true, limit: 100 }),
    loadWordDecks(supabase, user.id, { presetsOnly: true }),
  ]);
  const service = createServiceClient();
  const [summaries, sessions] = await Promise.all([
    loadWordDeckStudySummaries(
      service,
      user.id,
      decks.map(deck => deck.id)
    ),
    loadResumableWebWordStudySessions(service, user.id),
  ]);

  return (
    <WordsPageClient
      initialDecks={decks}
      presetDecks={presets}
      initialSummaries={summaries}
      initialSessions={sessions}
    />
  );
}
