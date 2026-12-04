import { useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  Clock,
  Save,
  X,
  Rocket,
  Download,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadQuestionTemplate } from '../lib/questionBulkParser';
import { BulkUploadModal } from './BulkUploadModal';

const OPTION_LABELS = ['A', 'B', 'C', 'D'];
const EMPTY_FORM = {
  question_text: '',
  options: ['', '', '', ''],
  correct_index: 0,
  time_limit: 15,
};

export function QuestionManager({
  batchId,
  questions,
  adminPassword,
  onQuestionsChanged,
  onGoLive,
}) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showBulkModal, setShowBulkModal] = useState(false);

  const handleOptionChange = (idx, value) => {
    setForm((prev) => {
      const next = [...prev.options];
      next[idx] = value;
      return { ...prev, options: next };
    });
  };

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setError('');
  };

  const startEdit = (q) => {
    setEditingId(q.id);
    setForm({
      question_text: q.question_text,
      options: Array.isArray(q.options) ? [...q.options] : ['', '', '', ''],
      correct_index: q.correct_index ?? 0,
      time_limit: q.time_limit ?? 15,
    });
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!form.question_text.trim()) {
      setError('Please enter the question text.');
      return;
    }
    if (form.options.some((opt) => !opt.trim())) {
      setError('All 4 options (A, B, C, D) must be filled in.');
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        await apiRequest(`/api/questions/${editingId}`, {
          method: 'PUT',
          body: form,
          adminPassword,
        });
      } else {
        await apiRequest(`/api/batches/${batchId}/questions`, {
          method: 'POST',
          body: form,
          adminPassword,
        });
      }
      resetForm();
      await onQuestionsChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (questionId) => {
    try {
      await apiRequest(`/api/questions/${questionId}`, {
        method: 'DELETE',
        adminPassword,
      });
      if (editingId === questionId) resetForm();
      await onQuestionsChanged();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Add / Edit Question Form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-orange-500/30 bg-zinc-950/75 p-5 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md lg:col-span-5"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white">
            {editingId ? 'Edit Question' : 'Add New Question'}
          </h3>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" /> Cancel
            </button>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
            {error}
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Question Text
          </label>
          <textarea
            rows={3}
            value={form.question_text}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, question_text: e.target.value }))
            }
            placeholder="e.g., Which data structure uses LIFO ordering?"
            className="w-full rounded-xl border border-zinc-700/80 bg-zinc-900/90 px-3.5 py-2.5 text-base text-white placeholder-zinc-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40 focus:outline-none"
          />
        </div>

        <div className="space-y-2.5">
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Options &amp; Correct Answer
          </label>
          {OPTION_LABELS.map((label, idx) => {
            const isCorrect = form.correct_index === idx;
            return (
              <div key={label} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({ ...prev, correct_index: idx }))
                  }
                  title={`Mark option ${label} as correct`}
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border font-bold transition ${
                    isCorrect
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.25)]'
                      : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:border-orange-500/60 hover:text-orange-300'
                  }`}
                >
                  {isCorrect ? <CheckCircle2 className="h-5 w-5" /> : label}
                </button>
                <input
                  type="text"
                  value={form.options[idx]}
                  onChange={(e) => handleOptionChange(idx, e.target.value)}
                  placeholder={`Option ${label}`}
                  className={`w-full rounded-xl border bg-zinc-900/90 px-3 py-2.5 text-base text-white placeholder-zinc-500 focus:outline-none ${
                    isCorrect
                      ? 'border-emerald-500/60 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/30'
                      : 'border-zinc-700/80 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40'
                  }`}
                />
              </div>
            );
          })}
          <p className="text-xs text-zinc-400">
            Click the A/B/C/D badge to mark the correct answer.
          </p>
        </div>

        <div>
          <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            <Clock className="h-3.5 w-3.5 text-orange-400" /> Time Limit (seconds)
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {[10, 15, 20, 30, 45].map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, time_limit: sec }))}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  form.time_limit === sec
                    ? 'border-orange-500 bg-orange-500/20 text-orange-200'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-white'
                }`}
              >
                {sec}s
              </button>
            ))}
            <input
              type="number"
              min={5}
              max={180}
              value={form.time_limit}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  time_limit: Number(e.target.value) || 15,
                }))
              }
              className="w-20 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-sm text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 px-4 py-3 text-sm font-bold text-white shadow-[0_0_20px_rgba(249,115,22,0.35)] transition hover:from-orange-500 hover:to-amber-500 active:scale-95 disabled:opacity-50"
        >
          {editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          {saving
            ? 'Saving...'
            : editingId
              ? 'Update Question'
              : 'Add Question to Batch'}
        </button>
      </form>

      {/* Question List */}
      <div className="space-y-3 lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-white">
            Batch Questions ({questions.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={downloadQuestionTemplate}
              className="inline-flex items-center gap-1.5 rounded-xl border border-orange-500/35 bg-zinc-900/90 px-3 py-2 text-xs font-semibold text-orange-300 transition hover:border-orange-400 hover:bg-zinc-800"
            >
              <Download className="h-3.5 w-3.5" /> Download Sample Template (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => setShowBulkModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-orange-500/45 bg-orange-500/15 px-3.5 py-2 text-xs font-bold text-orange-200 transition hover:bg-orange-500/25"
            >
              <Upload className="h-3.5 w-3.5 text-orange-400" /> Bulk Upload (CSV / Excel)
            </button>
            {questions.length >= 1 && onGoLive && (
              <button
                type="button"
                onClick={onGoLive}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-600 via-orange-500 to-amber-500 px-4 py-2 text-xs font-black text-white shadow-[0_0_25px_rgba(249,115,22,0.55)] transition hover:brightness-110 active:scale-95"
              >
                <Rocket className="h-4 w-4" /> Go Live / Open Presenter View
              </button>
            )}
          </div>
        </div>

        {questions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-orange-500/30 bg-zinc-950/60 p-8 text-center text-sm text-zinc-400 backdrop-blur-md">
            No questions added to this batch yet. Add your first MCQ on the left.
          </div>
        ) : (
          questions.map((q, index) => (
            <div
              key={q.id}
              className="rounded-2xl border border-orange-500/25 bg-zinc-950/75 p-4 shadow-[0_0_20px_rgba(249,115,22,0.08)] backdrop-blur-md"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="mb-1 flex items-center gap-2">
                    <span className="rounded-md border border-orange-500/40 bg-orange-500/20 px-2 py-0.5 text-xs font-bold text-orange-300">
                      Q{index + 1}
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs text-zinc-400">
                      <Clock className="h-3 w-3 text-orange-400" /> {q.time_limit}s
                    </span>
                  </div>
                  <p className="font-semibold text-white">{q.question_text}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => startEdit(q)}
                    className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-orange-300"
                    title="Edit question"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(q.id)}
                    className="rounded-lg p-2 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-400"
                    title="Delete question"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(q.options || []).map((opt, optIdx) => {
                  const isCorrect = optIdx === q.correct_index;
                  return (
                    <div
                      key={optIdx}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                        isCorrect
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-zinc-800 bg-zinc-900/70 text-zinc-300'
                      }`}
                    >
                      <span className="font-bold">
                        {OPTION_LABELS[optIdx]}.
                      </span>
                      <span className="truncate">{opt}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {showBulkModal && (
        <BulkUploadModal
          batchId={batchId}
          adminPassword={adminPassword}
          onClose={() => setShowBulkModal(false)}
          onImported={onQuestionsChanged}
        />
      )}
    </div>
  );
}
