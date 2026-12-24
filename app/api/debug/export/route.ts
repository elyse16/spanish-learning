import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { getProfileId } from "@/lib/profile";

export const dynamic = "force-dynamic";

// TEMP debug endpoint: export every word with its per-direction progress so
// duplicates/accuracy can be audited offline. Remove after use.
export async function GET() {
  const profileId = getProfileId();
  if (!profileId) {
    return NextResponse.json({ error: "No profile selected" }, { status: 401 });
  }

  const PAGE = 1000;
  async function selectAll<T>(table: string, cols: string, filter?: (q: any) => any): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = supabase.from(table).select(cols).range(from, from + PAGE - 1);
      if (filter) q = filter(q);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const batch = (data ?? []) as T[];
      out.push(...batch);
      if (batch.length < PAGE) break;
    }
    return out;
  }

  try {
    const words = await selectAll<{ id: string; spanish: string; english: string }>(
      "words",
      "id, spanish, english"
    );
    const cards = await selectAll<{
      word_id: string;
      direction: string;
      interval_days: number;
      repetitions: number;
      mastered: boolean;
      last_reviewed_at: string | null;
    }>("card_progress", "word_id, direction, interval_days, repetitions, mastered, last_reviewed_at", (q) =>
      q.eq("profile_id", profileId)
    );

    const byWord = new Map<string, typeof cards>();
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
      const lastReviewed = cs
        .map((c) => c.last_reviewed_at)
        .filter(Boolean)
        .sort()
        .slice(-1)[0] ?? null;
      return {
        id: w.id,
        spanish: w.spanish,
        english: w.english,
        reps,
        maxInterval,
        masteredCount, // 0,1,2 (both directions)
        cards: cs.length,
        lastReviewed,
      };
    });

    return NextResponse.json({ total: rows.length, rows });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
