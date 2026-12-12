# NB Workbench 上线步骤（交给运维智能体执行）

> 按顺序执行。每一步末尾的 **检查** 必须通过才能进入下一步；不通过就停下，把输出交给负责人，不要自行绕过。
> 规则：
> - 任何密码、令牌、会话 Cookie、真实员工或船舶数据，不得写进 Git、聊天记录、日志或本仓库。
> - 不改动 PAhub、nbins、HR2、kjx-auth 的现有站点和服务，除非步骤里明确写了。
> - 改任何配置文件前先备份成 `<文件>.bak-<YYYYMMDD-HHMMSS>`。
> - 服务器：SGP0（Ubuntu 24.04，aarch64）。nginx 统一入口 `127.0.0.1:8081`，kjx-auth 在 `127.0.0.1:8090`。
> - 本应用占用 `127.0.0.1:8791`。开始前用 `ss -ltnp | grep 8791` 确认空闲；被占用就停下报告。

需要负责人本人做的步骤标了 **【负责人】**，其余可交给智能体。

---

## 第 0 步：准备和备份

1. 确认 Node.js 24：`/usr/bin/node -v` 输出 `v24.x`。不是 24 就停下。
2. 启用 pnpm：`corepack enable && corepack prepare pnpm@9.15.9 --activate && pnpm -v`（注意：SGP0 如全局 `pnpm` 为 12.x 等其他版本，需确认实际使用的是 `pnpm@9.15.9`，并通过 `pnpm -v` 校验）。
3. 备份 HR2 数据库（只读复制，不停服务）：
   ```bash
   install -d -m 700 /var/backups/nbworkshop-golive
   sqlite3 /var/lib/hr2/hr2.sqlite ".backup '/var/backups/nbworkshop-golive/hr2-$(date +%Y%m%d-%H%M%S).sqlite'"
   ```
   没有 `sqlite3` 命令就 `apt-get install -y sqlite3`。

**检查**：备份文件存在且大小大于 0；`sqlite3 <备份文件> "PRAGMA integrity_check"` 输出 `ok`。

---

## 第 1 步：在 kjx-auth 登记应用

登记应用是运行时操作，**不需要发布新的 Auth 版本，也不需要重启**。

```bash
runuser -u kjxauth -- env KJX_ENV_FILE=/etc/kjx-auth/kjx-auth.env node /opt/kjx-auth/dist/cli.mjs app add nbworkshop \
  --name "NB Workbench" \
  --url https://nb.kjxing.com \
  --roles '[{"id":"admin","label":"Administrator","description":"Sees and edits salary and evaluations; everything a member can do"},{"id":"member","label":"Member","description":"Edits employees, ships and assignments; cannot see salary or evaluations"}]'
runuser -u kjxauth -- env KJX_ENV_FILE=/etc/kjx-auth/kjx-auth.env node /opt/kjx-auth/dist/cli.mjs app list
```

不要设置 `--default-role`。

**检查**：`app list` 里有 `nbworkshop`，地址 `https://nb.kjxing.com`，角色依次是 `admin`、`member`，授权人数 0。

---

## 第 2 步：给用户开通角色 【负责人】

在 Auth 管理面板（https://auth.kjxing.com → Admin → Users）操作：

1. 给需要的人开通 `nbworkshop`：能看薪资的给 `admin`，其他人给 `member`。可以参照他们在 `hr2` 的角色：HR2 的 admin 对应 admin，member 对应 member。
2. **复用当前用于 `/etc/kjx-auth/release-canary.json` 的既有合成测试账号**，在 Auth 面板中为其追加 `nbworkshop` 的 `member` 角色（最小权限）。全站所有受检应用共用同一个 `cookie`，**切勿另建仅含 `nbworkshop` 的独立账号**；若该账号尚未开通 `hr2` 的 `member` 角色，也可一并补齐。第 10 步的发布检查要用。
3. 核对名单，确认没有多给 `admin`。

**检查**：Users 页的 nbworkshop 一列，人数和角色与预期一致。

---

## 第 3 步：安装代码

代码目录归 root 所有，服务账号只能写数据目录（与 kjx-auth 的发布规则一致）。

```bash
useradd --system --home /var/lib/nbworkshop --shell /usr/sbin/nologin nbworkshop
install -d -o root -g root -m 755 /opt/nbworkshop
git clone https://github.com/xingkaijun/nbworkshop.git /opt/nbworkshop
cd /opt/nbworkshop
git log -1 --format='%H %s'         # 记下部署的提交号
pnpm install --frozen-lockfile
pnpm qa                             # 类型检查、lint、单元测试、构建
chown -Rh root:root /opt/nbworkshop
chmod -R go-w /opt/nbworkshop
```

