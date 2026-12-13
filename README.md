# WhatsApp Cloud Lab

Local developer playground for Meta WhatsApp Cloud API.

Send a message from the dashboard, reply from your phone, and watch webhook events appear live.

## What this is

- Vite + TypeScript frontend (vanilla, no React)
- Express backend in `server/`
- In-memory event store (no database, no auth)
- Access tokens stay on the server only

## Setup

```bash
cd whatsapp-meta-test
npm install
cd server && npm install && cd ..
cp server/.env.example server/.env
```

Edit `server/.env` with your Meta credentials:

```env
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_BUSINESS_ACCOUNT_ID=
WHATSAPP_VERIFY_TOKEN=mero_whatsapp_webhook_secret_2026
WHATSAPP_API_VERSION=v21.0
WHATSAPP_TEST_RECIPIENT=
PUBLIC_BASE_URL=http://localhost:3001
```

## Start locally

Run both processes:

```bash
cd whatsapp-meta-test
npm run dev:all
```

Or separately:

```bash
# Terminal 1 — backend (port 3001)
cd whatsapp-meta-test/server
npm run dev

# Terminal 2 — frontend (port 5173)
cd whatsapp-meta-test
npm run dev
```

Open http://localhost:5173

Vite proxies `/api`, `/webhooks`, and `/auth` to the Express server.

## Deploy on Render (production / Meta webhooks)

**Use a Web Service, not a Static Site.**

A Static Site only uploads the Vite HTML/JS. It cannot run Express.
That is why Meta webhook verify fails and **Use this site domain** returns empty/invalid JSON: `/api/*` and `/webhooks/*` never reach Node.

| Setting | Value |
| --- | --- |
| Type | **Web Service** |
| Runtime | Node |
| Build command | `npm run build:render` |
| Start command | `npm start` |
| Health check path | `/api/whatsapp/health` |

Optional Blueprint file: `render.yaml` in this repo.

Env vars to set on Render:

```env
NODE_ENV=production
PUBLIC_BASE_URL=https://yetiwize.com
META_APP_ID=
META_APP_SECRET=
INSTAGRAM_VERIFY_TOKEN=mero_instagram_webhook_secret_2026
```

After deploy, open `https://your-host/api/whatsapp/health` - you must see JSON.
Then open the lab → Instagram → **Use this site domain**, and retry Meta webhook verify.

## Webhook with Cloudflare / ngrok

```bash
# Prefer Cloudflare when ngrok already has another tunnel online:
cloudflared tunnel --url http://localhost:3001

# Or ngrok (one free agent endpoint at a time):
ngrok http 3001
```

### End-to-end Instagram Messaging setup

1. Open the lab on your **public HTTPS domain** (not localhost). If Callback URLs still show `localhost:3001`, open sidebar **Instagram** → **Use this site domain** (or Playground → Public site domain).
2. **Playground settings**: save Instagram / Meta App ID + App Secret + public site domain.
3. Sidebar **Instagram** (one screen, Meta step names):
   1. Set up Instagram business login
   2. OAuth redirect URIs → paste into Meta Valid OAuth Redirect URIs
   3. Generate Business Login URL → Open Instagram Login
   4. Connected Instagram professional account (after code exchange)
   5. Configure webhooks → Callback URL + Verify token into Meta
   6. Subscribe to webhook fields → Subscribe on Meta
   7. Test Instagram messaging
   8. Deauthorize and data deletion callbacks
4. Send a DM to the connected Instagram Professional account. Watch **Webhook events** / Chat.

### Meta Developer Dashboard checklist

| Meta field | Lab value |
| --- | --- |
| App ID / App Secret | Playground settings |
| Public site domain | Playground / Instagram → Use this site domain |
| Valid OAuth Redirect URI | Instagram §2 (copy button) |
| Business Login URL | Instagram §3 (Generate) |
| Webhook callback URL | `{PUBLIC_BASE}/webhooks/instagram` (Instagram §5) |
| Webhook verify token | Instagram §5 (Copy / Regenerate) |
| Webhook object / fields | `instagram` + `messages` (etc.) |

### Testing OAuth

1. Generate Business Login URL (fresh `state`).
2. Complete Login → success page → Instagram screen shows username + token expiry.
3. **Refresh long-lived token** should extend expiry.
4. **Disconnect** clears encrypted token from `server/data/instagram-connection.json`.

### Testing webhooks

1. Meta GET verify must return challenge (status Verified in §5).
2. With App Secret set, POST requires valid `X-Hub-Signature-256` (invalid signatures → 403).
3. Duplicate `mid` values are skipped (dedupe).
4. POST returns 200 immediately; parsing runs asynchronously.

