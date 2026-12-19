const API = "https://api.mangadex.org";
const REPORT = "https://api.mangadex.network/report";
const UA = "Animenaplo/1.0 (personal manga reader)";

const API_OK = /^\/(manga|chapter|at-home\/server)(\/|\?|$)/;
const hostOk = (h) => /(^|\.)mangadex\.(network|org)$/i.test(h);
const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...extra },
  });

async function report(payload) {
  try {
    await fetch(REPORT, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": UA },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2500),
    });
  } catch (_) {}
}

export async function GET(req) {
  const u = new URL(req.url);

  const ref = req.headers.get("referer");
  if (ref) {
    try {
      if (new URL(ref).host !== u.host) return json({ error: "forbidden" }, 403);
    } catch (_) {
      return json({ error: "forbidden" }, 403);
    }
  }

  /* ---------- API proxy ---------- */
  const p = u.searchParams.get("p");
  if (p !== null) {
    if (!API_OK.test(p) || p.includes("..")) return json({ error: "bad path" }, 400);
    try {
      const up = await fetch(API + p, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      const body = await up.text();
      return new Response(body, {
        status: up.status,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": p.startsWith("/at-home") ? "no-store" : "public, max-age=300",
        },
      });
    } catch (e) {
      return json({ error: "upstream failed", detail: String(e) }, 502);
    }
  }

  /* ---------- kép proxy + MD@H report ---------- */
  const raw = u.searchParams.get("img");
  if (raw !== null) {
    let t;
    try {
      t = new URL(raw);
    } catch (_) {
      return json({ error: "bad url" }, 400);
    }
    if (
      t.protocol !== "https:" ||
      !hostOk(t.hostname) ||
      !/\/(data|data-saver)\/[^/]+\/[^/]+$/.test(t.pathname)
    ) {
      return json({ error: "host or path not allowed" }, 403);
    }

    const t0 = Date.now();
    let ok = false, bytes = 0, cached = false, res = null, buf = null;
    try {
      res = await fetch(t.href, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(20000),
      });
      cached = (res.headers.get("x-cache") || "").toUpperCase().startsWith("HIT");
      if (res.ok) {
        buf = await res.arrayBuffer();
        bytes = buf.byteLength;
        ok = true;
      }
    } catch (_) {
      ok = false;
    }
    const duration = Date.now() - t0;

    if (/\.mangadex\.network$/i.test(t.hostname)) {
      await report({ url: t.href, success: ok, bytes, duration, cached });
    }

    if (!ok) return json({ error: "upstream image failed" }, 502);
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": res.headers.get("content-type") || "image/jpeg",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  }

  return json({ error: "missing p or img" }, 400);
}
