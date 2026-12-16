/*
 * Bay Area Transit Dashboard — Commute widget for Scriptable (medium size).
 *
 * Shows the dashboard's next BART trains, ferries and AC Transit buses, drive time,
 * and active alerts, from the dashboard's /api/widget. Times are clock times rather than
 * countdowns: iOS redraws widgets only every few minutes, and clock times stay true in between.
 *
 * Setup: see /scriptable/setup.html on the dashboard — a one-line installer downloads this file
 * into Scriptable as "Commute". Then add a medium Scriptable widget to the Home Screen,
 * long-press it › Edit Widget › Script: Commute.
 * When the dashboard can't be reached, it shows the last data. Rows the household has no use for
 * (no ferry near home, no commute) are left out.
 *
 * Semicolons and block comments only: this file is meant to survive being copied and pasted
 * on a phone, where line breaks sometimes get lost.
 */

/** Filled in by the dashboard when it serves this file. */
const SERVER = '__DASHBOARD__';

const C = {
  bg: new Color('#0f172a'),
  text: new Color('#e2e8f0'),
  dim: new Color('#94a3b8'),
  faint: new Color('#64748b'),
  sky: new Color('#38bdf8'),
  amber: new Color('#fbbf24'),
};

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), 'bay-area-commute.json');

async function load() {
  try {
    const req = new Request(`${SERVER}/api/widget`);
    req.timeoutInterval = 10;
    const data = await req.loadJSON();
    fm.writeString(cachePath, JSON.stringify(data));
    return { data, offline: false };
  } catch {
    /** The phone is offline or can't reach the server: fall back to the last snapshot. */
    if (fm.fileExists(cachePath)) {
      return { data: JSON.parse(fm.readString(cachePath)), offline: true };
    }
    return { data: null, offline: true };
  }
}

const fmt = (pattern) => {
  const df = new DateFormatter();
  df.dateFormat = pattern;
  return (ms) => df.string(new Date(ms));
};
const hm = fmt('h:mm');
const hma = fmt('h:mm a');

/** Departures still ahead (a minute's grace), as clock times. */
const upcoming = (list, now) => (list || []).filter((d) => d.at >= now - 60000);

function text(stack, value, { size = 13, color = C.text, weight = 'regular' } = {}) {
  const t = stack.addText(value);
  t.font = weight === 'bold' ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.75;
  return t;
}

function icon(stack, name, color = C.dim) {
  const img = stack.addImage(SFSymbol.named(name).image);
  img.imageSize = new Size(13, 13);
  img.tintColor = color;
  stack.addSpacer(5);
}

/** One commute row: icon, label, then the values pushed to the right. */
function row(w, symbol, label, fill) {
  const r = w.addStack();
  r.layoutHorizontally();
  r.centerAlignContent();
  icon(r, symbol);
  text(r, label, { color: C.dim });
  r.addSpacer();
  fill(r);
  w.addSpacer(3);
}

function build({ data, offline }) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.setPadding(12, 14, 10, 14);
  w.url = `${SERVER}/`;
  const now = Date.now();

  const head = w.addStack();
  head.centerAlignContent();
  text(head, 'Commute', { color: C.sky, weight: 'bold' });
  head.addSpacer();
  if (data) {
    text(head, `${offline ? 'offline · ' : ''}${hm(data.generatedAt)}`, {
      size: 10,
      color: offline ? C.amber : C.faint,
    });
  }
  w.addSpacer(6);

  if (!data) {
    text(w, 'Can’t reach the dashboard.', { color: C.dim });
    const hint = /\.ts\.net$/.test(SERVER) ? 'Is Tailscale on?' : 'Is this phone on its network?';
    text(w, hint, { size: 11, color: C.faint });
    w.refreshAfterDate = new Date(now + 5 * 60000);
    return w;
  }

  const trains = upcoming(data.bart && data.bart.departures, now);
  if ('bart' in data)
    row(w, 'tram.fill', 'BART', (r) => {
      if (!trains.length) return text(r, '—', { color: C.faint });
      trains.forEach((t, i) => {
        if (i > 0) text(r, ' · ', { color: C.faint });
        if (t.color) {
          const dot = r.addStack();
          dot.size = new Size(7, 7);
          dot.cornerRadius = 3.5;
          dot.backgroundColor = new Color(t.color);
          r.addSpacer(3);
        }
        text(r, hm(t.at), { weight: i === 0 ? 'bold' : 'regular' });
        if (i === 0 && t.late) text(r, ` +${t.late}`, { size: 11, color: C.amber });
      });
    });

  const sailings = upcoming(data.ferry && data.ferry.departures, now);
  if ('ferry' in data)
    row(w, 'ferry.fill', 'Ferry', (r) => {
      if (!sailings.length) return text(r, '—', { color: C.faint });
      text(r, sailings.map((s) => hma(s.at)).join(' · '), { weight: 'bold' });
      if (data.ferry.tomorrow)
        text(r, ` ${(data.ferry.day || 'tmrw').toLowerCase()}`, { size: 11, color: C.faint });
    });

  const lines = (data.buses || []).filter((b) => upcoming(b.departures, now).length);
  if ('buses' in data)
    row(w, 'bus.fill', 'Bus', (r) => {
      if (!lines.length) return text(r, '—', { color: C.faint });
      lines.forEach((b, i) => {
        if (i > 0) text(r, '   ', {});
        text(r, `${b.route} `, { size: 11, color: C.dim });
        text(
          r,
          upcoming(b.departures, now)
            .map((d) => hm(d.at))
            .join(' · '),
          {
            weight: i === 0 ? 'bold' : 'regular',
          }
        );
      });
    });

  if ('drive' in data)
    row(w, 'car.fill', 'Drive', (r) => {
      const d = data.drive;
      if (!d || d.minutes == null) return text(r, '—', { color: C.faint });
      text(r, `${d.minutes} min`, { weight: 'bold' });
      text(r, ` to ${d.to}`, { size: 11, color: C.dim });
      if (d.back != null) text(r, `  · back ${d.back}`, { size: 11, color: C.dim });
    });

  w.addSpacer();
  const a = data.alerts;
  const foot = w.addStack();
  foot.centerAlignContent();
  if (a && a.count > 0) {
    icon(foot, 'exclamationmark.triangle.fill', C.amber);
    const first = a.top[0];
    const label = first ? `${first.title.replace(/^\W+/, '')}: ${first.body}` : '';
    text(foot, `${a.count} alert${a.count === 1 ? '' : 's'} · ${label}`, {
      size: 11,
      color: C.amber,
    });
  } else {
    text(foot, 'No active alerts', { size: 11, color: C.faint });
  }

  /**
   * Ask for a redraw just after the next train or bus leaves (iOS treats this as a hint), but not
   * sooner than 5 minutes or later than 15.
   */
  const soonest = [...trains, ...lines.flatMap((b) => upcoming(b.departures, now))]
    .map((d) => d.at)
    .filter((t) => t > now)
    .sort((x, y) => x - y)[0];
  const next = Math.min(Math.max(soonest ? soonest + 60000 : 0, now + 5 * 60000), now + 15 * 60000);
  w.refreshAfterDate = new Date(next);
  return w;
}

const widget = build(await load());
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
