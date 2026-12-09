#!/usr/bin/env bash
# 把 Pikafish 编译为单线程 WASM（不需要 SharedArrayBuffer / COOP / COEP）。
# 产物：build/pikafish.js、build/pikafish.wasm；并复制到 apps/web/public/engine/
# 依赖：emsdk（source ~/emsdk/emsdk_env.sh）、git、python3、curl
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
VENDOR="$HERE/vendor/Pikafish"
OUT="$HERE/build"
WEB_PUBLIC="$HERE/../../apps/web/public/engine"
PIKAFISH_REPO="https://github.com/official-pikafish/Pikafish.git"
PIKAFISH_COMMIT="${PIKAFISH_COMMIT:-17966b07f0cfdece927658799dd5905acfdafba9}"
NNUE_URL="https://github.com/official-pikafish/Networks/releases/download/master-net/pikafish.nnue"

if ! command -v em++ >/dev/null; then
  [ -f "$HOME/emsdk/emsdk_env.sh" ] && source "$HOME/emsdk/emsdk_env.sh" >/dev/null 2>&1
fi
command -v em++ >/dev/null || { echo "未找到 em++，请先安装 emsdk"; exit 1; }

mkdir -p "$OUT" "$WEB_PUBLIC"
if [ ! -d "$VENDOR/.git" ]; then
  git clone "$PIKAFISH_REPO" "$VENDOR"
fi
(cd "$VENDOR" && { git cat-file -e "$PIKAFISH_COMMIT" 2>/dev/null || git fetch --depth 1 origin "$PIKAFISH_COMMIT"; } && git checkout -q "$PIKAFISH_COMMIT" -- . )
python3 "$HERE/scripts/patch_pikafish.py" "$VENDOR/src"

if [ ! -f "$OUT/pikafish.nnue" ]; then
  curl -fL -o "$OUT/pikafish.nnue" "$NNUE_URL"
fi

cd "$VENDOR/src"
SRCS=$(find . \( -path ./universal -o -path ./temp_builds \) -prune -o -name '*.cpp' -print | grep -v '^./main.cpp$')
CXXFLAGS=(
  -std=c++17 -O3 -DNDEBUG -fno-exceptions -funroll-loops
  -DIS_64BIT -DNO_PREFETCH -DUSE_POPCNT -DUSE_SLOPPY_ATOMICS
  -DUSE_SSE41 -msse4.1 -DUSE_SSSE3 -mssse3 -DUSE_SSE2 -msse2 -msimd128
  -DXQ_SINGLE_THREAD -DARCH=wasm32
  -flto -I. -Wno-unused-command-line-argument
)
LDFLAGS=(
  -flto -O3
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createPikafish
  -sENVIRONMENT=web,worker,node
  -sINITIAL_MEMORY=64MB -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=1GB -sSTACK_SIZE=8MB
  -sEXIT_RUNTIME=0 -sFORCE_FILESYSTEM=1
  -sEXPORTED_FUNCTIONS=_main,_xq_init,_xq_command
  -sEXPORTED_RUNTIME_METHODS=FS,ccall
)

OBJDIR="$OUT/obj"
mkdir -p "$OBJDIR"
JOBS=$(sysctl -n hw.ncpu 2>/dev/null || nproc)
echo "编译 $(echo "$SRCS" | wc -l | tr -d ' ') 个源文件（$JOBS 并行）..."
compile() {
  local f="$1"; local o="$OBJDIR/$(echo "${f#./}" | tr '/' '_' | sed 's/\.cpp$/.o/')"
  if [ ! -f "$o" ] || [ "$f" -nt "$o" ]; then em++ "${CXXFLAGS[@]}" -c "$f" -o "$o"; fi
  echo "$o"
}
export -f compile; export OBJDIR
OBJS=()
while IFS= read -r o; do OBJS+=("$o"); done < <(echo "$SRCS" | CXXFLAGS_STR="${CXXFLAGS[*]}" xargs -P "$JOBS" -I{} bash -c 'CXXFLAGS=($CXXFLAGS_STR); compile "$@"' _ {})
em++ "${CXXFLAGS[@]}" -c "$HERE/wasm/wasm_main.cpp" -o "$OBJDIR/xq_wasm_main.o"
em++ "${OBJS[@]}" "$OBJDIR/xq_wasm_main.o" "${LDFLAGS[@]}" -o "$OUT/pikafish.js"

cp "$OUT/pikafish.js" "$OUT/pikafish.wasm" "$WEB_PUBLIC/"
cp "$OUT/pikafish.nnue" "$WEB_PUBLIC/"
ls -la "$WEB_PUBLIC"
echo "完成"
