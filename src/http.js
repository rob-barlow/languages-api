// Small HTTP helpers shared by every layer.

import { MAX_BODY_BYTES } from "./config.js";

// Throw this anywhere to produce a clean JSON error response (see index.js).
// `errors` is optional: a list of separate problems, when there is more than one to report
// (the response then has both `error`, all of them joined, and `errors`, one entry each).
export class HttpError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Reads a JSON request body. Requiring the JSON content type also means a plain HTML <form>
// from another site cannot submit to this API (browsers can't send application/json from a form).
export async function readJson(request) {
  const type = request.headers.get("Content-Type") || "";
  if (!type.startsWith("application/json")) throw new HttpError(415, "Content-Type must be application/json.");

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "Request body too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Body is not valid JSON.");
  }
}
