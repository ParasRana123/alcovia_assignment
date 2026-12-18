import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startTestServer, requestJson, callTool } from './helpers.js';
import { loadData } from '../src/dataLoader.js';
import { ACTIONS_LOG_PATH, readActionLog } from '../src/actionStore.js';

test('sequential calls, persistence across reload, and reset', async (t) => {
  const srv = await startTestServer();
  t.after(async () => {
    await requestJson(srv.port, 'POST', '/reset');
    await srv.close();
  });

  await t.test('reschedule -> list_sessions reflects new time and ordering', async () => {
    await requestJson(srv.port, 'POST', '/reset');

    // Move ST001's second session S016 (2027-01-05) earlier than S001 (2026-12-22T18:00)
    const resched = await callTool(srv.port, 'reschedule_session', 'ST001', 'teen', {
      session_id: 'S016',
      new_datetime: '2026-12-22T15:00:00+05:30',
    });
    assert.equal(resched.status, 200);
    assert.equal(resched.body.data.session.start, '2026-12-22T15:00:00+05:30');

    const listed = await callTool(srv.port, 'list_sessions', 'ST001', 'teen', {
      student_id: 'ST001',
      status: 'upcoming',
    });
    assert.deepEqual(
      listed.body.data.sessions.map((s) => s.session_id),
      ['S016', 'S001']
    );
  });

  await t.test('enforces monthly 3-reschedule cap across sequential calls', async () => {
    await requestJson(srv.port, 'POST', '/reset');

    const times = [
      '2026-12-28T17:30:00+05:30',
      '2026-12-28T19:00:00+05:30',
      '2026-12-27T18:00:00+05:30',
    ];

    for (const dt of times) {
      const ok = await callTool(srv.port, 'reschedule_session', 'P014', 'parent', {
        session_id: 'S005',
        new_datetime: dt,
      });
      assert.equal(ok.status, 200);
    }

    const fourth = await callTool(srv.port, 'reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-27T19:30:00+05:30',
    });
    assert.equal(fourth.status, 400);
    assert.equal(fourth.body.error.code, 'invalid_request');
  });

  await t.test('persists actions to actions_log.jsonl, survives reload, and clears on /reset', async () => {
    await requestJson(srv.port, 'POST', '/reset');

    await callTool(srv.port, 'reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-28T17:30:00+05:30',
    });
    const t1 = await callTool(srv.port, 'escalate_to_coach', 'P009', 'parent', {
      student_id: 'ST009',
      reason: 'mentor_change',
      summary: 'Timings clash with football practice',
    });
    const fb1 = await callTool(srv.port, 'log_feedback', 'ST010', 'teen', {
      student_id: 'ST010',
      text: 'Workshop was too fast',
    });

    assert.equal(t1.body.data.task.task_id, 'T-0001');
    assert.equal(fb1.body.data.feedback.feedback_id, 'FB-0001');
    assert.equal(readActionLog().length, 3);

    // Simulate restart via loadData()
    loadData();

    const afterReload = await callTool(srv.port, 'list_sessions', 'P014', 'parent', {
      student_id: 'ST014',
      status: 'upcoming',
    });
    assert.equal(
      afterReload.body.data.sessions.find((s) => s.session_id === 'S005').start,
      '2026-12-28T17:30:00+05:30'
    );

    const t2 = await callTool(srv.port, 'escalate_to_coach', 'P009', 'parent', {
      student_id: 'ST009',
      reason: 'schedule_help',
      summary: 'Follow-up after reload',
    });
    assert.equal(t2.body.data.task.task_id, 'T-0002');

    // Reset restores clean dataset and deletes actions_log.jsonl
    const reset = await requestJson(srv.port, 'POST', '/reset');
    assert.equal(reset.status, 200);
    assert.equal(fs.existsSync(ACTIONS_LOG_PATH), false);

    const afterReset = await callTool(srv.port, 'list_sessions', 'P014', 'parent', {
      student_id: 'ST014',
      status: 'upcoming',
    });
    assert.equal(
      afterReset.body.data.sessions.find((s) => s.session_id === 'S005').start,
      '2026-12-29T16:30:00+05:30'
    );
  });
});
