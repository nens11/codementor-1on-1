# CodeMentor 1-on-1

A real-time **1-on-1 mentorship platform**. A mentor schedules a session, shares a link, and the mentor and student then work together in a shared code editor with live chat and video, starting exactly at the scheduled time.

> **Live demo:** https://codementor-1on-1.onrender.com (free hosting: the first load can take about a minute while the server wakes up)
> **Demo video:** https://drive.google.com/file/d/1Z-BdHoPCtFUklDL9jf0av6Oug4N1wdW5/view?usp=sharing

## Features

- **Roles:** Mentor (Admin) and Student (User) accounts, with email + password or Google sign-in.
- **Scheduling:** the mentor picks a date and time. The session can only be started at or after that time (enforced on the server, not just in the UI).
- **Waiting room:** before the scheduled time, both people see a waiting room. Editor, chat and video stay locked until the mentor starts the session, and then open on both screens automatically.
- **Shared code editor:** Monaco editor with real-time collaboration using **Yjs (CRDT)**, live cursors and presence, and 7 languages (JavaScript, TypeScript, Python, Java, C++, HTML, CSS).
- **Video call:** 1-on-1 **WebRTC** video and audio with mic and camera controls.
- **Session chat:** live chat with timestamps and system messages (joined, started, ended).
- **Code snapshots:** save versions of the code and view them later. A final snapshot is saved when the session ends.
- **Time-bound sessions:** a countdown shows the remaining time during a live session. When the time is over, the server ends the session automatically and saves a final snapshot. Ended sessions become read-only.
- **Local timezone:** times are stored in UTC and shown in each person's own device timezone.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS |
| Code editor | Monaco Editor, Yjs, y-monaco |
| Real-time | Yjs over WebSocket (`ws`), Socket.io (chat, presence, WebRTC signaling) |
| Video | WebRTC (peer-to-peer) |
| Backend | Node.js, Express |
| Database | PostgreSQL with Drizzle ORM |
| Auth | scrypt password hashing, signed session tokens, optional Google sign-in via Firebase |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React UI]
    ED[Monaco Editor]
    YC[Yjs client]
    RTC[WebRTC video]
  end
  subgraph Server[Node.js + Express]
    API[REST API]
    SIO[Socket.io: chat, presence, signaling]
    YS[Yjs WebSocket server]
  end
  DB[(PostgreSQL)]

  UI --> API
  UI <--> SIO
  ED --- YC
  YC <--> YS
  RTC <-. signaling .-> SIO
  RTC <-. peer to peer .-> RTC
  API --> DB
  SIO --> DB
  YS --> DB
```

The editor uses three layers: **Monaco** (UI) → **Yjs** (CRDT sync, so simultaneous edits merge without conflicts) → **WebSocket** (transport). Chat, presence and WebRTC signaling go through Socket.io. Every socket and editor connection is checked against the session: only its mentor and student can connect, and the editor and chat only open while the session is live.

## Database

```mermaid
erDiagram
  users ||--o| profiles : has
  users ||--o{ sessions : "mentors"
  users ||--o{ sessions : "attends"
  sessions ||--o{ messages : contains
  sessions ||--o{ code_snapshots : has
  users ||--o{ messages : sends
  users ||--o{ code_snapshots : saves

  users { int id PK
    text uid
    text email
    text password_hash
    timestamptz created_at }
  profiles { int id PK
    int user_id FK
    text display_name
    text role
    text avatar_url }
  sessions { text id PK
    text title
    text language
    text status
    int duration_minutes
    int mentor_id FK
    int student_id FK
    text code_content
    timestamptz scheduled_at
    timestamptz started_at
    timestamptz ended_at }
  messages { int id PK
    text session_id FK
    int sender_id FK
    text content
    bool is_system }
  code_snapshots { int id PK
    text session_id FK
    int saved_by_id FK
    text language
    text code }
```

Session status flows `scheduled` → `active` → `ended`.

## Getting started

**Requirements:** Node.js 22 (or 20.19+), PostgreSQL 14 or newer.

```bash
# 1. Install dependencies
npm install

# 2. Create a PostgreSQL database (for example "codementor")

# 3. Create your environment file
cp .env.example .env        # on Windows: copy .env.example .env
# then open .env and fill in the values

# 4. Create the tables
npx drizzle-kit push --config src/db/drizzle.config.ts

# 5. Start the app
npm run dev
```

Open http://localhost:3000. To try it, open two different browser tabs (or one normal and one incognito window): log in as a Mentor in one and as a Student in the other.

### Environment variables

| Variable | Purpose |
|---|---|
| `AUTH_TOKEN_SECRET` | Long random string used to sign login tokens (required in production) |
| `APP_URL` | Public URL of the app |
| `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME` | Database connection |
| `SQL_USER`, `SQL_PASSWORD` | Credentials the app uses |
| `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` | Credentials used by `drizzle-kit` to create tables |
| `DATABASE_URL` | Alternative to the `SQL_*` values (used by most hosting providers) |
| `SQL_SSL` | Set to `true` when the database requires SSL |

Never commit your real `.env` file.

## Project structure

```
server.ts                 Express, Socket.io and REST API
src/
  App.tsx                 App shell and routing
  components/             Dashboard, SessionRoom, editor, video, chat
  db/                     Drizzle schema and queries
  realtime/yjs-server.ts  Collaborative editing server
  lib/                    Auth tokens and client helpers
  middleware/             Auth middleware
```

## Deployment

The app is a single Node.js server (HTTP + WebSockets), so it needs a host that keeps a server running, such as Render or Railway. Serverless-only hosts do not support the WebSocket connections it uses.

1. Create a PostgreSQL database on the host.
2. Create the tables once from your computer, using the database's external URL (add `?sslmode=require` at the end):
   `DATABASE_URL="<external url>" npx drizzle-kit push --config src/db/drizzle.config.ts`
3. Create a web service from this repository:
   - Build command: `npm install --include=dev && npm run build`
   - Start command: `npm start`
4. Set environment variables: `DATABASE_URL` (the database's internal URL), `SQL_SSL=true`, `AUTH_TOKEN_SECRET`, `NODE_VERSION=22`, `APP_URL`.
5. For Google sign-in, add your domain under Firebase Authentication, Settings, Authorized domains.

## Known limitations

- Video uses a public STUN server only. On very strict networks a TURN server is needed for the call to connect.
- Running code, screen sharing and session recording are not implemented.
- Sessions are strictly 1-on-1 (one mentor, one student).
- The live demo runs on free hosting: the server sleeps when idle (first load is slow) and the free database expires after 30 days.


## Screenshots

![Login](docs/screenshots/1-login.png)
![Waiting room](docs/screenshots/2-waiting-room.png)
![Workspace](docs/screenshots/3-workspace.png)
![Video call](docs/screenshots/4-video-call.png)
![Snapshots and chat](docs/screenshots/5-snapshots-chat.png)
![Session ended](docs/screenshots/6-session-ended.png)