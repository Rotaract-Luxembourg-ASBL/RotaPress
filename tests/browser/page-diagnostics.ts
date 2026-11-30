import type { Page } from "@playwright/test";

/**
 * Records when a page asked for and received `path`, and its script errors, so a
 * timeout can say whether the request was sent, answered or never made. Paths only:
 * query strings can carry OAuth state.
 */
export function watchPage(page: Page, path: string) {
  const started = Date.now();
  const events: string[] = [];
  const at = () => `+${((Date.now() - started) / 1000).toFixed(1)}s`;
  const matches = (url: string) => new URL(url).pathname === path;
  page.on("request", (request) => {
    if (matches(request.url())) events.push(`${at()} ${path} sent`);
  });
  page.on("response", (response) => {
    if (matches(response.url()))
      events.push(`${at()} ${path} answered ${response.status()}`);
  });
  page.on("requestfailed", (request) => {
    if (matches(request.url()))
      events.push(`${at()} ${path} failed: ${request.failure()?.errorText ?? "unknown"}`);
  });
  page.on("pageerror", (error) => events.push(`${at()} script error: ${error.message}`));
  return () => events.join("; ") || `${path} was never requested`;
}

/** Runs `step`; on failure, adds the page's record to the error message. */
export async function explainFailure<T>(
  summary: () => string,
  step: () => Promise<T>,
): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (error instanceof Error)
      error.message = `${error.message}\nPage record: ${summary()}`;
    throw error;
  }
}
