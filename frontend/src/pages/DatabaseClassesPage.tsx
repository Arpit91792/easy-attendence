import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { Plus, RefreshCw, School, Trash2, Upload, UserPlus } from 'lucide-react';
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
  downloadStudentImportExcelTemplate,
  downloadStudentImportTemplate,
  ImportedStudent,
  readStudentImportFile,
  readStudentImportText,
  StudentImportRow,
} from '@/lib/studentImport';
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
    email?: string;
    mobileNumber?: string;
  }>;
}

interface StudentFormEntry {
  id: number | string;
  enrollmentNo: string;
  name: string;
  email?: string;
  mobileNumber?: string;
  saved?: boolean;
}

interface BulkImportResponse {
  imported: Array<{
    id: string;
    enrollmentNo: string;
    name: string;
    rollNumber: string;
  }>;
  records: Array<{
    rowNumber: number;
    enrollmentNo: string;
    name: string;
    status: 'IMPORTED' | 'DUPLICATE' | 'INVALID' | 'FAILED';
    reason?: string;
  }>;
  summary: {
    successful: number;
    duplicatesSkipped: number;
    invalidRejected: number;
    failed: number;
  };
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

  const saveClass = async (draft: ClassDraft): Promise<string> => {
    setError('');
    setNotice('');
    setSaving(true);
    try {
      const response = await api.post<{ classId: string }>('/classes', draft);
      await loadData();
      return response.data.classId;
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to save class.'));
      throw requestError;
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
          onImportComplete={loadData}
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
  onImportComplete,
}: {
  saving: boolean;
  onClose: () => void;
  onSave: (draft: ClassDraft) => Promise<string>;
  onImportComplete: () => Promise<void>;
}) {
  const [branch, setBranch] = useState('');
  const [semester, setSemester] = useState('');
  const [section, setSection] = useState('');
  const [students, setStudents] = useState<StudentFormEntry[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [importRows, setImportRows] = useState<Array<StudentImportRow & {
    serverStatus?: 'IMPORTED' | 'DUPLICATE' | 'INVALID' | 'FAILED';
    serverReason?: string;
  }>>([]);
  const [databaseDuplicates, setDatabaseDuplicates] = useState<Set<string>>(new Set());
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);
  const [duplicateCheckFailed, setDuplicateCheckFailed] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [importing, setImporting] = useState(false);
  const [createdClassId, setCreatedClassId] = useState('');
  const [importSummary, setImportSummary] = useState<BulkImportResponse['summary'] | null>(null);
  const nextStudentId = useRef(0);
  const duplicateRequestId = useRef(0);

  useEffect(() => {
    const requestId = ++duplicateRequestId.current;
    const enrollmentNumbers = [...new Set(
      importRows
        .map((row) => row.enrollmentNo.trim().toUpperCase())
        .filter(Boolean)
    )];
    if (enrollmentNumbers.length === 0) {
      setDatabaseDuplicates(new Set());
      setCheckingDuplicates(false);
      setDuplicateCheckFailed(false);
      return;
    }

    setCheckingDuplicates(true);
    setDuplicateCheckFailed(false);
    const timerId = window.setTimeout(() => {
      void api.post<{ duplicateEnrollmentNumbers: string[] }>(
        '/classes/students/import-preview',
        { enrollmentNumbers }
      ).then((response) => {
        if (requestId !== duplicateRequestId.current) return;
        setDatabaseDuplicates(new Set(
          response.data.duplicateEnrollmentNumbers.map((value) => value.toUpperCase())
        ));
        setBulkError('');
      }).catch((requestError: unknown) => {
        if (requestId !== duplicateRequestId.current) return;
        setDuplicateCheckFailed(true);
        setBulkError(getErrorMessage(requestError, 'Unable to check existing enrollment numbers.'));
      }).finally(() => {
        if (requestId === duplicateRequestId.current) setCheckingDuplicates(false);
      });
    }, 250);
    return () => window.clearTimeout(timerId);
  }, [importRows]);

  const rowProblems = (row: StudentImportRow, index: number) => {
    const errors: string[] = [];
    const enrollmentNo = row.enrollmentNo.trim().toUpperCase();
    const name = row.name.trim();
    if (!enrollmentNo) errors.push('Enrollment Number is required.');
    else if (enrollmentNo.length > 120) errors.push('Enrollment Number must be 120 characters or fewer.');
    if (!name) errors.push('Student Name is required.');
    else if (name.length < 2 || name.length > 120) errors.push('Student Name must be 2–120 characters.');
    if (row.email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email.trim()) || row.email.length > 254)) {
      errors.push('Enter a valid email address (maximum 254 characters).');
    }
    if (row.mobileNumber && row.mobileNumber.length > 30) {
      errors.push('Mobile Number must be 30 characters or fewer.');
    }

