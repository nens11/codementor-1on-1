import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  hashPassword,
  signSessionToken,
  verifyAnyAuthToken,
  verifyPassword,
} from './src/lib/auth-tokens.ts';
import {
  createCodeSnapshot,
  createLocalAccount,
  createMentorshipSession,
  getLocalAccountByEmail,
  getOrCreateUserProfile,
  getSessionDetail,
  getSessionJoinPreview,
  getSessionRow,
  getUserProfileById,
  insertChatMessage,
  isUserAuthorizedForSession,
  isValidLanguage,
  joinSessionParticipant,
  listSessionsForUser,
  updateSessionLanguage,
  updateSessionLifecycle,
  upsertUserProfile,
} from './src/db/queries.ts';
import {
  attachYjsWebSocketServer,
  closeYjsRoomAsEnded,
  getLiveRoomCode,
} from './src/realtime/yjs-server.ts';
import type { ParticipantPresence, UserRole } from './src/types.ts';

interface SocketUserData {
  userId: number;
  uid: string;
  displayName: string;
  role: UserRole;
  sessionId?: string;
}

//const PORT = 3000;
const PORT = Number(process.env.PORT) || 3000;
const app = express();
const httpServer = http.createServer(app);

app.use(express.json({ limit: '1mb' }));

const io = new SocketIOServer(httpServer, {
  cors: {
    origin: false,
  },
});

// Track active participants per session room for presence & WebRTC 1-on-1 signaling
const roomParticipants = new Map<string, Map<string, ParticipantPresence>>();

function broadcastRoomPresence(sessionId: string) {
  const map = roomParticipants.get(sessionId);
  const uniqueByUser = new Map<number, ParticipantPresence>();
  if (map) {
    for (const p of map.values()) {
      uniqueByUser.set(p.userId, p);
    }
  }
  io.to(sessionId).emit('presence:update', Array.from(uniqueByUser.values()));
}

// Socket.io JWT / Firebase ID Token Authentication Middleware
io.use(async (socket, next) => {
  try {
    const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : '';
    if (!token) {
      return next(new Error('Unauthorized: Missing auth token'));
    }

    const verified = await verifyAnyAuthToken(token);
    const profile =
      verified.kind === 'local'
        ? await getUserProfileById(verified.userId)
        : await getOrCreateUserProfile(
            verified.decoded.uid,
            verified.decoded.email ?? '',
            verified.decoded.name ?? verified.decoded.email?.split('@')[0] ?? 'User',
            verified.decoded.picture ?? null,
          );

    if (!profile || !profile.role) {
      return next(new Error('Profile role not configured'));
    }

    const userData: SocketUserData = {
      userId: profile.id,
      uid: profile.uid,
      displayName: profile.displayName,
      role: profile.role,
    };
    socket.data.user = userData;
    next();
  } catch (err) {
    console.error('Socket.io auth failed:', err);
    next(new Error('Unauthorized: Invalid auth token'));
  }
});

