export type UserRole = 'mentor' | 'student';

export type SessionStatus = 'scheduled' | 'active' | 'ended';

export type SupportedLanguage =
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'java'
  | 'cpp'
  | 'html'
  | 'css';

export const SUPPORTED_LANGUAGES: { value: SupportedLanguage; label: string; starter: string }[] = [
  {
    value: 'javascript',
    label: 'JavaScript',
    starter: `// 1-on-1 Mentorship Session — JavaScript\nfunction greet(name) {\n  return \`Hello, \${name}!\`;\n}\n\nconsole.log(greet('Mentor'));\n`,
  },
  {
    value: 'typescript',
    label: 'TypeScript',
    starter: `// 1-on-1 Mentorship Session — TypeScript\ninterface SessionNote {\n  topic: string;\n  completed: boolean;\n}\n\nconst note: SessionNote = {\n  topic: 'Collaborative Coding',\n  completed: false,\n};\n`,
  },
  {
    value: 'python',
    label: 'Python',
    starter: `# 1-on-1 Mentorship Session — Python\ndef two_sum(nums, target):\n    seen = {}\n    for i, num in enumerate(nums):\n        if target - num in seen:\n            return [seen[target - num], i]\n        seen[num] = i\n    return []\n`,
  },
  {
    value: 'java',
    label: 'Java',
    starter: `// 1-on-1 Mentorship Session — Java\npublic class Solution {\n    public static void main(String[] args) {\n        System.out.println("Ready for mentorship session");\n    }\n}\n`,
  },
  {
    value: 'cpp',
    label: 'C++',
    starter: `// 1-on-1 Mentorship Session — C++\n#include <iostream>\n\nint main() {\n    std::cout << "Ready for mentorship session" << std::endl;\n    return 0;\n}\n`,
  },
  {
    value: 'html',
    label: 'HTML',
    starter: `<!-- 1-on-1 Mentorship Session — HTML -->\n<section class="container">\n  <h1>Live Pair Coding</h1>\n</section>\n`,
  },
  {
    value: 'css',
    label: 'CSS',
    starter: `/* 1-on-1 Mentorship Session — CSS */\n.container {\n  display: grid;\n  gap: 1rem;\n}\n`,
  },
];

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole | null;
  avatarUrl: string | null;
}

export interface SessionSummary {
  id: string;
  title: string;
  language: SupportedLanguage;
  status: SessionStatus;
  durationMinutes: number;
  scheduledAt: string | null;
  mentorId: number;
  mentorName: string;
  mentorEmail: string;
  studentId: number | null;
  studentName: string | null;
  studentEmail: string | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export interface ChatMessage {
  id: number;
  sessionId: string;
  senderId: number | null;
  senderName: string;
  senderRole: UserRole | 'system';
  content: string;
  isSystem: boolean;
  createdAt: string;
}

export interface CodeSnapshot {
  id: number;
  sessionId: string;
  language: string;
  code: string;
  savedByName: string;
  createdAt: string;
}

export interface SessionDetail extends SessionSummary {
  codeContent: string;
  messages: ChatMessage[];
  snapshots: CodeSnapshot[];
}

export interface ParticipantPresence {
  userId: number;
  displayName: string;
  role: UserRole;
  color: string;
}