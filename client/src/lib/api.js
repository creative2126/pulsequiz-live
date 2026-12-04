import { SUPABASE_ANON_KEY, SUPABASE_URL } from './supabaseClient';

const DEFAULT_API_URL = `${SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/quiz-api`;

export const API_URL = (
  import.meta.env.VITE_API_URL || DEFAULT_API_URL
).replace(/\/+$/, '');

export async function apiRequest(
  path,
  { method = 'GET', body, adminPassword } = {}
) {
  const url = `${API_URL}${path}`;
  const headers = { 'Content-Type': 'application/json' };
  if (SUPABASE_ANON_KEY) {
    headers.apikey = SUPABASE_ANON_KEY;
    headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  }
  if (adminPassword !== undefined) {
    headers['x-admin-password'] = adminPassword;
  }

  console.log(`[API] ${method} ${url}`);

  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (networkErr) {
    console.error(`[API Network Error] ${method} ${url}:`, networkErr);
    throw new Error(
      `Cannot reach backend API at ${API_URL}. (${networkErr.message || 'Network error'})`
    );
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data.error || `Request failed with HTTP ${res.status}`;
    console.error(`[API HTTP Error] ${method} ${url} -> ${res.status}:`, data);
    const err = new Error(message);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}
