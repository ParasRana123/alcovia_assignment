import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, '..', 'data');
const ACTIONS_LOG_PATH = path.join(__dirname, '..', 'actions_log.jsonl');

let store = null;

function readJson(fileName) {
  const filePath = path.join(DATA_DIR, fileName);
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

// Convert DD/MM/YYYY dates (found in a few progress logs) to YYYY-MM-DD
export function normalizeDate(dateStr) {
  if (typeof dateStr !== 'string') return dateStr;
  const match = dateStr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return dateStr;
  const [, day, month, year] = match;
  return `${year}-${month}-${day}`;
}

// Remove duplicate session rows (e.g. S057 appears twice in sessions.json)
function dedupeSessions(sessions) {
  const seen = new Set();
  const result = [];

  for (const session of sessions) {
    if (seen.has(session.session_id)) continue;
    seen.add(session.session_id);
    result.push(session);
  }

  return result;
}

export function loadData() {
  const students = readJson('students.json').map((student) => ({
    ...student,
    name: student.name.trim(),
  }));

  const parents = readJson('parents.json');
  const coaches = readJson('coaches.json');
  const roadmaps = readJson('roadmaps.json');
  const sessions = dedupeSessions(readJson('sessions.json'));

  const progressLogs = readJson('progress_logs.json').map((entry) => ({
    ...entry,
    student_id: entry.student_id.toUpperCase(),
    date: normalizeDate(entry.date),
  }));

  const faqs = readJson('faqs.json');
  const meta = readJson('meta.json');

  store = {
    students,
    parents,
    coaches,
    roadmaps,
    sessions,
    progressLogs,
    faqs,
    meta,
    tasks: [],
    feedback: [],
    rescheduleCounts: new Map(),
  };

  return store;
}

export function getStore() {
  if (!store) {
    loadData();
  }
  return store;
}

export function resetData() {
  if (fs.existsSync(ACTIONS_LOG_PATH)) {
    fs.unlinkSync(ACTIONS_LOG_PATH);
  }
  return loadData();
}
