import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { Plus, RefreshCw, School, Trash2, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { api } from '@/lib/api';
import {
  InstitutionClass,
  InstitutionStudent,
} from '@/lib/institutionalTypes';

interface ClassDraft {
  collegeName: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
  students: Array<{
    enrollmentNo: string;
    name: string;
  }>;
}

interface StudentFormEntry {
  id: number;
  enrollmentNo: string;
  name: string;
}

function getErrorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(error)
    ? error.response?.data?.message || fallback
    : fallback;
}

export function DatabaseClassesPage() {
  const [classes, setClasses] = useState<InstitutionClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [branchFilter, setBranchFilter] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [expandedClassId, setExpandedClassId] = useState<string | null>(null);
  const [studentsByClass, setStudentsByClass] = useState<Record<string, InstitutionStudent[]>>({});
  const [loadingStudentsClassId, setLoadingStudentsClassId] = useState<string | null>(null);
  const [addingStudentClassId, setAddingStudentClassId] = useState<string | null>(null);
  const [newStudentName, setNewStudentName] = useState('');
  const [newEnrollmentNo, setNewEnrollmentNo] = useState('');
  const [savingStudentClassId, setSavingStudentClassId] = useState<string | null>(null);
  const [confirmClassId, setConfirmClassId] = useState<string | null>(null);
  const [confirmStudentId, setConfirmStudentId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const classResponse = await api.get<{ classes: InstitutionClass[] }>('/classes');
      setClasses(classResponse.data.classes);
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to load MongoDB class data.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const toggleStudents = async (classId: string) => {
    if (expandedClassId === classId) {
      setExpandedClassId(null);
      return;
    }

    setExpandedClassId(classId);
    if (studentsByClass[classId]) return;

    setError('');
    setLoadingStudentsClassId(classId);
    try {
      const response = await api.get<{ class: InstitutionClass }>(`/classes/${classId}`);
      setStudentsByClass((current) => ({
        ...current,
        [classId]: response.data.class.students || [],
      }));
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to load class students.'));
      setExpandedClassId((current) => current === classId ? null : current);
    } finally {
      setLoadingStudentsClassId((current) => current === classId ? null : current);
    }
  };

  const addStudent = async (classId: string) => {
    setError('');
    setNotice('');
    setSavingStudentClassId(classId);
    const studentName = newStudentName.trim().toUpperCase();
    const enrollmentNo = newEnrollmentNo.trim().toUpperCase();
    try {
      const response = await api.post<{ studentId: string }>(`/classes/${classId}/students`, {
        name: studentName,
        enrollmentNo,
      });
      setStudentsByClass((current) => ({
        ...current,
        [classId]: [
          ...(current[classId] || []),
          {
            id: response.data.studentId,
            name: studentName,
            enrollmentNo,
            rollNumber: enrollmentNo,
          },
        ],
      }));
      setAddingStudentClassId(null);
      setNewStudentName('');
      setNewEnrollmentNo('');
      await loadData();
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to add student.'));
    } finally {
      setSavingStudentClassId(null);
    }
  };

  const saveClass = async (draft: ClassDraft) => {
    setError('');
    setNotice('');
    setSaving(true);
    try {
      await api.post('/classes', draft);
      setCreateOpen(false);
      await loadData();
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to save class.'));
    } finally {
      setSaving(false);
    }
  };

  const deleteClass = async (classRecord: InstitutionClass) => {
    setError('');
    setNotice('');
    setBusyAction(`class:${classRecord.id}`);
    try {
      await api.delete(`/classes/${classRecord.id}`);
      setConfirmClassId(null);
      setNotice('Class archived. Attendance history is retained.');
      await loadData();
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to delete class.'));
    } finally {
      setBusyAction('');
    }
  };

  const deleteStudent = async (classId: string, student: InstitutionStudent) => {
    setError('');
    setNotice('');
    setBusyAction(`student-delete:${student.id}`);
    try {
      await api.delete(`/classes/${classId}/students/${student.id}`);
      setStudentsByClass((current) => ({
        ...current,
        [classId]: (current[classId] || []).filter((item) => item.id !== student.id),
      }));
      setConfirmStudentId(null);
      setNotice('Student removed from the class.');
      await loadData();
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to remove student.'));
    } finally {
      setBusyAction('');
    }
  };

  const totalStudents = useMemo(
    () => classes.reduce((total, classRecord) => total + classRecord.totalStudents, 0),
    [classes]
  );
  const branches = useMemo(
    () => Array.from(new Set(classes.map((classRecord) => classRecord.branch))).sort((a, b) => a.localeCompare(b)),
    [classes]
  );
  const semesters = useMemo(
    () => Array.from(new Set(
      classes
        .filter((classRecord) => !branchFilter || classRecord.branch === branchFilter)
        .map((classRecord) => classRecord.semester)
    )).sort((a, b) => a.localeCompare(b)),
    [branchFilter, classes]
  );
  const filteredClasses = useMemo(
    () => classes.filter((classRecord) =>
      (!branchFilter || classRecord.branch === branchFilter) &&
      (!semesterFilter || classRecord.semester === semesterFilter)
    ),
    [branchFilter, classes, semesterFilter]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Classes</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Classes, subjects, and students are stored in MongoDB Atlas and available to all teachers.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Button onClick={() => setCreateOpen(true)} disabled={loading}>
            <Plus className="h-4 w-4" />
            Create class
          </Button>
        </div>
      </div>

      {(error || notice) && (
        <p
          role={error ? 'alert' : 'status'}
          className={`rounded-lg px-4 py-3 text-sm ${
            error
              ? 'border border-destructive/30 bg-destructive/10 text-destructive'
              : 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {error || notice}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <SummaryCard label="Classes" value={classes.length} icon={School} />
        <SummaryCard label="Students enrolled" value={totalStudents} icon={UserPlus} />
      </div>

      {!loading && classes.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm font-medium">
            Filter by branch
            <select
              value={branchFilter}
              onChange={(event) => {
                setBranchFilter(event.target.value);
                setSemesterFilter('');
              }}
              className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
            >
              <option value="">All branches</option>
              {branches.map((branch) => <option key={branch} value={branch}>{branch}</option>)}
            </select>
          </label>
          <label className="space-y-1.5 text-sm font-medium">
            Filter by semester
            <select
              value={semesterFilter}
              onChange={(event) => setSemesterFilter(event.target.value)}
              className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
            >
              <option value="">All semesters</option>
              {semesters.map((semester) => <option key={semester} value={semester}>{semester}</option>)}
            </select>
          </label>
        </div>
      )}

      {loading ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Loading classes…</p>
      ) : classes.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <School className="mx-auto h-8 w-8 text-primary" />
            <p className="mt-3 font-medium">No classes in MongoDB yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Create a class by branch and semester.
            </p>
            <Button className="mt-4" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              Create class
            </Button>
          </CardContent>
        </Card>
      ) : filteredClasses.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="font-medium">No classes match these filters.</p>
            <Button
              className="mt-4"
              variant="outline"
              onClick={() => {
                setBranchFilter('');
                setSemesterFilter('');
              }}
            >
              Clear filters
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {filteredClasses.map((classRecord) => (
            <Card key={classRecord.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="min-w-0">
                  <CardTitle className="text-lg">
                    {classRecord.branch} · Semester {classRecord.semester} · Section {classRecord.section}
                  </CardTitle>
                  <CardDescription className="mt-1">
                    {classRecord.collegeName} · {classRecord.academicYear}
                  </CardDescription>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge variant="secondary">
                      {classRecord.totalStudents} {classRecord.totalStudents === 1 ? 'student' : 'students'}
                    </Badge>
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${classRecord.branch} section ${classRecord.section}`}
                    title="Delete class"
                    onClick={() => setConfirmClassId(classRecord.id)}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {expandedClassId === classRecord.id ? (
                  <div className="space-y-3 border-t border-border pt-3">
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAddingStudentClassId((current) =>
                            current === classRecord.id ? null : classRecord.id
                          );
                          setNewStudentName('');
                          setNewEnrollmentNo('');
                        }}
                      >
                        <UserPlus className="h-4 w-4" />
                        Add student
                      </Button>
                    </div>
                    {addingStudentClassId === classRecord.id && (
                      <form
                        className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1fr_auto]"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void addStudent(classRecord.id);
                        }}
                      >
                        <label className="space-y-1 text-xs font-medium">
                          Student name
                          <Input
                            value={newStudentName}
                            onChange={(event) => setNewStudentName(event.target.value.toUpperCase())}
                            required
                            minLength={2}
                            maxLength={120}
                          />
                        </label>
                        <label className="space-y-1 text-xs font-medium">
                          Enrollment number
                          <Input
                            value={newEnrollmentNo}
                            onChange={(event) => setNewEnrollmentNo(event.target.value.toUpperCase())}
                            required
                            maxLength={120}
                          />
                        </label>
                        <div className="flex items-end gap-2">
                          <Button type="submit" size="sm" disabled={savingStudentClassId === classRecord.id}>
                            {savingStudentClassId === classRecord.id ? 'Saving…' : 'Save'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={savingStudentClassId === classRecord.id}
                            onClick={() => setAddingStudentClassId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </form>
                    )}
                    <div className="overflow-x-auto">
                      {loadingStudentsClassId === classRecord.id ? (
                        <p className="py-4 text-sm text-muted-foreground">Loading students…</p>
                      ) : (studentsByClass[classRecord.id] || []).length === 0 ? (
                        <p className="py-4 text-sm text-muted-foreground">No students have been enrolled.</p>
                      ) : (
                        <table className="w-full min-w-[320px] text-left text-sm">
                          <thead className="border-b border-border text-xs text-muted-foreground">
                            <tr>
                              <th className="px-2 py-2">Enrollment number</th>
                              <th className="px-2 py-2">Student name</th>
                              <th className="px-2 py-2 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {studentsByClass[classRecord.id].map((student) => (
                              <tr key={student.id} className="border-b border-border last:border-0">
                                <td className="px-2 py-2.5">{student.enrollmentNo}</td>
                                <td className="px-2 py-2.5 font-medium">{student.name}</td>
                                <td className="px-2 py-1 text-right">
                                  {confirmStudentId === student.id ? (
                                    <span className="inline-flex gap-1">
                                      <Button
                                        size="sm"
                                        variant="destructive"
                                        disabled={busyAction === `student-delete:${student.id}`}
                                        onClick={() => void deleteStudent(classRecord.id, student)}
                                      >
                                        Confirm
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => setConfirmStudentId(null)}
                                      >
                                        Cancel
                                      </Button>
                                    </span>
                                  ) : (
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      aria-label={`Remove ${student.name} from class`}
                                      onClick={() => setConfirmStudentId(student.id)}
                                    >
                                      <Trash2 className="h-4 w-4 text-destructive" />
                                    </Button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void toggleStudents(classRecord.id)}
                >
                  {expandedClassId === classRecord.id ? 'Hide students' : 'View students'}
                </Button>
                {confirmClassId === classRecord.id && (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                    <p className="text-sm">
                      Archive this class? Existing attendance history will be retained.
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={busyAction === `class:${classRecord.id}`}
                        onClick={() => void deleteClass(classRecord)}
                      >
                        Confirm archive
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setConfirmClassId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {createOpen && (
        <CreateClassModal
          saving={saving}
          onClose={() => setCreateOpen(false)}
          onSave={saveClass}
        />
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number;
  icon: typeof School;
}) {
  return (
    <Card>
      <CardContent className="flex items-center justify-between p-5">
        <div>
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-1 text-2xl font-semibold">{value}</p>
        </div>
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </div>
      </CardContent>
    </Card>
  );
}

function CreateClassModal({
  saving,
  onClose,
  onSave,
}: {
  saving: boolean;
  onClose: () => void;
  onSave: (draft: ClassDraft) => Promise<void>;
}) {
  const [branch, setBranch] = useState('');
  const [semester, setSemester] = useState('');
  const [section, setSection] = useState('');
  const [students, setStudents] = useState<StudentFormEntry[]>([]);
  const nextStudentId = useRef(0);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const currentYear = new Date().getFullYear();
    void onSave({
      collegeName: import.meta.env.VITE_COLLEGE_NAME?.trim() || 'College',
      branch: branch.trim().toUpperCase(),
      semester: semester.trim().toUpperCase(),
      section: section.trim().toUpperCase(),
      academicYear: `${currentYear}-${currentYear + 1}`,
      students: students.map(({ name, enrollmentNo }) => ({
        name: name.trim().toUpperCase(),
        enrollmentNo: enrollmentNo.trim().toUpperCase(),
      })),
    });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-db-class-title"
        className="max-h-[94vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-border bg-background shadow-2xl"
      >
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-background p-5">
          <div>
            <h2 id="create-db-class-title" className="text-xl font-semibold">Create class</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Classes are available to all teachers.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
        </header>
        <form onSubmit={submit} className="space-y-5 p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1.5 text-sm font-medium">
              Branch
              <Input value={branch} onChange={(event) => setBranch(event.target.value.toUpperCase())} required maxLength={120} />
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              Semester
              <Input value={semester} onChange={(event) => setSemester(event.target.value.toUpperCase())} placeholder="e.g. 5" required maxLength={40} />
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              Section
              <Input value={section} onChange={(event) => setSection(event.target.value.toUpperCase())} placeholder="e.g. A" required maxLength={40} />
            </label>
          </div>

          <section className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Students</h3>
                <p className="text-xs text-muted-foreground">
                  Add students now, or leave this section empty and add them later.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const student = {
                    id: nextStudentId.current++,
                    name: '',
                    enrollmentNo: '',
                  };
                  setStudents((current) => [...current, student]);
                }}
              >
                <UserPlus className="h-4 w-4" />
                Add student
              </Button>
            </div>
            {students.map((student, index) => (
              <div key={student.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1fr_auto]">
                <label className="space-y-1 text-xs font-medium">
                  Student name
                  <Input
                    value={student.name}
                    onChange={(event) =>
                      setStudents((current) =>
                        current.map((item) =>
                          item.id === student.id ? { ...item, name: event.target.value.toUpperCase() } : item
                        )
                      )
                    }
                    required
                    maxLength={120}
                  />
                </label>
                <label className="space-y-1 text-xs font-medium">
                  Enrollment number
                  <Input
                    value={student.enrollmentNo}
                    onChange={(event) =>
                      setStudents((current) =>
                        current.map((item) =>
                          item.id === student.id ? { ...item, enrollmentNo: event.target.value.toUpperCase() } : item
                        )
                      )
                    }
                    required
                    maxLength={120}
                  />
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="self-end text-destructive"
                  aria-label={`Remove student ${index + 1}`}
                  onClick={() =>
                    setStudents((current) => current.filter((item) => item.id !== student.id))
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </section>

          <footer className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save class'}</Button>
          </footer>
        </form>
      </section>
    </div>
  );
}
