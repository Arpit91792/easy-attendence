import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import {
  ArrowRight,
  ClipboardList,
  Download,
  Eye,
  LoaderCircle,
  Pencil,
  Trash2,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { api } from '@/lib/api';

type AttendanceStatus = 'PRESENT' | 'ABSENT';

interface AttendanceHistoryItem {
  sessionId: string;
  branch: string;
  semester: string;
  section: string;
  subjectName: string;
  lectureNumber: number;
  startedAt: string;
  endedAt?: string;
  totalStudents: number;
  present: number;
  absent: number;
  attendancePercentage: number;
}

interface AttendanceReport {
  session: {
    sessionId: string;
    branch: string;
    semester: string;
    section: string;
    subjectName: string;
    lectureNumber: number;
    startedAt: string;
    endedAt?: string;
    status: string;
  };
  students: Array<{
    id: string;
    enrollmentNo: string;
    name: string;
    status: AttendanceStatus | 'PENDING';
    markedAt?: string;
  }>;
  totals: {
    totalStudents: number;
    present: number;
    absent: number;
    attendancePercentage: number;
  };
}

const roleLabels = {
  TEACHER: 'Teacher',
  SUPER_ADMIN: 'Super Admin',
} as const;

function getErrorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || fallback
    : fallback;
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString();
}

