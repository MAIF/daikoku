import { SubmitEvent, useContext, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { I18nContext } from '../../contexts';
import { GlobalContext } from '../../contexts/globalContext';
import * as Services from '../../services/index';
import { AuthProvider } from '../../types';

export function LoginPage() {
  const { Translation, translate } = useContext(I18nContext);
  const { tenant } = useContext(GlobalContext);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const { provider } = useParams()
  const [searchParams] = useSearchParams();

  const [state, setState] = useState<any>({
    username: "",
    password: "",
    message: null,
    loginError: null,
  });

  const [loading, setLoading] = useState(false);

  const onChange = (e) => {
    setState({
      ...state,
      [e.target.name]: e.target.value,
      loginError: null,
    });
  };

  const submit = (e: SubmitEvent<HTMLElement>) => {
    setLoading(true);

    e.preventDefault();
    const { username, password } = state;
    const action = `/auth/${provider}/callback`;
    Services.login(username, password, action, searchParams.get('redirect'))
      .then((res) => {
        if (res.status >= 400) {
          setState({
            ...state,
            loginError: true,
          });
          setLoading(false);
        }
        else if (res.redirected) {
          window.location.href = res.url;
        }
      });
  };

  const { loginError } = state;
  const canSignupOrResetPassword = tenant.authProvider === AuthProvider.local;

  return (
    <div>
      <div className="login__container text-center">
        <form
          className="form-horizontal text-start mx-auto"
          method="POST"
          onSubmit={e => submit(e)}
          style={{ maxWidth: '448px' }}
        >
          {/* <input type="hidden" name="token" className="form-control" value={props.token} /> */}
          {loginError && (
            <span className="alert alert-danger d-flex justify-content-center">
              <Translation i18nkey="login.failed">
                User not found or invalid credentials
              </Translation>
            </span>
          )}
          <div className="mb-3">
            <label className="control-label mb-2">
              <Translation i18nkey="login.label">Email address</Translation>
            </label>
            <input
              type="text"
              name="username"
              className="form-control"
              value={state.username}
              onChange={onChange}
            />
          </div>
          <div className="mb-3">
            <label className="control-label mb-2">
              <Translation i18nkey="password.label">Password</Translation>
            </label>
            <input
              type="password"
              name="password"
              className="form-control"
              value={state.password}
              onChange={onChange}
            />
          </div>
          <div className="mb-3 d-grid gap-1">
            <button type="submit" ref={buttonRef} className="btn --primary shake" disabled={loading}>
              <Translation i18nkey="login.btn.label">Login</Translation>
            </button>
          </div>
          {canSignupOrResetPassword && (
            <div className='d-flex justify-content-between'>
              <div className="mb-3">
                <Link to="/reset" reloadDocument>
                  <Translation i18nkey="Forgot your password ?">Forgot your password ?</Translation>
                </Link>
              </div>
              <Link to="/signup" reloadDocument>
                {translate('Create your account')}
              </Link>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
