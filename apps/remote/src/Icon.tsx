const paths = {
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm7 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm7 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  rename: 'm14 5 5 5M4 20l5-1L20 8a2 2 0 0 0-5-5L4 14z',
  delete: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  close: 'm6 6 12 12M18 6 6 18',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  external: 'M8 6h10v10M18 6 6 18',
};
export default function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