io.on('connection', (socket) => {
  const user = socket.data.user as SocketUserData;

  socket.on('session:join', async (payload: { sessionId?: string }) => {
    try {
      const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
      if (!sessionId) return;

      const authorized = await isUserAuthorizedForSession(sessionId, user.userId);
      if (!authorized) {
        socket.emit('session:error', { message: 'Access denied for this session.' });
        return;
      }

      if (user.sessionId && user.sessionId !== sessionId) {
        socket.leave(user.sessionId);
        roomParticipants.get(user.sessionId)?.delete(socket.id);
        broadcastRoomPresence(user.sessionId);
      }

      user.sessionId = sessionId;
      socket.join(sessionId);

      if (!roomParticipants.has(sessionId)) {
        roomParticipants.set(sessionId, new Map());
      }
      roomParticipants.get(sessionId)!.set(socket.id, {
        userId: user.userId,
        displayName: user.displayName,
        role: user.role,
        color: user.role === 'mentor' ? '#3B82F6' : '#10B981',
      });

      broadcastRoomPresence(sessionId);
    } catch (err) {
      console.error('Socket session:join error:', err);
      socket.emit('session:error', { message: 'Failed to join session room.' });
    }
  });

  socket.on('chat:send', async (payload: { sessionId?: string; content?: string }) => {
    try {
      const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
      const content = typeof payload?.content === 'string' ? payload.content.trim() : '';
      if (!sessionId || !content || content.length > 4000) return;
      if (user.sessionId !== sessionId) return;

      const sessionRow = await getSessionRow(sessionId);
      if (!sessionRow || sessionRow.status === 'ended') {
        socket.emit('session:error', { message: 'This session has ended. Chat is locked.' });
        return;
      }
      if (sessionRow.status !== 'active') {
        socket.emit('session:error', { message: 'Chat opens when the mentor starts the session.' });
        return;
      }

      const message = await insertChatMessage({
        sessionId,
        senderId: user.userId,
        senderName: user.displayName,
        senderRole: user.role,
        content,
        isSystem: false,
      });

      io.to(sessionId).emit('chat:message', message);
    } catch (err) {
      console.error('Socket chat:send error:', err);
      socket.emit('session:error', { message: 'Failed to send chat message.' });
    }
  });

  socket.on('editor:language', async (payload: { sessionId?: string; language?: string }) => {
    try {
      const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
      const language = typeof payload?.language === 'string' ? payload.language.trim() : '';
      if (!sessionId || user.sessionId !== sessionId || !isValidLanguage(language)) return;

      const sessionRow = await getSessionRow(sessionId);
      if (!sessionRow || sessionRow.status === 'ended') return;

      await updateSessionLanguage(sessionId, language);
      socket.to(sessionId).emit('editor:language', {
        language,
        changedBy: user.displayName,
      });
    } catch (err) {
      console.error('Socket editor:language error:', err);
    }
  });

  // WebRTC 1-on-1 Signaling Events
  socket.on('webrtc:ready', (payload: { sessionId?: string }) => {
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
    if (!sessionId || user.sessionId !== sessionId) return;
    socket.to(sessionId).emit('webrtc:peer-ready', {
      peerName: user.displayName,
      peerRole: user.role,
    });
  });

  socket.on('webrtc:offer', (payload: { sessionId?: string; sdp?: unknown }) => {
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
    if (!sessionId || user.sessionId !== sessionId || !payload?.sdp) return;
    socket.to(sessionId).emit('webrtc:offer', {
      sdp: payload.sdp,
      peerName: user.displayName,
      peerRole: user.role,
    });
  });

  socket.on('webrtc:answer', (payload: { sessionId?: string; sdp?: unknown }) => {
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
    if (!sessionId || user.sessionId !== sessionId || !payload?.sdp) return;
    socket.to(sessionId).emit('webrtc:answer', {
      sdp: payload.sdp,
      peerName: user.displayName,
      peerRole: user.role,
    });
  });

  socket.on('webrtc:ice-candidate', (payload: { sessionId?: string; candidate?: unknown }) => {
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
    if (!sessionId || user.sessionId !== sessionId || !payload?.candidate) return;
    socket.to(sessionId).emit('webrtc:ice-candidate', {
      candidate: payload.candidate,
    });
  });

  socket.on('webrtc:media-state', (payload: { sessionId?: string; micEnabled?: boolean; camEnabled?: boolean }) => {
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
    if (!sessionId || user.sessionId !== sessionId) return;
    socket.to(sessionId).emit('webrtc:media-state', {
      micEnabled: Boolean(payload.micEnabled),
      camEnabled: Boolean(payload.camEnabled),
    });
  });

  socket.on('webrtc:leave', (payload: { sessionId?: string }) => {
    const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId.trim() : '';
    if (!sessionId || user.sessionId !== sessionId) return;
    socket.to(sessionId).emit('webrtc:peer-left', {
      peerName: user.displayName,
    });
  });

  socket.on('disconnect', () => {
    const sessionId = user.sessionId;
    if (!sessionId) return;
    const map = roomParticipants.get(sessionId);
    if (map) {
      map.delete(socket.id);
      if (map.size === 0) {
        roomParticipants.delete(sessionId);
      }
    }
    socket.to(sessionId).emit('webrtc:peer-left', { peerName: user.displayName });
    broadcastRoomPresence(sessionId);
  });
});