    const duplicateRow = importRows.findIndex((other, otherIndex) =>
      otherIndex < index && other.enrollmentNo.trim().toUpperCase() === enrollmentNo
    );
    if (enrollmentNo && duplicateRow >= 0) {
      errors.push(`Duplicate enrollment number in this file (row ${importRows[duplicateRow].sourceRow}).`);
    } else if (enrollmentNo && databaseDuplicates.has(enrollmentNo)) {
      errors.push('Enrollment number already exists in the database.');
    }
    if (row.serverStatus === 'DUPLICATE') errors.push(row.serverReason || 'Duplicate enrollment number.');
    if (row.serverStatus === 'INVALID') errors.push(row.serverReason || 'This record is invalid.');
    return errors;
  };

  const recordImportRows = (records: ImportedStudent[]) => {
    if (records.length > 1000) {
      setBulkError('Import is limited to 1000 student records at a time.');
      return;
    }
    setBulkError('');
    setImportSummary(null);
    setImportRows(records.map((record, index) => ({
      ...record,
      id: nextStudentId.current++,
      sourceRow: index + 2,
    })));
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      recordImportRows(await readStudentImportFile(file));
    } catch (requestError) {
      setBulkError(getErrorMessage(requestError, 'Unable to read the selected file.'));
    }
  };

  const previewPastedRecords = () => {
    try {
      recordImportRows(readStudentImportText(pasteText));
    } catch (requestError) {
      setBulkError(getErrorMessage(requestError, 'Unable to read the pasted records.'));
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBulkError('');
    setImporting(true);

    try {
      let classId = createdClassId;
      if (!classId) {
        const currentYear = new Date().getFullYear();
        classId = await onSave({
          collegeName: import.meta.env.VITE_COLLEGE_NAME?.trim() || 'College',
          branch: branch.trim().toUpperCase(),
          semester: semester.trim().toUpperCase(),
          section: section.trim().toUpperCase(),
          academicYear: `${currentYear}-${currentYear + 1}`,
          students: students
            .filter((student) => !student.saved)
            .map(({ name, enrollmentNo, email, mobileNumber }) => ({
              name: name.trim().toUpperCase(),
              enrollmentNo: enrollmentNo.trim().toUpperCase(),
              ...(email?.trim() ? { email: email.trim().toLowerCase() } : {}),
              ...(mobileNumber?.trim() ? { mobileNumber: mobileNumber.trim() } : {}),
            })),
        });
        setCreatedClassId(classId);
      }

      if (importRows.length === 0) {
        onClose();
        return;
      }
      if (duplicateCheckFailed) {
        setBulkError('Resolve the database duplicate check before importing students.');
        return;
      }
      if (checkingDuplicates) {
        setBulkError('Wait for the database duplicate check to finish.');
        return;
      }

      const rowsToImport = importRows.filter((row) =>
        row.serverStatus !== 'IMPORTED'
        && row.serverStatus !== 'DUPLICATE'
        && row.serverStatus !== 'INVALID'
      );
      const response = await api.post<BulkImportResponse>(
        `/classes/${encodeURIComponent(classId)}/students/bulk`,
        {
          students: rowsToImport.map((row) => ({
            rowNumber: row.sourceRow,
            enrollmentNo: row.enrollmentNo,
            name: row.name,
            ...(row.email?.trim() ? { email: row.email.trim().toLowerCase() } : {}),
            ...(row.mobileNumber?.trim() ? { mobileNumber: row.mobileNumber.trim() } : {}),
          })),
        }
      );
      const result = response.data;
      setStudents((current) => [
        ...current,
        ...result.imported.map((student) => ({
          id: student.id,
          name: student.name,
          enrollmentNo: student.enrollmentNo,
          saved: true,
        })),
      ]);
      setImportRows((current) => current.map((row) => {
        const record = result.records.find((item) => item.rowNumber === row.sourceRow);
        return record
          ? { ...row, serverStatus: record.status, serverReason: record.reason }
          : row;
      }));
      setImportSummary(result.summary);
      if (result.imported.length > 0) await onImportComplete();
    } catch (requestError) {
      setBulkError(getErrorMessage(requestError, 'Unable to save class or import students.'));
    } finally {
      setImporting(false);
    }
  };

  const importableCount = importRows.filter((row, index) => (
    rowProblems(row, index).length === 0 && row.serverStatus !== 'IMPORTED'
  )).length;
  const invalidCount = importRows.filter((row) => {
    const errors = rowProblems(row, importRows.indexOf(row));
    if (row.serverStatus === 'INVALID') return true;
    return errors.some((error) =>
      !error.toLowerCase().includes('duplicate enrollment number')
      && !error.toLowerCase().includes('already exists in the database')
    );
  }).length;
  const duplicateCount = importRows.filter((row, index) =>
    row.serverStatus === 'DUPLICATE'
    || rowProblems(row, index).some((error) =>
      error.toLowerCase().includes('duplicate enrollment number')
      || error.toLowerCase().includes('already exists in the database')
    )
  ).length;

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
          <Button type="button" variant="outline" size="sm" onClick={onClose}>Close</Button>
        </header>
        <form onSubmit={(event) => void submit(event)} className="space-y-5 p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1.5 text-sm font-medium">
              Branch
              <Input value={branch} onChange={(event) => setBranch(event.target.value.toUpperCase())} required maxLength={120} disabled={Boolean(createdClassId)} />
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              Semester
              <Input value={semester} onChange={(event) => setSemester(event.target.value.toUpperCase())} placeholder="e.g. 5" required maxLength={40} disabled={Boolean(createdClassId)} />
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              Section
              <Input value={section} onChange={(event) => setSection(event.target.value.toUpperCase())} placeholder="e.g. A" required maxLength={40} disabled={Boolean(createdClassId)} />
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
              <div className="flex flex-wrap gap-2">
                {!createdClassId && (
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
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setBulkOpen((open) => !open)}
                >
                  <Upload className="h-4 w-4" />
                  Bulk Add Students
                </Button>
              </div>
            </div>
            {createdClassId && (
              <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700 dark:text-emerald-300">
                Class created for {branch}, Semester {semester}, Section {section}. Student import can be retried without creating another class.
              </p>
            )}
            {bulkOpen && (
              <section className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold">Bulk student import</h4>
                    <p className="text-xs text-muted-foreground">
                      Required: Enrollment Number and Student Name. Email and Mobile Number are optional.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={downloadStudentImportTemplate}>
                      Download CSV template
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={downloadStudentImportExcelTemplate}>
                      Download Excel template
                    </Button>
                  </div>
                </div>
                <label className="block space-y-1.5 text-xs font-medium">
                  Upload CSV or Excel file
                  <Input
                    type="file"
                    accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                    onChange={(event) => {
                      void importFile(event.target.files?.[0]);
                      event.currentTarget.value = '';
                    }}
                  />
                </label>
                <div className="space-y-2">
                  <label className="block space-y-1.5 text-xs font-medium">
                    Or paste CSV/TSV student records
                    <textarea
                      value={pasteText}
                      onChange={(event) => setPasteText(event.target.value)}
                      rows={4}
                      placeholder={'Enrollment Number,Student Name,Email,Mobile Number\nSTU001,Example Student,student@example.com,9876543210'}
                      className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </label>
                  <Button type="button" size="sm" variant="outline" onClick={previewPastedRecords}>
                    Preview pasted records
                  </Button>
                </div>
                {bulkError && <p role="alert" className="text-sm text-destructive">{bulkError}</p>}
                {importRows.length > 0 && (
                  <>
                    <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                      <p className="rounded-lg border border-border p-2">Total: <strong>{importRows.length}</strong></p>
                      <p className="rounded-lg border border-border p-2">Valid: <strong>{importableCount}</strong></p>
                      <p className="rounded-lg border border-border p-2">Invalid: <strong>{invalidCount}</strong></p>
                      <p className="rounded-lg border border-border p-2">Duplicates: <strong>{duplicateCount}</strong></p>
                    </div>
                    {checkingDuplicates && (
                      <p className="text-xs text-muted-foreground">Checking enrollment numbers against the database…</p>
                    )}
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full min-w-[760px] text-left text-xs">
                        <thead className="bg-muted/50 text-muted-foreground">
                          <tr>
                            <th className="p-2">Row</th>
                            <th className="p-2">Enrollment Number</th>
                            <th className="p-2">Student Name</th>
                            <th className="p-2">Email</th>
                            <th className="p-2">Mobile Number</th>
                            <th className="p-2">Validation</th>
                            <th className="p-2">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {importRows.map((row, index) => {
                            const errors = rowProblems(row, index);
                            const serverError = row.serverStatus === 'FAILED' ? row.serverReason : '';
                            return (
                              <tr key={row.id} className={errors.length || serverError ? 'bg-destructive/5' : ''}>
                                <td className="p-2">{row.sourceRow}</td>
                                {(['enrollmentNo', 'name', 'email', 'mobileNumber'] as const).map((field) => (
                                  <td key={field} className="p-2">
                                    <input
                                      value={row[field] || ''}
                                      disabled={row.serverStatus === 'IMPORTED'}
                                      aria-label={`${field} for row ${row.sourceRow}`}
                                      onChange={(event) => {
                                        const value = field === 'enrollmentNo' || field === 'name'
                                          ? event.target.value.toUpperCase()
                                          : event.target.value;
                                        setImportSummary(null);
                                        setImportRows((current) => current.map((item) =>
                                          item.id === row.id
                                            ? { ...item, [field]: value, serverStatus: undefined, serverReason: undefined }
                                            : item
                                        ));
                                      }}
                                      className="w-full min-w-28 rounded-md border border-border bg-background px-2 py-1.5 text-foreground disabled:opacity-60"
                                    />
                                  </td>
                                ))}
                                <td className="max-w-56 p-2 text-destructive">
                                  {[...errors, serverError].filter(Boolean).join(' ')}
                                  {!errors.length && !serverError && row.serverStatus === 'IMPORTED' && (
                                    <span className="text-emerald-600 dark:text-emerald-400">Imported</span>
                                  )}
                                </td>
                                <td className="p-2">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Remove imported row ${row.sourceRow}`}
                                    onClick={() => {
                                      setImportSummary(null);
                                      setImportRows((current) => current.filter((item) => item.id !== row.id));
                                    }}
                                  >
                                    <Trash2 className="h-4 w-4 text-destructive" />
                                  </Button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
                {importSummary && (
                  <div role="status" className="space-y-1 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
                    <p className="font-semibold">Import summary</p>
                    <p>Successfully imported: {importSummary.successful}</p>
                    <p>Duplicate students skipped: {importSummary.duplicatesSkipped}</p>
                    <p>Invalid records rejected: {importSummary.invalidRejected}</p>
                    {importSummary.failed > 0 && <p>Failed to save: {importSummary.failed}. Correct or retry these rows.</p>}
                  </div>
                )}
              </section>
            )}
            {students.map((student, index) => (
              <div key={student.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1fr_auto]">
                <label className="space-y-1 text-xs font-medium">
                  Student name
                  <Input
                    value={student.name}
                    disabled={Boolean(createdClassId) || student.saved}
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
                    disabled={Boolean(createdClassId) || student.saved}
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
                  disabled={Boolean(createdClassId) || student.saved}
                  aria-label={`Remove student ${index + 1}`}
                  onClick={() =>
                    setStudents((current) => current.filter((item) => item.id !== student.id))
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
                {(student.email || student.mobileNumber) && (
                  <p className="text-xs text-muted-foreground sm:col-span-3">
                    {student.email || 'No email'}{student.mobileNumber ? ` · ${student.mobileNumber}` : ''}
                  </p>
                )}
              </div>
            ))}
          </section>

          <footer className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={onClose}>{createdClassId ? 'Close' : 'Cancel'}</Button>
            {!createdClassId || importableCount > 0 ? (
              <Button
                type="submit"
                disabled={saving || importing || (importRows.length > 0 && (checkingDuplicates || duplicateCheckFailed))}
              >
                {saving ? 'Saving…' : importing ? 'Importing…' : createdClassId ? 'Import students' : 'Save class'}
              </Button>
            ) : null}
          </footer>
        </form>
      </section>
    </div>
  );
}
