import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const PHONE_REGEX = /^[6-9]\d{9}$/;

function isPlaceholder(val) {
  if (!val) return true;
  return (
    val.includes('your-project-id') ||
    val.includes('your-supabase-service-role-key') ||
    val.trim() === ''
  );
}

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  process.env.SUPABASE_KEY;
const forceInMemory = process.env.USE_IN_MEMORY_DB === 'true';

const useInMemory =
  forceInMemory || isPlaceholder(supabaseUrl) || isPlaceholder(supabaseKey);

let supabase = null;
if (!useInMemory) {
  supabase = createClient(supabaseUrl, supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export const dbMode = useInMemory ? 'memory' : 'supabase';

// In-memory store (mirrors schema.sql constraints for local dev/testing without Supabase)
const mem = {
  batches: [],
  students: [],
  questions: [],
  responses: [],
};

function makeHttpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return code;
}

export async function listBatches() {
  if (useInMemory) {
    return mem.batches
      .slice()
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .map((b) => ({
        ...b,
        student_count: mem.students.filter((s) => s.batch_id === b.id).length,
        question_count: mem.questions.filter((q) => q.batch_id === b.id).length,
      }));
  }

  const { data: batches, error } = await supabase
    .from('batches')
    .select('id, batch_name, room_code, created_at, students(count), questions(count)')
    .order('created_at', { ascending: false });

  if (error) throw makeHttpError(500, error.message, error.code);

  return (batches || []).map((b) => ({
    id: b.id,
    batch_name: b.batch_name,
    room_code: b.room_code,
    created_at: b.created_at,
    student_count: b.students?.[0]?.count ?? 0,
    question_count: b.questions?.[0]?.count ?? 0,
  }));
}

export async function createBatch(batchName) {
  const cleanName = (batchName || '').trim();
  if (!cleanName) {
    throw makeHttpError(400, 'Batch name is required.');
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const roomCode = generateRoomCode();
    if (useInMemory) {
      if (mem.batches.some((b) => b.room_code === roomCode)) continue;
      const batch = {
        id: crypto.randomUUID(),
        batch_name: cleanName,
        room_code: roomCode,
        created_at: new Date().toISOString(),
      };
      mem.batches.push(batch);
      return { ...batch, student_count: 0, question_count: 0 };
    }

    const { data, error } = await supabase
      .from('batches')
      .insert({ batch_name: cleanName, room_code: roomCode })
      .select()
      .single();

    if (!error) {
      return { ...data, student_count: 0, question_count: 0 };
    }
    if (error.code === '23505') continue; // retry unique room_code collision
    throw makeHttpError(500, error.message, error.code);
  }

  throw makeHttpError(500, 'Failed to generate a unique room code.');
}

export async function deleteBatch(batchId) {
  if (useInMemory) {
    const idx = mem.batches.findIndex((b) => b.id === batchId);
    if (idx === -1) throw makeHttpError(404, 'Batch not found.');
    mem.batches.splice(idx, 1);
    const removedStudentIds = new Set(
      mem.students.filter((s) => s.batch_id === batchId).map((s) => s.id)
    );
    mem.students = mem.students.filter((s) => s.batch_id !== batchId);
    mem.questions = mem.questions.filter((q) => q.batch_id !== batchId);
    mem.responses = mem.responses.filter((r) => !removedStudentIds.has(r.student_id));
    return true;
  }

  const { error } = await supabase.from('batches').delete().eq('id', batchId);
  if (error) throw makeHttpError(500, error.message, error.code);
  return true;
}

export async function getBatchById(batchId) {
  if (useInMemory) {
    return mem.batches.find((b) => b.id === batchId) || null;
  }

  const { data, error } = await supabase
    .from('batches')
    .select('id, batch_name, room_code, created_at')
    .eq('id', batchId)
    .maybeSingle();

  if (error) throw makeHttpError(500, error.message, error.code);
  return data;
}

export async function getBatchByCode(roomCode) {
  const cleanCode = (roomCode || '').trim().toUpperCase();
  if (!cleanCode) return null;

  if (useInMemory) {
    return mem.batches.find((b) => b.room_code === cleanCode) || null;
  }

  const { data, error } = await supabase
    .from('batches')
    .select('id, batch_name, room_code, created_at')
    .eq('room_code', cleanCode)
    .maybeSingle();

  if (error) throw makeHttpError(500, error.message, error.code);
  return data;
}

export async function listQuestions(batchId) {
  if (useInMemory) {
    return mem.questions
      .filter((q) => q.batch_id === batchId)
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  }

  const { data, error } = await supabase
    .from('questions')
    .select('*')
    .eq('batch_id', batchId)
    .order('created_at', { ascending: true });

  if (error) throw makeHttpError(500, error.message, error.code);
  return data || [];
}

function validateQuestionPayload({ question_text, options, correct_index, time_limit }) {
  const text = (question_text || '').trim();
  if (!text) throw makeHttpError(400, 'Question text is required.');
  if (!Array.isArray(options) || options.length !== 4) {
    throw makeHttpError(400, 'Exactly 4 options are required.');
  }
  const cleanOptions = options.map((o) => String(o ?? '').trim());
  if (cleanOptions.some((o) => !o)) {
    throw makeHttpError(400, 'All 4 options must be non-empty.');
  }
  const correctIdx = Number(correct_index);
  if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx > 3) {
    throw makeHttpError(400, 'Correct answer index must be between 0 and 3.');
  }
  const limit = Number(time_limit ?? 15);
  if (!Number.isInteger(limit) || limit < 5 || limit > 180) {
    throw makeHttpError(400, 'Time limit must be an integer between 5 and 180 seconds.');
  }

  return {
    question_text: text,
    options: cleanOptions,
    correct_index: correctIdx,
    time_limit: limit,
  };
}

