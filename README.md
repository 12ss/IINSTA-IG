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

## What's new in v1.2
- 💬 **Downloading from chats**: a download button on any playing video, including reels opened from a chat. There is also a **Chat media** button in every conversation that lists everything shared in it.
- 📖 **Stories**: download the current story **directly from what Instagram has already loaded**, with no extra request. If that's not available, it tries three different routes.
- 👻 **Ghost switches up front**: two large switches for stories and messages at the top of the tool, plus a Hidden/Visible button right on the story and chat screens.

## Features (v1.1)
- ⚡ **Quick button bar** that appears on its own depending on the page:
  - **Story**: download this story · download all.
  - **Reels**: download the reel · copy the caption · copy the link.
  - **Post**: download the current photo · choose all of them · copy the caption.
  - **Profile**: copy the username · copy the full name · copy the bio · the HD picture.
- ⬇ A download button on every post in the feed. If the post has several photos, a picker opens: download one photo or all of them.
- 🟣 **The floating button moves**: drag it anywhere and it sticks to the nearest side and remembers its position.
- 👻 Ghost stories · 💬 ghost DMs · ⌨️ hide "typing…" (on/off chips at the top of the panel).
- 🎨 **Colour for your own profile page only**: gold gradient, rose gold, silver… or your own colours. Other accounts' pages stay as they are.
- 🔍 **Who doesn't follow you back** and **who you don't follow back**, with a button to copy the list.
- 🚫 Hide sponsored posts · ⏩ video playback speed (1× to 2×) · 🌑 AMOLED black.
- 🛠️ Developer: request log, Regex blocking, copy an account's ID.

## How it works
- It runs inside the instagram.com page itself and uses your normal session (same origin), so there is no separate login and no server.
- Ghost mode wraps `fetch`, `XMLHttpRequest` and `WebSocket.send` at page start (`@run-at document-start`) and drops the requests that send "seen".
- Glimpse's own viewer reads stories through `feed/reels_media`, which never sends "seen".

> ⚠️ Instagram changes the internals of its site from time to time. If ghost mode stops working, turn on developer mode, look in the log for the name of the "seen" request, and add it under "Block extra requests".
> This is an unofficial project for personal use, and it is not affiliated with Instagram or Meta.

## License
MIT
