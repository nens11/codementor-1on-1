import { relations } from 'drizzle-orm';
import { boolean, integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  passwordHash: text('password_hash'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const profiles = pgTable('profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  displayName: text('display_name').notNull(),
  role: text('role').notNull(), // 'mentor' | 'student'
  avatarUrl: text('avatar_url'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  language: text('language').notNull().default('javascript'),
  status: text('status').notNull().default('scheduled'),
  durationMinutes: integer('duration_minutes').notNull().default(45),

  mentorId: integer('mentor_id')
    .references(() => users.id)
    .notNull(),

  studentId: integer('student_id').references(() => users.id),

  codeContent: text('code_content')
    .notNull()
    .default('// 1-on-1 Mentorship Session\n// Start coding together...\n'),

  // Mentor-selected meeting date and time
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),

  startedAt: timestamp('started_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const messages = pgTable('messages', {
  id: serial('id').primaryKey(),
  sessionId: text('session_id')
    .references(() => sessions.id, { onDelete: 'cascade' })
    .notNull(),
  senderId: integer('sender_id').references(() => users.id),
  senderName: text('sender_name').notNull(),
  senderRole: text('sender_role').notNull(),
  content: text('content').notNull(),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const codeSnapshots = pgTable('code_snapshots', {
  id: serial('id').primaryKey(),
  sessionId: text('session_id')
    .references(() => sessions.id, { onDelete: 'cascade' })
    .notNull(),
  savedById: integer('saved_by_id').references(() => users.id),
  language: text('language').notNull(),
  code: text('code').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(profiles, {
    fields: [users.id],
    references: [profiles.userId],
  }),
  mentoredSessions: many(sessions, { relationName: 'mentorSessions' }),
  studentSessions: many(sessions, { relationName: 'studentSessions' }),
  messages: many(messages),
  snapshots: many(codeSnapshots),
}));

export const profilesRelations = relations(profiles, ({ one }) => ({
  user: one(users, {
    fields: [profiles.userId],
    references: [users.id],
  }),
}));

export const sessionsRelations = relations(sessions, ({ one, many }) => ({
  mentor: one(users, {
    fields: [sessions.mentorId],
    references: [users.id],
    relationName: 'mentorSessions',
  }),
  student: one(users, {
    fields: [sessions.studentId],
    references: [users.id],
    relationName: 'studentSessions',
  }),
  messages: many(messages),
  snapshots: many(codeSnapshots),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  session: one(sessions, {
    fields: [messages.sessionId],
    references: [sessions.id],
  }),
  sender: one(users, {
    fields: [messages.senderId],
    references: [users.id],
  }),
}));

export const codeSnapshotsRelations = relations(codeSnapshots, ({ one }) => ({
  session: one(sessions, {
    fields: [codeSnapshots.sessionId],
    references: [sessions.id],
  }),
  savedBy: one(users, {
    fields: [codeSnapshots.savedById],
    references: [users.id],
  }),
}));