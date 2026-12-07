#!/bin/bash
# 尋星之旅 打印小程式（MacBook → Canon SELPHY CP1300）
#
# 喺 MacBook 「終端機」(Terminal) 行：
#   curl -fsSL https://24-12-board.pages.dev/print-agent.sh -o ~/print-agent.sh && bash ~/print-agent.sh
#
# 佢會：
#   1. 第一次問 BOOTH_KEY、自動搵 CP1300、自動揀好打印設定（明信片 / 無邊 / 1 張）
#   2. 之後每 3 秒問留言板有冇新相要印，有就用 macOS 內置打印 (CUPS) 經 USB 印
#   3. 冇紙、色帶用完、卡紙 → 自動暫停隊列，張相排返第一，搞掂喺「打印隊列」頁撳繼續
#
#   bash ~/print-agent.sh --setup    重新設定（換打印機 / 換 key / 改紙張設定）
#   bash ~/print-agent.sh --test     印一張測試相
#
# 只用 macOS 本身有嘅嘢（bash 3.2、curl、lp、lpstat），唔使裝任何嘢。

VERSION="1.0"
BOARD_DEFAULT="https://24-12-board.pages.dev"
CONF="${HOME}/.xingguang-print.conf"
TMP="${TMPDIR:-/tmp}/xingguang-print"
POLL=3            # 冇嘢印嗰陣幾秒問一次
MIN_SEC=45        # CP1300 印一張大約 47 秒；CUPS 傳完資料唔等於印完，最少等咁耐先報「印好」
MAX_SEC=240       # 一張印超過 4 分鐘當出錯
mkdir -p "${TMP}"

c_g=$'\033[32m'; c_y=$'\033[33m'; c_r=$'\033[31m'; c_b=$'\033[1m'; c_0=$'\033[0m'
say()  { printf '%s  %s\n' "$(date +%H:%M:%S)" "$*"; }
ok()   { say "${c_g}$*${c_0}"; }
warn() { say "${c_y}$*${c_0}"; }
bad()  { say "${c_r}$*${c_0}"; }

# ── 設定 ────────────────────────────────────────────────
BOARD="${BOARD_DEFAULT}"; KEY=""; PRINTER=""; PAGESIZE=""; EXTRA=""; SCALING="fill"
# CP1300 無邊打印會將張相放大少少，四邊切走約 3–4 mm。印之前喺四邊加 PAD_MM 毫米米白邊抵銷
# （印出嚟仲出界就加大，四邊白邊太闊就減細；0 = 唔加）
PAD_MM=4
[ -f "${CONF}" ] && . "${CONF}"

save_conf() {
  umask 077
  {
    printf 'BOARD=%q\n' "${BOARD}"
    printf 'KEY=%q\n' "${KEY}"
    printf 'PRINTER=%q\n' "${PRINTER}"
    printf 'PAGESIZE=%q\n' "${PAGESIZE}"
    printf 'EXTRA=%q\n' "${EXTRA}"
    printf 'SCALING=%q\n' "${SCALING}"
    printf 'PAD_MM=%q\n' "${PAD_MM}"
  } > "${CONF}"
}

# lpoptions -l 一行：「PageSize/Media Size: *Postcard Postcard.Fullbleed …」→ 逐個 choice（有 * 嘅係預設）
choices() { lpoptions -p "${PRINTER}" -l 2>/dev/null | grep -i "^$1/" | head -1 | sed 's/^[^:]*: //' | tr ' ' '\n' | sed '/^$/d'; }
optnames() { lpoptions -p "${PRINTER}" -l 2>/dev/null | sed 's/\/.*//'; }

pick_printer() {
  local list n i=1 p ans
  list=$(lpstat -e 2>/dev/null)
  if [ -z "${list}" ]; then
    bad "搵唔到任何打印機。"
    echo "  1. 用 USB 線接好 CP1300，開機"
    echo "  2. 蘋果選單 → 系統設定 → 印表機與掃描器 → 加入印表機 → 揀 Canon SELPHY CP1300"
    echo "  3. 再行一次呢個程式"
    exit 1
  fi
  p=$(printf '%s\n' "${list}" | grep -i -E 'selphy|cp1300|cp_1300|cp-1300' | head -1)
  n=$(printf '%s\n' "${list}" | wc -l | tr -d ' ')
  if [ -n "${p}" ] && [ "${n}" = 1 ]; then PRINTER="${p}"; ok "搵到打印機：${PRINTER}"; return; fi
  echo "揀打印機："
  printf '%s\n' "${list}" | while read -r l; do
    mark=""; [ "${l}" = "${p}" ] && mark="  ← 似係 CP1300"
    echo "  ${i}) ${l}${mark}"; i=$((i+1))
  done
  read -r -p "打號碼（直接 Enter = ${p:-1}）：" ans
  if [ -z "${ans}" ]; then PRINTER="${p:-$(printf '%s\n' "${list}" | head -1)}"
  else PRINTER=$(printf '%s\n' "${list}" | sed -n "${ans}p"); fi
  [ -z "${PRINTER}" ] && { bad "揀錯咗"; exit 1; }
  ok "用：${PRINTER}"
}

