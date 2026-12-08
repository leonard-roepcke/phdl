const stroke = (paths: string, size = 16): string =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;

export const ICONS = {
  play: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.8v14.4c0 .8.9 1.3 1.6.9l11.3-7.2c.6-.4.6-1.4 0-1.8L8.6 3.9C7.9 3.5 7 4 7 4.8z"/></svg>',
  pause: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.2" height="15" rx="1.2"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2"/></svg>',
  step: stroke('<path d="M5 5l8 7-8 7z" fill="currentColor" stroke="none"/><path d="M17 5v14"/>'),
  reset: stroke('<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>'),
  share: stroke('<path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 3v12"/><path d="M7 8l5-5 5 5"/>'),
  book: stroke('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/>'),
  github: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5z"/></svg>',
  chevronDown: stroke('<path d="M6 9l6 6 6-6"/>', 14),
  chevronRight: stroke('<path d="M9 6l6 6-6 6"/>', 12),
  close: stroke('<path d="M6 6l12 12M18 6L6 18"/>'),
  copy: stroke('<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>', 14),
  check: stroke('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 14),
  fit: stroke('<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>'),
  plus: stroke('<path d="M12 5v14M5 12h14"/>'),
  minus: stroke('<path d="M5 12h14"/>'),
  chip: stroke('<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'),
  bolt: stroke('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', 14),
  keyboard: stroke('<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'),
  gauge: stroke('<path d="M12 14l4-4"/><path d="M3.3 17a10 10 0 1 1 17.4 0"/>', 14),
  wave: stroke('<path d="M2 16h4V8h4v8h4V8h4v8h4"/>', 14),
  io: stroke('<circle cx="7" cy="12" r="3"/><path d="M10 12h4"/><rect x="14" y="8" width="7" height="8" rx="4"/>', 14),
  layers: stroke('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>', 14),
  arrowLeft: stroke('<path d="M19 12H5M11 6l-6 6 6 6"/>', 14),
  eye: stroke('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', 14),
  code: stroke('<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>', 14),
  arrowRight: stroke('<path d="M5 12h14M13 6l6 6-6 6"/>', 14),
  spark: stroke('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>', 14),
  warn: stroke('<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>', 14),
  search: stroke('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', 14),
  filePlus: stroke('<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M12 11v6M9 14h6"/>', 14),
  folder: stroke('<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>', 14),
  save: stroke('<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M8 3v5h7V3M8 21v-6h8v6"/>', 14),
  pencil: stroke('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>', 14),
  duplicate: stroke('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>', 14),
  upload: stroke('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>', 14),
  download: stroke('<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>', 14),
  trash: stroke('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>', 14),
  clock: stroke('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', 12),
  gateDelay: stroke('<path d="M3 12h3l2-5 3 10 2-5h2"/><path d="M17 9l3 3-3 3"/>', 14),
  file: stroke('<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>', 14),
  menu: stroke('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  collapse: stroke('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 12h6"/>', 14),
} as const;

export const LOGO_MARK = `<svg width="22" height="22" viewBox="0 0 32 32" fill="none">
<defs><linearGradient id="lg" x1="0" y1="0" x2="32" y2="32"><stop offset="0" stop-color="#9aa6ff"/><stop offset="1" stop-color="#36e0a8"/></linearGradient></defs>
<rect x="1.5" y="1.5" width="29" height="29" rx="8" fill="url(#lg)" opacity=".14" stroke="url(#lg)" stroke-opacity=".6"/>
<path d="M7 20h5v-8h4v8h4v-8h5" stroke="url(#lg)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
