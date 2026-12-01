import { useCallback, useEffect, useRef, useState } from 'react';
import {
    fetchGraphQL, isAuthError,
    GET_CURRENT_USER_QUERY, LOGIN_MUTATION, REGISTER_MUTATION, LOGOUT_MUTATION,
    REGISTRATION_SETTINGS_QUERY,
} from '../constants';

/**
 * How long the app waits for the session check before it gives up and shows the sign-in
 * form.
 *
 * <p>Long enough for a slow connection, short enough that a visitor is never stuck on
 * "Checking session…" with no way forward. The session check itself has no timeout of its
 * own (a GraphQL request can outlive any fixed deadline), so this is the only thing that
 * keeps the wait bounded.</p>
 */
const SESSION_CHECK_TIMEOUT_MS = 8000;

/**
 * The session of this browser tab, and the sign-in form that starts it.
 *
 * <p>One hook for the whole app, because the answer to "who is calling?" is needed in two
 * independent React roots - the viewer ({@code app.jsx}) and the builder ({@code
 * builder.jsx}) - that share nothing but the session cookie. Asking the server once per
 * root is exactly what {@code getCurrentUser} is for.</p>
 *
 * <p>The three states are deliberately distinct:</p>
 * <ul>
 *   <li>{@code checking} - the answer is not in yet. The UI must not decide anything yet: a
 *       guest must not be shown a sign-in form that flickers away a moment later, and the
 *       builder must not load a graph before it knows whether it may;</li>
 *   <li>{@code anonymous} - nobody is signed in. The chat and the editor are closed;</li>
 *   <li>{@code authenticated} - a session exists.</li>
 * </ul>
 *
 * <p>Registration is not a session, so it lives beside it rather than inside it: whether
 * self-service signup is open is a property of the deployment, and the sign-in form has to
 * know it before anybody is signed in.</p>
 */
export function useSession() {
    const [status, setStatus] = useState('checking');
    const [username, setUsername] = useState('');
    const [registration, setRegistration] = useState({
        enabled: false,
        mode: 'DISABLED',
        message: 'Registration is closed. Ask the administrator for an account.',
    });
    // The answer of the session check in flight, so a late answer cannot overwrite a newer
    // state (the same guard the viewer uses for its graph loads).
    const seqRef = useRef(0);

    const refresh = useCallback(async () => {
        const seq = ++seqRef.current;
        try {
            const data = await fetchGraphQL(GET_CURRENT_USER_QUERY);
            const current = data?.getCurrentUser;
            if (seq !== seqRef.current) return;
            if (current?.username) {
                setUsername(current.username);
                setStatus('authenticated');
            } else {
                setUsername('');
                setStatus('anonymous');
            }
        } catch (err) {
            if (seq !== seqRef.current) return;
            // The session check itself failing is not an error the visitor needs to see: the
            // server may simply be unreachable, and the app is still browsable without an
            // account. Treat it as "nobody is signed in" and let the user sign in.
            console.warn("Session check failed:", err.message);
            setUsername('');
            setStatus('anonymous');
        }
    }, []);

    // The registration switch is a deployment fact and is readable without a session, so it
    // is fetched once per tab and never blocks the session check.
    useEffect(() => {
        let alive = true;
        fetchGraphQL(REGISTRATION_SETTINGS_QUERY)
            .then(data => {
                if (!alive || !data?.registrationSettings) return;
                setRegistration(data.registrationSettings);
            })
            .catch(err => {
                // An older backend without the query: keep the closed default, which is the
                // safe one - the server would refuse a registration anyway.
                console.warn("Could not read the registration settings:", err.message);
            });
        return () => { alive = false; };
    }, []);

    // Ask the server who is calling. Without this the status stays 'checking' FOREVER and
    // the sign-in form never appears - the app would be stuck on "Checking session…".
    useEffect(() => { refresh(); }, [refresh]);

    // The belt to the braces above: 'checking' must NEVER be a permanent state. If the
    // request hangs (a proxy that never answers, a half-open connection) the visitor would
    // stare at "Checking session…" forever with no way to sign in - which is exactly the
    // bug this hook shipped with. So the wait is bounded: after the timeout the app says
    // "nobody is signed in" and shows the sign-in form, which is the honest answer when the
    // session could not be established.
    //
    // The sequence guard matters here: the timer must not undo a sign-in that happened
    // while the check was still hanging. Bumping the counter invalidates the pending
    // answer, so its late arrival is dropped instead of overwriting the new state.
    useEffect(() => {
        if (status !== 'checking') return undefined;
        const timer = setTimeout(() => {
            seqRef.current += 1;
            setUsername('');
            setStatus('anonymous');
        }, SESSION_CHECK_TIMEOUT_MS);
        return () => clearTimeout(timer);
    }, [status]);

    const signIn = useCallback(async (name, password) => {
        const data = await fetchGraphQL(LOGIN_MUTATION, { username: name, password });
        const result = data.login;
        if (!result?.success) {
            throw new Error(result?.message || 'Sign-in failed.');
        }
        setUsername(result.username || name);
        setStatus('authenticated');
        return result.username || name;
    }, []);

    const signUp = useCallback(async (name, password) => {
        const data = await fetchGraphQL(REGISTER_MUTATION, { username: name, password });
        const result = data.register;
        if (!result?.success) {
            // The refusal carries the deployment's own wording ("registration is closed,
            // ask the administrator") - show it instead of a generic error.
            throw new Error(result?.message || 'Registration failed.');
        }
        setUsername(result.username || name);
        setStatus('authenticated');
        return result.username || name;
    }, []);

    const signOut = useCallback(async () => {
        try {
            await fetchGraphQL(LOGOUT_MUTATION);
        } catch (err) {
            // The local session is dropped either way: a failing logout call must not leave
            // the UI claiming that somebody is still signed in.
            console.warn("Sign-out request failed:", err.message);
        }
        setUsername('');
        setStatus('anonymous');
    }, []);

    /**
     * Called when a request came back with UNAUTHENTICATED - the session expired under the
     * user (or was dropped by the server). The state is updated so the UI closes the chat
     * and the editor instead of showing a raw server message.
     */
    const handleAuthFailure = useCallback(async () => {
        setUsername('');
        setStatus('anonymous');
        await refresh();
    }, [refresh]);

    return {
        status,
        username,
        isAuthenticated: status === 'authenticated',
        isAnonymous: status === 'anonymous',
        isChecking: status === 'checking',
        registration,
        refresh,
        signIn,
        signUp,
        signOut,
        handleAuthFailure,
    };
}

/**
 * Run a request that needs a session, and turn an "UNAUTHENTICATED" refusal into a
 * consistent reaction.
 *
 * <p>The server refuses an anonymous chat or edit with `UNAUTHENTICATED`. The UI must not
 * show that as a failed run - it is a sign-in prompt - so the caller gets the session hook's
 * {@code handleAuthFailure} instead of a raw exception.</p>
 *
 * @param {object} session the value returned by {@link useSession}
 * @param {Function} request the call to make
 * @param {Function} [onAuthRequired] what to show the visitor (a toast, a form)
 * @returns {Promise<any>} the result of the request
 */
export async function withSession(session, request, onAuthRequired) {
    try {
        return await request();
    } catch (err) {
        if (isAuthError(err)) {
            await session.handleAuthFailure();
            onAuthRequired?.(err);
            throw new Error('Sign in to use this feature.');
        }
        throw err;
    }
}

