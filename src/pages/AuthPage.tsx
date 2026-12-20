import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { api, extractErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { SafeImage } from '../components/SafeImage';

export const AuthPage: React.FC = () => {
  const [params] = useSearchParams();
  const initialRef = params.get('ref') || '';
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>(initialRef ? 'register' : 'login');

  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [referralCode, setReferralCode] = useState(initialRef);
  const [submitting, setSubmitting] = useState(false);

  const { setSession, installStatus, settings } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await api.post('/auth/login', { email, password });
        setSession(res.data.data.token, res.data.data.user);
        showToast('Signed in successfully.', 'success');
        navigate('/');
      } else if (mode === 'register') {
        const res = await api.post('/auth/register', {
          name,
          username,
          email,
          password,
          referral_code: referralCode,
        });
        setSession(res.data.data.token, res.data.data.user);
        showToast('Account created. Welcome to MiniSocial!', 'success');
        navigate('/');
      } else {
        const res = await api.post('/auth/forgot-password', { email });
        showToast(res.data.message, 'info');
        setMode('login');
      }
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#101114] text-white grid lg:grid-cols-2 items-stretch">
      {/* Left Brand Showcase */}
      <div className="relative hidden lg:flex flex-col justify-between p-12 overflow-hidden bg-[#14161B] border-r border-[#2A2E39]">
        <SafeImage
          src="/src/assets/images/hero_minisocial_dark_1797737425986.jpg"
          alt="MiniSocial dark editorial backdrop"
          className="absolute inset-0 w-full h-full object-cover opacity-80"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#101114] via-[#101114]/60 to-[#101114]/30" />

        <div className="relative z-10 flex items-center gap-3">
          <img src="/icon.svg" alt="MiniSocial" className="h-8 w-8 rounded-lg" />
          <span className="font-display text-xl font-bold tracking-tight">{settings?.site_name || 'MiniSocial'}</span>
        </div>

        <div className="relative z-10 max-w-md space-y-4">
          <h1 className="font-display text-4xl font-bold leading-tight tracking-tight">
            Share real work. Earn from verified actions.
          </h1>
          <p className="text-[#A0A4AE] text-base leading-relaxed">
            One platform uniting a modern creator feed, 15 dynamic earning channels, anti-fraud engagement rewards, and audited wallet payouts.
          </p>
          <div className="pt-4 grid grid-cols-3 gap-4 border-t border-white/10 text-sm">
            <div>
              <div className="font-mono tabular-nums text-lg font-semibold text-white">15</div>
              <div className="text-xs text-[#A0A4AE]">Earning Channels</div>
            </div>
            <div>
              <div className="font-mono tabular-nums text-lg font-semibold text-white">4</div>
              <div className="text-xs text-[#A0A4AE]">Payout Methods</div>
            </div>
            <div>
              <div className="font-mono tabular-nums text-lg font-semibold text-white">24h</div>
              <div className="text-xs text-[#A0A4AE]">Story Feed</div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Auth Form */}
      <div className="flex flex-col justify-center px-5 py-10 sm:px-10 lg:px-16">
        <div className="w-full max-w-md mx-auto space-y-6">
          <div className="lg:hidden flex items-center gap-2.5 mb-2">
            <img src="/icon.svg" alt="MiniSocial" className="h-8 w-8 rounded-lg" />
            <span className="font-display text-xl font-bold">{settings?.site_name || 'MiniSocial'}</span>
          </div>

          {installStatus && !installStatus.installed && (
            <Link
              to="/install"
              className="flex items-center justify-between gap-3 rounded-2xl bg-[#1B1D23] border border-[#FF334F]/50 px-4 py-3 text-sm hover:bg-[#23262F] transition-colors"
            >
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-4.5 w-4.5 text-[#FF334F] shrink-0" />
                <span>First-time setup: claim Super Admin account</span>
              </div>
              <ArrowRight className="h-4 w-4 text-[#FF334F] shrink-0" />
            </Link>
          )}

          <div>
            <h2 className="font-display text-2xl font-bold text-white">
              {mode === 'login' ? 'Sign in to your account' : mode === 'register' ? 'Create your member account' : 'Reset your password'}
            </h2>
            <p className="mt-1.5 text-sm text-[#A0A4AE]">
              {mode === 'login'
                ? 'Access your feed, earning channels, and wallet.'
                : mode === 'register'
                ? 'Join MiniSocial and start earning from verified activity.'
                : 'Enter your email address to request a reset token.'}
            </p>
          </div>

          {/* Mode Tabs */}
          {mode !== 'forgot' && (
            <div className="grid grid-cols-2 p-1 rounded-xl bg-[#1B1D23] border border-[#2A2E39]">
              <button
                type="button"
                onClick={() => setMode('login')}
                className={`py-2 text-sm font-medium rounded-lg transition-colors ${
                  mode === 'login' ? 'bg-[#FF334F] text-white' : 'text-[#A0A4AE] hover:text-white'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setMode('register')}
                className={`py-2 text-sm font-medium rounded-lg transition-colors ${
                  mode === 'register' ? 'bg-[#FF334F] text-white' : 'text-[#A0A4AE] hover:text-white'
                }`}
              >
                Register
              </button>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === 'register' && (
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-[#A0A4AE] mb-1.5">Full Name</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    required
                    className="w-full rounded-xl bg-[#1B1D23] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white placeholder-[#717684] focus:outline-none focus:border-[#FF334F]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#A0A4AE] mb-1.5">Username</label>
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="username"
                    required
                    className="w-full rounded-xl bg-[#1B1D23] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white placeholder-[#717684] focus:outline-none focus:border-[#FF334F]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs text-[#A0A4AE] mb-1.5">
                {mode === 'login' ? 'Email or Username' : 'Email Address'}
              </label>
              <input
                type={mode === 'login' ? 'text' : 'email'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                className="w-full rounded-xl bg-[#1B1D23] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white placeholder-[#717684] focus:outline-none focus:border-[#FF334F]"
              />
            </div>

            {mode !== 'forgot' && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs text-[#A0A4AE]">Password</label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => setMode('forgot')}
                      className="text-xs text-[#A0A4AE] hover:text-white"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  minLength={mode === 'register' ? 8 : 1}
                  required
                  className="w-full rounded-xl bg-[#1B1D23] border border-[#2A2E39] px-3.5 py-2.5 text-sm text-white placeholder-[#717684] focus:outline-none focus:border-[#FF334F]"
                />
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label className="block text-xs text-[#A0A4AE] mb-1.5">Referral Code (optional)</label>
                <input
                  value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                  placeholder="Enter code"
                  className="w-full rounded-xl bg-[#1B1D23] border border-[#2A2E39] px-3.5 py-2.5 text-sm font-mono text-white placeholder-[#717684] focus:outline-none focus:border-[#FF334F]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-[#FF334F] py-3 text-sm font-semibold text-white hover:bg-[#E62944] disabled:opacity-60 transition-colors min-h-[44px]"
            >
              {submitting
                ? 'Please wait...'
                : mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                ? 'Create Account'
                : 'Send Reset Request'}
            </button>
          </form>

          {mode === 'forgot' && (
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full text-center text-sm text-[#A0A4AE] hover:text-white"
            >
              Back to Sign In
            </button>
          )}

          {settings?.google_oauth_enabled && (
            <div className="pt-4 border-t border-[#2A2E39] text-center text-xs text-[#A0A4AE]">
              Google OAuth 2.0 backend verification is enabled for this instance.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
