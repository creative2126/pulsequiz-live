import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import {
  Lock,
  Plus,
  Download,
  Trash2,
  Tv,
  ListChecks,
  Users,
  LogOut,
  FolderKanban,
  RefreshCw,
  Loader2,
  AlertCircle,
  Rocket,
} from 'lucide-react';
import { API_URL, apiRequest } from '../lib/api';
import { QuestionManager } from '../components/QuestionManager';
import { ProjectorStage } from '../components/ProjectorStage';

const SESSION_KEY = 'pulsequiz_admin_password';

export function AdminPage() {
  const navigate = useNavigate();
  const expectedEnvPassword = import.meta.env.VITE_ADMIN_PASSWORD || '';
  const [adminPassword, setAdminPassword] = useState(
    () => sessionStorage.getItem(SESSION_KEY) || ''
  );
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [verifying, setVerifying] = useState(false);

  const [batches, setBatches] = useState([]);
  const [selectedBatchId, setSelectedBatchId] = useState(null);
  const [activeTab, setActiveTab] = useState('projector'); // 'projector' | 'questions' | 'leads'
  const [questions, setQuestions] = useState([]);
  const [students, setStudents] = useState([]);
  const [newBatchName, setNewBatchName] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [batchCreateError, setBatchCreateError] = useState('');
  const [exportingId, setExportingId] = useState(null);
  const [statusError, setStatusError] = useState('');

  const verifyAndEnter = useCallback(
    async (pwd) => {
      setVerifying(true);
      setAuthError('');
      try {
        if (expectedEnvPassword && pwd !== expectedEnvPassword) {
          throw new Error('Incorrect Admin PIN / Password.');
        }
        await apiRequest('/api/admin/verify', {
          method: 'POST',
          body: { password: pwd },
        });
        sessionStorage.setItem(SESSION_KEY, pwd);
        setAdminPassword(pwd);
        setIsAuthenticated(true);
      } catch (err) {
        sessionStorage.removeItem(SESSION_KEY);
        setIsAuthenticated(false);
        setAuthError(err.message || 'Authentication failed.');
      } finally {
        setVerifying(false);
      }
    },
    [expectedEnvPassword]
  );

  useEffect(() => {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved) {
      verifyAndEnter(saved);
    }
  }, [verifyAndEnter]);

  const loadBatches = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const { batches: list } = await apiRequest('/api/batches', {
        adminPassword,
      });
      setStatusError('');
      setBatches(list);
      setSelectedBatchId((prev) => {
        if (prev && list.some((b) => b.id === prev)) return prev;
        return list[0]?.id || null;
      });
    } catch (err) {
      setStatusError(err.message);
    }
  }, [isAuthenticated, adminPassword]);

  const loadBatchDetails = useCallback(async () => {
    if (!isAuthenticated || !selectedBatchId) {
      setQuestions([]);
      setStudents([]);
      return;
    }
    try {
      const [qRes, sRes] = await Promise.all([
        apiRequest(`/api/batches/${selectedBatchId}/questions`, {
          adminPassword,
        }),
        apiRequest(`/api/batches/${selectedBatchId}/students`, {
          adminPassword,
        }),
      ]);
      setStatusError('');
      setQuestions(qRes.questions || []);
      setStudents(sRes.students || []);
    } catch (err) {
      setStatusError(err.message);
    }
  }, [isAuthenticated, selectedBatchId, adminPassword]);

  useEffect(() => {
    loadBatches();
  }, [loadBatches]);

  useEffect(() => {
    loadBatchDetails();
  }, [loadBatchDetails]);

  const handleLoginSubmit = (e) => {
    e.preventDefault();
    verifyAndEnter(pinInput);
  };

  const handleLogout = () => {
    sessionStorage.removeItem(SESSION_KEY);
    setAdminPassword('');
    setPinInput('');
    setStatusError('');
    setBatchCreateError('');
    setIsAuthenticated(false);
  };

  const handleCreateBatch = async (e) => {
    e.preventDefault();
    const trimmed = newBatchName.trim();
    if (!trimmed) {
      setBatchCreateError('Please enter a batch name (e.g., "CSE-Batch-A").');
      return;
    }

    setIsCreating(true);
    setBatchCreateError('');
    setStatusError('');
    const targetUrl = `${API_URL}/api/batches`;
    console.log('[AdminPage] Creating batch via POST:', targetUrl, {
      batch_name: trimmed,
    });

    try {
      const { batch } = await apiRequest('/api/batches', {
        method: 'POST',
        body: { batch_name: trimmed },
        adminPassword,
      });
      if (!batch || !batch.id) {
        throw new Error('Server did not return a valid batch object.');
      }
      console.log('[AdminPage] Batch created successfully:', batch);
      setNewBatchName('');
      setBatches((prev) => [batch, ...prev.filter((b) => b.id !== batch.id)]);
      setSelectedBatchId(batch.id);
      setActiveTab('projector');
      await loadBatches();
    } catch (err) {
      console.error('[AdminPage] Failed to create batch:', targetUrl, err);
      const msg = err.message || 'Failed to create batch. Please try again.';
      setBatchCreateError(msg);
      setStatusError(msg);
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteBatch = async (batch) => {
    if (
      !window.confirm(
        `Delete batch "${batch.batch_name}" (${batch.room_code}) and all its questions & student leads?`
      )
    ) {
      return;
    }
    try {
      await apiRequest(`/api/batches/${batch.id}`, {
        method: 'DELETE',
        adminPassword,
      });
      await loadBatches();
    } catch (err) {
      setStatusError(err.message);
    }
  };

  const handleExportExcel = async (batch, e) => {
    e?.stopPropagation();
    setExportingId(batch.id);
    setStatusError('');
    try {
      const { students: ranked } = await apiRequest(
        `/api/batches/${batch.id}/students`,
        { adminPassword }
      );

      const rows = (ranked || []).map((s) => ({
        Rank: s.rank,
        Name: s.name,
        'Phone Number': s.phone,
        'College ID': s.college_id || '',
        'Total Score': s.total_score ?? 0,
        'Joined At': s.created_at
          ? new Date(s.created_at).toLocaleString()
          : '',
      }));

      if (rows.length === 0) {
        rows.push({
          Rank: '',
          Name: 'No students joined yet',
          'Phone Number': '',
          'College ID': '',
          'Total Score': 0,
          'Joined At': '',
        });
      }

      const worksheet = XLSX.utils.json_to_sheet(rows);
      worksheet['!cols'] = [
        { wch: 8 },
        { wch: 24 },
        { wch: 16 },
        { wch: 18 },
        { wch: 14 },
        { wch: 22 },
      ];
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Leads & Scores');

      const safeName = batch.batch_name
        .replace(/[^a-z0-9-_]+/gi, '_')
        .replace(/^_+|_+$/g, '');
      XLSX.writeFile(
        workbook,
        `${safeName || 'batch'}_${batch.room_code}_leads.xlsx`
      );
    } catch (err) {
      setStatusError(err.message);
    } finally {
      setExportingId(null);
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="relative z-10 flex min-h-[100dvh] items-center justify-center bg-transparent p-4">
        <form
          onSubmit={handleLoginSubmit}
          className="w-full max-w-md space-y-5 rounded-3xl border border-orange-500/30 bg-zinc-950/75 p-8 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-orange-500/40 bg-orange-500/20 text-orange-400">
              <Lock className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">Admin Dashboard</h1>
              <p className="text-xs text-zinc-400">
                Enter your Admin PIN / Password to manage batches
              </p>
            </div>
          </div>

          {authError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-300">
              {authError}
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Admin Password
            </label>
            <input
              type="password"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Enter password"
              autoFocus
              className="w-full rounded-xl border border-zinc-700/80 bg-zinc-900/90 px-4 py-3 text-base text-white placeholder-zinc-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={verifying || !pinInput}
            className="w-full rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 px-4 py-3.5 text-base font-bold text-white shadow-[0_0_20px_rgba(249,115,22,0.35)] transition hover:from-orange-500 hover:to-amber-500 active:scale-95 disabled:opacity-50"
          >
            {verifying ? 'Verifying...' : 'Unlock Dashboard'}
          </button>
        </form>
      </div>
    );
  }

  const selectedBatch = batches.find((b) => b.id === selectedBatchId) || null;

  return (
    <div className="relative z-10 min-h-[100dvh] bg-transparent text-zinc-100">
      {/* Header */}
      <header className="border-b border-orange-500/25 bg-zinc-950/75 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 font-black text-zinc-950 shadow-[0_0_15px_rgba(249,115,22,0.5)]">
              P
            </div>
            <div>
              <h1 className="text-base font-bold text-white sm:text-lg">
                PulseQuiz Admin
              </h1>
              <p className="text-xs text-zinc-400">
                Batch Management, Live Stage &amp; Lead Exports
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-xl border border-orange-500/30 bg-zinc-900/80 px-3 py-2 text-xs font-semibold text-zinc-200 hover:border-orange-400 hover:text-orange-200"
          >
            <LogOut className="h-3.5 w-3.5 text-orange-400" /> Logout
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {statusError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300 backdrop-blur-md">
            {statusError}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Batch Isolation Sidebar */}
          <aside className="space-y-4 lg:col-span-4 xl:col-span-3">
            <form
              onSubmit={handleCreateBatch}
              className="space-y-2.5 rounded-2xl border border-orange-500/30 bg-zinc-950/75 p-4 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md"
            >
              <label className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-orange-300">
                <FolderKanban className="h-3.5 w-3.5 text-orange-400" /> Create New Batch
              </label>
              {batchCreateError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-500/60 bg-red-500/15 px-3 py-2 text-xs font-medium text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                  <span>{batchCreateError}</span>
                </div>
              )}
              <div className="flex flex-col gap-2 sm:flex-row lg:flex-col xl:flex-row">
                <input
                  type="text"
                  value={newBatchName}
                  onChange={(e) => {
                    setNewBatchName(e.target.value);
                    if (batchCreateError) setBatchCreateError('');
                  }}
                  placeholder="e.g., CSE-Batch-A"
                  className="min-w-0 flex-1 rounded-xl border border-zinc-700/80 bg-zinc-900/90 px-3 py-2 text-base text-white placeholder-zinc-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/40 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isCreating}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 px-3.5 py-2 text-sm font-bold text-white shadow-[0_0_15px_rgba(249,115,22,0.3)] hover:from-orange-500 hover:to-amber-500 active:scale-95 disabled:opacity-60"
                >
                  {isCreating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Creating...
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" /> Add Batch
                    </>
                  )}
                </button>
              </div>
            </form>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Batches ({batches.length})
                </h2>
                <button
                  type="button"
                  onClick={loadBatches}
                  className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-orange-300"
                  title="Refresh batches"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>

              {batches.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-orange-500/30 bg-zinc-950/60 p-6 text-center text-xs text-zinc-400 backdrop-blur-md">
                  No batches yet. Create your first batch above.
                </div>
              ) : (
                batches.map((b) => {
                  const isSelected = b.id === selectedBatchId;
                  return (
                    <div
                      key={b.id}
                      onClick={() => setSelectedBatchId(b.id)}
                      className={`cursor-pointer rounded-2xl border p-4 backdrop-blur-md transition ${
                        isSelected
                          ? 'border-orange-500 bg-zinc-950/85 shadow-[0_0_25px_rgba(249,115,22,0.22)]'
                          : 'border-orange-500/20 bg-zinc-950/70 hover:border-orange-500/45'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="truncate font-bold text-white">
                            {b.batch_name}
                          </h3>
                          <p className="mt-0.5 font-mono text-xs font-semibold text-orange-400">
                            Code: {b.room_code}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteBatch(b);
                          }}
                          className="rounded-lg p-1.5 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-400"
                          title="Delete batch"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="mt-3 flex items-center justify-between text-xs text-zinc-400">
                        <span>{b.question_count ?? 0} questions</span>
                        <span>{b.student_count ?? 0} leads</span>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => handleExportExcel(b, e)}
                        disabled={exportingId === b.id}
                        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-orange-500/35 bg-orange-500/10 px-3 py-2 text-xs font-semibold text-orange-300 transition hover:bg-orange-500/20 disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {exportingId === b.id
                          ? 'Exporting...'
                          : 'Export Excel (.xlsx)'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* Main Selected Batch Workspace */}
          <section className="space-y-5 lg:col-span-8 xl:col-span-9">
            {!selectedBatch ? (
              <div className="flex h-72 items-center justify-center rounded-3xl border border-dashed border-orange-500/30 bg-zinc-950/60 p-6 text-center text-sm text-zinc-400 backdrop-blur-md">
                Create or select a batch on the left to manage questions or launch the live stage.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-orange-500/30 bg-zinc-950/75 p-3 shadow-[0_0_25px_rgba(249,115,22,0.12)] backdrop-blur-md">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('projector')}
                      className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                        activeTab === 'projector'
                          ? 'bg-gradient-to-r from-orange-600 to-orange-500 text-white shadow-[0_0_15px_rgba(249,115,22,0.35)]'
                          : 'text-zinc-300 hover:bg-zinc-900 hover:text-orange-200'
                      }`}
                    >
                      <Tv className="h-4 w-4" /> Live Projector Stage
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('questions')}
                      className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                        activeTab === 'questions'
                          ? 'bg-gradient-to-r from-orange-600 to-orange-500 text-white shadow-[0_0_15px_rgba(249,115,22,0.35)]'
                          : 'text-zinc-300 hover:bg-zinc-900 hover:text-orange-200'
                      }`}
                    >
                      <ListChecks className="h-4 w-4" /> Questions ({questions.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('leads');
                        loadBatchDetails();
                      }}
                      className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                        activeTab === 'leads'
                          ? 'bg-gradient-to-r from-orange-600 to-orange-500 text-white shadow-[0_0_15px_rgba(249,115,22,0.35)]'
                          : 'text-zinc-300 hover:bg-zinc-900 hover:text-orange-200'
                      }`}
                    >
                      <Users className="h-4 w-4" /> Leads &amp; Ranks ({students.length})
                    </button>
                  </div>

                  {questions.length >= 1 && (
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/present/${selectedBatch.id}`)}
                      className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-600 via-orange-500 to-amber-500 px-4 py-2 text-sm font-black text-white shadow-[0_0_22px_rgba(249,115,22,0.5)] transition hover:brightness-110 active:scale-95"
                    >
                      <Rocket className="h-4 w-4" /> Go Live / Open Presenter View
                    </button>
                  )}
                </div>

                {activeTab === 'projector' && (
                  <ProjectorStage
                    key={selectedBatch.id}
                    batch={selectedBatch}
                    adminPassword={adminPassword}
                  />
                )}

                {activeTab === 'questions' && (
                  <QuestionManager
                    batchId={selectedBatch.id}
                    questions={questions}
                    adminPassword={adminPassword}
                    onQuestionsChanged={async () => {
                      await loadBatchDetails();
                      await loadBatches();
                    }}
                    onGoLive={() => navigate(`/admin/present/${selectedBatch.id}`)}
                  />
                )}

                {activeTab === 'leads' && (
                  <div className="space-y-4 rounded-2xl border border-orange-500/30 bg-zinc-950/75 p-5 shadow-[0_0_25px_rgba(249,115,22,0.15)] backdrop-blur-md">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-base font-bold text-white">
                          {selectedBatch.batch_name} — Captured Leads
                        </h3>
                        <p className="text-xs text-zinc-400">
                          Sorted by highest score and earliest join time
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={loadBatchDetails}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
                        >
                          <RefreshCw className="h-3.5 w-3.5 text-orange-400" /> Refresh
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleExportExcel(selectedBatch, e)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 px-3.5 py-2 text-xs font-bold text-white hover:from-orange-500 hover:to-amber-500"
                        >
                          <Download className="h-3.5 w-3.5" /> Download .xlsx
                        </button>
                      </div>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-zinc-800">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-zinc-900/90 text-xs uppercase text-zinc-400">
                          <tr>
                            <th className="px-4 py-3">Rank</th>
                            <th className="px-4 py-3">Name</th>
                            <th className="px-4 py-3">Phone</th>
                            <th className="px-4 py-3">College / Roll ID</th>
                            <th className="px-4 py-3 text-right">Score</th>
                            <th className="px-4 py-3">Joined At</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-800">
                          {students.length === 0 ? (
                            <tr>
                              <td
                                colSpan={6}
                                className="px-4 py-8 text-center text-zinc-400"
                              >
                                No students have registered in this batch yet.
                              </td>
                            </tr>
                          ) : (
                            students.map((s) => (
                              <tr key={s.id} className="hover:bg-zinc-900/50">
                                <td className="px-4 py-2.5 font-bold text-orange-300">
                                  #{s.rank}
                                </td>
                                <td className="px-4 py-2.5 font-medium text-white">
                                  {s.name}
                                </td>
                                <td className="px-4 py-2.5 font-mono text-xs text-zinc-300">
                                  {s.phone}
                                </td>
                                <td className="px-4 py-2.5 text-zinc-400">
                                  {s.college_id || '—'}
                                </td>
                                <td className="px-4 py-2.5 text-right font-bold text-orange-400">
                                  {s.total_score}
                                </td>
                                <td className="px-4 py-2.5 text-xs text-zinc-400">
                                  {s.created_at
                                    ? new Date(s.created_at).toLocaleString()
                                    : '—'}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
