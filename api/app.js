// The Vercel loader for the tournament app.
//
// A plain vercel.json rewrite cannot serve this app. Supabase's gateway
// overrides whatever an Edge Function sets and returns HTML as
//   content-type: text/plain
//   x-content-type-options: nosniff
//   content-security-policy: default-src 'none'; sandbox
// which is their abuse protection for *.supabase.co. A rewrite proxies those
// headers through verbatim, so the browser prints the source instead of
// rendering it, and the sandbox CSP would block every script even if it did.
//
// So we re-emit the body under our own headers and deliberately do NOT copy
// the upstream content-type, nosniff or CSP.

const UPSTREAM =
  'https://sypbqpkvwzzvazcpjptu.supabase.co/functions/v1/bashers-app';

module.exports = async (req, res) => {
  let upstream;
  try {
    upstream = await fetch(UPSTREAM, { headers: { accept: 'text/html' } });
  } catch (error) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(502).send('Could not reach the app: ' + error.message);
  }

  // fetch() has already undone the upstream gzip, so send plain text and let
  // Vercel apply its own compression.
  const body = await upstream.text();

  // no-store because the UI ships by rewriting database rows: a cached copy
  // here would keep serving the previous artifact after a deploy.
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader(
    'Content-Type',
    upstream.ok ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8'
  );
  return res.status(upstream.status).send(body);
};
