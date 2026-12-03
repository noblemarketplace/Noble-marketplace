import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const corsHeaders = {
  "Access-Control-Allow-Origin": "https://noblemarketplace.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};
Deno.serve((req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && origin !== "https://noblemarketplace.github.io") {
    return new Response(JSON.stringify({ error: "Origin not allowed." }), {
      status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  return new Response(JSON.stringify({
    error: "Noble Admin AI is temporarily paused. It can be re-enabled when API credits are available."
  }), {
    status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
});