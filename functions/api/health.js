const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Cache-Control": "no-store"
};

export function onRequest(context) {
  if (context.request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: HEADERS });
  }
  return new Response(
    JSON.stringify({
      status: "ok",
      service: "QuantPulse Financial Time-Series API",
      runtime: "Cloudflare Pages Edge Functions",
      version: "1.0.0",
      timestamp: new Date().toISOString()
    }),
    { status: 200, headers: HEADERS }
  );
}
