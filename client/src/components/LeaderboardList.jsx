import { Trophy, Medal } from 'lucide-react';

export function LeaderboardList({ entries = [], highlightStudentId = null }) {
  if (!entries.length) {
    return (
      <div className="rounded-2xl border border-orange-500/20 bg-zinc-950/60 p-6 text-center text-sm text-zinc-400">
        No scores recorded yet.
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      {entries.map((item, idx) => {
        const rank = item.rank ?? idx + 1;
        const isMe = highlightStudentId && item.id === highlightStudentId;
        const badgeStyle =
          rank === 1
            ? 'bg-amber-400/20 text-amber-300 border-amber-400/50 shadow-[0_0_12px_rgba(251,191,36,0.25)]'
            : rank === 2
              ? 'bg-zinc-300/15 text-zinc-200 border-zinc-400/40'
              : rank === 3
                ? 'bg-orange-500/20 text-orange-300 border-orange-500/50'
                : 'bg-zinc-900 text-zinc-400 border-zinc-700/80';

        return (
          <div
            key={item.id || rank}
            className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 backdrop-blur-md transition ${
              isMe
                ? 'border-orange-500 bg-orange-500/15 shadow-[0_0_20px_rgba(249,115,22,0.25)]'
                : 'border-orange-500/20 bg-zinc-950/75'
            }`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border text-sm font-bold ${badgeStyle}`}
              >
                {rank === 1 ? (
                  <Trophy className="h-4 w-4" />
                ) : rank <= 3 ? (
                  <Medal className="h-4 w-4" />
                ) : (
                  `#${rank}`
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate font-semibold text-white">
                  {item.name}
                  {isMe && (
                    <span className="ml-2 rounded-full border border-orange-400/40 bg-orange-500/25 px-2 py-0.5 text-[11px] font-bold text-orange-200">
                      You
                    </span>
                  )}
                </p>
                {item.college_id && (
                  <p className="truncate text-xs text-zinc-400">{item.college_id}</p>
                )}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <span className="text-lg font-extrabold tabular-nums text-orange-400">
                {item.total_score ?? 0}
              </span>
              <span className="ml-1 text-xs text-zinc-400">pts</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
