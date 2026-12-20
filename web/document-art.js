// The sheet and code tag share the same light source. Draw the fold as part
// of the silhouette so its cut edge remains clear at fractional DPI scales.
export const documentArt = `<svg class="vf-paper" viewBox="0 0 128 112" width="128" height="112" fill="none" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="vf-sheet-fill" x1="25" y1="9" x2="69" y2="90" gradientUnits="userSpaceOnUse">
      <stop stop-color="var(--sheet-lit)"/><stop offset="1" stop-color="var(--sheet-base)"/>
    </linearGradient>
    <linearGradient id="vf-corner" x1="61" y1="28" x2="77" y2="13" gradientUnits="userSpaceOnUse">
      <stop stop-color="var(--crease-lit)"/><stop offset="1" stop-color="var(--crease-base)"/>
    </linearGradient>
    <linearGradient id="vf-token" x1="70" y1="55" x2="90" y2="95" gradientUnits="userSpaceOnUse">
      <stop stop-color="var(--tag-lit)"/><stop offset="1" stop-color="var(--tag-base)"/>
    </linearGradient>
    <linearGradient id="vf-sheen" x1="80" y1="55" x2="80" y2="72" gradientUnits="userSpaceOnUse">
      <stop stop-color="#fff" stop-opacity=".38"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <g class="vf-sheet">
    <g transform="rotate(-10 53 51)">
      <path fill="url(#vf-sheet-fill)" d="M19 25Q19 11 33 11H59Q63 11 66 14L81 29Q84 32 84 36V81Q84 94 71 94H32Q19 94 19 81Z"/>
      <path fill="var(--fold-ink)" opacity=".13" d="M61 11.4Q62 12 63 15L81 30Q84 33 84 36V52L65 37Q61 34 61 29Z"/>
      <path fill="url(#vf-corner)" d="M59 11Q63 11 66 14L81 29Q84 32 84 36C84 33 82 33 78 33H71Q62 33 62 24V17Q62 11 59 11Z"/>
      <g stroke="var(--line-ink)" stroke-linecap="round" stroke-width="4">
        <path d="M34 31H47" stroke="var(--line-blue)"/>
        <path d="M34 45H68M34 55H57M34 65H45"/>
      </g>
    </g>
  </g>
  <g class="vf-code-tag">
    <g transform="rotate(8 84 75)">
      <rect x="58" y="55" width="53" height="41" rx="12" fill="url(#vf-token)"/>
      <rect x="58.6" y="55.6" width="51.8" height="39.8" rx="11.4" stroke="url(#vf-sheen)" stroke-width="1.2"/>
      <g stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
        <path d="m76.5 69.7-6 5.8 6 5.8m16-11.6 6 5.8-6 5.8"/>
        <path d="m87 67-5 17" stroke-opacity=".88"/>
      </g>
    </g>
  </g>
</svg>`
