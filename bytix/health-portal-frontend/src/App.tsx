import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './App.css';

type Role = 'user' | 'doctor' | 'lab' | 'medicine';

type ApiError = {
  error?: string;
  detail?: string;
  message?: string;
};

type PendingAccount = {
  id: string;
  email: string;
  username?: string;
  role: Role;
  org_name?: string | null;
  org_id?: string | null;
  is_email_verified?: boolean;
  is_approved?: boolean;
};

type Tab = 'register' | 'verify' | 'login' | 'admin';

const API_BASE_URL = (() => {
  const raw = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5000';
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
})();

const roleOptions: { label: string; value: Role }[] = [
  { label: 'Patient / User', value: 'user' },
  { label: 'Doctor', value: 'doctor' },
  { label: 'Diagnostic Lab', value: 'lab' },
  { label: 'Medicine Vendor', value: 'medicine' },
];

const tabs: { id: Tab; label: string }[] = [
  { id: 'register', label: 'Register' },
  { id: 'verify', label: 'Verify OTP' },
  { id: 'login', label: 'Login' },
  { id: 'admin', label: 'Admin Review' },
];

const defaultRegisterForm = {
  role: 'user' as Role,
  username: '',
  email: '',
  password: '',
  confirmPassword: '',
  orgName: '',
  orgId: '',
};

