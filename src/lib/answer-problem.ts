// Plain words for an answer that did not come from our API (a web page instead of data, a crashed
// or restarting server, no connection). Our own refusals carry their own message and are shown as is.

/** What happened and what to do, for a response whose body is not our JSON. */
export function answerProblem(status: number): string {
  if (status === 404) return 'The server does not know this action. It may be out of date: ask IT to restart it, then try again.';
  if (status === 401) return 'Your session has expired. Sign in again.';
  if (status === 413) return 'What you are sending is too large.';
  if (status === 429) return 'Too many attempts. Wait a minute, then try again.';
  if (status === 502 || status === 503 || status === 504) return 'The server is restarting or too busy. Wait a minute, then try again.';
  if (status >= 500) return `The server had a problem (error ${status}). Try again; if it happens again, tell IT.`;
  return `The server gave an answer this page could not read (code ${status}). Reload the page and try again.`;
}

type Envelope<T> = { success?: boolean; data?: T; error?: { message?: string } };

/** Reads an API answer. On failure the message says what could not be done and why. */
export async function readAnswer<T>(response: Response, fallback: string): Promise<T> {
  let result: Envelope<T> | null;
  try { result = await response.json() as Envelope<T> | null; } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw new Error(`${fallback} ${answerProblem(response.status)}`);
  }
  if (response.status === 401) throw new Error('Your session has expired. Sign in again.');
  if (!response.ok || !result?.success || result.data === undefined) {
    throw new Error(result?.error?.message || `${fallback} ${answerProblem(response.status)}`);
  }
  return result.data;
}

/** fetch() itself failed: the request never got an answer. An aborted request stays an AbortError. */
export function connectionProblem(cause: unknown, fallback: string): unknown {
  if (cause instanceof DOMException && cause.name === 'AbortError') return cause;
  return new Error(`${fallback} No answer from the server. Check the internet connection, then look at the list before you try again: it may already be saved.`);
}
