// 文哥象棋：Pikafish 的 WASM 入口（替代 src/main.cpp）
// 由 JS 先把 pikafish.nnue 写入 MEMFS 根目录，再调用 xq_init()。
#include <emscripten/emscripten.h>

#include <iostream>
#include <memory>

#include "attacks.h"
#include "misc.h"
#include "tune.h"
#include "uci.h"

using namespace Stockfish;

static UCIEngine* g_uci = nullptr;

extern "C" {

EMSCRIPTEN_KEEPALIVE int xq_init() {
    if (g_uci)
        return 1;
    Attacks::init();
    static char  argv0[] = "/pikafish";
    static char* argv[]  = {argv0, nullptr};
    g_uci                = new UCIEngine(CommandLine(1, argv));
    Tune::init(g_uci->engine_options());
    return 1;
}

EMSCRIPTEN_KEEPALIVE void xq_command(const char* cmd) {
    if (!g_uci)
        xq_init();
    g_uci->execute(cmd);
    std::cout.flush();
}
}

int main() {
    std::cout << engine_info() << std::endl;
    return 0;
}
