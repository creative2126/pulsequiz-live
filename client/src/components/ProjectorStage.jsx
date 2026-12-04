import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Users,
  Play,
  BarChart3,
  Trophy,
  RotateCcw,
  Copy,
  Check,
  Clock,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { supabase } from '../lib/supabaseClient';
import { LeaderboardList } from './LeaderboardList';

const OPTION_COLORS = [
  'from-rose-600/90 to-orange-600/90 border-rose-400/50',
  'from-sky-600/90 to-indigo-600/90 border-sky-400/50',
  'from-amber-500/95 to-orange-500/95 border-amber-300/60',
  'from-emerald-600/90 to-teal-600/90 border-emerald-400/50',
];
const OPTION_LABELS = ['A', 'B', 'C', 'D'];

export function ProjectorStage({ batch, adminPassword }) {
  const [connectedCount, setConnectedCount] = useState(0);
  const [status, setStatus] = useState('lobby'); // 'lobby' | 'question' | 'leaderboard' | 'ended'
  const [questions, setQuestions] = useState([]);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(-1);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [answerCounts, setAnswerCounts] = useState({
    0: 0,
    1: 0,
    2: 0,
    3: 0,
    total: 0,
  });
  const [correctIndex, setCorrectIndex] = useState(null);
  const [top5, setTop5] = useState([]);
  const [finalData, setFinalData] = useState({ podium: [], leaderboard: [] });
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');

  const autoEndedRef = useRef(false);

  const joinUrl = useMemo(() => {
    const origin = window.location.origin;
    if (!batch?.id || !batch?.room_code) {
      return `${origin}/join`;
    }
    return `${origin}/join?batch=${encodeURIComponent(batch.id)}&code=${encodeURIComponent(batch.room_code)}`;
  }, [batch?.id, batch?.room_code]);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(joinUrl, {
      width: 260,
      margin: 2,
      color: { dark: '#09090b', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch((err) => console.error('QR generation failed:', err));
    return () => {
      cancelled = true;
    };
  }, [joinUrl]);

  const loadState = useCallback(async () => {
    try {
      const res = await apiRequest(`/api/batches/${batch.id}/admin-state`, {
        method: 'POST',
        adminPassword,
      });
      setError('');
      setStatus(res.status === 'reveal' ? 'leaderboard' : res.status || 'lobby');
      setQuestions(res.questions || []);
      setCurrentQuestionIndex(res.currentQuestionIndex ?? -1);
      setCurrentQuestion(res.currentQuestion || null);
      setCorrectIndex(res.currentQuestion?.correctIndex ?? null);
      setAnswerCounts(
        res.answerCounts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 }
      );
      setTop5(res.top5 || []);
      if (res.finalLeaderboard?.length) {
        setFinalData({
          podium: res.finalLeaderboard.slice(0, 3),
          leaderboard: res.finalLeaderboard,
        });
      }
    } catch (err) {
      setError(err.message);
    }
  }, [batch.id, adminPassword]);

  useEffect(() => {
    loadState();
    if (!supabase) return;

    const channel = supabase.channel(`quiz:${batch.id}`);

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState();
        setConnectedCount(Object.keys(state).length);
      })
      .on('broadcast', { event: 'answer_progress' }, ({ payload }) => {
        if (payload?.answerCounts) {
          setAnswerCounts(payload.answerCounts);
        }
      })
      .on('broadcast', { event: 'question_revealed' }, ({ payload }) => {
        setStatus('leaderboard');
        setCorrectIndex(payload.correctIndex);
        setAnswerCounts(
          payload.answerCounts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 }
        );
        setTop5(payload.top5 || []);
        setRemainingSeconds(0);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [batch.id, loadState]);

  const handleShowLeaderboard = useCallback(async () => {
    try {
      const res = await apiRequest(
        `/api/batches/${batch.id}/show-leaderboard`,
        { method: 'POST', adminPassword }
      );
      setStatus('leaderboard');
      setCorrectIndex(res.correctIndex ?? null);
      setAnswerCounts(
        res.answerCounts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 }
      );
      setTop5(res.top5 || []);
      setRemainingSeconds(0);
    } catch (err) {
      setError(err.message);
    }
  }, [batch.id, adminPassword]);

  useEffect(() => {
    if (status !== 'question' || !currentQuestion) return;
    autoEndedRef.current = false;

    const updateTimer = () => {
      const elapsed = (Date.now() - currentQuestion.questionStartTime) / 1000;
      const left = Math.max(0, Math.ceil(currentQuestion.timeLimit - elapsed));
      setRemainingSeconds(left);
      if (left <= 0 && !autoEndedRef.current) {
        autoEndedRef.current = true;
        handleShowLeaderboard();
      }
    };
    updateTimer();
    const interval = setInterval(updateTimer, 200);
    return () => clearInterval(interval);
  }, [status, currentQuestion, handleShowLeaderboard]);

  const handlePushNextQuestion = async () => {
    setError('');
    try {
      const res = await apiRequest(`/api/batches/${batch.id}/push-question`, {
        method: 'POST',
        adminPassword,
      });
      if (res.ended) {
        setStatus('ended');
        setFinalData({
          podium: res.podium || [],
          leaderboard: res.leaderboard || [],
        });
        return;
      }
      const q = res.question;
      setStatus('question');
      setCurrentQuestion(q);
      setCurrentQuestionIndex(q.questionIndex);
      setCorrectIndex(q.correctIndex);
      setAnswerCounts(q.answerCounts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 });
      setRemainingSeconds(q.timeLimit);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleEndQuiz = async () => {
    try {
      const res = await apiRequest(`/api/batches/${batch.id}/end-quiz`, {
        method: 'POST',
        adminPassword,
      });
      setStatus('ended');
      setFinalData({
        podium: res.podium || [],
        leaderboard: res.leaderboard || [],
      });
      setRemainingSeconds(0);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleResetLobby = async () => {
    try {
      await apiRequest(`/api/batches/${batch.id}/reset-lobby`, {
        method: 'POST',
        adminPassword,
      });
      setStatus('lobby');
      setCurrentQuestion(null);
      setCurrentQuestionIndex(-1);
      setCorrectIndex(null);
      setRemainingSeconds(0);
      setAnswerCounts({ 0: 0, 1: 0, 2: 0, 3: 0, total: 0 });
    } catch (err) {
      setError(err.message);
    }
  };

  const copyJoinUrl = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const hasMoreQuestions = currentQuestionIndex + 1 < questions.length;
  const progressPct = currentQuestion
    ? Math.min(100, Math.max(0, (remainingSeconds / currentQuestion.timeLimit) * 100))
    : 0;

  return (
    <div className="space-y-6">
      {/* Top Projector Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-orange-500/30 bg-zinc-950/75 p-4 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-xl border border-orange-500/40 bg-orange-500/15 px-3.5 py-2 text-orange-200">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-orange-400" />
            </span>
            <Users className="h-4 w-4 text-orange-400" />
            <span className="text-lg font-extrabold tabular-nums">
              {connectedCount}
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider">
              Connected
            </span>
          </div>

          <div className="rounded-xl border border-zinc-700/80 bg-zinc-900/90 px-3.5 py-2">
            <span className="text-xs text-zinc-400">Room Code: </span>
            <span className="font-mono text-base font-extrabold tracking-widest text-orange-400">
              {batch.room_code}
            </span>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs text-zinc-300">
            Questions: {Math.max(0, currentQuestionIndex + 1)} / {questions.length}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {status === 'question' ? (
            <button
              type="button"
              onClick={handleShowLeaderboard}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-2.5 text-sm font-bold text-zinc-950 shadow-[0_0_20px_rgba(249,115,22,0.4)] transition hover:from-amber-400 hover:to-orange-400 active:scale-95"
            >
              <BarChart3 className="h-4 w-4" /> Show Leaderboard
            </button>
          ) : status !== 'ended' ? (
            <>
              {hasMoreQuestions && (
                <button
                  type="button"
                  onClick={handlePushNextQuestion}
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 px-5 py-2.5 text-sm font-bold text-white shadow-[0_0_25px_rgba(249,115,22,0.4)] transition hover:from-orange-500 hover:to-amber-500 active:scale-95"
                >
                  <Play className="h-4 w-4" />
                  {currentQuestionIndex === -1
                    ? 'Push First Question'
                    : 'Push Next Question'}
                </button>
              )}
              {(status === 'leaderboard' || !hasMoreQuestions) &&
                currentQuestionIndex >= 0 && (
                  <button
                    type="button"
                    onClick={handleEndQuiz}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg transition hover:bg-emerald-500 active:scale-95"
                  >
                    <Trophy className="h-4 w-4" /> Final Podium
                  </button>
                )}
            </>
          ) : (
            <button
              type="button"
              onClick={handleResetLobby}
              className="inline-flex items-center gap-2 rounded-xl border border-orange-500/30 bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-zinc-800"
            >
              <RotateCcw className="h-4 w-4 text-orange-400" /> Back to Lobby
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300 backdrop-blur-md">
          {error}
        </div>
      )}

      {/* Stage Body: Lobby with Scannable QR Code */}
      {status === 'lobby' && (
        <div className="grid items-center gap-8 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md sm:p-10 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/40 bg-orange-500/15 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-orange-300">
              <Sparkles className="h-3.5 w-3.5 text-orange-400" /> Live Quiz Lobby
            </span>
            <h2 className="bg-gradient-to-r from-white via-orange-100 to-orange-400 bg-clip-text text-3xl font-black tracking-tight text-transparent sm:text-5xl">
              {batch.batch_name}
            </h2>
            <p className="max-w-xl text-base text-zinc-300">
              Scan the QR code with any mobile camera to launch straight into{' '}
              <span className="font-semibold text-orange-300">/join</span>, or
              enter the room code manually.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={copyJoinUrl}
                className="inline-flex items-center gap-2 rounded-xl border border-orange-500/30 bg-zinc-900/90 px-4 py-2.5 text-xs font-semibold text-zinc-200 transition hover:border-orange-400 hover:text-orange-200"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" /> Copied Join URL
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-orange-400" /> Copy Join Link
                  </>
                )}
              </button>
              <span className="max-w-full truncate font-mono text-xs text-zinc-400">
                {joinUrl}
              </span>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center space-y-4 lg:col-span-5">
            <div
              data-testid="projector-qr"
              className="bg-white p-4 rounded-2xl shadow-[0_0_40px_rgba(249,115,22,0.5)]"
            >
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Scan to Join Quiz"
                  className="w-64 h-64 rounded-xl block"
                />
              ) : (
                <div className="flex w-64 h-64 items-center justify-center rounded-xl bg-zinc-100 text-xs font-semibold text-zinc-500">
                  Generating QR...
                </div>
              )}
            </div>

            <div className="w-full max-w-[288px] rounded-2xl border border-orange-500/35 bg-zinc-900/90 px-5 py-3 text-center backdrop-blur-md">
              <span className="block text-[11px] font-bold uppercase tracking-widest text-zinc-400">
                Room Code (Manual Entry)
              </span>
              <span className="mt-0.5 block font-mono text-3xl font-black tracking-[0.22em] text-orange-400">
                {batch.room_code}
              </span>
              <span className="mt-1.5 block break-all font-mono text-[11px] text-zinc-400">
                {joinUrl}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Active Question Stage */}
      {status === 'question' && currentQuestion && (
        <div className="space-y-6 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <span className="rounded-xl border border-orange-500/40 bg-orange-500/20 px-3.5 py-1.5 text-sm font-bold text-orange-200">
              Question {currentQuestionIndex + 1} of {questions.length}
            </span>

            <div className="flex items-center gap-4">
              <div className="rounded-xl border border-zinc-700/80 bg-zinc-900/90 px-4 py-2 text-sm font-semibold text-zinc-200">
                <span className="text-orange-400 tabular-nums">
                  {answerCounts.total}
                </span>{' '}
                / {connectedCount} answered
              </div>
              <div
                className={`flex items-center gap-2 rounded-2xl border px-4 py-2 text-2xl font-black tabular-nums ${
                  remainingSeconds <= 5
                    ? 'animate-pulse border-rose-500/60 bg-rose-500/20 text-rose-300'
                    : 'border-orange-500/40 bg-orange-500/15 text-orange-200'
                }`}
              >
                <Clock className="h-5 w-5 text-orange-400" />
                {remainingSeconds}s
              </div>
            </div>
          </div>

          <div className="h-3 w-full overflow-hidden rounded-full bg-zinc-900 ring-1 ring-orange-500/20">
            <div
              className="h-full rounded-full bg-gradient-to-r from-orange-600 via-orange-500 to-amber-400 shadow-[0_0_16px_rgba(249,115,22,0.75)] transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <h2 className="py-4 text-center text-2xl font-extrabold leading-snug text-white sm:text-4xl">
            {currentQuestion.questionText}
          </h2>

          <div className="grid gap-4 sm:grid-cols-2">
            {currentQuestion.options.map((opt, idx) => (
              <div
                key={idx}
                className={`flex items-center gap-4 rounded-2xl border bg-gradient-to-r p-5 shadow-lg ${OPTION_COLORS[idx]}`}
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-black/30 text-lg font-black text-white">
                  {OPTION_LABELS[idx]}
                </span>
                <span className="text-lg font-bold text-white sm:text-xl">
                  {opt}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Question Ended / Top 5 Leaderboard */}
      {status === 'leaderboard' && currentQuestion && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md lg:col-span-6">
            <h3 className="text-lg font-bold text-white">
              Question {currentQuestionIndex + 1} Results
            </h3>
            <p className="text-sm text-zinc-300">
              {currentQuestion.questionText}
            </p>
            <div className="space-y-3 pt-2">
              {currentQuestion.options.map((opt, idx) => {
                const count = answerCounts[idx] || 0;
                const pct =
                  answerCounts.total > 0
                    ? Math.round((count / answerCounts.total) * 100)
                    : 0;
                const isCorrect = idx === correctIndex;
                return (
                  <div
                    key={idx}
                    className={`rounded-2xl border p-3.5 ${
                      isCorrect
                        ? 'border-emerald-400 bg-emerald-500/15'
                        : 'border-zinc-800 bg-zinc-900/70 opacity-80'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between text-sm">
                      <span className="flex items-center gap-2 font-semibold text-white">
                        <span className="font-bold">{OPTION_LABELS[idx]}.</span>
                        {opt}
                        {isCorrect && (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        )}
                      </span>
                      <span className="font-mono text-xs font-bold text-zinc-300">
                        {count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                      <div
                        className={`h-full rounded-full ${
                          isCorrect
                            ? 'bg-emerald-400'
                            : 'bg-gradient-to-r from-orange-600 to-amber-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-4 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md lg:col-span-6">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-lg font-bold text-white">
                <Trophy className="h-5 w-5 text-orange-400" /> Top 5 Leaderboard
              </h3>
              <span className="text-xs text-zinc-400">Speed-based scoring</span>
            </div>
            <LeaderboardList entries={top5} />
          </div>
        </div>
      )}

      {/* Final Podium & Full Table */}
      {status === 'ended' && (
        <div className="space-y-8 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md sm:p-8">
          <div className="text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/40 bg-orange-500/20 px-4 py-1 text-xs font-bold uppercase tracking-widest text-orange-300">
              <Trophy className="h-4 w-4 text-orange-400" /> Final Podium
            </span>
            <h2 className="mt-2 text-3xl font-black text-white">
              {batch.batch_name} — Champions
            </h2>
          </div>

          <div className="mx-auto grid max-w-3xl items-end gap-4 sm:grid-cols-3">
            <div className="order-2 rounded-2xl border border-zinc-400/30 bg-zinc-900/80 p-5 text-center backdrop-blur-md sm:order-1">
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-300/20 text-xl font-black text-zinc-200">
                2
              </div>
              <p className="truncate text-lg font-bold text-white">
                {finalData.podium[1]?.name || '—'}
              </p>
              <p className="text-xs text-zinc-400">
                {finalData.podium[1]?.college_id || ''}
              </p>
              <p className="mt-2 text-2xl font-black text-orange-400">
                {finalData.podium[1]?.total_score ?? 0}
              </p>
            </div>

            <div className="order-1 rounded-3xl border border-orange-400/60 bg-gradient-to-b from-orange-500/25 to-zinc-950 p-6 text-center shadow-[0_0_35px_rgba(249,115,22,0.3)] sm:order-2 sm:-translate-y-4">
              <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-400/25 text-2xl font-black text-amber-300">
                <Trophy className="h-7 w-7" />
              </div>
              <p className="truncate text-xl font-extrabold text-white">
                {finalData.podium[0]?.name || '—'}
              </p>
              <p className="text-xs text-orange-200/80">
                {finalData.podium[0]?.college_id || ''}
              </p>
              <p className="mt-3 text-3xl font-black text-amber-300">
                {finalData.podium[0]?.total_score ?? 0}
              </p>
            </div>

            <div className="order-3 rounded-2xl border border-orange-500/30 bg-zinc-900/80 p-5 text-center backdrop-blur-md">
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-500/20 text-xl font-black text-orange-300">
                3
              </div>
              <p className="truncate text-lg font-bold text-white">
                {finalData.podium[2]?.name || '—'}
              </p>
              <p className="text-xs text-zinc-400">
                {finalData.podium[2]?.college_id || ''}
              </p>
              <p className="mt-2 text-2xl font-black text-orange-400">
                {finalData.podium[2]?.total_score ?? 0}
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-orange-500/25 bg-zinc-950/80">
            <div className="border-b border-zinc-800 px-5 py-3 text-sm font-semibold text-white">
              Full Ranking Table ({finalData.leaderboard.length} players)
            </div>
            <div className="max-h-96 overflow-x-auto overflow-y-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-zinc-900 text-xs uppercase text-zinc-400">
                  <tr>
                    <th className="px-4 py-3">Rank</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">College / Roll ID</th>
                    <th className="px-4 py-3 text-right">Total Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80">
                  {finalData.leaderboard.map((s) => (
                    <tr key={s.id} className="hover:bg-zinc-900/50">
                      <td className="px-4 py-2.5 font-bold text-orange-300">
                        #{s.rank}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-white">
                        {s.name}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-zinc-300">
                        {s.phone}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-400">
                        {s.college_id || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-orange-400">
                        {s.total_score}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