export function RoleLandingPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const role = user?.role ?? 'TEACHER';
  const [sessions, setSessions] = useState<AttendanceHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [report, setReport] = useState<AttendanceReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [updatingStudentId, setUpdatingStudentId] = useState('');
  const [deletingSessionId, setDeletingSessionId] = useState('');
  const reportRequestId = useRef(0);

  const loadHistory = useCallback(async () => {
    try {
      const response = await api.get<{ sessions: AttendanceHistoryItem[] }>('/attendance/teacher/history');
      setSessions(response.data.sessions);
    } catch (loadError) {
      setError(getErrorMessage(loadError, 'Unable to load completed attendance sessions.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const openReport = async (sessionId: string) => {
    const requestId = ++reportRequestId.current;
    setSelectedSessionId(sessionId);
    setEditing(false);
    setReport(null);
    setReportLoading(true);
    setError('');
    try {
      const response = await api.get<AttendanceReport>(`/attendance/sessions/${sessionId}/teacher`);
      if (requestId === reportRequestId.current) setReport(response.data);
    } catch (loadError) {
      if (requestId === reportRequestId.current) {
        setError(getErrorMessage(loadError, 'Unable to load this attendance report.'));
        setSelectedSessionId('');
      }
    } finally {
      if (requestId === reportRequestId.current) setReportLoading(false);
    }
  };

  const toggleReport = (sessionId: string) => {
    if (selectedSessionId === sessionId) {
      reportRequestId.current += 1;
      setSelectedSessionId('');
      setReport(null);
      setEditing(false);
      setReportLoading(false);
      setError('');
      return;
    }
    void openReport(sessionId);
  };

  const updateAttendance = async (studentId: string, status: AttendanceStatus) => {
    if (!selectedSessionId) return;
    const sessionId = selectedSessionId;
    const requestId = reportRequestId.current;
    setUpdatingStudentId(studentId);
    setError('');
    try {
      const response = await api.patch<{ report: AttendanceReport }>(
        `/attendance/sessions/${sessionId}/attendance/${studentId}`,
        { status }
      );
      if (requestId === reportRequestId.current) setReport(response.data.report);
      setSessions((current) => current.map((item) => item.sessionId === sessionId
        ? {
            ...item,
            totalStudents: response.data.report.totals.totalStudents,
            present: response.data.report.totals.present,
            absent: response.data.report.totals.absent,
            attendancePercentage: response.data.report.totals.attendancePercentage,
          }
        : item));
    } catch (updateError) {
      if (requestId === reportRequestId.current) {
        setError(getErrorMessage(updateError, "Unable to update this student's attendance."));
      }
    } finally {
      setUpdatingStudentId('');
    }
  };

  const downloadReport = async (sessionId: string) => {
    setError('');
    try {
      const response = await api.get(`/attendance/sessions/${sessionId}/report/pdf`, {
        responseType: 'blob',
      });
      const objectUrl = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `attendance-${sessionId}.pdf`;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (downloadError) {
      setError(getErrorMessage(downloadError, 'Unable to download the PDF attendance report.'));
    }
  };

  const deleteSession = async (sessionId: string) => {
    const confirmed = window.confirm(
      'Delete this completed session and all of its student attendance records? This cannot be undone.'
    );
    if (!confirmed) return;
    setDeletingSessionId(sessionId);
    setError('');
    try {
      await api.delete(`/attendance/sessions/${sessionId}`);
      setSessions((current) => current.filter((item) => item.sessionId !== sessionId));
      if (selectedSessionId === sessionId) {
        reportRequestId.current += 1;
        setSelectedSessionId('');
        setReport(null);
        setEditing(false);
      }
    } catch (deleteError) {
      setError(getErrorMessage(deleteError, 'Unable to delete this attendance session.'));
    } finally {
      setDeletingSessionId('');
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight">Welcome, {user?.name}</h1>
            <Badge variant="secondary">{roleLabels[role]}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Your completed attendance sessions and reports.</p>
        </div>
        <Button variant="outline" onClick={() => navigate('/attendance')}>
          Go to classes <ArrowRight className="h-4 w-4" />
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardList className="h-5 w-5 text-primary" />
            Completed attendance
          </CardTitle>
          <CardDescription>
            View reports, update a student’s status, download a PDF, or delete a completed session.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
            <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <LoaderCircle className="h-4 w-4 animate-spin" /> Loading attendance sessions…
            </p>
          ) : sessions.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No completed attendance sessions yet.</p>
          ) : (
            sessions.map((session) => {
              const isSelected = selectedSessionId === session.sessionId;
              return (
                <div key={session.sessionId} className="rounded-lg border border-border">
                  <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0">
                      <h2 className="font-semibold">
                        {session.branch} · Semester {session.semester} · Section {session.section}
                      </h2>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {session.subjectName} · Lecture {session.lectureNumber} · {formatDateTime(session.startedAt)}
                      </p>
                      <p className="mt-1 text-sm">
                        {session.present} present · {session.absent} absent · {session.totalStudents} students
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" onClick={() => toggleReport(session.sessionId)}>
                        <Eye className="h-4 w-4" /> {isSelected ? 'Hide report' : 'View attendance'}
                      </Button>
                      {isSelected && report && (
                        <Button size="sm" variant={editing ? 'secondary' : 'outline'} onClick={() => setEditing((value) => !value)}>
                          <Pencil className="h-4 w-4" /> {editing ? 'Done editing' : 'Edit attendance'}
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => void downloadReport(session.sessionId)}>
                        <Download className="h-4 w-4" /> PDF
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={deletingSessionId === session.sessionId}
                        onClick={() => void deleteSession(session.sessionId)}
                      >
                        {deletingSessionId === session.sessionId
                          ? <LoaderCircle className="h-4 w-4 animate-spin" />
                          : <Trash2 className="h-4 w-4" />}
                        Delete
                      </Button>
                    </div>
                  </div>

                  {isSelected && (
                    <div className="border-t border-border p-4">
                      {reportLoading ? (
                        <p className="flex items-center gap-2 text-sm text-muted-foreground">
                          <LoaderCircle className="h-4 w-4 animate-spin" /> Loading report…
                        </p>
                      ) : report ? (
                        <>
                          <p className="mb-3 text-sm text-muted-foreground">
                            {report.totals.present} present · {report.totals.absent} absent · {report.totals.attendancePercentage}% attendance
                            {report.session.endedAt ? ` · Ended ${formatDateTime(report.session.endedAt)}` : ''}
                          </p>
                          <div className="overflow-x-auto">
                            <table className="w-full min-w-[560px] text-left text-sm">
                              <thead>
                                <tr className="border-b border-border text-muted-foreground">
                                  <th className="px-3 py-2 font-medium">Enrollment number</th>
                                  <th className="px-3 py-2 font-medium">Student name</th>
                                  <th className="px-3 py-2 font-medium">Status</th>
                                  <th className="px-3 py-2 font-medium">Marked time</th>
                                </tr>
                              </thead>
                              <tbody>
                                {report.students.map((student) => (
                                  <tr key={student.id} className="border-b border-border last:border-0">
                                    <td className="px-3 py-2">{student.enrollmentNo}</td>
                                    <td className="px-3 py-2">{student.name}</td>
                                    <td className="px-3 py-2">
                                      {editing ? (
                                        <select
                                          aria-label={`Attendance status for ${student.name}`}
                                          className="rounded-md border border-input bg-background px-2 py-1"
                                          value={student.status === 'PRESENT' ? 'PRESENT' : 'ABSENT'}
                                          disabled={updatingStudentId === student.id}
                                          onChange={(event) => void updateAttendance(
                                            student.id,
                                            event.target.value === 'PRESENT' ? 'PRESENT' : 'ABSENT'
                                          )}
                                        >
                                          <option value="PRESENT">Present</option>
                                          <option value="ABSENT">Absent</option>
                                        </select>
                                      ) : (
                                        <Badge variant={student.status === 'PRESENT' ? 'default' : 'secondary'}>
                                          {student.status === 'PENDING' ? 'Absent' : student.status}
                                        </Badge>
                                      )}
                                    </td>
                                    <td className="px-3 py-2 text-muted-foreground">
                                      {student.markedAt ? new Date(student.markedAt).toLocaleTimeString() : '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
