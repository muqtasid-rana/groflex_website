'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

/**
 * Sends one beacon per page view to /api/track for the admin Traffic dashboard.
 *
 * A visit (session) keeps the source it arrived with, so every page viewed after
 * landing from ChatGPT counts towards ChatGPT. A visit ends after 30 minutes
 * without a page view, or when the visitor arrives again from another site or link.
 *
 * Nothing is sent from localhost or preview deploys, from admin pages, from
 * automated browsers, or from a browser the admin has opted out on the dashboard.
 */

const SESSION_KEY = 'gfx_session';
const VISITOR_KEY = 'gfx_vid';
export const NO_TRACK_KEY = 'gfx_no_track';
const SESSION_GAP_MS = 30 * 60 * 1000;
const TRACKED_HOST = /(^|\.)groflex\.co$/;

let firstViewOfLoad = true;
let lastSent = { path: '', at: 0 };

function randomId() {
  return Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
}

function read(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function write(storage, key, value) {
  try {
    storage.setItem(key, value);
  } catch {
    // Storage blocked: the view still counts, it just can't be tied to a returning visitor
  }
}

function arrivalFromThisLoad() {
  const params = new URLSearchParams(window.location.search);
  let ref = '';
  try {
    if (document.referrer) ref = new URL(document.referrer).hostname.replace(/^www\./, '');
  } catch {
    ref = '';
  }
  if (TRACKED_HOST.test(ref)) ref = '';
  return {
    ref,
    utmSource: params.get('utm_source') || '',
    utmMedium: params.get('utm_medium') || '',
    utmCampaign: params.get('utm_campaign') || '',
  };
}

function track(path) {
  if (!TRACKED_HOST.test(window.location.hostname)) return;
  if (path.startsWith('/admin')) return;
  if (navigator.webdriver) return;
  if (read(localStorage, NO_TRACK_KEY) === '1') return;

  const now = Date.now();
  if (lastSent.path === path && now - lastSent.at < 1500) return;
  lastSent = { path, at: now };

  let visitor = read(localStorage, VISITOR_KEY);
  if (!visitor) {
    visitor = randomId();
    write(localStorage, VISITOR_KEY, visitor);
  }

  let session = null;
  try {
    session = JSON.parse(read(localStorage, SESSION_KEY) || 'null');
  } catch {
    session = null;
  }

  // Only a full page load carries a referrer and UTM tags; in-site navigation doesn't
  const arrival = firstViewOfLoad ? arrivalFromThisLoad() : null;
  firstViewOfLoad = false;
  const arrivedFromElsewhere = arrival && (arrival.ref || arrival.utmSource);

  const expired = !session || now - session.last > SESSION_GAP_MS;
  const newSource =
    session &&
    arrivedFromElsewhere &&
    (arrival.ref !== session.ref || arrival.utmSource !== session.utmSource);

  let entry = false;
  if (expired || newSource) {
    const from = arrival || { ref: '', utmSource: '', utmMedium: '', utmCampaign: '' };
    session = { id: randomId(), ...from };
    entry = true;
  }
  session.last = now;
  write(localStorage, SESSION_KEY, JSON.stringify(session));

  const body = JSON.stringify({
    path,
    ref: session.ref,
    utmSource: session.utmSource,
    utmMedium: session.utmMedium,
    utmCampaign: session.utmCampaign,
    session: session.id,
    visitor,
    entry,
  });

  try {
    const sent = navigator.sendBeacon?.('/api/track', new Blob([body], { type: 'application/json' }));
    if (!sent) {
      fetch('/api/track', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'application/json' } }).catch(() => {});
    }
  } catch {
    // Analytics must never break the page
  }
}

export default function TrafficTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (pathname) track(pathname);
  }, [pathname]);

  return null;
}
