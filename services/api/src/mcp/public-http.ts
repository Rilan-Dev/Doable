import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { resolvePublicMcpAddress } from "./ssrf-guard.js";

async function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try { return await Promise.race([operation, aborted]); }
  finally { signal.removeEventListener("abort", onAbort); }
}

/** Resolve and pin the destination for each MCP request. Redirects are rejected
 * so credentials cannot be forwarded to a different or private endpoint. */
export async function fetchPublicMcp(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const target = new URL(url);
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([timeout, init.signal]) : timeout;
  const address = await abortable(resolvePublicMcpAddress(target), signal);
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
  // The HTTP authority must come from the validated URL.
  delete headers.host;
  if (init.body != null && typeof init.body !== "string" && !(init.body instanceof Uint8Array)) {
    throw new Error("Unsupported MCP request body.");
  }
  const body = init.body as string | Uint8Array | null | undefined;
  return new Promise<Response>((resolve, reject) => {
    const request = (target.protocol === "https:" ? httpsRequest : httpRequest)(target, {
      method: init.method ?? "GET", headers, signal, family: address.family,
      lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
    }, response => {
      const status = response.statusCode ?? 502;
      if (status >= 300 && status < 400) {
        response.destroy();
        reject(new Error("MCP endpoint redirects are not allowed."));
        return;
      }
      const responseHeaders = new Headers();
      for (let i = 0; i < response.rawHeaders.length; i += 2) {
        responseHeaders.append(response.rawHeaders[i]!, response.rawHeaders[i + 1]!);
      }
      const empty = status === 204 || status === 205 || init.method === "HEAD";
      if (empty) response.resume();
      try {
        resolve(new Response(empty ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>, {
          status, headers: responseHeaders,
        }));
      } catch (error) { response.destroy(); reject(error); }
    });
    request.on("error", reject);
    request.end(body ?? undefined);
  });
}
