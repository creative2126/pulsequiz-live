import { useRef, useState } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Download,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  downloadQuestionTemplate,
  parseQuestionSpreadsheet,
} from '../lib/questionBulkParser';

const OPTION_LABELS = ['A', 'B', 'C', 'D'];

export function BulkUploadModal({
  batchId,
  adminPassword,
  onClose,
  onImported,
}) {
  const fileInputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [fileName, setFileName] = useState('');
  const [parsedRows, setParsedRows] = useState([]);
  const [validCount, setValidCount] = useState(0);
  const [invalidCount, setInvalidCount] = useState(0);
  const [parseError, setParseError] = useState('');
  const [importing, setImporting] = useState(false);

  const handleFile = async (file) => {
    if (!file) return;
    setParseError('');
    setFileName(file.name);

    try {
      const buffer = await file.arrayBuffer();
      const result = parseQuestionSpreadsheet(buffer);
      setParsedRows(result.rows);
      setValidCount(result.validCount);
      setInvalidCount(result.invalidCount);
    } catch (err) {
      setParsedRows([]);
      setValidCount(0);
      setInvalidCount(0);
      setParseError(err.message || 'Could not parse the uploaded file.');
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  };

  const handleImportValid = async () => {
    const validQuestions = parsedRows
      .filter((r) => r.isValid)
      .map((r) => ({
        question_text: r.question_text,
        options: r.options,
        correct_index: r.correct_index,
        time_limit: r.time_limit,
      }));

    if (validQuestions.length === 0) return;

    setImporting(true);
    setParseError('');
    try {
      await apiRequest(`/api/batches/${batchId}/questions/bulk`, {
        method: 'POST',
        body: { questions: validQuestions },
        adminPassword,
      });
      await onImported();
      onClose();
    } catch (err) {
      setParseError(err.message || 'Failed to import questions.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Bulk Upload Questions"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-orange-500/35 bg-zinc-950/90 shadow-[0_0_45px_rgba(249,115,22,0.25)] backdrop-blur-md">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-orange-500/20 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-orange-500/40 bg-orange-500/20 text-orange-400">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-white">
                Bulk Upload Questions (CSV / Excel)
              </h2>
              <p className="text-xs text-zinc-400">
                Upload .xlsx, .xls, or .csv — preview and validate before importing
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadQuestionTemplate}
              className="hidden items-center gap-1.5 rounded-xl border border-orange-500/30 bg-zinc-900 px-3 py-2 text-xs font-semibold text-orange-300 hover:bg-zinc-800 sm:inline-flex"
            >
              <Download className="h-3.5 w-3.5" /> Template (.xlsx)
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="rounded-xl p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {/* Drag & Drop / File Picker */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-6 text-center transition ${
              isDragging
                ? 'border-orange-400 bg-orange-500/15'
                : 'border-orange-500/35 bg-zinc-900/60 hover:border-orange-400 hover:bg-zinc-900/90'
            }`}
          >
            <input
              ref={fileInputRef}
              data-testid="bulk-file-input"
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFile(file);
                e.target.value = '';
              }}
            />
            <Upload className="h-8 w-8 text-orange-400" />
            <p className="text-sm font-bold text-white">
              {fileName
                ? `Loaded: ${fileName} (click or drop to replace)`
                : 'Drag & drop your CSV or Excel file here, or click to browse'}
            </p>
            <p className="text-xs text-zinc-400">
              Columns: Question, Option A, Option B, Option C, Option D, Correct
              Answer (A-D, 1-4, or exact text), Time Limit (optional, default 15s)
            </p>
          </div>

          {parseError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-500/50 bg-red-500/15 px-4 py-3 text-sm text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{parseError}</span>
            </div>
          )}

          {/* Summary & Scrollable Preview Table */}
          {parsedRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" /> {validCount} Valid
                  </span>
                  {invalidCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/15 px-3 py-1 text-red-300">
                      <AlertCircle className="h-3.5 w-3.5" /> {invalidCount} Invalid (skipped)
                    </span>
                  )}
                </div>
                <span className="text-xs text-zinc-400">
                  Total parsed: {parsedRows.length} rows
                </span>
              </div>

              <div className="max-h-80 overflow-auto rounded-2xl border border-orange-500/25 bg-zinc-950/80">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-zinc-900 text-[11px] uppercase text-zinc-400">
                    <tr>
                      <th className="px-3 py-2.5">Row</th>
                      <th className="px-3 py-2.5">Question</th>
                      <th className="px-3 py-2.5">Options (Correct in Green)</th>
                      <th className="px-3 py-2.5">Timer</th>
                      <th className="px-3 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80">
                    {parsedRows.map((row) => (
                      <tr
                        key={row.rowNumber}
                        className={
                          row.isValid
                            ? 'hover:bg-zinc-900/50'
                            : 'bg-red-950/20 hover:bg-red-950/30'
                        }
                      >
                        <td className="px-3 py-2.5 font-mono text-zinc-400">
                          #{row.rowNumber}
                        </td>
                        <td className="max-w-xs px-3 py-2.5 font-medium text-white">
                          {row.question_text || (
                            <span className="italic text-red-400">(Empty)</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="grid grid-cols-2 gap-1.5">
                            {row.options.map((opt, idx) => {
                              const isCorrect =
                                row.isValid && idx === row.correct_index;
                              return (
                                <span
                                  key={idx}
                                  className={`truncate rounded-lg border px-2 py-1 ${
                                    isCorrect
                                      ? 'border-emerald-400/60 bg-emerald-500/20 font-bold text-emerald-200'
                                      : 'border-zinc-800 bg-zinc-900/70 text-zinc-300'
                                  }`}
                                >
                                  {OPTION_LABELS[idx]}. {opt || '—'}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-orange-300">
                          {row.time_limit}s
                        </td>
                        <td className="px-3 py-2.5">
                          {row.isValid ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" /> Valid
                            </span>
                          ) : (
                            <div className="space-y-1">
                              {row.errors.map((errMsg, i) => (
                                <span
                                  key={i}
                                  className="inline-block rounded-lg border border-red-500/40 bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-200"
                                >
                                  {errMsg}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-orange-500/20 bg-zinc-950/90 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-zinc-300 hover:bg-zinc-800"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={validCount === 0 || importing}
            onClick={handleImportValid}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 px-5 py-2.5 text-sm font-black text-white shadow-[0_0_25px_rgba(249,115,22,0.45)] transition hover:brightness-110 active:scale-95 disabled:opacity-50"
          >
            {importing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Importing...
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" /> Import {validCount} Valid Question
                {validCount === 1 ? '' : 's'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
