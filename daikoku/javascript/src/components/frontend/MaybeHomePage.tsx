import { useContext, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { I18nContext } from '../../contexts/i18n-context';

export const MaybeHomePage = () => {
  const { translate } = useContext(I18nContext);

  const navigate = useNavigate();
  const { search } = useLocation();

  useEffect(() => {
    const params = new URLSearchParams(search);
    const message = params.get("message")
    if (message) {
      toast.success(translate(message))
    }

    if (params.get('redirect')) {
      const rawRedirect = params.get('redirect')!;
      try {
        const redirect = atob(rawRedirect);
        window.location.href = redirect
      } catch {
        window.location.href = rawRedirect
      }
      return
    }

    navigate('/apis');
  }, []);

  return null;
};
