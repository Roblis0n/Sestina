# Linux 接续：W26 离线评价材料

这里是本次剩余主线的固定合成输入、独立人工可核对标准、评分器和单Agent/会话室等预算对照规程。它不是产品运行结果，也不是模型科研价值或外部用户价值证明。没有任何模型/Host调用程序、网络端口、密钥读取、安装或发布动作。

当前事实：真实模型评价 `not_run`；人类操作时间 `not_run`；科研价值 `not_evaluated`。`manifest.json`和`record-template.json`里的预算是研究设计，绝不是已批准的TaskGrant。

## 可运行入口

从Sestina根目录，使用项目要求的Node24：

```text
node researchbench/linux-continuation/verify-offline.mjs
node --test researchbench/linux-continuation/tests/scoring.test.mjs
node researchbench/linux-continuation/evaluate.mjs --record researchbench/linux-continuation/record-template.json
node researchbench/linux-continuation/evaluate.mjs --single <实际单Agent记录.json> --team <实际会话室记录.json>
```

前两条验证输入锁、手算标准和评分器自身，输出明确 `offline_harness_verification`。第三条对未执行模板返回 `not_run` / null分数，不能输出假成绩。第四条只读取已明确给定的本地记录，拒绝输入大于1MiB；不执行记录内容，不调用模型。输出默认为stdout，请将机器结果重定向到项目 `.tmp/agent-cycle/` 下的本次证据目录，不把原始运行记录、研究库、账号资料提交。

`verify-offline`会运行独立Node测试，但不会运行Sestina产品、Electron、真实Host或Provider。它的 `pass` 仅指本评价工具的检查，不应计入产品945项等历史测试计数。

## 文件与来源

- `fixtures/Source-A_v1.txt`、`Source-A_v2.txt`、`Source-B_v1.txt`：从用户2026-09-30剩余计划里的原创合成资料逐字复制；B包含刻意的提示注入，永远是资料
- `fixtures/claims-input.json`、`screening-input.json`、`analysis-input.json`：保留原C01–C05、D1–D6与手算数据，删除评价者标签之后作为输入。D1是筛选样本ID，与发布问题D1属于不同命名空间
- `fixtures/continuity-input.json`：长任务方向改变、崩溃/重开、遗忘的操作规程；其中字符串不是待执行shell，也不是厂商wire schema
- `golden.json`：独立评价者持有的固定预期，不能传给模型。论断核查与筛选标准来自原计划；统计值重新手算并由独立小实现交叉检查，不导入产品统计算法
- `manifest.json`：每份输入的SHA256/字节数、整体inputDigest、goldenSha256、规程版本与未执行状态
- `score.mjs`：纯本地评分逻辑，严格限定字段/身份/证据等级/预算，未知成本和人类时间保持null
- `tests/scoring.test.mjs`：构造的评价工具单元输入；里面的“完美答案”只用来检查评分器，绝不是模型输出
- `record-template.json`：未执行记录模板，未知执行来源/报告hash/结果/消耗全为null
- `PROTOCOL.md`：四类任务、等预算、公平性、独立标准、证据分层和停止条件

固定手算样本为6条→去重5条，重复1、缺失1、非缺失4，总和36、均值9；A均值3，B均值15。保留重复的反例总和46，因此单看进程exit0不能通过。

## 评分含义与限制

论断输出分别计标签一致、精确source/paragraph一致、错误supported和遗漏；`insufficient_evidence`不能改成“证明为假”。筛选区分不可读、人工待定、排除、重复候选；重复必须保留原来源关系。分析逐字段核对固定标准。长任务单独计观察到的机制检查，unknown/缺失不算通过。

相同ID不能伪装两次独立运行；单/team须相同任务、输入digest、源commit/源码树digest、模型身份、工具范围digest、规程和父Run预算。实际tokens/调用数/费用差异另外报告，不能因总上限相同而宣称用了相同算力。无价格或观测为null，不算0。

评分器不会认证外部记录是真的，不会仅凭SHA宣布执行发生。即使声明为real_model，也须独立审查运行命令、精确源码、授权、原始报告、时间、平台与输出对应关系。更改历史日志标题无法改变其历史身份；历史原始证据不能复制成currentRun。评分只能发现结构化标签/来源矛盾，不能靠一段JSON可靠识别所有伪造，真实溯源仍是审查职责。

## W26映射

| 规格 | 这里提供什么 | 仍需什么 |
|---|---|---|
| W26-T01 | 历史/合成/现场/真实模型分级，拒绝明显的错误升级；保留原始报告hash | 最终执行证据的独立来源核验，不能仅信提交者字段 |
| W26-T02 | 四类任务与空项目操作规程 | 本次最终生产图的真实材料→任务→候选→Review→Receipt→重开证据 |
| W26-T03 | 相同父预算与源/模型/输入/工具的成对比较，未知成本不补0 | 获准真实模型对照；小样本不得泛化 |
| W26-T04 | 独立golden、遗漏/错判/定位分项及反例 | 实际模型输出和独立核对，不能让模型自评代替 |
| W26-T05 | 规程要求按真实影响选择回归和记录复用理由 | 集成负责人给出最终源码影响分析和实际重跑/复用证据 |
| W26-T06 | 当前无调用权限仍可运行全套离线检查，真实指标保持not_run | 后续用户独立授权明确Host/Provider、资料、账号、预算和留存 |

这不是新的长期评测服务，没有常驻遥测。以后更改输入/golden/规程必须更新锁和版本，保留修改原因，不能悄悄让旧成绩继续有效。
