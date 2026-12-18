import http from 'http';
import { createApp } from '../src/app.js';
import { resetData } from '../src/dataLoader.js';

export async function startTestServer() {
  resetData();
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();

  return {
    port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export function requestJson(port, method, reqPath, bodyObj) {
  return new Promise((resolve, reject) => {
    const payload = bodyObj !== undefined ? JSON.stringify(bodyObj) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: payload ? { 'Content-Type': 'application/json' } : {},
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

export function callTool(port, toolName, caller_id, role, args = {}) {
  return requestJson(port, 'POST', `/tools/${toolName}`, { caller_id, role, args });
}