**检查**：
- `pnpm qa` 最后没有报错，单元测试全部通过；
- `ls packages/api/dist/server.mjs packages/web/dist/index.html` 两个文件都在；
- `find /opt/nbworkshop -not -user root | head` 没有输出。

---

## 第 4 步：配置和数据目录

```bash
install -d -o root -g nbworkshop -m 750 /etc/nbworkshop
install -o root -g nbworkshop -m 640 /opt/nbworkshop/deploy/nbworkshop.env.example /etc/nbworkshop/nbworkshop.env
install -d -o nbworkshop -g nbworkshop -m 700 /var/lib/nbworkshop
```

检查 `/etc/nbworkshop/nbworkshop.env` 里的这几项：
- `NBW_ORIGIN=https://nb.kjxing.com`
- `NBW_PORT=8791`
- `NBW_DATA_DIR=/var/lib/nbworkshop`
- `NBW_DIST_DIR=/opt/nbworkshop/packages/web/dist`
- `KJX_ISSUER`、`KJX_AUTH_ORIGIN` 与 kjx-auth 的 `KJX_PUBLIC_URL` 完全一致
- `KJX_JWKS_URL=http://127.0.0.1:8090/.well-known/jwks.json`

这个文件里不需要任何密码。

初始化数据库。命令行工具只需要 `NBW_DATA_DIR` 这一个变量，下文的命令都这样写：

```bash
cd /opt/nbworkshop
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node packages/api/dist/cli.mjs init
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node packages/api/dist/cli.mjs check
```

**检查**：`check` 输出 `integrity: 'ok'`、`foreignKeyViolations: 0`、各项计数为 0；`ls -l /var/lib/nbworkshop/nbworkshop.sqlite` 权限是 `-rw-------`、属主 `nbworkshop`。

---

## 第 5 步：systemd 服务

```bash
install -o root -g root -m 644 /opt/nbworkshop/deploy/systemd/nbworkshop.service.example /etc/systemd/system/nbworkshop.service
systemctl daemon-reload
systemctl enable --now nbworkshop
systemctl status nbworkshop --no-pager
curl -fsS http://127.0.0.1:8791/health
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8791/api/session
```

**检查**：
- 服务为 `active (running)`；
- `/health` 返回 `{"ok":true}`；
- 不带令牌访问 `/api/session` 返回 `401`。返回 200 就立刻 `systemctl stop nbworkshop` 并报告。

---

## 第 6 步：nginx 站点

使用仓库里的模板。它与 kjx-auth 仓库里经过测试的模板 `deploy/nginx/nbworkshop.kjxing.com.example.conf` 相同，只有两处不同：`server_name nb.kjxing.com`，以及 `client_max_body_size 26m`（员工文件最大 25 MB）。

```bash
cp /opt/nbworkshop/deploy/nginx/nbworkshop.example.conf /etc/nginx/sites-available/nbworkshop
ln -s /etc/nginx/sites-available/nbworkshop /etc/nginx/sites-enabled/nbworkshop
nginx -t && systemctl reload nginx
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: nb.kjxing.com' -H 'Accept: application/json' http://127.0.0.1:8081/api/session
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: nb.kjxing.com' http://127.0.0.1:8081/
curl -s -H 'Host: nb.kjxing.com' -H 'X-Auth-Token: forged' -H 'Accept: application/json' http://127.0.0.1:8081/api/session
```

`snippets/kjx-auth.conf` 和 `conf.d/kjx-auth-map.conf` 是 PAhub/nbins 接入时已经装好的，不要重装。

**检查**：
- `nginx -t` 通过；
- 第一个请求返回 `401`；
- 第二个请求返回 `302`，跳到 `https://auth.kjxing.com/login?app=nbworkshop…`；
- 伪造的 `X-Auth-Token` 仍然是 401（nginx 会覆盖客户端自带的令牌）。

---

## 第 7 步：Cloudflare 隧道和 DNS

1. 备份 `/etc/cloudflared-sgp0-cf/config.yml`。在 `ingress` 列表里，**最后那条兜底规则之前**，加入：
   ```yaml
   - hostname: nb.kjxing.com
     service: http://127.0.0.1:8081
   ```
   同一隧道上的其他主机名一律不要动。
2. 校验后重启隧道：
   ```bash
   cloudflared --config /etc/cloudflared-sgp0-cf/config.yml ingress validate
   cloudflared --config /etc/cloudflared-sgp0-cf/config.yml ingress rule https://nb.kjxing.com/
   systemctl restart cloudflared-sgp0-cf
   curl -s 127.0.0.1:18082/ready
   ```
