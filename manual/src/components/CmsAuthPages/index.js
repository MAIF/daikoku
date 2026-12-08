import CodeBlock from '@theme/CodeBlock';
import JSZip from 'jszip';

import login from '!!raw-loader!../../cms-auth-pages/login.html';
import signup from '!!raw-loader!../../cms-auth-pages/signup.html';
import reset from '!!raw-loader!../../cms-auth-pages/reset.html';
import resetPassword from '!!raw-loader!../../cms-auth-pages/reset-password.html';
import twoFactor from '!!raw-loader!../../cms-auth-pages/2fa.html';

const pages = [
  {
    file: 'login.html',
    content: login,
  },
  {
    file: 'signup.html',
    content: signup,
  },
  {
    file: 'reset.html',
    content: reset,
  },
  {
    file: 'reset-password.html',
    content: resetPassword,
  },
  {
    file: '2fa.html',
    content: twoFactor,
  },
];

const projectPath = (page) => `src/pages/auth/${page.file}`;

const downloadZip = async () => {
  const zip = new JSZip();

  pages.forEach((page) => {
    zip.file(projectPath(page), page.content);
  });

  const blob = await zip.generateAsync({
    type: 'blob',
  });

  const link = document.createElement('a');

  link.href = URL.createObjectURL(blob);
  link.download = 'daikoku-auth-pages.zip';
  link.click();

  URL.revokeObjectURL(link.href);
};

export default function CmsAuthPages() {
  return (
    <>
      <p>
        <button type="button" className="button button--primary" onClick={downloadZip}>
          Download the five pages (zip)
        </button>
      </p>

      {pages.map((page) => (
        <CodeBlock key={page.file} language="html" title={projectPath(page)}>
          {page.content}
        </CodeBlock>
      ))}
    </>
  );
}
