import type { GeneratedLogbookDraft, LeaveDraft } from "./types";

export const MONEV_MIN_CHARS = 100;
export const MONEV_MAX_CHARS = 5000;
export const BOT_TARGET_MIN_CHARS = 105;

export interface LogbookValidationResult {
  valid: boolean;
  errors: string[];
  lengths: {
    activity_log: number;
    lesson_learned: number;
    obstacles: number;
  };
}

export function validatePresentLogbookDraft(
  draft: GeneratedLogbookDraft,
  minChars = MONEV_MIN_CHARS,
): LogbookValidationResult {
  const errors: string[] = [];
  const lengths = {
    activity_log: draft.activity_log.length,
    lesson_learned: draft.lesson_learned.length,
    obstacles: draft.obstacles.length,
  };

  if (lengths.activity_log < minChars) {
    errors.push(
      `Uraian aktivitas terlalu pendek (${lengths.activity_log}/${minChars} karakter).`,
    );
  }
  if (lengths.activity_log > MONEV_MAX_CHARS) {
    errors.push(
      `Uraian aktivitas melebihi batas maksimal (${lengths.activity_log}/${MONEV_MAX_CHARS} karakter).`,
    );
  }

  if (lengths.lesson_learned < minChars) {
    errors.push(
      `Pembelajaran yang diperoleh terlalu pendek (${lengths.lesson_learned}/${minChars} karakter).`,
    );
  }
  if (lengths.lesson_learned > MONEV_MAX_CHARS) {
    errors.push(
      `Pembelajaran yang diperoleh melebihi batas maksimal (${lengths.lesson_learned}/${MONEV_MAX_CHARS} karakter).`,
    );
  }

  if (lengths.obstacles < minChars) {
    errors.push(
      `Kendala yang dialami terlalu pendek (${lengths.obstacles}/${minChars} karakter).`,
    );
  }
  if (lengths.obstacles > MONEV_MAX_CHARS) {
    errors.push(
      `Kendala yang dialami melebihi batas maksimal (${lengths.obstacles}/${MONEV_MAX_CHARS} karakter).`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    lengths,
  };
}

export function validateLeaveDraft(
  draft: LeaveDraft,
  minChars = MONEV_MIN_CHARS,
): { valid: boolean; error?: string; length: number } {
  const length = draft.leave_reason.length;
  if (length < minChars) {
    return {
      valid: false,
      error: `Alasan tidak hadir minimal ${minChars} karakter (saat ini ${length}).`,
      length,
    };
  }
  if (length > MONEV_MAX_CHARS) {
    return {
      valid: false,
      error: `Alasan tidak hadir maksimal ${MONEV_MAX_CHARS} karakter (saat ini ${length}).`,
      length,
    };
  }
  return { valid: true, length };
}
