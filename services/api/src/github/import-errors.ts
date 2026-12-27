/** Return actionable import errors without exposing Git credentials or raw stderr. */
export function classifyImportError(error: unknown): { status: 400 | 401 | 404 | 409 | 503 | 500; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (/destination.*(?:existing project|safe project directory)/i.test(message)) {
    return { status: 409, message: "This project already contains files. Import into a new project to preserve them." };
  }
  if (/authentication failed|could not read (?:username|password)|access denied|permission denied|error: 403|invalid (?:username|credentials)|bad credentials/i.test(message)) {
    return { status: 401, message: "GitHub access was denied. Reconnect GitHub and check repository permissions." };
  }
  if (/remote branch .* not found|couldn't find remote ref/i.test(message)) {
    return { status: 400, message: "The selected GitHub branch could not be found." };
  }
  if (/repository not found|not found.*repository|error: 404|requested url returned error: 404/i.test(message)) {
    return { status: 404, message: "The repository was not found or is not accessible to this GitHub account." };
  }
  if (/timed? ?out|timeout|could not resolve host|failed to connect|connection (?:reset|refused|closed)|early eof|unexpected disconnect|network is unreachable/i.test(message)) {
    return { status: 503, message: "GitHub could not be reached. The import can be retried safely." };
  }
  return { status: 500, message: "The repository could not be imported. Retry the import or check the server logs." };
}

export function validImportTarget(owner: unknown, repo: unknown, branch: unknown): boolean {
  return typeof owner === "string" && /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(owner)
    && typeof repo === "string" && /^[a-z\d_.-]{1,100}$/i.test(repo) && repo !== "." && repo !== ".."
    && (branch === undefined || (typeof branch === "string" && branch.length > 0 && branch.length <= 255
      && !branch.startsWith("-") && !/[\s\x00-\x1f\x7f]/.test(branch)));
}
