import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Sparkles,
  Wifi,
  WifiOff,
  Clock,
  CheckCircle2,
  XCircle,
  Trophy,
  Award,
  Lock,
  ArrowRight,
  UserCheck,
  Flame,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { supabase } from '../lib/supabaseClient';
import { LeaderboardList } from '../components/LeaderboardList';

const PHONE_REGEX = /^[6-9]\d{9}$/;
const OPTION_LABELS = ['A', 'B', 'C', 'D'];
const BUTTON_STYLES = [
  'bg-gradient-to-br from-rose-600/90 to-orange-700/90 border-rose-400/50 hover:border-orange-400 shadow-[0_0_20px_rgba(244,63,94,0.2)]',
  'bg-gradient-to-br from-sky-600/90 to-indigo-700/90 border-sky-400/50 hover:border-orange-400 shadow-[0_0_20px_rgba(56,189,248,0.2)]',
  'bg-gradient-to-br from-amber-500/95 to-orange-600/95 border-amber-300/60 text-zinc-950 hover:border-white shadow-[0_0_20px_rgba(249,115,22,0.25)]',
  'bg-gradient-to-br from-emerald-600/90 to-teal-700/90 border-emerald-400/50 hover:border-orange-400 shadow-[0_0_20px_rgba(16,185,129,0.2)]',
];

function getSessionKey(batchId) {
  return `quiz_session_${batchId}`;
}

