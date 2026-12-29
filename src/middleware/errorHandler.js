export function notFoundHandler(req, res) {
  res.status(404).json({
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(err, req, res, _next) {
  const status = Number(err.status) || 500;
  if (status >= 500) {
    console.error(`[${req.method} ${req.originalUrl}]`, err);
  }

  if (err.code === 11000) {
    return res.status(409).json({
      message: 'A record with that unique value already exists.',
    });
  }

  res.status(status).json({
    message: err.message || 'An unexpected server error occurred.',
  });
}
