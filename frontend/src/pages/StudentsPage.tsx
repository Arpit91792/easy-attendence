import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { Eye, Plus, RefreshCw, ShieldOff, Trash2, UserRoundCheck } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { api } from '@/lib/api';

type DeviceStatus = 'Not Registered' | 'Permanently Registered' | 'Reset Required';

interface StudentRecord {
  id: string;
  enrollmentNo: string;
  name: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
  email?: string;
  mobileNumber?: string;
  isActive: boolean;
  portalAccessEnabled: boolean;
  sessionStatus: 'Active' | 'Expired' | 'Inactive';
  createdAt?: string;
  deviceStatus: DeviceStatus;
}

interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface StudentForm {
  enrollmentNo: string;
  name: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
  email: string;
  mobileNumber: string;
}

const initialForm: StudentForm = {
  enrollmentNo: '',
  name: '',
  branch: '',
  semester: '',
  section: '',
  academicYear: '',
  email: '',
  mobileNumber: '',
};

const emptyPagination: Pagination = {
  page: 1,
  pageSize: 10,
  total: 0,
  totalPages: 0,
};

export function StudentsPage() {
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [pagination, setPagination] = useState(emptyPagination);
  const [page, setPage] = useState(1);
  const [filterInputs, setFilterInputs] = useState({
    enrollmentNo: '',
    name: '',
    branch: '',
    semester: '',
    section: '',
  });
  const [filters, setFilters] = useState(filterInputs);
  const [loading, setLoading] = useState(true);
  const [showRegistrationForm, setShowRegistrationForm] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [saving, setSaving] = useState(false);
  const [busyStudentId, setBusyStudentId] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<StudentRecord | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);

  const loadStudents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await api.get<{
        students: StudentRecord[];
        pagination: Pagination;
      }>('/students', {
        params: {
          ...Object.fromEntries(
            Object.entries(filters).filter(([, value]) => value.trim().length > 0)
          ),
          page,
          pageSize: pagination.pageSize,
        },
      });
      setStudents(response.data.students);
      setPagination(response.data.pagination);
      setSelectedStudent((current) =>
        current
          ? response.data.students.find((student) => student.id === current.id) || null
          : null
      );
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to load student registrations.'
          : 'Unable to load student registrations.'
      );
    } finally {
      setLoading(false);
    }
  }, [filters, page, pagination.pageSize, refreshVersion]);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilters(filterInputs);
    setPage(1);
  };

  const addStudent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setSaving(true);
    try {
      await api.post('/students', {
        ...form,
        enrollmentNo: form.enrollmentNo.trim().toUpperCase(),
        email: form.email.trim() || undefined,
        mobileNumber: form.mobileNumber.trim() || undefined,
      });
      setForm(initialForm);
      setShowRegistrationForm(false);
      setPage(1);
      setFilters({
        enrollmentNo: '',
        name: '',
        branch: '',
        semester: '',
        section: '',
      });
      setFilterInputs({
        enrollmentNo: '',
        name: '',
        branch: '',
        semester: '',
        section: '',
      });
      setNotice('Student registration created successfully.');
      setRefreshVersion((version) => version + 1);
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to register this student.'
          : 'Unable to register this student.'
      );
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (student: StudentRecord) => {
    setError('');
    setNotice('');
    setBusyStudentId(student.id);
    try {
      await api.patch(`/students/${student.id}/status`, { isActive: !student.isActive });
      setNotice(`Student account ${student.isActive ? 'deactivated' : 'reactivated'}.`);
      setRefreshVersion((version) => version + 1);
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to update the student account.'
          : 'Unable to update the student account.'
      );
    } finally {
      setBusyStudentId('');
    }
  };

  const revokeSession = async (student: StudentRecord) => {
    setError('');
    setNotice('');
    setBusyStudentId(student.id);
    try {
      await api.post(`/students/${student.id}/revoke-session`);
      setNotice('Active student device session revoked.');
      setRefreshVersion((version) => version + 1);
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to revoke the student session.'
          : 'Unable to revoke the student session.'
      );
    } finally {
      setBusyStudentId('');
    }
  };

  const resetDevice = async (student: StudentRecord) => {
    if (!window.confirm(
      'Reset this student’s permanent device registration? The current device will lose access and the student must register again.'
    )) return;
    setError('');
    setNotice('');
    setBusyStudentId(student.id);
    try {
      await api.post(`/students/${student.id}/reset-device`);
      setNotice('Permanent device registration reset. The student can now register on a new device.');
      setRefreshVersion((version) => version + 1);
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to reset the student device registration.'
          : 'Unable to reset the student device registration.'
      );
    } finally {
      setBusyStudentId('');
    }
  };

  const updatePortalAccess = async (student: StudentRecord) => {
    setError('');
    setNotice('');
    setBusyStudentId(student.id);
    try {
      await api.patch(`/students/${student.id}/portal-access`, {
        enabled: !student.portalAccessEnabled,
      });
      setNotice(`Student portal access ${student.portalAccessEnabled ? 'disabled' : 'enabled'}.`);
      setRefreshVersion((version) => version + 1);
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to update student portal access.'
          : 'Unable to update student portal access.'
      );
    } finally {
      setBusyStudentId('');
    }
  };

  const deleteRegistration = async (student: StudentRecord) => {
    if (!window.confirm('Are you sure you want to delete this student registration?')) return;
    setError('');
    setNotice('');
    setBusyStudentId(student.id);
    try {
      await api.delete(`/students/${student.id}`);
      setNotice('Student registration deactivated. Historical attendance records were preserved.');
      setRefreshVersion((version) => version + 1);
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to deactivate this registration.'
          : 'Unable to deactivate this registration.'
      );
    } finally {
      setBusyStudentId('');
    }
  };

  const handleRefresh = () => setRefreshVersion((version) => version + 1);
  const setField = (field: keyof StudentForm, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Register Students</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage student portal registrations, accounts, and active devices.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleRefresh} disabled={loading}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Button onClick={() => { setError(''); setShowRegistrationForm(true); }}>
            <Plus className="h-4 w-4" />
            Add Student
          </Button>
        </div>
      </div>

      {(error || notice) && (
        <p
          role={error ? 'alert' : 'status'}
          className={`rounded-lg px-4 py-3 text-sm ${error ? 'bg-destructive/10 text-destructive' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}`}
        >
          {error || notice}
        </p>
      )}

      {showRegistrationForm && (
        <Card>
          <CardHeader>
            <CardTitle>Add student registration</CardTitle>
            <CardDescription>
              Existing students from class rosters appear here automatically. New
              registrations reuse the same Student records.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={addStudent} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <FormField label="Enrollment Number">
                  <Input
                    value={form.enrollmentNo}
                    onChange={(event) => setField('enrollmentNo', event.target.value)}
                    maxLength={120}
                    autoCapitalize="characters"
                    required
                  />
                </FormField>
                <FormField label="Student Name">
                  <Input
                    value={form.name}
                    onChange={(event) => setField('name', event.target.value)}
                    minLength={2}
                    maxLength={120}
                    required
                  />
                </FormField>
                <FormField label="Branch">
                  <Input
                    value={form.branch}
                    onChange={(event) => setField('branch', event.target.value)}
                    maxLength={120}
                    required
                  />
                </FormField>
                <FormField label="Semester">
                  <Input
                    value={form.semester}
                    onChange={(event) => setField('semester', event.target.value)}
                    maxLength={40}
                    required
                  />
                </FormField>
                <FormField label="Section">
                  <Input
                    value={form.section}
                    onChange={(event) => setField('section', event.target.value)}
                    maxLength={40}
                    required
                  />
                </FormField>
                <FormField label="Academic Year">
                  <Input
                    value={form.academicYear}
                    onChange={(event) => setField('academicYear', event.target.value)}
                    placeholder="e.g. 2026-2027"
                    maxLength={20}
                    required
                  />
                </FormField>
                <FormField label="Email (optional)">
                  <Input
                    type="email"
                    value={form.email}
                    onChange={(event) => setField('email', event.target.value)}
                    maxLength={254}
                  />
                </FormField>
                <FormField label="Mobile Number (optional)">
                  <Input
                    type="tel"
                    value={form.mobileNumber}
                    onChange={(event) => setField('mobileNumber', event.target.value)}
                    maxLength={30}
                  />
                </FormField>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Register Student'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => { setShowRegistrationForm(false); setForm(initialForm); }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Student registrations</CardTitle>
          <CardDescription>
            {pagination.total} registration{pagination.total === 1 ? '' : 's'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={applyFilters} className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Input
              aria-label="Search enrollment number"
              placeholder="Enrollment number"
              value={filterInputs.enrollmentNo}
              onChange={(event) => setFilterInputs({ ...filterInputs, enrollmentNo: event.target.value })}
            />
            <Input
              aria-label="Search student name"
              placeholder="Student name"
              value={filterInputs.name}
              onChange={(event) => setFilterInputs({ ...filterInputs, name: event.target.value })}
            />
            <Input
              aria-label="Filter by branch"
              placeholder="Branch"
              value={filterInputs.branch}
              onChange={(event) => setFilterInputs({ ...filterInputs, branch: event.target.value })}
            />
            <Input
              aria-label="Filter by semester"
              placeholder="Semester"
              value={filterInputs.semester}
              onChange={(event) => setFilterInputs({ ...filterInputs, semester: event.target.value })}
            />
            <div className="flex gap-2">
              <Input
                aria-label="Filter by section"
                placeholder="Section"
                value={filterInputs.section}
                onChange={(event) => setFilterInputs({ ...filterInputs, section: event.target.value })}
              />
              <Button type="submit">Search</Button>
            </div>
          </form>

          {loading ? (
            <p className="py-12 text-center text-sm text-muted-foreground">Loading students…</p>
          ) : students.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground">
              No students match these filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Enrollment Number</th>
                    <th className="px-3 py-2 font-medium">Student Name</th>
                    <th className="px-3 py-2 font-medium">Branch</th>
                    <th className="px-3 py-2 font-medium">Semester</th>
                    <th className="px-3 py-2 font-medium">Section</th>
                    <th className="px-3 py-2 font-medium">Registration Date</th>
                    <th className="px-3 py-2 font-medium">Device Status</th>
                    <th className="px-3 py-2 font-medium">Account Status</th>
                    <th className="px-3 py-2 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((student) => (
                    <tr key={student.id} className="border-b border-border last:border-0">
                      <td className="px-3 py-3 font-medium">{student.enrollmentNo}</td>
                      <td className="px-3 py-3">{student.name}</td>
                      <td className="px-3 py-3">{student.branch}</td>
                      <td className="px-3 py-3">{student.semester}</td>
                      <td className="px-3 py-3">{student.section}</td>
                      <td className="px-3 py-3 text-muted-foreground">
                        {student.createdAt ? new Date(student.createdAt).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-3 py-3">
                        <Badge variant={student.deviceStatus === 'Permanently Registered' ? 'success' : student.deviceStatus === 'Reset Required' ? 'warning' : 'secondary'}>
                          {student.deviceStatus}
                        </Badge>
                      </td>
                      <td className="px-3 py-3">
                        <Badge variant={student.isActive ? 'success' : 'warning'}>
                          {student.isActive ? 'Active' : 'Disabled'}
                        </Badge>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`View ${student.name}`}
                            title="View details"
                            onClick={() => setSelectedStudent(student)}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          {student.sessionStatus === 'Active' && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busyStudentId === student.id}
                              onClick={() => void revokeSession(student)}
                            >
                              <ShieldOff className="h-3.5 w-3.5" />
                              Revoke
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyStudentId === student.id}
                            onClick={() => void resetDevice(student)}
                          >
                            Reset Device
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyStudentId === student.id || !student.isActive}
                            onClick={() => void updatePortalAccess(student)}
                          >
                            {student.portalAccessEnabled ? 'Disable Portal' : 'Enable Portal'}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyStudentId === student.id}
                            onClick={() => void updateStatus(student)}
                          >
                            <UserRoundCheck className="h-3.5 w-3.5" />
                            {student.isActive ? 'Deactivate' : 'Reactivate'}
                          </Button>
                          {student.isActive && (
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busyStudentId === student.id}
                              onClick={() => void deleteRegistration(student)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              Page {pagination.page} of {Math.max(pagination.totalPages, 1)}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((current) => current - 1)}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pagination.totalPages || loading}
                onClick={() => setPage((current) => current + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {selectedStudent && (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle>{selectedStudent.name}</CardTitle>
              <CardDescription>Student registration details</CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={() => setSelectedStudent(null)}>
              Close
            </Button>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <p><strong>Enrollment:</strong> {selectedStudent.enrollmentNo}</p>
            <p><strong>Branch:</strong> {selectedStudent.branch}</p>
            <p><strong>Semester:</strong> {selectedStudent.semester}</p>
            <p><strong>Section:</strong> {selectedStudent.section}</p>
            <p><strong>Academic year:</strong> {selectedStudent.academicYear}</p>
            <p><strong>Email:</strong> {selectedStudent.email || '—'}</p>
            <p><strong>Mobile:</strong> {selectedStudent.mobileNumber || '—'}</p>
            <p><strong>Device binding:</strong> {selectedStudent.deviceStatus}</p>
            <p><strong>Login session:</strong> {selectedStudent.sessionStatus}</p>
            <p><strong>Account:</strong> {selectedStudent.isActive ? 'Active' : 'Disabled'}</p>
            <p><strong>Student portal:</strong> {selectedStudent.portalAccessEnabled ? 'Enabled' : 'Disabled'}</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function FormField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="space-y-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}
