/*
 * Bay Area Transit Dashboard — BART Lock Screen widget for Scriptable.
 *
 * A live countdown to the next train on the dashboard's BART card, from the dashboard's
 * /api/widget. Works as a Lock Screen widget (rectangular, circular or inline above the clock) and
 * as a small Home Screen widget.
 *
 * The countdown is iOS's own ticking timer, so it stays live between redraws. Past zero, iOS keeps
 * counting (upward) until the widget is redrawn, so the widget asks for a redraw just after the
 * train leaves (iOS treats that as a hint) and the rectangular and small sizes also list the next
 * trains as clock times, which stay right either way.
 *
 * Setup: see /scriptable/setup.html on the dashboard. Then on the Lock Screen: long-press › Customize
 * › Lock Screen › tap the widget area › Scriptable › pick a size, tap it, and choose Script: BART.
 * When the dashboard can't be reached it uses the last data, while those trains are still ahead.
 *
 * Semicolons and block comments only: this file is meant to survive being copied and pasted
 * on a phone, where line breaks sometimes get lost.
 */

/** Filled in by the dashboard when it serves this file. */
const SERVER = '__DASHBOARD__';
/** Count down to a train at least this far ahead, so the timer isn't already about to pass zero. */
const MIN_LEAD_MS = 60 * 1000;

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), 'bay-area-bart.json');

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

const df = new DateFormatter();
df.dateFormat = 'h:mm';
const hm = (ms) => df.string(new Date(ms));

/** "SFO/Millbrae" → "SFO", "Daly City" stays: short enough for a Lock Screen line. */
const shortDest = (d) => (d ? d.split('/')[0] : '');

function text(stack, value, size, bold) {
  const t = stack.addText(value);
  t.font = bold ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.6;
  return t;
}

function timer(stack, ms, size) {
  const d = stack.addDate(new Date(ms));
  d.applyTimerStyle();
  d.font = Font.semiboldSystemFont(size);
  d.lineLimit = 1;
  d.minimumScaleFactor = 0.6;
  return d;
}

function symbol(stack, name, size) {
  const img = stack.addImage(SFSymbol.named(name).image);
  img.imageSize = new Size(size, size);
  return img;
}

function build({ data, offline }, family) {
  const w = new ListWidget();
  w.url = `${SERVER}/`;
  const now = Date.now();
  const trains = ((data && data.bart && data.bart.departures) || []).filter((t) => t.at > now);
  const target = trains.find((t) => t.at - now >= MIN_LEAD_MS) || trains[0];
  const later = target ? trains.filter((t) => t.at > target.at) : [];

  /** Redraw just after the counted-down train leaves; otherwise retry in 5 minutes. */
  w.refreshAfterDate = new Date(target ? target.at + 15 * 1000 : now + 5 * 60 * 1000);

  if (family === 'accessoryInline') {
    /** One line above the clock: only text renders here, so clock times rather than a timer. */
    text(w, trains.length ? `BART ${trains.map((t) => hm(t.at)).join(' · ')}` : 'BART —', 12);
    return w;
  }

  if (family === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true;
    const col = w.addStack();
    col.layoutVertically();
    col.centerAlignContent();
    const top = col.addStack();
    top.addSpacer();
    symbol(top, 'tram.fill', 14);
    top.addSpacer();
    const mid = col.addStack();
    mid.addSpacer();
    if (target) timer(mid, target.at, 15);
    else text(mid, '—', 15, true);
    mid.addSpacer();
    return w;
  }

  /** Rectangular Lock Screen widget, and the small Home Screen size. */
  const small = family === 'small';
  if (small) {
    w.backgroundColor = new Color('#0f172a');
    w.setPadding(12, 14, 12, 14);
  }
  const head = w.addStack();
  head.centerAlignContent();
  symbol(head, 'tram.fill', small ? 13 : 11);
  head.addSpacer(4);
  const station = ((data && data.bart && data.bart.from) || '').replace(/^West /, 'W ');
  const title = ['BART', offline ? 'offline' : station].filter(Boolean).join(' · ');
  text(head, title, small ? 13 : 11);
  w.addSpacer(small ? 6 : 1);

  if (!target) {
    /** The dashboard leaves BART out when no station is near home and none has been chosen. */
    const none = data && !('bart' in data) ? 'No station near home' : 'No trains soon';
    text(w, data ? none : 'Can’t reach dashboard', small ? 15 : 13, true);
    return w;
  }

  const main = w.addStack();
  main.centerAlignContent();
  timer(main, target.at, small ? 30 : 20);
  main.addSpacer(5);
  text(main, shortDest(target.destination), small ? 13 : 11);
  if (target.late) text(main, ` +${target.late}`, small ? 13 : 11);

  if (later.length) {
    if (small) w.addSpacer();
    text(w, `then ${later.map((t) => hm(t.at)).join(' · ')}`, small ? 13 : 11);
  }
  return w;
}

const family = config.widgetFamily || 'accessoryRectangular';
const widget = build(await load(), family);
if (config.runsInWidget) {
  Script.setWidget(widget);
} else if (widget.presentAccessoryRectangular) {
  await widget.presentAccessoryRectangular();
} else {
  await widget.presentSmall();
}
Script.complete();
