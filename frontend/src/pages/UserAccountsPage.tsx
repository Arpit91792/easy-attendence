import { FormEvent, Fragment, useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { RefreshCw, Trash2, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { api } from '@/lib/api';

type AccountRole = 'TEACHER';

interface Account {
  id: string;
  name: string;
  email: string;
  role: AccountRole;
  isActive: boolean;
}

export function UserAccountsPage({ role }: { role: AccountRole }) {
  const title = 'Teacher accounts';
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordAccountId, setPasswordAccountId] = useState<string | null>(null);
  const [newTeacherPassword, setNewTeacherPassword] = useState('');
  const [confirmTeacherPassword, setConfirmTeacherPassword] = useState('');
  const [savingTeacherPassword, setSavingTeacherPassword] = useState(false);
  const [confirmDeleteAccountId, setConfirmDeleteAccountId] = useState<string | null>(null);
  const [deletingAccountId, setDeletingAccountId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await api.get<{ users: Account[] }>('/users', {
        params: { role },
      });
      setAccounts(response.data.users);
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to load accounts.'
          : 'Unable to load accounts.'
      );
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const createAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setSaving(true);
    try {
      await api.post('/users', { name, email, password, role });
      setName('');
      setEmail('');
      setPassword('');
      setNotice(`${title.slice(0, -1)} created.`);
      await loadAccounts();
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to create account.'
          : 'Unable to create account.'
      );
    } finally {
      setSaving(false);
    }
  };

  const setAccountStatus = async (account: Account) => {
    setError('');
    setNotice('');
    const shouldBlock = account.isActive;
    try {
      await api.patch(`/users/${account.id}/status`, {
        isActive: !shouldBlock,
      });
      setNotice(`Teacher ${shouldBlock ? 'blocked' : 'unblocked'}.`);
      await loadAccounts();
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to update account.'
          : 'Unable to update account.'
      );
    }
  };

  const deleteTeacher = async (account: Account) => {
    setError('');
    setNotice('');
    setDeletingAccountId(account.id);
    try {
      await api.delete(`/users/${account.id}`);
      setConfirmDeleteAccountId(null);
      if (passwordAccountId === account.id) {
        setPasswordAccountId(null);
        setNewTeacherPassword('');
        setConfirmTeacherPassword('');
      }
      setNotice('Teacher account deleted.');
      await loadAccounts();
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to delete teacher account.'
          : 'Unable to delete teacher account.'
      );
    } finally {
      setDeletingAccountId(null);
    }
  };

  const changeTeacherPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!passwordAccountId) return;
    setError('');
    setNotice('');
    if (newTeacherPassword !== confirmTeacherPassword) {
      setError('The passwords do not match.');
      return;
    }
    setSavingTeacherPassword(true);
    try {
      await api.patch(`/users/${passwordAccountId}/password`, {
        newPassword: newTeacherPassword,
      });
      setNotice('Teacher password changed. Share the new password securely.');
      setPasswordAccountId(null);
      setNewTeacherPassword('');
      setConfirmTeacherPassword('');
    } catch (requestError) {
      setError(
        axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message || 'Unable to change teacher password.'
          : 'Unable to change teacher password.'
      );
    } finally {
      setSavingTeacherPassword(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-primary" />
            Create teacher login
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={createAccount} className="grid gap-3 md:grid-cols-2">
            <Input
              placeholder="Full name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              minLength={2}
              maxLength={120}
              required
            />
            <Input
              type="email"
              placeholder="Institutional email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              maxLength={254}
              required
            />
            <Input
              type="password"
              placeholder="Initial password (at least 6 characters)"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              minLength={6}
              maxLength={128}
              required
            />
            <Button type="submit" disabled={saving}>
              {saving ? 'Creating…' : 'Create account'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Accounts</CardTitle>
            <CardDescription>{accounts.length} records shown (up to 200)</CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadAccounts()}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          {(error || notice) && (
            <p
              role={error ? 'alert' : 'status'}
              className={`mb-4 text-sm ${error ? 'text-destructive' : 'text-emerald-600'}`}
            >
              {error || notice}
            </p>
          )}
          {loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading accounts…</p>
          ) : accounts.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No accounts have been created.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">Email</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((account) => (
                    <Fragment key={account.id}>
                      <tr className="border-b border-border last:border-0">
                        <td className="px-3 py-3 font-medium">{account.name}</td>
                        <td className="px-3 py-3 text-muted-foreground">{account.email}</td>
                        <td className="px-3 py-3">
                          <Badge variant={account.isActive ? 'success' : 'warning'}>
                            {account.isActive ? 'Active' : 'Blocked'}
                          </Badge>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={deletingAccountId === account.id}
                              onClick={() => void setAccountStatus(account)}
                            >
                              {account.isActive ? 'Block' : 'Unblock'}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={deletingAccountId === account.id}
                              onClick={() => {
                                setError('');
                                setNotice('');
                                setConfirmDeleteAccountId(null);
                                setPasswordAccountId((currentId) =>
                                  currentId === account.id ? null : account.id
                                );
                                setNewTeacherPassword('');
                                setConfirmTeacherPassword('');
                              }}
                            >
                              Change password
                            </Button>
                            {confirmDeleteAccountId === account.id ? (
                              <>
                                <span className="basis-full text-xs text-destructive">
                                  Permanently delete this account?
                                </span>
                                <Button
                                  variant="destructive"
                                  size="sm"
                                  disabled={deletingAccountId === account.id}
                                  onClick={() => void deleteTeacher(account)}
                                >
                                  {deletingAccountId === account.id
                                    ? 'Deleting…'
                                    : 'Confirm delete'}
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={deletingAccountId === account.id}
                                  onClick={() => setConfirmDeleteAccountId(null)}
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={deletingAccountId === account.id}
                                onClick={() => {
                                  setError('');
                                  setNotice('');
                                  setConfirmDeleteAccountId(account.id);
                                }}
                              >
                                <Trash2 className="h-4 w-4" />
                                Delete
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {passwordAccountId === account.id && (
                        <tr className="border-b border-border last:border-0">
                          <td colSpan={4} className="px-3 py-4">
                            <form
                              onSubmit={changeTeacherPassword}
                              className="flex flex-col gap-3 sm:flex-row sm:items-end"
                            >
                              <Input
                                type="password"
                                autoComplete="new-password"
                                aria-label={`New password for ${account.name}`}
                                placeholder="New password (at least 6 characters)"
                                value={newTeacherPassword}
                                onChange={(event) => setNewTeacherPassword(event.target.value)}
                                minLength={6}
                                maxLength={128}
                                required
                              />
                              <Input
                                type="password"
                                autoComplete="new-password"
                                aria-label={`Confirm new password for ${account.name}`}
                                placeholder="Confirm new password"
                                value={confirmTeacherPassword}
                                onChange={(event) => setConfirmTeacherPassword(event.target.value)}
                                minLength={6}
                                maxLength={128}
                                required
                              />
                              <div className="flex gap-2">
                                <Button type="submit" disabled={savingTeacherPassword}>
                                  {savingTeacherPassword ? 'Saving…' : 'Save password'}
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  disabled={savingTeacherPassword}
                                  onClick={() => {
                                    setPasswordAccountId(null);
                                    setNewTeacherPassword('');
                                    setConfirmTeacherPassword('');
                                  }}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </form>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
