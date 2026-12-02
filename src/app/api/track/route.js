// Records one page view for the admin Traffic dashboard.
// The browser sends a tiny beacon; this route drops bots, adds device and
// country, and writes one `site_visits` document through Firestore's REST API,
// so public pages never load the Firestore SDK. The Firestore rules check the
// shape of every write (see the site_visits block in the rules).

export const runtime = 'nodejs';

const PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;

// Only automated browsers reach this route (it's called by page JavaScript),
// so the list stays narrow: in-app browsers like Instagram's are real visitors.
const BOT_UA = /bot\b|bot\/|crawl|spider|slurp|scrape|headless|lighthouse|pagespeed|curl|wget|python|node-fetch|axios/i;

function str(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function deviceFrom(ua) {
  if (/ipad|tablet|kindle|silk|android(?!.*mobile)/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android/i.test(ua)) return 'mobile';
  return 'desktop';
}

function autoId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 20; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

export async function POST(req) {
  const ua = req.headers.get('user-agent') || '';
  if (!ua || BOT_UA.test(ua)) return new Response(null, { status: 204 });

  let body;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return Response.json({ error: 'The page view could not be read. Send it as JSON.' }, { status: 400 });
  }

  const path = str(body?.path, 300);
  const session = str(body?.session, 40);
  const visitor = str(body?.visitor, 40);
  if (!path.startsWith('/') || !session || !visitor) {
    return Response.json({ error: 'A page view needs a path, a session and a visitor id.' }, { status: 400 });
  }
  if (path.startsWith('/admin') || path.startsWith('/api')) return new Response(null, { status: 204 });

  const country = str(req.headers.get('x-vercel-ip-country'), 3).toUpperCase();
  const fields = {
    path: { stringValue: path },
    ref: { stringValue: str(body?.ref, 200).toLowerCase() },
    utmSource: { stringValue: str(body?.utmSource, 100) },
    utmMedium: { stringValue: str(body?.utmMedium, 100) },
    utmCampaign: { stringValue: str(body?.utmCampaign, 100) },
    session: { stringValue: session },
    visitor: { stringValue: visitor },
    entry: { booleanValue: body?.entry === true },
    device: { stringValue: deviceFrom(ua) },
    country: { stringValue: country },
  };

  const base = `projects/${PROJECT_ID}/databases/(default)/documents`;
  try {
    const res = await fetch(
      `https://firestore.googleapis.com/v1/${base}:commit?key=${API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          writes: [
            {
              update: { name: `${base}/site_visits/${autoId()}`, fields },
              updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
              currentDocument: { exists: false },
            },
          ],
        }),
      }
    );
    if (!res.ok) {
      console.error('[track] Firestore refused the page view:', res.status, await res.text());
      return Response.json({ error: 'The page view was not saved.' }, { status: 502 });
    }
  } catch (err) {
    console.error('[track] Could not reach Firestore:', err?.message || err);
    return Response.json({ error: 'The page view was not saved.' }, { status: 502 });
  }

  return new Response(null, { status: 204 });
}
