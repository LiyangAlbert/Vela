// Vela pictograms share a 24-unit grid and follow the foreground in both themes.
const path=(d,a=0)=>'<path d="'+d+'"'+(a?' fill="currentColor" fill-opacity="'+a+'"':'')+'/>'
const face=(d,a=.14)=>'<path d="'+d+'" fill="currentColor" fill-opacity="'+a+'" stroke="none"/>'
const dot=(x,y,r=1.2)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" stroke="none" fill="currentColor"/>'
const symbol=(shapes,width=1.7)=>'<g stroke-width="'+width+'">'+shapes+'</g>'
const panel='M6 3.75H18Q21.5 3.75 21.5 7.25V16.75Q21.5 20.25 18 20.25H6Q2.5 20.25 2.5 16.75V7.25Q2.5 3.75 6 3.75Z'
const cubeTop='M3.5 7.35 12 2.75 20.5 7.35 12 12Z'
const folder='M5 4H9L12 7H19Q21.5 7 21.5 9.5V17.5Q21.5 20 19 20H5Q2.5 20 2.5 17.5V6.5Q2.5 4 5 4Z'
const layers=symbol(path('M10.8 3.2Q12 2.6 13.2 3.2L21.5 7.6 13.2 12Q12 12.6 10.8 12L2.5 7.6Z',.17)+path('M2.5 12.1 10.8 16.5Q12 17.1 13.2 16.5L21.5 12.1M2.5 16.5 10.8 20.9Q12 21.5 13.2 20.9L21.5 16.5'))
const chart=symbol(face('M3 13.8Q3 12.5 4.4 12.5H6Q7.4 12.5 7.4 13.8V19.2Q7.4 20.5 6 20.5H4.4Q3 20.5 3 19.2Z',.39)+face('M9.8 9.3Q9.8 8 11.2 8H12.8Q14.2 8 14.2 9.3V19.2Q14.2 20.5 12.8 20.5H11.2Q9.8 20.5 9.8 19.2Z',.66)+face('M16.6 4.8Q16.6 3.5 18 3.5H19.6Q21 3.5 21 4.8V19.2Q21 20.5 19.6 20.5H18Q16.6 20.5 16.6 19.2Z',.97))
// A diffuse tint across the face. Keep the contour in a single ink, even
// when the parent supplies its own colour for a small inline icon.
export function serverPaint(dark=false){
 const [start,end]=dark?['#383f4b','#292f39']:['#fafbfd','#e3e8ef']
 return `<linearGradient id="vela-cloud-face${dark?'-dark':''}" x1=".27" y1="0" x2=".62" y2="1">
  <stop stop-color="${start}"/><stop offset="1" stop-color="${end}"/>
 </linearGradient>`
}