# 自動揀打印設定：紙張 = 明信片（4×6 / 100×148mm）無邊；有「無邊」開關就開；其他用打印機預設
pick_settings() {
  local sizes best i=1 ans opt c
  EXTRA=""
  sizes=$(choices PageSize | tr -d '*')
  [ -z "${sizes}" ] && sizes=$(choices media | tr -d '*')
  best=$(printf '%s\n' "${sizes}" | grep -i -E 'postcard|post_card|4x6|100x148' | grep -i -E 'full|bleed|borderless|noborder|nb' | head -1)
  [ -z "${best}" ] && best=$(printf '%s\n' "${sizes}" | grep -i -E 'postcard|post_card' | head -1)
  [ -z "${best}" ] && best=$(printf '%s\n' "${sizes}" | grep -i -E '4x6|100x148|101.6x152' | head -1)

  if [ -n "${sizes}" ]; then
    echo
    echo "紙張大小（自動揀咗 ${c_b}${best:-打印機預設}${c_0}）："
    printf '%s\n' "${sizes}" | while read -r l; do
      mark=""; [ "${l}" = "${best}" ] && mark="  ← 自動揀"
      echo "  ${i}) ${l}${mark}"; i=$((i+1))
    done
    read -r -p "Enter = 用自動揀嗰個，或者打號碼：" ans
    [ -n "${ans}" ] && best=$(printf '%s\n' "${sizes}" | sed -n "${ans}p")
  else
    warn "部打印機冇列出紙張選項，會用佢自己嘅預設紙張。"
  fi
  PAGESIZE="${best}"

  # 獨立嘅「無邊」開關（唔同 driver 名唔同）
  for opt in $(optnames | grep -i -E 'borderless|bordered|fullbleed|border'); do
    c=$(choices "${opt}" | tr -d '*' | grep -i -E '^(true|on|yes|borderless|fullbleed|full)$' | head -1)
    [ -n "${c}" ] && EXTRA="${EXTRA} -o ${opt}=${c}"
  done
  # 相紙 / 光面（如果 driver 有呢個選項）
  for opt in $(optnames | grep -i -E '^(mediatype|media-type)$'); do
    c=$(choices "${opt}" | tr -d '*' | grep -i -E 'glossy|photo' | head -1)
    [ -n "${c}" ] && EXTRA="${EXTRA} -o ${opt}=${c}"
  done
  EXTRA="${EXTRA# }"
  # 無邊 = 張相填滿成張紙。photobooth 出嘅相已經係 100 × 148 mm，同明信片紙一樣大
  SCALING="fill"

  ok "打印設定：紙張=${PAGESIZE:-預設} ${EXTRA} print-scaling=${SCALING} ，每次 1 張"
  # 順手存做呢部 Mac 嘅預設，喺「預覽程式」手動印都一樣
  [ -n "${PAGESIZE}" ] && lpoptions -p "${PRINTER}" -o PageSize="${PAGESIZE}" >/dev/null 2>&1
}

setup() {
  local ans
  echo "${c_b}── 尋星之旅 打印設定 ──${c_0}"
  read -r -p "留言板網址（Enter = ${BOARD}）：" ans; [ -n "${ans}" ] && BOARD="${ans%/}"
  local code new
  while :; do
    if [ -n "${KEY}" ]; then
      read -r -s -p "BOOTH_KEY（Enter = 用返舊嗰個；打嘅時候唔會顯示）：" new; echo
      [ -n "${new}" ] && KEY="${new}"
    else
      read -r -s -p "BOOTH_KEY（同 photobooth 管理頁嗰串一樣；打嘅時候唔會顯示）：" KEY; echo
    fi
    [ -z "${KEY}" ] && continue
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -H "X-Booth-Key: ${KEY}" "${BOARD}/api/print")
    if [ "${code}" = 200 ]; then ok "BOOTH_KEY 啱"; break
    elif [ "${code}" = 401 ]; then bad "BOOTH_KEY 唔啱，再試"; KEY=""
    else warn "連唔到 ${BOARD}（HTTP ${code}），檢查網絡再試"; fi
  done
  pick_printer
  pick_settings
  save_conf
  echo
  read -r -p "而家印一張測試相？(y/N) " ans
  [ "${ans}" = y ] || [ "${ans}" = Y ] && test_print
}

