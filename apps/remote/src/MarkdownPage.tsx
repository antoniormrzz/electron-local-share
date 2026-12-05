import { memo } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const components: Components = {
  a({ href, children }) {
    if (!href || !/^https?:\/\//i.test(href) || !URL.canParse(href)) return <>{children}</>;
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        {children}
      </a>
    );
  },
  img: ({ alt }) => <span>{alt || 'Image'}</span>,
  table: ({ children }) => (
    <div className="document-table">
      <table>{children}</table>
    </div>
  ),
};
const plugins = [remarkGfm];

export default memo(function MarkdownPage({ text }: { text: string }) {
  return (
    <article className="document-page markdown-page">
      <Markdown remarkPlugins={plugins} components={components} skipHtml>
        {text}
      </Markdown>
    </article>
  );
});
