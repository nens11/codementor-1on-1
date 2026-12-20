import crypto from 'crypto';
import { and, asc, desc, eq, isNotNull, or } from 'drizzle-orm';
import { db } from './index.ts';
import { codeSnapshots, messages, profiles, sessions, users } from './schema.ts';
import {
  SUPPORTED_LANGUAGES,
  type ChatMessage,
  type CodeSnapshot,
  type SessionDetail,
  type SessionStatus,
  type SessionSummary,
  type SupportedLanguage,
  type UserProfile,
  type UserRole,
} from '../types.ts';

const VALID_LANGUAGES = new Set<string>(SUPPORTED_LANGUAGES.map((l) => l.value));

export function isValidLanguage(lang: string): lang is SupportedLanguage {
  return VALID_LANGUAGES.has(lang);
}

export function getStarterCode(lang: SupportedLanguage): string {
  const found = SUPPORTED_LANGUAGES.find((l) => l.value === lang);
  return found ? found.starter : '// Start coding...\n';
}

export async function getUserProfileById(userId: number): Promise<UserProfile | null> {
  try {
    const [row] = await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        displayName: profiles.displayName,
        role: profiles.role,
        avatarUrl: profiles.avatarUrl,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(eq(users.id, userId))
      .limit(1);

    if (!row) return null;
    return {
      id: row.id,
      uid: row.uid,
      email: row.email,
      displayName: row.displayName ?? row.email.split('@')[0],
      role: (row.role as UserRole | null) ?? null,
      avatarUrl: row.avatarUrl ?? null,
    };
  } catch (error) {
    console.error('Database getUserProfileById failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getLocalAccountByEmail(email: string): Promise<{
  profile: UserProfile;
  passwordHash: string;
} | null> {
  try {
    const normalized = email.trim().toLowerCase();
    const [row] = await db
      .select({
        id: users.id,
        uid: users.uid,
        email: users.email,
        passwordHash: users.passwordHash,
        displayName: profiles.displayName,
        role: profiles.role,
        avatarUrl: profiles.avatarUrl,
      })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(and(eq(users.email, normalized), isNotNull(users.passwordHash)))
      .limit(1);

    if (!row || !row.passwordHash) return null;
    return {
      passwordHash: row.passwordHash,
      profile: {
        id: row.id,
        uid: row.uid,
        email: row.email,
        displayName: row.displayName ?? row.email.split('@')[0],
        role: (row.role as UserRole | null) ?? null,
        avatarUrl: row.avatarUrl ?? null,
      },
    };
  } catch (error) {
    console.error('Database getLocalAccountByEmail failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createLocalAccount(params: {
  email: string;
  passwordHash: string;
  displayName: string;
  role: UserRole;
}): Promise<UserProfile> {
  try {
    const normalized = params.email.trim().toLowerCase();
    const localUid = `local_${crypto.randomUUID()}`;

    return await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          uid: localUid,
          email: normalized,
          passwordHash: params.passwordHash,
        })
        .returning();

      const [profile] = await tx
        .insert(profiles)
        .values({
          userId: user.id,
          displayName: params.displayName,
          role: params.role,
          avatarUrl: null,
          updatedAt: new Date(),
        })
        .returning();

      return {
        id: user.id,
        uid: user.uid,
        email: user.email,
        displayName: profile.displayName,
        role: profile.role as UserRole,
        avatarUrl: profile.avatarUrl,
      };
    });
  } catch (error) {
    console.error('Database createLocalAccount failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getOrCreateUserProfile(
  uid: string,
  email: string,
  fallbackName: string,
  avatarUrl: string | null,
): Promise<UserProfile> {
  try {
    const [user] = await db
      .insert(users)
      .values({ uid, email })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email },
      })
      .returning();

    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.userId, user.id))
      .limit(1);

    return {
      id: user.id,
      uid: user.uid,
      email: user.email,
      displayName: profile?.displayName ?? fallbackName,
      role: (profile?.role as UserRole | undefined) ?? null,
      avatarUrl: profile?.avatarUrl ?? avatarUrl,
    };
  } catch (error) {
    console.error('Database getOrCreateUserProfile failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertUserProfile(
  userId: number,
  displayName: string,
  role: UserRole,
  avatarUrl: string | null,
): Promise<UserProfile> {
  try {
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user) {
      throw new Error('User not found');
    }

    const [profile] = await db
      .insert(profiles)
      .values({
        userId,
        displayName,
        role,
        avatarUrl,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: profiles.userId,
        set: {
          displayName,
          role,
          avatarUrl,
          updatedAt: new Date(),
        },
      })
      .returning();

    return {
      id: user.id,
      uid: user.uid,
      email: user.email,
      displayName: profile.displayName,
      role: profile.role as UserRole,
      avatarUrl: profile.avatarUrl,
    };
  } catch (error) {
    console.error('Database upsertUserProfile failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

async function resolveUserMeta(userId: number | null): Promise<{ name: string; email: string } | null> {
  if (!userId) return null;
  const rows = await db
    .select({
      email: users.email,
      displayName: profiles.displayName,
    })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);
  if (!rows[0]) return null;
  return {
    name: rows[0].displayName ?? rows[0].email.split('@')[0],
    email: rows[0].email,
  };
}

async function formatSessionSummary(row: typeof sessions.$inferSelect): Promise<SessionSummary> {
  const [mentorMeta, studentMeta] = await Promise.all([
    resolveUserMeta(row.mentorId),
    resolveUserMeta(row.studentId),
  ]);

  return {
    id: row.id,
    title: row.title,
    language: (isValidLanguage(row.language) ? row.language : 'javascript') as SupportedLanguage,
    status: row.status as SessionStatus,
    durationMinutes: row.durationMinutes,
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    mentorId: row.mentorId,
    mentorName: mentorMeta?.name ?? 'Mentor',
    mentorEmail: mentorMeta?.email ?? '',
    studentId: row.studentId,
    studentName: studentMeta?.name ?? null,
    studentEmail: studentMeta?.email ?? null,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listSessionsForUser(userId: number): Promise<SessionSummary[]> {
  try {
    const rows = await db
      .select()
      .from(sessions)
      .where(or(eq(sessions.mentorId, userId), eq(sessions.studentId, userId)))
      .orderBy(desc(sessions.createdAt))
      .limit(50);

    return Promise.all(rows.map(formatSessionSummary));
  } catch (error) {
    console.error('Database listSessionsForUser failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createMentorshipSession(params: {
  mentorId: number;
  mentorName: string;
  title: string;
  language: SupportedLanguage;
  durationMinutes: number;
  scheduledAt: Date;
}): Promise<SessionSummary> {
  try {
    const sessionId = `ses_${crypto.randomBytes(5).toString('hex')}`;
    const starter = getStarterCode(params.language);

    const [created] = await db
      .insert(sessions)
      .values({
        id: sessionId,
        title: params.title,
        language: params.language,
        status: 'scheduled',
        durationMinutes: params.durationMinutes,
        scheduledAt: params.scheduledAt,
        mentorId: params.mentorId,
        codeContent: starter,
      })
      .returning();

    await db.insert(messages).values({
      sessionId,
      senderId: null,
      senderName: 'System',
      senderRole: 'system',
      content: `${params.mentorName} scheduled this 1-on-1 session (${params.durationMinutes} min). Share the session link with your student to begin.`,
      isSystem: true,
    });

    return formatSessionSummary(created);
  } catch (error) {
    console.error('Database createMentorshipSession failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getSessionRow(sessionId: string) {
  try {
    const [row] = await db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1);
    return row ?? null;
  } catch (error) {
    console.error('Database getSessionRow failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function isUserAuthorizedForSession(sessionId: string, userId: number): Promise<boolean> {
  const row = await getSessionRow(sessionId);
  if (!row) return false;
  return row.mentorId === userId || row.studentId === userId;
}

export async function getSessionDetail(sessionId: string): Promise<SessionDetail | null> {
  try {
    const row = await getSessionRow(sessionId);
    if (!row) return null;

    const [summary, messageRows, snapshotRows] = await Promise.all([
      formatSessionSummary(row),
      db
        .select()
        .from(messages)
        .where(eq(messages.sessionId, sessionId))
        .orderBy(asc(messages.createdAt))
        .limit(200),
      db
        .select({
          id: codeSnapshots.id,
          sessionId: codeSnapshots.sessionId,
          language: codeSnapshots.language,
          code: codeSnapshots.code,
          createdAt: codeSnapshots.createdAt,
          savedByEmail: users.email,
          savedByName: profiles.displayName,
        })
        .from(codeSnapshots)
        .leftJoin(users, eq(codeSnapshots.savedById, users.id))
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(eq(codeSnapshots.sessionId, sessionId))
        .orderBy(desc(codeSnapshots.createdAt))
        .limit(20),
    ]);

    const formattedMessages: ChatMessage[] = messageRows.map((m) => ({
      id: m.id,
      sessionId: m.sessionId,
      senderId: m.senderId,
      senderName: m.senderName,
      senderRole: m.senderRole as UserRole | 'system',
      content: m.content,
      isSystem: m.isSystem,
      createdAt: m.createdAt.toISOString(),
    }));

    const formattedSnapshots: CodeSnapshot[] = snapshotRows.map((s) => ({
      id: s.id,
      sessionId: s.sessionId,
      language: s.language,
      code: s.code,
      savedByName: s.savedByName ?? s.savedByEmail?.split('@')[0] ?? 'Participant',
      createdAt: s.createdAt.toISOString(),
    }));

    return {
      ...summary,
      codeContent: row.codeContent,
      messages: formattedMessages,
      snapshots: formattedSnapshots,
    };
  } catch (error) {
    console.error('Database getSessionDetail failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getSessionJoinPreview(sessionId: string): Promise<{
  id: string;
  title: string;
  language: SupportedLanguage;
  status: SessionStatus;
  durationMinutes: number;
  scheduledAt: string | null;
  mentorName: string;
  hasStudent: boolean;
} | null> {
  try {
    const row = await getSessionRow(sessionId);
    if (!row) return null;
    const mentorMeta = await resolveUserMeta(row.mentorId);
    return {
      id: row.id,
      title: row.title,
      language: (isValidLanguage(row.language) ? row.language : 'javascript') as SupportedLanguage,
      status: row.status as SessionStatus,
      durationMinutes: row.durationMinutes,
      scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
      mentorName: mentorMeta?.name ?? 'Mentor',
      hasStudent: row.studentId !== null,
    };
  } catch (error) {
    console.error('Database getSessionJoinPreview failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function joinSessionParticipant(
  sessionId: string,
  userId: number,
  displayName: string,
): Promise<{ status: 'ok'; detail: SessionDetail; systemMessage?: ChatMessage } | { status: 'not_found' | 'full' | 'ended' }> {
  try {
    const row = await getSessionRow(sessionId);
    if (!row) return { status: 'not_found' };

    if (row.mentorId === userId || row.studentId === userId) {
      const detail = await getSessionDetail(sessionId);
      return detail ? { status: 'ok', detail } : { status: 'not_found' };
    }

    if (row.status === 'ended') {
      return { status: 'ended' };
    }

    if (row.studentId !== null) {
      return { status: 'full' };
    }

    const nextStatus = row.status;
    const startedAt = row.startedAt;

    await db
      .update(sessions)
      .set({
        studentId: userId,
        status: nextStatus,
        startedAt,
      })
      .where(eq(sessions.id, sessionId));

    const systemMessage = await insertChatMessage({
      sessionId,
      senderId: null,
      senderName: 'System',
      senderRole: 'system',
      content: `${displayName} joined the 1-on-1 session.`,
      isSystem: true,
    });

    const detail = await getSessionDetail(sessionId);
    if (!detail) return { status: 'not_found' };
    return { status: 'ok', detail, systemMessage };
  } catch (error) {
    console.error('Database joinSessionParticipant failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateSessionLifecycle(
  sessionId: string,
  mentorId: number,
  mentorName: string,
  action: 'start' | 'end',
  finalCode?: string,
): Promise<
  | { status: 'ok'; detail: SessionDetail; systemMessage: ChatMessage }
  | { status: 'not_found' | 'forbidden' | 'already_ended' | 'already_active' }
  | { status: 'too_early'; scheduledAt: string }
> {
  try {
    const row = await getSessionRow(sessionId);
    if (!row) return { status: 'not_found' };
    if (row.mentorId !== mentorId) return { status: 'forbidden' };
    if (row.status === 'ended') return { status: 'already_ended' };
    if (action === 'start' && row.status === 'active') return { status: 'already_active' };
    if (action === 'start' && row.scheduledAt && row.scheduledAt.getTime() > Date.now()) {
      return { status: 'too_early', scheduledAt: row.scheduledAt.toISOString() };
    }

    const now = new Date();
    if (action === 'start') {
      await db
        .update(sessions)
        .set({
          status: 'active',
          startedAt: row.startedAt ?? now,
        })
        .where(eq(sessions.id, sessionId));
    } else {
      const codeToSave = finalCode ?? row.codeContent;
      await db
        .update(sessions)
        .set({
          status: 'ended',
          endedAt: now,
          codeContent: codeToSave,
        })
        .where(eq(sessions.id, sessionId));

      await db.insert(codeSnapshots).values({
        sessionId,
        savedById: mentorId,
        language: row.language,
        code: codeToSave,
      });
    }

    const systemMessage = await insertChatMessage({
      sessionId,
      senderId: null,
      senderName: 'System',
      senderRole: 'system',
      content:
        action === 'start'
          ? `${mentorName} started the live session.`
          : `${mentorName} ended the session. Final code snapshot saved.`,
      isSystem: true,
    });

    const detail = await getSessionDetail(sessionId);
    if (!detail) return { status: 'not_found' };
    return { status: 'ok', detail, systemMessage };
  } catch (error) {
    console.error('Database updateSessionLifecycle failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateSessionLanguage(sessionId: string, language: SupportedLanguage): Promise<void> {
  try {
    await db.update(sessions).set({ language }).where(eq(sessions.id, sessionId));
  } catch (error) {
    console.error('Database updateSessionLanguage failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateSessionCode(sessionId: string, codeContent: string): Promise<void> {
  try {
    await db.update(sessions).set({ codeContent }).where(eq(sessions.id, sessionId));
  } catch (error) {
    console.error('Database updateSessionCode failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createCodeSnapshot(params: {
  sessionId: string;
  savedById: number;
  savedByName: string;
  language: SupportedLanguage;
  code: string;
}): Promise<CodeSnapshot> {
  try {
    await db
      .update(sessions)
      .set({ codeContent: params.code, language: params.language })
      .where(eq(sessions.id, params.sessionId));

    const [created] = await db
      .insert(codeSnapshots)
      .values({
        sessionId: params.sessionId,
        savedById: params.savedById,
        language: params.language,
        code: params.code,
      })
      .returning();

    return {
      id: created.id,
      sessionId: created.sessionId,
      language: created.language,
      code: created.code,
      savedByName: params.savedByName,
      createdAt: created.createdAt.toISOString(),
    };
  } catch (error) {
    console.error('Database createCodeSnapshot failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function insertChatMessage(params: {
  sessionId: string;
  senderId: number | null;
  senderName: string;
  senderRole: UserRole | 'system';
  content: string;
  isSystem: boolean;
}): Promise<ChatMessage> {
  try {
    const [created] = await db
      .insert(messages)
      .values({
        sessionId: params.sessionId,
        senderId: params.senderId,
        senderName: params.senderName,
        senderRole: params.senderRole,
        content: params.content,
        isSystem: params.isSystem,
      })
      .returning();

    return {
      id: created.id,
      sessionId: created.sessionId,
      senderId: created.senderId,
      senderName: created.senderName,
      senderRole: created.senderRole as UserRole | 'system',
      content: created.content,
      isSystem: created.isSystem,
      createdAt: created.createdAt.toISOString(),
    };
  } catch (error) {
    console.error('Database insertChatMessage failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}