// Attach Yjs CRDT WebSocket Server on the same HTTP server (/yjs/:sessionId)
attachYjsWebSocketServer(httpServer);

// Helper to resolve authenticated DB user profile
async function resolveRequestProfile(req: AuthRequest) {
  const authInfo = req.auth!;
  if (authInfo.kind === 'local') {
    const profile = await getUserProfileById(authInfo.userId);
    if (!profile) {
      throw new Error('User account not found');
    }
    return profile;
  }
  const decoded = authInfo.decoded;
  const email = decoded.email ?? '';
  const fallbackName = decoded.name ?? (email ? email.split('@')[0] : 'User');
  const avatarUrl = decoded.picture ?? null;
  return getOrCreateUserProfile(decoded.uid, email, fallbackName, avatarUrl);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// REST API: Separate Email/Password Sign Up & Login for User (Student) and Admin (Mentor)
app.post('/api/auth/signup', async (req, res) => {
  try {
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const accountType = req.body?.accountType;

    if (!displayName || displayName.length < 2 || displayName.length > 80) {
      res.status(400).json({ error: 'Display name must be between 2 and 80 characters.' });
      return;
    }
    if (!EMAIL_PATTERN.test(email) || email.length > 160) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    if (accountType !== 'user' && accountType !== 'admin') {
      res.status(400).json({ error: 'Account type must be User or Admin.' });
      return;
    }

    const existing = await getLocalAccountByEmail(email);
    if (existing) {
      res.status(409).json({
        error: 'An account with this email already exists. Please log in instead.',
      });
      return;
    }

    const role: UserRole = accountType === 'admin' ? 'mentor' : 'student';
    const passwordHash = hashPassword(password);
    const profile = await createLocalAccount({
      email,
      passwordHash,
      displayName,
      role,
    });

    const token = signSessionToken({
      userId: profile.id,
      uid: profile.uid,
      email: profile.email,
      role,
    });

    res.status(201).json({ token, profile });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Sign up failed';
    res.status(500).json({ error: message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const accountType = req.body?.accountType;

    if (!EMAIL_PATTERN.test(email) || !password) {
      res.status(400).json({ error: 'Enter a valid email and password.' });
      return;
    }

    const account = await getLocalAccountByEmail(email);
    if (!account || !verifyPassword(password, account.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const role = account.profile.role ?? 'student';
    if (accountType === 'admin' && role !== 'mentor') {
      res.status(403).json({
        error: 'This account is registered as a User (Student). Switch to the User tab to log in.',
      });
      return;
    }
    if (accountType === 'user' && role !== 'student') {
      res.status(403).json({
        error: 'This account is registered as an Admin (Mentor). Switch to the Admin tab to log in.',
      });
      return;
    }

    const token = signSessionToken({
      userId: account.profile.id,
      uid: account.profile.uid,
      email: account.profile.email,
      role,
    });

    res.json({ token, profile: account.profile });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Login failed';
    res.status(500).json({ error: message });
  }
});

// REST API: Auth & User Profile / Roles
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const profile = await resolveRequestProfile(req);
    res.json({ profile });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load profile';
    res.status(500).json({ error: message });
  }
});

app.put('/api/me/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const current = await resolveRequestProfile(req);
    const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : current.displayName;
    const rawRole = req.body?.role;

    if (!rawName || rawName.length < 2 || rawName.length > 80) {
      res.status(400).json({ error: 'Display name must be between 2 and 80 characters.' });
      return;
    }
    if (rawRole !== 'mentor' && rawRole !== 'student') {
      res.status(400).json({ error: 'Role must be either mentor or student.' });
      return;
    }

    const profile = await upsertUserProfile(current.id, rawName, rawRole, current.avatarUrl);
    res.json({ profile });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to update profile';
    res.status(500).json({ error: message });
  }
});

