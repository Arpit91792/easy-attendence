export interface InstitutionStudent {
  id: string;
  rollNumber: string;
  enrollmentNo: string;
  name: string;
}

export interface InstitutionTeacher {
  id: string;
  name: string;
  email: string;
  isActive?: boolean;
}

export interface InstitutionSubject {
  id: string;
  code: string;
  name: string;
  type: 'THEORY' | 'PRACTICAL';
  branch: string;
  semester: string;
  academicYear: string;
  weeklyLectures: number;
}

export interface InstitutionClass {
  id: string;
  kind?: 'CLASS' | 'EVENT';
  collegeName: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
  eventName?: string;
  eventDescription?: string;
  eventDate?: string;
  venue?: string;
  participantIdentifierLabel?: string;
  teachers: InstitutionTeacher[];
  subjects: InstitutionSubject[];
  totalStudents: number;
  students?: InstitutionStudent[];
  isActive: boolean;
  createdAt: string;
  geofencing?: {
    enabled: boolean;
    shape?: 'CIRCLE' | 'POLYGON';
    latitude?: number;
    longitude?: number;
    points?: Array<{ latitude: number; longitude: number }>;
    radius: number;
  };
}
