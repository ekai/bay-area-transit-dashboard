<img src="public/favicon.svg" width="96" height="96" alt="" />

# Bay Area Transit Dashboard

A single-page weather and travel dashboard for the San Francisco Bay Area. It asks where you are the
first time you open it, and starts from what's nearby (see [Your location](#your-location)).

![The dashboard on a computer: weather with radar, SF Muni and AC Transit departures, tides, BART, ferries and tunnel traffic cameras, around the Embarcadero in San Francisco](docs/screenshot.png)

## Features

- **Weather** — Current conditions, hourly detail and a 5-day forecast, by ZIP or city, from
  OpenWeather, or from [Open-Meteo](https://open-meteo.com/) when there's no key for that;
  current US AQI ([Open-Meteo](https://open-meteo.com/en/docs/air-quality-api), no key) and, for
  Bay Area ZIPs, BAAQMD's Spare the Air alerts; when it's raining or due to within 12
  hours, an animated rain jar (with a duck) showing how hard, how much and when it ends (Open-Meteo's
  15-minute forecast, NOAA HRRR in the US, no key); and a looping hour of NWS NEXRAD radar around the
  place ([Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) tiles, no key, lower 48
  states only), collapsible per device
- **Sun, Moon & Tides** — Sunrise, sunset and hours of daylight, with a note when a clock change is near;
  moon phase; and NOAA tide predictions from the station nearest home, with a yellow alert for king tides (this week's highs that only about 17 days a year reach at that station) and National Weather Service coastal flood, surf, gale and other severe alerts for home and the nearest water
- **Ferry** — Next sailings from the terminal nearest home, or between any two that one boat connects
  (✏️ on the card): SF Bay Ferry, Golden Gate Ferry and the Treasure Island boat, from their published
  schedules. Tap the title for the way back. Shows the next day's schedule when few sailings remain,
  and service alerts. "Alameda" means Seaplane Lagoon, or Main St on the days it's closed
- **BART** — Next trains from the station nearest home into San Francisco, or between any two stations
  one train connects (✏️ on the card); system advisories, and the boarding station's notices
  (escalator/elevator outages, parking and access changes from bart.gov)
- **Traffic** — Drive time from home to a destination you choose (editable per device), a map that opens
  a full-screen route view with alternatives (OSRM, with 511 incidents, Flock
  license-plate cameras and speed / red-light cameras along the way, each camera showing which way
  it faces — cameras from OpenStreetMap via Overpass, each kind toggleable),
  incidents on the toll bridges you pick (✏️ on the card; the nearest to start with), and a live cam
  of the Bay Bridge or the Golden Gate Bridge (Parks Conservancy's Crissy Field camera). Near
  Alameda, also the Webster/Posey tubes: incidents, Caltrans news and cameras
- **Buses & Light Rail** — SF Muni, AC Transit, VTA, Golden Gate Transit and Marin Transit on one
  card: pick stops from any of them on each device, and only the lines you ride there if you like.
  Where two share a stop, their departures are listed together. It starts at the stop nearest home,
  or the nearest of Embarcadero station, San Rafael Transit Center and Diridon Station. Departures
  come from the timetable, with live times where 511 has them ("sched" marks the rest). Tap one for
  the next three of that line, and on AC Transit for that bus's full schedule. Below them, the
  service alerts for your stops and lines
- **Caltrain** — Real-time departures (511) for stations you pick on each device, starting at the one
  nearest home within 6 miles, or San Francisco (4th & King). Tap a departure for the next three
  trains after it, from the timetable past the live feed

Both refresh every 2 minutes, and less often when 511's hourly quota runs low.

Across the dashboard: yellow alert boxes collapse (and reopen when their alerts change), cards
can be reordered by dragging their grip, on a phone a floating button jumps to any card, and on an
iPhone it installs as a Home Screen app with push notifications for new alerts and Scriptable
widgets (see below).

## Setup

You'll need [Node.js](https://nodejs.org/) 22 or newer, on a Mac, Windows 10 or 11, or Linux. It runs on
your own computer, for the people on your network: there are no accounts or passwords, so don't put it
on the public internet. On Windows, type these commands in **Command Prompt**: PowerShell blocks `npm`
as it comes.

1. Download the project, then from its folder install the dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and add your API keys:

   ```bash
   cp .env.example .env
   ```

   On Windows: `copy .env.example .env`

3. API keys. All are optional, and free (Google's has a free allowance but asks for a billing account): a card that can't work without one says which and where to
   get it. Restart the dashboard after changing `.env`. Start with the first, which does the most:
   - `API_511_TOKEN` — [511.org](https://511.org/open-data/token) for the ferry schedules, SF Muni, AC Transit, Caltrain, VTA, Golden Gate Transit and Marin Transit, traffic events, and transit service alerts. The default quota is 60 requests/hour, shared by everything that uses it.
   - `ACTRANSIT_API_TOKEN` — [AC Transit](https://api.actransit.org/transit/Account/Register) for each bus's full schedule, and for notifications about closed stops all along your lines.
   - `OPENWEATHERMAP_API_KEY` — [OpenWeather](https://openweathermap.org/api) for the weather. Without it, or when it can't answer (a new key takes a while to start working), the forecast comes from Open-Meteo, which is free for non-commercial use.
   - `GOOGLE_MAPS_API_KEY` — [Google Cloud](https://console.cloud.google.com/) for real-time driving times and the card's small map. Enable Distance Matrix API and Maps Static API. The full-screen route view (OSRM) and destination lookups (OpenStreetMap's Nominatim) don't use Google, since its terms forbid showing its results on a non-Google map. This key is used **only** server-side and is never sent to the browser, so restrict it by IP rather than by referrer. Uses OSRM when unset. Google's terms don't allow caching Distance Matrix results, so the dashboard asks for live drive times only while it's on screen: every 15 minutes by day and hourly overnight. The iPhone widget shows OSRM times. Lookups are capped at 190 elements a day and 4,500 a month (Google's free allowance for traffic-aware requests is 5,000), counted in `data/google-usage.json` and shown on `/api/health`. Past a cap the card uses OSRM, without traffic, until the day or month rolls over.
   - `GOOGLE_MAPS_BROWSER_KEY` — optional, enables the _interactive_ traffic map (live traffic layer and route line). The Maps JavaScript API runs in the browser and cannot be proxied, so this key is necessarily visible to clients: create a **separate** key, restrict it by HTTP referrer, and enable only Maps JavaScript API and Directions API (Legacy). When unset, the traffic card falls back to a static map image proxied through the server with no key exposure.

   Weather, tides, sun, moon (calculated locally), BART, and drive times without traffic (OSRM) work without keys. Ferries, SF Muni, Caltrain, VTA, Golden Gate Transit, Marin Transit, AC Transit and road incidents need the 511 key; live traffic and the Traffic card's small map need the Google one.

4. Optional access settings:
   - `ALLOWED_ORIGINS` — browser origins permitted to call the API. Unset allows localhost, private LAN addresses, and `*.local` names on any port, which covers viewing the dashboard from a phone or tablet on your network. Set a comma-separated list to restrict it further. Other origins get no CORS headers, so an unrelated site your browser visits cannot read the API.

## Your location

A new copy asks "Where are you?" and, optionally, where you usually drive. Skip it and the dashboard
starts at the Embarcadero in San Francisco. Change the answers later under ⚙️ **Customize cards**.

They're saved in `data/settings.json` (gitignored), shared by every device, and can be edited by hand
without a restart:

```json
{
  "home": {
    "label": "1 Ferry Building, San Francisco",
    "town": "San Francisco",
    "weatherPlace": "94111",
    "lat": 37.79555,
    "lng": -122.39347
  },
  "commute": {
    "label": "Oracle Park",
    "lat": 37.77861,
    "lng": -122.38947,
    "view": { "lat": 37.787, "lng": -122.391, "zoom": 13 }
  },
  "bart": { "from": "EMBR", "to": "SFIA" },
  "buses": [{ "stop": "58222", "stopName": "Broadway & 14th St", "line": "51A" }],
  "roads": { "bridges": ["bay", "golden-gate"], "tubes": false },
  "ferry": { "from": "sausalito", "to": "sf" }
}
```

`weatherPlace` is a ZIP or a "Town, CA". `commute` can be `null`; its `view` is optional and frames
the small static map, which otherwise fits both ends.

`bart`, `buses`, `roads` and `ferry` are what the ✏️ on those cards saves. (`buses` is the AC
Transit stops that phone widgets and notifications follow, under ✏️ on Buses & Light Rail.) Leave
one out and it follows home: the nearest BART station, AC Transit stop (within a mile), toll bridge
and ferry terminal. A `bart` trip with `to` set to `null` shows every train; a bus stop without a
`line` shows every line, and an optional `label` replaces its name in notifications.

Cards with nothing near home start out hidden: BART, Ferry and Caltrain past 15 miles, and Buses &
Light Rail where none of its five operators run. Turn any of them on under ⚙️ **Customize cards**.

Push alerts and the iPhone widgets follow all of these, and leave out BART, ferries and bridges more
than 15 miles from home unless you've chosen one. A device's own choices (weather place, drive destination, bus, light rail and Caltrain stops) win over these.

## Run

```bash
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:3001

The first time on Windows, it asks whether Node.js may communicate on your networks. Allow private
networks so phones and tablets at home can open the dashboard at `http://<computer-name>:5173`.

## Remote access (Tailscale)

The dashboard is unauthenticated and meant to stay off the public internet, but a private
[Tailscale](https://tailscale.com/) tailnet lets your phone reach it as if it were on the LAN,
with no router or firewall changes:

1. Install Tailscale on the machine running the dashboard and sign in.
2. Install the Tailscale app on your phone and sign in with the **same account**.
3. On the phone (with Tailscale connected), open `http://<machine-name>.<tailnet-name>.ts.net:5173`
   — Tailscale's admin console (or the `tailscale status` command) shows the exact MagicDNS name.
   The dashboard's own CORS check already recognizes Tailscale addresses, so no extra config is
   needed.

For HTTPS — which the Home Screen app's notifications require — let Tailscale proxy the dashboard
with a certificate it manages:

```bash
tailscale serve --bg --https=443 http://127.0.0.1:5173
```

It's then at `https://<machine-name>.<tailnet-name>.ts.net/`. Turn on **HTTPS Certificates** in the
Tailscale admin console (DNS page) first. Certificates are recorded in public Certificate
Transparency logs, so the machine name gets published: rename it within Tailscale beforehand if
you'd rather it didn't (`tailscale set --hostname=<name>`). Names ending in `.ts.net` already work; to use the short name
by itself too, add it to `ALLOWED_HOSTS` in `.env`.

Vite's dev server binds to all network interfaces (`server.host: true` in `vite.config.ts`), which
is what makes it reachable over Tailscale (and the LAN) in the first place — accessing it at
`localhost:5173` still works the same as before.

## Running persistently (macOS)

To keep the dashboard up across reboots and auto-restart it if it crashes, run it as a `launchd`
LaunchAgent instead of starting `npm run dev` by hand:

1. From the project folder, fill in the template's paths, put it in place and load it:

   ```bash
   mkdir -p ~/Library/LaunchAgents ~/Library/Logs/bay-area-transit-dashboard
   sed -e "s|__PROJECT__|$PWD|" -e "s|__HOME__|$HOME|" launchd/bay-area-transit-dashboard.plist > ~/Library/LaunchAgents/bay-area-transit-dashboard.plist
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/bay-area-transit-dashboard.plist
   ```

2. Check it's running and see logs:

   ```bash
   launchctl print gui/$(id -u)/bay-area-transit-dashboard
   tail -f ~/Library/Logs/bay-area-transit-dashboard/out.log
   ```

3. To stop it (e.g. before running `npm run dev` manually):

   ```bash
   launchctl bootout gui/$(id -u)/bay-area-transit-dashboard
   ```

The agent runs `npm run dev` through an interactive login shell so it picks up `nvm`-managed
`node`/`npm` the same way an interactive terminal would; it does **not** need `PATH` set manually.
`RunAtLoad` starts it at login and `KeepAlive` restarts it if the process ever exits. If the
server crashes, `scripts/serve.mjs` starts it again within a few seconds. If Vite dies, `concurrently -k`
stops the server too, so the whole stack restarts together rather than running half-up.

If the project is on an external drive that briefly becomes unreadable, the dev stack can crash with `SIGBUS` and leave
its esbuild helpers orphaned and spinning on the CPU. The server reaps those (esbuild processes from
this project's `node_modules` whose parent is launchd) at startup and every 10 minutes.

Two things this can't do anything about: it doesn't survive the Mac actually going to **sleep**
(that suspends every process, not just this one — disable sleep in System Settings if you need the
dashboard always reachable), and if the project lives on an external drive, the agent will fail to
start and keep retrying every 15s until that drive is mounted after a reboot.

## Running persistently (Windows)

Windows support is new. It's tested automatically on a Windows machine, but hasn't had much everyday
use, so please [open an issue](https://github.com/ekai/bay-area-transit-dashboard/issues) if something
doesn't work.

To start the dashboard whenever you sign in, and again if it crashes, run this in Command Prompt from
the project folder. It doesn't need an administrator:

```bat
powershell -ExecutionPolicy Bypass -File windows\dashboard.ps1 install
```

It adds a shortcut to your Startup folder and starts the dashboard with no window. Use the same command
with another word in place of `install`:

- `status` says whether it's running, and where its log is
- `stop` stops it until you next sign in, e.g. before running `npm run dev` by hand
- `start` starts it again
- `uninstall` stops it and removes the shortcut; your settings stay

Run `install` again if you move the project folder. The log is
`%LOCALAPPDATA%\bay-area-transit-dashboard\out.log`.

It runs only while you're signed in (locking the screen is fine) and the PC is awake. To keep it always
reachable, set the PC not to sleep under Settings › System › Power.

## iPhone: Home Screen app, notifications and widgets

**Home Screen app.** Open the HTTPS address in Safari, tap Share › **Add to Home Screen**, and keep
**Open as Web App** on. It runs full screen with its own icon.

**Push notifications.** In the Home Screen app, tap 🔕 (**Get alert notifications**) in the header
and allow them; 🧪 sends a test and goes away once one arrives. A watcher on the server checks every
alert source every 10 minutes and pushes only alerts it hasn't seen (the first check after
subscribing just records what's current). Tapping a notification opens the card the alert is on.

The server makes the keys this needs the first time it runs, in `data/vapid.json` (gitignored). Keep
that file with the rest of `data/`: a device's subscription only works with the keys it was made
with. To supply your own instead, see `VAPID_PUBLIC_KEY` in `.env.example`. Subscriptions and the
watcher's record live in `data/push.json`.

**Widgets** (via the free [Scriptable](https://scriptable.app/) app). Open
`/scriptable/setup.html` on the dashboard and follow it: a one-line installer adds **Commute**, a
medium Home Screen widget (BART, ferry, bus, drive time, alerts), and **BART**, a Lock Screen
countdown to the next train. Open that page on the phone itself: the widgets use the address it was
opened at. Both read `GET /api/widget`, which leaves out what's of no use from home.

## Tech Stack

- React 18 + Vite + TypeScript
- Tailwind CSS
- Express backend (API proxy, alert watcher, Web Push)
- Leaflet (maps), dnd-kit (card reordering), web-push, hls.js (tube camera video)

## License

The code is under the [MIT License](LICENSE). The data isn't part of it: it comes from the agencies and
services named above, under their own terms, and some of those allow only personal or non-commercial use.
This project isn't affiliated with or endorsed by any of them. Times and alerts can be wrong
or out of date, so check with the source before relying on them.
