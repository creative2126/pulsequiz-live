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
