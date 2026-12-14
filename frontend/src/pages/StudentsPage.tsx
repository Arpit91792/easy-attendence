import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Eye, LoaderCircle, RefreshCw, Search, Trash2, UsersRound, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { api } from '@/lib/api';

interface AdminStudent {
  id: string;
  name: string;
  enrollmentNo: string;
  branch: string;
  semester: string;
  section: string;
  collegeName: string;
  deviceId?: string;
  registrationDate?: string;
  lastLoginAt?: string;
  deviceStatus: 'Registered' | 'Registration Revoked' | 'Not Registered';
  accountStatus: 'Active' | 'Deactivated';
}

function getErrorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || fallback
    : fallback;
}

function formatDateTime(value?: string) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function statusVariant(status: AdminStudent['deviceStatus']) {
  if (status === 'Registered') return 'success';
  if (status === 'Registration Revoked') return 'warning';
  return 'secondary';
}

export function StudentsPage() {
  const [students, setStudents] = useState<AdminStudent[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<AdminStudent | null>(null);
  const [studentToDelete, setStudentToDelete] = useState<AdminStudent | null>(null);
  const [deleting, setDeleting] = useState(false);
  const requestId = useRef(0);

  const loadStudents = useCallback(async () => {
    const currentRequestId = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const response = await api.get<{ students: AdminStudent[] }>('/student-portal/admin/students', {
        params: search.trim() ? { search: search.trim() } : {},
      });
      if (currentRequestId === requestId.current) setStudents(response.data.students);
    } catch (requestError) {
      if (currentRequestId === requestId.current) {
        setError(getErrorMessage(requestError, 'Unable to load enrolled students.'));
      }
    } finally {
      if (currentRequestId === requestId.current) setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  const viewDetails = async (student: AdminStudent) => {
    setError('');
    try {
      const response = await api.get<{ student: AdminStudent }>(
        `/student-portal/admin/students/${encodeURIComponent(student.id)}`
      );
      setSelectedStudent(response.data.student);
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to load student details.'));
    }
  };

  const deleteRegistration = async () => {
    if (!studentToDelete) return;
    setDeleting(true);
    setError('');
    setNotice('');
    try {
      await api.delete(
        `/student-portal/admin/students/${encodeURIComponent(studentToDelete.id)}/registration`,
        { data: { reason: 'Student portal registration deleted by administrator.' } }
      );
      setNotice(`Device registration revoked for ${studentToDelete.name}. Class enrollments and attendance history were preserved.`);
      setStudentToDelete(null);
      if (selectedStudent?.id === studentToDelete.id) setSelectedStudent(null);
      await loadStudents();
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to revoke this student device.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Students</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Students are sourced from existing active class enrollments. Deleting a portal registration revokes its device without removing academic history.
        </p>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <UsersRound className="h-5 w-5 text-primary" />
                Enrolled students
              </CardTitle>
              <CardDescription className="mt-1">{students.length} student records shown</CardDescription>
            </div>
            <Button variant="outline" onClick={() => void loadStudents()} disabled={loading}>
              {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="relative block sm:max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Search name, enrollment, branch or section"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}

          {loading ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin" /> Loading students…
            </p>
          ) : students.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No enrolled students match this search.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[1180px] text-left text-sm">
                <thead className="bg-muted/70 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-3">Student Name</th>
                    <th className="px-3 py-3">Enrollment No.</th>
                    <th className="px-3 py-3">Branch</th>
                    <th className="px-3 py-3">Semester</th>
                    <th className="px-3 py-3">Section</th>
                    <th className="px-3 py-3">Device ID</th>
                    <th className="px-3 py-3">Registration Date</th>
                    <th className="px-3 py-3">Last Login</th>
                    <th className="px-3 py-3">Device Status</th>
                    <th className="px-3 py-3">Account Status</th>
                    <th className="px-3 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {students.map((student) => (
                    <tr key={student.id} className="hover:bg-muted/30">
                      <td className="px-3 py-3 font-medium">{student.name}</td>
                      <td className="px-3 py-3">{student.enrollmentNo}</td>
                      <td className="px-3 py-3">{student.branch}</td>
                      <td className="px-3 py-3">{student.semester}</td>
                      <td className="px-3 py-3">{student.section}</td>
                      <td className="max-w-40 truncate px-3 py-3 font-mono text-xs" title={student.deviceId}>
                        {student.deviceId || '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">{formatDateTime(student.registrationDate)}</td>
                      <td className="whitespace-nowrap px-3 py-3">{formatDateTime(student.lastLoginAt)}</td>
                      <td className="px-3 py-3">
                        <Badge variant={statusVariant(student.deviceStatus)}>{student.deviceStatus}</Badge>
                      </td>
                      <td className="px-3 py-3">
                        <Badge variant={student.accountStatus === 'Active' ? 'success' : 'destructive'}>
                          {student.accountStatus}
                        </Badge>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`View ${student.name} details`}
                            onClick={() => void viewDetails(student)}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${student.name} portal registration`}
                            disabled={student.deviceStatus !== 'Registered'}
                            onClick={() => setStudentToDelete(student)}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {(studentToDelete || selectedStudent) && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !deleting) {
              setStudentToDelete(null);
              setSelectedStudent(null);
            }
          }}
        >
          {studentToDelete ? (
            <section role="alertdialog" aria-modal="true" aria-labelledby="delete-student-title" className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-2xl">
              <h2 id="delete-student-title" className="text-lg font-semibold">Delete Student Portal Registration?</h2>
              <p className="mt-3 text-sm text-muted-foreground">
                Are you sure you want to delete {studentToDelete.name}’s portal registration? This action will revoke the registered device and allow registration from another device. Class enrollments and attendance history will be preserved.
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <Button variant="outline" disabled={deleting} onClick={() => setStudentToDelete(null)}>
                  Cancel
                </Button>
                <Button variant="destructive" disabled={deleting} onClick={() => void deleteRegistration()}>
                  {deleting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  Delete Student
                </Button>
              </div>
            </section>
          ) : selectedStudent ? (
            <section role="dialog" aria-modal="true" aria-labelledby="student-details-title" className="w-full max-w-lg rounded-xl border border-border bg-card p-5 shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 id="student-details-title" className="text-lg font-semibold">Student Details</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{selectedStudent.name}</p>
                </div>
                <Button variant="ghost" size="icon" aria-label="Close student details" onClick={() => setSelectedStudent(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <dl className="mt-5 grid grid-cols-2 gap-4 text-sm">
                <div><dt className="text-xs text-muted-foreground">Enrollment Number</dt><dd className="mt-1 font-medium">{selectedStudent.enrollmentNo}</dd></div>
                <div><dt className="text-xs text-muted-foreground">College</dt><dd className="mt-1 font-medium">{selectedStudent.collegeName || '—'}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Branch</dt><dd className="mt-1 font-medium">{selectedStudent.branch}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Semester / Section</dt><dd className="mt-1 font-medium">{selectedStudent.semester} / {selectedStudent.section}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Device ID</dt><dd className="mt-1 break-all font-mono text-xs">{selectedStudent.deviceId || '—'}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Device Status</dt><dd className="mt-1 font-medium">{selectedStudent.deviceStatus}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Registration Date</dt><dd className="mt-1 font-medium">{formatDateTime(selectedStudent.registrationDate)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Last Login</dt><dd className="mt-1 font-medium">{formatDateTime(selectedStudent.lastLoginAt)}</dd></div>
              </dl>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