export function JoinPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialBatchId = searchParams.get('batch') || '';
  const initialCode = searchParams.get('code') || '';

  const [batchId, setBatchId] = useState(initialBatchId);
  const [roomCodeInput, setRoomCodeInput] = useState(initialCode.toUpperCase());
  const [batch, setBatch] = useState(null);
  const [batchError, setBatchError] = useState('');
  const [loadingBatch, setLoadingBatch] = useState(false);

  // Lead Capture Form State
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [collegeId, setCollegeId] = useState('');
  const [formError, setFormError] = useState('');
  const [submittingForm, setSubmittingForm] = useState(false);

  // Authenticated Student & Live Game State
  const [sessionToken, setSessionToken] = useState('');
  const [student, setStudent] = useState(null);
  const [isConnected, setIsConnected] = useState(false);
  const [gameStatus, setGameStatus] = useState('lobby'); // 'lobby' | 'question' | 'leaderboard' | 'ended'
  const [connectedCount, setConnectedCount] = useState(0);
  const [question, setQuestion] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [answerLocked, setAnswerLocked] = useState(false);
  const [roundResult, setRoundResult] = useState(null);
  const [top5, setTop5] = useState([]);
  const [finalResult, setFinalResult] = useState(null);

  const studentRef = useRef(null);
  const channelRef = useRef(null);
  const tapLockRef = useRef(false);
  const pendingResultRef = useRef(null);

  useEffect(() => {
    studentRef.current = student;
  }, [student]);

  // Resolve batch info from URL ?batch=... or ?code=...
  useEffect(() => {
    let cancelled = false;
    async function resolveBatch() {
      if (!initialBatchId && !initialCode) return;
      setLoadingBatch(true);
      setBatchError('');
      try {
        const res = initialBatchId
          ? await apiRequest(`/api/batches/${encodeURIComponent(initialBatchId)}/public`)
          : await apiRequest(`/api/batches/by-code/${encodeURIComponent(initialCode)}`);
        if (cancelled) return;
        setBatch(res.batch);
        setBatchId(res.batch.id);
        setRoomCodeInput(res.batch.room_code);
        const savedToken = localStorage.getItem(getSessionKey(res.batch.id));
        if (savedToken) {
          setSessionToken(savedToken);
        }
      } catch (err) {
        if (!cancelled) setBatchError(err.message);
      } finally {
        if (!cancelled) setLoadingBatch(false);
      }
    }
    resolveBatch();
    return () => {
      cancelled = true;
    };
  }, [initialBatchId, initialCode]);

  const applySyncState = useCallback(
    (res) => {
      if (!res?.ok) {
        if (res?.error === 'SESSION_NOT_FOUND' && batchId) {
          localStorage.removeItem(getSessionKey(batchId));
          setSessionToken('');
          setStudent(null);
        }
        return;
      }

      setStudent(res.student);
      studentRef.current = res.student;
      if (res.batch) setBatch(res.batch);
      setGameStatus(res.status === 'reveal' ? 'leaderboard' : res.status || 'lobby');

      if (res.status === 'question' && res.question) {
        setQuestion(res.question);
        setRemainingSeconds(res.question.remainingSeconds ?? res.question.timeLimit);
        const already = Boolean(res.alreadyAnswered);
        tapLockRef.current = already;
        setAnswerLocked(already);
        setSelectedIndex(
          res.selectedIndex !== undefined ? res.selectedIndex : null
        );
        setRoundResult(null);
      } else if (
        (res.status === 'leaderboard' || res.status === 'reveal') &&
        res.leaderboardData
      ) {
        setTop5(res.leaderboardData.top5 || []);
        setRoundResult(res.roundResult || null);
        tapLockRef.current = false;
        setAnswerLocked(false);
      } else if (res.status === 'ended' && res.finalResult) {
        setFinalResult(res.finalResult);
        tapLockRef.current = false;
      } else {
        setQuestion(null);
        setRoundResult(null);
        tapLockRef.current = false;
        setAnswerLocked(false);
        setSelectedIndex(null);
      }
    },
    [batchId]
  );

  // Supabase Realtime Connection + Mobile Sleep / Visibility Recovery
  useEffect(() => {
    if (!batchId || !sessionToken) return;
    let disposed = false;

    const performSync = async () => {
      try {
        const res = await apiRequest(`/api/batches/${batchId}/student-sync`, {
          method: 'POST',
          body: { sessionToken },
        });
        if (!disposed) {
          applySyncState(res);
          if (channelRef.current && res?.student) {
            channelRef.current
              .track({
                id: res.student.id,
                name: res.student.name,
                college_id: res.student.college_id,
              })
              .catch(() => {});
          }
        }
        return res;
      } catch (err) {
        if (err.status === 404) {
          localStorage.removeItem(getSessionKey(batchId));
          setSessionToken('');
          setStudent(null);
        }
        return null;
      }
    };

    performSync();

    if (!supabase) return;

    const channel = supabase.channel(`quiz:${batchId}`, {
      config: { presence: { key: sessionToken } },
    });
    channelRef.current = channel;

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState();
        setConnectedCount(Object.keys(state).length);
      })
      .on('broadcast', { event: 'question_started' }, ({ payload }) => {
        tapLockRef.current = false;
        pendingResultRef.current = null;
        setAnswerLocked(false);
        setSelectedIndex(null);
        setRoundResult(null);
        setQuestion(payload);
        setRemainingSeconds(payload.timeLimit);
        setGameStatus('question');
      })
      .on('broadcast', { event: 'question_ended' }, ({ payload }) => {
        setGameStatus('leaderboard');
        setTop5(payload.top5 || []);
        setRemainingSeconds(0);

        const pending = pendingResultRef.current;
        const currentScore =
          pending && pending.questionId === payload.questionId
            ? pending.totalScore
            : studentRef.current?.total_score ?? 0;

        if (pending && pending.questionId === payload.questionId) {
          setStudent((prev) =>
            prev ? { ...prev, total_score: pending.totalScore } : prev
          );
          setRoundResult({
            questionId: payload.questionId,
            correctIndex: payload.correctIndex,
            answered: true,
            selectedIndex: pending.selectedIndex,
            isCorrect: pending.isCorrect,
            pointsEarned: pending.pointsEarned,
            totalScore: pending.totalScore,
          });
        } else {
          setRoundResult({
            questionId: payload.questionId,
            correctIndex: payload.correctIndex,
            answered: false,
            selectedIndex: null,
            isCorrect: false,
            pointsEarned: 0,
            totalScore: currentScore,
          });
        }
      })
      .on('broadcast', { event: 'quiz_ended' }, ({ payload }) => {
        const meId = studentRef.current?.id;
        const myRankEntry = payload.ranks?.find((r) => r.id === meId);
        const totalScore =
          myRankEntry?.total_score ?? studentRef.current?.total_score ?? 0;
        setStudent((prev) => (prev ? { ...prev, total_score: totalScore } : prev));
        setFinalResult({
          rank: myRankEntry?.rank ?? null,
          totalPlayers: payload.totalPlayers ?? 0,
          totalScore,
          name: studentRef.current?.name || '',
          podium: payload.podium || [],
        });
        setGameStatus('ended');
      })
      .on('broadcast', { event: 'returned_to_lobby' }, () => {
        setGameStatus('lobby');
        setQuestion(null);
        setRoundResult(null);
        setFinalResult(null);
        tapLockRef.current = false;
        pendingResultRef.current = null;
        setAnswerLocked(false);
        setSelectedIndex(null);
      })
      .on('broadcast', { event: 'batch_deleted' }, () => {
        localStorage.removeItem(getSessionKey(batchId));
        setSessionToken('');
        setStudent(null);
        setBatch(null);
        setBatchError('This quiz session was closed by the host.');
      })
      .subscribe((subStatus) => {
        if (subStatus === 'SUBSCRIBED') {
          setIsConnected(true);
          if (studentRef.current) {
            channel
              .track({
                id: studentRef.current.id,
                name: studentRef.current.name,
                college_id: studentRef.current.college_id,
              })
              .catch(() => {});
          }
        } else if (
          subStatus === 'CLOSED' ||
          subStatus === 'CHANNEL_ERROR' ||
          subStatus === 'TIMED_OUT'
        ) {
          setIsConnected(false);
        }
      });

    const handleVisibilityOrWake = () => {
      if (document.visibilityState === 'visible') {
        performSync();
      }
    };

    const handleOnline = () => performSync();

    document.addEventListener('visibilitychange', handleVisibilityOrWake);
    window.addEventListener('focus', handleVisibilityOrWake);
    window.addEventListener('online', handleOnline);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityOrWake);
      window.removeEventListener('focus', handleVisibilityOrWake);
      window.removeEventListener('online', handleOnline);
      channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [batchId, sessionToken, applySyncState]);

  // Countdown timer on student phone synced with questionStartTime
  useEffect(() => {
    if (gameStatus !== 'question' || !question) return;
    const tick = () => {
      const elapsed = (Date.now() - question.questionStartTime) / 1000;
      const left = Math.max(0, Math.ceil(question.timeLimit - elapsed));
      setRemainingSeconds(left);
    };
    tick();
    const interval = setInterval(tick, 200);
    return () => clearInterval(interval);
  }, [gameStatus, question]);

  const handleRoomLookup = async (e) => {
    e.preventDefault();
    const code = roomCodeInput.trim().toUpperCase();
    if (!code) return;
    setLoadingBatch(true);
    setBatchError('');
    try {
      const { batch: found } = await apiRequest(
        `/api/batches/by-code/${encodeURIComponent(code)}`
      );
      setBatch(found);
      setBatchId(found.id);
      setSearchParams({ batch: found.id, code: found.room_code });
      const savedToken = localStorage.getItem(getSessionKey(found.id));
      if (savedToken) {
        setSessionToken(savedToken);
      }
    } catch (err) {
      setBatchError(err.message);
    } finally {
      setLoadingBatch(false);
    }
  };

  const handleJoinSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    const cleanName = name.trim();
    const cleanPhone = phone.trim();

    if (!cleanName) {
      setFormError('Please enter your full name.');
      return;
    }
    if (!PHONE_REGEX.test(cleanPhone)) {
      setFormError(
        'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.'
      );
      return;
    }

    setSubmittingForm(true);
    try {
      const res = await apiRequest(`/api/batches/${batchId}/join`, {
        method: 'POST',
        body: {
          name: cleanName,
          phone: cleanPhone,
          college_id: collegeId.trim() || null,
        },
      });

      localStorage.setItem(getSessionKey(batchId), res.student.session_token);
      setStudent(res.student);
      studentRef.current = res.student;
      setSessionToken(res.student.session_token);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleOptionTap = async (idx) => {
    if (
      tapLockRef.current ||
      answerLocked ||
      !question ||
      remainingSeconds <= 0
    ) {
      return;
    }
    tapLockRef.current = true;
    setAnswerLocked(true);
    setSelectedIndex(idx);

    try {
      const ack = await apiRequest(`/api/batches/${batchId}/submit-answer`, {
        method: 'POST',
        body: {
          sessionToken,
          questionId: question.questionId,
          selectedIndex: idx,
        },
      });
      if (ack?.accepted) {
        pendingResultRef.current = {
          questionId: question.questionId,
          selectedIndex: idx,
          isCorrect: Boolean(ack.is_correct),
          pointsEarned: ack.points_earned ?? 0,
          totalScore: ack.total_score ?? studentRef.current?.total_score ?? 0,
        };
      }
    } catch (err) {
      console.warn('Answer submit error:', err.message);
    }
  };

  // 1. Room Code Entry Screen
  if (!batch) {
    return (
      <div className="relative z-10 flex min-h-[100dvh] flex-col justify-between bg-transparent p-4">
        <div className="pt-2 text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/35 bg-zinc-950/75 px-3 py-1 text-xs font-bold text-orange-300 backdrop-blur-md">
            <Flame className="h-3.5 w-3.5 text-orange-400" /> PulseQuiz Live
          </span>
        </div>

        <div className="mx-auto w-full max-w-md space-y-6 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md sm:p-8">
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-amber-500 text-2xl font-black text-zinc-950 shadow-[0_0_25px_rgba(249,115,22,0.5)]">
              P
            </div>
            <h1 className="text-2xl font-extrabold text-white">Join Live Quiz</h1>
            <p className="mt-1 text-sm text-zinc-400">
              Enter the 6-character Room Code shown on the projector
            </p>
          </div>

          {batchError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
              {batchError}
            </div>
          )}

          <form onSubmit={handleRoomLookup} className="space-y-4">
            <input
              type="text"
              maxLength={6}
              value={roomCodeInput}
              onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
              placeholder="A7K9P2"
              className="w-full rounded-2xl border border-zinc-700/90 bg-zinc-900/90 px-4 py-4 text-center font-mono text-2xl font-black tracking-[0.25em] text-white uppercase placeholder-zinc-600 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40 focus:outline-none"
            />
            <button
              type="submit"
              disabled={loadingBatch || roomCodeInput.trim().length < 4}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-orange-600 to-orange-500 px-4 py-4 text-base font-bold text-white shadow-[0_0_20px_rgba(249,115,22,0.4)] transition hover:from-orange-500 hover:to-amber-500 active:scale-95 disabled:opacity-50"
            >
              {loadingBatch ? 'Finding Room...' : 'Continue'}
              <ArrowRight className="h-5 w-5" />
            </button>
          </form>
        </div>

        <p className="pb-1 text-center text-xs text-zinc-500">
          Mobile-optimized real-time quiz arena
        </p>
      </div>
    );
  }

  // 2. Lead Capture Registration Form
  if (!sessionToken) {
    return (
      <div className="relative z-10 flex min-h-[100dvh] flex-col justify-between bg-transparent p-4">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/35 bg-zinc-950/75 px-3 py-1 text-xs font-bold text-orange-300 backdrop-blur-md">
            <Flame className="h-3.5 w-3.5 text-orange-400" /> PulseQuiz
          </span>
          <span className="rounded-full border border-orange-500/35 bg-orange-500/15 px-3 py-1 font-mono text-xs font-bold text-orange-300">
            Room: {batch.room_code}
          </span>
        </div>

        <div className="mx-auto my-4 w-full max-w-md space-y-5 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-5 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md sm:p-7">
          <div className="space-y-1 text-center">
            <h1 className="bg-gradient-to-r from-white via-orange-100 to-orange-400 bg-clip-text text-2xl font-black text-transparent">
              {batch.batch_name}
            </h1>
            <p className="text-sm text-zinc-400">
              Enter your details to enter the arena
            </p>
          </div>

          {formError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
              {formError}
            </div>
          )}

          <form onSubmit={handleJoinSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter your full name"
                className="w-full rounded-xl border border-zinc-700/90 bg-zinc-900/90 px-4 py-3.5 text-base text-white placeholder-zinc-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                10-Digit Mobile Number *
              </label>
              <div className="flex overflow-hidden rounded-xl border border-zinc-700/90 bg-zinc-900/90 focus-within:border-orange-500 focus-within:ring-2 focus-within:ring-orange-500/40">
                <span className="flex items-center border-r border-zinc-800 bg-zinc-950/80 px-3.5 text-base font-semibold text-orange-300">
                  +91
                </span>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  required
                  value={phone}
                  onChange={(e) =>
                    setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))
                  }
                  placeholder="9876543210"
                  className="w-full bg-transparent px-3.5 py-3.5 font-mono text-base text-white placeholder-zinc-600 focus:outline-none"
                />
              </div>
              <p className="mt-1 text-xs text-zinc-500">
                Valid 10-digit Indian mobile number (starts with 6–9)
              </p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                College / Roll ID (Optional)
              </label>
              <input
                type="text"
                value={collegeId}
                onChange={(e) => setCollegeId(e.target.value)}
                placeholder="e.g. 22CS045"
                className="w-full rounded-xl border border-zinc-700/90 bg-zinc-900/90 px-4 py-3.5 text-base text-white placeholder-zinc-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submittingForm}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-orange-600 to-orange-500 px-4 py-4 text-base font-bold text-white shadow-[0_0_25px_rgba(249,115,22,0.4)] transition hover:from-orange-500 hover:to-amber-500 active:scale-95 disabled:opacity-50"
            >
              <UserCheck className="h-5 w-5" />
              {submittingForm ? 'Joining Batch...' : 'Enter Quiz Arena'}
            </button>
          </form>
        </div>

        <p className="text-center text-xs text-zinc-500">
          Your session stays saved if your phone locks
        </p>
      </div>
    );
  }

  const progressPct = question
    ? Math.min(100, Math.max(0, (remainingSeconds / question.timeLimit) * 100))
    : 0;

  // 3. Live Student Arena
  return (
    <div className="relative z-10 flex min-h-[100dvh] flex-col justify-between bg-transparent p-4 text-white">
      <header className="mx-auto flex w-full max-w-xl items-center justify-between gap-2 rounded-2xl border border-orange-500/30 bg-zinc-950/75 px-3.5 py-2.5 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-white">
            {student?.name || 'Connecting...'}
          </p>
          <p className="truncate text-xs text-zinc-400">
            {batch.batch_name} •{' '}
            <span className="font-mono text-orange-300">{batch.room_code}</span>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="rounded-xl border border-orange-500/30 bg-zinc-900/90 px-3 py-1 text-right">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Score
            </span>
            <span className="text-sm font-black tabular-nums text-orange-400">
              {student?.total_score ?? 0}
            </span>
          </div>

          <div
            className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${
              isConnected
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-orange-500/40 bg-orange-500/15 text-orange-300'
            }`}
          >
            {isConnected ? (
              <>
                <Wifi className="h-3.5 w-3.5" /> Live
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5" /> Sync
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center py-4">
        {gameStatus === 'lobby' && (
          <div className="space-y-6 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-7 text-center shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl border border-orange-500/40 bg-orange-500/20 text-orange-300 shadow-[0_0_25px_rgba(249,115,22,0.3)]">
              <Sparkles className="h-8 w-8 animate-pulse" />
            </div>
            <div>
              <h2 className="text-2xl font-extrabold text-white">
                You&apos;re in, {student?.name?.split(' ')[0] || 'Player'}!
              </h2>
              <p className="mt-2 text-sm text-zinc-300">
                Keep this screen open. Questions will launch automatically when
                the host starts the mission.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-orange-500/35 bg-zinc-900/90 px-4 py-2 text-xs font-semibold text-orange-200">
              <span className="h-2 w-2 animate-ping rounded-full bg-orange-400" />
              {connectedCount} players connected
            </div>
          </div>
        )}

        {gameStatus === 'question' && question && (
          <div className="flex flex-1 flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="rounded-xl border border-orange-500/40 bg-orange-500/20 px-3 py-1 text-xs font-bold text-orange-200">
                  Q{question.questionIndex + 1} / {question.totalQuestions}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1 text-base font-black tabular-nums ${
                    remainingSeconds <= 5
                      ? 'animate-pulse border-rose-500/60 bg-rose-500/20 text-rose-300'
                      : 'border-orange-500/40 bg-zinc-950/80 text-orange-300'
                  }`}
                >
                  <Clock className="h-4 w-4 text-orange-400" /> {remainingSeconds}s
                </span>
              </div>

              <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-900/90 ring-1 ring-orange-500/25">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-orange-600 via-orange-500 to-amber-400 shadow-[0_0_15px_rgba(249,115,22,0.75)] transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="rounded-2xl border border-orange-500/30 bg-zinc-950/75 p-4 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md">
                <h2 className="text-lg font-bold leading-snug text-white sm:text-xl">
                  {question.questionText}
                </h2>
              </div>
            </div>

            {answerLocked && (
              <div className="flex items-center justify-center gap-2 rounded-2xl border border-orange-400/50 bg-orange-500/20 px-4 py-3 text-sm font-bold text-orange-100 shadow-[0_0_20px_rgba(249,115,22,0.25)] backdrop-blur-md">
                <Lock className="h-4 w-4 text-orange-300" />
                Answer {selectedIndex !== null ? OPTION_LABELS[selectedIndex] : ''} Locked! Waiting for timer...
              </div>
            )}

            <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
              {question.options.map((opt, idx) => {
                const isSelected = selectedIndex === idx;
                const isDisabled = answerLocked || remainingSeconds <= 0;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => handleOptionTap(idx)}
                    className={`flex min-h-[76px] touch-manipulation items-center gap-3.5 rounded-2xl border px-4 py-3.5 text-left transition-transform active:scale-95 ${
                      BUTTON_STYLES[idx]
                    } ${
                      isDisabled && !isSelected
                        ? 'opacity-35 saturate-50'
                        : ''
                    } ${
                      isSelected
                        ? 'scale-[1.01] ring-4 ring-orange-300 brightness-110 shadow-[0_0_30px_rgba(249,115,22,0.5)]'
                        : ''
                    }`}
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-black/30 text-lg font-black text-white">
                      {OPTION_LABELS[idx]}
                    </span>
                    <span className="text-base font-bold leading-tight">
                      {opt}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {gameStatus === 'leaderboard' && (
          <div className="space-y-4">
            {roundResult && (
              <div
                className={`rounded-3xl border p-5 text-center backdrop-blur-md ${
                  roundResult.isCorrect
                    ? 'border-emerald-400/50 bg-emerald-500/15 shadow-[0_0_25px_rgba(16,185,129,0.2)]'
                    : 'border-orange-500/35 bg-zinc-950/75 shadow-[0_0_25px_rgba(249,115,22,0.15)]'
                }`}
              >
                <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-black/30">
                  {roundResult.isCorrect ? (
                    <CheckCircle2 className="h-7 w-7 text-emerald-400" />
                  ) : (
                    <XCircle className="h-7 w-7 text-rose-400" />
                  )}
                </div>
                <h3 className="text-xl font-extrabold text-white">
                  {roundResult.isCorrect
                    ? `Correct! +${roundResult.pointsEarned} pts`
                    : roundResult.answered
                      ? 'Incorrect! +0 pts'
                      : "Time's Up! +0 pts"}
                </h3>
                <p className="mt-1 text-xs text-zinc-300">
                  Correct option:{' '}
                  <span className="font-bold text-emerald-300">
                    {OPTION_LABELS[roundResult.correctIndex]}
                  </span>{' '}
                  • Total Score:{' '}
                  <span className="font-bold text-orange-300">
                    {roundResult.totalScore}
                  </span>
                </p>
              </div>
            )}

            <div className="space-y-3 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-5 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md">
              <h3 className="flex items-center gap-2 text-base font-bold text-white">
                <Trophy className="h-5 w-5 text-orange-400" /> Top 5 Leaderboard
              </h3>
              <LeaderboardList
                entries={top5}
                highlightStudentId={student?.id}
              />
            </div>
          </div>
        )}

        {gameStatus === 'ended' && finalResult && (
          <div className="space-y-4">
            <div className="rounded-3xl border border-orange-500/40 bg-zinc-950/80 p-7 text-center shadow-[0_0_35px_rgba(249,115,22,0.25)] backdrop-blur-md">
              <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-3xl border border-orange-400/40 bg-orange-500/20 text-amber-300 shadow-[0_0_20px_rgba(249,115,22,0.3)]">
                <Award className="h-9 w-9" />
              </div>
              <p className="text-xs font-bold uppercase tracking-widest text-orange-300">
                Mission Complete
              </p>
              <h2 className="mt-1 text-4xl font-black text-white">
                Rank #{finalResult.rank ?? '—'}
              </h2>
              <p className="mt-1 text-sm text-zinc-300">
                out of {finalResult.totalPlayers} players
              </p>
              <div className="mt-4 inline-flex items-baseline gap-1.5 rounded-2xl border border-orange-500/40 bg-orange-500/15 px-5 py-2.5">
                <span className="text-3xl font-black tabular-nums text-orange-400">
                  {finalResult.totalScore}
                </span>
                <span className="text-xs font-semibold uppercase text-orange-200">
                  Total Points
                </span>
              </div>
            </div>

            <div className="space-y-3 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-5 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md">
              <h3 className="flex items-center gap-2 text-base font-bold text-white">
                <Trophy className="h-5 w-5 text-orange-400" /> Top 3 Podium
              </h3>
              <LeaderboardList
                entries={finalResult.podium || []}
                highlightStudentId={student?.id}
              />
            </div>
          </div>
        )}
      </main>

      <footer className="mx-auto w-full max-w-xl pt-1 text-center text-[11px] text-zinc-500">
        Stay on this tab — scores sync automatically
      </footer>
    </div>
  );
}
