import * as XLSX from 'xlsx';

function normalizeKey(key) {
  return String(key || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function pickField(normalizedRow, aliases) {
  for (const alias of aliases) {
    if (alias in normalizedRow) {
      const val = String(normalizedRow[alias] ?? '').trim();
      if (val !== '') return val;
    }
  }
  return '';
}

function resolveCorrectIndex(rawAnswer, options) {
  const clean = String(rawAnswer ?? '').trim();
  if (!clean) return -1;

  const upper = clean.toUpperCase();
  const letterMap = {
    A: 0,
    'OPTION A': 0,
    B: 1,
    'OPTION B': 1,
    C: 2,
    'OPTION C': 2,
    D: 3,
    'OPTION D': 3,
    '1': 0,
    '2': 1,
    '3': 2,
    '4': 3,
  };
  if (upper in letterMap) {
    return letterMap[upper];
  }

  const lower = clean.toLowerCase();
  const matchIdx = options.findIndex(
    (opt) => opt.trim() !== '' && opt.trim().toLowerCase() === lower
  );
  return matchIdx;
}

export function downloadQuestionTemplate() {
  const sampleRows = [
    {
      Question: 'Which data structure uses LIFO (Last In, First Out) ordering?',
      'Option A': 'Queue',
      'Option B': 'Stack',
      'Option C': 'Linked List',
      'Option D': 'Binary Tree',
      'Correct Answer': 'B',
      'Time Limit': 15,
    },
    {
      Question:
        'What is the time complexity of binary search on a sorted array?',
      'Option A': 'O(n)',
      'Option B': 'O(log n)',
      'Option C': 'O(n log n)',
      'Option D': 'O(1)',
      'Correct Answer': 'O(log n)',
      'Time Limit': 20,
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleRows);
  worksheet['!cols'] = [
    { wch: 52 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 20 },
    { wch: 18 },
    { wch: 12 },
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Questions Template');
  XLSX.writeFile(workbook, 'quiz_questions_template.xlsx');
}

export function parseQuestionSpreadsheet(arrayBuffer) {
  const workbook = XLSX.read(arrayBuffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('The uploaded file does not contain any sheets.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  if (!rawRows.length) {
    throw new Error('No question rows found in the uploaded file.');
  }

  const parsedRows = rawRows
    .map((raw, idx) => {
      const normalized = {};
      for (const [k, v] of Object.entries(raw)) {
        normalized[normalizeKey(k)] = v;
      }

      const question_text = pickField(normalized, [
        'question',
        'questiontext',
        'q',
        'prompt',
      ]);
      const optA = pickField(normalized, [
        'optiona',
        'a',
        'opt1',
        'option1',
        'choicea',
      ]);
      const optB = pickField(normalized, [
        'optionb',
        'b',
        'opt2',
        'option2',
        'choiceb',
      ]);
      const optC = pickField(normalized, [
        'optionc',
        'c',
        'opt3',
        'option3',
        'choicec',
      ]);
      const optD = pickField(normalized, [
        'optiond',
        'd',
        'opt4',
        'option4',
        'choiced',
      ]);
      const rawCorrect = pickField(normalized, [
        'correctanswer',
        'correct',
        'answer',
        'correctoption',
        'ans',
        'correctindex',
      ]);
      const rawTime = pickField(normalized, [
        'timelimit',
        'time',
        'seconds',
        'duration',
        'timer',
      ]);

      // Skip completely blank trailing rows
      if (
        !question_text &&
        !optA &&
        !optB &&
        !optC &&
        !optD &&
        !rawCorrect &&
        !rawTime
      ) {
        return null;
      }

      const options = [optA, optB, optC, optD];
      const errors = [];

      if (!question_text) errors.push('Missing Question text');
      const missingOpts = ['A', 'B', 'C', 'D'].filter(
        (_lbl, optIdx) => !options[optIdx]
      );
      if (missingOpts.length > 0) {
        errors.push(`Missing Option ${missingOpts.join(', ')}`);
      }

      const correct_index = resolveCorrectIndex(rawCorrect, options);
      if (correct_index < 0 || correct_index > 3) {
        errors.push(
          rawCorrect
            ? `Invalid Correct Answer "${rawCorrect}" (use A-D, 1-4, or exact option text)`
            : 'Missing Correct Answer'
        );
      }

      let time_limit = 15;
      if (rawTime !== '') {
        const parsedTime = Number(rawTime);
        if (
          !Number.isInteger(parsedTime) ||
          parsedTime < 5 ||
          parsedTime > 180
        ) {
          errors.push('Time Limit must be an integer (5–180s)');
        } else {
          time_limit = parsedTime;
        }
      }

      return {
        rowNumber: idx + 2, // 1-indexed + header row
        question_text,
        options,
        correct_index,
        time_limit,
        errors,
        isValid: errors.length === 0,
      };
    })
    .filter(Boolean);

  if (!parsedRows.length) {
    throw new Error('No non-empty question rows found in the uploaded file.');
  }

  const validCount = parsedRows.filter((r) => r.isValid).length;
  return {
    rows: parsedRows,
    validCount,
    invalidCount: parsedRows.length - validCount,
  };
}
