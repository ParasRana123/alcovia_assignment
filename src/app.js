const express = require('express');
const { getStore, loadData, resetData } = require('./dataLoader');
const { AppError, sendSuccess, errorHandler } = require('./errors');

function createApp() {
  const app = express();

  // Load dataset into memory on startup
  loadData();

  app.use(express.json());

  app.get('/health', (req, res) => {
    const store = getStore();
    return sendSuccess(res, {
      status: 'ok',
      now: store.meta.now,
    });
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

module.exports = { createApp };
