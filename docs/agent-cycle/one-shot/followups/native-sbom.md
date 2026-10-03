# W27：原生依赖的完整再分发清单

状态：实际运行/renderer/companion 输入与已知组件 notices 有分层审查；已知 MPL 源码补充以最终 source archive 清单为准。此证据不是法律认证，也未证明 canvas/Skia 所有原生传递依赖完整闭包。

## 尚缺材料

- canvas v0.1.100 上游选定源码没有 Cargo.lock，单靠 Cargo.toml 版本范围不能绑定二进制全部 Rust 依赖
- 已选预编译 Skia release 没有逐制品 SBOM/锁/完整原生许可包
- libavif/libavif-sys 的 AOM 功能、mimalloc 等完整传递版本和 notices 尚未全部建立；二进制可见路径只是已证实下界

## 精确下一步

取得与本次二进制 SHA 对应的上游构建 SBOM/锁/源版本和第三方 notices；若无法取得，采用能锁定并复现依赖的受控构建并验证与所交付字节的关系。逐组件核对许可证、版权、必须附带的完整文本及对应 Source Code Form；只按实际分发清单补充，不用大量猜测版本替代准确闭包。

核对最终 ASAR/资源/安装器、docs/release/THIRD-PARTY-NOTICES.md 与独立第三方源码包；Source Code Form 和源码获取说明必须随实际二进制版本一致。

关闭条件：精确字节→构建/版本→完整依赖→通知/源码义务的可核查链。未完成前公共再分发许可闭包保持未证明，不能因本地 AppImage 可启动就声明发布已就绪。
