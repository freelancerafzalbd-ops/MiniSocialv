import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, CheckCircle2, Lock } from 'lucide-react';
import { api, extractErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export const InstallPage: React.FC = () => {
  const { installStatus, refreshBootstrap, setSession } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [siteName, setSiteName] = useState('MiniSocial');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await api.post('/install/run', {
        site_name: siteName,
        name,
        username,
        email,
        password,
        setup_passcode: passcode,
      });
      setSession(res.data.data.token, res.data.data.user);
      await refreshBootstrap();
      showToast('MiniSocial installed and installer locked.', 'success');
      navigate('/admin');
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (installStatus?.installed) {
    return (
      <div className="min-h-screen bg-[#101114] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-8 text-center">
          <Lock className="h-10 w-10 text-[#FF334F] mx-auto" />
          <h1 className="mt-4 text-xl font-bold text-white">Installer Locked</h1>
          <p className="mt-2 text-sm text-[#A0A4AE]">
            MiniSocial is already installed and protected against re-initialization.
          </p>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="mt-6 w-full rounded-xl bg-[#FF334F] py-2.5 text-sm font-medium text-white hover:bg-[#E62944] transition-colors"
          >
            Return to MiniSocial
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#101114] text-white flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-4xl grid lg:grid-cols-5 gap-6">
        <div className="lg:col-span-2 rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-5">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="MiniSocial" className="h-8 w-8 rounded-lg" />
            <div>
              <h1 className="text-lg font-bold">MiniSocial Setup</h1>
              <p className="text-xs text-[#A0A4AE]">First-run configuration</p>
            </div>
          </div>

          <div className="space-y-3 text-sm pt-2 border-t border-[#2A2E39]">
            <div className="flex items-center justify-between">
              <span className="text-[#A0A4AE]">Runtime</span>
              <span className="font-mono text-xs text-white flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                {installStatus?.environment.runtime || 'Node.js'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#A0A4AE]">Database</span>
              <span className="font-mono text-xs text-white">SQLite WAL</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#A0A4AE]">Tables Ready</span>
              <span className="font-mono tabular-nums text-xs text-white">{installStatus?.environment.tables_count ?? 0}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#A0A4AE]">Media Storage</span>
              <span className="font-mono text-xs text-emerald-400">Writable</span>
            </div>
          </div>

          <p className="text-xs text-[#A0A4AE] leading-relaxed">
            This setup claims the initial Super Admin account and permanently locks this route against reuse.
          </p>
        </div>

        <form onSubmit={(e) => void handleInstall(e)} className="lg:col-span-3 rounded-2xl bg-[#1B1D23] border border-[#2A2E39] p-6 space-y-4">
          <div className="flex items-center gap-2 text-white font-semibold">
            <ShieldCheck className="h-5 w-5 text-[#FF334F]" />
            <span>Create Super Admin Account</span>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Site Name</label>
              <input
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                required
                className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF334F]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Full Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jane Doe"
                required
                className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF334F]"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Admin Username</label>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="superadmin"
                required
                className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF334F]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Admin Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@yourdomain.com"
                required
                className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF334F]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#A0A4AE] mb-1.5">Password (minimum 8 characters)</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
              className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF334F]"
            />
          </div>

          {installStatus?.requires_passcode && (
            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">Server Setup Passcode</label>
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                required
                className="w-full rounded-xl bg-[#101114] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FF334F]"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[#FF334F] py-3 text-sm font-semibold text-white hover:bg-[#E62944] disabled:opacity-60 transition-colors min-h-[44px]"
          >
            {submitting ? 'Finalizing Setup...' : 'Complete Installation & Lock Installer'}
          </button>
        </form>
      </div>
    </div>
  );
};
