"use client";

import { useState, type FormEvent } from "react";
import {
  CalendarIcon,
  CheckIcon,
  KeyIcon,
  MailIcon,
  WalletIcon,
} from "@/components/rent-collection/icons";
import { errorMessage } from "@/lib/client-api";
import { getBrowserSupabase } from "@/lib/supabase/browser";

const DEMO_ACCOUNTS = [
  {
    role: "Manager",
    org: "Ezy Living",
    email: "manager@ezy.test",
    password: "Manager123!",
  },
  {
    role: "Staff",
    org: "Ezy Living",
    email: "staff@ezy.test",
    password: "Staff123!",
  },
  {
    role: "Manager",
    org: "Harbour Homes",
    email: "manager@harbour.test",
    password: "Manager123!",
  },
  {
    role: "Resident",
    org: "Ezy Living",
    email: "tenant@ezy.test",
    password: "Tenant123!",
  },
  {
    role: "Resident",
    org: "Harbour Homes",
    email: "tenant@harbour.test",
    password: "Tenant123!",
  },
];

export function AuthScreen({
  onAuthenticated,
}: {
  onAuthenticated: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const supabase = getBrowserSupabase();
      const result = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (result.error || !result.data.session) {
        setError(result.error?.message ?? "Sign in did not return a session.");
        return;
      }

      onAuthenticated();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSubmitting(false);
    }
  }

  function fillDemoAccount(account: (typeof DEMO_ACCOUNTS)[number]) {
    setEmail(account.email);
    setPassword(account.password);
    setError(null);
  }

  return (
    <div className="rc-auth">
      <aside className="rc-auth-aside">
        <div className="rc-auth-brand">
          <div className="rc-brand-mark">R</div>
          <div>
            <div className="rc-brand-name">Ezy Collect</div>
            <div className="rc-brand-sub">Rent operations</div>
          </div>
        </div>

        <div>
          <div className="rc-auth-kicker">Lease to cash, in one place</div>
          <h1 className="rc-auth-title">
            Rent, reconciled <em>before</em> the month ends.
          </h1>
          <p className="rc-auth-copy">
            A single view of leases, invoices, payments, and collections for
            property teams that need the numbers to be right.
          </p>

          <div className="rc-auth-bullets">
            <div className="rc-auth-bullet">
              <span className="rc-auth-bullet-icon">
                <CalendarIcon size={12} />
              </span>
              Invoice schedules generated from every lease
            </div>
            <div className="rc-auth-bullet">
              <span className="rc-auth-bullet-icon">
                <CheckIcon size={12} />
              </span>
              Manager approval before cash reaches the ledger
            </div>
            <div className="rc-auth-bullet">
              <span className="rc-auth-bullet-icon">
                <WalletIcon size={12} />
              </span>
              Collections by month, ready to export
            </div>
          </div>
        </div>

        <div className="rc-auth-foot">
          <span>Local environment</span>
          <span>Supabase · PostgreSQL</span>
        </div>
      </aside>

      <main className="rc-auth-main">
        <div className="rc-auth-card">
          <h2 className="rc-auth-card-title">Welcome back</h2>
          <p className="rc-auth-card-copy">
            Sign in with your property team or resident account.
          </p>

          <form className="rc-login-form" onSubmit={handleSubmit}>
            <div className="rc-field">
              <label className="rc-label" htmlFor="login-email">
                Email address
              </label>
              <div className="rc-input-wrap">
                <MailIcon size={16} />
                <input
                  id="login-email"
                  className="rc-input has-icon"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  required
                />
              </div>
            </div>

            <div className="rc-field">
              <div className="rc-label-row">
                <label className="rc-label" htmlFor="login-password">
                  Password
                </label>
                <span className="rc-label-hint">Case sensitive</span>
              </div>
              <div className="rc-input-wrap">
                <KeyIcon size={16} />
                <input
                  id="login-password"
                  className="rc-input has-icon"
                  style={{ paddingRight: 70 }}
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="rc-password-toggle"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            {error ? <div className="rc-form-error">{error}</div> : null}

            <button
              type="submit"
              className="rc-btn rc-btn-primary rc-btn-lg rc-btn-block"
              disabled={submitting}
            >
              {submitting ? "Signing in…" : "Sign in"}
            </button>
          </form>

          <div className="rc-demo">
            <div className="rc-demo-head">
              <span className="rc-demo-title">Seeded demo accounts</span>
              <span className="rc-demo-note">click to fill</span>
            </div>
            <div className="rc-demo-grid">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  className="rc-demo-account"
                  onClick={() => fillDemoAccount(account)}
                >
                  <span className="rc-demo-role">{account.role}</span>
                  <span className="rc-demo-email">{account.email}</span>
                  <span className="rc-demo-org">{account.org}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
