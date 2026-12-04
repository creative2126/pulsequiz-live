import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ADMIN_PASSWORD = Deno.env.get('ADMIN_PASSWORD') || '';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PHONE_REGEX = /^[6-9]\d{9}$/;

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-admin-password',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function isAdminAuthorized(req: Request) {
  if (!ADMIN_PASSWORD) return true;
  const provided = req.headers.get('x-admin-password') || '';
  return provided === ADMIN_PASSWORD;
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

function validateQuestionPayload(body: any) {
  const text = String(body?.question_text || '').trim();
  if (!text) throw { status: 400, message: 'Question text is required.' };

  if (!Array.isArray(body?.options) || body.options.length !== 4) {
    throw { status: 400, message: 'Exactly 4 options are required.' };
  }
  const cleanOptions = body.options.map((o: unknown) => String(o ?? '').trim());
  if (cleanOptions.some((o: string) => !o)) {
    throw { status: 400, message: 'All 4 options must be non-empty.' };
  }

  const correctIdx = Number(body?.correct_index);
  if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx > 3) {
    throw {
      status: 400,
      message: 'Correct answer index must be between 0 and 3.',
    };
  }

  const limit = Number(body?.time_limit ?? 15);
  if (!Number.isInteger(limit) || limit < 5 || limit > 180) {
    throw {
      status: 400,
      message: 'Time limit must be an integer between 5 and 180 seconds.',
    };
  }

  return {
    question_text: text,
    options: cleanOptions,
    correct_index: correctIdx,
    time_limit: limit,
  };
}

async function broadcastRealtime(batchId: string, event: string, payload: unknown) {
  try {
    const res = await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            topic: `quiz:${batchId}`,
            event,
            payload,
          },
        ],
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      console.error('Broadcast failed:', res.status, txt);
    }
  } catch (err) {
    console.error('Broadcast exception:', err);
  }
}

async function getOrCreateLiveState(batchId: string) {
  const { data: existing } = await supabase
    .from('batch_live_state')
    .select('*')
    .eq('batch_id', batchId)
    .maybeSingle();

  if (existing) return existing;

  const { data: inserted, error } = await supabase
    .from('batch_live_state')
    .upsert({ batch_id: batchId, status: 'lobby' })
    .select()
    .single();

  if (error) throw { status: 500, message: error.message };
  return inserted;
}

async function getBatchQuestions(batchId: string) {
  const { data, error } = await supabase
    .from('questions')
    .select('*')
    .eq('batch_id', batchId)
    .order('created_at', { ascending: true });

  if (error) throw { status: 500, message: error.message };
  return data || [];
}

async function getRankedStudents(batchId: string, limit?: number) {
  let query = supabase
    .from('students')
    .select('id, name, phone, college_id, total_score, created_at')
    .eq('batch_id', batchId)
    .order('total_score', { ascending: false })
    .order('created_at', { ascending: true });

  if (limit) query = query.limit(limit);

  const { data, error } = await query;
  if (error) throw { status: 500, message: error.message };
  return (data || []).map((s, idx) => ({ rank: idx + 1, ...s }));
}

function sanitizePublicLeaderboard(rows: any[]) {
  return rows.map((r) => ({
    rank: r.rank,
    id: r.id,
    name: r.name,
    college_id: r.college_id,
    total_score: r.total_score,
  }));
}

function formatQuestionPayload(q: any, index: number, total: number, startedAtIso: string) {
  const startMs = new Date(startedAtIso).getTime();
  const remainingSeconds = Math.max(
    0,
    Math.ceil((q.time_limit * 1000 - (Date.now() - startMs)) / 1000)
  );
  return {
    questionId: q.id,
    questionText: q.question_text,
    options: q.options,
    timeLimit: q.time_limit,
    questionIndex: index,
    totalQuestions: total,
    questionStartTime: startMs,
    remainingSeconds,
  };
}

