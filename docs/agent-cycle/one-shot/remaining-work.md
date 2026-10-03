> 2026-10-01 更新：本页保留2026-09-30交付/验收快照。当前新增 Agent 代码与033格式保护见 [代码接续记录](../AGENT-CODE-CONTINUATION-20261001.md)；真实 Host/平台验收没有自动升级。

# 逐目标未验收条件与接续工作单

本页只列本次8工作项尚未关闭的目标，不重新规划已经实现的材料、Kernel、团队、分支、隐私恢复，也不扩大W28。当前公共门、本地Linux制品与安装态结果见 [verification-summary.json](verification-summary.json)。

## Host实现/集成缺口

下列四项各自缺可信原生最终工具边界，生产派发继续关闭。协议测试通过不表示只剩付费试用许可；每份工作单给出版本、代码入口、具体缺口与正负完成条件：

- [Codex CLI：0.159.0-alpha.7 App Server工具/文件/网络边界](followups/codex-cli.md)
- [Antigravity：1.2.11 sandbox实效与自身多轮/累计用量](followups/antigravity.md)
- [Claude Code：2.1.285自动allow、机器hooks与内置工具](followups/claude-code.md)
- [Grok Build：1.0.44 ACP文件/终端请求之外的原生路径](followups/grok-build.md)

另两类条件不能与上面四项混写：

- [Pi0.99.1：实际CLI未运行，隔离认证供给未建立](followups/pi-cli.md)；现有每Run新HOME不能直接使用用户既有订阅
- [ChatGPT desktop/Codex app：本体控制接口未验证](followups/desktop-interfaces.md)；准确保留handoff，不用CLI或UI自动点击补协议

## 平台、价值与分发条件

- [W20 Windows/macOS分析后端](followups/analysis-nonlinux.md)：实际OS隔离实现与现场正负控；无边界继续禁用，不回退裸Python
- [W26真实模型/人工负担](followups/real-value.md)：精确一次授权、等父预算与独立结果；人类时间需实际同意观察，未测保持null
- [W27普通FUSE启动](followups/linux-fuse.md)：本机缺libfuse.so.2且缺可访问/dev/fuse，提取启动通过不等于FUSE挂载通过
- [W27 Linux真实加密凭证库/旧凭证迁移](followups/linux-keyring.md)：同环境能力字段false，不能用测试夹具升级为成功
- [W27 Windows/macOS桌面安装](followups/desktop-other-platforms.md)：真实OS/安装/凭证/锁/取消/视觉；旧Windows发布不是本轮验收
- [W27真实旧安装器升级](followups/installed-upgrade.md)：旧→新安装链及paused/unknown/草稿；代码迁移与重开并非替代
- [W27完整原生SBOM/再分发许可闭包](followups/native-sbom.md)：已知notices与MPL源码补充不等于所有静态原生传递依赖完整可证

## 继续工作时保持的边界

先处理相应实现/环境条件，再在明确获准的账号、合成输入、接收方、次数/预算和留存范围内执行真实任务。未知消费/执行保持未知，取消只结束自有树，候选仅进入Review，用户才有正式研究裁决权。

真实付费/订阅模型、私人资料外发、凭证搬运、Host安装升级、全局/系统设置、公开push/Release及后台自动化没有自动授权。它们也不是停止已授权源码/离线/本地验证的借口。

遗留verify:platform linux x64实际因退役writer返回410；[原失败与目标分界](legacy-platform-gate.md)保留，不能复活旧writer来让旧门变绿。最新工作状态唯一由 [IMPLEMENTATION-STATUS](../IMPLEMENTATION-STATUS.md) 维护；阶段/本目录是来源绑定的证据快照，最终档案成员由交付manifest验证。

## 额外准确边界

- [Linux OS菜单/Dock注册](followups/linux-shell-integration.md)：实际观察通用未注册图标；应用内logo与制品图标正确不替代OS注册
- [六个兼容库组合/重链接许可](followups/compatibility-library-licenses.md)：源码与通知已供给，GPL3/LGPL等组件条款各自保留；不重新许可项目，也不宣称组合分发已合规
