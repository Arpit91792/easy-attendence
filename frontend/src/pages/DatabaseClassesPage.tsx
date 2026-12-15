import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { Pencil, Plus, RefreshCw, School, Trash2, UserPlus } from 'lucide-react';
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
import { GeofenceMap, GeofenceValue } from '@/components/location/GeofenceMap';
import { api } from '@/lib/api';
import {
  InstitutionClass,
  InstitutionStudent,
} from '@/lib/institutionalTypes';

interface ClassDraft {
  kind: 'CLASS' | 'EVENT';
  collegeName: string;
  branch: string;
  semester: string;
  section: string;
  academicYear: string;
  students: Array<{
    enrollmentNo: string;
    name: string;
  }>;
  eventName?: string;
  eventDescription?: string;
  eventDate?: string;
  venue?: string;
  identifierType?: string;
  customIdentifierLabel?: string;
  geofencing: {
    enabled: boolean;
    shape: 'CIRCLE' | 'POLYGON';
    latitude?: number;
    longitude?: number;
    points?: Array<{ latitude: number; longitude: number }>;
    radius: number;
  };
}

interface StudentFormEntry {
  id: number;
  enrollmentNo: string;
  name: string;
}

interface NonEmptyLine {
  lineNumber: number;
  value: string;
}

