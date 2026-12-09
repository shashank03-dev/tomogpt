# Tomopals

A 3D robot pet that talks with you, gets to know you, and grows from what you show it on camera.

Built for **PS3, TomoGPTchi** (Build Your Web, RoboFiesta 2026).

- **Live app:** https://tomopals.vercel.app
- **Demo login:** `demo` / `tomopals123`, or press "or try the demo bot" on the login screen
- **API:** https://kabaadi-bot.onrender.com (health check: `/api/health`)

Use a desktop browser with a mic and a webcam. Tested in Chrome.

## Demo

[![Watch the demo video](docs/landing.jpg)](docs/demo.mp4)

[Watch the demo video](docs/demo.mp4) (about 90 seconds, no sound). It shows signing up on the island, hatching, entering the world, driving and jumping, the bot asking about you in chat and remembering it, fast-forwarding time, and the leaderboard. Voice and camera feeding need a real mic and camera, so try those on the live app.

## How it works

1. **Log in on the island.** The app opens on a small glowing island with your bot on it. The login sits right there on the scene.
2. **Hatch and talk.** Name your egg and it hatches. The app asks for mic and camera, and the bot starts a voice chat on the island.
3. **It gets to know you.** The bot asks you one question at a time (your name, what you do, what you love, how your day is going) and saves what it learns. That carries into every later voice and typed chat, across sessions. In typed chat it opens with the question itself.
4. **Enter the world.** Click to start and the camera swoops down into an open world at dusk. Drive with **WASD** or the arrow keys, **Shift** to boost, **Space** to jump, or click the ground to drive there.
5. **Keep it fed.** Stats run on game time, not real life: a full belly lasts a few hours, and driving, boosting and jumping burn belly and battery much faster. Below 15 battery boost turns off, and when belly or battery hits 0 the bot crawls and can't boost or jump. It asks you for food or a charge out loud when it runs low. Drive to a place and press **E**:

| Place | What it does |
|---|---|
| Snack heap | Snack (+ Belly) |
| Charging dock | Charge (+ Battery) |
| Play pad | Play (+ Mood) |
| Live screen | Go live: talk to the bot and show it objects. Your camera shows on the big screen |
| Hall of bots | The top 3 bots on the leaderboard, as statues |

6. **Feed it on camera.** Press **Go live** and hold an object up to the camera. The bot names it and decides yum or yuck. A 3D stand-in for the object, in its real color, drops into the world, and a short cut-scene shows the bot eating it.
7. **It grows from what it eats.** Each kind of object adds a body part in that object's color: food a belly glow, metal an antenna, paper wings, electronics LED eyes, cloth a scarf, plastic a shield, glass a visor, anything else a badge. Its diet and how you treat it set its personality (for example "Sunny Iron Gut").
8. **Talk while you play.** Say "go charge yourself" and the bot drives there on its own. While live it also reads your face and voice and goes softer when you seem tired or stressed.

![The world after the swoop](docs/world.jpg)

![Talking live with the bot](docs/live.jpg)

## PS3 checklist

| Requirement | How it's met |
|---|---|
| Sign-up and login, one pet per user | Username and password (bcrypt), httpOnly session cookie, one pet per account |
| 3+ stats that change in real time, even when logged out | Belly, Battery and Mood, stored with a timestamp. The server applies decay for the real time that passed on every read |
| 3+ care actions | Snack, Charge, Play. Feeding on camera is a fourth |
| State saved in a database | Neon Postgres: users, sessions, pets, meals, care events, chat messages |
| Pet reacts to its state | The bot's eyes and body change for happy, sad, hungry and tired, and it grows parts as it eats |
| Real backend, AI only through it, no keys in the browser | Node server (Hono). Gemini is called only from the server, and voice and camera go through our own WebSocket relay |
| Bonus: AI chat with personality | Gemini Live voice chat and typed chat. Both get the stats, diet, personality, recent care and what the bot knows about you |
| Bonus: public leaderboard | `/#/leaderboard`, no login needed |
| Bonus: device sensors | Mic and camera for live chat and feeding. Shake your phone to play |
| Bonus: growth stages | Egg, Bitling, Bot, Mech, based on meals and care |

**Fast-forward for judges:** Menu → Fast-forward time moves the bot's clock forward up to 24 hours, so you can watch the stats drop without waiting.

## Tech stack

- **Front end:** React 19, Vite, Tailwind CSS v4, Motion, React Three Fiber and drei. The world is built in code.
- **Voice and camera:** mic captured at 16 kHz with an AudioWorklet, bot voice played at 24 kHz, one camera frame per second.
- **Back end:** Node 24, Hono, `ws`, `@google/genai`.
- **AI:**
  - Gemini Live `gemini-3.8-live`, with `gemini-4-live` as backup. It hears you, sees camera frames and calls tools: `eat_object`, `go_to`, `do_trick`, `remember_owner`.
  - Typed chat uses `gemini-3.8-flash` and falls back to lighter models when it's busy. Its replies are JSON, so it can save notes about you too.
  - Several API keys can be set (`GEMINI_API_KEYS`). Load rotates across them and fails over to the next key.
- **Database:** Neon Postgres.
- **Hosting:**
  - The front end is on Vercel, which proxies `/api/*` to the back end.
  - The back end (API and live relay) is on Render.
  - Vercel can't proxy WebSockets, so the browser gets a one-time 60-second ticket and connects to Render directly. Render only accepts allowed origins.
  - A GitHub Actions job pings the API every 10 minutes so it doesn't sleep.

### Live feeding flow

```
browser mic (16 kHz PCM) + camera (1 JPEG/s)
        │  WebSocket (one-time ticket)
        ▼
our server ── Gemini Live (API key stays on the server)
        │        │ tool call: eat_object(item, category, color, verdict)
        │        ▼
        │   Postgres: save meal, update stats
        ▼
browser: bot voice, transcript, meal → 3D stand-in drops in, the bot eats it, the new part grows
```

Audio and camera frames are only passed through to Gemini and are never stored.

## Run it locally

Needs Node 22 or newer.

```bash
npm install
cp .env.example .env   # set GEMINI_API_KEY and DATABASE_URL (Neon)
npm run dev            # API on :8787, web on :5173
```

The server creates the tables and the demo account on start.

```bash
npm test          # unit tests + API tests (need DATABASE_URL)
npm run typecheck
npm run build && npm start   # production build served by the Node server
```
