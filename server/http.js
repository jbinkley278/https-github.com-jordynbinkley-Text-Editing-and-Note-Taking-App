/** Shared JSON error reply for route handlers: 5xx are logged, details are not leaked. */
export function sendError(res, error) {
  const status = error.status ?? 500;
  if (status >= 500) console.error(error);
  const payload = { error: status >= 500 ? "Internal server error" : (error.message || "Request failed") };
  if (error.fields) payload.fields = error.fields;
  return res.status(status).json(payload);
}

export function httpError(status, message, fields) {
  const error = new Error(message);
  error.status = status;
  if (fields) error.fields = fields;
  return error;
}
