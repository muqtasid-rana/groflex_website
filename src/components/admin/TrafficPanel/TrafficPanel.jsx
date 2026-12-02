'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getVisits, getFirstVisitDate, summarize, filterOptions, MAX_VIEWS_PER_LOAD } from '@/lib/traffic';
import { CATEGORIES } from '@/lib/traffic-sources';
import { NO_TRACK_KEY } from '@/components/TrafficTracker/TrafficTracker';
import './TrafficPanel.css';

const RANGES = [
  { days: 1, label: 'Today' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
];

const SOURCES_SHOWN = 10;
const RECENT_SHOWN = 10;
const nf = new Intl.NumberFormat('en');

function fmt(n) {
  return nf.format(n);
}

function niceMax(n) {
  if (n <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(n));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * pow >= n) return step * pow;
  }
  return 10 * pow;
}

function dayLabel(d) {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function hourLabel(d) {
  return d.toLocaleTimeString('en-US', { hour: 'numeric' }).toLowerCase().replace(' ', '');
}

function whenLabel(d) {
  const today = new Date();
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`;
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday, ${time}`;
  return `${dayLabel(d)}, ${time}`;
}

function errorMessage(err) {
  if (err?.code === 'permission-denied') {
    return "Traffic can't be read yet: the Firestore rules for site_visits aren't deployed. Deploy them, then try again.";
  }
  if (err?.code === 'unavailable' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return "Traffic couldn't load because you're offline. Check your connection, then try again.";
  }
  return `Traffic couldn't load (${err?.message || 'unknown error'}). Try again, and if it keeps failing, check the Firebase console.`;
}

/* ---------- Chart ---------- */

function VisitsChart({ series }) {
  const [hover, setHover] = useState(null);
  const plotRef = useRef(null);
  const { buckets, hourly } = series;
  const max = niceMax(Math.max(...buckets.map((b) => b.views), 0));
  const n = buckets.length;
  const labelEvery = hourly ? 6 : n <= 7 ? 1 : n <= 30 ? 7 : 15;
  const total = buckets.reduce((s, b) => s + b.views, 0);
  const peak = buckets.reduce((p, b) => (b.views > p.views ? b : p), buckets[0]);
  const label = (b) => (hourly ? hourLabel(b.date) : dayLabel(b.date));

  const pick = (e) => {
    const rect = plotRef.current.getBoundingClientRect();
    const i = Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * n)));
    setHover(i);
  };

  const hb = hover !== null ? buckets[hover] : null;

  return (
    <div className="traffic-chart">
      <div className="traffic-chart__head">
        <h3 className="traffic-card__title">{hourly ? 'Page views by hour, today' : 'Page views per day'}</h3>
        <p className="traffic-card__note">
          {total === 0
            ? 'No page views in this range.'
            : `Busiest ${hourly ? 'hour' : 'day'}: ${label(peak)}, ${fmt(peak.views)} views`}
        </p>
      </div>

      <div className="traffic-chart__body">
        <div className="traffic-chart__axis" aria-hidden="true">
          <span>{fmt(max)}</span>
          <span>{fmt(max / 2)}</span>
          <span>0</span>
        </div>
        <div
          className="traffic-chart__plot"
          ref={plotRef}
          role="img"
          aria-label={`${hourly ? 'Page views by hour today' : 'Page views per day'}. ${fmt(total)} in total. Busiest: ${label(peak)} with ${fmt(peak.views)}. The table below lists every value.`}
          onPointerMove={pick}
          onPointerLeave={() => setHover(null)}
        >
          <div className="traffic-chart__grid" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="traffic-chart__bars">
            {buckets.map((b, i) => (
              <div key={i} className={`traffic-chart__slot${hover === i ? ' is-hover' : ''}`}>
                {b.views > 0 && (
                  <div className="traffic-chart__bar" style={{ height: `${(b.views / max) * 100}%` }} />
                )}
              </div>
            ))}
          </div>
          {hb && (
            <div
              className={`traffic-tip${hover > n / 2 ? ' traffic-tip--left' : ''}`}
              style={{ left: `${((hover + 0.5) / n) * 100}%` }}
              aria-hidden="true"
            >
              <strong>{fmt(hb.views)} {hb.views === 1 ? 'page view' : 'page views'}</strong>
              <span>{fmt(hb.visits)} {hb.visits === 1 ? 'visit' : 'visits'}</span>
              <span className="traffic-tip__date">
                {hourly ? `${hourLabel(hb.date)} today` : hb.date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
              </span>
            </div>
          )}
        </div>
        <span aria-hidden="true" />
        <div className="traffic-chart__xlabels" aria-hidden="true">
          {buckets.map((b, i) => {
            // The last bar gets a label too, unless it would crowd the previous one
            const shown = i % labelEvery === 0 || (i === n - 1 && (n - 1) % labelEvery >= labelEvery * 0.6);
            return shown ? (
              <span key={i} style={{ left: `${((i + 0.5) / n) * 100}%` }}>{label(b)}</span>
            ) : null;
          })}
        </div>
      </div>

      <details className="traffic-details">
        <summary>Show the numbers</summary>
        <div className="traffic-table-wrap">
          <table className="traffic-table">
            <thead>
              <tr>
                <th scope="col">{hourly ? 'Hour' : 'Day'}</th>
                <th scope="col" className="num">Page views</th>
                <th scope="col" className="num">Visits</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((b, i) => (
                <tr key={i}>
                  <td>{label(b)}</td>
                  <td className="num">{fmt(b.views)}</td>
                  <td className="num">{fmt(b.visits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/* ---------- Ranked list ---------- */

function RankedList({ title, note, rows, total, onPick, pickedName, pickLabel, footer }) {
  return (
    <div className="traffic-card">
      <h3 className="traffic-card__title">{title}</h3>
      {note && <p className="traffic-card__note">{note}</p>}
      <div className="traffic-rank__head" aria-hidden="true">
        <span />
        <span className="num">Visits</span>
        <span className="num">Views</span>
      </div>
      <ul className="traffic-rank">
        {rows.map((r) => {
          const share = total ? r.visits / total : 0;
          const picked = pickedName === r.name;
          return (
            <li key={r.name}>
              <button
                type="button"
                className={`traffic-rank__row${picked ? ' is-picked' : ''}`}
                onClick={() => onPick(r)}
                aria-pressed={picked}
                aria-label={`${r.name}${r.sub ? `, ${r.sub}` : ''}: ${fmt(r.visits)} visits, ${fmt(r.views)} page views, ${Math.round(share * 100)}% of visits. ${pickLabel}`}
              >
                <span className="traffic-rank__name">
                  <span className="traffic-rank__label">{r.name}</span>
                  {r.sub && <span className="traffic-rank__sub">{r.sub}</span>}
                  <span className="traffic-rank__track" aria-hidden="true">
                    <span className="traffic-rank__fill" style={{ width: `${Math.max(share * 100, 1.5)}%` }} />
                  </span>
                </span>
                <span className="num traffic-rank__value">{fmt(r.visits)}</span>
                <span className="num traffic-rank__views">{fmt(r.views)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {footer}
    </div>
  );
}

/* ---------- Skeleton ---------- */

function TrafficSkeleton() {
  return (
    <div className="traffic-skeleton" aria-hidden="true">
      <div className="traffic-tiles">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="traffic-tile">
            <span className="shimmer shimmer--text" />
            <span className="shimmer shimmer--value" />
          </div>
        ))}
      </div>
      <div className="traffic-card">
        <span className="shimmer shimmer--text" />
        <span className="shimmer shimmer--chart" />
      </div>
      <div className="traffic-grid">
        {[0, 1].map((i) => (
          <div key={i} className="traffic-card">
            <span className="shimmer shimmer--text" />
            {[0, 1, 2, 3, 4].map((j) => (
              <span key={j} className="shimmer shimmer--row" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- Panel ---------- */

// loadVisits / loadFirstDate can be swapped to render the panel with sample data
export default function TrafficPanel({ loadVisits = getVisits, loadFirstDate = getFirstVisitDate }) {
  const [days, setDays] = useState(30);
  const [filter, setFilter] = useState({});
  const [views, setViews] = useState(null);
  const [firstDate, setFirstDate] = useState(undefined);
  const [state, setState] = useState('loading'); // loading | ready | refreshing | error
  const [error, setError] = useState('');
  const [showAllSources, setShowAllSources] = useState(false);
  const [showAllRecent, setShowAllRecent] = useState(false);
  const [countMe, setCountMe] = useState(false);
  const loadId = useRef(0);

  // Admin browsers aren't counted unless the admin turns it back on
  useEffect(() => {
    try {
      if (localStorage.getItem(NO_TRACK_KEY) === null) localStorage.setItem(NO_TRACK_KEY, '1');
      setCountMe(localStorage.getItem(NO_TRACK_KEY) === '0');
    } catch {
      // Storage blocked: the toggle stays off and this browser isn't tracked anyway
    }
  }, []);

  const load = useCallback(async (d) => {
    const id = ++loadId.current;
    setState((s) => (s === 'ready' || s === 'refreshing' ? 'refreshing' : 'loading'));
    setError('');
    try {
      const [rows, first] = await Promise.all([loadVisits(d), firstDate === undefined ? loadFirstDate() : firstDate]);
      if (id !== loadId.current) return;
      setViews(rows);
      setFirstDate(first);
      setState('ready');
    } catch (err) {
      if (id !== loadId.current) return;
      console.error('[traffic] load failed:', err);
      setError(errorMessage(err));
      setState('error');
    }
  }, [firstDate, loadVisits, loadFirstDate]);

  useEffect(() => {
    load(days);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  const summary = useMemo(() => (views ? summarize(views, { days, filter }) : null), [views, days, filter]);
  const options = useMemo(() => (views ? filterOptions(views) : []), [views]);
  const all = useMemo(() => (views ? summarize(views, { days }) : null), [views, days]);
  // The source and category lists keep every row when one is picked, so picking highlights instead of hiding the rest
  const inCategory = useMemo(
    () => (views ? summarize(views, { days, filter: { category: filter.category } }) : null),
    [views, days, filter.category]
  );

  const filterValue = filter.source ? `s:${filter.source}` : filter.category ? `c:${filter.category}` : '';
  const filterName = filter.source || (filter.category ? CATEGORIES[filter.category] : '');

  const onFilterChange = (e) => {
    const v = e.target.value;
    setShowAllSources(false);
    if (!v) setFilter({});
    else if (v.startsWith('c:')) setFilter({ category: v.slice(2) });
    else setFilter({ source: v.slice(2) });
  };

  const toggleCountMe = (e) => {
    const on = e.target.checked;
    setCountMe(on);
    try {
      localStorage.setItem(NO_TRACK_KEY, on ? '0' : '1');
    } catch {
      // ignore
    }
  };

  const t = summary?.totals;
  const sourceRows = inCategory
    ? inCategory.sources.map((s) => ({ ...s, sub: CATEGORIES[s.category] !== s.name ? CATEGORIES[s.category] : undefined }))
    : [];
  const shownSources = showAllSources ? sourceRows : sourceRows.slice(0, SOURCES_SHOWN);
  const picked = filter.source ? summary?.sources.find((s) => s.name === filter.source) : null;
  const partial = views && views.length >= MAX_VIEWS_PER_LOAD;
  const busy = state === 'refreshing';

  return (
    <section className="traffic" aria-labelledby="traffic-title">
      <div className="traffic__head">
        <div>
          <h2 id="traffic-title" className="traffic__title">Traffic</h2>
          <p className="traffic__sub">
            Where visitors to groflex.co came from
            {firstDate ? `. Counting since ${firstDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.` : '.'}
          </p>
        </div>
      </div>

      <div className="traffic-filters">
        <div className="traffic-range" role="group" aria-label="Date range">
          {RANGES.map((r) => (
            <button
              key={r.days}
              type="button"
              className="traffic-range__btn"
              aria-pressed={days === r.days}
              onClick={() => setDays(r.days)}
            >
              {r.label}
            </button>
          ))}
        </div>

        <label className="traffic-select">
          <span className="sr-only">Source</span>
          <select value={filterValue} onChange={onFilterChange} disabled={!views}>
            <option value="">All sources</option>
            {options.map((c) => (
              <optgroup key={c.id} label={c.name}>
                <option value={`c:${c.id}`}>All {c.name.replace(/^(?!AI)\w/, (ch) => ch.toLowerCase())}</option>
                {c.sources.map((s) => (
                  <option key={s} value={`s:${s}`}>{s}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        {filterName && (
          <button type="button" className="traffic-chip" onClick={() => setFilter({})}>
            Showing {filterName}
            <span className="traffic-chip__x" aria-hidden="true">×</span>
            <span className="sr-only">. Show all sources</span>
          </button>
        )}

        <button
          type="button"
          className="admin-dash__btn admin-dash__btn--ghost traffic-refresh"
          onClick={() => load(days)}
          disabled={state === 'loading' || busy}
        >
          <i className={`fa-solid fa-rotate-right${busy ? ' fa-spin' : ''}`} aria-hidden="true"></i>
          {busy ? 'Refreshing' : 'Refresh'}
        </button>
      </div>

      {state === 'loading' && <TrafficSkeleton />}

      {state === 'error' && (
        <div className="traffic-card traffic-message" role="alert">
          <i className="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
          <p>{error}</p>
          <button type="button" className="admin-dash__btn admin-dash__btn--primary" onClick={() => load(days)}>
            Try again
          </button>
        </div>
      )}

      {summary && state !== 'loading' && state !== 'error' && (
        <div className={`traffic-body${busy ? ' is-busy' : ''}`} aria-busy={busy}>
          {partial && (
            <p className="traffic-warning" role="status">
              This range has more than {fmt(MAX_VIEWS_PER_LOAD)} page views, so only the first {fmt(MAX_VIEWS_PER_LOAD)} are counted. Pick a shorter range for exact numbers.
            </p>
          )}

          {all.totals.views === 0 ? (
            <div className="traffic-card traffic-message">
              <i className="fa-solid fa-chart-column" aria-hidden="true"></i>
              <h3>No visits {days === 1 ? 'today' : `in the last ${days} days`}</h3>
              <p>
                {firstDate
                  ? 'Pick a longer range to see earlier visits.'
                  : 'Visits to groflex.co show up here a few seconds after they happen, once the site with tracking is live.'}
              </p>
              {firstDate && days < 90 && (
                <button type="button" className="admin-dash__btn admin-dash__btn--ghost" onClick={() => setDays(90)}>
                  Show the last 90 days
                </button>
              )}
            </div>
          ) : t.views === 0 ? (
            <div className="traffic-card traffic-message">
              <i className="fa-solid fa-filter-circle-xmark" aria-hidden="true"></i>
              <h3>No visits from {filterName} in this range</h3>
              <p>Pick a longer range, or show every source.</p>
              <button type="button" className="admin-dash__btn admin-dash__btn--ghost" onClick={() => setFilter({})}>
                Show all sources
              </button>
            </div>
          ) : (
            <>
              <div className="traffic-tiles">
                <div className="traffic-tile">
                  <span className="traffic-tile__label">Visits</span>
                  <span className="traffic-tile__value">{fmt(t.visits)}</span>
                </div>
                <div className="traffic-tile">
                  <span className="traffic-tile__label">Page views</span>
                  <span className="traffic-tile__value">{fmt(t.views)}</span>
                </div>
                <div className="traffic-tile">
                  <span className="traffic-tile__label">Visitors</span>
                  <span className="traffic-tile__value">{fmt(t.visitors)}</span>
                </div>
                <div className="traffic-tile">
                  <span className="traffic-tile__label">Pages per visit</span>
                  <span className="traffic-tile__value">{t.pagesPerVisit.toFixed(1)}</span>
                </div>
              </div>

              <div className="traffic-card">
                <VisitsChart series={summary.series} />
              </div>

              <div className="traffic-grid">
                <div className="traffic-stack">
                  <RankedList
                    title="Sources"
                    note="Pick one to see only its visits"
                    rows={shownSources}
                    total={inCategory.totals.visits}
                    pickedName={filter.source}
                    pickLabel={filter.source ? 'Selected.' : 'Show only these visits.'}
                    onPick={(r) => setFilter(filter.source === r.name ? {} : { source: r.name })}
                    footer={
                      sourceRows.length > SOURCES_SHOWN && (
                        <button type="button" className="traffic-more" onClick={() => setShowAllSources((v) => !v)}>
                          {showAllSources ? 'Show fewer sources' : `Show all ${sourceRows.length} sources`}
                        </button>
                      )
                    }
                  />
                </div>

                {picked ? (
                  <div className="traffic-card">
                    <h3 className="traffic-card__title">Where {picked.name} visits came from</h3>
                    {picked.hosts.length === 0 ? (
                      <p className="traffic-card__note">
                        {picked.category === 'direct'
                          ? 'These visitors typed the address, used a bookmark, or came from an app that hides where links come from (WhatsApp, Slack, some email apps).'
                          : 'No referring website was passed for these visits.'}
                      </p>
                    ) : (
                      <ul className="traffic-hosts">
                        {picked.hosts.map((h) => (
                          <li key={h.host}>
                            <span>{h.host}</span>
                            <span className="num">{fmt(h.visits)} {h.visits === 1 ? 'visit' : 'visits'}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <RankedList
                    title="Source types"
                    note="Pick one to see only its visits"
                    rows={all.categories}
                    total={all.totals.visits}
                    pickedName={filter.category ? CATEGORIES[filter.category] : undefined}
                    pickLabel={filter.category ? 'Selected.' : 'Show only these visits.'}
                    onPick={(r) => setFilter(filter.category === r.id ? {} : { category: r.id })}
                  />
                )}
              </div>

              <div className="traffic-card">
                <h3 className="traffic-card__title">Top pages</h3>
                <div className="traffic-table-wrap">
                  <table className="traffic-table">
                    <thead>
                      <tr>
                        <th scope="col">Page</th>
                        <th scope="col" className="num">Views</th>
                        <th scope="col" className="num">Landed here</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.pages.map((p) => (
                        <tr key={p.name}>
                          <td className="traffic-table__path">
                            <a href={p.name} target="_blank" rel="noopener noreferrer">{p.name}</a>
                          </td>
                          <td className="num">{fmt(p.views)}</td>
                          <td className="num">{fmt(p.visits)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="traffic-card">
                <h3 className="traffic-card__title">Latest visits</h3>
                <div className="traffic-table-wrap">
                  <table className="traffic-table traffic-table--visits">
                    <thead>
                      <tr>
                        <th scope="col">When</th>
                        <th scope="col">Source</th>
                        <th scope="col">Landed on</th>
                        <th scope="col" className="num">Pages</th>
                        <th scope="col">Device</th>
                        <th scope="col">Country</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(showAllRecent ? summary.recent : summary.recent.slice(0, RECENT_SHOWN)).map((s) => (
                        <tr key={s.id}>
                          <td className="traffic-table__muted">{whenLabel(s.start)}</td>
                          <td>
                            {s.source}
                            {s.campaign && <span className="traffic-table__muted"> · {s.campaign}</span>}
                          </td>
                          <td className="traffic-table__path">{s.landing}</td>
                          <td className="num traffic-table__pages" data-unit={s.views === 1 ? 'page' : 'pages'}>{fmt(s.views)}</td>
                          <td className="traffic-table__muted traffic-table__cap">{s.device || '—'}</td>
                          <td className="traffic-table__muted">{s.country || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {summary.recent.length > RECENT_SHOWN && (
                  <button type="button" className="traffic-more" onClick={() => setShowAllRecent((v) => !v)}>
                    {showAllRecent ? 'Show fewer visits' : `Show the last ${summary.recent.length} visits`}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <label className="traffic-optout">
        <input type="checkbox" checked={countMe} onChange={toggleCountMe} />
        <span>
          Count my own visits from this browser
          <span className="traffic-optout__hint">
            Off by default on any browser that opens this dashboard, so your own checks don't inflate the numbers.
          </span>
        </span>
      </label>
    </section>
  );
}
