import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { getProfileId } from "@/lib/profile";

export const dynamic = "force-dynamic";

// TEMP debug endpoint: export every word with its per-direction progress so
// duplicates/accuracy can be audited offline. Remove after use.

type WordRow = { id: string; spanish: string; english: string };
type CardRow = {
  word_id: string;
  direction: string;
  interval_days: number;
  repetitions: number;
  mastered: boolean;
  last_reviewed_at: string | null;
};

const PAGE = 1000;

export async function GET() {
  const profileId = getProfileId();
  if (!profileId) {
    return NextResponse.json({ error: "No profile selected" }, { status: 401 });
  }

  try {
    const words: WordRow[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("words")
        .select("id, spanish, english")
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      const batch = (data ?? []) as WordRow[];
      words.push(...batch);
      if (batch.length < PAGE) break;
    }

    const cards: CardRow[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from("card_progress")
        .select("word_id, direction, interval_days, repetitions, mastered, last_reviewed_at")
        .eq("profile_id", profileId)
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      const batch = (data ?? []) as CardRow[];
      cards.push(...batch);
      if (batch.length < PAGE) break;
    }

    const byWord = new Map<string, CardRow[]>();
    for (const c of cards) {
      const list = byWord.get(c.word_id) ?? [];
      list.push(c);
      byWord.set(c.word_id, list);
    }

    const rows = words.map((w) => {
      const cs = byWord.get(w.id) ?? [];
      const reps = cs.reduce((s, c) => s + (c.repetitions ?? 0), 0);
      const maxInterval = cs.reduce((m, c) => Math.max(m, c.interval_days ?? 0), 0);
      const masteredCount = cs.filter((c) => c.mastered).length;
      const lastReviewed =
        cs
          .map((c) => c.last_reviewed_at)
          .filter((t): t is string => Boolean(t))
          .sort()
          .slice(-1)[0] ?? null;
      return {
        id: w.id,
        spanish: w.spanish,
        english: w.english,
        reps,
        maxInterval,
        masteredCount,
        cards: cs.length,
        lastReviewed,
      };
    });

    return NextResponse.json({ total: rows.length, rows });
  } catch (e) {
    const message = e instanceof Error ? e.message : "export failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
