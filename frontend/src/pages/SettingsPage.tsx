import { FormEvent, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import axios from 'axios';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';

export function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const minimumPasswordLength = 6;
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordMessage, setPasswordMessage] = useState('');
  const [passwordError, setPasswordError] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const changePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPasswordMessage('');
    setPasswordError(false);
    setSavingPassword(true);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setPasswordMessage('Password updated. Please sign in again.');
      setCurrentPassword('');
      setNewPassword('');
      await logout();
      navigate('/login', { replace: true });
    } catch (error) {
      setPasswordError(true);
      setPasswordMessage(
        axios.isAxiosError<{ message?: string }>(error)
          ? error.response?.data?.message || 'Unable to update password.'
          : 'Unable to update password.'
      );
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage your account details, password, and workspace appearance.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Account profile</CardTitle>
            <CardDescription>Your signed-in account details.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">User name</p>
              <p className="mt-1 text-sm font-medium">{user?.name || 'Unavailable'}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">User ID</p>
              <p className="mt-1 break-all font-mono text-sm">{user?.id || 'Unavailable'}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Email</p>
              <p className="mt-1 break-all text-sm">{user?.email || 'Unavailable'}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">Role</p>
              <p className="mt-1 text-sm">{user?.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Teacher'}</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Appearance</CardTitle>
            <CardDescription>
              Switch between light and dark workspace themes.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-3">
            <Button
              variant={theme === 'light' ? 'default' : 'outline'}
              onClick={() => setTheme('light')}
            >
              <Sun className="h-4 w-4" />
              Light Mode
            </Button>
            <Button
              variant={theme === 'dark' ? 'default' : 'outline'}
              onClick={() => setTheme('dark')}
            >
              <Moon className="h-4 w-4" />
              Dark Mode
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Change password</CardTitle>
            <CardDescription>
              Choose a new password with at least {minimumPasswordLength} characters. You will need to sign in again.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={changePassword} className="space-y-3">
              <Input
                type="password"
                autoComplete="current-password"
                placeholder="Current password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                required
              />
              <Input
                type="password"
                autoComplete="new-password"
                placeholder={`New password (at least ${minimumPasswordLength} characters)`}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                minLength={minimumPasswordLength}
                maxLength={128}
                required
              />
              {passwordMessage && (
                <p
                  role={passwordError ? 'alert' : 'status'}
                  className={passwordError ? 'text-xs text-destructive' : 'text-xs text-emerald-600'}
                >
                  {passwordMessage}
                </p>
              )}
              <Button type="submit" disabled={savingPassword}>
                {savingPassword ? 'Changing…' : 'Change password'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
