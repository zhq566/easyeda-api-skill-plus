# 增强版维护

在 Skill 仓库根目录运行（Windows，Python 3.10+，系统 curl）：

- `python -B update/update.py` 在线预检，不部署。
- `python -B update/update.py --auto` 检查并部署通过审核条件的更高稳定版。`--apply` 同义。

Agent 口令：升级官方 Skill，并保留本地增强。只需要运行上面的自动命令，报告版本、结果和备份位置。不要拉取覆盖工作树，不安装 Gateway V2、其他技能或修改 Git remote。每次加载按入口指令执行，非系统级钩子，依赖终端权限。升级后重载窗口。

直接在根目录维护增强入口、规则、脚本、离线文档。不要另存一套上游 Skill。official.json 是官方原文件的 SHA-256 清单（CRLF 统一为 LF），不是增强版文件哈希。官方未改变的文件不写；官方和本地同时改动的文档停止处理。入口和两个包清单仅同步版本字段。删除、脚本或依赖变化等必须人工审查。上游固定为官方 GitHub Releases，与个人 fork 的 remote 无关。

将本目录、入口及同步的文件一起提交；不提交锁、备份、依赖目录。备份位于 `%LOCALAPPDATA%\EasyEDA-Skill-Backups\时间戳`，只包含变化前文件及 added.json 新增列表。异常尝试回退；断电或并发编辑需人工检查。手动恢复时先暂停自动命令，检查 Git 差异，按原相对路径复制备份文件（含 update/official.json），仅在确认无新编辑后移除新增列表中的文件。回退后下次自动检查仍可能再次升级。
