// Two bounded queries per node, independent of the number of cards. An absent
// apps field means unavailable; a successful zero-length result means empty.
export const gpuScript = `
cd / || exit 1
set -o pipefail
query(){
  limit 3 nvidia-smi "$1" --format=csv,noheader,nounits 2>/dev/null | head -c 65537
}
metadata(){
  local uuid pid used link cwd name title
  local -A paths=()
  while IFS=, read -r uuid pid used; do
    [[ "$uuid" =~ ^GPU-[a-zA-Z0-9-]+$ && "$pid" =~ ^[[:space:]]*([1-9][0-9]{0,6})[[:space:]]*$ ]] || continue
    pid=\${BASH_REMATCH[1]}
    paths[/proc/$pid/cwd]=''
  done <<< "$apps"
  (( \${#paths[@]} )) || return 0
  # GNU find emits each link with its own key, even when neighbouring
  # processes disappear. Do not follow links or traverse any directory.
  while IFS= read -r -d '' link && IFS= read -r -d '' cwd; do
    [[ "$cwd" == /* && ! "$cwd" =~ [[:cntrl:]] && \${#cwd} -le 2048 ]] && paths[$link]=$cwd
  done < <(find "\${!paths[@]}" -maxdepth 0 -printf '%p\\0%l\\0' 2>/dev/null)
  for link in "\${!paths[@]}"; do
    pid=\${link#/proc/}
    pid=\${pid%/cwd}
    name=''
    IFS= read -r name < "/proc/$pid/comm" || continue
    [[ "$name" =~ [[:cntrl:]] ]] && name=''
    # Ray titles often exceed the kernel comm limit. Only accept a bounded
    # Ray identifier from argv[0]. Never return arguments or environment.
    if IFS= read -r -d '' -n 192 title < "/proc/$pid/cmdline" &&
       [[ "$title" =~ ^(ray::[A-Za-z0-9_.:-]+)[[:blank:]]*$ ]]; then name=\${BASH_REMATCH[1]}; fi
    printf '%s\\t%s\\t%s\\n' "$pid" "$name" "\${paths[$link]}"
  done
}
if type -P nvidia-smi >/dev/null; then
  if cards=$(query --query-gpu=index,uuid,power.draw,memory.free) ||
     { [ "$?" = 2 ] && cards=$(query --query-gpu=index,uuid); }; then
    field cards "$cards"
    if apps=$(query --query-compute-apps=gpu_uuid,pid,used_memory) ||
       { [ "$?" = 2 ] && apps=$(query --query-compute-apps=gpu_uuid,pid,used_gpu_memory); }; then
      if (( \${#apps} <= 65536 )) && [ "$(printf '%s\\n' "$apps" | wc -l)" -le 512 ]; then
        field apps "$apps"
        [ -z "$apps" ] || field names "$(metadata 2>/dev/null)"
      fi
    fi
  fi
fi
field ok yes`

const rows = text => (text || '').split('\n').filter(line => line.trim())
const reading = value => /^\d+(\.\d+)?$/.test(value) && Number.isFinite(+value) ? +value : null
const clean = value => value && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value) ? value : ''

export function decodeGpuProcesses({cards, apps, names}) {
  const devices = new Map(), indexes = new Set(), info = new Map()
  for (const line of rows(cards)) {
    const cells = line.split(',').map(cell => cell.trim())
    const [id,uuid,power,free] = cells
    if (![2,4].includes(cells.length) || !/^\d{1,6}$/.test(id) || !/^GPU-[\w-]+$/.test(uuid) ||
        indexes.has(+id) || devices.has(uuid)) return []
    indexes.add(+id)
    devices.set(uuid,{index:+id,uuid,power:reading(power),free:reading(free),processes:apps == null ? null : []})
  }
  for (const line of rows(names)) {
    const [pid,name,cwd] = line.split('\t')
    if (/^[1-9]\d{0,6}$/.test(pid)) info.set(+pid,{name:clean(name),cwd:cwd?.startsWith('/') ? clean(cwd) : ''})
  }
  let incomplete = false
  for (const line of rows(apps)) {
    const cells = line.split(',').map(cell => cell.trim())
    const [uuid,pid,used] = cells
    const gpu = devices.get(uuid)
    if (!gpu) { incomplete = true; continue } // Includes unmappable MIG IDs.
    if (cells.length !== 3 || !/^[1-9]\d{0,6}$/.test(pid) || gpu.processes?.some(p => p.pid === +pid)) {
      gpu.processes = null
      continue
    }
    const {name,cwd} = info.get(+pid) || {name:'',cwd:''}
    gpu.processes?.push({pid:+pid,used:reading(used),name,cwd})
  }
  // An orphaned or malformed row cannot establish that another card is free.
  if (incomplete) for (const gpu of devices.values()) if (!gpu.processes?.length) gpu.processes = null
  return Array.from(devices.values())
}