3. **【负责人】** 在 Cloudflare 的 `kjxing.com` 区域新增 CNAME：`nb` → `<隧道 id>.cfargotunnel.com`，开启代理（橙云），和 `pahub` 的那条一样。

**检查**：`ingress rule` 显示匹配到 `127.0.0.1:8081`；`/ready` 含 `readyConnections`。在外网浏览器打开 https://nb.kjxing.com，会跳到 Auth 登录页。

---

## 第 8 步：登录验收 【负责人】

此时库是空的，先只验证登录和角色：

1. 用 **admin** 账号打开 https://nb.kjxing.com：能进入，右上角显示 `<名字> · Admin`。
2. 用 **member** 账号：能进入，右上角显示 `· Member`。
3. 用一个**没有** nbworkshop 角色的账号：被拒绝，跳到 Auth 的 "No access" 页面。
4. 点右上角退出：回到 Auth，再打开 nbworkshop 要求重新登录。

薪资是否只对 admin 可见，要等导入员工后验证，放在第 9.7 步。

**检查**：以上全部符合，否则停下。

---

## 第 9 步：迁移数据

按下面的顺序做：**先员工，再看板，最后船舶资料**。看板里的排期引用员工 id，资料按船号匹配看板上的船。

### 9.1 冻结旧系统的写入

- 通知用户：HR2 和旧调配台在迁移期间暂停修改。
- 在旧调配台（Cloudflare Pages）里，确认云端已同步，点工具栏的 **Export JSON backup**，下载文件。

### 9.2 备份新库

```bash
cd /opt/nbworkshop
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node packages/api/dist/cli.mjs backup /var/lib/nbworkshop/backups
```

### 9.3 导入员工（从 HR2 数据库的副本）

```bash
cp /var/backups/nbworkshop-golive/hr2-<时间>.sqlite /var/lib/nbworkshop/hr2-import.sqlite
chown nbworkshop:nbworkshop /var/lib/nbworkshop/hr2-import.sqlite && chmod 600 /var/lib/nbworkshop/hr2-import.sqlite
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node packages/api/dist/cli.mjs import-hr2 /var/lib/nbworkshop/hr2-import.sqlite
```

- 这个命令遇到任何一条不合格的记录，会**整体不导入**并列出原因。把原因交给负责人，在 HR2 里改正后重做 9.3，不要修改导入代码。

### 9.4 导入看板（旧调配台的导出文件）

把 9.1 下载的文件用 scp 传到服务器，例如 `/var/lib/nbworkshop/board-export.json`，权限 600、属主 nbworkshop，然后：

```bash
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node packages/api/dist/cli.mjs import-board /var/lib/nbworkshop/board-export.json
```

输出里如果有 `droppedAssignments` 和人名，说明这些人在 HR2 里找不到同名员工。把名单交给负责人：在 Directory 补录同名员工后，重做 9.4。

### 9.5 导入船舶资料

两个数据文件 `vlec-particulars.json` 和 `manager-dpa.json` **不在 GitHub 上**，由负责人提供，用 scp 传到服务器。

```bash
install -d -o nbworkshop -g nbworkshop -m 700 /var/lib/nbworkshop/data
# 把两个文件放进 /var/lib/nbworkshop/data/，chmod 600，chown nbworkshop
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node packages/api/dist/cli.mjs import-particulars /var/lib/nbworkshop/data/manager-dpa.json
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node packages/api/dist/cli.mjs import-particulars /var/lib/nbworkshop/data/vlec-particulars.json
```

`unknownHulls` 里列出的船号，是看板上还没有的船。负责人在 Ships 页补上这些船后，重跑同一条命令即可，已导入的条目不会重复修改。

### 9.6 收尾

```bash
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node packages/api/dist/cli.mjs check
rm /var/lib/nbworkshop/hr2-import.sqlite /var/lib/nbworkshop/board-export.json
```

**检查**：`check` 通过；员工数与 HR2 一致；`projects`、`ships`、`assignments` 数与旧调配台一致（减去被跳过的人员安排）。

### 9.7 数据验收 【负责人】

1. 用 **admin** 打开 Directory，任选一位员工：资料与 HR2 一致，**Salary** 页签里的金额与 HR2 一致。
2. 用 **member** 打开同一位员工：没有 Salary 和 Evaluations 页签。
3. Board：抽查 3 个人的排期，和旧调配台一致。
4. Ships：点一个船号进入登记页，船名、IMO 号、主尺度和 Manager & DPA 都在，每项都有时间戳。
5. Activity：能看到导入记录，修改人是 "CLI import"。

