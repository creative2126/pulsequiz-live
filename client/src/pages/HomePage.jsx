import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Flame, ShieldCheck, ArrowRight, Smartphone } from 'lucide-react';

export function HomePage() {
  const [code, setCode] = useState('');
  const navigate = useNavigate();

  const handleJoin = (e) => {
    e.preventDefault();
    const clean = code.trim().toUpperCase();
    if (!clean) {
      navigate('/join');
      return;
    }
    navigate(`/join?code=${encodeURIComponent(clean)}`);
  };

  return (
    <div className="relative z-10 flex min-h-[100dvh] flex-col items-center justify-center bg-transparent p-4 text-white">
      <div className="w-full max-w-xl space-y-8 text-center">
        <div className="space-y-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/40 bg-orange-500/15 px-3.5 py-1 text-xs font-bold tracking-wide text-orange-300 shadow-[0_0_20px_rgba(249,115,22,0.25)]">
            <Flame className="h-3.5 w-3.5 text-orange-400" /> Real-Time Cosmic Quiz Arena
          </span>
          <h1 className="bg-gradient-to-r from-white via-orange-100 to-orange-400 bg-clip-text text-4xl font-black tracking-tight text-transparent sm:text-5xl">
            PulseQuiz Live
          </h1>
          <p className="mx-auto max-w-md text-sm text-zinc-300 sm:text-base">
            Fast mobile-first quiz battles with instant QR join, speed-based
            scoring, and live batch lead capture.
          </p>
        </div>

        <form
          onSubmit={handleJoin}
          className="space-y-4 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-6 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md"
        >
          <div className="flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-300">
            <Smartphone className="h-4 w-4 text-orange-400" /> Student Quick Join
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="ROOM CODE"
              className="flex-1 rounded-2xl border border-zinc-700/90 bg-zinc-900/90 px-4 py-3.5 text-center font-mono text-lg font-bold tracking-[0.25em] text-white uppercase placeholder-zinc-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-orange-600 to-orange-500 px-6 py-3.5 text-base font-bold text-white shadow-[0_0_20px_rgba(249,115,22,0.35)] transition hover:from-orange-500 hover:to-amber-500 active:scale-95"
            >
              Join Quiz <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>

        <div>
          <Link
            to="/admin"
            className="inline-flex items-center gap-2 rounded-xl border border-orange-500/30 bg-zinc-950/75 px-4 py-2.5 text-xs font-semibold text-zinc-200 backdrop-blur-md transition hover:border-orange-400 hover:text-orange-200"
          >
            <ShieldCheck className="h-4 w-4 text-orange-400" /> Open Admin
            Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
