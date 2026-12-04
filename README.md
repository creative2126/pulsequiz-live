# PulseQuiz Live — Real-Time Multiplayer Quiz & Lead-Generation Platform

A full-stack, zero-cost production-ready multiplayer quiz application (similar to Kahoot!) running **100% on Vercel (Frontend) + Supabase (PostgreSQL + Edge Functions + Realtime)**.

## Architecture ($0 Free Tier)

- **Frontend (`/client`):** React (Vite) + Tailwind CSS + `lucide-react` + `qrcode` + `xlsx` + `@supabase/supabase-js` (deployed on **Vercel**).
- **Backend (`supabase/functions/quiz-api`):** **Supabase Edge Function** handling Admin auth, batch/question CRUD, bulk CSV/Excel import, lead capture, and live quiz transitions (`push-question`, `reveal-answer`, `show-leaderboard`, `end-quiz`, `student-sync`, `submit-answer`).
- **Database & Realtime (`schema.sql`):** **Supabase PostgreSQL** (`batches`, `students`, `questions`, `responses`, `batch_live_state`, `increment_score`, and atomic `submit_quiz_answer` RPC) + **Supabase Realtime** (Broadcast + Presence).

## Deploying Frontend to Vercel

1. Log in to Vercel CLI once:
   ```powershell
   vercel login
   ```
2. Deploy `/client` and configure these Environment Variables in Vercel Project Settings:
   - `VITE_API_URL` = `https://<your-project-ref>.supabase.co/functions/v1/quiz-api`
   - `VITE_SUPABASE_URL` = `https://<your-project-ref>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = `<your-supabase-anon-key>`
   - `VITE_ADMIN_PASSWORD` = `admin123` *(must match your `ADMIN_PASSWORD` Supabase secret)*
3. Run production deploy:
   ```powershell
   cd client
   vercel --prod
   ```
