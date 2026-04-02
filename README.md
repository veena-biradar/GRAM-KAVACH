# GRAMKAVACH

GRAMKAVACH is a shareable PWA prototype for instant bank account access alerts.

Core idea:
- whenever someone accesses or links an account
- the authorized user gets an instant in-app popup
- and a notification is sent to the registered mobile number

## Main Features

- PWA install support for Windows, macOS, Linux, Android, iPhone, and iPad
- Real-time popup alerts using Socket.IO
- SMS alerts to the registered mobile number using Twilio
- Event simulation for authorized, unauthorized, linking, new-device, overseas, and brute-force scenarios
- Settings for popup, SMS, email, and event-specific notifications
- GRAMKAVACH shield logo and app icons

## Project Structure

```text
bank-alert-system/
├── backend/
│   ├── server.js
│   ├── package.json
│   └── .env
├── frontend/
│   ├── index.html
│   ├── manifest.webmanifest
│   ├── service-worker.js
│   └── icons/
├── docs/
│   ├── README.md
│   ├── INSTALL_EVERY_OS.md
│   └── GRAMKAVACH_CODE_FILES.md
└── package.json
```

## Quick Start

1. Install dependencies:

```bash
npm run install:all
```

2. Create your env file:

```bash
cp backend/.env.example backend/.env
```

3. Configure environment variables in `backend/.env`

Important values:
- `JWT_SECRET`
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_PHONE`
- `EMAIL_USER`
- `EMAIL_PASS`

4. Start the app:

```bash
npm start
```

5. Open:

```text
http://localhost:3000
```

## PWA Install

See:
- `docs/INSTALL_EVERY_OS.md`

## Best Way To Share

For real cross-device sharing:

1. Deploy the app to a public HTTPS domain
2. Set real Twilio credentials in `backend/.env`
3. Share the public URL
4. Users install it from their browser as an app

## Important Files

- `frontend/index.html`
- `frontend/manifest.webmanifest`
- `frontend/service-worker.js`
- `backend/server.js`
- `docs/INSTALL_EVERY_OS.md`

## Current Status

This version is the best share-ready source version in the project right now:
- branded as GRAMKAVACH
- shield-logo PWA
- installable web app
- real-time popup alert flow
- SMS notification pipeline