export async function createQuestion(batchId, payload) {
  const clean = validateQuestionPayload(payload);

  if (useInMemory) {
    const batch = await getBatchById(batchId);
    if (!batch) throw makeHttpError(404, 'Batch not found.');
    const q = {
      id: crypto.randomUUID(),
      batch_id: batchId,
      ...clean,
      created_at: new Date().toISOString(),
    };
    mem.questions.push(q);
    return q;
  }

  const { data, error } = await supabase
    .from('questions')
    .insert({ batch_id: batchId, ...clean })
    .select()
    .single();

  if (error) throw makeHttpError(500, error.message, error.code);
  return data;
}

export async function bulkCreateQuestions(batchId, items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw makeHttpError(400, 'At least one valid question is required.');
  }

  const batch = await getBatchById(batchId);
  if (!batch) throw makeHttpError(404, 'Batch not found.');

  const validRows = items.map((item, idx) => {
    try {
      const clean = validateQuestionPayload(item);
      return { batch_id: batchId, ...clean };
    } catch (err) {
      throw makeHttpError(400, `Row ${idx + 1}: ${err.message}`);
    }
  });

  if (useInMemory) {
    const baseTime = Date.now();
    const created = validRows.map((row, idx) => ({
      id: crypto.randomUUID(),
      ...row,
      created_at: new Date(baseTime + idx).toISOString(),
    }));
    mem.questions.push(...created);
    return created;
  }

  const { data, error } = await supabase
    .from('questions')
    .insert(validRows)
    .select();

  if (error) throw makeHttpError(500, error.message, error.code);
  return data || [];
}

export async function updateQuestion(questionId, payload) {
  const clean = validateQuestionPayload(payload);

  if (useInMemory) {
    const q = mem.questions.find((item) => item.id === questionId);
    if (!q) throw makeHttpError(404, 'Question not found.');
    Object.assign(q, clean);
    return q;
  }

  const { data, error } = await supabase
    .from('questions')
    .update(clean)
    .eq('id', questionId)
    .select()
    .single();

  if (error) throw makeHttpError(500, error.message, error.code);
  return data;
}

export async function deleteQuestion(questionId) {
  if (useInMemory) {
    const idx = mem.questions.findIndex((item) => item.id === questionId);
    if (idx === -1) throw makeHttpError(404, 'Question not found.');
    mem.questions.splice(idx, 1);
    mem.responses = mem.responses.filter((r) => r.question_id !== questionId);
    return true;
  }

  const { error } = await supabase.from('questions').delete().eq('id', questionId);
  if (error) throw makeHttpError(500, error.message, error.code);
  return true;
}

export async function registerStudent(batchId, { name, phone, college_id }) {
  const cleanName = (name || '').trim();
  const cleanPhone = String(phone || '').trim();
  const cleanCollegeId = college_id ? String(college_id).trim() : null;

  if (!cleanName) {
    throw makeHttpError(400, 'Full name is required.');
  }
  if (!PHONE_REGEX.test(cleanPhone)) {
    throw makeHttpError(
      400,
      'Enter a valid 10-digit Indian mobile number (must start with 6, 7, 8, or 9).',
      'INVALID_PHONE'
    );
  }

  const batch = await getBatchById(batchId);
  if (!batch) {
    throw makeHttpError(404, 'Quiz batch not found.');
  }

  if (useInMemory) {
    const duplicate = mem.students.find(
      (s) => s.batch_id === batchId && s.phone === cleanPhone
    );
    if (duplicate) {
      throw makeHttpError(
        409,
        'This phone number is already registered in this batch.',
        'DUPLICATE_PHONE'
      );
    }
    const student = {
      id: crypto.randomUUID(),
      batch_id: batchId,
      name: cleanName,
      phone: cleanPhone,
      college_id: cleanCollegeId,
      session_token: crypto.randomUUID(),
      total_score: 0,
      created_at: new Date().toISOString(),
    };
    mem.students.push(student);
    return { student, batch };
  }

  const { data, error } = await supabase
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
      throw makeHttpError(
        409,
        'This phone number is already registered in this batch.',
        'DUPLICATE_PHONE'
      );
    }
    if (error.code === '23514') {
      throw makeHttpError(
        400,
        'Enter a valid 10-digit Indian mobile number (must start with 6, 7, 8, or 9).',
        'INVALID_PHONE'
      );
    }
    throw makeHttpError(500, error.message, error.code);
  }

  return { student: data, batch };
}