async function endQuizFlow(batchId: string) {
  const { error } = await supabase
    .from('batch_live_state')
    .upsert({
      batch_id: batchId,
      status: 'ended',
      updated_at: new Date().toISOString(),
    });
  if (error) throw { status: 500, message: error.message };

  const fullRanked = await getRankedStudents(batchId);
  const publicPodium = sanitizePublicLeaderboard(fullRanked.slice(0, 3));
  const ranks = fullRanked.map((s) => ({
    id: s.id,
    rank: s.rank,
    total_score: s.total_score,
  }));

  await broadcastRealtime(batchId, 'quiz_ended', {
    podium: publicPodium,
    totalPlayers: fullRanked.length,
    ranks,
  });

  return {
    ok: true,
    podium: publicPodium,
    leaderboard: fullRanked,
    totalPlayers: fullRanked.length,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const path =
      url.pathname.replace(/^(\/functions\/v1)?\/quiz-api/, '') || '/';
    const method = req.method;

    // 1. Health
    if (method === 'GET' && path === '/api/health') {
      return json({ ok: true, dbMode: 'supabase-edge', activeRoomsCount: 0 });
    }

    // 2. Admin Verify
    if (method === 'POST' && path === '/api/admin/verify') {
      const body = await req.json().catch(() => ({}));
      if (ADMIN_PASSWORD && body?.password !== ADMIN_PASSWORD) {
        return json({ ok: false, error: 'Invalid admin password.' }, 401);
      }
      return json({ ok: true });
    }

    // 3. List Batches (Admin)
    if (method === 'GET' && path === '/api/batches') {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const { data: batches, error } = await supabase
        .from('batches')
        .select(
          'id, batch_name, room_code, created_at, students(count), questions(count)'
        )
        .order('created_at', { ascending: false });

      if (error) throw { status: 500, message: error.message };
      return json({
        batches: (batches || []).map((b: any) => ({
          id: b.id,
          batch_name: b.batch_name,
          room_code: b.room_code,
          created_at: b.created_at,
          student_count: b.students?.[0]?.count ?? 0,
          question_count: b.questions?.[0]?.count ?? 0,
        })),
      });
    }

    // 4. Create Batch (Admin)
    if (method === 'POST' && path === '/api/batches') {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const body = await req.json().catch(() => ({}));
      const cleanName = String(body?.batch_name || '').trim();
      if (!cleanName) return json({ error: 'Batch name is required.' }, 400);

      for (let attempt = 0; attempt < 5; attempt++) {
        const roomCode = generateRoomCode();
        const { data, error } = await supabase
          .from('batches')
          .insert({ batch_name: cleanName, room_code: roomCode })
          .select()
          .single();

        if (!error && data) {
          await supabase
            .from('batch_live_state')
            .upsert({ batch_id: data.id, status: 'lobby' });
          return json(
            { batch: { ...data, student_count: 0, question_count: 0 } },
            201
          );
        }
        if (error?.code === '23505') continue;
        throw { status: 500, message: error?.message || 'Create batch failed.' };
      }
      return json({ error: 'Failed to generate unique room code.' }, 500);
    }

    // 5. Lookup Batch by Room Code (Public)
    const byCodeMatch = path.match(/^\/api\/batches\/by-code\/([^/]+)$/);
    if (method === 'GET' && byCodeMatch) {
      const code = decodeURIComponent(byCodeMatch[1]).trim().toUpperCase();
      const { data, error } = await supabase
        .from('batches')
        .select('id, batch_name, room_code, created_at')
        .eq('room_code', code)
        .maybeSingle();

      if (error) throw { status: 500, message: error.message };
      if (!data) {
        return json({ error: 'Invalid room code. Batch not found.' }, 404);
      }
      return json({ batch: data });
    }

    // 6. Public Batch Info
    const publicBatchMatch = path.match(/^\/api\/batches\/([^/]+)\/public$/);
    if (method === 'GET' && publicBatchMatch) {
      const batchId = decodeURIComponent(publicBatchMatch[1]);
      const { data, error } = await supabase
        .from('batches')
        .select('id, batch_name, room_code, created_at')
        .eq('id', batchId)
        .maybeSingle();

      if (error) throw { status: 500, message: error.message };
      if (!data) return json({ error: 'Quiz batch not found.' }, 404);
      return json({ batch: data });
    }

    // 7. Delete Batch (Admin)
    const batchIdMatch = path.match(/^\/api\/batches\/([^/]+)$/);
    if (method === 'DELETE' && batchIdMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(batchIdMatch[1]);
      await broadcastRealtime(batchId, 'batch_deleted', {});
      const { error } = await supabase.from('batches').delete().eq('id', batchId);
      if (error) throw { status: 500, message: error.message };
      return json({ ok: true });
    }

    // 8. List / Create Questions (Admin)
    const batchQuestionsMatch = path.match(/^\/api\/batches\/([^/]+)\/questions$/);
    if (batchQuestionsMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(batchQuestionsMatch[1]);

      if (method === 'GET') {
        const questions = await getBatchQuestions(batchId);
        return json({ questions });
      }
      if (method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const clean = validateQuestionPayload(body);
        const { data, error } = await supabase
          .from('questions')
          .insert({ batch_id: batchId, ...clean })
          .select()
          .single();
        if (error) throw { status: 500, message: error.message };
        return json({ question: data }, 201);
      }
    }

    // 9. Bulk Create Questions (Admin)
    const bulkQuestionsMatch = path.match(
      /^\/api\/batches\/([^/]+)\/questions\/bulk$/
    );
    if (method === 'POST' && bulkQuestionsMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(bulkQuestionsMatch[1]);
      const body = await req.json().catch(() => ({}));
      const items = body?.questions;
      if (!Array.isArray(items) || items.length === 0) {
        return json({ error: 'At least one valid question is required.' }, 400);
      }

      const validRows = items.map((item, idx) => {
        try {
          const clean = validateQuestionPayload(item);
          return { batch_id: batchId, ...clean };
        } catch (err: any) {
          throw { status: 400, message: `Row ${idx + 1}: ${err.message}` };
        }
      });

      const { data, error } = await supabase
        .from('questions')
        .insert(validRows)
        .select();
      if (error) throw { status: 500, message: error.message };
      return json(
        { questions: data || [], insertedCount: (data || []).length },
        201
      );
    }

    // 10. Update / Delete Single Question (Admin)
    const questionIdMatch = path.match(/^\/api\/questions\/([^/]+)$/);
    if (questionIdMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const questionId = decodeURIComponent(questionIdMatch[1]);

      if (method === 'PUT') {
        const body = await req.json().catch(() => ({}));
        const clean = validateQuestionPayload(body);
        const { data, error } = await supabase
          .from('questions')
          .update(clean)
          .eq('id', questionId)
          .select()
          .single();
        if (error) throw { status: 500, message: error.message };
        return json({ question: data });
      }
      if (method === 'DELETE') {
        const { error } = await supabase
          .from('questions')
          .delete()
          .eq('id', questionId);
        if (error) throw { status: 500, message: error.message };
        return json({ ok: true });
      }
    }

    // 11. List Students Ranked (Admin)
    const studentsMatch = path.match(/^\/api\/batches\/([^/]+)\/students$/);
    if (method === 'GET' && studentsMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(studentsMatch[1]);
      const students = await getRankedStudents(batchId);
      return json({ students });
    }

    // 12. Student Registration / Lead Capture (Public)
    const joinMatch = path.match(/^\/api\/batches\/([^/]+)\/join$/);
    if (method === 'POST' && joinMatch) {
      const batchId = decodeURIComponent(joinMatch[1]);
      const body = await req.json().catch(() => ({}));
      const cleanName = String(body?.name || '').trim();
      const cleanPhone = String(body?.phone || '').trim();
      const cleanCollegeId = body?.college_id
        ? String(body.college_id).trim()
        : null;

      if (!cleanName) return json({ error: 'Full name is required.' }, 400);
      if (!PHONE_REGEX.test(cleanPhone)) {
        return json(
          {
            error:
              'Enter a valid 10-digit Indian mobile number (must start with 6, 7, 8, or 9).',
            code: 'INVALID_PHONE',
          },
          400
        );
      }

      const { data: batch } = await supabase
        .from('batches')
        .select('id, batch_name, room_code, created_at')
        .eq('id', batchId)
        .maybeSingle();

      if (!batch) return json({ error: 'Quiz batch not found.' }, 404);

      const { data: student, error } = await supabase
        .from('students')
        .insert({
          batch_id: batchId,
          name: cleanName,
          phone: cleanPhone,
          college_id: cleanCollegeId,
        })
        .select()
        .single();

      if (error) {
        if (error.code === '23505') {
          return json(
            {
              error: 'This phone number is already registered in this batch.',
              code: 'DUPLICATE_PHONE',
            },
            409
          );
        }
        if (error.code === '23514') {
          return json(
            {
              error:
                'Enter a valid 10-digit Indian mobile number (must start with 6, 7, 8, or 9).',
              code: 'INVALID_PHONE',
            },
            400
          );
        }
        throw { status: 500, message: error.message };
      }

      return json({ student, batch }, 201);
    }

    // 13. Admin Live State (Presenter / Projector Sync)
    const adminStateMatch = path.match(/^\/api\/batches\/([^/]+)\/admin-state$/);
    if (method === 'POST' && adminStateMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(adminStateMatch[1]);

      const { data: batch } = await supabase
        .from('batches')
        .select('id, batch_name, room_code')
        .eq('id', batchId)
        .maybeSingle();
      if (!batch) return json({ error: 'Batch not found.' }, 404);

      const live = await getOrCreateLiveState(batchId);
      const questions = await getBatchQuestions(batchId);
      const activeQ = live.current_question_id
        ? questions.find((q) => q.id === live.current_question_id) ||
          questions[live.current_question_index] ||
          null
        : null;

      const top5 = sanitizePublicLeaderboard(await getRankedStudents(batchId, 5));
      const finalLeaderboard =
        live.status === 'ended' ? await getRankedStudents(batchId) : [];

      return json({
        ok: true,
        batchId: batch.id,
        batchName: batch.batch_name,
        roomCode: batch.room_code,
        status: live.status,
        questions,
        currentQuestionIndex: live.current_question_index,
        currentQuestion:
          activeQ && live.question_started_at
            ? {
                ...formatQuestionPayload(
                  activeQ,
                  live.current_question_index,
                  questions.length,
                  live.question_started_at
                ),
                correctIndex: activeQ.correct_index,
              }
            : null,
        answerCounts: live.answer_counts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 },
        top5,
        finalLeaderboard,
      });
    }

    // 14. Admin Push Question
    const pushQMatch = path.match(/^\/api\/batches\/([^/]+)\/push-question$/);
    if (method === 'POST' && pushQMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(pushQMatch[1]);
      const body = await req.json().catch(() => ({}));

      const questions = await getBatchQuestions(batchId);
      if (questions.length === 0) {
        return json(
          { error: 'No questions found in this batch. Add questions first.' },
          400
        );
      }

      const live = await getOrCreateLiveState(batchId);
      const nextIdx =
        typeof body?.questionIndex === 'number'
          ? body.questionIndex
          : (live.current_question_index ?? -1) + 1;

      if (nextIdx < 0 || nextIdx >= questions.length) {
        const ended = await endQuizFlow(batchId);
        return json({ ...ended, ended: true });
      }

      const q = questions[nextIdx];
      const startedAtIso = new Date().toISOString();
      const zeroCounts = { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 };

      const { error } = await supabase.from('batch_live_state').upsert({
        batch_id: batchId,
        status: 'question',
        current_question_index: nextIdx,
        current_question_id: q.id,
        question_started_at: startedAtIso,
        answer_counts: zeroCounts,
        updated_at: startedAtIso,
      });
      if (error) throw { status: 500, message: error.message };

      const studentPayload = formatQuestionPayload(
        q,
        nextIdx,
        questions.length,
        startedAtIso
      );

      await broadcastRealtime(batchId, 'question_started', studentPayload);

      return json({
        ok: true,
        questionIndex: nextIdx,
        question: {
          ...studentPayload,
          correctIndex: q.correct_index,
          answerCounts: zeroCounts,
        },
      });
    }

    // 15. Admin Reveal Answer
    const revealMatch = path.match(/^\/api\/batches\/([^/]+)\/reveal-answer$/);
    if (method === 'POST' && revealMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(revealMatch[1]);

      const live = await getOrCreateLiveState(batchId);
      if (live.status !== 'question') {
        return json({ ok: true, alreadyRevealed: true });
      }

      const questions = await getBatchQuestions(batchId);
      const q =
        questions.find((item) => item.id === live.current_question_id) ||
        questions[live.current_question_index];
      if (!q) return json({ error: 'Active question not found.' }, 404);

      const { error } = await supabase
        .from('batch_live_state')
        .update({ status: 'reveal', updated_at: new Date().toISOString() })
        .eq('batch_id', batchId);
      if (error) throw { status: 500, message: error.message };

      const top5 = sanitizePublicLeaderboard(await getRankedStudents(batchId, 5));
      const payload = {
        questionId: q.id,
        correctIndex: q.correct_index,
        answerCounts: live.answer_counts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 },
        top5,
        questionIndex: live.current_question_index,
        totalQuestions: questions.length,
        isLastQuestion: live.current_question_index >= questions.length - 1,
      };

      await Promise.all([
        broadcastRealtime(batchId, 'question_revealed', payload),
        broadcastRealtime(batchId, 'question_ended', payload),
      ]);

      return json({ ok: true, ...payload });
    }

    // 16. Admin Show Leaderboard
    const lbMatch = path.match(/^\/api\/batches\/([^/]+)\/show-leaderboard$/);
    if (method === 'POST' && lbMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(lbMatch[1]);

      const live = await getOrCreateLiveState(batchId);
      const questions = await getBatchQuestions(batchId);
      const q =
        questions.find((item) => item.id === live.current_question_id) ||
        questions[live.current_question_index];

      const wasQuestion = live.status === 'question';
      const { error } = await supabase
        .from('batch_live_state')
        .update({ status: 'leaderboard', updated_at: new Date().toISOString() })
        .eq('batch_id', batchId);
      if (error) throw { status: 500, message: error.message };

      const top5 = sanitizePublicLeaderboard(await getRankedStudents(batchId, 5));
      const payload = {
        questionId: q?.id ?? null,
        correctIndex: q?.correct_index ?? null,
        answerCounts: live.answer_counts || { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 },
        top5,
        questionIndex: live.current_question_index,
        totalQuestions: questions.length,
        isLastQuestion: live.current_question_index >= questions.length - 1,
      };

      const sends = [broadcastRealtime(batchId, 'leaderboard_shown', payload)];
      if (wasQuestion) {
        sends.push(broadcastRealtime(batchId, 'question_ended', payload));
      }
      await Promise.all(sends);

      return json({ ok: true, ...payload });
    }

    // 17. Admin End Quiz (Final Podium)
    const endMatch = path.match(/^\/api\/batches\/([^/]+)\/end-quiz$/);
    if (method === 'POST' && endMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(endMatch[1]);
      const result = await endQuizFlow(batchId);
      return json(result);
    }

    // 18. Admin Reset to Lobby
    const resetMatch = path.match(/^\/api\/batches\/([^/]+)\/reset-lobby$/);
    if (method === 'POST' && resetMatch) {
      if (!isAdminAuthorized(req)) return json({ error: 'Unauthorized' }, 401);
      const batchId = decodeURIComponent(resetMatch[1]);
      const { error } = await supabase.from('batch_live_state').upsert({
        batch_id: batchId,
        status: 'lobby',
        current_question_index: -1,
        current_question_id: null,
        question_started_at: null,
        answer_counts: { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 },
        updated_at: new Date().toISOString(),
      });
      if (error) throw { status: 500, message: error.message };
      await broadcastRealtime(batchId, 'returned_to_lobby', {});
      return json({ ok: true });
    }

    // 19. Student Sync (Wake / Refresh / Join Recovery)
    const syncMatch = path.match(/^\/api\/batches\/([^/]+)\/student-sync$/);
    if (method === 'POST' && syncMatch) {
      const batchId = decodeURIComponent(syncMatch[1]);
      const body = await req.json().catch(() => ({}));
      const sessionToken = body?.sessionToken;
      if (!sessionToken) {
        return json({ ok: false, error: 'MISSING_CREDENTIALS' }, 400);
      }

      const { data: student } = await supabase
        .from('students')
        .select('id, batch_id, name, phone, college_id, total_score')
        .eq('batch_id', batchId)
        .eq('session_token', sessionToken)
        .maybeSingle();

      if (!student) {
        return json({ ok: false, error: 'SESSION_NOT_FOUND' }, 404);
      }

      const { data: batch } = await supabase
        .from('batches')
        .select('id, batch_name, room_code')
        .eq('id', batchId)
        .maybeSingle();
      if (!batch) return json({ ok: false, error: 'BATCH_NOT_FOUND' }, 404);

      const live = await getOrCreateLiveState(batchId);
      const questions = await getBatchQuestions(batchId);
      const q = live.current_question_id
        ? questions.find((item) => item.id === live.current_question_id) ||
          questions[live.current_question_index]
        : null;

      const base = {
        ok: true,
        status: live.status,
        batch,
        student,
      };

      if (live.status === 'question' && q && live.question_started_at) {
        const { data: existingResp } = await supabase
          .from('responses')
          .select('selected_index')
          .eq('student_id', student.id)
          .eq('question_id', q.id)
          .maybeSingle();

        return json({
          ...base,
          question: formatQuestionPayload(
            q,
            live.current_question_index,
            questions.length,
            live.question_started_at
          ),
          alreadyAnswered: Boolean(existingResp),
          selectedIndex: existingResp?.selected_index ?? null,
        });
      }

      if ((live.status === 'reveal' || live.status === 'leaderboard') && q) {
        const top5 = sanitizePublicLeaderboard(await getRankedStudents(batchId, 5));
        const { data: resp } = await supabase
          .from('responses')
          .select('selected_index, points_earned')
          .eq('student_id', student.id)
          .eq('question_id', q.id)
          .maybeSingle();

        return json({
          ...base,
          leaderboardData: {
            questionId: q.id,
            correctIndex: q.correct_index,
            top5,
            isLastQuestion: live.current_question_index >= questions.length - 1,
          },
          roundResult: {
            questionId: q.id,
            correctIndex: q.correct_index,
            answered: Boolean(resp),
            selectedIndex: resp?.selected_index ?? null,
            isCorrect: (resp?.points_earned ?? 0) > 0,
            pointsEarned: resp?.points_earned ?? 0,
            totalScore: student.total_score,
          },
        });
      }

      if (live.status === 'ended') {
        const ranked = await getRankedStudents(batchId);
        const me = ranked.find((s) => s.id === student.id);
        return json({
          ...base,
          finalResult: {
            rank: me?.rank ?? null,
            totalPlayers: ranked.length,
            totalScore: me?.total_score ?? student.total_score,
            name: student.name,
            podium: sanitizePublicLeaderboard(ranked.slice(0, 3)),
          },
        });
      }

      return json(base);
    }

    // 20. Student Submit Answer (Atomic PostgreSQL RPC)
    const submitMatch = path.match(/^\/api\/batches\/([^/]+)\/submit-answer$/);
    if (method === 'POST' && submitMatch) {
      const batchId = decodeURIComponent(submitMatch[1]);
      const body = await req.json().catch(() => ({}));

      const { data: rpcRes, error } = await supabase.rpc('submit_quiz_answer', {
        p_batch_id: batchId,
        p_session_token: body?.sessionToken,
        p_question_id: body?.questionId,
        p_selected_index: Number(body?.selectedIndex),
      });

      if (error) throw { status: 500, message: error.message };

      if (rpcRes?.accepted && rpcRes?.answer_counts) {
        await broadcastRealtime(batchId, 'answer_progress', {
          answeredCount: rpcRes.answer_counts.total ?? 0,
          answerCounts: rpcRes.answer_counts,
        });
      }

      return json(rpcRes || { accepted: false, error: 'Unknown error' });
    }

    return json({ error: `Not found: ${method} ${path}` }, 404);
  } catch (err: any) {
    const status = err?.status || 500;
    return json(
      { error: err?.message || 'Internal server error', code: err?.code },
      status
    );
  }
});
