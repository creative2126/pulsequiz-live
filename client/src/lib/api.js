import { io } from 'socket.io-client';

export const API_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:3001'
).replace(/\/+$/, '');

export const SOCKET_URL = (
  import.meta.env.VITE_SOCKET_URL || API_URL
).replace(/\/+$/, '');

export function createSocket() {
  return io(SOCKET_URL, {
    autoConnect: false,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 4000,
  });
}

export async function apiRequest(
  path,
  { method = 'GET', body, adminPassword } = {}
) {
  const url = `${API_URL}${path}`;
  const headers = { 'Content-Type': 'application/json' };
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
      `Cannot reach backend server at ${API_URL}. (${networkErr.message || 'Network error'})`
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
