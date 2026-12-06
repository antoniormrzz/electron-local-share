import { useEffect, useRef } from 'react';
import type { SharedFile } from '@givetron/protocol';
import type { ThumbnailQueue } from './thumbnail-queue';

export default function Thumbnail({ file, queue }: { file: SharedFile; queue: ThumbnailQueue }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!ref.current || !file.preview) return;
    return queue.observe(
      ref.current,
      '/api/thumbnail/' + file.url + '?version=' + encodeURIComponent(file.version),
      file.preview,
    );
  }, [queue, file.preview, file.url, file.version]);
  return (
    <span className="thumbnail" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        {file.kind === 'folder' ? (
          <path d="M2 6h8l2 3h10v11H2z" />
        ) : file.preview === 'video' ? (
          <>
            <rect x="2" y="5" width="20" height="14" rx="2" />
            <path d="m10 9 5 3-5 3z" />
          </>
        ) : (
          <path d="M6 3h8l4 4v14H6zM14 3v5h4" />
        )}
      </svg>
      {file.preview && <span ref={ref} />}
    </span>
  );
}
