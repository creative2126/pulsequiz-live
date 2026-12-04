import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import * as XLSX from 'xlsx';
import {
  ArrowLeft,
  Volume2,
  VolumeX,
  Users,
  Play,
  Eye,
  Trophy,
  Download,
  Clock,
  CheckCircle2,
  Rocket,
  Lock,
  Sparkles,
  BarChart3,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { supabase } from '../lib/supabaseClient';
import {
  playJoinChime,
  playCountdownTick,
  playRevealTone,
  playLeaderboardChord,
} from '../lib/soundEffects';
import { LeaderboardList } from '../components/LeaderboardList';

const SESSION_KEY = 'pulsequiz_admin_password';
const OPTION_LABELS = ['A', 'B', 'C', 'D'];
const OPTION_CARD_COLORS = [
  'from-rose-600/85 to-orange-700/85 border-rose-400/50',
  'from-sky-600/85 to-indigo-700/85 border-sky-400/50',
  'from-amber-500/90 to-orange-600/90 border-amber-300/60',
  'from-emerald-600/85 to-teal-700/85 border-emerald-400/50',
];

export function PresenterPage() {
  const { batchId } = useParams();
  const navigate = useNavigate();

  const expectedEnvPassword = import.meta.env.VITE_ADMIN_PASSWORD || '';
  const [adminPassword, setAdminPassword] = useState(
    () => sessionStorage.getItem(SESSION_KEY) || ''
  );
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [authError, setAuthError] = useState('');

  const [isMuted, setIsMuted] = useState(false);
  const isMutedRef = useRef(false);
  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  const [batchName, setBatchName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [status, setStatus] = useState('lobby'); // 'lobby' | 'question' | 'reveal' | 'leaderboard' | 'ended'
  const [questions, setQuestions] = useState([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(-1);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [connectedCount, setConnectedCount] = useState(0);
  const [connectedPlayers, setConnectedPlayers] = useState([]);
  const [answerCounts, setAnswerCounts] = useState({
    0: 0,
    1: 0,
    2: 0,
    3: 0,
    total: 0,
  });
  const [totalPlayersSnapshot, setTotalPlayersSnapshot] = useState(0);
  const [correctIndex, setCorrectIndex] = useState(null);
  const [top5, setTop5] = useState([]);
  const [finalData, setFinalData] = useState({ podium: [], leaderboard: [] });
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [miniQrDataUrl, setMiniQrDataUrl] = useState('');
  const [stageError, setStageError] = useState('');
  const [exporting, setExporting] = useState(false);

  const prevCountRef = useRef(0);
  const lastTickSecondRef = useRef(null);
  const autoRevealScheduledRef = useRef(false);

  const verifyPassword = useCallback(
    async (pwd) => {
      try {
        if (expectedEnvPassword && pwd !== expectedEnvPassword) {
          throw new Error('Incorrect Admin PIN / Password.');
        }
        await apiRequest('/api/admin/verify', {
          method: 'POST',
          body: { password: pwd },
        });
        sessionStorage.setItem(SESSION_KEY, pwd);
        setAdminPassword(pwd);
        setIsAuthorized(true);
        setAuthError('');
      } catch (err) {
        sessionStorage.removeItem(SESSION_KEY);
        setIsAuthorized(false);
        setAuthError(err.message || 'Authentication failed.');
      }
    },
    [expectedEnvPassword]
  );

  useEffect(() => {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) {
      verifyPassword(saved);
    }
  }, [verifyPassword]);

  const joinUrl = useMemo(() => {
    const origin = window.location.origin;
    if (!batchId || !roomCode) return `${origin}/join`;
    return `${origin}/join?batch=${encodeURIComponent(batchId)}&code=${encodeURIComponent(roomCode)}`;
  }, [batchId, roomCode]);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(joinUrl, {
      width: 300,
      margin: 2,
      color: { dark: '#09090b', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch((err) => console.error('Lobby QR generation error:', err));

    QRCode.toDataURL(joinUrl, {
      width: 120,
      margin: 1,
      color: { dark: '#09090b', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setMiniQrDataUrl(url);
      })
      .catch((err) => console.error('Mini QR generation error:', err));

    return () => {
      cancelled = true;
    };
  }, [joinUrl]);

  const fetchAdminState = useCallback(async () => {
    if (!isAuthorized || !batchId) return;
    try {
      const res = await apiRequest(`/api/batches/${batchId}/admin-state`, {
        method: 'POST',
        adminPassword,
      });
      setStageError('');
      setBatchName(res.batchName || '');
      setRoomCode(res.roomCode || '');
      setStatus(res.status || 'lobby');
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
      setStageError(err.message || 'Failed to connect presenter view.');
    }
  }, [isAuthorized, batchId, adminPassword]);

  // Supabase Realtime Channel (Presence + Broadcast)
  useEffect(() => {
    if (!isAuthorized || !batchId) return;
    fetchAdminState();
    if (!supabase) return;

    const channel = supabase.channel(`quiz:${batchId}`, {
      config: { broadcast: { self: false } },
    });

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState();
        const players = Object.values(state)
          .map((entries) => entries?.[0])
          .filter(Boolean);
        if (players.length > prevCountRef.current) {
          playJoinChime(isMutedRef.current);
        }
        prevCountRef.current = players.length;
        setConnectedCount(players.length);
        setConnectedPlayers(players);
        setTotalPlayersSnapshot((prev) => Math.max(prev, players.length));
      })
      .on('broadcast', { event: 'answer_progress' }, ({ payload }) => {
        if (payload?.answerCounts) {
          setAnswerCounts(payload.answerCounts);
        } else if (typeof payload?.answeredCount === 'number') {
          setAnswerCounts((prev) => ({ ...prev, total: payload.answeredCount }));
        }
      })
      .on('broadcast', { event: 'question_revealed' }, ({ payload }) => {
        setStatus('reveal');
        setCorrectIndex(payload.correctIndex);
        setAnswerCounts(
          payload.answerCounts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 }
        );
        setTop5(payload.top5 || []);
        setRemainingSeconds(0);
        playRevealTone(isMutedRef.current);
      })
      .on('broadcast', { event: 'leaderboard_shown' }, ({ payload }) => {
        setStatus('leaderboard');
        setTop5(payload.top5 || []);
        playLeaderboardChord(isMutedRef.current);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [isAuthorized, batchId, fetchAdminState]);

  const handleRevealAnswer = useCallback(async () => {
    try {
      const res = await apiRequest(`/api/batches/${batchId}/reveal-answer`, {
        method: 'POST',
        adminPassword,
      });
      if (res.alreadyRevealed) return;
      setStatus('reveal');
      setCorrectIndex(res.correctIndex);
      setAnswerCounts(
        res.answerCounts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 }
      );
      setTop5(res.top5 || []);
      setRemainingSeconds(0);
      playRevealTone(isMutedRef.current);
    } catch (err) {
      setStageError(err.message || 'Failed to reveal answer.');
    }
  }, [batchId, adminPassword]);

  // Countdown Timer + Final-5-Second Audio Ticks + Expiry Auto-Reveal
  useEffect(() => {
    if (status !== 'question' || !currentQuestion) return;
    autoRevealScheduledRef.current = false;

    const updateTimer = () => {
      const elapsed = (Date.now() - currentQuestion.questionStartTime) / 1000;
      const left = Math.max(0, Math.ceil(currentQuestion.timeLimit - elapsed));
      setRemainingSeconds(left);

      if (left > 0 && left <= 5 && lastTickSecondRef.current !== left) {
        lastTickSecondRef.current = left;
        playCountdownTick(left, isMutedRef.current);
      }

      if (left <= 0 && !autoRevealScheduledRef.current) {
        autoRevealScheduledRef.current = true;
        handleRevealAnswer();
      }
    };
    updateTimer();
    const interval = setInterval(updateTimer, 200);
    return () => clearInterval(interval);
  }, [status, currentQuestion, handleRevealAnswer]);

  // Auto-End at 100% Answered (1-second visual buffer)
  useEffect(() => {
    if (status !== 'question') return;
    if (
      connectedCount > 0 &&
      answerCounts.total >= connectedCount &&
      !autoRevealScheduledRef.current
    ) {
      autoRevealScheduledRef.current = true;
      const t = setTimeout(() => {
        handleRevealAnswer();
      }, 1000);
      return () => clearTimeout(t);
    }
  }, [status, answerCounts.total, connectedCount, handleRevealAnswer]);

  const handleEndQuiz = useCallback(async () => {
    try {
      const res = await apiRequest(`/api/batches/${batchId}/end-quiz`, {
        method: 'POST',
        adminPassword,
      });
      setStatus('ended');
      setFinalData({
        podium: res.podium || [],
        leaderboard: res.leaderboard || [],
      });
      setRemainingSeconds(0);
      playLeaderboardChord(isMutedRef.current);
    } catch (err) {
      setStageError(err.message || 'Failed to show podium.');
    }
  }, [batchId, adminPassword]);

  const handlePushQuestion = useCallback(
    async (explicitIndex) => {
      setStageError('');
      try {
        const res = await apiRequest(`/api/batches/${batchId}/push-question`, {
          method: 'POST',
          body:
            typeof explicitIndex === 'number'
              ? { questionIndex: explicitIndex }
              : {},
          adminPassword,
        });
        if (res.ended) {
          setStatus('ended');
          setFinalData({
            podium: res.podium || [],
            leaderboard: res.leaderboard || [],
          });
          playLeaderboardChord(isMutedRef.current);
          return;
        }
        const q = res.question;
        autoRevealScheduledRef.current = false;
        lastTickSecondRef.current = null;
        setStatus('question');
        setCurrentQuestion(q);
        setCurrentQuestionIndex(q.questionIndex);
        setCorrectIndex(q.correctIndex);
        setAnswerCounts(
          q.answerCounts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 }
        );
        setTotalPlayersSnapshot(prevCountRef.current);
        setRemainingSeconds(q.timeLimit);
      } catch (err) {
        setStageError(err.message || 'Failed to push question.');
      }
    },
    [batchId, adminPassword]
  );

  const handleShowLeaderboard = useCallback(async () => {
    try {
      const res = await apiRequest(
        `/api/batches/${batchId}/show-leaderboard`,
        {
          method: 'POST',
          adminPassword,
        }
      );
      setStatus('leaderboard');
      setTop5(res.top5 || []);
      playLeaderboardChord(isMutedRef.current);
    } catch (err) {
      setStageError(err.message || 'Failed to show leaderboard.');
    }
  }, [batchId, adminPassword]);

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      const { students: ranked } = await apiRequest(
        `/api/batches/${batchId}/students`,
        { adminPassword }
      );
      const rows = (ranked || []).map((s) => ({
        Rank: s.rank,
        Name: s.name,
        'Phone Number': s.phone,
        'College ID': s.college_id || '',
        'Total Score': s.total_score ?? 0,
        'Joined At': s.created_at
          ? new Date(s.created_at).toLocaleString()
          : '',
      }));

      if (rows.length === 0) {
        rows.push({
          Rank: '',
          Name: 'No students joined yet',
          'Phone Number': '',
          'College ID': '',
          'Total Score': 0,
          'Joined At': '',
        });
      }

      const worksheet = XLSX.utils.json_to_sheet(rows);
      worksheet['!cols'] = [
        { wch: 8 },
        { wch: 24 },
        { wch: 16 },
        { wch: 18 },
        { wch: 14 },
        { wch: 22 },
      ];
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Leads & Scores');
      const safeName = (batchName || 'batch')
        .replace(/[^a-z0-9-_]+/gi, '_')
        .replace(/^_+|_+$/g, '');
      XLSX.writeFile(
        workbook,
        `${safeName}_${roomCode || 'quiz'}_leads.xlsx`
      );
    } catch (err) {
      setStageError(err.message);
    } finally {
      setExporting(false);
    }
  };

  const isLastQuestion =
    questions.length > 0 && currentQuestionIndex >= questions.length - 1;

  // Wireless Clicker & Keyboard Shortcuts (ArrowRight, PageDown, Space)
  useEffect(() => {
    if (!isAuthorized) return;

    const handleKeyDown = (e) => {
      const target = e.target;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (
        e.key === 'ArrowRight' ||
        e.key === 'PageDown' ||
        e.code === 'Space'
      ) {
        e.preventDefault();
        if (status === 'lobby') {
          if (questions.length > 0) handlePushQuestion(0);
        } else if (status === 'question') {
          handleRevealAnswer();
        } else if (status === 'reveal') {
          handleShowLeaderboard();
        } else if (status === 'leaderboard') {
          if (isLastQuestion) {
            handleEndQuiz();
          } else {
            handlePushQuestion();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isAuthorized,
    status,
    questions.length,
    isLastQuestion,
    handlePushQuestion,
    handleRevealAnswer,
    handleShowLeaderboard,
    handleEndQuiz,
  ]);

  if (!isAuthorized) {
    return (
      <div className="relative z-10 flex min-h-[100dvh] items-center justify-center bg-transparent p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            verifyPassword(pinInput);
          }}
          className="w-full max-w-md space-y-5 rounded-3xl border border-orange-500/30 bg-zinc-950/80 p-8 shadow-[0_0_30px_rgba(249,115,22,0.2)] backdrop-blur-md"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-orange-500/40 bg-orange-500/20 text-orange-400">
              <Lock className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">Presenter Access</h1>
              <p className="text-xs text-zinc-400">
                Unlock Admin PIN to launch full-screen Presenter View
              </p>
            </div>
          </div>

          {authError && (
            <div className="rounded-xl border border-red-500/50 bg-red-500/15 px-3.5 py-2.5 text-sm text-red-200">
              {authError}
            </div>
          )}

          <input
            type="password"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Admin password"
            autoFocus
            className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-base text-white placeholder-zinc-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40 focus:outline-none"
          />

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => navigate('/admin')}
              className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm font-semibold text-zinc-300 hover:bg-zinc-800"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={!pinInput}
              className="flex-1 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 px-4 py-3 text-sm font-bold text-white shadow-[0_0_20px_rgba(249,115,22,0.4)] hover:brightness-110 disabled:opacity-50"
            >
              Unlock Presenter
            </button>
          </div>
        </form>
      </div>
    );
  }

  const progressPct = currentQuestion
    ? Math.min(
        100,
        Math.max(0, (remainingSeconds / currentQuestion.timeLimit) * 100)
      )
    : 0;

  return (
    <div className="relative z-10 flex min-h-[100dvh] flex-col justify-between bg-transparent p-4 text-white sm:p-6">
      {/* Presenter Top Bar */}
      <header className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/admin')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-orange-500/25 bg-zinc-950/75 px-3 py-2 text-xs font-semibold text-zinc-300 backdrop-blur-md transition hover:border-orange-400 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-orange-400" /> Exit Presenter
          </button>

          <div className="hidden rounded-xl border border-orange-500/25 bg-zinc-950/75 px-3.5 py-2 backdrop-blur-md sm:block">
            <span className="text-xs text-zinc-400">{batchName || 'Batch'} • </span>
            <span className="font-mono text-xs font-extrabold tracking-widest text-orange-400">
              {roomCode}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="hidden rounded-xl border border-zinc-800 bg-zinc-950/75 px-3 py-2 text-[11px] font-medium text-zinc-400 backdrop-blur-md md:inline-block">
            Clicker / Space / → to advance
          </span>

          <div className="inline-flex items-center gap-2 rounded-xl border border-orange-500/35 bg-zinc-950/80 px-3.5 py-2 backdrop-blur-md">
            <span className="h-2 w-2 animate-ping rounded-full bg-orange-400" />
            <Users className="h-4 w-4 text-orange-400" />
            <span className="text-sm font-black tabular-nums text-orange-300">
              {connectedCount}
            </span>
            <span className="text-xs font-semibold text-zinc-300">
              Pilots in Orbit
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsMuted((m) => !m)}
            aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
            className="inline-flex items-center gap-1.5 rounded-xl border border-orange-500/30 bg-zinc-950/80 px-3 py-2 text-xs font-semibold text-zinc-200 backdrop-blur-md transition hover:border-orange-400"
          >
            {isMuted ? (
              <>
                <VolumeX className="h-4 w-4 text-zinc-400" /> Muted
              </>
            ) : (
              <>
                <Volume2 className="h-4 w-4 text-orange-400" /> Audio On
              </>
            )}
          </button>
        </div>
      </header>

      {stageError && (
        <div className="mx-auto mt-3 w-full max-w-4xl rounded-2xl border border-red-500/50 bg-red-500/15 px-4 py-3 text-sm font-medium text-red-200 backdrop-blur-md">
          {stageError}
        </div>
      )}

      {/* Main Auditorium Stage */}
      <main className="mx-auto my-4 flex w-full max-w-7xl flex-1 flex-col justify-center">
        {/* STAGE A — LIVE LOBBY */}
        {status === 'lobby' && (
          <div className="grid items-center gap-8 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_40px_rgba(249,115,22,0.2)] backdrop-blur-md sm:p-10 lg:grid-cols-12">
            <div className="flex flex-col items-center space-y-5 lg:col-span-5">
              <div
                data-testid="presenter-lobby-qr"
                className="rounded-3xl bg-white p-4 shadow-[0_0_50px_rgba(249,115,22,0.55)]"
              >
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="Scan to Join Quiz"
                    className="block h-[300px] w-[300px] rounded-xl"
                  />
                ) : (
                  <div className="flex h-[300px] w-[300px] items-center justify-center rounded-xl bg-zinc-100 text-sm font-semibold text-zinc-500">
                    Generating QR...
                  </div>
                )}
              </div>

              <div className="w-full max-w-[332px] rounded-2xl border border-orange-500/40 bg-zinc-900/90 px-6 py-4 text-center">
                <span className="block text-xs font-bold uppercase tracking-widest text-zinc-400">
                  Room Code
                </span>
                <span className="mt-1 block font-mono text-5xl font-black tracking-[0.22em] text-orange-400">
                  {roomCode || '------'}
                </span>
                <span className="mt-2 block break-all font-mono text-[11px] text-zinc-400">
                  {joinUrl}
                </span>
              </div>
            </div>

            <div className="flex h-full flex-col justify-between space-y-6 lg:col-span-7">
              <div className="space-y-3">
                <span className="inline-flex items-center gap-2 rounded-full border border-orange-500/40 bg-orange-500/15 px-4 py-1.5 text-xs font-bold uppercase tracking-widest text-orange-300">
                  <Sparkles className="h-4 w-4 text-orange-400" /> Mission Lobby
                </span>
                <h1 className="bg-gradient-to-r from-white via-orange-100 to-orange-400 bg-clip-text text-4xl font-black tracking-tight text-transparent sm:text-5xl">
                  {batchName}
                </h1>
                <p className="text-2xl font-extrabold text-orange-300">
                  {connectedCount} Pilots in Orbit
                </p>
              </div>

              <div className="h-56 overflow-y-auto rounded-2xl border border-orange-500/25 bg-zinc-900/60 p-4">
                {connectedPlayers.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-sm text-zinc-400">
                    Waiting for students to scan the QR code and join...
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2.5">
                    {connectedPlayers.map((p) => (
                      <span
                        key={p.id || p.name}
                        className="inline-flex items-center gap-2 rounded-xl border border-orange-500/35 bg-zinc-950/90 px-3.5 py-2 text-sm font-bold text-white shadow-[0_0_12px_rgba(249,115,22,0.15)]"
                      >
                        <span className="h-2 w-2 rounded-full bg-orange-400" />
                        {p.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4">
                <span className="text-sm font-semibold text-zinc-400">
                  {questions.length} questions loaded
                </span>
                <button
                  type="button"
                  disabled={questions.length === 0}
                  onClick={() => handlePushQuestion(0)}
                  className="inline-flex items-center gap-3 rounded-2xl bg-gradient-to-r from-orange-600 via-orange-500 to-amber-500 px-8 py-4 text-lg font-black text-white shadow-[0_0_35px_rgba(249,115,22,0.55)] transition hover:brightness-110 active:scale-95 disabled:opacity-50"
                >
                  <Play className="h-5 w-5 fill-current" /> Start Quiz (Push Q1)
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STAGE B — ACTIVE QUESTION + Q1 CORNER QR FALLBACK */}
        {status === 'question' && currentQuestion && (
          <div className="relative space-y-6 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_40px_rgba(249,115,22,0.2)] backdrop-blur-md sm:p-10">
            {currentQuestionIndex === 0 && miniQrDataUrl && (
              <div
                data-testid="q1-corner-qr"
                className="flex items-center gap-3 rounded-2xl border border-orange-500/45 bg-zinc-900/95 p-2.5 shadow-[0_0_25px_rgba(249,115,22,0.35)] sm:float-right sm:ml-4"
              >
                <div className="rounded-xl bg-white p-1.5">
                  <img
                    src={miniQrDataUrl}
                    alt="Latecomer Join QR"
                    className="block h-[100px] w-[100px] rounded"
                  />
                </div>
                <div className="pr-2 text-left">
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Late Join
                  </span>
                  <span className="block font-mono text-xl font-black tracking-widest text-orange-400">
                    {roomCode}
                  </span>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="rounded-2xl border border-orange-500/45 bg-orange-500/20 px-4 py-2 text-lg font-black text-orange-200">
                  Q{currentQuestionIndex + 1} / {questions.length}
                </span>
                <div className="rounded-2xl border border-zinc-700 bg-zinc-900/90 px-4 py-2 text-base font-bold text-zinc-200">
                  <span className="text-orange-400 tabular-nums">
                    {answerCounts.total}
                  </span>{' '}
                  / {totalPlayersSnapshot || connectedCount} Answered
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div
                  className={`flex items-center gap-2 rounded-2xl border px-5 py-2.5 text-3xl font-black tabular-nums ${
                    remainingSeconds <= 5
                      ? 'animate-pulse border-rose-500/70 bg-rose-500/25 text-rose-200'
                      : 'border-orange-500/45 bg-orange-500/15 text-orange-200'
                  }`}
                >
                  <Clock className="h-6 w-6 text-orange-400" />
                  {remainingSeconds}s
                </div>

                <button
                  type="button"
                  onClick={handleRevealAnswer}
                  className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 px-5 py-3 text-sm font-black text-zinc-950 shadow-[0_0_20px_rgba(249,115,22,0.4)] transition hover:brightness-110 active:scale-95"
                >
                  <Eye className="h-4 w-4" /> Reveal Answer
                </button>
              </div>
            </div>

            <div className="h-3.5 w-full overflow-hidden rounded-full bg-zinc-900 ring-1 ring-orange-500/25">
              <div
                className="h-full rounded-full bg-gradient-to-r from-orange-600 via-orange-500 to-amber-400 shadow-[0_0_18px_rgba(249,115,22,0.8)] transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <h2 className="clear-both py-4 text-center text-3xl font-black leading-tight text-white sm:text-5xl">
              {currentQuestion.questionText}
            </h2>

            <div className="grid gap-4 sm:grid-cols-2">
              {currentQuestion.options.map((opt, idx) => (
                <div
                  key={idx}
                  className={`flex items-center gap-4 rounded-2xl border bg-gradient-to-r p-6 shadow-xl ${OPTION_CARD_COLORS[idx]}`}
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-black/30 text-xl font-black text-white">
                    {OPTION_LABELS[idx]}
                  </span>
                  <span className="text-xl font-bold text-white sm:text-2xl">
                    {opt}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STAGE D — ANSWER REVEAL + A/B/C/D DISTRIBUTION CHART */}
        {status === 'reveal' && currentQuestion && (
          <div className="space-y-6 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_40px_rgba(249,115,22,0.2)] backdrop-blur-md sm:p-10">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-1 text-xs font-bold uppercase tracking-widest text-emerald-300">
                  Answer Reveal • Q{currentQuestionIndex + 1}
                </span>
                <h2 className="mt-2 text-2xl font-black text-white sm:text-3xl">
                  {currentQuestion.questionText}
                </h2>
              </div>

              <button
                type="button"
                onClick={handleShowLeaderboard}
                className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-orange-600 to-orange-500 px-6 py-3.5 text-base font-black text-white shadow-[0_0_25px_rgba(249,115,22,0.45)] transition hover:brightness-110 active:scale-95"
              >
                <Trophy className="h-5 w-5" /> Show Leaderboard
              </button>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              {currentQuestion.options.map((opt, idx) => {
                const isCorrect = idx === correctIndex;
                return (
                  <div
                    key={idx}
                    className={`flex items-center justify-between gap-3 rounded-2xl border p-4 transition ${
                      isCorrect
                        ? 'border-emerald-400 bg-emerald-500/25 shadow-[0_0_30px_rgba(16,185,129,0.4)]'
                        : 'border-zinc-800 bg-zinc-900/60 opacity-45'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-base font-black ${
                          isCorrect
                            ? 'bg-emerald-400 text-zinc-950'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}
                      >
                        {OPTION_LABELS[idx]}
                      </span>
                      <span className="text-lg font-bold text-white">{opt}</span>
                    </div>
                    {isCorrect && (
                      <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-300" />
                    )}
                  </div>
                );
              })}
            </div>

            <div
              data-testid="distribution-chart"
              className="space-y-4 rounded-2xl border border-orange-500/25 bg-zinc-900/70 p-5"
            >
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-orange-300">
                  <BarChart3 className="h-4 w-4 text-orange-400" /> Response
                  Distribution
                </h3>
                <span className="text-xs font-semibold text-zinc-400">
                  {answerCounts.total} total responses
                </span>
              </div>

              <div className="grid grid-cols-4 items-end gap-4 pt-2 sm:gap-6">
                {OPTION_LABELS.map((label, idx) => {
                  const count = answerCounts[idx] || 0;
                  const pct =
                    answerCounts.total > 0
                      ? Math.round((count / answerCounts.total) * 100)
                      : 0;
                  const isCorrect = idx === correctIndex;
                  return (
                    <div key={label} className="flex flex-col items-center gap-2">
                      <span className="font-mono text-sm font-black text-white">
                        {count}{' '}
                        <span className="text-xs font-semibold text-zinc-400">
                          ({pct}%)
                        </span>
                      </span>
                      <div className="flex h-36 w-full max-w-[90px] items-end overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/90 p-1">
                        <div
                          className={`w-full rounded-lg transition-all duration-500 ${
                            isCorrect
                              ? 'bg-gradient-to-t from-emerald-600 to-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.5)]'
                              : 'bg-gradient-to-t from-orange-700 to-orange-500'
                          }`}
                          style={{ height: `${Math.max(pct, count > 0 ? 10 : 4)}%` }}
                        />
                      </div>
                      <span
                        className={`rounded-lg px-3 py-1 text-sm font-black ${
                          isCorrect
                            ? 'bg-emerald-500/25 text-emerald-300'
                            : 'bg-zinc-800 text-zinc-300'
                        }`}
                      >
                        {label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* STAGE E (PART 1) — TOP 5 LEADERBOARD */}
        {status === 'leaderboard' && (
          <div className="mx-auto w-full max-w-4xl space-y-6 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_40px_rgba(249,115,22,0.2)] backdrop-blur-md sm:p-10">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="text-xs font-bold uppercase tracking-widest text-orange-400">
                  After Question {currentQuestionIndex + 1} of {questions.length}
                </span>
                <h2 className="mt-1 flex items-center gap-2.5 text-3xl font-black text-white">
                  <Trophy className="h-7 w-7 text-orange-400" /> Top 5 Leaderboard
                </h2>
              </div>

              {isLastQuestion ? (
                <button
                  type="button"
                  onClick={handleEndQuiz}
                  className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-orange-600 px-6 py-3.5 text-base font-black text-white shadow-[0_0_30px_rgba(249,115,22,0.5)] transition hover:brightness-110 active:scale-95"
                >
                  <Trophy className="h-5 w-5" /> Show Final Podium
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handlePushQuestion()}
                  className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-orange-600 to-orange-500 px-6 py-3.5 text-base font-black text-white shadow-[0_0_30px_rgba(249,115,22,0.5)] transition hover:brightness-110 active:scale-95"
                >
                  <Rocket className="h-5 w-5" /> Push Next Question
                </button>
              )}
            </div>

            <LeaderboardList entries={top5} />
          </div>
        )}

        {/* STAGE E (PART 2) — FINAL COSMIC PODIUM + EXCEL EXPORT */}
        {status === 'ended' && (
          <div className="space-y-8 rounded-3xl border border-orange-500/35 bg-zinc-950/80 p-6 shadow-[0_0_45px_rgba(249,115,22,0.25)] backdrop-blur-md sm:p-10">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/40 bg-orange-500/20 px-4 py-1 text-xs font-bold uppercase tracking-widest text-orange-300">
                  <Trophy className="h-4 w-4 text-orange-400" /> Final Cosmic
                  Podium
                </span>
                <h2 className="mt-2 bg-gradient-to-r from-white via-orange-100 to-amber-400 bg-clip-text text-3xl font-black text-transparent sm:text-4xl">
                  {batchName} — Champions
                </h2>
              </div>

              <button
                type="button"
                onClick={handleExportExcel}
                disabled={exporting}
                className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-orange-600 to-amber-500 px-5 py-3 text-sm font-black text-white shadow-[0_0_25px_rgba(249,115,22,0.45)] transition hover:brightness-110 active:scale-95 disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                {exporting ? 'Exporting...' : 'Export Batch to Excel (.xlsx)'}
              </button>
            </div>

            <div className="mx-auto grid max-w-4xl items-end gap-5 pt-4 sm:grid-cols-3">
              <div className="order-2 rounded-2xl border border-zinc-400/40 bg-zinc-900/85 p-6 text-center shadow-[0_0_25px_rgba(161,161,170,0.15)] sm:order-1">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-zinc-300/20 text-2xl font-black text-zinc-200">
                  2
                </div>
                <p className="truncate text-xl font-bold text-white">
                  {finalData.podium[1]?.name || '—'}
                </p>
                <p className="text-xs text-zinc-400">
                  {finalData.podium[1]?.college_id || ''}
                </p>
                <p className="mt-3 text-3xl font-black text-orange-400">
                  {finalData.podium[1]?.total_score ?? 0}
                </p>
              </div>

              <div className="order-1 rounded-3xl border border-amber-400/70 bg-gradient-to-b from-orange-500/30 via-amber-500/15 to-zinc-950 p-7 text-center shadow-[0_0_50px_rgba(249,115,22,0.45)] sm:order-2 sm:-translate-y-5">
                <div className="mx-auto mb-3 flex h-16 w-16 animate-bounce items-center justify-center rounded-2xl bg-amber-400/25 text-amber-300 shadow-[0_0_25px_rgba(251,191,36,0.45)]">
                  <Trophy className="h-9 w-9" />
                </div>
                <p className="truncate text-2xl font-black text-white">
                  {finalData.podium[0]?.name || '—'}
                </p>
                <p className="text-xs text-orange-200/80">
                  {finalData.podium[0]?.college_id || ''}
                </p>
                <p className="mt-3 text-4xl font-black text-amber-300">
                  {finalData.podium[0]?.total_score ?? 0}
                </p>
              </div>

              <div className="order-3 rounded-2xl border border-orange-500/40 bg-zinc-900/85 p-6 text-center shadow-[0_0_25px_rgba(249,115,22,0.2)]">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-orange-500/20 text-2xl font-black text-orange-300">
                  3
                </div>
                <p className="truncate text-xl font-bold text-white">
                  {finalData.podium[2]?.name || '—'}
                </p>
                <p className="text-xs text-zinc-400">
                  {finalData.podium[2]?.college_id || ''}
                </p>
                <p className="mt-3 text-3xl font-black text-orange-400">
                  {finalData.podium[2]?.total_score ?? 0}
                </p>
              </div>
            </div>

            {finalData.leaderboard.length > 0 && (
              <div className="overflow-hidden rounded-2xl border border-orange-500/25 bg-zinc-950/80">
                <div className="border-b border-zinc-800 px-5 py-3 text-sm font-semibold text-white">
                  Full Rankings ({finalData.leaderboard.length} players)
                </div>
                <div className="max-h-64 overflow-x-auto overflow-y-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="sticky top-0 bg-zinc-900 text-xs uppercase text-zinc-400">
                      <tr>
                        <th className="px-4 py-2.5">Rank</th>
                        <th className="px-4 py-2.5">Name</th>
                        <th className="px-4 py-2.5">College ID</th>
                        <th className="px-4 py-2.5 text-right">Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/80">
                      {finalData.leaderboard.map((s) => (
                        <tr key={s.id}>
                          <td className="px-4 py-2 font-bold text-orange-300">
                            #{s.rank}
                          </td>
                          <td className="px-4 py-2 font-medium text-white">
                            {s.name}
                          </td>
                          <td className="px-4 py-2 text-zinc-400">
                            {s.college_id || '—'}
                          </td>
                          <td className="px-4 py-2 text-right font-bold text-orange-400">
                            {s.total_score}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
