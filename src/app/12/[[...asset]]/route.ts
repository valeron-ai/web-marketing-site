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

async function serve(request: Request, { params }: Context, method: "GET" | "HEAD") {
  const asset = (await params).asset ?? [];
  const headers = responseHeaders();

  // Only the approved public page and its fixed replay assets are available.
  // Never forward the incoming authority, query, credentials or redirects.
  if (asset.length > 1 || (asset.length === 1 && !replayAssets.has(asset[0]))) {
    return new Response(null, { status: 404, headers });
  }

  const upstreamHeaders = new Headers({ "Accept-Encoding": "identity" });
  for (const name of ["Range", "If-None-Match"]) {
    const value = request.headers.get(name);
    if (value !== null) upstreamHeaders.set(name, value);
  }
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
  // Fetch may decompress an upstream response. Do not copy the compressed length.
  if (!upstream.headers.has("content-encoding")) {
    const size = upstream.headers.get("content-length");
    if (size !== null) headers.set("content-length", size);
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
