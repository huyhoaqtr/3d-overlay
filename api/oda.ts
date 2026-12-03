// Vercel Edge proxy: /api/oda/<path> -> ${ODA_API_HOST}/<path>, gắn Authorization ở server
// để ODA_TOKEN không lộ ra trình duyệt. Cấu hình ODA_API_HOST / ODA_TOKEN trong Vercel (Secret).
export const config = { runtime: 'edge' };

const PREFIX = '/api/oda';

export default async function handler(req: Request): Promise<Response> {
  const host = process.env.ODA_API_HOST?.replace(/\/+$/, '');
  const token = process.env.ODA_TOKEN;
  if (!host || !token) {
    return new Response('Thiếu ODA_API_HOST hoặc ODA_TOKEN trên server', { status: 500 });
  }

  const url = new URL(req.url);
  const path = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) : url.pathname;

  const headers = new Headers(req.headers);
  for (const h of ['host', 'cookie', 'origin', 'referer', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'x-vercel-id']) {
    headers.delete(h);
  }
  headers.set('Authorization', token);

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const upstream = await fetch(`${host}${path}${url.search}`, {
    method: req.method,
    headers,
    body: hasBody ? req.body : undefined,
    // @ts-expect-error duplex bắt buộc khi gửi body dạng stream
    duplex: hasBody ? 'half' : undefined,
    redirect: 'manual',
  });

  const out = new Headers(upstream.headers);
  out.delete('content-encoding'); // fetch đã giải nén; tránh báo sai encoding
  out.delete('content-length');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
