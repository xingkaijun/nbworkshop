# 部署与迁移

> 名称:界面上叫 **NB Workbench**,网址 `https://nb.kjxing.com`。内部标识仍是 `nbworkshop`,不要改:
> kjx-auth 的应用 id(令牌 `aud`)、系统用户和 systemd 服务名、`/opt/nbworkshop`、`/etc/nbworkshop`、`/var/lib/nbworkshop`、
> 数据库文件 `nbworkshop.sqlite`、备份文件名,以及浏览器本地存储的键。环境变量前缀 `NBW_` 也不变。

## 1. 在 kjx-auth 登记应用

管理面板 → Apps → New app(或服务器上 `kjx-auth app add`):

| 项 | 值 |
|---|---|
| id | `nbworkshop`(令牌的 `aud`,创建后不能改) |
| name | NB Workbench |
| baseUrl | `https://nb.kjxing.com` |
| roles | `admin`(管理员:含薪资)、`member`(成员),按权限从高到低排列 |
| defaultRole | 留空 |

然后在 Users 页给现有 HR2 的用户开通 `nbworkshop`:HR2 的 `admin` 对应 `admin`,`member` 对应 `member`。
Auth 仓库的发布检查(`deploy/release-canary.py`)把 `nbworkshop` 当作和 HR2 一样的应用:上线后要在 canary 配置里加一行,上线前则需要待上线验收文件。具体写法见 Auth 仓库的 `docs/NBWORKSHOP-INTEGRATION.md`。nginx 站点请用 Auth 仓库里经过测试的模板(`deploy/nginx/nbworkshop.kjxing.com.example.conf`;本仓库 `deploy/nginx/nbworkshop.example.conf` 与它相同,只是 `server_name` 改成了 `nb.kjxing.com`、`client_max_body_size` 改成了 26m 以容纳 25 MB 的员工文件,并多了一段 `location ^~ /api/service/ { return 404; }`(见第 6 节),Auth 仓库的模板也要同样修改):发布检查会静态检查每个反代位置都清除了 Cookie 和 Authorization。

## 2. 构建和安装

```bash
pnpm install --frozen-lockfile
pnpm build
```

把仓库放到 `/opt/nbworkshop`,创建不能登录的 `nbworkshop` 用户,复制 `deploy/` 里的三个示例到
`/etc/nbworkshop/nbworkshop.env`、`/etc/systemd/system/nbworkshop.service`、nginx 的站点目录,
按本机情况改主机名和端口,再启用服务。Cloudflare 隧道里加一条 `nb.kjxing.com → http://127.0.0.1:8081`。

首次启动会自动建库(`/var/lib/nbworkshop/nbworkshop.sqlite`,目录 0700)。

## 3. 从 HR2 和旧调配台迁移数据

先停 HR2 的写入,避免迁移后又有新改动。以下命令在服务器上用 nbworkshop 用户执行,`NBW_DATA_DIR=/var/lib/nbworkshop`。

```bash
# 员工(含合同、请假、加班、项目经历、备注、薪资、评估)、节假日、补班日。直接读 HR2 的数据库文件,员工 id 原样保留。
# --files:HR2 WebDAV 文件夹的一份拷贝(可选),用来带过来简历文件和 cont*.docx 合同模板。
node packages/api/dist/cli.mjs import-hr2 /var/lib/hr2/hr2.sqlite --files /var/lib/nbworkshop/hr2-webdav

# 旧调配台:在旧站点点 Export JSON backup,把文件传上来
node packages/api/dist/cli.mjs import-board board-backup.json

node packages/api/dist/cli.mjs check
```