export async function getStudentBySession(batchId, sessionToken) {
  if (!batchId || !sessionToken) return null;

  if (useInMemory) {
    return (
      mem.students.find(
        (s) => s.batch_id === batchId && s.session_token === sessionToken
      ) || null
    );
  }

  const { data, error } = await supabase
    .from('students')
    .select('*')
    .eq('batch_id', batchId)
    .eq('session_token', sessionToken)
    .maybeSingle();

  if (error) {
    // Invalid UUID syntax in token should simply return null
    if (error.code === '22P02') return null;
    throw makeHttpError(500, error.message, error.code);
  }
  return data;
}

export async function getStudentResponse(studentId, questionId) {
  if (useInMemory) {
    return (
      mem.responses.find(
        (r) => r.student_id === studentId && r.question_id === questionId
      ) || null
    );
  }

  const { data, error } = await supabase
    .from('responses')
    .select('id, selected_index, points_earned')
    .eq('student_id', studentId)
    .eq('question_id', questionId)
    .maybeSingle();

  if (error) throw makeHttpError(500, error.message, error.code);
  return data;
}

export async function recordResponseAndScore({
  studentId,
  questionId,
  selectedIndex,
  pointsEarned,
}) {
  if (useInMemory) {
    const existing = mem.responses.find(
      (r) => r.student_id === studentId && r.question_id === questionId
    );
    if (existing) {
      return { duplicate: true };
    }
    mem.responses.push({
      id: crypto.randomUUID(),
      student_id: studentId,
      question_id: questionId,
      selected_index: selectedIndex,
      points_earned: pointsEarned,
      created_at: new Date().toISOString(),
    });
    const student = mem.students.find((s) => s.id === studentId);
    if (student && pointsEarned > 0) {
      student.total_score += pointsEarned;
    }
    return { duplicate: false, totalScore: student?.total_score ?? 0 };
  }

  const { error: insertError } = await supabase.from('responses').insert({
    student_id: studentId,
    question_id: questionId,
    selected_index: selectedIndex,
    points_earned: pointsEarned,
  });

  if (insertError) {
    if (insertError.code === '23505') {
      return { duplicate: true };
    }
    throw makeHttpError(500, insertError.message, insertError.code);
  }

  if (pointsEarned > 0) {
    const { error: rpcError } = await supabase.rpc('increment_score', {
      row_id: studentId,
      x: pointsEarned,
    });
    if (rpcError) throw makeHttpError(500, rpcError.message, rpcError.code);
  }

  const { data: updatedStudent, error: fetchError } = await supabase
    .from('students')
    .select('total_score')
    .eq('id', studentId)
    .single();

  if (fetchError) throw makeHttpError(500, fetchError.message, fetchError.code);
  return { duplicate: false, totalScore: updatedStudent.total_score };
}

export async function getBatchLeaderboard(batchId, limit = null) {
  if (useInMemory) {
    const sorted = mem.students
      .filter((s) => s.batch_id === batchId)
      .slice()
      .sort((a, b) => {
        if (b.total_score !== a.total_score) return b.total_score - a.total_score;
        return new Date(a.created_at) - new Date(b.created_at);
      });
    const sliced = limit ? sorted.slice(0, limit) : sorted;
    return sliced.map((s, idx) => ({
      rank: idx + 1,
      id: s.id,
      name: s.name,
      phone: s.phone,
      college_id: s.college_id,
      total_score: s.total_score,
      created_at: s.created_at,
    }));
  }

  let query = supabase
    .from('students')
    .select('id, name, phone, college_id, total_score, created_at')
    .eq('batch_id', batchId)
    .order('total_score', { ascending: false })
    .order('created_at', { ascending: true });

  if (limit) {
    query = query.limit(limit);
  }

  const { data, error } = await query;
  if (error) throw makeHttpError(500, error.message, error.code);

  return (data || []).map((s, idx) => ({
    rank: idx + 1,
    ...s,
  }));
}
