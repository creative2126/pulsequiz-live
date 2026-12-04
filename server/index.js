import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import cors from 'cors';
import { Server } from 'socket.io';
import {
  dbMode,
  listBatches,
  createBatch,
  deleteBatch,
  getBatchById,
  getBatchByCode,
  listQuestions,
  createQuestion,
  bulkCreateQuestions,
  updateQuestion,
  deleteQuestion,
  registerStudent,
  getStudentBySession,
  getStudentResponse,
  recordResponseAndScore,
  getBatchLeaderboard,
} from './db.js';

const PORT = Number(process.env.PORT || 3001);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

const app = express();
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '1mb' }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  pingTimeout: 60000,
  pingInterval: 25000,
  perMessageDeflate: false, // Save CPU on free-tier hosting with 200+ concurrent clients
});

/**
 * In-memory live game state keyed by batchId.
 * Keeps hosting $0 (no Redis required).
 */
const activeRooms = new Map();

function isAdminAuthorized(providedPassword) {
  if (!ADMIN_PASSWORD) return true;
  return providedPassword === ADMIN_PASSWORD;
}

function requireAdmin(req, res, next) {
  const password = req.headers['x-admin-password'] || '';
  if (!isAdminAuthorized(password)) {
    return res.status(401).json({ error: 'Unauthorized: invalid admin password.' });
  }
  return next();
}

async function getOrCreateRoom(batchId) {
  if (activeRooms.has(batchId)) {
    return activeRooms.get(batchId);
  }
  const batch = await getBatchById(batchId);
  if (!batch) return null;

  const questions = await listQuestions(batchId);
  const room = {
    batchId: batch.id,
    batchName: batch.batch_name,
    roomCode: batch.room_code,
    status: 'lobby', // 'lobby' | 'question' | 'reveal' | 'leaderboard' | 'ended'
    questions,
    currentQuestionIndex: -1,
    currentQuestion: null,
    questionStartTime: null,
    timerTimeout: null,
    autoEndTimeout: null,
    tapLocks: new Set(),
    answeredCounts: { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 },
    currentQuestionResults: new Map(), // studentId -> { selectedIndex, pointsEarned, isCorrect, totalScore }
    connectedStudents: new Map(), // studentId -> { socketIds: Set<string>, name, college_id, total_score }
    countBroadcastTimer: null,
    statsBroadcastTimer: null,
  };
  activeRooms.set(batchId, room);
  return room;
}

function getConnectedPlayersList(room) {
  return Array.from(room.connectedStudents.entries()).map(([id, entry]) => ({
    id,
    name: entry.name,
    college_id: entry.college_id,
  }));
}

function scheduleCountBroadcast(room) {
  const count = room.connectedStudents.size;
  io.to(`admin_${room.batchId}`).emit('connected_count', {
    count,
    players: getConnectedPlayersList(room),
  });

  if (room.countBroadcastTimer) return;
  room.countBroadcastTimer = setTimeout(() => {
    room.countBroadcastTimer = null;
    io.to(`batch_${room.batchId}`).emit('connected_count', {
      count: room.connectedStudents.size,
    });
  }, 400);
}

function scheduleAnswerStatsBroadcast(room) {
  const totalConnected = room.connectedStudents.size;
  const emitNow = () => {
    const counts = { ...room.answeredCounts };
    io.to(`admin_${room.batchId}`).emit('answer_stats', {
      answeredCounts: counts,
      connectedCount: room.connectedStudents.size,
    });
    io.to(`admin_${room.batchId}`).emit('answer_progress', {
      answeredCount: counts.total,
      totalPlayers: room.connectedStudents.size,
      answeredCounts: counts,
    });
  };

  if (room.answeredCounts.total >= totalConnected && totalConnected > 0) {
    if (room.statsBroadcastTimer) {
      clearTimeout(room.statsBroadcastTimer);
      room.statsBroadcastTimer = null;
    }
    emitNow();
    return;
  }

  if (room.statsBroadcastTimer) return;
  room.statsBroadcastTimer = setTimeout(() => {
    room.statsBroadcastTimer = null;
    emitNow();
  }, 200);
}

function sanitizeQuestionForStudents(q, index, total, questionStartTime) {
  const remainingSeconds = Math.max(
    0,
    Math.ceil((q.time_limit * 1000 - (Date.now() - questionStartTime)) / 1000)
  );
  return {
    questionId: q.id,
    questionText: q.question_text,
    options: q.options,
    timeLimit: q.time_limit,
    questionIndex: index,
    totalQuestions: total,
    questionStartTime,
    remainingSeconds,
  };
}

