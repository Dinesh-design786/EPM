import { $ } from './shared.js';

let emailRegistration = false;
$('#register').disabled = true;

const resend = document.createElement('button');
resend.type = 'button';
resend.className = 'secondary';
resend.textContent = 'Resend confirmation email';
resend.hidden = true;
$('#message').after(resend);
resend.onclick = async () => {
  const email = $('#account').elements.email;
  if (!email.reportValidity()) return;
  resend.disabled = true;
  try {
    const res = await fetch('/api/candidate/resend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.value }),
    });
    const result = await res.json();
    $('#message').textContent = res.ok
      ? 'Check your inbox and spam folder for the confirmation link.'
      : result.error;
  } catch {
    $('#message').textContent = 'Cannot reach EPM. Try again shortly.';
  } finally {
    resend.disabled = false;
  }
};
let register = false;
function mode(value) {
  register = value;
  resend.hidden = true;
  $('#heading').textContent = value ? 'Create an account' : 'Welcome back';
  $('#signin').setAttribute('aria-pressed', String(!value));
  $('#register').setAttribute('aria-pressed', String(value));
  $('#submit').textContent = value ? 'Create account' : 'Sign in';
  const pass = $('#account').elements.password;
  pass.autocomplete = value ? 'new-password' : 'current-password';
  pass.minLength = value ? 10 : 1;
  $('#hint').hidden = !value;
  $('#message').textContent = '';
}
$('#signin').onclick = () => mode(false);
$('#register').onclick = () => mode(true);
async function prepareGoogle(config) {
  emailRegistration = config.emailRegistration === true;
  $('#register').disabled = false;
  if (emailRegistration && (params.has('error') || fragment.has('error')) && params.get('error') !== 'google') {
    resend.hidden = false;
    $('#message').textContent = 'Enter your email to request a new link.';
  }
  if (!emailRegistration) {
    $('#register').hidden = true;
    $('.switch').hidden = true;
    resend.hidden = true;
    $('#googleHint').textContent = config.google
      ? 'New here? Continue with Google. Existing accounts can still sign in below.'
      : 'New accounts are temporarily paused.';
  }
  const button = $('#google');
  if (!config.google) {
    if (emailRegistration) $('#googleHint').textContent = 'Google sign-in is unavailable. Use your email below.';
    return;
  }
  if (!config.firebase) {
    button.onclick = () => location.assign('/auth/google');
    button.disabled = false;
    return;
  }
  const [app, sdk] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js'),
  ]);
  const auth = sdk.initializeAuth(app.initializeApp(config.firebase), {
    persistence: sdk.inMemoryPersistence,
    popupRedirectResolver: sdk.browserPopupRedirectResolver,
  });
  button.onclick = async () => {
    button.disabled = true;
    $('#message').textContent = '';
    try {
      const { user } = await sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider());
      const response = await fetch('/api/candidate/firebase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: await user.getIdToken() }),
      });
      if (!response.ok) throw Error('Verification failed');
      const data = await response.json().catch(() => ({}));
      location.replace(
        data.role === 'admin' ? '/admin' : data.role === 'company' ? '/company' : '/jobs',
      );
    } catch (error) {
      const messages = {
        'auth/popup-blocked': 'Allow pop-ups for this site and try Google again.',
        'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
        'auth/unauthorized-domain': 'This site address needs to be authorized in Firebase.',
        'auth/operation-not-allowed': 'Google sign-in needs to be enabled in Firebase.',
      };
      $('#message').textContent =
        messages[error.code] || 'Google sign-in failed. Try again or use email.';
    } finally {
      button.disabled = false;
    }
  };
  button.disabled = false;
}
$('#account').onsubmit = async (event) => {
  event.preventDefault();
  $('#submit').disabled = true;
  try {
    const res = await fetch('/api/candidate/' + (register ? 'register' : 'login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(event.target))),
    });
    const result = await res.json();
    if (result.confirmEmail) {
      mode(false);
      resend.hidden = !emailRegistration;
      $('#account').elements.password.value = '';
      $('#message').textContent = 'Check your email to confirm your account, then sign in here.';
      return;
    }
    if (!res.ok) throw Error(result.error);
    location.replace(
      result.role === 'admin' ? '/admin' : result.role === 'company' ? '/company' : '/jobs',
    );
  } catch (err) {
    $('#message').textContent = err.message;
  } finally {
    $('#submit').disabled = false;
  }
};
if (location.protocol === 'file:') {
  $('#account').hidden = true;
  $('#message').textContent = 'Run Start EPM.cmd, then open the local address printed in the terminal.';
} else {
  fetch('/api/candidate/config')
    .then((r) => r.json())
    .then(prepareGoogle)
    .catch(
      () =>
        ($('#googleHint').textContent = 'Could not load Google sign-in. Use email or reload the page.'),
    );
}
const params = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
if (params.get('error') === 'google')
  $('#message').textContent = 'Google sign-in did not finish. Please try again.';
else if (params.has('error') || fragment.has('error')) {
  $('#message').textContent =
    'This confirmation link could not be used. Try signing in with Google.';
} else if (params.has('code') || fragment.get('type') === 'signup') {
  $('#message').textContent = 'Sign in with your email and password to continue.';
  history.replaceState(null, '', location.pathname);
}
