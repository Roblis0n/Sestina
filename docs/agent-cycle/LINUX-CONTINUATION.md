# Linux 本地候选使用与边界

本文件是使用说明。唯一当前状态是 [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md)，逐项证据与剩余条件在 [one-shot](one-shot/decisions.md)。此前 Windows 预览与这次源码/构建身份不同，不能互相冒充验收。

## 最短源码启动

使用 Node24.13.0、pnpm11.16.0，与锁文件保持一致。在全新目录恢复源码后：

```sh
pnpm install --frozen-lockfile --ignore-scripts
node apps/desktop/node_modules/electron/install.js
pnpm build
pnpm start
```

Electron 安装器来自锁定的官方 electron44.13.3 包，仅下载并核验对应平台运行时；项目不安装外部 Host。esbuild 使用锁定的原生可选包。项目明确拒绝 @google/genai/protobufjs/electron-winstaller 的非必需构建脚本；不通过自动批准未知脚本修复安装。请使用自己的项目级缓存和正常非 root 桌面会话。缺系统依赖时按实际错误补齐，不关闭沙箱。

本轮运行平台为 Debian13/Linux x64。构建 Node24.13.0 与 Electron 内部 Node24.20.0 不同；Python 后端使用现场 /usr/bin/python3，经版本/解释器/helper digest 和隔离探针核验。核心代码不捆绑 Python、bubblewrap、util-linux 或任何 Host CLI。Node24.x 泛兼容声明不等于任意24.x已通过 companion 构建检查。

## 桌面制品

安装制品与源码 ZIP 分开。实际候选文件为 Sestina-0.3.0-g10.53d83a29-linux-x64.AppImage；先按包外SHA256SUMS核对。在非root Linux x64会话中，仅对该下载文件加执行位，然后运行：

```sh
chmod +x ./Sestina-0.3.0-g10.53d83a29-linux-x64.AppImage
APPIMAGE_EXTRACT_AND_RUN=1 ./Sestina-0.3.0-g10.53d83a29-linux-x64.AppImage
```

这不是Windows安装器。本轮Windows/macOS新版本未验收。仅使用交付清单中真实列出的文件；在新目录核对 SHA256。AppImage 原始挂载启动与 --appimage-extract 后的 AppRun/原生可执行文件启动是不同证据。本轮普通 AppImage 挂载缺 libfuse.so.2，且原生环境没有 /dev/fuse；在同一实际制品上设置 APPIMAGE_EXTRACT_AND_RUN=1 的受支持解包运行已通过。该方式不关闭 Chromium 沙箱，也不等于 FUSE 挂载验收。FUSE 或 Chromium 沙箱不可用时应保留失败，不能加入 --no-sandbox。未签名、无生产更新源，不进行自动公开发布。

升级前在应用中显式备份并关闭活动任务。不要直接覆盖唯一旧安装器/项目，首次用合成项目核验。回滚程序和回滚研究数据库是两件事；隐私、消费、授权等较新状态不能由旧备份覆盖。卸载应用不自动删除研究项目。其它平台须完成对应原生生命周期验收，Linux 通过不能外推。

## 分析

Research Room → 研究任务 → 科研工作流 → 研究分析。先导入并通过 Review 登记合成 JSON/CSV；核对版本、变量、方法、缺失/去重规则。选择固定统计、仅导出，或 Linux 受限 Python/Notebook，再查看真实原生授权预览。

隔离后端仅单进程、标准库、只读输入；默认禁止外部/本机网络、IPC、子进程、线程和临时文件。可写槽为 statistics.json、result.json、result.csv、result.txt，单文件1MiB/总受管输出1MiB，4秒CPU/5秒墙钟/256MiB地址空间；这些是本轮窄能力边界。自选代码须声明必需输出槽，exit0但缺产物不能完成。Notebook 只执行明确选定的可见 Python 单元，拒绝隐藏单元，不支持 Jupyter magics/活动 HTML；旧输出/计数不当作本次结果。生成的复现 Notebook 仍标未运行，代码单元执行证据归属于 Job。

产物始终是候选；真实数值可核查不证明科研方法适当。正式采纳继续经过用户→Review→Kernel→Receipt。取消、超限和部分结果保留其真实状态；重开不自动重跑未知执行。

## 外部 Host

发现/指定已安装入口 → 无模型探测 → 选择执行 Host → 新任务范围授权。候选交接与任务执行分别选择；断开探测连接不会取消研究任务。旧 Grant 不包含新 Host；更换版本/可执行文件/启动配置需要重新准备。Host 选择不再暗中使用内嵌 Pi。

能力卡精确区分 ChatGPT desktop、Codex app/CLI、Antigravity、独立 Pi、Claude Code CLI 与 Grok Build。协议实现/合成测试不等于真实模型调用；外部留存与内部模型预算未知。只计 Sestina 提示次数、受管上下文/候选限额和本地执行观察，不能将其写成远端 token/费用硬上限。

当前外部执行只在已验证的无工具/配置与进程边界成立时开放。Codex/Antigravity/Claude/Grok 的未验证原生执行边界保持关闭；不通过全允许审批、bypassPermissions 或读取真实 HOME 来开启。Pi 需精确支持版本、独立配置与有效账户条件；本轮没有获准真实账户或模型调用。真实 Host 接入条件逐项保留在最终矩阵，不宣称均已可用。

## 验证命令

```sh
pnpm verify:public
pnpm verify:platform linux x64
pnpm desktop:runtime
node researchbench/linux-continuation/verify-offline.mjs
node --test researchbench/linux-continuation/tests/scoring.test.mjs
```

verify:platform 是历史 public-preview 归档门，不能替代当前桌面安装态验证；本轮实际在旧 writer 返回410处失败，不应作为当前桌面通过结果，也不能重新开启退役 writer 来凑绿。本轮实际命令、退出码、源码身份、失败与修复以独立证据包为准；未执行命令不因列在这里就通过。科研价值、等预算真实模型比较与用户节省时间保持未评估。