- `--force` 重新导入改变了员工状态(Active ↔ Resigned)时,有关联登录账号的员工会自动提交停用申请/撤回(见第 6 节),并在输出里列出结果或需要手动处理的用户名。
- `import-hr2` 遇到任何一条不合法的记录(员工、子记录、节假日、简历或模板文件)会整体中止并列出原因,不会导入一半。库里已有员工时需要加 `--force`。
- 带 `--files` 时:员工的简历链接指向的文件如果在文件夹里,会存进 NB Workbench,链接改为站内地址;找不到的会在输出里列出,链接保持原样。文件夹里以 `cont` 开头的 `.docx` 会存为合同模板。不带 `--files` 时简历链接原样保留(仍指向 WebDAV)。
- HR2 的 WebDAV 加密备份(`employees.json` 加密版)不能直接导入;请用 HR2 的数据库文件,或先在 HR2 里导出未加密的 JSON。
- `import-board` 会把旧人员按 `hrEmployeeId`、再按姓名对应到员工;对不上的人员,其排期会被跳过并在命令输出里列出。补录员工后可以再导入一次。
- 旧看板导出后,导入到现在的看板会**整体替换**看板内容。

### 船舶资料

真实的船舶资料和 DPA 联系方式**不放进仓库**(仓库是公开的),只放在服务器上。文件格式和导入命令见 [data/README.md](data/README.md),
`data/example-particulars.json` 是一个虚构的示例。按船号匹配,先在 Ships 页录好船再导入:

```bash
node packages/api/dist/cli.mjs import-particulars /etc/nbworkshop/data/particulars.json
```

已经填过的条目不会被覆盖(加 `--overwrite` 才覆盖);库里没有的船号会列出来。导入的条目在页面上显示修改人为 "CLI import"。

## 4. 备份

```bash
node packages/api/dist/cli.mjs backup /var/lib/nbworkshop/backups
```

每天由 systemd timer 跑一次。`deploy/systemd/` 里有两个示例:

```bash
cp deploy/systemd/nbworkshop-backup.service.example /etc/systemd/system/nbworkshop-backup.service
cp deploy/systemd/nbworkshop-backup.timer.example   /etc/systemd/system/nbworkshop-backup.timer
systemctl daemon-reload
systemctl enable --now nbworkshop-backup.timer
systemctl start nbworkshop-backup        # 立即跑一次,确认备份目录里多了一个文件
```

服务每天 03:45 运行(避开 PAhub 03:30 的备份),本机保留 14 天。

