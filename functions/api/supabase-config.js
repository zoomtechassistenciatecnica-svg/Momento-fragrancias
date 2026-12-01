export async function onRequestGet({ env }) {
  const supabaseUrl = env.SUPABASE_URL || "https://lzntgformxrfvcysmhdl.supabase.co";
  const supabaseAnonKey = env.SUPABASE_ANON_KEY || "sb_publishable_kxoQRKnx2BXXQh8wuH0B3A_gRqfwAob";

  if (!supabaseUrl || !supabaseAnonKey) {
    return new Response(JSON.stringify({
      error: "Configure SUPABASE_URL e SUPABASE_ANON_KEY nas variáveis do Cloudflare Pages."
    }), {
      status: 503,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      }
    });
  }

  return new Response(JSON.stringify({ supabaseUrl, supabaseAnonKey }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
