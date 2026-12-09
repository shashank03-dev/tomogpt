# Kabaadi Bot

A robot pet you feed with real junk you show it on camera. What you feed it becomes who it is.

**Problem statement:** PS3, TomoGPTchi: a full-stack AI robot pet (Build Your Web, RoboFiesta 2026).

- **Live app:** https://tomogpt.vercel.app
- **API (backend):** https://kabaadi-bot.onrender.com (health check: `/api/health`)
- **Demo login:** username `demo`, password `kabaadi123` (or press "Try the demo bot" on the login screen)

> Best on a desktop browser with a mic and webcam. The API runs on Render's free plan; a GitHub Actions job pings it every 10 minutes so it stays awake.

## What it does

The whole app is a 3D open world: a night scrapyard your bot lives in. Drive it around with **WASD / arrow keys** (Shift to boost), or click the ground to drive there. Care happens at places in the yard, not on buttons in a list:

| Place | What it does |
|---|---|
| Snack heap | Snack (+ Belly) |
| Charging dock | Charge (+ Battery) |
| Play pad | Play (+ Mood) |
| Live screen | Go live: talk to the bot and feed it real objects on camera. Your camera shows on the big screen |
| Hall of bots | The top 3 bots on the public leaderboard, as statues |

Drive up to a place and press **E** (or use the buttons at the bottom). Glowing scrap is scattered around the yard: bolts (+ Belly), battery cells (+ Battery) and gears (+ Mood). Drive over them to collect them.

**Talk to it while you play.** In a live session you can say "go charge yourself" or "let's go to the snack heap", and the bot drives there by itself. When it arrives somewhere or picks up scrap, it comments out loud.

1. **Hatch.** Sign up and your bot starts as a scrap-metal egg. Name it and it hatches.
2. **Feed it real junk.** Press **Go live**, then talk to it and hold any object up to the camera: a biscuit, a spoon, a charger. The bot sees the object, says what it is, decides yum or yuck, and eats it.
3. **It becomes what it eats.** Every kind of thing grows its own 3D body part, tinted with the object's real color:

| It eats | It grows |
|---|---|
| food | a glowing belly furnace |
| metal | an antenna |
| paper | paper wings |
| electronics | LED eyes |
| cloth | a scarf |
| plastic | a shield |
| glass | a visor |
| anything else | a badge |

Its personality comes from its main diet and how you treat it ("Sunny Iron Gut", "Grumpy Snack Furnace"). That personality is fed into both the voice chat and the typed chat.

### PS3 checklist

| Requirement | How it's met |
|---|---|
| Sign-up and login, one pet per user | Username + password (bcrypt), httpOnly session cookie, pet created on sign-up |
| 3+ stats that change with real time, even when logged out | Belly, Battery, Mood. Stored with a timestamp in Postgres. The server works out the decay from the real elapsed time on every read. Mood drops faster while the bot is hungry or flat |
| 3+ care actions | Snack, Charge, Play. Feeding real objects on camera is a fourth |
| State saved in a database | Neon Postgres: users, sessions, pets, meals, care events, chat messages |
| Pet visibly reacts to its state | The 3D face and body language change for happy, neutral, sad, hungry and tired. Parts grow as it eats |
| Real backend, AI only through the backend, no keys in the browser | Node server (Hono). Gemini is called only from the server. The browser's voice/camera link goes to our own WebSocket, and the server relays it to Gemini Live |
| Bonus: AI chat with a personality from recent care | Gemini Live voice chat + typed chat, both get the current stats, diet, personality and recent care |
| Bonus: public leaderboard of the happiest pets | `/#/leaderboard`, no login needed |
| Bonus: play through device sensors | Mic + camera for Live (voice commands drive the bot around the world). Shake your phone to play |
| Bonus: growth stages | Egg, Bitling, Bot, Mech, based on meals and care |

**Fast-forward (demo):** the Home screen has a "Fast-forward time" control. It moves the bot's clock forward up to 24 hours, so judges can watch the stats drop without waiting.

## Tech stack

- **Front end:** React 19, Vite, Tailwind CSS v4, Motion, React Three Fiber + drei
- **Voice and camera:** AudioWorklet mic capture (16 kHz PCM), Web Audio playback (24 kHz PCM), camera frames at 1 per second, DeviceMotion for shake
- **Back end:** Node 24, Hono, `ws`, `@google/genai`
- **AI:** Gemini Live API `gemini-3.8-live` (native audio, sees camera frames, calls tools `eat_object`, `go_to` and `do_trick`). Typed chat uses `gemini-3.8-flash`
- **Database:** Neon Postgres (set up through the Vercel marketplace)
- **Hosting:** front end on Vercel (`/api/*` is proxied to the backend, so login cookies stay first-party). Back end on a Render web service (API + the Gemini Live WebSocket relay). Vercel can't proxy WebSockets, so the browser gets a one-time, 60-second ticket from `/api/live/ticket` and opens the socket to Render directly. Render only accepts sockets from allowed origins

## How the live feeding works

```
browser mic (16 kHz PCM) + camera (1 JPEG/s)
        │  WebSocket /api/live (one-time ticket or session cookie)
        ▼
our server ── Gemini Live (gemini-3.8-live, API key stays here)
        │        │ tool call: eat_object(item, category, color, verdict)
        │        ▼
        │   Postgres: save meal, update stats
        ▼
browser: pet voice (24 kHz PCM), transcript, {pet, emote, meal} → 3D bot grows the part
```

Camera frames and audio are only passed through to Gemini for the current moment. They are never stored.

## Run it locally

Needs Node 22+.

```bash
npm install
cp .env.example .env   # fill in GEMINI_API_KEY and DATABASE_URL (Neon)
npm run dev            # API on :8787, web on :5173
```

The server creates the tables and the demo account on start. In local dev, Vite proxies `/api` (and the socket) to the server, so no ticket is needed. Other scripts:

```bash
npm test          # unit tests for the pet logic
npm run typecheck
npm run build && npm start   # production build, served by the Node server
```
