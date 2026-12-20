import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

// Bearer token for User / Admin email+password accounts.
// Kept in sessionStorage: survives a page refresh, but stays separate per browser tab
// (so a mentor tab and a student tab in the same browser never mix) and is cleared when the tab closes.
const TOKEN_KEY = 'codementor_local_token';

function readStoredToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

let localAuthToken: string | null = readStoredToken();

export function setLocalAuthToken(token: string | null): void {
  localAuthToken = token;
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Storage blocked: token simply stays in memory.
  }
}

export function getLocalAuthToken(): string | null {
  return localAuthToken;
}

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export const logOut = async () => {
    setLocalAuthToken(null);
  if (auth.currentUser) {
    await signOut(auth);
  }
};

export async function getAuthToken(): Promise<string> {
  if (localAuthToken) {
    return localAuthToken;
  }
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  return user.getIdToken();
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAuthToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
