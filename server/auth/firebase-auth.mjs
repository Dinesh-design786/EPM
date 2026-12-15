const { FIREBASE_API_KEY: apiKey, FIREBASE_PROJECT_ID: projectId, FIREBASE_APP_ID: appId } = process.env;
export const firebaseConfig =
  apiKey && projectId && appId
    ? { apiKey, projectId, appId, authDomain: projectId + '.firebaseapp.com' }
    : null;

export async function verifyGoogleUser(idToken) {
  if (!firebaseConfig || typeof idToken !== 'string' || idToken.length > 16000) return null;
  // Firebase validates the signature and account before we use the token claims.
  const result = await fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(apiKey),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!result.ok) return null;
  const account = (await result.json()).users?.[0];
  if (!account?.emailVerified || account.disabled) return null;
  const claims = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString());
  const now = Math.floor(Date.now() / 1000);
  if (
    claims.aud !== projectId ||
    claims.iss !== 'https://securetoken.google.com/' + projectId ||
    claims.sub !== account.localId ||
    claims.firebase?.sign_in_provider !== 'google.com' ||
    !claims.email_verified ||
    !Number.isInteger(claims.exp) ||
    claims.exp <= now
  )
    return null;
  return { id: 'firebase:' + account.localId, seconds: claims.exp - now };
}