function getNonEmptyLines(value: string): NonEmptyLine[] {
  return value
    .split(/\r\n|\n|\r/)
    .map((line, index) => ({ lineNumber: index + 1, value: line.trim() }))
    .filter(({ value: line }) => line.length > 0);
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
  const [editingClass, setEditingClass] = useState<InstitutionClass | null>(null);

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
      setError(getErrorMessage(requestError, 'Unable to load class or event participants.'));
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
    const classRecord = classes.find((item) => item.id === classId);
    const isEvent = classRecord?.kind === 'EVENT';
    const enrollmentNo = isEvent ? newEnrollmentNo.trim() : newEnrollmentNo.trim().toUpperCase();
    try {
      const response = await api.post<{ studentId: string }>(`/classes/${classId}/students`, {
        name: studentName,
        ...(isEvent
          ? { participantIdentifier: enrollmentNo }
          : { enrollmentNo }),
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
      const payload = draft.kind === 'EVENT'
        ? {
            kind: draft.kind,
            collegeName: draft.collegeName,
            eventName: draft.eventName,
            eventDescription: draft.eventDescription,
            eventDate: draft.eventDate,
            venue: draft.venue,
            identifierType: draft.identifierType,
            customIdentifierLabel: draft.customIdentifierLabel,
            participants: draft.students.map(({ name, enrollmentNo }) => ({
              name,
              identifier: enrollmentNo,
            })),
            geofencing: draft.geofencing,
          }
        : draft;
      const response = await api.post<{ classId: string }>('/classes', payload);
      setCreateOpen(false);
      await loadData();
      const classId = response.data.classId;
      setLoadingStudentsClassId(classId);
      try {
        const classResponse = await api.get<{ class: InstitutionClass }>(`/classes/${classId}`);
        setStudentsByClass((current) => ({
          ...current,
          [classId]: classResponse.data.class.students || [],
        }));
        setExpandedClassId(classId);
      } catch (requestError) {
        const savedNoun = draft.kind === 'EVENT' ? 'Event' : 'Class';
        const listNoun = draft.kind === 'EVENT' ? 'participant' : 'student';
        setError(`${savedNoun} saved, but its ${listNoun} list could not be loaded. ${getErrorMessage(requestError, 'Refresh the class to try again.')}`);
      } finally {
        setLoadingStudentsClassId((current) => current === classId ? null : current);
      }
    } catch (requestError) {
      throw requestError;
    } finally {
      setSaving(false);
    }
  };

  const saveEditedClass = async (classId: string, update: Record<string, unknown>) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.patch(`/classes/${classId}`, update);
      setEditingClass(null);
      setNotice('Class changes saved. Future attendance verification will use the latest settings.');
      await loadData();
    } catch (requestError) {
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
      setNotice(`${classRecord.kind === 'EVENT' ? 'Event' : 'Class'} archived. Attendance history is retained.`);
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
      setNotice(classes.find((item) => item.id === classId)?.kind === 'EVENT'
        ? 'Participant removed from the event.'
        : 'Student removed from the class.');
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
                    {classRecord.kind === 'EVENT'
                      ? classRecord.eventName || 'Event'
                      : `${classRecord.branch} · Semester ${classRecord.semester} · Section ${classRecord.section}`}
                  </CardTitle>
                  <CardDescription className="mt-1">
                    {classRecord.collegeName}
                    {classRecord.kind === 'EVENT'
                      ? `${classRecord.eventDate ? ` · ${classRecord.eventDate}` : ''}${classRecord.venue ? ` · ${classRecord.venue}` : ''}`
                      : ` · ${classRecord.academicYear}`}
                  </CardDescription>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge variant="secondary">
                      {classRecord.totalStudents} {classRecord.kind === 'EVENT'
                        ? (classRecord.totalStudents === 1 ? 'participant' : 'participants')
                        : (classRecord.totalStudents === 1 ? 'student' : 'students')}
                    </Badge>
                    <Badge variant={classRecord.geofencing?.enabled ? 'success' : 'secondary'}>
                      {classRecord.geofencing?.enabled
                        ? classRecord.geofencing.shape === 'POLYGON' || classRecord.geofencing.points
                          ? 'Geofence: 4 points'
                          : `Geofence: ${classRecord.geofencing.radius || 50} m`
                        : 'Geofencing disabled'}
                    </Badge>
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  {classRecord.kind !== 'EVENT' && <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit ${classRecord.branch} section ${classRecord.section}`}
                    title="Edit class"
                    onClick={() => setEditingClass(classRecord)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${classRecord.kind === 'EVENT' ? classRecord.eventName || 'event' : `${classRecord.branch} section ${classRecord.section}`}`}
                    title={classRecord.kind === 'EVENT' ? 'Delete event' : 'Delete class'}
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
                        Add {classRecord.kind === 'EVENT' ? 'participant' : 'student'}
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
                          {classRecord.kind === 'EVENT'
                            ? classRecord.participantIdentifierLabel || 'Participant identifier'
                            : 'Enrollment number'}
                          <Input
                            value={newEnrollmentNo}
                            onChange={(event) => setNewEnrollmentNo(classRecord.kind === 'EVENT'
                              ? event.target.value
                              : event.target.value.toUpperCase())}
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
                        <p className="py-4 text-sm text-muted-foreground">No {classRecord.kind === 'EVENT' ? 'participants' : 'students'} have been enrolled.</p>
                      ) : (
                        <table className="w-full min-w-[320px] text-left text-sm">
                          <thead className="border-b border-border text-xs text-muted-foreground">
                            <tr>
                              <th className="px-2 py-2">{classRecord.kind === 'EVENT' ? classRecord.participantIdentifierLabel || 'Identifier' : 'Enrollment number'}</th>
                              <th className="px-2 py-2">{classRecord.kind === 'EVENT' ? 'Participant name' : 'Student name'}</th>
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
                      Archive this {classRecord.kind === 'EVENT' ? 'event' : 'class'}? Existing attendance history will be retained.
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
      {editingClass && (
        <EditClassModal
          classRecord={editingClass}
          saving={saving}
          onClose={() => setEditingClass(null)}
          onSave={saveEditedClass}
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

function EditClassModal({
  classRecord,
  saving,
  onClose,
  onSave,
}: {
  classRecord: InstitutionClass;
  saving: boolean;
  onClose: () => void;
  onSave: (classId: string, update: Record<string, unknown>) => Promise<void>;
}) {
  const [tab, setTab] = useState<'basic' | 'location' | 'geofencing'>('basic');
  const [collegeName, setCollegeName] = useState(classRecord.collegeName);
  const [branch, setBranch] = useState(classRecord.branch);
  const [semester, setSemester] = useState(classRecord.semester);
  const [section, setSection] = useState(classRecord.section);
  const [academicYear, setAcademicYear] = useState(classRecord.academicYear);
  const [enabled, setEnabled] = useState(Boolean(classRecord.geofencing?.enabled));
  const [shape, setShape] = useState<'CIRCLE' | 'POLYGON'>(
    classRecord.geofencing?.shape ?? (classRecord.geofencing?.points ? 'POLYGON' : 'CIRCLE')
  );
  const [radius, setRadius] = useState(classRecord.geofencing?.radius || 50);
  const [customRadius, setCustomRadius] = useState(String(classRecord.geofencing?.radius || 50));
  const [location, setLocation] = useState<GeofenceValue>({
    shape: classRecord.geofencing?.shape ?? (classRecord.geofencing?.points ? 'POLYGON' : 'CIRCLE'),
    latitude: classRecord.geofencing?.latitude ?? null,
    longitude: classRecord.geofencing?.longitude ?? null,
    points: classRecord.geofencing?.points ?? [],
    radius: classRecord.geofencing?.radius || 50,
  });
  const [error, setError] = useState('');
  const [confirmLocation, setConfirmLocation] = useState(false);
  const [confirmActiveChange, setConfirmActiveChange] = useState(false);
  const branchOptions = Array.from(new Set([
    classRecord.branch,
    'CSE',
    'IT',
    'ECE',
    'EE',
    'ME',
    'Civil',
    'AI & DS',
  ]));

  const submit = async () => {
    setError('');
    const numericRadius = Number(customRadius);
    if (!Number.isFinite(numericRadius) || numericRadius < 5 || numericRadius > 50) {
      setError('Geofence radius must be between 5 and 50 metres.');
      return;
    }
    if (enabled && shape === 'CIRCLE' &&
      (location.latitude === null || location.longitude === null)) {
      setError('Select a center location before enabling circular geofencing.');
      return;
    }
    if (enabled && shape === 'POLYGON' && location.points.length !== 4) {
      setError('Select exactly four boundary points before enabling polygon geofencing.');
      return;
    }
    if (
      enabled &&
      (shape !== (classRecord.geofencing?.shape ??
          (classRecord.geofencing?.points ? 'POLYGON' : 'CIRCLE')) ||
        location.latitude !== classRecord.geofencing?.latitude ||
        location.longitude !== classRecord.geofencing?.longitude ||
        JSON.stringify(location.points) !== JSON.stringify(classRecord.geofencing?.points ?? []) ||
        numericRadius !== (classRecord.geofencing?.radius || 50)) &&
      !confirmLocation
    ) {
      setConfirmLocation(true);
      setError('Confirm the geofence boundary change before saving.');
      return;
    }
    if (!confirmActiveChange) {
      setConfirmActiveChange(true);
      setError('Confirm that this class change should apply to future attendance sessions.');
      return;
    }
    try {
      await onSave(classRecord.id, {
        collegeName: collegeName.trim(),
        branch: branch.trim().toUpperCase(),
        semester: semester.trim().toUpperCase(),
        section: section.trim().toUpperCase(),
        academicYear: academicYear.trim(),
        geofencing: {
          enabled,
          shape,
          ...(enabled
            ? shape === 'POLYGON'
              ? { points: location.points }
              : location.latitude !== null && location.longitude !== null
                ? { latitude: location.latitude, longitude: location.longitude }
                : {}
            : {}),
          radius: numericRadius,
        },
      });
    } catch (requestError) {
      setError(getErrorMessage(requestError, 'Unable to save class changes.'));
    }
  };

  const setRadiusValue = (value: number) => {
    setRadius(value);
    setCustomRadius(String(value));
    setLocation((current) => ({ ...current, radius: value }));
  };

  const setGeofenceShape = (nextShape: 'CIRCLE' | 'POLYGON') => {
    setShape(nextShape);
    setLocation((current) => ({ ...current, shape: nextShape }));
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6">
      <section role="dialog" aria-modal="true" aria-labelledby="edit-class-title" className="max-h-[94vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-border bg-background shadow-2xl">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-background p-5">
          <div>
            <h2 id="edit-class-title" className="text-xl font-semibold">Edit class</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {classRecord.branch} · Semester {classRecord.semester} · Section {classRecord.section}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>Close</Button>
        </header>

        <div className="border-b border-border px-5 pt-4">
          <div className="flex gap-1 overflow-x-auto">
            {(['basic', 'location', 'geofencing'] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setTab(item)}
                className={`rounded-t-lg px-4 py-2 text-sm font-medium ${tab === item ? 'border border-b-background border-border bg-background' : 'text-muted-foreground'}`}
              >
                {item === 'basic' ? 'Basic Information' : item === 'location' ? 'Location' : 'Geofencing'}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-5 p-5">
          {tab === 'basic' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-medium">
                College name
                <Input value={collegeName} onChange={(event) => setCollegeName(event.target.value)} maxLength={160} required />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Branch
                <select value={branch} onChange={(event) => setBranch(event.target.value)} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm">
                  {branchOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Semester
                <select value={semester} onChange={(event) => setSemester(event.target.value)} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm">
                  {Array.from(new Set([classRecord.semester, '1', '2', '3', '4', '5', '6', '7', '8'])).map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Section
                <select value={section} onChange={(event) => setSection(event.target.value)} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm">
                  {Array.from(new Set([classRecord.section, 'A', 'B', 'C', 'D'])).map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Academic year
                <Input value={academicYear} onChange={(event) => setAcademicYear(event.target.value)} maxLength={20} required />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Class name
                <Input value={`${branch} · Semester ${semester} · Section ${section}`} readOnly />
              </label>
            </div>
          )}

          {tab === 'location' && (
            <div className="space-y-3">
              <GeofenceMap
                value={location}
                onChange={(next) => setLocation({ ...next, shape, radius })}
              />
            </div>
          )}

          {tab === 'geofencing' && (
            <div className="space-y-4">
              <label className="flex items-center justify-between rounded-lg border border-border p-3 text-sm font-medium">
                Enable geofencing
                <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} className="h-4 w-4" />
              </label>
              {enabled && (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant={shape === 'POLYGON' ? 'default' : 'outline'} onClick={() => setGeofenceShape('POLYGON')}>
                      Four-point boundary
                    </Button>
                    <Button type="button" variant={shape === 'CIRCLE' ? 'default' : 'outline'} onClick={() => setGeofenceShape('CIRCLE')}>
                      Radius circle
                    </Button>
                  </div>
                  {shape === 'CIRCLE' && (
                    <div className="space-y-3">
                      <div>
                        <p className="mb-2 text-sm font-medium">Radius</p>
                        <div className="flex flex-wrap gap-2">
                          {[5,10,15,20,25,30,35,40,45,50].map((option) => (
                            <Button key={option} type="button" size="sm" variant={radius === option ? 'default' : 'outline'} onClick={() => setRadiusValue(option)}>
                              {option}m
                            </Button>
                          ))}
                        </div>
                      </div>
                      <label className="block max-w-xs space-y-1 text-sm font-medium">
                        Custom radius
                        <Input
                          type="number"
                          min={5}
                          max={50}
                          value={customRadius}
                          onChange={(event) => {
                            setCustomRadius(event.target.value);
                            const value = Number(event.target.value);
                            if (value >= 5 && value <= 50) setRadiusValue(value);
                          }}
                        />
                      </label>
                    </div>
                  )}
                  <GeofenceMap value={{ ...location, shape, radius }} onChange={(next) => setLocation({ ...next, shape, radius })} />
                  <p className="text-sm text-muted-foreground">
                    {shape === 'POLYGON'
                      ? `Selected boundary points: ${location.points.length}/4`
                      : `Selected geofence radius: ${radius} metres`}
                  </p>
                </>
              )}
            </div>
          )}

          {confirmLocation && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
              Location or geofence change confirmed. Click Save Changes again to persist it.
            </div>
          )}
          {confirmActiveChange && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
              Future attendance sessions and verification results will use these settings. Historical records remain unchanged.
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>

        <footer className="sticky bottom-0 flex justify-end gap-2 border-t border-border bg-background p-5">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="button" onClick={() => void submit()} disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</Button>
        </footer>
      </section>
    </div>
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
  const [kind, setKind] = useState<'CLASS' | 'EVENT'>('CLASS');
  const [branch, setBranch] = useState('');
  const [semester, setSemester] = useState('');
  const [section, setSection] = useState('');
  const [eventName, setEventName] = useState('');
  const [eventDescription, setEventDescription] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [venue, setVenue] = useState('');
  const [identifierType, setIdentifierType] = useState('Registration ID');
  const [customIdentifierLabel, setCustomIdentifierLabel] = useState('');
  const [students, setStudents] = useState<StudentFormEntry[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkEnrollmentText, setBulkEnrollmentText] = useState('');
  const [bulkNameText, setBulkNameText] = useState('');
  const [bulkError, setBulkError] = useState('');
  const [bulkIssues, setBulkIssues] = useState<string[]>([]);
  const [studentValidationErrors, setStudentValidationErrors] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState('');
  const [checkingEnrollments, setCheckingEnrollments] = useState(false);
  const [generatingStudents, setGeneratingStudents] = useState(false);
  const [geofencingEnabled, setGeofencingEnabled] = useState(false);
  const [geofenceLocation, setGeofenceLocation] = useState<GeofenceValue>({
    shape: 'POLYGON',
    latitude: null,
    longitude: null,
    points: [],
    radius: 50,
  });
  const nextStudentId = useRef(0);

  const isBusy = saving || checkingEnrollments || generatingStudents;

  const generateStudents = async () => {
    setBulkError('');
    setBulkIssues([]);
    setStudentValidationErrors([]);
    const enrollmentLines = getNonEmptyLines(bulkEnrollmentText);
    const nameLines = getNonEmptyLines(bulkNameText);

    if (enrollmentLines.length !== nameLines.length) {
      setBulkError(
        `The columns have different numbers of entries (${enrollmentLines.length} enrollment numbers and ${nameLines.length} names). Add or remove lines so they match. No students were generated.`
      );
      return;
    }
    if (enrollmentLines.length === 0) {
      setBulkError('Paste at least one enrollment number and one student name.');
      return;
    }
    if (enrollmentLines.length > 1000) {
      setBulkError('A class can contain at most 1000 student rows.');
      return;
    }

    const normalizeIdentifier = (value: string) =>
      kind === 'CLASS' ? value.trim().toUpperCase() : value.trim();
    const identifierKey = (value: string) =>
      kind === 'CLASS' ? value.toUpperCase() : value.toLowerCase();
    const normalizedEnrollments = enrollmentLines.map(({ value }) => normalizeIdentifier(value));
    const enrollmentLineNumbers = new Map<string, number[]>();
    normalizedEnrollments.forEach((enrollmentNo, index) => {
      const key = identifierKey(enrollmentNo);
      const positions = enrollmentLineNumbers.get(key) || [];
      positions.push(enrollmentLines[index].lineNumber);
      enrollmentLineNumbers.set(key, positions);
    });

    setGeneratingStudents(true);
    try {
      const response = kind === 'CLASS'
        ? await api.post<{ enrollmentNumbers: string[] }>(
            '/classes/students/check-enrollments',
            { enrollmentNumbers: normalizedEnrollments }
          )
        : null;
      const existingEnrollments = new Set(
        (response?.data.enrollmentNumbers || []).map((enrollmentNo) => enrollmentNo.trim().toUpperCase())
      );
      const currentEnrollments = new Set(
        students.map(({ enrollmentNo }) => identifierKey(enrollmentNo.trim())).filter(Boolean)
      );
      const issues: string[] = [];
      const validStudents: Array<{ name: string; enrollmentNo: string }> = [];

      enrollmentLines.forEach((enrollmentLine, index) => {
        const enrollmentNo = normalizedEnrollments[index];
        const name = nameLines[index].value.replace(/\s+/g, ' ');
        const key = identifierKey(enrollmentNo);
        const repeatedLines = enrollmentLineNumbers.get(key) || [];

        if (repeatedLines.length > 1) {
          if (repeatedLines[0] === enrollmentLine.lineNumber) {
            issues.push(
              `${kind === 'CLASS' ? 'Enrollment number' : (identifierType === 'Custom Identifier' ? customIdentifierLabel || 'Identifier' : identifierType)} ${enrollmentNo} is duplicated on pasted lines ${repeatedLines.join(', ')}; all copies were skipped.`
            );
          }
          return;
        }
        if (enrollmentNo.length > 120) {
          issues.push(`Identifier on line ${enrollmentLine.lineNumber} exceeds 120 characters.`);
          return;
        }
        if (
          kind === 'EVENT' &&
          identifierType === 'Email Address' &&
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(enrollmentNo)
        ) {
          issues.push(`Email address on line ${enrollmentLine.lineNumber} is invalid.`);
          return;
        }
        if (name.length < 2 || name.length > 120) {
          issues.push(`Student name on line ${nameLines[index].lineNumber} must contain 2–120 characters.`);
          return;
        }
        if (currentEnrollments.has(key)) {
          issues.push(
            `Identifier ${enrollmentNo} on line ${enrollmentLine.lineNumber} is already in this form.`
          );
          return;
        }
        if (kind === 'CLASS' && existingEnrollments.has(enrollmentNo.toUpperCase())) {
          issues.push(
            `Enrollment number ${enrollmentNo} on line ${enrollmentLine.lineNumber} already exists in the database.`
          );
          return;
        }

        validStudents.push({ name: name.toUpperCase(), enrollmentNo });
        currentEnrollments.add(key);
      });

      const availableSlots = Math.max(0, 1000 - students.length);
      if (validStudents.length > availableSlots) {
        issues.push(`Only the first ${availableSlots} valid rows fit within the 1000-student class limit.`);
      }
      const rowsToAdd = validStudents.slice(0, availableSlots).map(({ name, enrollmentNo }) => ({
        id: nextStudentId.current++,
        name,
        enrollmentNo,
      }));
      if (rowsToAdd.length > 0) {
        setStudents((current) => [...current, ...rowsToAdd]);
      }
      setBulkIssues(issues);
      if (rowsToAdd.length === 0 && issues.length === 0) {
        setBulkError('No valid student rows were found.');
      }
    } catch (requestError) {
      setBulkError(
        `Unable to validate identifiers. No participants were generated. ${getErrorMessage(requestError, 'Try again.')}`
      );
    } finally {
      setGeneratingStudents(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError('');
    setStudentValidationErrors([]);

    if (geofencingEnabled && geofenceLocation.shape === 'POLYGON' &&
      geofenceLocation.points.length !== 4) {
      setSubmitError(`Select exactly four geofence boundary points before saving the ${kind === 'EVENT' ? 'event' : 'class'}.`);
      return;
    }
    if (geofencingEnabled && geofenceLocation.shape === 'CIRCLE' &&
      (geofenceLocation.latitude === null || geofenceLocation.longitude === null)) {
      setSubmitError(`Select a geofence center before saving the ${kind === 'EVENT' ? 'event' : 'class'}.`);
      return;
    }
    if (kind === 'EVENT' && eventName.trim().length < 2) {
      setSubmitError('Enter an event name with at least 2 characters.');
      return;
    }

    const validationErrors: string[] = [];
    const enrollmentPositions = new Map<string, number[]>();
    students.forEach((student, index) => {
      const enrollmentNo = kind === 'CLASS'
        ? student.enrollmentNo.trim().toUpperCase()
        : student.enrollmentNo.trim();
      const identifierKey = kind === 'CLASS' ? enrollmentNo : enrollmentNo.toLowerCase();
      const name = student.name.trim();
      if (!enrollmentNo) validationErrors.push(
        kind === 'CLASS'
          ? `Student row ${index + 1} needs an enrollment number.`
          : `Participant row ${index + 1} needs an identifier.`
      );
      if (enrollmentNo.length > 120) validationErrors.push(`Identifier in row ${index + 1} exceeds 120 characters.`);
      if (name.length < 2 || name.length > 120) {
        validationErrors.push(`Student name in row ${index + 1} must contain 2–120 characters.`);
      }
      if (enrollmentNo) {
        const positions = enrollmentPositions.get(identifierKey) || [];
        positions.push(index + 1);
        enrollmentPositions.set(identifierKey, positions);
      }
    });
    enrollmentPositions.forEach((positions, enrollmentNo) => {
      if (positions.length > 1) {
        validationErrors.push(`Identifier ${enrollmentNo} is duplicated in rows ${positions.join(', ')}.`);
      }
    });
    if (validationErrors.length > 0) {
      setStudentValidationErrors(validationErrors);
      return;
    }

    if (kind === 'CLASS' && students.length > 0) {
      setCheckingEnrollments(true);
      try {
        const response = await api.post<{ enrollmentNumbers: string[] }>(
          '/classes/students/check-enrollments',
          { enrollmentNumbers: students.map(({ enrollmentNo }) => enrollmentNo.trim().toUpperCase()) }
        );
        const existingEnrollments = new Set(
          response.data.enrollmentNumbers.map((enrollmentNo) => enrollmentNo.trim().toUpperCase())
        );
        const existingRows = students.flatMap((student, index) => {
          const enrollmentNo = student.enrollmentNo.trim().toUpperCase();
          return existingEnrollments.has(enrollmentNo)
            ? [`Enrollment number ${enrollmentNo} in row ${index + 1} already exists in the database.`]
            : [];
        });
        if (existingRows.length > 0) {
          setStudentValidationErrors(existingRows);
          return;
        }
      } catch (requestError) {
        setSubmitError(
          `Unable to check enrollment numbers against the database. No class was saved. ${getErrorMessage(requestError, 'Try again.')}`
        );
        return;
      } finally {
        setCheckingEnrollments(false);
      }
    }

    const currentYear = new Date().getFullYear();
    try {
      await onSave({
        kind,
        collegeName: import.meta.env.VITE_COLLEGE_NAME?.trim() || 'College',
        branch: branch.trim().toUpperCase(),
        semester: semester.trim().toUpperCase(),
        section: section.trim().toUpperCase(),
        academicYear: `${currentYear}-${currentYear + 1}`,
        students: students.map(({ name, enrollmentNo }) => ({
          name: name.trim().toUpperCase(),
          enrollmentNo: kind === 'CLASS'
            ? enrollmentNo.trim().toUpperCase()
            : enrollmentNo.trim(),
        })),
        ...(kind === 'EVENT'
          ? {
              eventName: eventName.trim(),
              eventDescription: eventDescription.trim(),
              eventDate,
              venue: venue.trim(),
              identifierType,
              ...(identifierType === 'Custom Identifier'
                ? { customIdentifierLabel: customIdentifierLabel.trim() }
                : {}),
            }
          : {}),
        geofencing: {
          enabled: geofencingEnabled,
          shape: geofenceLocation.shape,
          ...(geofencingEnabled
            ? geofenceLocation.shape === 'POLYGON'
              ? { points: geofenceLocation.points, radius: 50 }
              : geofenceLocation.latitude !== null && geofenceLocation.longitude !== null
                ? {
                    latitude: geofenceLocation.latitude,
                    longitude: geofenceLocation.longitude,
                    radius: 50,
                  }
                : { radius: 50 }
            : { radius: 50 }),
        },
      });
    } catch (requestError) {
      setSubmitError(getErrorMessage(requestError, 'Unable to save class.'));
    }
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
            <h2 id="create-db-class-title" className="text-xl font-semibold">Create {kind === 'EVENT' ? 'event' : 'class'}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Classes and events are available to all teachers.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onClose} disabled={isBusy}>Close</Button>
        </header>
        <form onSubmit={submit} className="space-y-5 p-5">
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1" role="group" aria-label="Create class or event">
            {(['CLASS', 'EVENT'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={kind === option}
                onClick={() => {
                  setKind(option);
                  setSubmitError('');
                  setStudentValidationErrors([]);
                  setBulkError('');
                  setBulkIssues([]);
                }}
                disabled={isBusy}
                className={`rounded-md px-4 py-2 text-sm font-medium transition-colors ${
                  kind === option ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {option === 'CLASS' ? 'Class' : 'Event'}
              </button>
            ))}
          </div>

          {kind === 'CLASS' ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1.5 text-sm font-medium">
              Branch
              <Input value={branch} onChange={(event) => setBranch(event.target.value.toUpperCase())} required maxLength={120} disabled={isBusy} />
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              Semester
              <Input value={semester} onChange={(event) => setSemester(event.target.value.toUpperCase())} placeholder="e.g. 5" required maxLength={40} disabled={isBusy} />
            </label>
            <label className="space-y-1.5 text-sm font-medium">
              Section
              <Input value={section} onChange={(event) => setSection(event.target.value.toUpperCase())} placeholder="e.g. A" required maxLength={40} disabled={isBusy} />
            </label>
          </div>
          ) : (
            <section className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
                Event Name
                <Input
                  value={eventName}
                  onChange={(event) => setEventName(event.target.value)}
                  placeholder="e.g. Annual Tech Fest"
                  required
                  minLength={2}
                  maxLength={160}
                  disabled={isBusy}
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium sm:col-span-2">
                Event Description <span className="font-normal text-muted-foreground">(optional)</span>
                <textarea
                  className="min-h-20 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={eventDescription}
                  onChange={(event) => setEventDescription(event.target.value)}
                  maxLength={1000}
                  disabled={isBusy}
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Event Date <span className="font-normal text-muted-foreground">(optional)</span>
                <Input type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)} disabled={isBusy} />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Venue <span className="font-normal text-muted-foreground">(optional)</span>
                <Input value={venue} onChange={(event) => setVenue(event.target.value)} maxLength={160} disabled={isBusy} />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Participant Identifier
                <select
                  className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm"
                  value={identifierType}
                  onChange={(event) => setIdentifierType(event.target.value)}
                  disabled={isBusy}
                >
                  {['Email Address', 'Mobile Number', 'Registration ID', 'Employee ID', 'Roll Number', 'Custom Identifier'].map((option) => (
                    <option key={option} value={option}>{option}</option>
                  ))}
                </select>
              </label>
              {identifierType === 'Custom Identifier' && (
                <label className="space-y-1.5 text-sm font-medium">
                  Custom Identifier Label
                  <Input
                    value={customIdentifierLabel}
                    onChange={(event) => setCustomIdentifierLabel(event.target.value)}
                    placeholder="e.g. Visitor ID"
                    required
                    maxLength={80}
                    disabled={isBusy}
                  />
                </label>
              )}
            </section>
          )}

          <section className="space-y-3 border-t border-border pt-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold">Location & GPS Geofencing</h3>
                <p className="text-xs text-muted-foreground">
                  Limit attendance to a selected circle or four-point map boundary. Polygon corners must fit within 100 metres of each other.
                </p>
              </div>
              <label className="flex shrink-0 items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={geofencingEnabled}
                  onChange={(event) => setGeofencingEnabled(event.target.checked)}
                  disabled={isBusy}
                  className="h-4 w-4 rounded border-input"
                />
                Enable geofencing
              </label>
            </div>
            {geofencingEnabled && (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant={geofenceLocation.shape === 'POLYGON' ? 'default' : 'outline'}
                    onClick={() => setGeofenceLocation((current) => ({ ...current, shape: 'POLYGON' }))}
                  >
                    Four-point boundary
                  </Button>
                  <Button
                    type="button"
                    variant={geofenceLocation.shape === 'CIRCLE' ? 'default' : 'outline'}
                    onClick={() => setGeofenceLocation((current) => ({ ...current, shape: 'CIRCLE' }))}
                  >
                    Radius circle
                  </Button>
                </div>
                <GeofenceMap
                  value={geofenceLocation}
                  onChange={(next) => setGeofenceLocation({ ...next, radius: 50 })}
                />
                {geofenceLocation.shape === 'CIRCLE' && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="space-y-1 text-xs font-medium">
                      Latitude
                      <Input value={geofenceLocation.latitude?.toFixed(6) ?? ''} readOnly placeholder="Not selected" />
                    </label>
                    <label className="space-y-1 text-xs font-medium">
                      Longitude
                      <Input value={geofenceLocation.longitude?.toFixed(6) ?? ''} readOnly placeholder="Not selected" />
                    </label>
                    <label className="space-y-1 text-xs font-medium">
                      Geofence radius
                      <Input value="50 metres" readOnly />
                    </label>
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">{kind === 'EVENT' ? 'Participants' : 'Students'}</h3>
                <p className="text-xs text-muted-foreground">
                  Add {kind === 'EVENT' ? 'participants' : 'students'} now, or leave this section empty and add them later.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isBusy || students.length >= 1000}
                  onClick={() => {
                    const student = {
                      id: nextStudentId.current++,
                      name: '',
                      enrollmentNo: '',
                    };
                    setStudents((current) => [...current, student]);
                    setStudentValidationErrors([]);
                  }}
                >
                  <UserPlus className="h-4 w-4" />
                  Add {kind === 'EVENT' ? 'participant' : 'student'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isBusy}
                  aria-expanded={bulkOpen}
                  onClick={() => {
                    setBulkOpen((open) => !open);
                    setBulkError('');
                    setBulkIssues([]);
                  }}
                >
                  Bulk Add Students
                </Button>
              </div>
            </div>
            {bulkOpen && (
              <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-3">
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="space-y-1.5 text-sm font-medium">
                    {kind === 'EVENT'
                      ? (identifierType === 'Custom Identifier' ? customIdentifierLabel || 'Identifier' : identifierType)
                      : 'Enrollment Numbers'}
                    <textarea
                      className="min-h-48 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={bulkEnrollmentText}
                      disabled={isBusy}
                      onChange={(event) => {
                        setBulkEnrollmentText(event.target.value);
                        setBulkError('');
                        setBulkIssues([]);
                      }}
                      placeholder={kind === 'EVENT'
                        ? 'VISITOR-101\nparticipant@example.com\nREG/2026/001'
                        : '0133CS241001\n0133CS241002\n0133CS241003'}
                    />
                  </label>
                  <label className="space-y-1.5 text-sm font-medium">
                    {kind === 'EVENT' ? 'Participant Names' : 'Student Names'}
                    <textarea
                      className="min-h-48 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      value={bulkNameText}
                      disabled={isBusy}
                      onChange={(event) => {
                        setBulkNameText(event.target.value);
                        setBulkError('');
                        setBulkIssues([]);
                      }}
                      placeholder={'Rahul Sharma\nAman Verma\nPriya Singh'}
                    />
                  </label>
                </div>
                <p className="text-xs text-muted-foreground">
                  Paste one value per line. Blank lines are ignored; each identifier is paired with the {kind === 'EVENT' ? 'participant' : 'student'} name on the same line.
                </p>
                {bulkError && <p role="alert" className="text-sm text-destructive">{bulkError}</p>}
                {bulkIssues.length > 0 && (
                  <ul role="alert" className="list-inside list-disc space-y-1 text-sm text-destructive">
                    {bulkIssues.map((issue, index) => <li key={`${index}:${issue}`}>{issue}</li>)}
                  </ul>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isBusy}
                    onClick={() => setBulkOpen(false)}
                  >
                    Done
                  </Button>
                  <Button type="button" size="sm" onClick={() => void generateStudents()} disabled={isBusy}>
                    {generatingStudents ? 'Checking and generating…' : `Generate ${kind === 'EVENT' ? 'Participants' : 'Students'}`}
                  </Button>
                </div>
              </div>
            )}
            {studentValidationErrors.length > 0 && (
              <ul role="alert" className="list-inside list-disc space-y-1 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                {studentValidationErrors.map((issue, index) => <li key={`${index}:${issue}`}>{issue}</li>)}
              </ul>
            )}
            {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
            {students.map((student, index) => (
              <div key={student.id} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1fr_auto]">
                <label className="space-y-1 text-xs font-medium">
                  {kind === 'EVENT' ? 'Participant name' : 'Student name'}
                  <Input
                    value={student.name}
                    disabled={isBusy}
                    onChange={(event) =>
                      setStudents((current) =>
                        current.map((item) =>
                          item.id === student.id
                            ? { ...item, name: event.target.value.toUpperCase() }
                            : item
                        )
                      )
                    }
                    onBlur={() => setStudentValidationErrors([])}
                    required
                    maxLength={120}
                  />
                </label>
                <label className="space-y-1 text-xs font-medium">
                  {kind === 'EVENT'
                    ? (identifierType === 'Custom Identifier' ? customIdentifierLabel || 'Identifier' : identifierType)
                    : 'Enrollment number'}
                  <Input
                    type={kind === 'EVENT' && identifierType === 'Email Address' ? 'email' : 'text'}
                    value={student.enrollmentNo}
                    disabled={isBusy}
                    onChange={(event) =>
                      setStudents((current) =>
                        current.map((item) =>
                          item.id === student.id
                            ? { ...item, enrollmentNo: kind === 'CLASS' ? event.target.value.toUpperCase() : event.target.value }
                            : item
                        )
                      )
                    }
                    onBlur={() => setStudentValidationErrors([])}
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
                  disabled={isBusy}
                  onClick={() =>
                    {
                      setStudents((current) => current.filter((item) => item.id !== student.id));
                      setStudentValidationErrors([]);
                    }
                  }
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </section>

          <footer className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={onClose} disabled={isBusy}>Cancel</Button>
            <Button type="submit" disabled={isBusy}>
              {saving ? 'Saving…' : checkingEnrollments ? 'Checking enrollment numbers…' : `Save ${kind === 'EVENT' ? 'Event' : 'Class'}`}
            </Button>
          </footer>
        </form>
      </section>
    </div>
  );
}
