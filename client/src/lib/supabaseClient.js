import { createClient } from '@supabase/supabase-js';

const DEFAULT_SUPABASE_URL = 'https://gruapaizgnzfmusxmuct.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdydWFwYWl6Z256Zm11c3htdWN0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNTUyMzQsImV4cCI6MjExMTkzMTIzNH0.ZmLTvwFRp1oRT563hFHcz7X9BZu79JbC3okXkOJIczs';

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
export const SUPABASE_ANON_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: {
    params: {
      eventsPerSecond: 20,
    },
  },
});
