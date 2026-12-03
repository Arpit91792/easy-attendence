export interface AttendanceConflictRecord {
  studentId: string | { toString(): string };
  status?: 'PRESENT' | 'ABSENT';
  markedAt?: Date;
}

export type AttendanceConflict =
  | {
      kind: 'STUDENT_ALREADY_MARKED';
      attendance: { status: 'PRESENT' | 'ABSENT'; markedAt?: Date };
    }
  | { kind: 'DEVICE_ALREADY_USED' };

export function classifyAttendanceConflict(
  existingStudentRecord: AttendanceConflictRecord | null,
  existingDeviceRecord: AttendanceConflictRecord | null,
  requestedStudentId: string
): AttendanceConflict | null {
  if (existingStudentRecord) {
    return {
      kind: 'STUDENT_ALREADY_MARKED',
      attendance: {
        status: existingStudentRecord.status || 'PRESENT',
        markedAt: existingStudentRecord.markedAt,
      },
    };
  }

  if (!existingDeviceRecord) return null;
  if (existingDeviceRecord.studentId.toString() !== requestedStudentId) {
    return { kind: 'DEVICE_ALREADY_USED' };
  }

  return {
    kind: 'STUDENT_ALREADY_MARKED',
    attendance: {
      status: existingDeviceRecord.status || 'PRESENT',
      markedAt: existingDeviceRecord.markedAt,
    },
  };
}
