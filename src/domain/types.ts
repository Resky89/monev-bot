export type AttendanceMode =
  | "COMMIT_ONLY"
  | "COMMIT_PLUS_EXTRA"
  | "MANUAL_ONLY"
  | "ON_LEAVE";

export type MonevAttendanceStatus = "PRESENT" | "ON_LEAVE" | "ABSENT" | "DAYOFF";

export type MonevDailyLogState =
  | "SUBMITTED"
  | "APPROVED"
  | "NEEDS_REVISION"
  | "REVISION_SUBMITTED"
  | "REJECTED"
  | "DRAFT";

export interface TrackedRepo {
  id: string;
  owner: string;
  name: string;
  fullName: string;
  alias: string;
  isActive: boolean;
  createdAt: string;
}

export interface CommitItem {
  sha: string;
  shortSha: string;
  message: string;
  committedAtIso: string;
  committedAtWib: string;
  branches: string[];
  changedAreas: string[];
}

export interface RepoDailyCommitGroup {
  repoFullName: string;
  repoAlias: string;
  branchesTouched: string[];
  commits: CommitItem[];
  error?: string;
}

export interface AntigravityActivityItem {
  timeIso: string;
  timeWib: string;
  userSummary: string;
  assistantSummary: string;
}

export interface AntigravityDailyNote {
  id: string;
  date: string;
  conversationId: string;
  projectTag: string;
  title: string;
  activities: AntigravityActivityItem[];
  turnCount: number;
  isExcluded: boolean;
  lastMessageAt: string;
  syncedAt: string;
}

export interface GeneratedLogbookDraft {
  activity_log: string;
  lesson_learned: string;
  obstacles: string;
}

export interface LeaveDraft {
  leave_reason: string;
}

export interface MonevHomeStatus {
  date: string;
  active_internship: boolean;
  is_holiday: boolean;
  is_scheduled_off_day: boolean;
  has_attendance: boolean;
  holiday?: {
    name: string;
  };
}

export interface MonevParticipantProfile {
  id: string;
  name: string;
  email: string;
  job_role?: string;
  off_days: string[];
  internship_company?: string;
  internship_location_latitude?: number;
  internship_location_longitude?: number;
  internship_location_province_code?: string;
  internship_start_date?: string;
  internship_end_date?: string;
}

export interface MonevDailyLogRecord {
  id: number;
  date: string;
  activity_log: string;
  lesson_learned: string;
  obstacles: string;
  state: MonevDailyLogState;
  reviewer_notes?: string;
}

export interface MonevAttendanceRecord {
  id: number;
  date: string;
  status: MonevAttendanceStatus;
  approval_status: "SUBMITTED" | "APPROVED" | "REJECTED";
  leave_reason?: string;
  reviewer_notes?: string;
}

export interface MonevSurveyItem {
  id: string;
  type: string;
  blocks_attendance: boolean;
  state: string;
}

export interface MonevSessionRecord {
  id: string;
  participantId: string | null;
  participantName: string | null;
  companyName: string | null;
  offDays: string[];
  defaultLatitude: number | null;
  defaultLongitude: number | null;
  accessToken: string | null;
  refreshToken: string | null;
  cookieJar: Record<string, string>;
  oauthStateCookie: string | null;
  credentials: { username: string; password: string } | null;
  frontendBuildId: string | null;
  accessTokenUpdatedAt: string | null;
  refreshTokenExpiresAt: string | null;
  sessionStatus: "ACTIVE" | "EXPIRED" | "MISSING";
}