// With no bevel, the cloud and the prompt each need just one path.
// Slightly wider counters let the 15–18 px version survive pixel rounding.
export function serverGlyph(small,dark=false){
 const cloud=small?
  'M7 20.06C3.72 20.06 1.39 17.79 1.39 14.6 1.39 11.8 3.03 9.69 5.44 8.99Q5.79 8.89 5.93 8.51C6.99 5.62 9.33 3.86 12.45 3.86 16.01 3.86 18.79 6.44 19.28 10.1Q19.32 10.48 19.74 10.65C21.54 11.44 22.61 13.21 22.61 15.24 22.61 17.96 20.51 20.06 17.55 20.06Z':
  'M7.22 19.66C3.88 19.66 1.6 17.4 1.6 14.27 1.6 11.52 3.32 9.61 5.54 8.99 5.82 8.91 5.93 8.79 6.03 8.52 7.02 5.89 9.32 4.05 12.47 4.05 15.9 4.05 18.73 6.52 19.14 10.11 19.18 10.43 19.29 10.58 19.61 10.71 21.45 11.47 22.4 13.09 22.4 15.04 22.4 17.67 20.44 19.66 17.54 19.66Z'
 const prompt=small?'M7.96 10.75 10.68 13.23 7.96 15.72M13.72 15.72H16.68':'M8.22 10.6 10.95 13.12 8.22 15.64M13.38 15.64H16.55'
 return `<g class="server-shape" fill="none" stroke="currentColor">
  <path class="cloud" d="${cloud}" stroke-width="${small?1.71:1.39}" fill="url(#vela-cloud-face${dark?'-dark':''}) none"/>
  <path class="prompt" d="${prompt}" stroke="currentColor" stroke-width="${small?2.03:1.7}"/>
 </g>`
}
// The stem is painted last so both colours meet cleanly at the junction.
// Enlarge the hollow nodes in the sidebar to retain their counters at 1×.
function branchGlyph(small){
 const width=small?2.15:2
 const radius=small?2.74:2.57
 return `<g class="branch-shape" fill="none" stroke="currentColor" stroke-width="${width}">
  <g class="tip" stroke="currentColor">
   <path class="fork" d="M6 13.1H12.5C15.97 13.1 18 11.25 18 7.95"/>
   <circle cx="18" cy="5.36" r="${radius}"/>
  </g>
  <path d="M6 7.94V18.6"/>
  <circle cx="6" cy="5.36" r="${radius}"/>
  <circle cx="6" cy="18.61" r="${small?3.58:3.37}" fill="currentColor" stroke="none"/>
 </g>`
}
export const compactMarks={Server:serverGlyph(true),GitBranch:branchGlyph(true)}
export const marks={
 Server:serverGlyph(false),GitBranch:branchGlyph(false),
 ClipboardList:symbol(path('M15 6.5V5.2Q15 2.8 12.6 2.8H5.4Q3 2.8 3 5.2V14.1Q3 16.5 5.4 16.5H7',.12)+path('M9.7 6.5H18.3Q21 6.5 21 9.2V18.6Q21 21.3 18.3 21.3H9.7Q7 21.3 7 18.6V9.2Q7 6.5 9.7 6.5Z',.12)+path('M10.8 11.7H17.2M10.8 16H15.1'),1.65),
 PackageOpen:symbol(face('M3.3 8.1 12 12.8V22L3.3 17.35Z',.11)+face('M20.7 8.1 12 12.8V22L20.7 17.35Z',.28)+path('M7 5.9 3.7 7.65Q3.2 7.9 3.2 8.55V16.6Q3.2 17.3 3.9 17.7L11.35 21.6Q12 22 12.65 21.6L20.1 17.7Q20.8 17.3 20.8 16.6V8.55Q20.8 7.9 20.3 7.65L17 5.9M3.5 8.15 12 12.65 20.5 8.15M12 12.65V21.75M12 8.5V2M9 5 12 2 15 5'),1.65),
 ChartNoAxesColumn:chart,AudioLines:chart,
 House:symbol(path('M3.5 11Q3.5 9.95 4.3 9.2L10.7 3.6Q12 2.5 13.3 3.6L19.7 9.2Q20.5 9.95 20.5 11V17.5Q20.5 20.5 17.5 20.5H6.5Q3.5 20.5 3.5 17.5Z',.1)+path('M9.5 16.5H14.5')),
 FolderOpen:symbol(path(folder,.06)+path('M2.5 12.7Q2.5 10 5.2 10H18.8Q21.5 10 21.5 12.7V17.5Q21.5 20 19 20H5Q2.5 20 2.5 17.5Z',.11)),
 Folders:symbol(path('M7.3 7.7V4.7Q7.3 2.7 9.3 2.7H12.2L14.7 5.1H19.6Q21.6 5.1 21.6 7.1V14.1Q21.6 16.1 19.6 16.1H17.3',.12)+path('M4.5 7.7H8.3L10.6 10H15.3Q17.3 10 17.3 12V19Q17.3 21 15.3 21H4.5Q2.5 21 2.5 19V9.7Q2.5 7.7 4.5 7.7Z',.1)),
 FolderCode:symbol(path(folder,.1)+path('M9.6 10.7 7 13.2 9.6 15.7M14.4 10.7 17 13.2 14.4 15.7')),
 History:symbol(face('M20.8 12A8.75 8.75 0 1 1 3.3 12A8.75 8.75 0 1 1 20.8 12',.085)+path('M2.9 5.4V10H7.5M3.45 9.95A8.9 8.9 0 1 1 4.1 16M12 7.7V12.2L15.35 14.3')),
 Layers:layers,Layers3:layers,
 Activity:symbol(face('M2.1 12.5H6.9L10 4.6L14.3 19.6L17.3 11H21.9V16Q21.9 19.6 18.3 19.6H5.7Q2.1 19.6 2.1 16Z',.09)+path('M2.1 12.5H6.9L10 4.6L14.3 19.6L17.3 11H21.9')),
 Box:symbol(path(cubeTop,.1)+face('M12 12 20.5 7.35V16.6L12 21.25Z',.21)+path('M3.5 7.35V16.6L12 21.25L20.5 16.6V7.35M12 12V21.25')),
 SquareTerminal:symbol(path(panel,.09)+path('M6.8 8.55 10.45 12 6.8 15.45M13.15 15.45H17.4')),
 Terminal:symbol(path('M4 5.5 10.5 12 4 18.5M12 18.5H20'),2),
 PanelBottom:symbol(path(panel)+face('M3 13.5H21V19.4H3Z',.2)+path('M3 13.5H21')),
 PanelLeft:symbol(path(panel)+face('M3.2 4.6H9V19.4H3.2Z',.18)+path('M9 4V20')),
 Monitor:symbol(path('M5 3.5H19Q21.5 3.5 21.5 6V14Q21.5 16.5 19 16.5H5Q2.5 16.5 2.5 14V6Q2.5 3.5 5 3.5Z',.11)+path('M12 16.5V20.5M8 20.5H16')),
 Moon:symbol(path('M20.9 14A9.15 9.15 0 1 1 10 3.1A8.2 8.2 0 0 0 20.9 14Z',.17)),
 Sun:symbol(path('M16.5 12A4.5 4.5 0 1 1 7.5 12A4.5 4.5 0 1 1 16.5 12Z',.17)+path('M12 1.8V4M12 20V22.2M1.8 12H4M20 12H22.2M4.8 4.8 6.4 6.4M17.6 17.6 19.2 19.2M4.8 19.2 6.4 17.6M17.6 6.4 19.2 4.8')),
 Pin:symbol(path('M13 2.4 21.6 11M14.2 3.6 9.1 8.7Q5.8 8.3 3.8 10.6L13.4 20.2Q15.7 18.2 15.3 14.9L20.4 9.8',.14)+path('M8.6 15.4 2.6 21.4')),
 PinOff:symbol(path('M2.6 2.6 21.4 21.4M13 2.4 21.6 11M14.2 3.6 11 6.8M20.4 9.8 17.2 13M8.6 8.6Q5.8 8.3 3.8 10.6L13.4 20.2Q15.7 18.2 15.3 15.3M8.6 15.4 2.6 21.4')),
 Sparkles:symbol(path('M10.1 4Q11.3 11.6 18.4 13Q11.3 14.4 10.1 21.9Q8.8 14.4 1.9 13Q8.8 11.6 10.1 4Z',.16)+path('M18.8 2.2V7.8M16 5H21.6')),
 Workflow:symbol(path('M5 3H9Q11 3 11 5V9Q11 11 9 11H5Q3 11 3 9V5Q3 3 5 3ZM15 13H19Q21 13 21 15V19Q21 21 19 21H15Q13 21 13 19V15Q13 13 15 13Z',.15)+path('M7 11V14Q7 17 10 17H13')),
 KeyRound:symbol(path('M10.2 11.5A6.25 6.25 0 1 1 12.5 13.8L10.4 15.9H8V18.3H5.6V20.7H2.6V18.9Z',.12)+dot(16.8,7.2,1.4)),
 Search:symbol(path('M17.8 10.45A7.35 7.35 0 1 1 3.1 10.45A7.35 7.35 0 1 1 17.8 10.45Z',.045)+path('M15.8 15.8 21 21'),1.8),
 Settings2:symbol(path('M3 7H6M12 7H21M3 17H12M18 17H21')+path('M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0',.16)),
 CircleHelp:symbol(path('M21.2 12A9.2 9.2 0 1 1 2.8 12A9.2 9.2 0 1 1 21.2 12Z',.065)+path('M9.5 9.2C9.8 6.5 14.7 6.5 14.7 9.3C14.7 11.4 12 11.4 12 13.55')+dot(12,16.6,1.08)),
 ArrowDownUp:symbol(path('M7.4 3.7V20.3M3.6 16.5 7.4 20.3 11.2 16.5M16.6 20.3V3.7M12.8 7.5 16.6 3.7 20.4 7.5'))
}
