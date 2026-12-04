# PulseQuiz Live — Real-Time Multiplayer Quiz & Lead-Generation Platform

A full-stack, zero-cost production-ready multiplayer quiz application (similar to Kahoot!) engineered for **200+ concurrent mobile players** using Node.js in-memory room state (`activeRooms`), Socket.io, React (Vite + Tailwind CSS), and Supabase PostgreSQL.

## Project Structure

```
.
├── schema.sql              # Complete Supabase PostgreSQL schema + increment_score RPC
├── server/                 # Express + Socket.io + @supabase/supabase-js backend
│   ├── index.js
│   ├── db.js
│   ├── package.json
│   └── .env.example
└── client/                 # React (Vite) + Tailwind CSS + qrcode.react + xlsx frontend
    ├── src/
    ├── package.json
    └── .env.example
```

## 1. Database Setup (Supabase Free Tier)

1. Create a new Supabase project.
2. Open the **SQL Editor**, paste the entire contents of [`schema.sql`](./schema.sql), and run it.
3. Copy your Project URL and `service_role` key into `server/.env`:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`

## 2. Local Development

### Server
```bash
cd server
cp .env.example .env
npm install
npm run dev
```

### Client
```bash
cd client
cp .env.example .env
npm install
npm run dev
```

- **Admin Dashboard:** `http://localhost:5173/admin` (default PIN in `.env.example`: `admin123`)
- **Student Join:** `http://localhost:5173/join`

## 3. $0 Free-Tier Deployment

- **Database:** Supabase Free Tier (PostgreSQL)
- **Backend (`/server`):** Render / Railway / Koyeb Free Web Service (single Node.js process keeps `activeRooms` in RAM without Redis)
- **Frontend (`/client`):** Vercel or Netlify Free Tier (`_redirects` and `vercel.json` included for `/admin` and `/join` SPA routes)
"# pulsequiz-live" 
