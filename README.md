# IITG AutoLogin N+ (v3.1.2)

For Firefox and Zen. Unofficial; not affiliated with IIT Guwahati.

Auto-login for the IIT Guwahati Agnigarh firewall portal (`agnigarh.iitg.ac.in:1442`), with an easy off switch.

## Features
- **Auto-login** whenever the firewall blocks you (checked every minute, and right after Wi-Fi reconnects).
- **Real keepalive**: uses the session token from the login response (`/keepalive?<token>`) every 5 min.
- **Renewal before the 30-min cutoff** (default 1750 s), via a proper token logout and a fresh login. Can be turned off.
- **Disable / pause**: toolbar switch, *Pause 1 h*, *Pause 4 h*, *Until restart*, or `Alt+Shift+L`.
  Logging out from the popup pauses auto-login until the next browser restart, so you actually stay logged out.
- **Portal-page login**: if the Agnigarh login page opens in a tab, it logs you in and continues to the site you wanted.
- **Safe on wrong passwords**: stops retrying (no account lockouts) until you update the password.
- **Off-campus aware**: grey icon instead of red errors when you're not on the IITG network.
- **Activity log + diagnostics** on the Settings page.
- `Alt+Shift+K` logs in immediately. Change shortcuts at `about:addons` → gear → *Manage Extension Shortcuts*.

## Install in Zen
**Permanent (unsigned):** `about:config` → set `xpinstall.signatures.required` to `false` →
`about:addons` → gear → *Install Add-on From File…* → pick `~/iitg-autologin.xpi`.
If Zen still refuses unsigned add-ons, use the temporary method or sign it (below).

**Temporary (lost on restart):** `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on…* →
`~/iitg-autologin-zen/manifest.json`.

**Signed (permanent on any Firefox/Zen):** get API keys at https://addons.mozilla.org/developers/addon/api/key/ then
```
cd ~/iitg-autologin-zen
npx web-ext sign --channel=unlisted --api-key=YOUR_JWT_ISSUER --api-secret=YOUR_JWT_SECRET
```

## Setup
Settings opens automatically on install. Click **Allow access** if shown, enter your IITG username (without
`@iitg.ac.in`) and password, then **Save & Test**.

## Changes in v3.1.2
- Version update only; no functional changes.

## Changes in v3.1.1
- Declares that your login details are sent to the campus portal; Firefox asks you to agree at install.
- Smaller popup and a new icon (`python3 tools/make_icons.py` redraws it).

## Changes in v3.1.0
- Renamed to IITG AutoLogin N+, with a redesigned popup. Shortcuts are listed in Settings.
- `python3 build.py` creates the package in `dist/`.

## Changes in v3.0.4
- Fixed (3.0.3): the connectivity check used `http`, always failed, and caused a login every minute.
- A failed connectivity check is retried once before logging in.
- 3 automatic logins within 5 minutes now show a warning and hold automatic login for 10 minutes.

## Development
`node --test test/*.test.js` runs the tests (no portal or campus network needed).

## Changes from v2.2.0
- Fixed: keepalive/logout were sent without the session token, so they did nothing.
- Fixed: the credential key was derived from the user-agent, so every Zen update lost the saved password
  (v2 data is migrated automatically when still readable).
- Fixed: alarm listeners registered after `await` could miss wake-ups in Firefox's suspendable background.
- Fixed: a wrong password was retried every minute.
- Added: pause options, shortcuts, portal-page login, off-campus state, permission check, activity log.