### App Review (Meta)

Production public messaging usually needs Meta App Review for Instagram permissions such as `instagram_business_manage_messages`. This lab works in Development mode with roles/testers on your Meta app.

## Playground settings (sidebar)

| Setting | Where |
| --- | --- |
| Meta App ID / Secret / IG scopes | Sidebar → Playground settings |
| Public site domain | Same page (also `POST /api/lab/public-base`) |
| Custom key/value options | Same page |
| Persist file | `server/data/playground-settings.json` (gitignored) |
| Encrypted IG token | `server/data/instagram-connection.json` |
| Token encryption key | `server/data/instagram-token.key` or `PLAYGROUND_TOKEN_KEY` |

## Instagram Login URLs (Meta App Dashboard)

| Meta field | Lab path |
| --- | --- |
| Webhook callback | `/webhooks/instagram` |
| Instagram OAuth redirect | `/auth/instagram/callback` (or override in §2) |
| Facebook Login redirect | `/auth/facebook/callback` |
| Deauthorize callback | `/auth/instagram/deauthorize` |
| Data deletion request | `/auth/instagram/data-deletion` |
| Start login (302) | `/auth/instagram/login` |

## API routes (backend)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/webhooks/whatsapp` | Meta verify challenge |
| POST | `/webhooks/whatsapp` | Incoming webhooks |
| POST | `/api/whatsapp/send` | Send text / hello_world template |
| GET | `/api/whatsapp/events` | In-memory events |
| GET | `/api/whatsapp/events/stream` | SSE live updates |
| GET/POST | `/api/whatsapp/config` | Safe config (token never returned) |
| POST | `/api/whatsapp/connect` | Save credentials + live Meta verify + WABA subscribe |
| POST | `/api/whatsapp/disconnect` | Clear token / phone IDs from memory |
| GET/POST | `/api/whatsapp/subscribe-webhooks` | Check / enable WABA `subscribed_apps` (needed for receive) |
| GET/POST | `/api/auto-reply` | Knowledge document + Groq/Gemini provider settings |
| POST | `/api/auto-reply/test` | Test AI reply without sending WhatsApp |
| GET | `/api/whatsapp/conversations` | Per-phone chat summaries |
| GET | `/api/whatsapp/memory/:phone` | AI memory turns for one phone |
| DELETE | `/api/whatsapp/memory/:phone` | Clear AI memory for one phone |
| GET | `/api/whatsapp/health` | Backend + optional Graph check |
| POST | `/api/whatsapp/test-connection` | Live Meta phone lookup |
| GET/POST | `/api/playground/settings` | Meta App + public site domain + custom options (disk) |
| POST | `/api/lab/public-base` | Lock Callback/OAuth URLs to the browser's public domain |
| GET/POST | `/api/instagram/config` | Instagram safe config (no secrets) |
| POST | `/api/instagram/oauth/login-url` | Mint CSRF state + Login URL |
| POST | `/api/instagram/verify-token/regenerate` | New webhook verify token |
| POST | `/api/instagram/token/refresh` | Refresh long-lived IG token |
| GET/POST | `/api/instagram/subscribe-webhooks` | Check / subscribe webhook fields |
| POST | `/api/instagram/connect` | Token connect + live IG profile |
| POST | `/api/instagram/disconnect` | Clear encrypted connection |
| POST | `/api/instagram/test-connection` | Live profile lookup |
| GET | `/auth/instagram/login` | Redirect into Instagram Login |
| GET | `/auth/instagram/callback` | OAuth code → long-lived token |
| GET | `/auth/facebook/callback` | Facebook Login code → user token |
| POST | `/auth/instagram/deauthorize` | Meta deauthorize callback |
| POST | `/auth/instagram/data-deletion` | Meta data deletion callback |
| GET/POST | `/webhooks/instagram` | Verify + signed receive (async) |

Chat memory is stored in `server/data/chat-memory.json` (per phone, survives restart).
Default Slotani product knowledge is prefilled from `server/slotaniKnowledge.js` and saved to `server/data/knowledge-document.txt`.

### Live booking / browse answers (QA public API)

Auto-reply can call allowlisted **public** Slotani reads against QA:

```env
SLOTANI_API_BASE=https://qa.slotani.com/api/v1
CF_ACCESS_CLIENT_ID=
CF_ACCESS_CLIENT_SECRET=
```