**异地副本必须加密**:备份文件里含薪资。离开本机之前先加密,私钥不放在这台服务器上。例如用 [age](https://github.com/FiloSottile/age):

```bash
# 公钥 age1... 放在服务器上,私钥只保存在异地/离线
age -r age1xxxxxxxx -o nbworkshop-<时间>.sqlite.age /var/lib/nbworkshop/backups/nbworkshop-<时间>.sqlite
# 再把 .age 文件同步到异机(按 PAhub 的做法),异机同样保留 14 天
```

### 恢复演练(上线前做一次,之后每季度一次)

先在临时目录里验证备份能打开,不碰正在运行的库:

```bash
install -d -m 700 /tmp/nbw-restore
age -d -i ~/nbworkshop-backup.key -o /tmp/nbw-restore/nbworkshop.sqlite nbworkshop-<时间>.sqlite.age   # 未加密的本机备份直接 cp
chmod 600 /tmp/nbw-restore/nbworkshop.sqlite
NBW_DATA_DIR=/tmp/nbw-restore node packages/api/dist/cli.mjs check   # integrity: 'ok',人数、船数与线上一致
rm -rf /tmp/nbw-restore
```

真正需要恢复时:

```bash
systemctl stop nbworkshop
cd /var/lib/nbworkshop
mkdir -m 700 before-restore-$(date +%Y%m%d-%H%M%S) && mv nbworkshop.sqlite* before-restore-*/   # 连同 -wal、-shm 一起移走
cp backups/nbworkshop-<时间>.sqlite nbworkshop.sqlite
chown nbworkshop:nbworkshop nbworkshop.sqlite && chmod 600 nbworkshop.sqlite
sudo -u nbworkshop NBW_DATA_DIR=/var/lib/nbworkshop node /opt/nbworkshop/packages/api/dist/cli.mjs check
systemctl start nbworkshop
```

把演练日期和结果记下来。单条误改不需要整库恢复:Activity 页里员工资料、请假/合同等记录、节假日日历和船舶资料的修改都可以点
**Previous values**,看到改之前的值(身份证号、护照号只保留后四位;薪资和评估仍不记数值),照着改回去。

## 5. 第 2 期(人事)

Directory(卡片 + 员工抽屉)、Attendance(考勤表)、Yearly(年历)、Contracts(合同生成)、Payroll(工资表,仅管理员)、节假日日历都已在 NB Workbench 里,
做法与 HR2 相同。合同、请假、加班可以修改,服务器按 HR2 的规则检查(不能超出在职期间、已批准请假不能重叠、每天加班不超过 1 天)。
工资表在服务器上计算,接口只对管理员开放。HR2 的 WebDAV 同步/备份和浏览器端加密不再需要(数据在服务器上,用第 4 节的备份)。

## 6. 登录账号(kjx-auth 服务接口)

可选功能。不配置时一切照旧,新建员工照常保存,账号状态显示为未接通(`disabled`)。

### 新员工自动开账号、离职申请停用

- **新建员工**(Directory → Add employee → Create Profile):员工先保存,然后 NB Workbench 调 kjx-auth 的
  `POST /api/service/users` 建账号,总是带 `externalRef` = `nbworkshop:<员工 id>`。**只给状态为 Active 的员工建账号**;
  直接建成 Resigned 的员工不调 Auth(结果 `skipped` / `not_active`),抽屉里也不显示 **Create sign-in account**。
  用户名 = 公司邮箱 `@` 之前的部分,转成小写(`John.Doe@PGNewbuilding.com` → `john.doe`)。邮箱域名必须在
  `NBW_ACCOUNT_EMAIL_DOMAINS` 里(默认 `pgnewbuilding.com`),否则不调 Auth,提示 `email_domain_not_allowed`;
  用户名还必须符合 `^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$`,否则提示先改邮箱。角色由 Auth 决定(只给 NBINS `inspector`),这里不发送角色。
  成员(`member`)也可以操作。临时密码只在弹窗里显示一次,由创建的人当面告诉新同事;它不写入数据库、变更记录或日志。
- **超时与重试**:每次调用(含取令牌)总共最多 8 秒,建账号不自动重试。超时或失败不影响员工保存;之后在抽屉里点
  **Create sign-in account** 重试。因为带了同一个 `externalRef`,Auth 会“重放”之前已建的账号(`replayed: true`),
  发一个新的临时密码(旧的作废),不会建出第二个账号。
  - 那个账号已经完成首次登录(`409 account_in_use`)或已被停用(`409 account_disabled`):直接关联该账号,
    不发密码(结果 `linked_existing`;停用的会提示请管理员在 Auth 里重新启用)。
  - 账号建好了但关联没能写进数据库:仍把临时密码显示给操作人,并提示 “retry to save the link”(`linkSaved: false`);
    过一分钟再点一次即可安全重放并保存关联(会发新密码,前一个作废)。
  - 同一员工同时只能有一个建账号请求(两次点击、两个标签页):第二个返回 `409 provision_in_progress`。
    超过 60 秒的占用视为失效。
  - 用户名已被占用(`username_taken`,不是这个员工的账号)时不会自动关联,请管理员在 Auth 里核对。
- **离职**(状态 Active → Resigned):保存后向 Auth 提交停用申请(`POST /api/service/disable-requests`,只用已关联的 `userId`,
  生效日期 = 离职日期,`externalRef` = `nbworkshop:<员工 id>`),由 Auth 管理员审批停用。**重新入职**(Resigned → Active)时撤回申请;
  若 Auth 回复账号已停用(`userActive: false`),状态为 `account_disabled`,提示请管理员在 Auth 里重新启用。
  员工没有关联账号时**不调 Auth**(不会按邮箱猜用户名),状态 `not_linked`,提示 “No linked sign-in account. Ask an admin to check Auth manually.”
  失败不影响人事保存,抽屉里显示 “Request to admins failed”,可点 **Retry**。这些状态单独保存,不改变员工版本号,不会引起编辑冲突。
- **删除员工**(管理员):删除提交后,若员工有关联账号,提交停用申请(原因 “Employee record deleted in NB Workbench”)。
  接口返回 `{ ok: true, account }`;失败会记录在 Activity,页面提示管理员到 Auth 里手动停用该用户名。
- **HR2 重新导入**(`import-hr2 --force`):导入后,对状态 Active ↔ Resigned 变化且有关联账号的员工,发同样的停用申请/撤回
  (需要配置了下面的服务客户端),并打印结果;没配置时打印需要管理员手动处理的用户名清单。
- 每次操作和结果都记在 Activity 里(`account.provision`、`account.provision_failed`、`account.link_existing`、
  `account.link_save_failed`、`account.disable_request`、`account.disable_not_linked` 等)。

### 配置

1. **Auth 管理员**在 Auth 管理面板为 NB Workbench 建一个服务客户端 `nbworkshop`(client_credentials),允许调用上述
   `/api/service/*` 接口(audience `kjx-auth`),并设置:
   - 应用范围(apps)包含 `nbins`(以及 `nbworkshop` 自己):停用申请/撤回只对“本客户端建的账号”或“在本客户端应用里有角色的账号”有效,
     其他账号一律 `404 user_not_found`,管理员账号会被拒绝;
   - `provisionRoles` = `{"nbins":"inspector"}`:新账号只获得 NBINS 检验员角色。
   - 建账号和停用申请都有限流(`429 rate_limited`,所有尝试都计数),页面会提示稍后再试。
2. 在 `/etc/nbworkshop/nbworkshop.env`(`root:nbworkshop`,`0640`)里加:

   ```bash
   KJX_SERVICE_URL=http://127.0.0.1:8090                 # Auth 的 /api/service/* 所在地址(本机)
   KJX_TOKEN_URL=http://127.0.0.1:8090/oauth/token       # 可省略,默认 KJX_SERVICE_URL + /oauth/token
   NBW_KJX_CLIENT_ID=nbworkshop
   NBW_KJX_CLIENT_SECRET=<密钥>
   NBW_ACCOUNT_EMAIL_DOMAINS=pgnewbuilding.com           # 可省略;逗号分隔,只有这些域名的邮箱才建账号
   ```

   密钥只放在这个文件里,不进仓库,不写日志。只设了 ID 或只设了密钥时服务拒绝启动。地址必须是 HTTPS 或本机 HTTP。
   CLI(`import-hr2`)也读取同样的变量;要让重新导入自动发停用申请,运行 CLI 的 shell 里需要有这些变量
   (例如 `set -a; . /etc/nbworkshop/nbworkshop.env; set +a`,不要把密钥写在命令行参数里)。没有时 CLI 只打印需要手动处理的用户名。
3. `systemctl restart nbworkshop`(数据库迁移 `007_auth_provision_claim` 在启动时自动执行)。

### 给 NBINS 和其他本机应用的只读服务接口

以下接口都只从本机 `127.0.0.1:8791` 提供,沿用同一 service middleware:只认 Auth 签发、`typ` 为 `svc+jwt`、
audience 为 `nbworkshop` 的 `Authorization: Bearer <服务令牌>`;用户令牌(`X-Auth-Token` 或普通用户 Bearer)无效,
只支持 GET(其他方法返回 `405`),响应都带 `Cache-Control: no-store`。公网站点的 nginx 对 `/api/service/` 一律返回
404(见 `deploy/nginx/nbworkshop.example.conf`)。

#### NBINS 船期里程碑(原接口,权限不变)

NBINS 调用 `http://127.0.0.1:8791/api/service/ship-milestones?hull=H2401`,scope 仍为 `ships:read`。
**`hull` 必填**,必须符合 `^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$`,否则 `400 invalid_hull`(不支持不带 `hull` 取全部船)。
匹配时不区分大小写,忽略空格和开头的 `H`/`H-`;项目被隐藏的船也能查到。返回:

```json
{ "ships": [ { "hullNumber": "H2401", "milestones": [ { "key": "start", "label": "Start", "date": "2026-01-01" } ] } ] }
```

每条船只有船号和开工、进坞、出坞、试航、交船日期(未填的日期不返回,按日期排序);不再返回 `projectId`、`projectName`(数据最小化)。

#### 工作日历

`GET http://127.0.0.1:8791/api/service/work-calendar`,scope 为 `calendar:read`。直接读取现有日历并返回:

```json
{
  "revision": 3,
  "holidays": [ { "id": "cn-2026-sf", "name": "Spring Festival", "startDate": "2026-02-15", "endDate": "2026-02-23" } ],
  "workingDays": [ { "id": "wd-2026-sf", "name": "Make-up day", "date": "2026-02-14" } ]
}
```

只包含日历修订号、节假日和调休工作日,不查询也不返回任何员工数据。日历更新后 `revision` 随之递增。

#### 船期

`GET http://127.0.0.1:8791/api/service/ship-schedules`,scope 为 `ship-schedules:read`。查询必须且只能提供一个非空选择器:

- `?hull=<船号>`:最长 100 字符,可含真实船号中的大小写、空格和前导 `H`/`H-`;服务端用 `normalizeHull` 规范化后匹配。
  规范化后为空的 `H`/`H-` 返回空数组,不会退化成全船列表。重复船号会全部返回。
- `?shipId=<id>`:按船 ID 精确查询,不裁剪空格、不忽略大小写,不做规范化。

缺少选择器、同时提供 `hull` 与 `shipId`、同一选择器重复出现或值为空白时返回 `400 invalid_query`;
`hull` 为空白或超过 100 字符时返回 `400 invalid_hull`。未匹配返回 `{ "ships": [] }`。正常响应只有以下字段:

```json
{
  "ships": [
    {
      "shipId": "s1",
      "hullNumber": "H2401",
      "startDate": "2026-01-01",
      "dockInDate": "2026-02-01",
      "dockOutDate": "2026-03-01",
      "trialDate": "",
      "deliveryDate": "2026-05-01",
      "contractDeliveryDate": ""
    }
  ]
}
```

日期均为 `YYYY-MM-DD`;未填写的 `trialDate`、`contractDeliveryDate` 明确返回空字符串。不返回项目、人员、排班、排序号或其他额外数据。

**Auth 管理员**按客户端实际需要授予 `ships:read`、`calendar:read` 或 `ship-schedules:read`,并允许 audience `nbworkshop`;
原 NBINS 客户端仍只需 `ships:read`,不要用新 scope 替换它。部署新构建后重启 `nbworkshop` 即可,本次接口不需要数据库迁移或新增环境变量。

## 8. 自动部署(GitHub Actions)

`main` 上 CI 通过后,`.github/workflows/deploy.yml` 会在 Actions 里构建,把 `packages/api/dist` 和 `packages/web/dist`
rsync 到服务器的 `/opt/nbworkshop-staging`,再运行 `sudo /usr/local/bin/nbworkshop-deploy` 换上新文件并重启服务。
`nbworkshop` 用户写不了 `/opt/nbworkshop`,所以要先由 root 做一次下面的准备。

仓库 Secrets:`DEPLOY_HOST`、`DEPLOY_PORT`、`DEPLOY_USER`(`nbworkshop`)、`DEPLOY_KEY`(私钥)。

一次性准备(root):

```bash
install -d -m 755 -o nbworkshop -g nbworkshop /opt/nbworkshop-staging

cat > /usr/local/bin/nbworkshop-deploy << 'EOF'
#!/bin/bash
set -euo pipefail
rsync -a --delete /opt/nbworkshop-staging/packages/api/dist/ /opt/nbworkshop/packages/api/dist/
rsync -a --delete /opt/nbworkshop-staging/packages/web/dist/ /opt/nbworkshop/packages/web/dist/
systemctl restart nbworkshop
echo "Deployed $(date -u +%Y-%m-%dT%H:%M:%SZ)"
EOF
chown root:root /usr/local/bin/nbworkshop-deploy
chmod 755 /usr/local/bin/nbworkshop-deploy

echo 'nbworkshop ALL=(root) NOPASSWD: /usr/local/bin/nbworkshop-deploy' > /etc/sudoers.d/nbworkshop
chmod 440 /etc/sudoers.d/nbworkshop
visudo -cf /etc/sudoers.d/nbworkshop
```

检查(用 nbworkshop 用户):`test -w /opt/nbworkshop-staging && sudo -n -l /usr/local/bin/nbworkshop-deploy`。

自动部署只换 `dist`,不动 `node_modules`。依赖(`pnpm-lock.yaml`)有变化时,要在服务器上手动 `pnpm install --frozen-lockfile`。
