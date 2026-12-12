# Glimpse for Instagram ✦

A **userscript** that adds extra tools inside **instagram.com**. You log in to Instagram normally in the browser, and the tools show up through a round button at the bottom of the screen.
It works on iPhone, Android and computers. **No server and no setup**: you only need GitHub.

## Installing
Open the project page (GitHub Pages) and tap **Install Glimpse**. The steps are there:
- **iPhone**: the free *Userscripts* app from the App Store (a Safari extension).
- **Android**: Firefox + the *Violentmonkey* or *Tampermonkey* extension.
- **Computer**: Tampermonkey / Violentmonkey.

## Publishing on GitHub (once)
1. Create a new repository and upload the files to it.
2. Settings → Pages → Source: `Deploy from a branch` → `main` / `root` → Save.
3. Your install page: `https://USERNAME.github.io/REPO/`

## Features
- 📥 Save photos, videos, reels, stories, every slide of a carousel, and the HD profile picture (on iPhone it saves to Photos through the share sheet).
- ⬇ A save button on every post in the feed.
- 👻 **Ghost stories**: the "seen" request is blocked, so they don't see that you viewed it. You can turn it on or off.
- 👻 **Ghost DMs**: read receipts are blocked.
- 🔎 Story search: stories and highlights for any account, plus downloading from a link.
- 📋 Copy the username, full name, bio, caption and link.
- 🎨 Profile page themes (gold gradient, rose gold, silver, midnight… or two colours of your own), AMOLED, accent colour, Arabic or English.
- 🛠️ Developer: a request log (it also shows each GraphQL request's friendly name), a count of blocked requests, and extra blocking with your own Regex.

## How it works
- It runs inside the instagram.com page itself and uses your normal session (same origin), so there is no separate login and no server.
- Ghost mode wraps `fetch`, `XMLHttpRequest` and `WebSocket.send` at page start (`@run-at document-start`) and drops the requests that send "seen".
- Glimpse's own viewer reads stories through `feed/reels_media`, which never sends "seen".

> ⚠️ Instagram changes the internals of its site from time to time. If ghost mode stops working, turn on developer mode, look in the log for the name of the "seen" request, and add it under "Block extra requests".
> This is an unofficial project for personal use, and it is not affiliated with Instagram or Meta.

## License
MIT
