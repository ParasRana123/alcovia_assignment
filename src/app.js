import express from 'express';
import { getStore, loadData, resetData } from './dataLoader.js';
import { AppError, sendSuccess, errorHandler } from './errors.js';
import { authenticateCaller } from './permissions.js';
import { TOOL_HANDLERS, TOOL_DEFINITIONS } from './tools.js';

export function createApp() {
  const app = express();

  // Load dataset into memory on startup
  loadData();

  app.use(express.json());

  app.get('/', (req, res) => {
    const store = getStore();
    return sendSuccess(res, {
      service: 'Alcovia Assistant Tool Service',
      status: 'ok',
      now: store.meta.now,
      endpoints: ['GET /health', 'GET /tools', 'POST /tools/:toolName', 'POST /reset'],
    });
  });

  app.get('/health', (req, res) => {
    const store = getStore();
    return sendSuccess(res, {
      status: 'ok',
      now: store.meta.now,
    });
  });

  app.get('/tools', (req, res) => {
    return sendSuccess(res, { tools: TOOL_DEFINITIONS });
  });

  app.get('/tools/:toolName', (req, res) => {
    const { toolName } = req.params;
    const tool = TOOL_DEFINITIONS.find((item) => item.name === toolName);
    if (!tool) {
      throw new AppError('not_found', `Unknown tool: ${toolName}`);
    }

    return sendSuccess(res, {
      tool,
      usage: {
        method: 'POST',
        path: `/tools/${toolName}`,
        body: {
          caller_id: 'P001',
          role: 'parent',
          args: {},
        },
      },
    });
  });

  app.post('/tools/:toolName', (req, res) => {
    const { toolName } = req.params;
    if (!Object.hasOwn(TOOL_HANDLERS, toolName)) {
      throw new AppError('not_found', `Unknown tool: ${toolName}`);
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new AppError('invalid_request', 'Request body must be a JSON object');
    }

    const store = getStore();
    const caller = authenticateCaller(body.caller_id, body.role, store);

    const args = body.args === undefined ? {} : body.args;
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw new AppError('invalid_request', 'args must be a JSON object');
    }

    const data = TOOL_HANDLERS[toolName](caller, args, store);
    return sendSuccess(res, data);
  });

  app.post('/reset', (req, res) => {
    resetData();
    return sendSuccess(res, { reset: true });
  });

  app.use((req, res, next) => {
    next(new AppError('not_found', `Route ${req.method} ${req.path} not found`));
  });

  app.use(errorHandler);

  return app;
}
