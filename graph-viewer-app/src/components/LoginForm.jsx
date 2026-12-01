import React, { useState } from 'react';
import '../auth.css';

/**
 * The sign-in form.
 *
 * <p>One component for the whole app, used in three places: the sidebar footer, the gate
 * in front of the chat, and the gate in front of the builder. All three ask the same
 * question, and the same answer must come back - so they share one implementation and one
 * place to change the wording.</p>
 *
 * <p>The Register button appears only when the deployment allows self-service registration
 * ({@code registrationSettings.enabled}). The server refuses a registration either way -
 * the button is a courtesy, the refusal is the rule - so the form says why registration is
 * closed instead of offering a button that cannot work.</p>
 *
 * @param {{ session: object, compact?: boolean, onSignedIn?: (name: string) => void,
 *           title?: string, hint?: string }} props
 */
export default function LoginForm({ session, compact = false, onSignedIn, title, hint }) {
    const [formUser, setFormUser] = useState('');
    const [formPass, setFormPass] = useState('');
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState('');
    const [mode, setMode] = useState('login'); // 'login' | 'register'

    const registrationOpen = Boolean(session.registration?.enabled);

    const handleAuth = async (isRegister) => {
        if (!formUser.trim() || !formPass.trim()) {
            setMessage('Enter a username and a password.');
            return;
        }
        setLoading(true);
        setMessage('');
        try {
            const name = isRegister
                ? await session.signUp(formUser.trim(), formPass)
                : await session.signIn(formUser.trim(), formPass);
            setFormUser('');
            setFormPass('');
            onSignedIn?.(name);
        } catch (err) {
            setMessage(err.message || 'Authentication failed.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className={`login-form ${compact ? 'login-form--compact' : ''}`}>
            {title && <div className="login-form__title">{title}</div>}
            {hint && <div className="login-form__hint">{hint}</div>}

            <input
                className="login-form__input"
                placeholder="Username"
                autoComplete="username"
                value={formUser}
                onChange={e => setFormUser(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAuth(mode === 'register')}
            />
            <input
                className="login-form__input"
                type="password"
                placeholder="Password"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={formPass}
                onChange={e => setFormPass(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAuth(mode === 'register')}
            />

            {message && <div className="login-form__error">{message}</div>}

            {/* Why there is no Register button: the deployment closed self-service signup.
                The wording is the deployment's own message, so it can name whom to ask. */}
            {!registrationOpen && (
                <div className="login-form__notice">
                    {session.registration?.message
                        || 'Registration is closed. Ask the administrator for an account.'}
                </div>
            )}

            <div className="login-form__actions">
                <button
                    className="login-form__btn login-form__btn--primary"
                    onClick={() => handleAuth(false)}
                    disabled={loading}
                >
                    {loading && mode === 'login' ? 'Signing in…' : 'Sign in'}
                </button>
                {registrationOpen && (
                    <button
                        className="login-form__btn"
                        onClick={() => {
                            setMode(mode === 'register' ? 'login' : 'register');
                            setMessage('');
                        }}
                        disabled={loading}
                    >
                        {mode === 'register' ? 'Back to sign in' : 'Register'}
                    </button>
                )}
                {registrationOpen && mode === 'login' && (
                    <button
                        className="login-form__btn"
                        onClick={() => handleAuth(true)}
                        disabled={loading}
                    >
                        {loading ? 'Creating…' : 'Create account'}
                    </button>
                )}
            </div>
        </div>
    );
}
