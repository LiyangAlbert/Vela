// Unwrap a single complete shell block. Keep ambiguous replies intact for review.
// Never trim the payload, strip prompts, concatenate multiple blocks or run it.
export const hasFence=text=>/^[\t ]*(?:`{3,}|~{3,})/m.test(text)
export function cleanCommand(text){
 if(typeof text!=='string'||!hasFence(text))return text
 const lines=text.trim().split(/\r?\n/)
 const open=/^(`{3,}|~{3,})[ \t]*(?:bash|sh|shell)?[ \t]*$/i.exec(lines[0])
 if(!open||lines.length<3||lines.at(-1).trim()!==open[1])return text
 const script=lines.slice(1,-1).join('\n')
 return script.trim()&&!hasFence(script)?script:text
}
