import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestServer, requestJson, callTool } from './helpers.js';

const sampleCalls = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'data', 'sample_calls.json'), 'utf8')
);

test('positive cases', async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  await t.test('GET /, GET /health, and GET /tools return expected metadata', async () => {
    const root = await requestJson(srv.port, 'GET', '/');
    assert.equal(root.status, 200);
    assert.equal(root.body.ok, true);
    assert.equal(root.body.data.status, 'ok');

    const health = await requestJson(srv.port, 'GET', '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, {
      ok: true,
      data: { status: 'ok', now: '2026-12-21T10:00:00+05:30' },
    });

    const tools = await requestJson(srv.port, 'GET', '/tools');
    assert.equal(tools.status, 200);
    assert.equal(tools.body.data.tools.length, 8);
    for (const tool of tools.body.data.tools) {
      assert.ok(tool.name);
      assert.ok(tool.description);
      assert.equal(tool.input_schema.type, 'object');
    }

    const toolDetail = await requestJson(srv.port, 'GET', '/tools/list_students');
    assert.equal(toolDetail.status, 200);
    assert.equal(toolDetail.body.data.tool.name, 'list_students');
    assert.equal(toolDetail.body.data.usage.method, 'POST');
  });

  await t.test('all 8 sample_calls.json examples return exact expected output', async () => {
    await requestJson(srv.port, 'POST', '/reset');

    for (const sample of sampleCalls) {
      const res = await requestJson(srv.port, 'POST', `/tools/${sample.tool}`, sample.request);
      assert.equal(res.status, 200);
      if (sample.tool === 'search_faqs') {
        assert.deepEqual(res.body.data.results[0], sample.response.data.results[0]);
      } else {
        assert.deepEqual(res.body, sample.response);
      }
    }

    await requestJson(srv.port, 'POST', '/reset');
  });

  await t.test('multi-child parent and multi-parent student access works', async () => {
    const p004 = await callTool(srv.port, 'list_students', 'P004', 'parent');
    assert.deepEqual(
      p004.body.data.students.map((s) => s.student_id),
      ['ST005', 'ST006']
    );

    const p006 = await callTool(srv.port, 'get_roadmap', 'P006', 'parent', { student_id: 'ST008' });
    const p007 = await callTool(srv.port, 'get_roadmap', 'P007', 'parent', { student_id: 'ST008' });
    assert.equal(p006.status, 200);
    assert.equal(p007.status, 200);
    assert.equal(p006.body.data.student_id, 'ST008');
  });

  await t.test('coach name search finds both Aaravs despite messy whitespace/casing', async () => {
    const res = await callTool(srv.port, 'list_students', 'C02', 'coach', { name: 'aarav' });
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.data.students.map((s) => s.student_id),
      ['ST003', 'ST011']
    );
    assert.equal(res.body.data.students[1].name, 'aarav khanna');
  });

  await t.test('list_sessions handles UTC Z, stale scheduled S006, cancelled S009, and duplicate S057', async () => {
    // S007 uses Z timestamp (11:30 IST > 10:00 IST now), so it is upcoming
    const st007 = await callTool(srv.port, 'list_sessions', 'ST007', 'teen', {
      student_id: 'ST007',
      status: 'upcoming',
    });
    assert.ok(st007.body.data.sessions.some((s) => s.session_id === 'S007'));

    // S006 is in the past even though status says scheduled
    const st002Upcoming = await callTool(srv.port, 'list_sessions', 'ST002', 'teen', {
      student_id: 'ST002',
      status: 'upcoming',
    });
    const st002Past = await callTool(srv.port, 'list_sessions', 'ST002', 'teen', {
      student_id: 'ST002',
      status: 'past',
    });
    assert.equal(st002Upcoming.body.data.sessions.some((s) => s.session_id === 'S006'), false);
    assert.equal(st002Past.body.data.sessions.some((s) => s.session_id === 'S006'), true);

    // S009 (cancelled) excluded from upcoming/past, included when status omitted
    const st004All = await callTool(srv.port, 'list_sessions', 'ST004', 'teen', {
      student_id: 'ST004',
    });
    const st004Upcoming = await callTool(srv.port, 'list_sessions', 'ST004', 'teen', {
      student_id: 'ST004',
      status: 'upcoming',
    });
    assert.equal(st004All.body.data.sessions.some((s) => s.session_id === 'S009'), true);
    assert.equal(st004Upcoming.body.data.sessions.some((s) => s.session_id === 'S009'), false);

    // S057 appears only once for ST012
    const st012 = await callTool(srv.port, 'list_sessions', 'ST012', 'teen', {
      student_id: 'ST012',
    });
    const s057Count = st012.body.data.sessions.filter((s) => s.session_id === 'S057').length;
    assert.equal(s057Count, 1);
  });

  await t.test('get_progress normalizes DD/MM/YYYY dates and lowercase student_id', async () => {
    const st002 = await callTool(srv.port, 'get_progress', 'ST002', 'teen', {
      student_id: 'ST002',
      from: '2026-12-17',
      to: '2026-12-17',
    });
    assert.equal(st002.body.data.entries.length, 1);
    assert.equal(st002.body.data.entries[0].log_id, 'L006');
    assert.equal(st002.body.data.entries[0].date, '2026-12-17');

    const st003 = await callTool(srv.port, 'get_progress', 'ST003', 'teen', {
      student_id: 'ST003',
    });
    assert.ok(st003.body.data.entries.some((e) => e.log_id === 'L010'));
  });

  await t.test('search_faqs returns latest policy first and allows internal FAQs for coaches', async () => {
    const resched = await callTool(srv.port, 'search_faqs', 'ST001', 'teen', {
      query: 'how do i reschedule a session',
    });
    assert.equal(resched.body.data.results[0].faq_id, 'F017');

    const refund = await callTool(srv.port, 'search_faqs', 'P001', 'parent', {
      query: 'refund policy',
    });
    assert.equal(refund.body.data.results[0].faq_id, 'F018');

    const coachFaq = await callTool(srv.port, 'search_faqs', 'C01', 'coach', {
      query: 'escalation sla',
    });
    assert.equal(coachFaq.body.data.results[0].faq_id, 'F021');
  });
});
