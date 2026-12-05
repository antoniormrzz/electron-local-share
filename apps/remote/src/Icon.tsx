const paths = {
  newText: 'M5 3h9l5 5v5M14 3v5h5M5 3v18h7M8 12h5m4 3v7m-3.5-3.5h7',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4',
  folder: 'M3 6h6l3 3h9v11H3z',
  folderPlus: 'M3 7V5h6l3 3h9v12H3zM12 11v6m-3-3h6',
  music: 'M9 18V6l11-3v12M9 18c0 4-7 5-7 1s7-5 7-1Zm11-3c0 4-7 5-7 1s7-5 7-1Z',
  play: 'm7 4 13 8-13 8z',
  pause: 'M8 5v14M16 5v14',
  next: 'm4 5 11 7-11 7zM19 5v14',
  previous: 'm20 5-11 7 11 7zM5 5v14',
  shuffle: 'M3 6h2c5 0 7 12 12 12h4m-4-4 4 4-4 3M3 18h2c2 0 4-2 5-4m3-5c2-2 3-3 5-3h3m-4-3 4 3-4 4',
  repeat: 'm16 2 4 4-4 4M4 12V9a3 3 0 0 1 3-3h13m-12 16-4-4 4-4m12-2v3a3 3 0 0 1-3 3H4',
  left: 'm15 5-7 7 7 7',
  right: 'm9 5 7 7-7 7',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6',
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm7 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Zm7 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  rename: 'm14 5 5 5M4 20l5-1L20 8a2 2 0 0 0-5-5L4 14z',
  delete: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  close: 'm6 6 12 12M18 6 6 18',
  external: 'M8 6h10v10M18 6 6 18',
};
export default function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
