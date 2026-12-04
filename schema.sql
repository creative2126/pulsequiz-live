-- Real-Time Multiplayer Quiz & Lead-Generation Platform
-- Complete PostgreSQL / Supabase Schema
-- Paste this into Supabase SQL Editor and run.

-- Enable pgcrypto if not already enabled (for gen_random_uuid)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Batches Table
CREATE TABLE IF NOT EXISTS batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_name TEXT NOT NULL,
    room_code VARCHAR(6) UNIQUE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Students (Leads & Scores) Table
CREATE TABLE IF NOT EXISTS students (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    phone VARCHAR(10) NOT NULL,
    college_id TEXT,
    session_token UUID NOT NULL DEFAULT gen_random_uuid(),
    total_score INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT unique_phone_per_batch UNIQUE (batch_id, phone),
    CONSTRAINT valid_phone_format CHECK (phone ~ '^[6-9][0-9]{9}$')
);

-- 3. Questions Table
CREATE TABLE IF NOT EXISTS questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
    question_text TEXT NOT NULL,
    options JSONB NOT NULL,
    correct_index INT NOT NULL CHECK (correct_index >= 0 AND correct_index <= 3),
    time_limit INT NOT NULL DEFAULT 15 CHECK (time_limit > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT options_must_have_four_items CHECK (
        jsonb_typeof(options) = 'array' AND jsonb_array_length(options) = 4
    )
);

-- 4. Responses Table
CREATE TABLE IF NOT EXISTS responses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    selected_index INT NOT NULL CHECK (selected_index >= 0 AND selected_index <= 3),
    points_earned INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT one_answer_per_question UNIQUE (student_id, question_id)
);

-- Indexes for fast batch lookups and 200+ concurrent player queries
CREATE INDEX IF NOT EXISTS idx_batches_room_code ON batches(room_code);
CREATE INDEX IF NOT EXISTS idx_students_batch_score ON students(batch_id, total_score DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_students_session_token ON students(session_token);
CREATE INDEX IF NOT EXISTS idx_questions_batch_created ON questions(batch_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_responses_question_id ON responses(question_id);

-- 5. Atomic Score Increment RPC Function
CREATE OR REPLACE FUNCTION increment_score(row_id UUID, x INT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    UPDATE students
    SET total_score = COALESCE(total_score, 0) + x
    WHERE id = row_id;
END;
$$;

-- 6. Live Batch Game State (Replaces in-memory activeRooms for serverless/Edge Functions)
CREATE TABLE IF NOT EXISTS batch_live_state (
    batch_id UUID PRIMARY KEY REFERENCES batches(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'lobby' CHECK (status IN ('lobby', 'question', 'reveal', 'leaderboard', 'ended')),
    current_question_index INT NOT NULL DEFAULT -1,
    current_question_id UUID REFERENCES questions(id) ON DELETE SET NULL,
    question_started_at TIMESTAMPTZ,
    answer_counts JSONB NOT NULL DEFAULT '{"0":0,"1":0,"2":0,"3":0,"total":0}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Atomic Answer Submission + Anti-Double-Tap + Server-Clock Speed Scoring RPC
CREATE OR REPLACE FUNCTION submit_quiz_answer(
    p_batch_id UUID,
    p_session_token UUID,
    p_question_id UUID,
    p_selected_index INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_student_id UUID;
    v_total_score INT;
    v_status TEXT;
    v_active_q_id UUID;
    v_started_at TIMESTAMPTZ;
    v_correct_index INT;
    v_time_limit INT;
    v_elapsed DOUBLE PRECISION;
    v_is_correct BOOLEAN;
    v_points INT;
    v_response_id UUID;
    v_counts JSONB;
    v_idx_key TEXT;
BEGIN
    IF p_selected_index < 0 OR p_selected_index > 3 THEN
        RETURN jsonb_build_object('accepted', false, 'error', 'Invalid option selected.');
    END IF;

    SELECT id, total_score INTO v_student_id, v_total_score
    FROM students
    WHERE batch_id = p_batch_id AND session_token = p_session_token;

    IF v_student_id IS NULL THEN
        RETURN jsonb_build_object('accepted', false, 'error', 'Session not found.');
    END IF;

    SELECT status, current_question_id, question_started_at
    INTO v_status, v_active_q_id, v_started_at
    FROM batch_live_state
    WHERE batch_id = p_batch_id;

    IF v_status IS DISTINCT FROM 'question' OR v_active_q_id IS DISTINCT FROM p_question_id OR v_started_at IS NULL THEN
        RETURN jsonb_build_object('accepted', false, 'error', 'Question is no longer active.');
    END IF;

    SELECT correct_index, time_limit INTO v_correct_index, v_time_limit
    FROM questions
    WHERE id = p_question_id AND batch_id = p_batch_id;

    IF v_correct_index IS NULL THEN
        RETURN jsonb_build_object('accepted', false, 'error', 'Question not found.');
    END IF;

    v_elapsed := GREATEST(0, EXTRACT(EPOCH FROM (NOW() - v_started_at)));
    v_is_correct := (v_elapsed <= v_time_limit) AND (p_selected_index = v_correct_index);
    v_points := CASE
        WHEN v_is_correct THEN GREATEST(0, ROUND(1000 * (1 - (v_elapsed / (2.0 * v_time_limit)))))::INT
        ELSE 0
    END;

    INSERT INTO responses (student_id, question_id, selected_index, points_earned)
    VALUES (v_student_id, p_question_id, p_selected_index, v_points)
    ON CONFLICT (student_id, question_id) DO NOTHING
    RETURNING id INTO v_response_id;

    IF v_response_id IS NULL THEN
        RETURN jsonb_build_object('accepted', false, 'duplicate', true, 'error', 'Already answered.');
    END IF;

    IF v_points > 0 THEN
        UPDATE students
        SET total_score = COALESCE(total_score, 0) + v_points
        WHERE id = v_student_id
        RETURNING total_score INTO v_total_score;
    END IF;

    v_idx_key := p_selected_index::TEXT;

    UPDATE batch_live_state
    SET
        answer_counts = jsonb_set(
            jsonb_set(
                COALESCE(answer_counts, '{"0":0,"1":0,"2":0,"3":0,"total":0}'::jsonb),
                ARRAY[v_idx_key],
                to_jsonb(COALESCE((answer_counts ->> v_idx_key)::INT, 0) + 1)
            ),
            ARRAY['total'],
            to_jsonb(COALESCE((answer_counts ->> 'total')::INT, 0) + 1)
        ),
        updated_at = NOW()
    WHERE batch_id = p_batch_id
    RETURNING answer_counts INTO v_counts;

    RETURN jsonb_build_object(
        'accepted', true,
        'selected_index', p_selected_index,
        'points_earned', v_points,
        'is_correct', v_is_correct,
        'total_score', v_total_score,
        'answer_counts', v_counts
    );
END;
$$;
