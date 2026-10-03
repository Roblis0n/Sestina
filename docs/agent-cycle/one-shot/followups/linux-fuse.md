# W27：Linux AppImage 普通 FUSE 启动

状态：本机普通 AppImage 启动遇到缺 libfuse.so.2 且原生 DISPLAY=:0/uid1000 环境没有 /dev/fuse（ENOENT，不可读写）；extract-and-run 的现场结果单列，不冒充 FUSE 路径通过。以 verification-summary.json 的最终制品身份与报告为准。

下一次在获准并同时具备所需 FUSE 运行库及可访问 /dev/fuse 设备的 Linux/x64 环境，用同一已验 hash 的 AppImage 直接启动，核对无 --no-sandbox/--disable-setuid-sandbox 注入、隔离窗口、临时 profile、空项目与重开。若需安装系统依赖，先由用户批准；不把缺库转成自动安装或禁用 Electron sandbox。

入口：scripts/package-desktop.mjs、patches/app-builder-lib@26.15.3.patch、scripts/verify-desktop-runtime.mjs。先核对实际产物名称与 manifest，不猜文件路径；实际 normal/FUSE 和 --appimage-extract-and-run 必须分别记录。

关闭条件：普通 FUSE 路径在匹配 OS/架构和准确同一制品成功；否则准确保留运行条件，不改变已测提取启动的结论。

只下载一个libfuse库不能关闭设备缺失；本轮没有安装库、创建设备或改变系统权限。
