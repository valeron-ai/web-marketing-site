const replayOrigin = "https://valeron-hole-12.brandonmaseda.chatgpt.site";
const replayAssets = new Set([
  "current-ace-mark.webp",
  "hole-12-approach-fit.mp4",
  "hole-12-recap.jpg",
  "hole-12-recap.mp4",
  "hole-12-tee-fit.mp4",
  "r14.webp",
  "replay.css",
  "replay.js",
  "test.json",
  "wordmark.webp",
]);

const representationHeaders = [
  "accept-ranges",
  "content-range",
  "content-type",
  "etag",
  "last-modified",
];

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ asset?: string[] }> };

function responseHeaders() {
  return new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
  });
}

type ByteRange = { first: bigint | null; last: bigint | null };

function singleByteRange(value: string | null): ByteRange | null {
  // Ignore invalid/unsupported units and multipart ranges, as a plain 200.
  if (!value || value.length > 128) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const first = match[1] ? BigInt(match[1]) : null;
  const last = match[2] ? BigInt(match[2]) : null;
  if (first !== null && last !== null && last < first) return null;
  return { first, last };
}

function resolveRange(range: ByteRange, length: number) {
  if (length === 0) return null;
  const limit = BigInt(length);
  const endOfFile = limit - BigInt(1);
  if (range.first === null) {
    const suffix = range.last ?? BigInt(0);
    if (suffix === BigInt(0)) return null;
    return { start: suffix >= limit ? 0 : Number(limit - suffix), end: length - 1 };
  }
  if (range.first >= limit) return null;
  return {
    start: Number(range.first),
    end: range.last === null || range.last > endOfFile ? length - 1 : Number(range.last),
  };
}

function sliceUpstream(body: ReadableStream<Uint8Array>, start: number, count: number) {
  const reader = body.getReader();
  let skip = start;
  let remaining = count;
  let stopped = false;

  async function stop(reason?: unknown) {
    if (stopped) return;
    stopped = true;
    try {
      await reader.cancel(reason);
    } catch {
      // The source may have already been aborted by the client or runtime.
    } finally {
      reader.releaseLock();
    }
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!stopped) {
          const part = await reader.read();
          if (stopped) return;
          if (part.done) throw new Error("Upstream video ended before the requested byte range");
          const chunk = part.value;
          if (skip >= chunk.byteLength) {
            skip -= chunk.byteLength;
            continue;
          }
          const take = Math.min(chunk.byteLength - skip, remaining);
          controller.enqueue(chunk.subarray(skip, skip + take));
          skip = 0;
          remaining -= take;
          if (!remaining) {
            controller.close();
            void stop();
          }
          return;
        }
      } catch (error) {
        if (!stopped) {
          controller.error(error);
          void stop(error);
        }
      }
    },
    cancel: stop,
  });
}

function identityLength(upstream: Response) {
  const encoding = upstream.headers.get("content-encoding");
  const size = upstream.headers.get("content-length");
  if (encoding !== null && encoding.toLowerCase() !== "identity") return null;
  if (size === null || !/^\d+$/.test(size)) return null;
  const value = Number(size);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function matchesIfRange(value: string | null, upstream: Response) {
  if (value === null) return true;
  // Only a matching strong ETag is safely verifiable here. Leave dates and
  // unverified/weak validators to the origin and otherwise return the full body.
  return /^"[^"]*"$/.test(value) && value === upstream.headers.get("etag");
}

async function serve(request: Request, { params }: Context, method: "GET" | "HEAD") {
  const asset = (await params).asset ?? [];
  const headers = responseHeaders();

  // Only the approved public page and its fixed replay assets are available.
  // Never forward the incoming authority, query, credentials or redirects.
  if (asset.length > 1 || (asset.length === 1 && !replayAssets.has(asset[0]))) {
    return new Response(null, { status: 404, headers });
  }

  const isVideo = asset.length === 1 && asset[0].endsWith(".mp4");
  const requestedRange = method === "GET" ? request.headers.get("Range") : null;
  const range = isVideo ? singleByteRange(requestedRange) : null;
  const ifRange = request.headers.get("If-Range");
  const ifNoneMatch = request.headers.get("If-None-Match");
  const upstreamHeaders = new Headers({ "Accept-Encoding": "identity" });
  if (requestedRange !== null && (!isVideo || range !== null)) {
    upstreamHeaders.set("Range", requestedRange);
  }
  if (range !== null && ifRange !== null) upstreamHeaders.set("If-Range", ifRange);
  if (ifNoneMatch !== null) upstreamHeaders.set("If-None-Match", ifNoneMatch);
  const path = asset.length ? `/12/${asset[0]}` : "/";
  let upstream: Response;
  try {
    upstream = await fetch(replayOrigin + path, {
      cache: "no-store",
      headers: upstreamHeaders,
      method,
      redirect: "manual",
      signal: request.signal,
    });
  } catch {
    return new Response(null, { status: 502, headers });
  }

  if (![200, 206, 304, 404, 416].includes(upstream.status)) {
    await upstream.body?.cancel();
    return new Response(null, { status: 502, headers });
  }

  for (const name of representationHeaders) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  // Fetch may decompress an upstream response. Never use compressed lengths.
  const length = identityLength(upstream);
  if (length !== null) headers.set("content-length", String(length));

  // AVFoundation probes with bytes=0-1. This origin currently ignores Range,
  // so on a known uncompressed representation, stream exactly its real bytes.
  // Genuine 206/304/416 responses remain authoritative. If-None-Match is
  // resolved upstream; do not synthesize a partial response under it.
  if (isVideo && upstream.status === 200 && length !== null &&
      (upstream.body !== null || method === "HEAD")) {
    headers.set("accept-ranges", "bytes");
    if (range !== null && ifNoneMatch === null &&
        matchesIfRange(ifRange, upstream) && upstream.body !== null) {
      const position = resolveRange(range, length);
      if (position === null) {
        void upstream.body.cancel().catch(() => undefined);
        headers.set("content-range", `bytes */${length}`);
        headers.set("content-length", "0");
        return new Response(null, { status: 416, headers });
      }
      const { start, end } = position;
      const count = end - start + 1;
      headers.set("content-range", `bytes ${start}-${end}/${length}`);
      headers.set("content-length", String(count));
      return new Response(sliceUpstream(upstream.body, start, count), { status: 206, headers });
    }
  }

  // Keep the response streamed rather than buffering large video assets in the function.
  return new Response(method === "HEAD" || upstream.status === 304 ? null : upstream.body, {
    status: upstream.status,
    headers,
  });
}

export function GET(request: Request, context: Context) {
  return serve(request, context, "GET");
}

export function HEAD(request: Request, context: Context) {
  return serve(request, context, "HEAD");
}
