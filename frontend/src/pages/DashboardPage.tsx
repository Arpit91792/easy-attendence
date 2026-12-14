import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import { Download, LoaderCircle, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/Card';
import { api } from '@/lib/api';
import { InstitutionClass } from '@/lib/institutionalTypes';
import { StudentPortalAdminCard } from '@/components/dashboard/StudentPortalAdminCard';

interface AttendanceSessionHistory {
  sessionId: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
  subjectName: string;
  teacherName: string;
  lectureNumber: number;
  startedAt: string;
  endedAt?: string;
  totalStudents: number;
  present: number;
  absent: number;
  attendancePercentage: number;
}

interface StudentAttendanceSummary {
  id: string;
  enrollmentNo: string;
  name: string;
  branch: string;
  semester: string;
  section: string;
  attendedSessions: number;
  totalSessions: number;
  attendancePercentage: number | null;
}

function getErrorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || fallback
    : fallback;
}

function uniqueSorted(values: string[]) {
  return [...new Set(values)].sort((left, right) =>
    left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' })
  );
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString();
}

export function DashboardPage() {
  const [sessions, setSessions] = useState<AttendanceSessionHistory[]>([]);
  const [classes, setClasses] = useState<InstitutionClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [downloadingSessionId, setDownloadingSessionId] = useState('');
  const [downloadingStudentSummary, setDownloadingStudentSummary] = useState(false);
  const [error, setError] = useState('');
  const [classError, setClassError] = useState('');
  const [studentSummary, setStudentSummary] = useState<StudentAttendanceSummary[]>([]);
  const [studentSummaryLoading, setStudentSummaryLoading] = useState(false);
  const [studentSummaryError, setStudentSummaryError] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [branchFilter, setBranchFilter] = useState('all');
  const [semesterFilter, setSemesterFilter] = useState('all');
  const [sectionFilter, setSectionFilter] = useState('all');

  const loadSessions = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await api.get<{ sessions: AttendanceSessionHistory[] }>(
        '/attendance/admin/history'
      );
      setSessions(response.data.sessions);
      setError('');
    } catch (loadError) {
      setError(getErrorMessage(loadError, 'Unable to load teacher attendance sessions.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadClasses = useCallback(async () => {
    try {
      const response = await api.get<{ classes: InstitutionClass[] }>('/classes');
      setClasses(response.data.classes);
      setClassError('');
    } catch (loadError) {
      setClassError(getErrorMessage(loadError, 'Unable to load class filters.'));
    }
  }, []);

  useEffect(() => {
    void loadSessions();
    void loadClasses();
  }, [loadClasses, loadSessions]);

  const branches = useMemo(
    () => uniqueSorted([
      ...classes.map((classRecord) => classRecord.branch),
      ...sessions.map((session) => session.branch),
    ]),
    [classes, sessions]
  );
  const semesters = useMemo(
    () => uniqueSorted([
      ...classes.map((classRecord) => classRecord.semester),
      ...sessions.map((session) => session.semester),
    ]),
    [classes, sessions]
  );
  const sections = useMemo(
    () => uniqueSorted([
      ...classes.map((classRecord) => classRecord.section),
      ...sessions.map((session) => session.section),
    ]),
    [classes, sessions]
  );
  const filteredSessions = useMemo(
    () => sessions.filter((session) =>
      (branchFilter === 'all' || session.branch === branchFilter) &&
      (semesterFilter === 'all' || session.semester === semesterFilter) &&
      (sectionFilter === 'all' || session.section === sectionFilter)
    ),
    [branchFilter, sectionFilter, semesterFilter, sessions]
  );
  const classSelectionReady = branchFilter !== 'all' && semesterFilter !== 'all';
  const filteredStudentSummary = useMemo(() => {
    const search = studentSearch.trim().toLocaleLowerCase();
    return studentSummary.filter((student) =>
      !search || student.enrollmentNo.toLocaleLowerCase().includes(search)
    );
  }, [studentSearch, studentSummary]);

  useEffect(() => {
    if (!classSelectionReady) {
      setStudentSummary([]);
      setStudentSummaryLoading(false);
      setStudentSummaryError('');
      return;
    }
    let active = true;
    setStudentSummaryLoading(true);
    setStudentSummaryError('');
    api.get<{
      students: StudentAttendanceSummary[];
    }>('/attendance/admin/student-summary', {
      params: {
        branch: branchFilter,
        semester: semesterFilter,
        ...(sectionFilter === 'all' ? {} : { section: sectionFilter }),
      },
    })
      .then(({ data }) => {
        if (active) setStudentSummary(data.students);
      })
      .catch((loadError) => {
        if (active) {
          setStudentSummaryError(
            getErrorMessage(loadError, 'Unable to load student attendance percentages.')
          );
        }
      })
      .finally(() => {
        if (active) setStudentSummaryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [branchFilter, classSelectionReady, sectionFilter, semesterFilter]);

  const downloadReport = async (sessionId: string) => {
    setError('');
    setDownloadingSessionId(sessionId);
    try {
      const response = await api.get(
        `/attendance/sessions/${encodeURIComponent(sessionId)}/report/pdf`,
        { responseType: 'blob' }
      );
      const objectUrl = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `attendance-${sessionId}.pdf`;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (downloadError) {
      setError(getErrorMessage(downloadError, 'Unable to download the attendance PDF.'));
    } finally {
      setDownloadingSessionId('');
    }
  };

  const downloadStudentSummary = async () => {
    if (!classSelectionReady) return;
    setStudentSummaryError('');
    setDownloadingStudentSummary(true);
    try {
      const response = await api.get('/attendance/admin/student-summary.xlsx', {
        params: {
          branch: branchFilter,
          semester: semesterFilter,
          ...(sectionFilter === 'all' ? {} : { section: sectionFilter }),
          ...(studentSearch.trim() ? { enrollmentNo: studentSearch.trim() } : {}),
        },
        responseType: 'blob',
      });
      const objectUrl = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = 'student-attendance.xlsx';
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (downloadError) {
      setStudentSummaryError(
        getErrorMessage(downloadError, 'Unable to download the student attendance Excel sheet.')
      );
    } finally {
      setDownloadingStudentSummary(false);
    }
  };

  const clearFilters = () => {
    setBranchFilter('all');
    setSemesterFilter('all');
    setSectionFilter('all');
    setStudentSearch('');
  };

  const filtersApplied =
    branchFilter !== 'all' || semesterFilter !== 'all' || sectionFilter !== 'all';

  const studentAttendanceSection = (
    <div className="space-y-4 border-b border-border pb-6">
      <div>
        <h2 className="font-semibold">Student attendance percentages</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Select a branch and semester to see each enrolled student’s attendance across completed sessions.
        </p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <label className="relative block w-full space-y-1.5 text-sm font-medium sm:max-w-md">
          Search by enrollment number
          <span className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              aria-label="Search by student enrollment number"
              className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 pl-9 text-sm"
              value={studentSearch}
              onChange={(event) => setStudentSearch(event.target.value)}
              placeholder="Enter enrollment number"
              disabled={!classSelectionReady}
            />
          </span>
        </label>
        <Button
          variant="outline"
          disabled={
            !classSelectionReady ||
            studentSummaryLoading ||
            filteredStudentSummary.length === 0 ||
            downloadingStudentSummary
          }
          onClick={() => void downloadStudentSummary()}
        >
          {downloadingStudentSummary
            ? <LoaderCircle className="h-4 w-4 animate-spin" />
            : <Download className="h-4 w-4" />}
          Download Excel
        </Button>
      </div>
      {!classSelectionReady ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          Choose a branch and semester above to see student attendance percentages.
        </p>
      ) : studentSummaryError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {studentSummaryError}
        </p>
      ) : studentSummaryLoading ? (
        <p className="flex h-32 items-center justify-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" /> Loading student attendance…
        </p>
      ) : filteredStudentSummary.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {studentSearch.trim()
            ? 'No student matches that enrollment number.'
            : 'No enrolled students found for this selection.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-3">Enrollment number</th>
                <th className="px-3 py-3">Student</th>
                <th className="px-3 py-3">Section</th>
                <th className="px-3 py-3">Present sessions</th>
                <th className="px-3 py-3">Attendance</th>
              </tr>
            </thead>
            <tbody>
              {filteredStudentSummary.map((student) => (
                <tr key={student.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-3">{student.enrollmentNo || '—'}</td>
                  <td className="px-3 py-3 font-medium">{student.name}</td>
                  <td className="px-3 py-3">{student.section || '—'}</td>
                  <td className="px-3 py-3">{student.attendedSessions}/{student.totalSessions}</td>
                  <td className="px-3 py-3">
                    <Badge variant={
                      student.attendancePercentage !== null && student.attendancePercentage >= 75
                        ? 'success'
                        : 'warning'
                    }>
                      {student.attendancePercentage === null
                        ? 'No sessions'
                        : `${student.attendancePercentage}%`}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
    <StudentPortalAdminCard />
    <Card>
      <CardHeader className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Teacher attendance sessions</CardTitle>
            <CardDescription className="mt-2">
              Completed sessions from all teachers. Filter by branch, semester, or section and download reports.
            </CardDescription>
          </div>
          <Button variant="outline" onClick={() => void loadSessions()} disabled={refreshing}>
            {refreshing
              ? <LoaderCircle className="h-4 w-4 animate-spin" />
              : <RefreshCw className="h-4 w-4" />}
            Refresh
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="space-y-1.5 text-sm font-medium">
            Branch
            <select
              className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
              value={branchFilter}
              onChange={(event) => {
                setBranchFilter(event.target.value);
                setSemesterFilter('all');
                setSectionFilter('all');
              }}
            >
              <option value="all">All branches</option>
              {branches.map((branch) => <option key={branch} value={branch}>{branch}</option>)}
            </select>
          </label>
          <label className="space-y-1.5 text-sm font-medium">
            Semester
            <select
              className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
              value={semesterFilter}
              onChange={(event) => {
                setSemesterFilter(event.target.value);
                setSectionFilter('all');
              }}
            >
              <option value="all">All semesters</option>
              {semesters.map((semester) => <option key={semester} value={semester}>{semester}</option>)}
            </select>
          </label>
          <label className="space-y-1.5 text-sm font-medium">
            Section
            <select
              className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
              value={sectionFilter}
              onChange={(event) => setSectionFilter(event.target.value)}
            >
              <option value="all">All sections</option>
              {sections.map((section) => <option key={section} value={section}>{section}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{filteredSessions.length} completed session{filteredSessions.length === 1 ? '' : 's'}</span>
          {filtersApplied && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>Clear filters</Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {(error || classError) && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error || classError}
          </p>
        )}
        {studentAttendanceSection}
        {loading ? (
          <p className="flex h-40 items-center justify-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="h-4 w-4 animate-spin" /> Loading teacher attendance…
          </p>
        ) : filteredSessions.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
            {filtersApplied
              ? 'No completed sessions match these filters.'
              : 'No completed teacher sessions yet.'}
          </p>
        ) : (
          filteredSessions.map((session) => (
            <div
              key={session.sessionId}
              className="flex flex-col gap-4 rounded-lg border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <h2 className="font-semibold">
                  {session.branch} · Semester {session.semester} · Section {session.section}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {session.subjectName} · Lecture {session.lectureNumber} · {session.academicYear}
                </p>
                <p className="text-sm text-muted-foreground">
                  Teacher: {session.teacherName} · {formatDateTime(session.startedAt)}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1 text-sm">
                  <Badge variant="success">{session.present} present</Badge>
                  <Badge variant="warning">{session.absent} absent</Badge>
                  <span className="text-muted-foreground">
                    {session.totalStudents} students · {session.attendancePercentage}% attendance
                  </span>
                </div>
              </div>
              <Button
                variant="outline"
                disabled={downloadingSessionId === session.sessionId}
                onClick={() => void downloadReport(session.sessionId)}
              >
                {downloadingSessionId === session.sessionId
                  ? <LoaderCircle className="h-4 w-4 animate-spin" />
                  : <Download className="h-4 w-4" />}
                Download PDF
              </Button>
            </div>
          ))
        )}
      </CardContent>
    </Card>
    </div>
  );
}