Tools: browse/search + outlet public/slots/health/reviews, and **guest booking** over WhatsApp (email OTP):
outlet → services → team → available time → name/Gmail → send OTP → verify → confirmation.
Write allowlist is only `slot-holds`, `bookings/guest`, and `bookings/guest/verify` (no owner APIs).
CF Access service tokens are required for QA (same as `frontend/.env`).
Wizard state is stored per phone in `server/data/guest-booking-wizards.json`.

Open sidebar **AI activity** for a live step-by-step timeline (% progress): receive → STT (voice) → AI reply → Slotani tools → TTS → WhatsApp send (`GET /api/ai-activity`, SSE `ai_activity`).

Groq free-tier protection: requests are spaced (`GROQ_MIN_GAP_MS`), 429s are retried with backoff, then the lab falls back to Gemini when a Gemini key is configured.

### Local chat: Ollama (qwen3:4b)

Auto-reply can use a local Ollama model for **chat + tools** while STT/TTS stay on Groq or Inworld (pick on Auto-reply):

```env
AI_PROVIDER=ollama
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:4b
GROQ_API_KEY=   # Whisper STT when STT_PROVIDER=groq; Orpheus when TTS_PROVIDER=groq/auto
```

Or pick **Ollama** on the Auto-reply page (`qwen3:4b` recommended - supports tools for booking). Keep Ollama running.

### Inworld (LLM + STT + TTS)

Same stack as `Experiments/chatgpt-chat`: one Base64 Portal credential for chat, speech-to-text, and text-to-speech.

```env
INWORLD_API_KEY=           # full Base64 credential from Inworld Portal
AI_PROVIDER=inworld
STT_PROVIDER=inworld
TTS_PROVIDER=inworld
INWORLD_MODEL=deepinfra/meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo
INWORLD_TTS_VOICE=Ishita
INWORLD_TTS_MODEL=inworld-tts-2
INWORLD_STT_MODEL=inworld/inworld-stt-1
```

Or use the Auto-reply UI: pick **Inworld** for chat, **Inworld STT** for voice notes, **Inworld TTS** for replies. Booking turns that need Slotani tools fall back to Groq/Gemini when the Inworld model cannot call tools.

### Voice messages (STT in + TTS out)

**Incoming:** WhatsApp `type: "audio"` → Meta media download → STT (`STT_PROVIDER=groq` Whisper, or `inworld`) → same auto-reply pipeline as text.

**Outgoing:** After the LLM reply, optional TTS → ffmpeg OGG/Opus → WhatsApp media upload → `audio` message with `voice: true`.

```env
GROQ_API_KEY=
GROQ_WHISPER_MODEL=whisper-large-v3
GROQ_TTS_MODEL=canopylabs/orpheus-v1-english
GROQ_TTS_VOICE=hannah
AUTO_REPLY_RESPONSE_MODE=text
WHATSAPP_MEDIA_MAX_BYTES=16777216
```

Reply mode (Auto-reply page, also `AUTO_REPLY_RESPONSE_MODE`):

| Mode | Behavior |
| --- | --- |
| `text` | Text only (default) |
| `voice` | Voice note only. Does **not** send the AI answer as text. Pick TTS engine: **Local (Piper)**, **Groq (Orpheus)**, **Inworld**, or **Auto** |
| `both` | Text + voice note |

Local Piper (no apt needed) lives under `server/bin/piper/` with voice models in `voices/`. English: `en_US-lessac-medium`. Hindi onnx is downloaded but may crash on this Piper build; Devanagari replies use gTTS instead.

- Requires `ffmpeg` on the server (WAV/MP3→OGG/Opus; Inworld STT also uses ffmpeg for LINEAR16). Audio is never stored permanently.
- First use of Orpheus **requires** accepting model terms in the Groq console (org admin): https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english - until then TTS fails and the lab sends **text fallback** (this looks like “voice mode not working”). Use Auto-reply → **Test TTS** to verify, or switch TTS to Inworld / Piper.
- Incoming transcription failures get a short fallback; TTS failures never regenerate the LLM answer.
- Chat UI: inbound Voice · Processing/Completed/Failed; outbound AI voice pill; HTML5 player when a short-lived clip is available (`GET /api/whatsapp/audio/:clipId`).

**Test with a real phone:** set reply mode to Voice or Text + Voice, enable auto-reply, message the business number, confirm text and/or voice note arrive.

## Security notes

- Do not put permanent tokens in `VITE_*` env vars.
- `GET /api/whatsapp/config` returns a masked token only.
- Browser code calls the local backend, never Graph API with the raw token.
- Keep `CF_ACCESS_*` and AI keys in `server/.env` only.