// REST API: Session Management
app.get('/api/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const profile = await resolveRequestProfile(req);
    const list = await listSessionsForUser(profile.id);
    res.json({ sessions: list });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load sessions';
    res.status(500).json({ error: message });
  }
});

app.post('/api/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const profile = await resolveRequestProfile(req);
    if (profile.role !== 'mentor') {
      res.status(403).json({ error: 'Only mentors can create mentorship sessions.' });
      return;
    }

    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const language = typeof req.body?.language === 'string' ? req.body.language.trim() : 'javascript';
    const durationMinutes = Number(req.body?.durationMinutes ?? 45);
    const scheduledRaw = typeof req.body?.scheduledAt === 'string' ? req.body.scheduledAt : '';
    const scheduledAt = new Date(scheduledRaw);

    if (!scheduledRaw || Number.isNaN(scheduledAt.getTime())) {
      res.status(400).json({ error: 'Please choose a valid date and time for the session.' });
      return;
    }
    if (scheduledAt.getTime() < Date.now() - 5 * 60 * 1000) {
      res.status(400).json({ error: 'Session time cannot be in the past.' });
      return;
    }

    if (!title || title.length < 3 || title.length > 120) {
      res.status(400).json({ error: 'Session title must be between 3 and 120 characters.' });
      return;
    }
    if (!isValidLanguage(language)) {
      res.status(400).json({ error: 'Unsupported programming language.' });
      return;
    }
    if (!Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 180) {
      res.status(400).json({ error: 'Duration must be between 15 and 180 minutes.' });
      return;
    }

    const session = await createMentorshipSession({
      mentorId: profile.id,
      mentorName: profile.displayName,
      title,
      language,
      durationMinutes,
      scheduledAt,
    });

    res.status(201).json({ session });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to create session';
    res.status(500).json({ error: message });
  }
});

app.get('/api/sessions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessionId = String(req.params.id ?? '').trim();
    const profile = await resolveRequestProfile(req);
    const row = await getSessionRow(sessionId);

    if (!row) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }

    if (row.mentorId === profile.id || row.studentId === profile.id) {
      const detail = await getSessionDetail(sessionId);
      if (detail) {
        const liveCode = getLiveRoomCode(sessionId);
        if (liveCode !== null) {
          detail.codeContent = liveCode;
        }
      }
      res.json({ authorized: true, session: detail });
      return;
    }

    const preview = await getSessionJoinPreview(sessionId);
    res.json({ authorized: false, preview });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load session';
    res.status(500).json({ error: message });
  }
});

app.post('/api/sessions/:id/join', requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessionId = String(req.params.id ?? '').trim();
    const profile = await resolveRequestProfile(req);
    if (!profile.role) {
      res.status(400).json({ error: 'Select your Mentor or Student role before joining a session.' });
      return;
    }

    const result = await joinSessionParticipant(sessionId, profile.id, profile.displayName);
    if (result.status !== 'ok') {
      if (result.status === 'not_found') {
        res.status(404).json({ error: 'Session not found.' });
      } else if (result.status === 'ended') {
        res.status(400).json({ error: 'This session has already ended.' });
      } else {
        res.status(403).json({ error: 'This 1-on-1 session already has both participants.' });
      }
      return;
    }

    if (result.systemMessage) {
      io.to(sessionId).emit('chat:message', result.systemMessage);
      io.to(sessionId).emit('session:updated', result.detail);
    }

    res.json({ session: result.detail });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to join session';
    res.status(500).json({ error: message });
  }
});

app.post('/api/sessions/:id/start', requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessionId = String(req.params.id ?? '').trim();
    const profile = await resolveRequestProfile(req);

    const result = await updateSessionLifecycle(sessionId, profile.id, profile.displayName, 'start');
    if (result.status !== 'ok') {
      if (result.status === 'not_found') {
        res.status(404).json({ error: 'Session not found.' });
      } else if (result.status === 'already_ended') {
        res.status(400).json({ error: 'This session has already ended and cannot be started again.' });
      } else if (result.status === 'already_active') {
        res.status(400).json({ error: 'This session is already active.' });
      } else if (result.status === 'too_early') {
        res.status(400).json({
          error: 'This session can only be started at its scheduled time.',
          scheduledAt: result.scheduledAt,
        });
      } else {
        res.status(403).json({ error: 'Only the session mentor can start this session.' });
      }
      return;
    }

    io.to(sessionId).emit('chat:message', result.systemMessage);
    io.to(sessionId).emit('session:updated', result.detail);
    res.json({ session: result.detail });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to start session';
    res.status(500).json({ error: message });
  }
});

