"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";

const CARDS_PER_BATCH = 20;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}
function parseYmd(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

// Colour level from number of sets (batches). 4+ sets = full green (the goal).
const LEVEL_BG = ["bg-ink/5", "bg-teal/25", "bg-teal/45", "bg-teal/70", "bg-teal"];
function levelFor(sets: number): number {
  if (sets <= 0) return 0;
  if (sets < 1) return 1;
  if (sets < 2) return 2;
  if (sets < 4) return 3;
  return 4;
}

interface Cell {
  date: string;
  sets: number;
  future: boolean;
}

interface Mastery {
  totalWords: number;
  totalMastered: number;
  masteredAt: string[];
}

export default function StatsPage() {
  const [reviewedAt, setReviewedAt] = useState<string[] | null>(null);
  const [mastery, setMastery] = useState<Mastery | null>(null);
  const [hoverWeek, setHoverWeek] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/history")
      .then((r) => r.json())
      .then((data) => {
        if (data.error) throw new Error(data.error);
        setReviewedAt(data.reviewedAt ?? []);
      })
      .catch((e) => setError(e.message || "Failed to load"));

    fetch("/api/mastery")
      .then((r) => r.json())
      .then((data) => {
        if (data.error) throw new Error(data.error);
        setMastery({
          totalWords: data.totalWords ?? 0,
          totalMastered: data.totalMastered ?? 0,
          masteredAt: data.masteredAt ?? [],
        });
      })
      .catch(() => {
        // Non-fatal: the calendar still renders without mastery data.
        setMastery({ totalWords: 0, totalMastered: 0, masteredAt: [] });
      });
  }, []);

  const masteryView = useMemo(() => {
    if (!mastery) return null;
    const { masteredAt, totalWords, totalMastered } = mastery;

    // Bucket mastered words by LOCAL week (weeks start Sunday).
    const weekKeyOf = (ts: string) => {
      const d = new Date(ts);
      return ymd(addDays(d, -d.getDay()));
    };
    const perWeek = new Map<string, number>();
    for (const ts of masteredAt) {
      const k = weekKeyOf(ts);
      perWeek.set(k, (perWeek.get(k) ?? 0) + 1);
    }

    const now = new Date();
    const thisWeekStart = addDays(now, -now.getDay());
    const thisWeekKey = ymd(new Date(thisWeekStart.getFullYear(), thisWeekStart.getMonth(), thisWeekStart.getDate()));

    // Build a continuous run of weeks from the first mastery to this week.
    const bars: { week: string; count: number; cumulative: number }[] = [];
    if (masteredAt.length > 0) {
      const firstKey = [...perWeek.keys()].sort()[0];
      let cur = parseYmd(firstKey);
      const end = parseYmd(thisWeekKey);
      let cumulative = 0;
      // Mastered words with no last_reviewed_at can't be dated; fold them into
      // the running total so the final cumulative matches totalMastered.
      const undated = totalMastered - masteredAt.length;
      cumulative += Math.max(0, undated);
      while (cur <= end) {
        const k = ymd(cur);
        const count = perWeek.get(k) ?? 0;
        cumulative += count;
        bars.push({ week: k, count, cumulative });
        cur = addDays(cur, 7);
      }
    }

    const thisWeek = perWeek.get(thisWeekKey) ?? 0;
    // Rate = average new words mastered per week over the last 4 full-ish weeks.
    const recent = bars.slice(-4);
    const recentAvg = recent.length
      ? recent.reduce((s, b) => s + b.count, 0) / recent.length
      : 0;
    const bestWeek = bars.reduce((m, b) => Math.max(m, b.count), 0);

    return { bars, thisWeek, recentAvg, bestWeek, totalWords, totalMastered };
  }, [mastery]);

  const { weeks, totalBatches, streak, bestBatches, goalDays, hasData } = useMemo(() => {
    const empty = {
      weeks: [] as Cell[][],
      totalBatches: 0,
      streak: 0,
      bestBatches: 0,
      goalDays: 0,
      hasData: false,
    };
    if (!reviewedAt || reviewedAt.length === 0) return empty;

    // Cards per LOCAL calendar day.
    const cards = new Map<string, number>();
    for (const ts of reviewedAt) {
      const key = ymd(new Date(ts));
      cards.set(key, (cards.get(key) ?? 0) + 1);
    }
    const setsFor = (key: string) => (cards.get(key) ?? 0) / CARDS_PER_BATCH;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const first = parseYmd([...cards.keys()].sort()[0]);
    // Grid starts on the Sunday on/before the first active day.
    const gridStart = addDays(first, -first.getDay());

    const weeks: Cell[][] = [];
    let cur = gridStart;
    while (cur <= today) {
      const week: Cell[] = [];
      for (let i = 0; i < 7; i++) {
        const key = ymd(cur);
        week.push({ date: key, sets: setsFor(key), future: cur > today });
        cur = addDays(cur, 1);
      }
      weeks.push(week);
    }

    const totalBatches = reviewedAt.length / CARDS_PER_BATCH;
    const bestBatches = Math.max(0, ...[...cards.values()].map((c) => c / CARDS_PER_BATCH));
    const goalDays = [...cards.values()].filter((c) => c / CARDS_PER_BATCH >= 4).length;

    // Current streak: consecutive active days ending today (or yesterday).
    let streak = 0;
    let cursor = today;
    if ((cards.get(ymd(today)) ?? 0) === 0 && (cards.get(ymd(addDays(today, -1))) ?? 0) > 0) {
      cursor = addDays(today, -1);
    }
    while ((cards.get(ymd(cursor)) ?? 0) > 0) {
      streak += 1;
      cursor = addDays(cursor, -1);
    }

    return { weeks, totalBatches, streak, bestBatches, goalDays, hasData: true };
  }, [reviewedAt]);

  if (error) {
    return <p className="rounded-2xl bg-white p-6 font-bold text-tang shadow-pop">Error: {error}</p>;
  }
  if (!reviewedAt) {
    return <p className="text-lg font-bold text-ink/50">Loading…</p>;
  }

  if (!hasData) {
    return (
      <div className="animate-pop-in rounded-3xl bg-white p-10 text-center shadow-pop">
        <div className="text-5xl">📊</div>
        <p className="mt-3 font-bold text-ink/60">No study history yet.</p>
        <p className="mt-1 text-sm font-semibold text-ink/50">
          Complete a study session and your daily activity will show up here.
        </p>
        <Link
          href="/"
          className="mt-5 inline-block rounded-full bg-tang px-6 py-3 font-800 text-white shadow-pop-sm"
          style={{ fontWeight: 800 }}
        >
          Go study →
        </Link>
      </div>
    );
  }

  // Month labels: show the month at the first week where it appears.
  let lastMonth = -1;
  const monthLabels = weeks.map((w) => {
    const m = parseYmd(w[0].date).getMonth();
    if (m !== lastMonth) {
      lastMonth = m;
      return MONTHS[m];
    }
    return "";
  });

  return (
    <div className="animate-pop-in">
      <h1 className="font-display text-3xl font-700 text-ink" style={{ fontWeight: 700 }}>
        Practice calendar 📅
      </h1>
      <p className="mt-1 font-semibold text-ink/60">
        Each square is a day. It turns <span className="text-teal-dark">full green</span> when you
        hit your goal of <span className="text-teal-dark">4+ sets</span>. <span className="text-ink/40">1 set = 20 cards.</span>
      </p>

      {/* Summary */}
      <div className="mt-5 grid grid-cols-3 gap-3">
        <div className="rounded-2xl bg-white p-4 text-center shadow-pop-sm">
          <div className="font-display text-3xl font-700 text-teal-dark" style={{ fontWeight: 700 }}>
            {goalDays}
          </div>
          <div className="text-xs font-bold text-ink/50">goal days (4+)</div>
        </div>
        <div className="rounded-2xl bg-white p-4 text-center shadow-pop-sm">
          <div className="font-display text-3xl font-700 text-tang" style={{ fontWeight: 700 }}>
            {streak}🔥
          </div>
          <div className="text-xs font-bold text-ink/50">day streak</div>
        </div>
        <div className="rounded-2xl bg-white p-4 text-center shadow-pop-sm">
          <div className="font-display text-3xl font-700 text-grape" style={{ fontWeight: 700 }}>
            {bestBatches.toFixed(1)}
          </div>
          <div className="text-xs font-bold text-ink/50">best day (sets)</div>
        </div>
      </div>

      {/* Calendar heatmap */}
      <div className="mt-6 rounded-3xl bg-white p-5 shadow-pop">
        <div className="overflow-x-auto pb-1">
          <div className="inline-block">
            {/* Month labels */}
            <div className="mb-1 flex gap-1">
              {monthLabels.map((m, i) => (
                <div key={i} className="w-4 text-[10px] font-bold text-ink/40">
                  {m}
                </div>
              ))}
            </div>
            {/* Week columns */}
            <div className="flex gap-1">
              {weeks.map((week, wi) => (
                <div key={wi} className="flex flex-col gap-1">
                  {week.map((cell) =>
                    cell.future ? (
                      <div key={cell.date} className="h-4 w-4" />
                    ) : (
                      <div
                        key={cell.date}
                        className={`h-4 w-4 rounded ${LEVEL_BG[levelFor(cell.sets)]}`}
                        title={`${cell.date} — ${cell.sets.toFixed(1)} set${cell.sets === 1 ? "" : "s"}`}
                      />
                    )
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Legend */}
        <div className="mt-4 flex items-center gap-2 text-xs font-bold text-ink/45">
          <span>Less</span>
          {LEVEL_BG.map((bg, i) => (
            <span key={i} className={`h-3.5 w-3.5 rounded ${bg}`} />
          ))}
          <span>More</span>
          <span className="ml-auto flex items-center gap-1.5">
            <span className="h-3.5 w-3.5 rounded bg-teal" /> = 4+ sets (goal)
          </span>
        </div>
      </div>

      <p className="mt-3 text-xs font-semibold text-ink/40">
        Days are counted in your local time. Only your first answer on each card counts — repeat
        drills don&apos;t inflate it. (Conjugation practice isn&apos;t tracked here yet — vocab sessions only.)
      </p>

      {/* Rate of mastering words */}
      {masteryView && masteryView.totalMastered > 0 ? (
        <section className="mt-10">
          <h2 className="font-display text-3xl font-700 text-ink" style={{ fontWeight: 700 }}>
            Words mastered 🏆
          </h2>
          <p className="mt-1 font-semibold text-ink/60">
            A word is <span className="text-grape">mastered</span> once you&apos;ve nailed it both
            ways (Spanish→English and back) and it&apos;s stuck for 60+ days. Here&apos;s how fast
            they&apos;re sticking.
          </p>

          {/* Summary */}
          <div className="mt-5 grid grid-cols-3 gap-3">
            <div className="rounded-2xl bg-white p-4 text-center shadow-pop-sm">
              <div className="font-display text-3xl font-700 text-grape" style={{ fontWeight: 700 }}>
                {masteryView.totalMastered}
              </div>
              <div className="text-xs font-bold text-ink/50">
                mastered{masteryView.totalWords > 0 ? ` of ${masteryView.totalWords}` : ""}
              </div>
            </div>
            <div className="rounded-2xl bg-white p-4 text-center shadow-pop-sm">
              <div className="font-display text-3xl font-700 text-teal-dark" style={{ fontWeight: 700 }}>
                {masteryView.recentAvg.toFixed(1)}
              </div>
              <div className="text-xs font-bold text-ink/50">per week (last 4)</div>
            </div>
            <div className="rounded-2xl bg-white p-4 text-center shadow-pop-sm">
              <div className="font-display text-3xl font-700 text-tang" style={{ fontWeight: 700 }}>
                {masteryView.thisWeek}
              </div>
              <div className="text-xs font-bold text-ink/50">this week</div>
            </div>
          </div>

          {/* Weekly bars + cumulative line */}
          <div className="mt-6 rounded-3xl bg-white p-5 shadow-pop">
            <div className="mb-3 flex items-center gap-4 text-xs font-bold text-ink/45">
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded bg-grape" /> new per week
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-3.5 rounded-full bg-teal" /> running total
              </span>
            </div>
            <div className="overflow-x-auto pb-1">
              {(() => {
                const bars = masteryView.bars;
                const STEP = 26;
                const BAR_W = 16;
                const TOP = 26; // headroom for the hover tooltip
                const CHART_H = 130;
                const PAD_TOP = 12;
                const usable = CHART_H - TOP - PAD_TOP;
                const baseY = CHART_H; // bar baseline
                const maxCount = Math.max(1, ...bars.map((b) => b.count));
                const maxCum = Math.max(1, ...bars.map((b) => b.cumulative));
                const W = Math.max(bars.length * STEP, STEP);
                const linePts = bars
                  .map((b, i) => `${i * STEP + BAR_W / 2},${baseY - (b.cumulative / maxCum) * usable}`)
                  .join(" ");
                let lastMonth = -1;
                const hv = hoverWeek != null ? bars[hoverWeek] : null;
                return (
                  <svg
                    width={W}
                    height={CHART_H + 20}
                    className="block"
                    onMouseLeave={() => setHoverWeek(null)}
                  >
                    {bars.map((b, i) => {
                      const h = (b.count / maxCount) * usable;
                      const x = i * STEP;
                      const d = parseYmd(b.week);
                      const m = d.getMonth();
                      const showLabel = m !== lastMonth;
                      if (showLabel) lastMonth = m;
                      const active = hoverWeek === i;
                      return (
                        <g key={b.week}>
                          {active && (
                            <rect
                              x={x - (STEP - BAR_W) / 2}
                              y={TOP}
                              width={STEP}
                              height={baseY - TOP}
                              className="fill-ink/5"
                            />
                          )}
                          {h > 0 && (
                            <rect
                              x={x}
                              y={baseY - h}
                              width={BAR_W}
                              height={h}
                              rx={3}
                              className={active ? "fill-grape" : "fill-grape/80"}
                            />
                          )}
                          {showLabel && (
                            <text
                              x={x + BAR_W / 2}
                              y={CHART_H + 14}
                              textAnchor="middle"
                              className="fill-ink/40"
                              style={{ fontSize: 10, fontWeight: 700 }}
                            >
                              {MONTHS[m]}
                            </text>
                          )}
                          {/* Full-height, invisible hover target per week. */}
                          <rect
                            x={x - (STEP - BAR_W) / 2}
                            y={TOP}
                            width={STEP}
                            height={baseY - TOP}
                            fill="transparent"
                            onMouseEnter={() => setHoverWeek(i)}
                          />
                        </g>
                      );
                    })}
                    {bars.length > 1 && (
                      <polyline
                        points={linePts}
                        fill="none"
                        className="stroke-teal"
                        strokeWidth={2.5}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        style={{ pointerEvents: "none" }}
                      />
                    )}
                    {/* Hover tooltip */}
                    {hv &&
                      hoverWeek != null &&
                      (() => {
                        const wd = parseYmd(hv.week);
                        const label = `${MONTHS[wd.getMonth()]} ${wd.getDate()}`;
                        const value = `${hv.count} mastered`;
                        const sub = `wk of ${label} · total ${hv.cumulative}`;
                        const textW = Math.max(value.length * 6.5, sub.length * 5) + 16;
                        const cx = hoverWeek * STEP + BAR_W / 2;
                        const tx = Math.min(Math.max(cx - textW / 2, 0), Math.max(W - textW, 0));
                        return (
                          <g style={{ pointerEvents: "none" }}>
                            <rect
                              x={tx}
                              y={0}
                              width={textW}
                              height={34}
                              rx={8}
                              className="fill-ink"
                            />
                            <text
                              x={tx + textW / 2}
                              y={14}
                              textAnchor="middle"
                              className="fill-white"
                              style={{ fontSize: 11, fontWeight: 800 }}
                            >
                              {value}
                            </text>
                            <text
                              x={tx + textW / 2}
                              y={27}
                              textAnchor="middle"
                              className="fill-white/60"
                              style={{ fontSize: 9, fontWeight: 700 }}
                            >
                              {sub}
                            </text>
                          </g>
                        );
                      })()}
                  </svg>
                );
              })()}
            </div>
            <p className="mt-2 text-xs font-semibold text-ink/40">
              Each bar is the words you mastered that week; the line is your running total. Weeks are
              counted in your local time.
            </p>
          </div>
        </section>
      ) : masteryView ? (
        <section className="mt-10 rounded-3xl bg-white p-8 text-center shadow-pop">
          <div className="text-4xl">🌱</div>
          <p className="mt-2 font-bold text-ink/60">No words mastered yet.</p>
          <p className="mt-1 text-sm font-semibold text-ink/50">
            Keep reviewing — a word masters once it sticks both ways for 60+ days, and your pace will
            show up here.
          </p>
        </section>
      ) : null}
    </div>
  );
}