test_print() {
  local f="${TMP}/test.jpg"
  # 一張真嘅 100×148 登機證（A01 樣本，已經有金色出血位）
  curl -fsS --max-time 60 -o "${f}" "${BOARD}/print-test.jpg" || { warn "下載唔到測試相（網絡？）"; return; }
  print_file "${f}" "TEST" nopad && ok "已送出測試相，睇吓 CP1300 出唔出相、有冇白邊。"
}

# ── 打印 ────────────────────────────────────────────────
JOBID=""
# 喺四邊加米白邊（比例保持 100:148），等打印機放大切邊時只係切走白邊
pad_file() {
  local f="$1" w h pw ph
  [ "${PAD_MM:-0}" -gt 0 ] 2>/dev/null || { echo "${f}"; return; }
  command -v sips >/dev/null || { echo "${f}"; return; }
  w=$(sips -g pixelWidth "${f}" 2>/dev/null | awk '/pixelWidth/{print $2}')
  h=$(sips -g pixelHeight "${f}" 2>/dev/null | awk '/pixelHeight/{print $2}')
  [ -n "${w}" ] && [ -n "${h}" ] || { echo "${f}"; return; }
  # 每 mm = 闊度 / 100；高度按比例加，保持形狀
  pw=$(( w + 2 * PAD_MM * w / 100 ))
  ph=$(( h * pw / w ))
  if sips -p "${ph}" "${pw}" --padColor F6F3EC "${f}" --out "${f%.jpg}-pad.jpg" >/dev/null 2>&1; then
    echo "${f%.jpg}-pad.jpg"
  else
    echo "${f}"
  fi
}

# print_file <檔案> <標題> [nopad]  — nopad：相片 App 已經整好出血位（print.jpg），唔使再加白邊
print_file() {
  local src="$1"
  [ "$3" = "nopad" ] || src=$(pad_file "$1")
  local out args=(-d "${PRINTER}" -n 1 -t "尋星之旅 $2" -o print-scaling="${SCALING}")
  [ -n "${PAGESIZE}" ] && args+=(-o PageSize="${PAGESIZE}")
  # shellcheck disable=SC2206
  [ -n "${EXTRA}" ] && args+=(${EXTRA})
  out=$(lp "${args[@]}" "${src}" 2>&1) || { echo "${out}"; return 1; }
  JOBID=$(printf '%s' "${out}" | sed -n 's/.*request id is \([^ ]*\).*/\1/p')
}

printer_line() { lpstat -p "${PRINTER}" 2>/dev/null | head -1; }
# 打印機報嘅問題（Alerts / 狀態訊息），冇問題就空白
printer_problem() {
  local s
  s=$(lpstat -l -p "${PRINTER}" 2>/dev/null)
  if printf '%s' "${s}" | grep -q -i 'disabled'; then
    printf '%s' "${s}" | sed -n '2,4p' | tr -s ' \n' ' '; return
  fi
  printf '%s' "${s}" | sed 1d | grep -i -E 'media-empty|media-needed|media-jam|marker-supply-empty|cover-open|door-open|jam|out of (paper|ink)|no (paper|ink|ribbon|cassette)|(paper|ink|ribbon) (empty|out)|not connected|not responding' | head -1 | sed 's/^[[:space:]]*//'
}

api() { # api <path> [curl args…]  → 印出伺服器回應（一行字）
  local p="$1"; shift
  curl -fsS --max-time 20 -H "X-Booth-Key: ${KEY}" "$@" "${BOARD}${p}" 2>/dev/null
}
report() { api "/api/print/$1" --data-urlencode "action=$2" --data-urlencode "error=$3"; }

