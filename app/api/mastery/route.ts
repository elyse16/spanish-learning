import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { getProfileId } from "@/lib/profile";
import { wordStage } from "@/lib/progress";

export const dynamic = "force-dynamic";

// GET /api/mastery — when each word crossed into "mastered", for a
// rate-of-mastery graph on the stats page.
//
// There is no mastered_at column, but a mastered card drops out of the review
// rotation, so its last_reviewed_at is effectively the moment it became
// mastered. A *word* is mastered only when every direction card is (this
// mirrors wordStage — a word's stage is its least-advanced direction), so the
// word's mastery date is the latest last_reviewed_at among its cards.
export async function GET() {
  const profileId = getProfileId();
  if (!profileId) {
    return NextResponse.json({ error: "No profile selected" }, { status: 401 });
  }

  // PostgREST caps a single response at 1000 rows, so page through everything.
  const PAGE = 1000;
  type Row = {
    word_id: string;
    mastered: boolean;
    interval_days: number;
    repetitions: number;
    last_reviewed_at: string | null;
  };
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("card_progress")
      .select("word_id, mastered, interval_days, repetitions, last_reviewed_at")
      .eq("profile_id", profileId)
      .range(from, from + PAGE - 1);
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const batch = (data ?? []) as Row[];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }

  // Group the direction cards by word.
  const byWord = new Map<string, Row[]>();
  for (const r of rows) {
    const list = byWord.get(r.word_id) ?? [];
    list.push(r);
    byWord.set(r.word_id, list);
  }

  let totalWords = 0;
  let totalMastered = 0;
  const masteredAt: string[] = [];

  for (const cards of byWord.values()) {
    totalWords += 1;
    if (wordStage(cards) !== "mastered") continue;
    totalMastered += 1;
    // Mastery date = the later of the word's two cards crossing over.
    let latest = 0;
    for (const c of cards) {
      if (c.last_reviewed_at) {
        latest = Math.max(latest, new Date(c.last_reviewed_at).getTime());
      }
    }
    if (latest > 0) masteredAt.push(new Date(latest).toISOString());
  }

  return NextResponse.json({
    totalWords,
    totalMastered,
    // One timestamp per mastered word; the client buckets by its local week.
    masteredAt,
  });
}
