import { useEffect, useState } from 'react';
import axios from 'axios';
import { useNavigate } from 'react-router-dom';
import { ClipboardCheck } from 'lucide-react';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/Card';
import { api } from '@/lib/api';
import { InstitutionClass } from '@/lib/institutionalTypes';

export function TeacherAttendancePage() {
  const navigate = useNavigate();
  const [classes, setClasses] = useState<InstitutionClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.get<{ classes: InstitutionClass[] }>('/classes')
      .then(({ data }) => {
        if (active) setClasses(data.classes);
      })
      .catch((loadError) => {
        if (!active) return;
        setError(
          axios.isAxiosError<{ message?: string }>(loadError)
            ? loadError.response?.data?.message || 'Unable to load classes.'
            : 'Unable to load classes.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Attendance</h1>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {loading ? (
        <p className="py-8 text-sm text-muted-foreground">Loading classes…</p>
      ) : classes.length === 0 ? (
        <p className="text-sm text-muted-foreground">No classes have been created yet.</p>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {classes.map((classRecord) => (
            <Card key={classRecord.id}>
              <button
                type="button"
                onClick={() => navigate(`/attendance/classes/${classRecord.id}`)}
                className="w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <ClipboardCheck className="h-5 w-5 text-primary" />
                    {classRecord.kind === 'EVENT'
                      ? classRecord.eventName || 'Event'
                      : `${classRecord.branch} · Semester ${classRecord.semester} · Section ${classRecord.section}`}
                  </CardTitle>
                  <CardDescription className="mt-1">
                    {classRecord.collegeName} · {classRecord.academicYear}
                  </CardDescription>
                  <CardDescription className="mt-1">
                    {classRecord.totalStudents}{' '}
                    {classRecord.kind === 'EVENT'
                      ? (classRecord.totalStudents === 1 ? 'participant' : 'participants')
                      : (classRecord.totalStudents === 1 ? 'student' : 'students')}
                  </CardDescription>
                </CardHeader>
              </button>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}