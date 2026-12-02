import { FormEvent, useEffect, useState } from 'react';
import {
  ChevronDown,
  Plus,
  School,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import {
  ClassRecord,
  readLocalClasses,
  writeLocalClasses,
} from '@/lib/localClasses';

type DeleteTarget =
  | { kind: 'class'; classId: string; label: string }
  | { kind: 'student'; classId: string; studentId: string; label: string };

function createId() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

function normalize(value: string) {
  return value.trim().toLocaleLowerCase();
}

export function ClassesPage() {
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [storageReady, setStorageReady] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [showSections, setShowSections] = useState(false);
  const [expandedClassIds, setExpandedClassIds] = useState<Set<string>>(
    () => new Set()
  );

  useEffect(() => {
    try {
      setClasses(readLocalClasses());
    } catch (error) {
      setStorageError(
        error instanceof Error ? error.message : 'Unable to load saved classes.'
      );
    } finally {
      setStorageReady(true);
    }
  }, []);

  const commitClasses = (updatedClasses: ClassRecord[]) => {
    try {
      writeLocalClasses(updatedClasses);
      setClasses(updatedClasses);
      setStorageError('');
      return true;
    } catch {
      setStorageError('Unable to save this class in browser storage. Check available storage and try again.');
      return false;
    }
  };

  const saveClass = (record: ClassRecord) => {
    if (commitClasses([record, ...classes])) {
      setWizardOpen(false);
    }
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const updatedClasses =
      deleteTarget.kind === 'class'
        ? classes.filter((classRecord) => classRecord.id !== deleteTarget.classId)
        : classes.map((classRecord) =>
            classRecord.id === deleteTarget.classId
              ? {
                  ...classRecord,
                  students: classRecord.students.filter(
                    (student) => student.id !== deleteTarget.studentId
                  ),
                }
              : classRecord
          );
    if (commitClasses(updatedClasses)) {
      if (deleteTarget.kind === 'class') {
        setExpandedClassIds((current) => {
          const next = new Set(current);
          next.delete(deleteTarget.classId);
          return next;
        });
      }
      setDeleteTarget(null);
    }
  };

  const totalStudents = classes.reduce(
    (total, classRecord) => total + classRecord.students.length,
    0
  );
  const toggleClass = (classId: string) => {
    setExpandedClassIds((current) => {
      const next = new Set(current);
      if (next.has(classId)) next.delete(classId);
      else next.add(classId);
      return next;
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Classes</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Create a class with a branch and section.
          </p>
        </div>
        <Button
          onClick={() => setWizardOpen(true)}
          disabled={!storageReady || Boolean(storageError)}
        >
          <Plus className="h-4 w-4" />
          Create class
        </Button>
      </div>

      {storageError && (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {storageError}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <SummaryCard
          label="Sections"
          value={classes.length}
          icon={School}
          onClick={() => setShowSections((current) => !current)}
          expanded={showSections}
        />
        <SummaryCard
          label="Students added"
          value={totalStudents}
          icon={Users}
        />
      </div>

      {classes.length === 0 ? (
        <EmptyState
          icon={School}
          title="No classes yet"
          description="Create your first class by entering its branch and section."
          action={
            <Button
              onClick={() => setWizardOpen(true)}
              disabled={!storageReady || Boolean(storageError)}
            >
              <Plus className="h-4 w-4" />
              Create class
            </Button>
          }
        />
      ) : showSections ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {classes.map((classRecord) => (
            <Card key={classRecord.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="min-w-0">
                  <CardTitle>
                    <button
                      type="button"
                      aria-expanded={expandedClassIds.has(classRecord.id)}
                      aria-controls={`class-students-${classRecord.id}`}
                      onClick={() => toggleClass(classRecord.id)}
                      className="rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {classRecord.branch}
                      <span className="mx-2 text-muted-foreground">·</span>
                      Section {classRecord.section}
                    </button>
                  </CardTitle>
                  <CardDescription className="mt-2">
                    Created {new Date(classRecord.createdAt).toLocaleDateString()}
                  </CardDescription>
                  <button
                    type="button"
                    aria-expanded={expandedClassIds.has(classRecord.id)}
                    aria-controls={`class-students-${classRecord.id}`}
                    onClick={() => toggleClass(classRecord.id)}
                    className="mt-2 rounded-sm text-left text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Click to {expandedClassIds.has(classRecord.id) ? 'hide' : 'view'} students
                  </button>
                </div>
                <span className="flex shrink-0 items-center gap-2">
                  <Badge variant="secondary">
                    {classRecord.students.length} {classRecord.students.length === 1 ? 'student' : 'students'}
                  </Badge>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${classRecord.branch} section ${classRecord.section}`}
                    title="Delete class"
                    disabled={Boolean(storageError)}
                    onClick={() =>
                      setDeleteTarget({
                        kind: 'class',
                        classId: classRecord.id,
                        label: `${classRecord.branch} · Section ${classRecord.section}`,
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                  <button
                    type="button"
                    aria-label={`Toggle ${classRecord.branch} section ${classRecord.section} students`}
                    aria-expanded={expandedClassIds.has(classRecord.id)}
                    aria-controls={`class-students-${classRecord.id}`}
                    onClick={() => toggleClass(classRecord.id)}
                    className="rounded-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronDown
                      className={`h-4 w-4 transition-transform ${
                        expandedClassIds.has(classRecord.id) ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </span>
              </CardHeader>
              <CardContent
                id={`class-students-${classRecord.id}`}
                hidden={!expandedClassIds.has(classRecord.id)}
              >
                  {classRecord.students.length === 0 ? (
                    <p className="rounded-lg bg-muted px-3 py-4 text-sm text-muted-foreground">
                      No students have been added to this class.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[360px] text-left text-sm">
                        <thead className="border-b border-border text-xs text-muted-foreground">
                          <tr>
                            <th className="px-3 py-2 font-medium">Student name</th>
                            <th className="px-3 py-2 font-medium">Enrollment no.</th>
                            <th className="px-3 py-2 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {classRecord.students.map((student) => (
                            <tr key={student.id} className="border-b border-border last:border-0">
                              <td className="px-3 py-2.5 font-medium">{student.name}</td>
                              <td className="px-3 py-2.5 text-muted-foreground">{student.enrollmentNo}</td>
                              <td className="px-3 py-1.5 text-right">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Delete student ${student.name}`}
                                  title="Delete student"
                                  disabled={Boolean(storageError)}
                                  onClick={() =>
                                    setDeleteTarget({
                                      kind: 'student',
                                      classId: classRecord.id,
                                      studentId: student.id,
                                      label: student.name,
                                    })
                                  }
                                >
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
          Click the Sections card above to view your classes.
        </div>
      )}

      {wizardOpen && (
        <ClassWizard
          classes={classes}
          onClose={() => setWizardOpen(false)}
          onSave={saveClass}
        />
      )}
      {deleteTarget && (
        <DeleteConfirmation
          target={deleteTarget}
          error={storageError}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}

function DeleteConfirmation({
  target,
  error,
  onCancel,
  onConfirm,
}: {
  target: DeleteTarget;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onCancel]);

  const isClass = target.kind === 'class';
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-confirmation-title"
        className="w-full max-w-md rounded-2xl border border-border bg-background shadow-2xl"
      >
        <div className="space-y-3 p-5 sm:p-6">
          <h2 id="delete-confirmation-title" className="text-lg font-semibold">
            Delete {isClass ? 'class' : 'student'}?
          </h2>
          <p className="text-sm text-muted-foreground">
            Delete{' '}
            <span className="font-medium text-foreground">{target.label}</span>
            {isClass ? ' and all students in this class' : ''} from browser
            storage? Previously saved attendance records will remain.
          </p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <footer className="flex justify-end gap-2 border-t border-border p-5 sm:p-6">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={Boolean(error)}
            onClick={onConfirm}
          >
            Delete {isClass ? 'class' : 'student'}
          </Button>
        </footer>
      </section>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  icon: Icon,
  onClick,
  expanded,
}: {
  label: string;
  value: number;
  icon: typeof School;
  onClick?: () => void;
  expanded?: boolean;
}) {
  const content = (
    <div className="flex items-center justify-between p-5">
      <div>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold">{value}</p>
        {onClick && (
          <p className="mt-1 text-xs text-muted-foreground">
            {expanded ? 'Click to hide sections' : 'Click to view sections'}
          </p>
        )}
      </div>
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <Icon className="h-5 w-5" />
      </div>
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        aria-expanded={Boolean(expanded)}
        onClick={onClick}
        className="w-full overflow-hidden rounded-xl border border-border bg-card text-left text-card-foreground shadow-soft transition-shadow hover:shadow-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {content}
      </button>
    );
  }

  return (
    <Card>
      <CardContent className="p-0">{content}</CardContent>
    </Card>
  );
}

function ClassWizard({
  classes,
  onClose,
  onSave,
}: {
  classes: ClassRecord[];
  onClose: () => void;
  onSave: (record: ClassRecord) => void;
}) {
  const [branch, setBranch] = useState('');
  const [section, setSection] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!branch.trim() || !section.trim()) {
      setError('Enter both a branch and section to continue.');
      return;
    }
    const duplicate = classes.some(
      (classRecord) =>
        normalize(classRecord.branch) === normalize(branch) &&
        normalize(classRecord.section) === normalize(section)
    );
    if (duplicate) {
      setError('A class with this branch and section already exists.');
      return;
    }
    setError('');

    onSave({
      id: createId(),
      branch: branch.trim(),
      section: section.trim(),
      students: [],
      createdAt: new Date().toISOString(),
    });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm sm:p-6"
      role="presentation"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-class-title"
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-background shadow-2xl"
      >
        <header className="flex items-start justify-between border-b border-border p-5 sm:p-6">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-primary">
              Create class
            </p>
            <h2 id="create-class-title" className="mt-1 text-xl font-semibold">
              Class details
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Choose the class branch and section.
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Close create class"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </header>

        <form onSubmit={handleSubmit}>
          <div className="space-y-5 p-5 sm:p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-medium">
                Branch
                <Input
                  autoFocus
                  placeholder="e.g. Computer Science"
                  value={branch}
                  onChange={(event) => {
                    setBranch(event.target.value);
                    setError('');
                  }}
                  maxLength={100}
                  required
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium">
                Section
                <Input
                  placeholder="e.g. A"
                  value={section}
                  onChange={(event) => {
                    setSection(event.target.value);
                    setError('');
                  }}
                  maxLength={40}
                  required
                />
              </label>
            </div>

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>

          <footer className="flex justify-end gap-2 border-t border-border p-5 sm:p-6">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Create class</Button>
          </footer>
        </form>
      </section>
    </div>
  );
}