**检查**：全部符合，然后通知用户可以开始使用；不符合就停下。

---

## 第 10 步：发布检查和 Auth PR 【负责人决定时机】

kjx-auth 每次发布前都会跑 `deploy/release-canary.py`。`xingkaijun/auth` 的 PR #1 把 `nbworkshop` 加进了这个检查。

**顺序很重要**：合并 `xingkaijun/auth` PR #1 到 `main` 会**立即触发 `.github/workflows/ci.yml` 的 `deploy` 自动部署**，并在切流前执行新版 `release-canary.py`；同时，合并前线上正在运行的旧版检查脚本只认 `pahub`、`nbins`、`hr2`，不要在旧版 Auth 发布期间提前加入 `nbworkshop` 行。

正确顺序如下：

1. **先完成 NB Workbench 上线**（确保上面第 1～9 步已全部通过，且第 2 步已为既有合成账号开通 `nbworkshop` 的 `member` 角色）。
2. **更新 `/etc/kjx-auth/release-canary.json`（root 所有、权限 0600）**：
   - 用第 2 步复用的既有合成账号，按 kjx-auth 部署手册第 3 条的方法刷新一个**新鲜短期会话**更新顶层 `cookie`；
   - 在 `apps` 里加入下面这一行，`expected` 填这个既有合成账号的用户 id（若已上线的 `hr2` 之前仍在待上线状态，同步将 `hr2` 移入 `apps`，并删掉 `hr2_pending` 与 `/etc/kjx-auth/hr2-pending-acceptance.json`）：
   ```json
   "nbworkshop": {"host":"nb.kjxing.com","path":"/api/session","field":["user","id"],"expected":"<既有合成账号的用户 id>"}
   ```
3. **再推送并合并 PR #1**：合并到 `main` 后会自动触发 CI 部署并立即用上述配置执行新版 `release-canary.py`。
4. **备选分支（若 NB Workbench 暂不上线又要合入 PR #1）**：合并前须先在 SGP0 创建 `/etc/kjx-auth/autodeploy.disabled` 暂停自动部署，待按 Auth 仓库 `docs/NBWORKSHOP-INTEGRATION.md` 第 5 节准备好对应构建的待上线验收文件（`/etc/kjx-auth/nbworkshop-pending-acceptance.json` 与 `"nbworkshop_pending": true`）后，再手动执行部署或删除暂停标记恢复自动部署，不要把检查删掉。

**检查**：那次 Auth 发布的输出里有 `Verified downstream identity: … nbworkshop`。

---

## 第 11 步：每日备份

1. 复制仓库里的示例：`deploy/systemd/nbworkshop-backup.service.example` → `/etc/systemd/system/nbworkshop-backup.service`，
   `deploy/systemd/nbworkshop-backup.timer.example` → `/etc/systemd/system/nbworkshop-backup.timer`（每天 03:45，避开 PAhub 03:30 的备份；本机保留 14 天）。
2. `systemctl daemon-reload && systemctl enable --now nbworkshop-backup.timer`。
3. 异地副本先加密再同步（见 `DEPLOY.md` 第 4 节，私钥不放在本机），异机保留 14 天。备份里有薪资，按同样的保密级别处理。
4. 按 `DEPLOY.md` 第 4 节做一次恢复演练：把最新备份解密到临时目录，`cli.mjs check` 输出 `integrity: 'ok'`，人数与线上一致。

**检查**：`systemctl list-timers | grep nbworkshop` 有下一次运行时间；手动 `systemctl start nbworkshop-backup` 后，备份目录里多了一个文件；恢复演练通过并记下日期。

---

## 第 12 步：并行期 【重要】

第 1 期**没有**考勤、年度记录、工资表和合同生成，这些仍在 HR2（第 2 期在分支 `feat/hr-phase2`，合并上线前以本节为准）。所以：

- **HR2 继续运行，不要下线。**
- 员工资料以 HR2 为准。HR2 里有改动后，重做第 0 步第 3 项（备份 HR2）和 9.3（加 `--force`），把员工同步过来。同步不会动看板和船舶资料，排期也不会丢。
  - 注意：这样同步会用 HR2 的数据覆盖员工的资料、合同、请假、加班、薪资和评估。在 NB Workbench 里改的员工资料会被覆盖。并行期内员工资料请只在 HR2 里改。
- 看板、船期和船舶资料以 NB Workbench 为准，旧调配台停止使用。确认无误一周后，停用 Cloudflare Pages 项目 `shipyard-resource-board`，并把 `project_resources` 仓库归档。

第 2 期把考勤、合同等搬过来以后，再安排 HR2 下线。