async function revealCurrentQuestion(batchId, { targetStatus = 'reveal' } = {}) {
  const room = activeRooms.get(batchId);
  if (!room || room.status !== 'question') return;

  if (room.timerTimeout) {
    clearTimeout(room.timerTimeout);
    room.timerTimeout = null;
  }
  if (room.autoEndTimeout) {
    clearTimeout(room.autoEndTimeout);
    room.autoEndTimeout = null;
  }

  room.status = targetStatus;
  const q = room.currentQuestion;
  const top5 = await getBatchLeaderboard(batchId, 5);

  const payload = {
    questionId: q.id,
    correctIndex: q.correct_index,
    answerCounts: { ...room.answeredCounts },
    top5,
    questionIndex: room.currentQuestionIndex,
    totalQuestions: room.questions.length,
    isLastQuestion: room.currentQuestionIndex >= room.questions.length - 1,
  };

  io.to(`admin_${batchId}`).emit('question_revealed', payload);
  if (targetStatus === 'leaderboard') {
    io.to(`admin_${batchId}`).emit('leaderboard_shown', payload);
  }
  io.to(`batch_${batchId}`).emit('question_ended', payload);

  // Send personalized round outcome to each connected student
  for (const [studentId, entry] of room.connectedStudents.entries()) {
    const res = room.currentQuestionResults.get(studentId);
    io.to(`student_${studentId}`).emit('student_round_result', {
      questionId: q.id,
      correctIndex: q.correct_index,
      answered: Boolean(res),
      selectedIndex: res?.selectedIndex ?? null,
      isCorrect: res?.isCorrect ?? false,
      pointsEarned: res?.pointsEarned ?? 0,
      totalScore: res?.totalScore ?? entry.total_score ?? 0,
    });
  }
}

async function endQuiz(batchId) {
  const room = activeRooms.get(batchId);
  if (!room) return;

  if (room.timerTimeout) {
    clearTimeout(room.timerTimeout);
    room.timerTimeout = null;
  }
  if (room.autoEndTimeout) {
    clearTimeout(room.autoEndTimeout);
    room.autoEndTimeout = null;
  }

  room.status = 'ended';
  const leaderboard = await getBatchLeaderboard(batchId);
  const podium = leaderboard.slice(0, 3);

  io.to(`admin_${batchId}`).emit('quiz_ended', {
    podium,
    leaderboard,
    totalPlayers: leaderboard.length,
  });

  // Send each connected student their personal final rank & score
  const rankById = new Map(leaderboard.map((s) => [s.id, s]));
  for (const [studentId] of room.connectedStudents.entries()) {
    const entry = rankById.get(studentId);
    io.to(`student_${studentId}`).emit('student_final_result', {
      rank: entry?.rank ?? null,
      totalPlayers: leaderboard.length,
      totalScore: entry?.total_score ?? 0,
      name: entry?.name ?? '',
      podium,
    });
  }
}

// ---------------- REST API ROUTES ----------------

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, dbMode, activeRoomsCount: activeRooms.size });
});

app.post('/api/admin/verify', (req, res) => {
  const { password } = req.body || {};
  if (!isAdminAuthorized(password)) {
    return res.status(401).json({ ok: false, error: 'Invalid admin password.' });
  }
  return res.json({ ok: true });
});

app.get('/api/batches', requireAdmin, async (_req, res, next) => {
  try {
    const batches = await listBatches();
    res.json({ batches });
  } catch (err) {
    next(err);
  }
});

