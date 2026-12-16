/**
 * A failure a tool reports itself — invalid input, a read-only violation, an
 * unsupported database. Thrown from a runToolRequest body, it is returned to
 * the client under `code` as-is, skipping connection-error classification.
 *
 * Its own module, so a connector can raise it without importing the tool-request
 * runtime (and the connector registry it pulls in).
 */
export class ToolError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = "ToolError";
    this.code = code;
  }
}