const apiRequest = async <T,>(path: string, options: RequestInit): Promise<T> => {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
    ...options,
  });

  const data = (await response.json().catch(() => ({}))) as T & ApiError;
  if (!response.ok) {
    const message = data.error || data.detail || data.message || 'Unexpected error';
    throw new Error(message);
  }
  return data;
};

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('register');

  const [registerForm, setRegisterForm] = useState(defaultRegisterForm);
  const [registerStatus, setRegisterStatus] = useState<{ type: 'idle' | 'loading' | 'success' | 'error'; message: string }>({
    type: 'idle',
    message: '',
  });

  const [otpForm, setOtpForm] = useState({ email: '', otp: '' });
  const [otpStatus, setOtpStatus] = useState<{ type: 'idle' | 'loading' | 'success' | 'error'; message: string }>({
    type: 'idle',
    message: '',
  });

  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [loginStatus, setLoginStatus] = useState<{ type: 'idle' | 'loading' | 'success' | 'error'; message: string }>({
    type: 'idle',
    message: '',
  });
  const [loggedInUser, setLoggedInUser] = useState<{ username?: string; role?: string; email?: string } | null>(null);

  const [pendingAccounts, setPendingAccounts] = useState<PendingAccount[]>([]);
  const [pendingState, setPendingState] = useState<{ loading: boolean; error?: string }>({ loading: false });

  const showOrgFields = useMemo(() => registerForm.role !== 'user', [registerForm.role]);

  const updateRegisterField = (field: keyof typeof registerForm, value: string) => {
    setRegisterForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleRegister = async (event: React.FormEvent) => {
    event.preventDefault();
    setRegisterStatus({ type: 'loading', message: 'Submitting...' });

    const payload = {
      role: registerForm.role,
      username: registerForm.username.trim(),
      email: registerForm.email.trim().toLowerCase(),
      password: registerForm.password,
      confirm_password: registerForm.confirmPassword,
      org_name: showOrgFields ? registerForm.orgName.trim() || null : null,
      org_id: showOrgFields ? registerForm.orgId.trim() || null : null,
    };

    try {
      const result = await apiRequest<{ message?: string }>('/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setRegisterStatus({ type: 'success', message: result.message || 'Registration successful' });
      setRegisterForm(defaultRegisterForm);
    } catch (error) {
      setRegisterStatus({ type: 'error', message: (error as Error).message });
    }
  };

  const handleOtpVerify = async (event: React.FormEvent) => {
    event.preventDefault();
    setOtpStatus({ type: 'loading', message: 'Checking OTP...' });

    const payload = {
      email: otpForm.email.trim().toLowerCase(),
      otp: otpForm.otp.trim(),
    };

    try {
      const result = await apiRequest<{ message?: string }>('/verify-otp', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setOtpStatus({ type: 'success', message: result.message || 'OTP verified' });
      setOtpForm({ email: '', otp: '' });
    } catch (error) {
      setOtpStatus({ type: 'error', message: (error as Error).message });
    }
  };

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginStatus({ type: 'loading', message: 'Logging in...' });
    setLoggedInUser(null);

    try {
      const result = await apiRequest<{ message?: string; user?: { username?: string; role?: string; email?: string } }>('/login', {
        method: 'POST',
        body: JSON.stringify({
          email: loginForm.email.trim().toLowerCase(),
          password: loginForm.password,
        }),
      });
      setLoginStatus({ type: 'success', message: result.message || 'Login successful' });
      setLoggedInUser(result.user || null);
      setLoginForm({ email: '', password: '' });
    } catch (error) {
      setLoginStatus({ type: 'error', message: (error as Error).message });
    }
  };

  const loadPendingAccounts = useCallback(async () => {
    setPendingState({ loading: true });
    try {
      const result = await apiRequest<{ pending: PendingAccount[] }>('/admin/pending', { method: 'GET' });
      setPendingAccounts(result.pending || []);
      setPendingState({ loading: false });
    } catch (error) {
      setPendingState({ loading: false, error: (error as Error).message });
    }
  }, []);

  const handleApproval = async (email: string, approve: boolean) => {
    try {
      await apiRequest<{ message?: string }>('/admin/approve', {
        method: 'POST',
        body: JSON.stringify({ email, approve }),
      });
      await loadPendingAccounts();
    } catch (error) {
      setPendingState({ loading: false, error: (error as Error).message });
    }
  };

  useEffect(() => {
    if (activeTab === 'admin') {
      loadPendingAccounts();
    }
  }, [activeTab, loadPendingAccounts]);

  const renderStatus = (status: typeof registerStatus) => {
    if (status.type === 'idle') {
      return null;
    }

    return (
      <div className={`status ${status.type}`}>
        {status.message}
      </div>
    );
  };

  const renderRegisterTab = () => (
    <form className="card" onSubmit={handleRegister}>
      <h2>Create an Account</h2>
      <label>
        Role
        <select value={registerForm.role} onChange={(e) => updateRegisterField('role', e.target.value as Role)}>
          {roleOptions.map((role) => (
            <option key={role.value} value={role.value}>
              {role.label}
            </option>
          ))}
        </select>
      </label>

      <label>
        Username
        <input value={registerForm.username} onChange={(e) => updateRegisterField('username', e.target.value)} placeholder="John Doe" required />
      </label>

      <label>
        Email
        <input type="email" value={registerForm.email} onChange={(e) => updateRegisterField('email', e.target.value)} placeholder="user@example.com" required />
      </label>

      <div className="grid grid-2">
        <label>
          Password
          <input type="password" value={registerForm.password} onChange={(e) => updateRegisterField('password', e.target.value)} required />
        </label>
        <label>
          Confirm Password
          <input type="password" value={registerForm.confirmPassword} onChange={(e) => updateRegisterField('confirmPassword', e.target.value)} required />
        </label>
      </div>

      {showOrgFields && (
        <div className="grid grid-2">
          <label>
            Organization Name
            <input value={registerForm.orgName} onChange={(e) => updateRegisterField('orgName', e.target.value)} placeholder="Healthcare Labs Inc." />
          </label>
          <label>
            Organization ID
            <input value={registerForm.orgId} onChange={(e) => updateRegisterField('orgId', e.target.value)} placeholder="LAB-12345" />
          </label>
        </div>
      )}

      <button type="submit" disabled={registerStatus.type === 'loading'}>
        {registerStatus.type === 'loading' ? 'Submitting...' : 'Register'}
      </button>

      {renderStatus(registerStatus)}

      {registerForm.role !== 'user' && (
        <p className="hint">
          Doctor, lab, and medicine accounts must verify their email via OTP and wait for admin approval before they can log in.
        </p>
      )}
    </form>
  );

  const renderOtpTab = () => (
    <form className="card" onSubmit={handleOtpVerify}>
      <h2>Verify Email (OTP)</h2>
      <label>
        Email
        <input type="email" value={otpForm.email} onChange={(e) => setOtpForm((prev) => ({ ...prev, email: e.target.value }))} required />
      </label>
      <label>
        OTP Code
        <input value={otpForm.otp} onChange={(e) => setOtpForm((prev) => ({ ...prev, otp: e.target.value }))} placeholder="6-digit code" required />
      </label>
      <button type="submit" disabled={otpStatus.type === 'loading'}>
        {otpStatus.type === 'loading' ? 'Verifying...' : 'Verify OTP'}
      </button>
      {renderStatus(otpStatus)}
      <p className="hint">OTP expires in 10 minutes. Request a new one by re-registering if needed.</p>
    </form>
  );

  const renderLoginTab = () => (
    <form className="card" onSubmit={handleLogin}>
      <h2>Login</h2>
      <label>
        Email
        <input type="email" value={loginForm.email} onChange={(e) => setLoginForm((prev) => ({ ...prev, email: e.target.value }))} required />
      </label>
      <label>
        Password
        <input type="password" value={loginForm.password} onChange={(e) => setLoginForm((prev) => ({ ...prev, password: e.target.value }))} required />
      </label>
      <button type="submit" disabled={loginStatus.type === 'loading'}>
        {loginStatus.type === 'loading' ? 'Authenticating...' : 'Login'}
      </button>
      {renderStatus(loginStatus)}

      {loggedInUser && (
        <div className="user-card">
          <strong>Logged in as:</strong>
          <span>{loggedInUser.username || 'N/A'}</span>
          <span>{loggedInUser.email}</span>
          <span className="badge">{loggedInUser.role}</span>
        </div>
      )}
    </form>
  );

  const formatRole = (role: Role) => {
    const option = roleOptions.find((r) => r.value === role);
    return option ? option.label : role;
  };

  const renderAdminTab = () => (
    <div className="card">
      <div className="admin-header">
        <h2>Pending Approvals</h2>
        <button type="button" onClick={loadPendingAccounts} disabled={pendingState.loading}>
          {pendingState.loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {pendingState.error && <div className="status error">{pendingState.error}</div>}

      {pendingAccounts.length === 0 && !pendingState.loading ? (
        <p className="hint">No pending accounts 🎉</p>
      ) : (
        <div className="pending-list">
          {pendingAccounts.map((account) => (
            <div key={account.id} className="pending-card">
              <div className="pending-main">
                <div>
                  <strong>{account.username || 'Unnamed'}</strong>
                  <span>{account.email}</span>
                </div>
                <span className="badge">{formatRole(account.role)}</span>
              </div>
              {account.org_name && <p className="hint">Org: {account.org_name} ({account.org_id || 'N/A'})</p>}
              <div className="pending-actions">
                <button type="button" className="secondary" onClick={() => handleApproval(account.email, false)}>
                  Reject
                </button>
                <button type="button" onClick={() => handleApproval(account.email, true)}>
                  Approve
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const renderActiveTab = () => {
    switch (activeTab) {
      case 'register':
        return renderRegisterTab();
      case 'verify':
        return renderOtpTab();
      case 'login':
        return renderLoginTab();
      case 'admin':
        return renderAdminTab();
      default:
        return null;
    }
  };

  return (
    <div className="app-shell">
      <header className="hero">
        <div>
          <p className="eyebrow">Health Portal</p>
          <h1>Unified onboarding for patients & providers</h1>
          <p className="subhead">
            Use the same backend APIs to register patients, clinicians, laboratories, and medicine partners.
            Track OTP verification and approve accounts in one place.
          </p>
        </div>
      </header>

      <main className="main">
        <nav className="tabs" aria-label="Primary">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={tab.id === activeTab ? 'active' : ''}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {renderActiveTab()}
      </main>

      <footer className="footer">
        Backend base URL: <code>{API_BASE_URL}</code>
      </footer>
    </div>
  );
};

export default App;
