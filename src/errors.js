// Error type for user-facing failures. Messages are fixed text (never request data or keys).
// `code: "model_output"` marks a failure caused by what the model returned (malformed, refused, cut off), as opposed to
// an API/network/timeout failure. The eval uses it to grade such a turn as a tutor failure instead of excluding it.
export class AppError extends Error {
  constructor(message, { code } = {}) {
    super(message);
    if (code) this.code = code;
  }
}
