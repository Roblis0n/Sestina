# W20：Windows/macOS 分析执行后端

状态：任意显式代码的实际隔离只在 Linux/x64 标准库单进程通过。Windows/macOS 缺对应已验证后端；现有固定可信统计和 export_only 继续可用。

## 下一次具体工作

1. 分别选择获准 Windows/x64、macOS/arm64 临时环境，核对 OS/架构和可用隔离原语；不把 Linux namespace/seccomp 代码原样宣称跨平台
2. 通过现有 analysis-backend/AnalysisJob 扩展平台能力分支；在实际后端满足只读批准输入、无 HOME/秘密继承、禁网络与额外进程、硬 CPU/内存/文件/日志/墙钟限制前保持拒绝
3. 正控执行手工 golden 与可见 Notebook；负控读写越界、线程/子进程、隐藏单元、旧 outputs、缺依赖、exit0缺必需文件、运行时身份改变与取消干扰无关进程
4. 验证 Job→候选→Review、重开、备份、Forget 与输入换版本，保留未知执行而不重发

入口：packages/application/src/research-workflows/{analysis-backend,analysis-job,analysis-isolation-linux}.ts、packages/research/src/kernel/analysis-workflow.ts、packages/core/src/kernel-workflows.ts。

现有对照：node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts tests/agent-cycle/analysis-isolation.test.ts tests/agent-cycle/analysis-job.test.ts tests/agent-cycle/workflow-privacy.test.ts

新 OS 必须给出自身真实正负证据，不能把上面命令在 Linux 通过算作支持；缺边界不回退裸 Python，不默认安装依赖/GPU/联网。
