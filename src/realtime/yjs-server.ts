import type { IncomingMessage } from 'http';
import type { Server as HttpServer } from 'http';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { verifyAnyAuthToken } from '../lib/auth-tokens.ts';
import {
  getOrCreateUserProfile,
  getSessionRow,
  getUserProfileById,
  updateSessionCode,
} from '../db/queries.ts';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;

interface YjsRoom {
  name: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Map<WebSocket, Set<number>>;
  saveTimer: NodeJS.Timeout | null;
  cleanupTimer: NodeJS.Timeout | null;
}

const rooms = new Map<string, YjsRoom>();
// Rooms still loading from the database, so two users never create two rooms
const pendingRooms = new Map<string, Promise<YjsRoom>>();

function sendBytes(ws: WebSocket, bytes: Uint8Array) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(bytes, (err) => {
      if (err) {
        console.error('Yjs WebSocket send error:', err);
      }
    });
  }
}

export function getLiveRoomCode(sessionId: string): string | null {
  const room = rooms.get(sessionId);
  if (!room) return null;
  return room.doc.getText('monaco').toString();
}

export function closeYjsRoomAsEnded(sessionId: string): void {
  const room = rooms.get(sessionId);
  if (!room) return;
  if (room.saveTimer) {
    clearTimeout(room.saveTimer);
    room.saveTimer = null;
  }
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
  for (const ws of Array.from(room.conns.keys())) {
    try {
      ws.close(4000, 'Session ended');
    } catch {
      // Ignore socket close error
    }
  }
  room.conns.clear();
  room.awareness.destroy();
  room.doc.destroy();
  rooms.delete(sessionId);
}

function getOrCreateRoom(sessionId: string): Promise<YjsRoom> {
  let pending = pendingRooms.get(sessionId);
  if (!pending) {
    pending = loadRoom(sessionId).finally(() => pendingRooms.delete(sessionId));
    pendingRooms.set(sessionId, pending);
  }
  return pending;
}

async function loadRoom(sessionId: string): Promise<YjsRoom> {
  const existing = rooms.get(sessionId);
  if (existing) {
    if (existing.cleanupTimer) {
      clearTimeout(existing.cleanupTimer);
      existing.cleanupTimer = null;
    }
    return existing;
  }

  const doc = new Y.Doc();
  const sessionRow = await getSessionRow(sessionId);
  if (sessionRow && sessionRow.codeContent) {
    doc.getText('monaco').insert(0, sessionRow.codeContent);
  }

  const awareness = new awarenessProtocol.Awareness(doc);
  awareness.setLocalState(null);

  const room: YjsRoom = {
    name: sessionId,
    doc,
    awareness,
    conns: new Map(),
    saveTimer: null,
    cleanupTimer: null,
  };

  doc.on('update', (update: Uint8Array, origin: unknown) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    const payload = encoding.toUint8Array(encoder);

    room.conns.forEach((_ids, conn) => {
      if (conn !== origin) {
        sendBytes(conn, payload);
      }
    });

    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
    }
    room.saveTimer = setTimeout(() => {
      room.saveTimer = null;
      const code = room.doc.getText('monaco').toString();
      updateSessionCode(sessionId, code).catch((err) => {
        console.error(`Failed to persist Yjs code for session ${sessionId}:`, err);
      });
    }, 1500);
  });

  awareness.on(
    'update',
    (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown,
    ) => {
      const changedClients = added.concat(updated, removed);
      if (origin instanceof WebSocket) {
        const controlled = room.conns.get(origin);
        if (controlled) {
          added.forEach((id) => controlled.add(id));
          removed.forEach((id) => controlled.delete(id));
        }
      }

      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients),
      );
      const payload = encoding.toUint8Array(encoder);

      room.conns.forEach((_ids, conn) => {
        sendBytes(conn, payload);
      });
    },
  );

  rooms.set(sessionId, room);
  return room;
}

