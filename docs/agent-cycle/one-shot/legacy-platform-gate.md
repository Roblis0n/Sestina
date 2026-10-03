# 遗留platform门与当前Electron的分界

2026-09-30实际运行 `pnpm verify:platform linux x64` 的结果是失败，不能写成通过。原始记录标识为 `final-platform-001`：foundation396项通过；两次归档构建确定性及归档完整性检查通过；旧fresh-install在创建项目时返回 `410 legacy_write_disabled`。该执行记录还标明sourceUnchanged=false，因此这些子结果也不是最终不变源码总验收。

这不是当前Electron安装流程的失败证据。原因是现有 `scripts/run-public-platform-gates.mjs` 调用 `build-release.mjs`，后者固定使用v0.2.0/schema20身份，却从当前源码构建已经退役的旧HTTP writer。`run-fresh-install.mjs`仍要求 `/api/project/open`、旧Brief/Decision/Review写入、16→20升级与未来21拒绝；这些断言属于历史loopback产品，与已接受的桌面cutover目标不一致。当前生产HTTP边界正确返回410，不能为测试复活writer。

处理原则：

1. 保留失败原件；不能把410改为成功或跳过剩余流程后宣称旧生命周期通过
2. 当前Electron安装包必须走 `package-desktop.mjs`、实际归档验证、原生运行/安装/重开/升级恢复和 `run-desktop-platform.mjs`/`run-target-gates.mjs` 的对应证据；它们的结果单列
3. 若修正公共platform入口，显式区分current-desktop和historical-loopback目标；当前桌面门只消费真实且身份匹配的manifest/installer/installed/验证结果，不重命名旧失败为新通过
4. 历史loopback生命周期只能用精确旧来源和recipe。现有 `materialize-post-0.2-release.mjs`固定caf893d；`legacy-release-provenance.json`还固定Windows/x64环境，不得在Linux用`--freeze`覆盖其哈希，也不得把今天的新源码包装成已发布旧v0.2.0字节

此问题列为遗留验证入口/目标不一致，当前命令未通过；是否已取得合格的新Electron本地验证只看 [共同状态](verification-summary.json)，不能互相替代。