run_job() {
  local code="$1" seat="$2" path="$3" f="${TMP}/$1.jpg" t0 now el st prob reply
  say "${c_b}收到 ${seat}${c_0}，下載緊相…"
  if ! curl -fsS --max-time 60 -o "${f}" "${BOARD}${path}" || [ ! -s "${f}" ]; then
    warn "下載唔到 ${seat} 張相，等陣再試"
    report "${code}" release "MacBook 下載唔到相（網絡？）" >/dev/null
    sleep 5; return
  fi
  local nopad=""
  case "${path}" in */print.jpg) nopad="nopad" ;; esac
  if ! print_file "${f}" "${seat}" "${nopad}"; then
    bad "送唔到去打印機"
    report "${code}" error "送唔到去打印機：$(printer_line)" >/dev/null
    rm -f "${f}"; return
  fi
  say "印緊 ${seat}（${JOBID}）"
  t0=$(date +%s)
  while :; do
    sleep 3
    now=$(date +%s); el=$((now - t0))
    reply=$(report "${code}" ping "" | tr -d '\r\n ')
    if [ "${reply}" = cancelled ]; then
      warn "同工喺隊列頁停咗 ${seat}"; cancel "${JOBID}" 2>/dev/null; break
    fi
    prob=$(printer_problem)
    if [ -n "${prob}" ]; then
      bad "打印機出錯：${prob}"
      cancel "${JOBID}" 2>/dev/null
      cupsenable "${PRINTER}" 2>/dev/null
      report "${code}" error "${prob}" >/dev/null
      warn "隊列已暫停。搞掂打印機之後喺「打印隊列」頁撳繼續，${seat} 會排返第一。"
      break
    fi
    if [ ${el} -ge ${MAX_SEC} ]; then
      bad "${seat} 印咗超過 $((MAX_SEC/60)) 分鐘都未完"
      cancel "${JOBID}" 2>/dev/null
      report "${code}" error "印超過 $((MAX_SEC/60)) 分鐘都未完（卡紙？）" >/dev/null
      break
    fi
    st=$(lpstat -o "${PRINTER}" 2>/dev/null | grep -c "^${JOBID} ")
    if [ "${st}" = 0 ] && [ ${el} -ge ${MIN_SEC} ]; then
      report "${code}" done "" >/dev/null
      ok "✓ ${seat} 印好（${el} 秒）"
      break
    fi
  done
  rm -f "${f}" "${f%.jpg}-pad.jpg"
}

# ── 主程式 ──────────────────────────────────────────────
case "$1" in
  --setup) setup force; exit 0 ;;
  --test)  test_print; exit 0 ;;
esac
if [ -z "${KEY}" ] || [ -z "${PRINTER}" ]; then setup; fi

# 唔俾部 Mac 瞓覺 / 熄 mon（程式停咗就恢復正常）
caffeinate -dims -w $$ &

echo
ok "尋星之旅 打印小程式 v${VERSION} 開咗"
say "打印機：${PRINTER} ・ 紙張：${PAGESIZE:-預設} ${EXTRA} ・ 防出界白邊：${PAD_MM} mm"
say "隊列頁：${BOARD}/print"
say "要停：撳 Control + C"
echo

restart=1; last=""; offline=0
while :; do
  resp=$(api /api/print/claim --data-urlencode "printer=${PRINTER}" --data-urlencode "status=$(printer_line)" \
           --data-urlencode "version=${VERSION}" --data-urlencode "restart=${restart}")
  if [ -z "${resp}" ]; then
    [ ${offline} = 0 ] && warn "連唔到留言板（檢查 hotspot / wifi），會不停再試…"
    offline=1; sleep ${POLL}; continue
  fi
  [ ${offline} = 1 ] && ok "網絡返咗"; offline=0
  if [ -n "${restart}" ] && [ "${restart}" = 1 ]; then restart=""; fi
  set -- ${resp}
  case "$1" in
    JOB)    run_job "$2" "$3" "$4"; last=""; continue ;;
    PAUSED) [ "${last}" != "${resp}" ] && warn "隊列暫停中（$2），等同工喺隊列頁撳繼續" ;;
    IDLE)   [ "${last}" != "${resp}" ] && say "等緊新相…" ;;
    BUSY)   [ "${last}" != "${resp}" ] && say "有張相仲當係印緊，等佢自動放返入隊…" ;;
    *)      [ "${last}" != "${resp}" ] && warn "伺服器回覆：${resp}" ;;
  esac
  last="${resp}"
  sleep ${POLL}
done
