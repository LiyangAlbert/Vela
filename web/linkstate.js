// Interlocking leaves drawn on a 24-unit grid. Keep both strings and SVG
// attributes independent of server-provided text.
const states = {
  online: {
    label: '已连接',
    shape: '<g transform="rotate(-39 12 12)"><path d="M10 7.25H7.5a4.75 4.75 0 1 0 0 9.5H10M14 7.25h2.5a4.75 4.75 0 1 1 0 9.5H14"/><path class="link-bridge" d="M7.8 12h8.4"/></g>',
  },
  offline: {
    label: '未连接',
    shape: '<g transform="rotate(-39 12 12)"><path d="M8 7.75H6.5a4.25 4.25 0 0 0 0 8.5H8m8-8.5h1.5a4.25 4.25 0 0 1 0 8.5H16M12 5v3m0 8v3"/></g>',
  },
  error: {
    label: '检查连接',
    shape: '<path d="M6.5 6.6a5.65 5.65 0 0 0 0 10.8m11-10.8a5.65 5.65 0 0 1 0 10.8M12 6.5v6.2"/><circle cx="12" cy="17" r="1.35" stroke="none" fill="currentColor"/>',
  },
}

function stateName(status) {
  return status === 'online' || status === 'error' ? status : 'offline'
}

export function linkMark(status, size = 18) {
  const state = stateName(status)
  const px = Number.isFinite(size) && size > 0 ? size : 18
  return `<svg xmlns="http://www.w3.org/2000/svg" class="link-mark ${state}" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" aria-hidden="true" focusable="false">${states[state].shape}</svg>`
}

export function linkLabel(status) {
  return linkMark(status) + '<span>' + states[stateName(status)].label + '</span>'
}
