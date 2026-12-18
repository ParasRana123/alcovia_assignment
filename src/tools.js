import { AppError } from './errors.js';
import { appendAction, getIstMonthKey } from './actionStore.js';
import {
  getAllowedStudentIds,
  requireStudentAccess,
  canViewInternalContent,
} from './permissions.js';

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'do', 'does', 'did',
  'i', 'my', 'me', 'we', 'our', 'you', 'your', 'it', 'its',
  'to', 'of', 'for', 'in', 'on', 'at', 'by', 'with', 'from',
  'what', 'how', 'when', 'where', 'which', 'who', 'can', 'there',
]);

function formatSession(session) {
  return {
    session_id: session.session_id,
    student_id: session.student_id,
    type: session.type,
    mentor_name: session.mentor_name,
    start: session.start,
    duration_min: session.duration_min,
    status: session.status,
    summary: session.summary_for_family || null,
  };
}

function isValidIsoDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const date = new Date(`${dateStr}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(dateStr);
}

// Convert a timestamp to YYYY-MM-DD in Asia/Kolkata (+05:30)
function toIstDateString(timestampMs) {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  return new Date(timestampMs + istOffsetMs).toISOString().slice(0, 10);
}

function isInWinterBreak(timestampMs) {
  const istDate = toIstDateString(timestampMs);
  const monthDay = istDate.slice(5); // MM-DD
  return monthDay >= '12-30' || monthDay <= '01-03';
}

function tokenize(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !STOP_WORDS.has(word));
}

// 1. list_students
function listStudents(caller, args, store) {
  if (args.name !== undefined && typeof args.name !== 'string') {
    throw new AppError('invalid_request', 'name must be a string');
  }

  const allowedIds = new Set(getAllowedStudentIds(caller));
  const query = args.name ? args.name.trim().toLowerCase() : '';

  const students = store.students
    .filter((student) => allowedIds.has(student.student_id))
    .filter((student) => !query || student.name.toLowerCase().includes(query))
    .map((student) => ({
      student_id: student.student_id,
      name: student.name,
      grade: student.grade,
      coach_id: student.coach_id,
      status: student.status,
    }));

  return { students };
}

// 2. get_roadmap
function getRoadmap(caller, args, store) {
  const student = requireStudentAccess(caller, args.student_id, store);
  const roadmap = store.roadmaps.find((item) => item.student_id === student.student_id);

  if (!roadmap) {
    throw new AppError('not_found', `No roadmap found for student ${student.student_id}`);
  }

  return {
    student_id: roadmap.student_id,
    updated_at: roadmap.updated_at,
    goals: roadmap.goals,
  };
}

// 3. list_sessions
function listSessions(caller, args, store) {
  const student = requireStudentAccess(caller, args.student_id, store);
  const statusFilter = args.status;

  if (statusFilter !== undefined && statusFilter !== 'upcoming' && statusFilter !== 'past') {
    throw new AppError('invalid_request', 'status must be either "upcoming" or "past"');
  }

  const nowMs = Date.parse(store.meta.now);

  const sessions = store.sessions
    .filter((session) => session.student_id === student.student_id)
    .filter((session) => {
      const startMs = Date.parse(session.start);
      if (statusFilter === 'upcoming') {
        return session.status === 'scheduled' && startMs >= nowMs;
      }
      if (statusFilter === 'past') {
        return startMs < nowMs && session.status !== 'cancelled';
      }
      return true;
    })
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map(formatSession);

  return { sessions };
}

// 4. get_progress
function getProgress(caller, args, store) {
  const student = requireStudentAccess(caller, args.student_id, store);
  const { from, to } = args;

  if (from !== undefined && !isValidIsoDate(from)) {
    throw new AppError('invalid_request', 'from must be a valid YYYY-MM-DD date');
  }
  if (to !== undefined && !isValidIsoDate(to)) {
    throw new AppError('invalid_request', 'to must be a valid YYYY-MM-DD date');
  }
  if (from && to && from > to) {
    throw new AppError('invalid_request', 'from date cannot be after to date');
  }

  const entries = store.progressLogs
    .filter((entry) => entry.student_id === student.student_id)
    .filter((entry) => (!from || entry.date >= from) && (!to || entry.date <= to))
    .sort((a, b) => a.date.localeCompare(b.date) || a.log_id.localeCompare(b.log_id))
    .map((entry) => ({
      log_id: entry.log_id,
      student_id: entry.student_id,
      date: entry.date,
      text: entry.text,
    }));

  return { entries };
}

// 5. search_faqs
function searchFaqs(caller, args, store) {
  if (typeof args.query !== 'string' || !args.query.trim()) {
    throw new AppError('invalid_request', 'query is required');
  }

  const rawQuery = args.query.trim().toLowerCase();
  const queryTokens = tokenize(rawQuery);
  const includeInternal = canViewInternalContent(caller);

  // Keep only the latest policy when an identical FAQ question appears twice
  const latestByQuestion = new Map();
  for (const faq of store.faqs) {
    if (!includeInternal && faq.audience !== 'all') continue;
    const key = faq.question.trim().toLowerCase();
    const existing = latestByQuestion.get(key);
    if (!existing || faq.updated_at > existing.updated_at) {
      latestByQuestion.set(key, faq);
    }
  }

  const scored = [];
  for (const faq of latestByQuestion.values()) {
    const questionLower = faq.question.toLowerCase();
    const answerLower = faq.answer.toLowerCase();
    const categoryLower = (faq.category || '').toLowerCase();

    let score = 0;
    if (questionLower.includes(rawQuery)) score += 6;

    for (const token of queryTokens) {
      if (questionLower.includes(token)) score += 3;
      if (answerLower.includes(token)) score += 1;
      if (categoryLower.includes(token)) score += 1;
    }

    if (score > 0) {
      scored.push({ faq, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.faq.updated_at.localeCompare(a.faq.updated_at));

  const results = scored.map(({ faq }) => ({
    faq_id: faq.faq_id,
    question: faq.question,
    answer: faq.answer,
    updated_at: faq.updated_at,
  }));

  return { results };
}

// 6. reschedule_session
function rescheduleSession(caller, args, store) {
  if (typeof args.session_id !== 'string' || !args.session_id.trim()) {
    throw new AppError('invalid_request', 'session_id is required');
  }
  if (typeof args.new_datetime !== 'string' || !args.new_datetime.trim()) {
    throw new AppError('invalid_request', 'new_datetime is required');
  }

  const cleanSessionId = args.session_id.trim().toUpperCase();
  const session = store.sessions.find((s) => s.session_id === cleanSessionId);

  if (!session) {
    throw new AppError('not_found', `Session ${cleanSessionId} was not found`);
  }

  const student = requireStudentAccess(caller, session.student_id, store);

  if (student.status !== 'active') {
    throw new AppError('invalid_request', `Cannot reschedule sessions while student ${student.student_id} is ${student.status}`);
  }

  if (session.status !== 'scheduled') {
    throw new AppError('invalid_request', `Cannot reschedule a ${session.status} session`);
  }

  const rawNewDatetime = args.new_datetime.trim();
  // Require both time and explicit timezone offset so date-only strings don't default to 00:00Z
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawNewDatetime)) {
    throw new AppError('needs_clarification', 'Please specify a time and timezone for new_datetime (e.g. 2026-12-28T17:30:00+05:30)');
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(rawNewDatetime)) {
    throw new AppError('invalid_request', 'new_datetime must be a valid ISO-8601 datetime with timezone (e.g. 2026-12-28T17:30:00+05:30)');
  }

  const nowMs = Date.parse(store.meta.now);
  const currentStartMs = Date.parse(session.start);
  const newStartMs = Date.parse(rawNewDatetime);

  if (Number.isNaN(newStartMs)) {
    throw new AppError('invalid_request', 'new_datetime must be a valid ISO-8601 datetime');
  }
  if (currentStartMs <= nowMs) {
    throw new AppError('invalid_request', 'Cannot reschedule a session that has already passed');
  }
  if (newStartMs <= nowMs) {
    throw new AppError('invalid_request', 'new_datetime must be in the future');
  }
  if (currentStartMs - nowMs < TWELVE_HOURS_MS || newStartMs - nowMs < TWELVE_HOURS_MS) {
    throw new AppError('invalid_request', 'Sessions require at least 12 hours notice to reschedule');
  }
  if (isInWinterBreak(newStartMs)) {
    throw new AppError('invalid_request', 'No sessions can be scheduled during the winter break (Dec 30 to Jan 3)');
  }

  // Enforce monthly reschedule cap (3 per student per calendar month)
  const monthKey = getIstMonthKey(student.student_id, nowMs);
  const usedThisMonth = store.rescheduleCounts.get(monthKey) || 0;
  if (usedThisMonth >= 3) {
    throw new AppError('invalid_request', 'Monthly reschedule limit (3 per month) reached for this student');
  }

  // Prevent overlapping scheduled sessions for the same student or mentor
  const newEndMs = newStartMs + session.duration_min * 60 * 1000;
  const conflict = store.sessions.find((other) => {
    if (other.session_id === session.session_id || other.status !== 'scheduled') return false;
    const samePerson = other.student_id === session.student_id || other.mentor_id === session.mentor_id;
    if (!samePerson) return false;
    const otherStart = Date.parse(other.start);
    const otherEnd = otherStart + other.duration_min * 60 * 1000;
    return newStartMs < otherEnd && otherStart < newEndMs;
  });

  if (conflict) {
    throw new AppError('invalid_request', `Requested time conflicts with existing session ${conflict.session_id}`);
  }

  const previousStart = session.start;
  session.start = args.new_datetime.trim();
  store.rescheduleCounts.set(monthKey, usedThisMonth + 1);

  appendAction({
    timestamp: store.meta.now,
    tool: 'reschedule_session',
    caller_id: caller.callerId,
    role: caller.role,
    session_id: session.session_id,
    student_id: session.student_id,
    previous_start: previousStart,
    new_start: session.start,
  });

  return { session: formatSession(session) };
}

// 7. escalate_to_coach
function escalateToCoach(caller, args, store) {
  const student = requireStudentAccess(caller, args.student_id, store);

  if (typeof args.reason !== 'string' || !args.reason.trim()) {
    throw new AppError('invalid_request', 'reason is required');
  }
  if (typeof args.summary !== 'string' || !args.summary.trim()) {
    throw new AppError('invalid_request', 'summary is required');
  }

  const taskId = `T-${String(store.tasks.length + 1).padStart(4, '0')}`;
  const taskRecord = {
    task_id: taskId,
    student_id: student.student_id,
    coach_id: student.coach_id,
    reason: args.reason.trim(),
    summary: args.summary.trim(),
    created_by: caller.callerId,
    created_at: store.meta.now,
  };

  store.tasks.push(taskRecord);

  appendAction({
    timestamp: store.meta.now,
    tool: 'escalate_to_coach',
    caller_id: caller.callerId,
    role: caller.role,
    ...taskRecord,
  });

  return {
    task: {
      task_id: taskRecord.task_id,
      student_id: taskRecord.student_id,
      coach_id: taskRecord.coach_id,
      reason: taskRecord.reason,
    },
  };
}

// 8. log_feedback
function logFeedback(caller, args, store) {
  const student = requireStudentAccess(caller, args.student_id, store);

  if (typeof args.text !== 'string' || !args.text.trim()) {
    throw new AppError('invalid_request', 'text is required');
  }

  const feedbackId = `FB-${String(store.feedback.length + 1).padStart(4, '0')}`;
  const feedbackRecord = {
    feedback_id: feedbackId,
    student_id: student.student_id,
    text: args.text.trim(),
    logged_by: caller.callerId,
    created_at: store.meta.now,
  };

  store.feedback.push(feedbackRecord);

  appendAction({
    timestamp: store.meta.now,
    tool: 'log_feedback',
    caller_id: caller.callerId,
    role: caller.role,
    ...feedbackRecord,
  });

  return {
    feedback: {
      feedback_id: feedbackRecord.feedback_id,
      student_id: feedbackRecord.student_id,
    },
  };
}

export const TOOL_HANDLERS = {
  list_students: listStudents,
  get_roadmap: getRoadmap,
  list_sessions: listSessions,
  get_progress: getProgress,
  search_faqs: searchFaqs,
  reschedule_session: rescheduleSession,
  escalate_to_coach: escalateToCoach,
  log_feedback: logFeedback,
};

export const TOOL_DEFINITIONS = [
  {
    name: 'list_students',
    description: 'List the students this caller is allowed to view or act for, optionally filtered by a case-insensitive name substring.',
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Optional student name or partial name to filter by.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_roadmap',
    description: 'Get a student personal roadmap with goals, milestones, statuses, and due dates. Returns not_found if the student has no roadmap yet.',
    input_schema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'The student ID (e.g. ST001).' },
      },
      required: ['student_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_sessions',
    description: 'List mentor sessions for a student sorted earliest first. Optionally filter by "upcoming" (scheduled in the future) or "past" (already occurred, excluding cancelled).',
    input_schema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'The student ID (e.g. ST001).' },
        status: { type: 'string', enum: ['upcoming', 'past'], description: 'Optional filter for upcoming or past sessions.' },
      },
      required: ['student_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_progress',
    description: 'Get dated coach progress log entries for a student sorted earliest first, with optional inclusive YYYY-MM-DD date bounds.',
    input_schema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'The student ID (e.g. ST012).' },
        from: { type: 'string', description: 'Optional inclusive start date (YYYY-MM-DD).' },
        to: { type: 'string', description: 'Optional inclusive end date (YYYY-MM-DD).' },
      },
      required: ['student_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_faqs',
    description: 'Search program FAQs by keyword query. Automatically hides internal coach-only policies from teens and parents and returns the latest version of updated policies first.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search question or keywords.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'reschedule_session',
    description: 'Move an upcoming scheduled session to a new ISO-8601 datetime. Enforces 12 hours notice, active student status, winter break dates (Dec 30 - Jan 3), monthly cap (3/month), and conflict checks.',
    input_schema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'The session ID to reschedule (e.g. S005).' },
        new_datetime: { type: 'string', description: 'New ISO-8601 start datetime with timezone (e.g. 2026-12-28T17:30:00+05:30).' },
      },
      required: ['session_id', 'new_datetime'],
      additionalProperties: false,
    },
  },
  {
    name: 'escalate_to_coach',
    description: 'Create an escalation task for a student assigned coach when manual follow-up is needed (e.g. mentor change, billing, or schedule issues).',
    input_schema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'The student ID (e.g. ST009).' },
        reason: { type: 'string', description: 'Short category or reason for escalation (e.g. mentor_change).' },
        summary: { type: 'string', description: 'Clear summary of the request or issue for the coach.' },
      },
      required: ['student_id', 'reason', 'summary'],
      additionalProperties: false,
    },
  },
  {
    name: 'log_feedback',
    description: 'Record student or parent feedback or a complaint for a student.',
    input_schema: {
      type: 'object',
      properties: {
        student_id: { type: 'string', description: 'The student ID (e.g. ST010).' },
        text: { type: 'string', description: 'Feedback or complaint text.' },
      },
      required: ['student_id', 'text'],
      additionalProperties: false,
    },
  },
];
