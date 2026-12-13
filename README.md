# WhatsApp Meta Test (legacy monorepo)

This folder used to hold both the Vite UI and Express API.

They are now **separate GitHub repos**:

| Part | Local folder | GitHub |
| --- | --- | --- |
| Backend | `../whatsapp-meta-test-backend` | https://github.com/rahulkumarthakur07/whatsapp-meta-test-backend |
| Frontend | `../whatsapp-meta-test-frontend` | https://github.com/rahulkumarthakur07/whatsapp-meta-test-frontend |

## Local run (new layout)

```bash
# terminal 1
cd ../whatsapp-meta-test-backend
cp .env.example .env   # or reuse server/.env from this folder
npm install && npm run dev

# terminal 2
cd ../whatsapp-meta-test-frontend
npm install && npm run dev
```

Open http://localhost:5173

This monorepo repo remains for history. Prefer the two repos above for new work.
