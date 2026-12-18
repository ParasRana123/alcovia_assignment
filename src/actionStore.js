import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ACTIONS_LOG_PATH = process.env.VERCEL
  ? '/tmp/actions_log.jsonl'
  : path.join(__dirname, '..', 'actions_log.jsonl');

// Convert a timestamp to YYYY-MM in Asia/Kolkata (+05:30)
export function getIstMonthKey(studentId, timestampMs) {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const yearMonth = new Date(timestampMs + istOffsetMs).toISOString().slice(0, 7);
  return `${studentId}:${yearMonth}`;
}

export function appendAction(entry) {
  fs.appendFileSync(ACTIONS_LOG_PATH, JSON.stringify(entry) + '\n', 'utf8');
}

export function readActionLog() {
  if (!fs.existsSync(ACTIONS_LOG_PATH)) {
    return [];
  }

  const content = fs.readFileSync(ACTIONS_LOG_PATH, 'utf8').trim();
  if (!content) {
    return [];
  }

  return content.split('\n').map((line) => JSON.parse(line));
}

export function clearActionLog() {
  if (fs.existsSync(ACTIONS_LOG_PATH)) {
    fs.unlinkSync(ACTIONS_LOG_PATH);
  }
}

// Reapply saved actions from actions_log.jsonl so changes survive restarts
export function replayActions(store) {
  const actions = readActionLog();
  const nowMs = Date.parse(store.meta.now);

  for (const action of actions) {
    if (action.tool === 'reschedule_session') {
      const session = store.sessions.find((s) => s.session_id === action.session_id);
      if (session) {
        session.start = action.new_start;
        const monthKey = getIstMonthKey(session.student_id, nowMs);
        store.rescheduleCounts.set(monthKey, (store.rescheduleCounts.get(monthKey) || 0) + 1);
      }
    } else if (action.tool === 'escalate_to_coach') {
      store.tasks.push({
        task_id: action.task_id,
        student_id: action.student_id,
        coach_id: action.coach_id,
        reason: action.reason,
        summary: action.summary,
        created_by: action.caller_id,
        created_at: action.timestamp,
      });
    } else if (action.tool === 'log_feedback') {
      store.feedback.push({
        feedback_id: action.feedback_id,
        student_id: action.student_id,
        text: action.text,
        logged_by: action.caller_id,
        created_at: action.timestamp,
      });
    }
  }
}
