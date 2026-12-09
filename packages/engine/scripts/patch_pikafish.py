#!/usr/bin/env python3
"""给 Pikafish 源码打补丁，使其能在不支持 pthread 的单线程 WASM 中运行。

- XQ_SINGLE_THREAD: Thread 不再创建原生线程，任务在调用线程上同步执行。
  搜索必须带 depth/nodes/movetime 限制（不能用 go infinite）。
- UCIEngine::execute(cmd): 执行单条 UCI 命令，供 JS 调用。
补丁可重复执行（幂等）。
"""
import pathlib
import sys

src = pathlib.Path(sys.argv[1])


def patch(rel: str, old: str, new: str) -> None:
    p = src / rel
    text = p.read_text()
    if new in text:
        return
    if old not in text:
        sys.exit(f"patch failed: {rel}: pattern not found:\n{old}")
    p.write_text(text.replace(old, new, 1))


# ---- thread.cpp ----
patch(
    "thread.cpp",
    """    totalNuma(totalNumaCount),
    stdThread(
      create_native_thread(NativeThreadOptions{}.setLargeStack(true), &Thread::idle_loop, this)) {

    if (!stdThread.joinable())
    {
        std::cerr << "Failed to create search thread\\n";
        std::exit(EXIT_FAILURE);
    }

    wait_for_search_finished();
""",
    """    totalNuma(totalNumaCount)
#ifndef XQ_SINGLE_THREAD
    ,
    stdThread(
      create_native_thread(NativeThreadOptions{}.setLargeStack(true), &Thread::idle_loop, this))
#endif
{
#ifdef XQ_SINGLE_THREAD
    searching = false;
#else
    if (!stdThread.joinable())
    {
        std::cerr << "Failed to create search thread\\n";
        std::exit(EXIT_FAILURE);
    }

    wait_for_search_finished();
#endif
""",
)
patch(
    "thread.cpp",
    """Thread::~Thread() {

    assert(!searching);
""",
    """Thread::~Thread() {
#ifdef XQ_SINGLE_THREAD
    return;
#endif

    assert(!searching);
""",
)
patch(
    "thread.cpp",
    """void Thread::wait_for_search_finished() {
""",
    """void Thread::wait_for_search_finished() {
#ifdef XQ_SINGLE_THREAD
    return;
#endif
""",
)
patch(
    "thread.cpp",
    """void Thread::run_custom_job(std::function<void()> f) {
""",
    """void Thread::run_custom_job(std::function<void()> f) {
#ifdef XQ_SINGLE_THREAD
    if (f)
        f();
    return;
#endif
""",
)

# ---- uci.h：单条命令入口（借用 loop() 的命令行一次性执行分支） ----
patch(
    "uci.h",
    """    void loop();
""",
    """    void loop();

    // 文哥象棋补丁：执行单条 UCI 命令后返回
    void execute(const std::string& command) {
        std::string c = command;
        char        name[] = "pikafish";
        char*       args[] = {name, c.data(), nullptr};
        cli.argc           = 2;
        cli.argv           = args;
        loop();
        cli.argc = 1;
        cli.argv = nullptr;
    }
""",
)
print("pikafish patched")
