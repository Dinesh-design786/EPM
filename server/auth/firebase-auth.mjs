export async function verifyGoogleUser(firebaseConfig, idToken) {
  if (!firebaseConfig || typeof idToken !== 'string' || idToken.length > 16000) return null;
  const result = await fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' +
      encodeURIComponent(firebaseConfig.apiKey),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!result.ok) return null;
  const account = (await result.json()).users?.[0];
  if (!account?.emailVerified || account.disabled || !account.email) return null;

  const claims = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
  const now = Math.floor(Date.now() / 1000);
  if (
    claims.aud !== firebaseConfig.projectId ||
    claims.iss !== 'https://securetoken.google.com/' + firebaseConfig.projectId ||
    claims.sub !== account.localId ||
    claims.firebase?.sign_in_provider !== 'google.com' ||
    !claims.email_verified ||
    !Number.isInteger(claims.exp) ||
    claims.exp <= now
  ) {
    return null;
  }
  return {
    firebaseUid: account.localId,
    email: account.email.trim().toLowerCase(),
    fullName: account.displayName || '',
    seconds: claims.exp - now,
  };
}
