import { z } from 'zod';

export interface ClassStudent {
  id: string;
  name: string;
  enrollmentNo: string;
}

export interface ClassRecord {
  id: string;
  branch: string;
  section: string;
  students: ClassStudent[];
  createdAt: string;
}

const STORAGE_KEY = 'smartattend_classes_v1';
const classStudentSchema = z.object({
  id: z.string(),
  name: z.string(),
  enrollmentNo: z.string(),
});
const classesSchema = z.array(
  z.object({
    id: z.string(),
    branch: z.string(),
    section: z.string(),
    students: z.array(classStudentSchema),
    createdAt: z.string(),
  })
);

export function readLocalClasses(): ClassRecord[] {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];

  const parsed = classesSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error('Saved class data is invalid. Clear this browser’s SmartAttend class data to continue.');
  }
  return parsed.data;
}

export function writeLocalClasses(classes: ClassRecord[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(classes));
}
