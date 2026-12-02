import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  Timestamp,
} from 'firebase/firestore';
import { classifyVisit, CATEGORIES } from './traffic-sources.js';

const COLLECTION = 'site_visits';
// A safety cap on one dashboard load. Past this, the dashboard says the
// numbers are partial and the range should be shortened.
export const MAX_VIEWS_PER_LOAD = 20000;

let _db = null;
async function getDb() {
  if (_db) return _db;
  const { db } = await import('./firebase');
  _db = db;
  return _db;
}

/** Start of the range: local midnight, `days - 1` days ago. */
export function rangeStart(days, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - (days - 1));
  return d;
}

// Firestore refuses a query limit above 10,000, so the range is read in pages
const PAGE_SIZE = 5000;

export async function getVisits(days) {
  const db = await getDb();
  const docs = [];
  let last = null;
  while (docs.length < MAX_VIEWS_PER_LOAD) {
    const parts = [
      collection(db, COLLECTION),
      where('at', '>=', Timestamp.fromDate(rangeStart(days))),
      orderBy('at', 'asc'),
    ];
    if (last) parts.push(startAfter(last));
    parts.push(limit(Math.min(PAGE_SIZE, MAX_VIEWS_PER_LOAD - docs.length)));
    const snap = await getDocs(query(...parts));
    docs.push(...snap.docs);
    if (snap.docs.length < PAGE_SIZE) break;
    last = snap.docs[snap.docs.length - 1];
  }
  return docs
    .map((d) => {
      const data = d.data();
      const at = data.at?.toDate?.();
      if (!at) return null;
      return { id: d.id, ...data, at, ...classifyVisit(data) };
    })
    .filter(Boolean);
}

/** The first visit ever recorded, to say since when the dashboard has numbers. */
export async function getFirstVisitDate() {
  const db = await getDb();
  const snap = await getDocs(query(collection(db, COLLECTION), orderBy('at', 'asc'), limit(1)));
  return snap.empty ? null : snap.docs[0].data().at?.toDate?.() || null;
}

function dayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function bump(map, key, make) {
  let item = map.get(key);
  if (!item) {
    item = make();
    map.set(key, item);
  }
  return item;
}

function byVisitsThenViews(a, b) {
  return b.visits - a.visits || b.views - a.views || String(a.name).localeCompare(String(b.name));
}

/**
 * Sums page views into what the dashboard shows. A visit is one session: every
 * view in it shares the source the visitor arrived from.
 *
 * @param {Array} views    classified page views, oldest first
 * @param {{ days: number, now?: Date, filter?: { category?: string, source?: string } }} opts
 */
export function summarize(views, { days, now = new Date(), filter = {} }) {
  const from = rangeStart(days, now);
  const shown = views.filter(
    (v) =>
      v.at >= from &&
      (!filter.category || v.category === filter.category) &&
      (!filter.source || v.source === filter.source)
  );

  const sessions = new Map();
  for (const v of shown) {
    const s = bump(sessions, v.session, () => ({
      id: v.session,
      visitor: v.visitor,
      source: v.source,
      category: v.category,
      ref: v.ref,
      utmSource: v.utmSource,
      campaign: v.utmCampaign,
      landing: v.path,
      start: v.at,
      device: v.device,
      country: v.country,
      views: 0,
    }));
    s.views += 1;
    // The landing page is the visit's entry view, or its earliest one if the entry fell outside the range
    if (v.entry && v.at <= s.start) {
      s.landing = v.path;
      s.start = v.at;
    }
  }

  const visitors = new Set(shown.map((v) => v.visitor));

  // Sources and categories
  const sources = new Map();
  const categories = new Map();
  for (const s of sessions.values()) {
    const src = bump(sources, s.source, () => ({
      name: s.source,
      category: s.category,
      visits: 0,
      views: 0,
      hosts: new Map(),
    }));
    src.visits += 1;
    src.views += s.views;
    // A tagged link wins over the referrer when classifying, so it's listed that way here too
    const via = s.utmSource ? `Tagged link: utm_source=${s.utmSource}` : s.ref;
    if (via) src.hosts.set(via, (src.hosts.get(via) || 0) + 1);
    const cat = bump(categories, s.category, () => ({
      id: s.category,
      name: CATEGORIES[s.category] || s.category,
      visits: 0,
      views: 0,
    }));
    cat.visits += 1;
    cat.views += s.views;
  }

  // Pages
  const pages = new Map();
  for (const v of shown) {
    bump(pages, v.path, () => ({ name: v.path, views: 0, visits: 0 })).views += 1;
  }
  for (const s of sessions.values()) {
    bump(pages, s.landing, () => ({ name: s.landing, views: 0, visits: 0 })).visits += 1;
  }

  // Time series: by hour for a single day, by day otherwise
  const hourly = days === 1;
  const buckets = [];
  const index = new Map();
  if (hourly) {
    const start = rangeStart(1, now);
    for (let h = 0; h < 24; h++) {
      const d = new Date(start);
      d.setHours(h);
      index.set(h, buckets.length);
      buckets.push({ date: d, views: 0, visits: 0 });
    }
  } else {
    const start = rangeStart(days, now);
    for (let i = 0; i < days; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      index.set(dayKey(d), buckets.length);
      buckets.push({ date: d, views: 0, visits: 0 });
    }
  }
  const keyOf = (d) => (hourly ? d.getHours() : dayKey(d));
  for (const v of shown) {
    const i = index.get(keyOf(v.at));
    if (i !== undefined) buckets[i].views += 1;
  }
  for (const s of sessions.values()) {
    const i = index.get(keyOf(s.start));
    if (i !== undefined) buckets[i].visits += 1;
  }

  const recent = [...sessions.values()].sort((a, b) => b.start - a.start).slice(0, 25);

  return {
    totals: {
      visits: sessions.size,
      views: shown.length,
      visitors: visitors.size,
      pagesPerVisit: sessions.size ? shown.length / sessions.size : 0,
    },
    sources: [...sources.values()]
      .map((s) => ({
        ...s,
        hosts: [...s.hosts.entries()].sort((a, b) => b[1] - a[1]).map(([host, visits]) => ({ host, visits })),
      }))
      .sort(byVisitsThenViews),
    categories: [...categories.values()].sort(byVisitsThenViews),
    pages: [...pages.values()].sort((a, b) => b.views - a.views || b.visits - a.visits).slice(0, 15),
    series: { hourly, buckets },
    recent,
  };
}

/** Every category and source in the loaded range, for the filter menu. */
export function filterOptions(views) {
  const cats = new Map();
  for (const v of views) {
    const c = bump(cats, v.category, () => ({ id: v.category, name: CATEGORIES[v.category] || v.category, sources: new Set() }));
    c.sources.add(v.source);
  }
  return Object.keys(CATEGORIES)
    .filter((id) => cats.has(id))
    .map((id) => {
      const c = cats.get(id);
      return { id, name: c.name, sources: [...c.sources].sort((a, b) => a.localeCompare(b)) };
    });
}
