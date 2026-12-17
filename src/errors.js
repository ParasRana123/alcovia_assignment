const STATUS_BY_CODE = {
  invalid_request: 400,
  needs_clarification: 400,
  forbidden: 403,
  not_found: 404,
};

class AppError extends Error {
  constructor(code, message, statusCode) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode || STATUS_BY_CODE[code] || 400;
  }
}

function sendSuccess(res, data, statusCode = 200) {
  return res.status(statusCode).json({
    ok: true,
    data,
  });
}

function sendError(res, code, message, statusCode = 400) {
  return res.status(statusCode).json({
    ok: false,
    error: {
      code,
      message,
    },
  });
}

// Centralized Express error-handling middleware
function errorHandler(err, req, res, next) {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return sendError(res, 'invalid_request', 'Invalid JSON request body', 400);
  }

  if (err instanceof AppError) {
    return sendError(res, err.code, err.message, err.statusCode);
  }

  console.error('Unexpected error:', err);
  return sendError(res, 'invalid_request', 'Something went wrong on the server', 500);
}

module.exports = {
  AppError,
  sendSuccess,
  sendError,
  errorHandler,
};
