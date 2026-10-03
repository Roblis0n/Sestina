> 2026-10-01 更新：本页保留2026-09-30交付/验收快照。当前新增 Agent 代码与033格式保护见 [代码接续记录](../AGENT-CODE-CONTINUATION-20261001.md)；真实 Host/平台验收没有自动升级。

# 一次性剩余主线接续记录

范围仍为 W12–W14、W20、W24–W27 与必要修复；W28 未入选。源码、合成工程、真实进程、真实 Host/模型、安装态、科研价值与公开发布分别判定，不能合并成“全部完成”。

精确源码 53d83a29 的当前公共门 1106 项 Vitest 与独立14项评分、10项证据分类 node 测试通过；Linux/x64 精确 AppImage 提取运行的7组安装态检查通过。各组24项 desktop 方法、6项模拟 AppRun 策略负控等单列，不加进公共分母。原失败与修复链保留，准确时间/工具链/原始报告/制品 hash 见 [verification-summary.json](verification-summary.json)。

最新接续状态唯一维护在 [IMPLEMENTATION-STATUS](../IMPLEMENTATION-STATUS.md)。本目录和4阶段文件是带日期、源码和证据等级的快照；最终交付成员与完整源码文件身份由独立交付 manifest 管理。

- [34需求/44规格](requirements-and-tests.md)与[逐项机器追踪](traceability.json)
- [支持矩阵](support-matrix.md)与[逐目标剩余工作](remaining-work.md)
- [独立AI审查与修复](independent-review.md)、[必要集成决策](decisions.md)
- [Host能力卡](host-capability-cards.json)、[采用证据](host-adoption-register.json)
- [阅读覆盖与输入hash](read-coverage.json)、[遗留platform门原失败](legacy-platform-gate.md)
- [W26离线工具](../../../researchbench/linux-continuation/README.md)

四个原生Host工具边界仍关闭；Pi实际CLI/隔离认证、桌面本体控制接口、非Linux分析/桌面、真实模型和人类价值、普通FUSE、真实加密凭证库、旧安装器升级与完整原生再分发许可闭包分别保留缺口。

项目源码仍为Apache-2.0；六个确切兼容库的独立许可及组合/重链接审查见 [兼容库工作单](followups/compatibility-library-licenses.md)。普通FUSE和[桌面注册](followups/linux-shell-integration.md)都未由提取启动通过替代。
