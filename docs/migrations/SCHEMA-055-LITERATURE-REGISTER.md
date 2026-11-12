# 格式55：项目文献清单与本地作者筛选

格式55在格式54基础上新增 `research_literature_register_events` 追加事件表，
保存本地作者的书目来源同步、筛选规则、逐条决定、材料关联及矩阵准备。
这些记录不伪装成 Agent 输出、候选或已执行 Run，也不更改稿件内的
`bibliographyBinding`。原有材料、采纳回执、Run 和格式54台账保持原内容。

每次操作绑定清单修订号、请求身份、确切预览、公开理由及作者身份。
相同请求重复提交复用历史；同一请求换内容拒绝。规则改变保留旧规则和决定，
旧决定需要重新确认。书目增量中确切相同的条目保留原决定；新版本和字段变化
保留为独立待处理条目，DOI、题名和引用键相同仅提示关系。

材料关联冻结书目版本、条目摘要、材料版本、原始／解析摘要和权限版本。
读取、重开、导出及后续任务核验重新检查来源；失效关联不能充当可用输入。
提供范围、解析缺口与实际阅读记录分别表达。矩阵准备保存所选条目总分母、
缺材料清单、去重后的材料输入及完整关联；保存和预填不执行模型。

升级沿既有受验证副本迁移流程执行，原库在校验通过前保持不变。
格式54及更旧 writer 必须拒绝格式55；降级只能恢复明确选择且核验通过的旧备份，
不能删除迁移行来转换实际项目。旧备份仍受现有遗忘与隐私恢复保护。
恢复同时核对追加历史：相同清单历史的备份可以恢复，旧备份不能覆盖后来
新增的作者规则、决定或关联事件；此拒绝沿用 `execution_history_mismatch`
恢复原因，不把旧快照当作撤回或改写人工决定的授权。

定向验证入口：

```text
node node_modules/vitest/vitest.mjs run --config tests/agent-cycle/vitest.config.ts tests/agent-cycle/literature-register.test.ts tests/agent-cycle/literature-register-export.test.ts tests/agent-cycle/recovery/literature-register-format.test.ts
```

当前实际验证结果与接续入口以
[IMPLEMENTATION-STATUS](../agent-cycle/IMPLEMENTATION-STATUS.md) 顶部为准。