function closeConnection(room: YjsRoom, ws: WebSocket) {
  const controlledIds = room.conns.get(ws);
  if (controlledIds) {
    room.conns.delete(ws);
    if (controlledIds.size > 0) {
      awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(controlledIds), null);
    }
  }

  if (room.conns.size === 0) {
    if (room.saveTimer) {
      clearTimeout(room.saveTimer);
      room.saveTimer = null;
    }
    const finalCode = room.doc.getText('monaco').toString();
    updateSessionCode(room.name, finalCode).catch((err) => {
      console.error(`Failed to flush Yjs code for session ${room.name}:`, err);
    });

    room.cleanupTimer = setTimeout(() => {
      if (room.conns.size === 0) {
        room.awareness.destroy();
        room.doc.destroy();
        rooms.delete(room.name);
      }
    }, 30_000);
  }
}

export function attachYjsWebSocketServer(httpServer: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', (ws: WebSocket, _req: IncomingMessage, room: YjsRoom) => {
    try {
      room.conns.set(ws, new Set());

      // Send Sync Step 1
      const syncEncoder = encoding.createEncoder();
      encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(syncEncoder, room.doc);
      sendBytes(ws, encoding.toUint8Array(syncEncoder));

      // Send current awareness states
      const awarenessStates = room.awareness.getStates();
      if (awarenessStates.size > 0) {
        const awarenessEncoder = encoding.createEncoder();
        encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          awarenessEncoder,
          awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(awarenessStates.keys())),
        );
        sendBytes(ws, encoding.toUint8Array(awarenessEncoder));
      }

      ws.on('message', (rawData: Buffer | ArrayBuffer | Buffer[]) => {
        try {
          const buffer = Array.isArray(rawData)
            ? Buffer.concat(rawData)
            : rawData instanceof ArrayBuffer
              ? new Uint8Array(rawData)
              : new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.byteLength);

          const decoder = decoding.createDecoder(buffer);
          const messageType = decoding.readVarUint(decoder);

          if (messageType === MESSAGE_SYNC) {
            const encoder = encoding.createEncoder();
            encoding.writeVarUint(encoder, MESSAGE_SYNC);
            syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
            if (encoding.length(encoder) > 1) {
              sendBytes(ws, encoding.toUint8Array(encoder));
            }
          } else if (messageType === MESSAGE_AWARENESS) {
            awarenessProtocol.applyAwarenessUpdate(
              room.awareness,
              decoding.readVarUint8Array(decoder),
              ws,
            );
          }
        } catch (err) {
          console.error('Yjs message handling error:', err);
        }
      });

      ws.on('close', () => {
        closeConnection(room, ws);
      });

      ws.on('error', () => {
        closeConnection(room, ws);
      });
    } catch (err) {
      console.error('Yjs room connection setup error:', err);
      ws.close(1011, 'Room initialization failed');
    }
  });

  httpServer.on('upgrade', async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const rawUrl = req.url ?? '';
    if (!rawUrl.startsWith('/yjs/')) {
      return;
    }

    try {
      const parsed = new URL(rawUrl, 'http://localhost');
      const match = parsed.pathname.match(/^\/yjs\/([a-zA-Z0-9_-]+)$/);
      if (!match) {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      const sessionId = match[1];
      const token = parsed.searchParams.get('token');
      if (!token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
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

      if (!profile) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const sessionRow = await getSessionRow(sessionId);
      if (!sessionRow || (sessionRow.mentorId !== profile.id && sessionRow.studentId !== profile.id)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }

      if (sessionRow.status !== 'active') {
        socket.write('HTTP/1.1 409 Conflict\r\n\r\n');
        socket.destroy();
        return;
      }

      // Load the room before upgrading, so no early message is lost
      const room = await getOrCreateRoom(sessionId);

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req, room);
      });
    } catch (err) {
      console.error('Yjs WebSocket upgrade auth failed:', err);
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });
}