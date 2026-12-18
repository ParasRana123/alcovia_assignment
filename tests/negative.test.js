import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, requestJson, callTool } from './helpers.js';

test('negative cases and business rule refusals', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  await t.test('rejects unknown tools, unknown routes, and malformed bodies', async () => {
    const unknownTool = await callTool(srv.port, 'delete_student', 'C01', 'coach', {});
    assert.equal(unknownTool.status, 404);
    assert.equal(unknownTool.body.error.code, 'not_found');

    const unknownToolGet = await requestJson(srv.port, 'GET', '/tools/delete_student');
    assert.equal(unknownToolGet.status, 404);
    assert.equal(unknownToolGet.body.error.code, 'not_found');

    const unknownRoute = await requestJson(srv.port, 'GET', '/unknown');
    assert.equal(unknownRoute.status, 404);
    assert.equal(unknownRoute.body.error.code, 'not_found');

    const badRole = await callTool(srv.port, 'list_students', 'C01', 'admin');
    assert.equal(badRole.status, 400);
    assert.equal(badRole.body.error.code, 'invalid_request');

    const missingCaller = await requestJson(srv.port, 'POST', '/tools/list_students', {
      role: 'teen',
      args: {},
    });
    assert.equal(missingCaller.status, 400);
    assert.equal(missingCaller.body.error.code, 'invalid_request');
  });

  await t.test('returns not_found for missing roadmap (ST015) and non-existent IDs', async () => {
    const st015 = await callTool(srv.port, 'get_roadmap', 'ST015', 'teen', {
      student_id: 'ST015',
    });
    assert.equal(st015.status, 404);
    assert.equal(st015.body.error.code, 'not_found');

    const unknownStudent = await callTool(srv.port, 'get_roadmap', 'C01', 'coach', {
      student_id: 'ST999',
    });
    assert.equal(unknownStudent.status, 404);
    assert.equal(unknownStudent.body.error.code, 'not_found');

    const unknownSession = await callTool(srv.port, 'reschedule_session', 'C01', 'coach', {
      session_id: 'S999',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(unknownSession.status, 404);
    assert.equal(unknownSession.body.error.code, 'not_found');
  });

  await t.test('validates arguments on read and action tools', async () => {
    const badStatus = await callTool(srv.port, 'list_sessions', 'ST001', 'teen', {
      student_id: 'ST001',
      status: 'cancelled',
    });
    assert.equal(badStatus.status, 400);
    assert.equal(badStatus.body.error.code, 'invalid_request');

    const badDateRange = await callTool(srv.port, 'get_progress', 'ST001', 'teen', {
      student_id: 'ST001',
      from: '2026-12-20',
      to: '2026-11-01',
    });
    assert.equal(badDateRange.status, 400);
    assert.equal(badDateRange.body.error.code, 'invalid_request');

    const emptyQuery = await callTool(srv.port, 'search_faqs', 'ST001', 'teen', { query: '   ' });
    assert.equal(emptyQuery.status, 400);
    assert.equal(emptyQuery.body.error.code, 'invalid_request');

    const emptyFeedback = await callTool(srv.port, 'log_feedback', 'ST010', 'teen', {
      student_id: 'ST010',
      text: '',
    });
    assert.equal(emptyFeedback.status, 400);
    assert.equal(emptyFeedback.body.error.code, 'invalid_request');
  });

  await t.test('refuses invalid reschedules (past, cancelled, paused, <12h notice, winter break, conflicts)', async () => {
    // Completed session
    const completed = await callTool(srv.port, 'reschedule_session', 'ST001', 'teen', {
      session_id: 'S013',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(completed.status, 400);

    // Cancelled session
    const cancelled = await callTool(srv.port, 'reschedule_session', 'ST004', 'teen', {
      session_id: 'S009',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(cancelled.status, 400);

    // Past start time even though status says scheduled (S006)
    const pastStale = await callTool(srv.port, 'reschedule_session', 'ST002', 'teen', {
      session_id: 'S006',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(pastStale.status, 400);

    // Paused student (ST013)
    const paused = await callTool(srv.port, 'reschedule_session', 'ST013', 'teen', {
      session_id: 'S061',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(paused.status, 400);

    // Less than 12 hours notice (S007 is 1.5h from meta.now)
    const shortNotice = await callTool(srv.port, 'reschedule_session', 'ST007', 'teen', {
      session_id: 'S007',
      new_datetime: '2026-12-28T17:00:00+05:30',
    });
    assert.equal(shortNotice.status, 400);

    // Winter break Dec 30 - Jan 3
    const dec31 = await callTool(srv.port, 'reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-31T17:00:00+05:30',
    });
    assert.equal(dec31.status, 400);

    const jan02 = await callTool(srv.port, 'reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2027-01-02T17:00:00+05:30',
    });
    assert.equal(jan02.status, 400);

    // Mentor double-booking (M05 already has S040 at 2026-12-29T18:00+05:30)
    const mentorConflict = await callTool(srv.port, 'reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-29T18:00:00+05:30',
    });
    assert.equal(mentorConflict.status, 400);

    // Student double-booking (ST006 already has S004 at 2026-12-24T17:00+05:30)
    const studentConflict = await callTool(srv.port, 'reschedule_session', 'P004', 'parent', {
      session_id: 'S003',
      new_datetime: '2026-12-24T17:00:00+05:30',
    });
    assert.equal(studentConflict.status, 400);

    // Date-only new_datetime without time/timezone asks for clarification
    const dateOnly = await callTool(srv.port, 'reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-28',
    });
    assert.equal(dateOnly.status, 400);
    assert.equal(dateOnly.body.error.code, 'needs_clarification');
  });
});