app.post('/api/batches', requireAdmin, async (req, res, next) => {
  try {
    const batch = await createBatch(req.body?.batch_name);
    res.status(201).json({ batch });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/batches/:batchId', requireAdmin, async (req, res, next) => {
  try {
    const { batchId } = req.params;
    await deleteBatch(batchId);
    const room = activeRooms.get(batchId);
    if (room?.timerTimeout) clearTimeout(room.timerTimeout);
    if (room?.autoEndTimeout) clearTimeout(room.autoEndTimeout);
    activeRooms.delete(batchId);
    io.to(`batch_${batchId}`).emit('batch_deleted');
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get('/api/batches/by-code/:roomCode', async (req, res, next) => {
  try {
    const batch = await getBatchByCode(req.params.roomCode);
    if (!batch) {
      return res.status(404).json({ error: 'Invalid room code. Batch not found.' });
    }
    res.json({ batch });
  } catch (err) {
    next(err);
  }
});

app.get('/api/batches/:batchId/public', async (req, res, next) => {
  try {
    const batch = await getBatchById(req.params.batchId);
    if (!batch) {
      return res.status(404).json({ error: 'Quiz batch not found.' });
    }
    res.json({ batch });
  } catch (err) {
    next(err);
  }
});

app.get('/api/batches/:batchId/questions', requireAdmin, async (req, res, next) => {
  try {
    const questions = await listQuestions(req.params.batchId);
    res.json({ questions });
  } catch (err) {
    next(err);
  }
});

app.post('/api/batches/:batchId/questions', requireAdmin, async (req, res, next) => {
  try {
    const question = await createQuestion(req.params.batchId, req.body || {});
    const room = activeRooms.get(req.params.batchId);
    if (room) {
      room.questions = await listQuestions(req.params.batchId);
    }
    res.status(201).json({ question });
  } catch (err) {
    next(err);
  }
});

app.post('/api/batches/:batchId/questions/bulk', requireAdmin, async (req, res, next) => {
  try {
    const questions = await bulkCreateQuestions(
      req.params.batchId,
      req.body?.questions
    );
    const room = activeRooms.get(req.params.batchId);
    if (room) {
      room.questions = await listQuestions(req.params.batchId);
    }
    res.status(201).json({ questions, insertedCount: questions.length });
  } catch (err) {
    next(err);
  }
});

app.put('/api/questions/:questionId', requireAdmin, async (req, res, next) => {
  try {
    const question = await updateQuestion(req.params.questionId, req.body || {});
    const room = activeRooms.get(question.batch_id);
    if (room) {
      room.questions = await listQuestions(question.batch_id);
    }
    res.json({ question });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/questions/:questionId', requireAdmin, async (req, res, next) => {
  try {
    await deleteQuestion(req.params.questionId);
    // Refresh questions in any active room
    for (const [bId, room] of activeRooms.entries()) {
      if (room.questions.some((q) => q.id === req.params.questionId)) {
        room.questions = await listQuestions(bId);
      }
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

app.get('/api/batches/:batchId/students', requireAdmin, async (req, res, next) => {
  try {
    const students = await getBatchLeaderboard(req.params.batchId);
    res.json({ students });
  } catch (err) {
    next(err);
  }
});

app.post('/api/batches/:batchId/join', async (req, res, next) => {
  try {
    const result = await registerStudent(req.params.batchId, req.body || {});
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  res.status(status).json({
    error: err.message || 'Internal server error',
    code: err.code || undefined,
  });
});

// ---------------- SOCKET.IO REAL-TIME ENGINE ----------------

io.on('connection', (socket) => {
  const handleAdminJoin = async ({ batchId, adminPassword }, ack) => {
    try {
      if (!isAdminAuthorized(adminPassword)) {
        return ack?.({ ok: false, error: 'Unauthorized' });
      }
      const room = await getOrCreateRoom(batchId);
      if (!room) {
        return ack?.({ ok: false, error: 'Batch not found' });
      }

      // Refresh questions from DB in case edits happened
      room.questions = await listQuestions(batchId);
      socket.join(`admin_${batchId}`);
      socket.join(`batch_${batchId}`);
      socket.data.isAdmin = true;
      socket.data.batchId = batchId;

      const top5 = await getBatchLeaderboard(batchId, 5);
      const finalLeaderboard =
        room.status === 'ended' ? await getBatchLeaderboard(batchId) : [];

      const remainingSeconds =
        room.status === 'question' && room.currentQuestion
          ? Math.max(
              0,
              Math.ceil(
                (room.currentQuestion.time_limit * 1000 -
                  (Date.now() - room.questionStartTime)) /
                  1000
              )
            )
          : 0;

      const state = {
        ok: true,
        batchId: room.batchId,
        batchName: room.batchName,
        roomCode: room.roomCode,
        status: room.status,
        questions: room.questions,
        currentQuestionIndex: room.currentQuestionIndex,
        currentQuestion: room.currentQuestion
          ? {
              ...sanitizeQuestionForStudents(
                room.currentQuestion,
                room.currentQuestionIndex,
                room.questions.length,
                room.questionStartTime
              ),
              correctIndex: room.currentQuestion.correct_index,
              remainingSeconds,
            }
          : null,
        answerCounts: { ...room.answeredCounts },
        connectedCount: room.connectedStudents.size,
        connectedPlayers: getConnectedPlayersList(room),
        top5,
        finalLeaderboard,
      };

      ack?.(state);
    } catch (err) {
      ack?.({ ok: false, error: err.message });
    }
  };

  socket.on('admin_join_batch', handleAdminJoin);
  socket.on('admin_join', handleAdminJoin);

  socket.on('admin_push_question', async ({ batchId, questionIndex, adminPassword }, ack) => {
    try {
      if (!isAdminAuthorized(adminPassword)) {
        return ack?.({ ok: false, error: 'Unauthorized' });
      }
      const room = await getOrCreateRoom(batchId);
      if (!room) return ack?.({ ok: false, error: 'Batch not found' });

      room.questions = await listQuestions(batchId);
      if (room.questions.length === 0) {
        return ack?.({
          ok: false,
          error: 'No questions found in this batch. Add questions first.',
        });
      }

      const nextIdx =
        typeof questionIndex === 'number'
          ? questionIndex
          : room.currentQuestionIndex + 1;

      if (nextIdx < 0 || nextIdx >= room.questions.length) {
        await endQuiz(batchId);
        return ack?.({ ok: true, ended: true });
      }

      if (room.timerTimeout) {
        clearTimeout(room.timerTimeout);
        room.timerTimeout = null;
      }
      if (room.autoEndTimeout) {
        clearTimeout(room.autoEndTimeout);
        room.autoEndTimeout = null;
      }

      const q = room.questions[nextIdx];
      room.status = 'question';
      room.currentQuestionIndex = nextIdx;
      room.currentQuestion = q;
      room.questionStartTime = Date.now();
      room.answeredCounts = { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 };
      room.currentQuestionResults = new Map();

      room.timerTimeout = setTimeout(() => {
        revealCurrentQuestion(batchId).catch((err) =>
          console.error('Error revealing question:', err)
        );
      }, q.time_limit * 1000);

      const studentPayload = sanitizeQuestionForStudents(
        q,
        nextIdx,
        room.questions.length,
        room.questionStartTime
      );

      io.to(`batch_${batchId}`).emit('question_started', studentPayload);
      io.to(`admin_${batchId}`).emit('admin_question_started', {
        ...studentPayload,
        correctIndex: q.correct_index,
        answerCounts: { ...room.answeredCounts },
        totalPlayers: room.connectedStudents.size,
      });

      ack?.({ ok: true, questionIndex: nextIdx });
    } catch (err) {
      ack?.({ ok: false, error: err.message });
    }
  });

  socket.on('admin_reveal_answer', async ({ batchId, adminPassword }, ack) => {
    try {
      if (!isAdminAuthorized(adminPassword)) {
        return ack?.({ ok: false, error: 'Unauthorized' });
      }
      await revealCurrentQuestion(batchId, { targetStatus: 'reveal' });
      ack?.({ ok: true });
    } catch (err) {
      ack?.({ ok: false, error: err.message });
    }
  });

  socket.on('admin_show_leaderboard', async ({ batchId, adminPassword }, ack) => {
    try {
      if (!isAdminAuthorized(adminPassword)) {
        return ack?.({ ok: false, error: 'Unauthorized' });
      }
      const room = activeRooms.get(batchId);
      if (!room) return ack?.({ ok: false, error: 'Room not found' });

      if (room.status === 'question') {
        await revealCurrentQuestion(batchId, { targetStatus: 'leaderboard' });
        return ack?.({ ok: true });
      }

      if (room.status === 'reveal') {
        room.status = 'leaderboard';
        const q = room.currentQuestion;
        const top5 = await getBatchLeaderboard(batchId, 5);
        const payload = {
          questionId: q?.id,
          correctIndex: q?.correct_index,
          answerCounts: { ...room.answeredCounts },
          top5,
          questionIndex: room.currentQuestionIndex,
          totalQuestions: room.questions.length,
          isLastQuestion: room.currentQuestionIndex >= room.questions.length - 1,
        };
        io.to(`admin_${batchId}`).emit('leaderboard_shown', payload);
      }
      ack?.({ ok: true });
    } catch (err) {
      ack?.({ ok: false, error: err.message });
    }
  });

  socket.on('admin_end_quiz', async ({ batchId, adminPassword }, ack) => {
    try {
      if (!isAdminAuthorized(adminPassword)) {
        return ack?.({ ok: false, error: 'Unauthorized' });
      }
      await endQuiz(batchId);
      ack?.({ ok: true });
    } catch (err) {
      ack?.({ ok: false, error: err.message });
    }
  });

  socket.on('admin_reset_lobby', async ({ batchId, adminPassword }, ack) => {
    try {
      if (!isAdminAuthorized(adminPassword)) {
        return ack?.({ ok: false, error: 'Unauthorized' });
      }
      const room = await getOrCreateRoom(batchId);
      if (!room) return ack?.({ ok: false, error: 'Batch not found' });
      if (room.timerTimeout) {
        clearTimeout(room.timerTimeout);
        room.timerTimeout = null;
      }
      if (room.autoEndTimeout) {
        clearTimeout(room.autoEndTimeout);
        room.autoEndTimeout = null;
      }
      room.status = 'lobby';
      room.currentQuestionIndex = -1;
      room.currentQuestion = null;
      room.questionStartTime = null;
      room.answeredCounts = { 0: 0, 1: 0, 2: 0, 3: 0, total: 0 };
      room.currentQuestionResults = new Map();
      io.to(`batch_${batchId}`).emit('returned_to_lobby');
      ack?.({ ok: true });
    } catch (err) {
      ack?.({ ok: false, error: err.message });
    }
  });

  // Student join / wake-from-sleep / refresh sync
  socket.on('student_sync', async ({ batchId, sessionToken }, ack) => {
    try {
      if (!batchId || !sessionToken) {
        return ack?.({ ok: false, error: 'MISSING_CREDENTIALS' });
      }

      const student = await getStudentBySession(batchId, sessionToken);
      if (!student) {
        return ack?.({ ok: false, error: 'SESSION_NOT_FOUND' });
      }

      const room = await getOrCreateRoom(batchId);
      if (!room) {
        return ack?.({ ok: false, error: 'BATCH_NOT_FOUND' });
      }

      socket.join(`batch_${batchId}`);
      socket.join(`student_${student.id}`);
      socket.data.studentId = student.id;
      socket.data.batchId = batchId;

      let entry = room.connectedStudents.get(student.id);
      if (!entry) {
        entry = {
          socketIds: new Set(),
          name: student.name,
          college_id: student.college_id,
          total_score: student.total_score,
        };
        room.connectedStudents.set(student.id, entry);
      } else {
        entry.total_score = student.total_score;
      }
      entry.socketIds.add(socket.id);

      scheduleCountBroadcast(room);

      const base = {
        ok: true,
        status: room.status,
        batch: {
          id: room.batchId,
          batch_name: room.batchName,
          room_code: room.roomCode,
        },
        student: {
          id: student.id,
          name: student.name,
          phone: student.phone,
          college_id: student.college_id,
          total_score: student.total_score,
        },
        connectedCount: room.connectedStudents.size,
      };

      if (room.status === 'question' && room.currentQuestion) {
        const q = room.currentQuestion;
        const lockKey = `${student.id}_${q.id}`;
        let alreadyAnswered = room.tapLocks.has(lockKey);
        let selectedIndex =
          room.currentQuestionResults.get(student.id)?.selectedIndex ?? null;

        if (!alreadyAnswered || selectedIndex === null) {
          const existingResponse = await getStudentResponse(student.id, q.id);
          if (existingResponse) {
            alreadyAnswered = true;
            selectedIndex = existingResponse.selected_index;
            room.tapLocks.add(lockKey);
          }
        }

        return ack?.({
          ...base,
          question: sanitizeQuestionForStudents(
            q,
            room.currentQuestionIndex,
            room.questions.length,
            room.questionStartTime
          ),
          alreadyAnswered,
          selectedIndex,
        });
      }

      if ((room.status === 'leaderboard' || room.status === 'reveal') && room.currentQuestion) {
        const q = room.currentQuestion;
        const top5 = await getBatchLeaderboard(batchId, 5);
        let res = room.currentQuestionResults.get(student.id);
        if (!res) {
          const dbRes = await getStudentResponse(student.id, q.id);
          if (dbRes) {
            res = {
              selectedIndex: dbRes.selected_index,
              pointsEarned: dbRes.points_earned,
              isCorrect: dbRes.points_earned > 0,
              totalScore: student.total_score,
            };
          }
        }

        return ack?.({
          ...base,
          leaderboardData: {
            questionId: q.id,
            correctIndex: q.correct_index,
            top5,
            isLastQuestion: room.currentQuestionIndex >= room.questions.length - 1,
          },
          roundResult: {
            questionId: q.id,
            correctIndex: q.correct_index,
            answered: Boolean(res),
            selectedIndex: res?.selectedIndex ?? null,
            isCorrect: res?.isCorrect ?? false,
            pointsEarned: res?.pointsEarned ?? 0,
            totalScore: student.total_score,
          },
        });
      }

      if (room.status === 'ended') {
        const ranked = await getBatchLeaderboard(batchId);
        const me = ranked.find((s) => s.id === student.id);
        return ack?.({
          ...base,
          finalResult: {
            rank: me?.rank ?? null,
            totalPlayers: ranked.length,
            totalScore: me?.total_score ?? student.total_score,
            name: student.name,
            podium: ranked.slice(0, 3),
          },
        });
      }

      return ack?.(base);
    } catch (err) {
      ack?.({ ok: false, error: err.message });
    }
  });

  // Student submits an answer (anti-double-tap + speed-based scoring)
  socket.on('submit_answer', async ({ batchId, sessionToken, questionId, selectedIndex }, ack) => {
    try {
      const idx = Number(selectedIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
        return ack?.({ accepted: false, error: 'Invalid option selected.' });
      }

      const room = activeRooms.get(batchId);
      if (!room || room.status !== 'question' || room.currentQuestion?.id !== questionId) {
        return ack?.({ accepted: false, error: 'Question is no longer active.' });
      }

      let studentId = socket.data.studentId;
      if (!studentId && sessionToken) {
        const student = await getStudentBySession(batchId, sessionToken);
        studentId = student?.id;
      }
      if (!studentId) {
        return ack?.({ accepted: false, error: 'Session not found.' });
      }

      // O(1) synchronous in-memory tap-lock before any async DB write
      const lockKey = `${studentId}_${questionId}`;
      if (room.tapLocks.has(lockKey)) {
        return ack?.({ accepted: false, duplicate: true, error: 'Already answered.' });
      }
      room.tapLocks.add(lockKey);

      const q = room.currentQuestion;
      const elapsedSeconds = Math.max(0, (Date.now() - room.questionStartTime) / 1000);
      const isLate = elapsedSeconds > q.time_limit;
      const isCorrect = !isLate && idx === q.correct_index;
      const pointsEarned = isCorrect
        ? Math.round(1000 * (1 - elapsedSeconds / (2 * q.time_limit)))
        : 0;

      const result = await recordResponseAndScore({
        studentId,
        questionId,
        selectedIndex: idx,
        pointsEarned,
      });

      if (result.duplicate) {
        return ack?.({ accepted: false, duplicate: true, error: 'Already answered.' });
      }

      room.answeredCounts[idx] = (room.answeredCounts[idx] || 0) + 1;
      room.answeredCounts.total += 1;

      room.currentQuestionResults.set(studentId, {
        selectedIndex: idx,
        pointsEarned,
        isCorrect,
        totalScore: result.totalScore,
      });

      const entry = room.connectedStudents.get(studentId);
      if (entry) {
        entry.total_score = result.totalScore;
      }

      scheduleAnswerStatsBroadcast(room);

      const totalPlayers = room.connectedStudents.size;
      if (
        totalPlayers > 0 &&
        room.answeredCounts.total >= totalPlayers &&
        !room.autoEndTimeout
      ) {
        room.autoEndTimeout = setTimeout(() => {
          revealCurrentQuestion(batchId).catch((err) =>
            console.error('Error auto-revealing question:', err)
          );
        }, 1000);
      }

      return ack?.({
        accepted: true,
        selectedIndex: idx,
      });
    } catch (err) {
      return ack?.({ accepted: false, error: err.message });
    }
  });

  socket.on('disconnect', () => {
    const { studentId, batchId } = socket.data;
    if (!studentId || !batchId) return;

    const room = activeRooms.get(batchId);
    if (!room) return;

    const entry = room.connectedStudents.get(studentId);
    if (!entry) return;

    entry.socketIds.delete(socket.id);
    if (entry.socketIds.size === 0) {
      room.connectedStudents.delete(studentId);
      scheduleCountBroadcast(room);
    }
  });
});

server.listen(PORT, () => {
  console.log(
    `[QuizServer] Listening on http://localhost:${PORT} (DB mode: ${dbMode})`
  );
  if (dbMode === 'memory') {
    console.warn(
      '[QuizServer] Running with in-memory DB fallback. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in server/.env for Supabase persistence.'
    );
  }
});
