const pageParam = (name) => new URLSearchParams(window.location.search).get(name);

const authProvider = () => {
  const script = document.querySelector('script[data-daikoku-auth-provider]');

  return script.dataset.daikokuAuthProvider;
};

const redirectResult = (response) => {
  if (response.status >= 400) {
    return {
      success: false,
    };
  }

  return {
    success: true,
    redirectTo: response.redirected ? response.url : '/',
  };
};

const login = async (form) => {
  const fields = new FormData(form);
  const body = new URLSearchParams({
    username: fields.get('username'),
    password: fields.get('password'),
  });

  const redirect = pageParam('redirect');
  const query = redirect ? `?redirect=${encodeURIComponent(redirect)}` : '';

  const response = await fetch(`/auth/${authProvider()}/callback${query}`, {
    method: 'POST',
    body,
  });

  return redirectResult(response);
};

const formFields = (form) => Object.fromEntries(new FormData(form));

const sendJson = async (method, url, fields) => {
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(fields),
  });

  const result = await response.json();

  if (result.error) {
    return {
      success: false,
      code: result.code ?? result.error,
    };
  }

  return {
    success: true,
  };
};

const signup = (form) => sendJson('POST', '/account', formFields(form));

const reset = (form) => sendJson('POST', '/account/reset', formFields(form));

const resetValidate = (form) => {
  const id = encodeURIComponent(pageParam('id'));

  return sendJson('POST', `/account/reset/validate?id=${id}`, formFields(form));
};

const twoFactor = async (form) => {
  const token = encodeURIComponent(pageParam('token'));
  const code = encodeURIComponent(formFields(form).code);

  const response = await fetch(`/api/2fa?token=${token}&code=${code}`);

  return redirectResult(response);
};

const twoFactorBackup = async (form) => {
  const result = await sendJson('PUT', '/api/2fa', formFields(form));

  if (!result.success) {
    return result;
  }

  return {
    success: true,
    redirectTo: '/',
  };
};

const handlers = {
  login,
  signup,
  reset,
  'reset-validate': resetValidate,
  '2fa': twoFactor,
  '2fa-backup': twoFactorBackup,
};

const errorBlocks = (form) => Array.from(form.querySelectorAll('[data-daikoku-auth-error]'));

const hideErrors = (form) => {
  errorBlocks(form).forEach((block) => {
    block.hidden = true;
  });
};

const showError = (form, code) => {
  const blocks = errorBlocks(form);
  const specific = blocks.find((block) => code && block.dataset.daikokuAuthError === code);
  const generic = blocks.find((block) => !block.dataset.daikokuAuthError);

  const block = specific ?? generic;

  if (block) {
    block.hidden = false;
  }
};

const showSuccess = (form) => {
  form.querySelectorAll('[data-daikoku-auth-success]').forEach((block) => {
    block.hidden = false;
  });
};

const setBusy = (form, busy) => {
  form.querySelectorAll('button').forEach((button) => {
    button.disabled = busy;
  });
};

const notify = (form, name, detail) => {
  const event = new CustomEvent(`daikoku-auth:${name}`, {
    bubbles: true,
    detail,
  });

  form.dispatchEvent(event);
};

const submit = async (form, handler) => {
  hideErrors(form);
  setBusy(form, true);

  const result = await handler(form).catch(() => ({
    success: false,
  }));

  setBusy(form, false);

  if (!result.success) {
    showError(form, result.code);
    notify(form, 'error', {
      code: result.code,
    });
    return;
  }

  notify(form, 'success', {});

  if (result.redirectTo) {
    window.location.href = result.redirectTo;
  } else {
    showSuccess(form);
  }
};

document.addEventListener('submit', (event) => {
  const form = event.target;
  const handler = handlers[form.dataset.daikokuAuth];

  if (!handler) {
    return;
  }

  event.preventDefault();
  submit(form, handler);
});
