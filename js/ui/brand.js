import { raw } from './dom.js';

let n = 0;
export function brandMark(size = 30) {
  const id = `bm${++n}`;
  return raw(`<svg class="brand-mark" width="${size}" height="${size}" viewBox="0 0 512 512" aria-hidden="true">
  <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e8d29a"/><stop offset="1" stop-color="#b08d45"/></linearGradient></defs>
  <rect width="512" height="512" rx="112" fill="#141416" stroke="#2c2c33" stroke-width="8"/>
  <g fill="none" stroke="url(#${id})" stroke-linecap="round" stroke-linejoin="round">
    <path d="M136 150h240l-22 128H158z" stroke-width="22"/>
    <path d="M172 186h168M168 214h176M164 242h184" stroke-width="10" opacity=".75"/>
    <path d="M256 278v120M256 398l-78 48M256 398l78 48" stroke-width="22"/>
  </g></svg>`);
}
