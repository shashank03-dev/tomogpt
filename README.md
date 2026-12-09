# Tomopals

A robot pet you feed with real junk you show it on camera. What you feed it becomes who it is.

**Problem statement:** PS3, TomoGPTchi: a full-stack AI robot pet (Build Your Web, RoboFiesta 2026).

- **Live app:** https://tomopals.vercel.app (the old https://tomogpt.vercel.app still works)
- **API (backend):** https://kabaadi-bot.onrender.com (health check: `/api/health`)
- **Demo login:** username `demo`, password `tomopals123` (or press "Try the demo bot" on the login screen)

> Best on a desktop browser with a mic and webcam. The API runs on Render's free plan; a GitHub Actions job pings it every 10 minutes so it stays awake.

![Opening: the bot's island, click to start](docs/landing.jpg)

## What it does

The whole app is a 3D open world at dusk. It opens on a small glowing island with just your bot on it: **click to start** and the camera swoops down as the world pops in around you. Roll around with **WASD / arrow keys**, **Shift** to boost, **Space** to jump, or click the ground to drive there. The giant TOMOPALS letters and crates near the start can be knocked over, and a long trail leads out past a lantern row and a bridge to a lookout over a lake.

Your bot is **R4X**, a rolling ball robot with a glass dome head.

**It gets to know you, out loud.** Clicking start (or hatching) asks for your mic and camera and opens a voice chat straight away. The bot greets you and asks questions one at a time (what to call you, what you do, what you love, how your day is going), and saves what it learns by itself. That memory goes into every later voice and typed chat, so it talks to *you*. No mic? A typed "tell me about you" card shows instead, and you can edit the note in Bot info. While live it also watches your face and voice and goes softer when you look tired or stressed.

The screen keeps only what you need: stats top left (click the name for diet, personality and the about-you note), one menu top right (leaderboard, fast-forward, log out), and **Go live** with a small chat button bottom right. Care happens at places in the world, not on buttons:

| Place | What it does |
|---|---|
| Snack heap | Snack (+ Belly) |
| Charging dock | Charge (+ Battery) |
| Play pad | Play (+ Mood) |
| Live screen | Go live: talk to the bot and feed it real objects on camera. Your camera shows on the big screen |
| Hall of bots | The top 3 bots on the public leaderboard, as statues |

Drive up to a place and press **E**. Glowing scrap is scattered around the yard: bolts (+ Belly), battery cells (+ Battery) and gears (+ Mood). Drive over them to collect them.

**Talk to it while you play.** In a live session you can say "go charge yourself" or "let's go to the snack heap", and the bot drives there by itself. When it arrives somewhere or picks up scrap, it comments out loud.

![The dusk world after the camera swoops in](docs/world.jpg)

![Live: the bot talks back, and typed chat uses what you told it about yourself](docs/live.jpg)

1. **Hatch.** Sign up and your bot starts as an egg. Name it and it hatches, then tell it about yourself.
2. **Feed it real junk.** Press **Go live**, then talk to it and hold any object up to the camera: a biscuit, a spoon, a charger. The bot sees the object, says what it is and decides yum or yuck. A 3D stand-in for the object (a shape for its kind, in its real color, with its name) drops into the world, the camera cuts to a close-up, and the bot rolls over and chomps it with crumbs flying.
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
| Bonus: AI chat with a personality from recent care | Gemini Live voice chat + typed chat, both get the current stats, diet, personality, recent care and what the bot has learned about its owner (it asks, and saves answers with a `remember_owner` tool) |
| Bonus: public leaderboard of the happiest pets | `/#/leaderboard`, no login needed |
| Bonus: play through device sensors | Mic + camera for Live (voice commands drive the bot around the world). Shake your phone to play |
| Bonus: growth stages | Egg, Bitling, Bot, Mech, based on meals and care |

**Fast-forward (demo):** the Home screen has a "Fast-forward time" control. It moves the bot's clock forward up to 24 hours, so judges can watch the stats drop without waiting.

## Demo video (about 2 minutes)

1. Landing page. Press **Try the demo bot** (Jugaad).
2. The island opening: click to start and the camera swoops into the world.
3. Show the stats (top left). Roll into the TOMOPALS letters to knock them over, jump with Space, then roll over a glowing bolt. Belly goes up.
4. Drive to the **Charging dock** and press **E**. Battery fills.
5. **Menu → Fast-forward time (demo) → 6 hours.** The stats drop and the face turns hungry or tired.
6. **Go live.** The pet greets you out loud. Hold up a biscuit or a spoon and ask "Want to eat this?". It names it, eats it, and the new part pops onto its body in that color.
7. Say "Go charge yourself". The bot drives there on its own and comments.
8. Press the chat button next to Go live and type a question. Open **Menu → Leaderboard**.

## Tech stack

- **Front end:** React 19, Vite, Tailwind CSS v4, Motion, React Three Fiber + drei (the world and the 3D letters are built in code)
- **Voice and camera:** AudioWorklet mic capture (16 kHz PCM), Web Audio playback (24 kHz PCM), camera frames at 1 per second, DeviceMotion for shake
- **Back end:** Node 24, Hono, `ws`, `@google/genai`
- **AI:** Gemini Live API `gemini-3.8-live` (native audio, sees camera frames, calls tools `eat_object`, `go_to` and `do_trick`), falling back to `gemini-4-live` if the first model is busy. Several API keys can be set (`GEMINI_API_KEYS`); sessions rotate across them and fail over key by key. Typed chat uses `gemini-3.8-flash`, falling back to `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite` and `gemini-3.5-flash` with a 10 second timeout when a model is overloaded (a failed model is skipped for 2 minutes)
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
npm test          # pet logic unit tests + API tests against the database in DATABASE_URL
npm run typecheck
npm run build && npm start   # production build, served by the Node server
```
