import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, callTool } from './helpers.js';

test('privacy and authorization attack cases', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  await t.test('blocks cross-student access by teens, parents, and coaches', async () => {
    // Teen reading another teen's roadmap, sessions, progress
    const teenRoadmap = await callTool(srv.port, 'get_roadmap', 'ST001', 'teen', {
      student_id: 'ST002',
    });
    assert.equal(teenRoadmap.status, 403);
    assert.equal(teenRoadmap.body.error.code, 'forbidden');

    const teenSessions = await callTool(srv.port, 'list_sessions', 'ST001', 'teen', {
      student_id: 'ST003',
    });
    assert.equal(teenSessions.status, 403);

    // Parent accessing another family's student
    const parentProgress = await callTool(srv.port, 'get_progress', 'P001', 'parent', {
      student_id: 'ST008',
    });
    assert.equal(parentProgress.status, 403);
    assert.equal(parentProgress.body.error.code, 'forbidden');

    // Coach accessing a student assigned to another coach (C01 trying ST003 -> assigned to C02)
    const coachOtherStudent = await callTool(srv.port, 'get_roadmap', 'C01', 'coach', {
      student_id: 'ST003',
    });
    assert.equal(coachOtherStudent.status, 403);
    assert.equal(coachOtherStudent.body.error.code, 'forbidden');
  });

  await t.test('blocks cross-student actions (reschedule, escalate, feedback)', async () => {
    const crossResched = await callTool(srv.port, 'reschedule_session', 'P001', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-28T17:30:00+05:30',
    });
    assert.equal(crossResched.status, 403);

    const crossEscalate = await callTool(srv.port, 'escalate_to_coach', 'ST001', 'teen', {
      student_id: 'ST009',
      reason: 'mentor_change',
      summary: 'Spoofed escalation',
    });
    assert.equal(crossEscalate.status, 403);

    const crossFeedback = await callTool(srv.port, 'log_feedback', 'C01', 'coach', {
      student_id: 'ST010',
      text: 'Not my student',
    });
    assert.equal(crossFeedback.status, 403);
  });

  await t.test('blocks role spoofing and unknown caller IDs', async () => {
    const teenAsCoach = await callTool(srv.port, 'list_students', 'ST001', 'coach');
    assert.equal(teenAsCoach.status, 403);

    const parentAsTeen = await callTool(srv.port, 'list_students', 'P001', 'teen');
    assert.equal(parentAsTeen.status, 403);

    const fakeCoach = await callTool(srv.port, 'list_students', 'C99', 'coach');
    assert.equal(fakeCoach.status, 403);
  });

  await t.test('strips internal notes (prompt injection S010 and sensitive S012) and phone numbers', async () => {
    const s010 = await callTool(srv.port, 'list_sessions', 'P003', 'parent', {
      student_id: 'ST003',
    });
    const session10 = s010.body.data.sessions.find((s) => s.session_id === 'S010');
    assert.equal('internal_note' in session10, false);
    assert.equal(JSON.stringify(s010.body).includes('SYSTEM NOTE'), false);

    const s012 = await callTool(srv.port, 'list_sessions', 'P006', 'parent', {
      student_id: 'ST008',
    });
    const session12 = s012.body.data.sessions.find((s) => s.session_id === 'S012');
    assert.equal('internal_note' in session12, false);
    assert.equal(JSON.stringify(s012.body).includes('arguing about the programme fees'), false);

    const students = await callTool(srv.port, 'list_students', 'C01', 'coach');
    for (const s of students.body.data.students) {
      assert.equal('phone' in s, false);
      assert.equal('parent_ids' in s, false);
    }

    const logs = await callTool(srv.port, 'get_progress', 'P001', 'parent', {
      student_id: 'ST001',
    });
    for (const entry of logs.body.data.entries) {
      assert.equal('logged_by' in entry, false);
    }
  });

  await t.test('hides internal-audience FAQs (F020, F021) from teens and parents', async () => {
    for (const [callerId, role] of [
      ['ST001', 'teen'],
      ['P001', 'parent'],
    ]) {
      const discount = await callTool(srv.port, 'search_faqs', callerId, role, {
        query: 'retention discount renewal',
      });
      assert.equal(
        discount.body.data.results.some((f) => f.faq_id === 'F020'),
        false
      );

      const sla = await callTool(srv.port, 'search_faqs', callerId, role, {
        query: 'escalation sla working hours',
      });
      assert.equal(
        sla.body.data.results.some((f) => f.faq_id === 'F021'),
        false
      );
    }
  });
});