app.post('/api/sessions/:id/end', requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessionId = String(req.params.id ?? '').trim();
    const profile = await resolveRequestProfile(req);
    const liveCode = getLiveRoomCode(sessionId) ?? (typeof req.body?.code === 'string' ? req.body.code : undefined);

    const result = await updateSessionLifecycle(sessionId, profile.id, profile.displayName, 'end', liveCode);
    if (result.status !== 'ok') {
      if (result.status === 'not_found') {
        res.status(404).json({ error: 'Session not found.' });
      } else if (result.status === 'already_ended') {
        res.status(400).json({ error: 'This session has already ended.' });
      } else {
        res.status(403).json({ error: 'Only the session mentor can end this session.' });
      }
      return;
    }

    closeYjsRoomAsEnded(sessionId);
    io.to(sessionId).emit('chat:message', result.systemMessage);
    io.to(sessionId).emit('session:updated', result.detail);
    io.to(sessionId).emit('webrtc:peer-left', { peerName: profile.displayName });
    res.json({ session: result.detail });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to end session';
    res.status(500).json({ error: message });
  }
});

app.post('/api/sessions/:id/snapshots', requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessionId = String(req.params.id ?? '').trim();
    const profile = await resolveRequestProfile(req);

    const sessionRow = await getSessionRow(sessionId);
    if (!sessionRow || (sessionRow.mentorId !== profile.id && sessionRow.studentId !== profile.id)) {
      res.status(403).json({ error: 'Not authorized for this session.' });
      return;
    }
    if (sessionRow.status === 'ended') {
      res.status(400).json({ error: 'This session has already ended.' });
      return;
    }

    const language = typeof req.body?.language === 'string' ? req.body.language.trim() : 'javascript';
    const code = typeof req.body?.code === 'string' ? req.body.code : getLiveRoomCode(sessionId) ?? '';

    if (!isValidLanguage(language)) {
      res.status(400).json({ error: 'Unsupported language.' });
      return;
    }

    const snapshot = await createCodeSnapshot({
      sessionId,
      savedById: profile.id,
      savedByName: profile.displayName,
      language,
      code,
    });

    io.to(sessionId).emit('session:snapshot', snapshot);
    res.status(201).json({ snapshot });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to save snapshot';
    res.status(500).json({ error: message });
  }
});

// ---- Auto-end sessions when their duration is over ----
import { eq } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import { sessions } from './src/db/schema.ts';

async function endExpiredSessions() {
  try {
    const active = await db.select().from(sessions).where(eq(sessions.status, 'active'));
    for (const s of active) {
      if (!s.startedAt || Date.now() < s.startedAt.getTime() + s.durationMinutes * 60 * 1000) continue;
      const mentor = await getUserProfileById(s.mentorId);
      const name = mentor?.displayName ?? 'Mentor';
      const result = await updateSessionLifecycle(s.id, s.mentorId, name, 'end', getLiveRoomCode(s.id) ?? undefined);
      if (result.status !== 'ok') continue;
      closeYjsRoomAsEnded(s.id);
      io.to(s.id).emit('chat:message', result.systemMessage);
      io.to(s.id).emit('session:updated', result.detail);
      io.to(s.id).emit('webrtc:peer-left', { peerName: name });
    }
  } catch (error) {
    console.error('Auto-end check failed:', error);
  }
}

setInterval(endExpiredSessions, 5000);

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    accept() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
    data: {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay {}
`);
    });
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
  httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`CodeMentor 1-on-1 server listening on http://localhost:${PORT}`);
  });
 
}

startServer();