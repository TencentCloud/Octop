# Octop Docker 部署

---

本目录包含 Octop 的 Docker 构建与部署相关文件。

### 文件说明

| 文件 | 说明 |
|------|------|
| `Dockerfile` | 多阶段镜像定义（构建上下文为仓库根目录） |
| `../.dockerignore` | 构建上下文忽略规则（Podman 与 BuildKit 均适用） |
| `docker_build.sh` | 从源码构建镜像（默认开启 BuildKit 缓存） |
| `docker-compose.yml` | 本地开发 / 自托管一键启动 |
| `docker-compose.cn.yml` | 同一套服务，拉取 `ghcr.nju.edu.cn/tencentcloud/octop:latest`（不本地构建） |
| `docker-compose.postgres.yml` | 仅 PostgreSQL（+ pgvector）开发/测试库；扩展在 `postgres/init-vector.sql` |
| `docker-compose.cluster.yml` | 实验用：一台 PostgreSQL 加两个数据目录分开的 Octop |
| `postgres/init-vector.sql` | 实例级 `CREATE EXTENSION vector`（initdb.d；**不**进 Octop 迁移） |
| `docker-entrypoint.sh` | 容器入口：首次初始化数据库并启动服务 |

### 快速开始

**方式一：Compose（推荐）**

在仓库根目录执行：

```bash
docker compose -f deploy/docker/docker-compose.yml up -d --build
```

访问 `http://localhost:8088`。设置了合格的 `OCTOP_DEFAULT_PASSWORD`（≥8 位且同时包含字母和数字）时，首次启动会创建管理员，并把凭据写入 `/data/.octop/credential.txt`。未设置，或密码被策略拒绝（过短、缺字母/数字、常见弱密码）时，**不**自动建账号，打开页面走设置向导；向导口令在 `/data/.octop/octop-login.txt`（`credential.txt` 里也有说明）。在向导里自行设置管理员密码。

Compose 将多 agent 服务的文件描述符限制设为 65535。服务启动时也会在继承的 hard limit 内将 soft limit 提升至最多 65535，并记录实际限额。已有容器需重新创建才能应用 Compose 限额变化；仅重启不会改变容器的 hard limit。

**方式二：构建脚本**

```bash
bash deploy/docker/docker_build.sh
docker run -d \
  --name octop \
  --ulimit nofile=65535:65535 \
  -p 8088:8088 \
  -v octop-data:/data/.octop \
  -e HOME=/data \
  octop:latest
```

已发布标签：`ghcr.io/tencentcloud/octop:<version>` 和 `:latest` 是精简版。`:<version>-full` 和 `:full` 才带桌面、OCR 和本地向量。本地构建默认是完整版，精简版要加 `--build-arg OCTOP_IMAGE_VARIANT=lite`。`docker-compose.cn.yml` 和 `docker-compose.cluster.yml` 拉取的 `:latest` 是精简版。知识库要用本地 ONNX 向量或本地 OCR，请使用 `:<version>-full`（见[知识库依赖](#知识库依赖)）。

### 国内镜像加速

构建时可通过环境变量加速依赖下载：

```bash
PIP_INDEX_URL=https://mirrors.cloud.tencent.com/pypi/simple \
PIP_TRUSTED_HOST=mirrors.cloud.tencent.com \
NPM_REGISTRY=https://mirrors.cloud.tencent.com/npm/ \
APT_MIRROR=mirrors.cloud.tencent.com \
bash deploy/docker/docker_build.sh
```

### 常用环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `HOME` | `/data` | 必须为 `/data`，数据目录映射到 `~/.octop` |
| `OCTOP_PORT` | `8088` | HTTP 服务端口 |
| `OCTOP_DEFAULT_PASSWORD` | _(未设置)_ | 首次管理员密码（≥8 位，字母+数字）。合格则 `octop init` 建账号；未设置或不合格则走 Web 设置向导 |
| `OCTOP_ADMIN_USERNAME` | `admin` | 首次管理员用户名 |
| `OCTOP_DATABASE_URL` | — | PostgreSQL DSN（或其他 `OCTOP_DATABASE_*`，见 [configuration.md](../docs/configuration.md)） |
| `OCTOP_DATABASE_DRIVER` | — | 通过环境变量覆盖时：`sqlite` \| `postgresql` |
| `OPENAI_API_KEY` | — | OpenAI 兼容 API Key |
| `DASHSCOPE_API_KEY` | — | 阿里云通义千问 API Key |

Compose 可在 `deploy/docker/.env` 中配置上述变量。注意：`.env` 只参与 Compose 插值，变量必须出现在 `docker-compose.yml` 的 `environment:` 中才会进入容器。也可把相同键写入挂载数据目录下的 `~/.octop/env`。

### Node.js

运行镜像带 Node.js 22（`node` / `npm` / `npx`），与构建前端时使用的版本相同，供依赖 Node 的技能和专家 shell 使用。工具链从构建阶段的 `node:22-slim` 复用。已有部署需要重新构建或升级镜像后才会带上 Node.js；仅重启旧镜像无效。`npm install -g` 装进容器可写层，重建容器后需要重装。 Office 转 PDF 预览需要 Node >= 22.19 和 npm；默认不自动联网安装；使用 `octop office-preview install` 安装 LibreOffice Kit，或显式设置 `OCTOP_OFFICE_PREVIEW_AUTO_INSTALL=1` 开启向导完成后的启动安装。失败时保留原查看器。引擎不随镜像分发，应持久化 `$OCTOP_HOME` 以保留安装。

### 知识库依赖

只有完整版镜像包含 `local-embedding` 和 `knowledge-ocr` 可选依赖：即发布的
`:<version>-full`、`:full` 标签，以及默认的本地构建。精简版（`:<version>`、
`:latest` 或 `OCTOP_IMAGE_VARIANT=lite`）只装 `browser`，无法使用本地 ONNX 向量和
本地 OCR；使用精简版时请改用远程向量 / OCR 模型。

完整版的两次依赖安装均指定这些 extras，避免最后一次 `uv sync` 将其移除。构建时会
检查嵌入与 OCR 模块能否导入；不会下载模型权重，也不会自动开启知识库或 OCR。

通过控制台安装到运行中容器的依赖位于容器可写层，重建容器后会丢失。应拉取
`ghcr.io/tencentcloud/octop:<version>-full`（或按默认完整版本地构建），而不是依赖
运行时安装。保留 `/data/.octop` 数据卷，即可保留配置、知识库索引与本地嵌入模型缓存。
升级时新标签也要带 `-full` 后缀：换成 `:<version>` 或 `:latest` 就是精简版，使用
本地向量的知识库会不可用，直到换回完整版。

### 数据持久化

- Compose 把当前用户的 `~/.octop` 挂到容器 `/data/.octop`。已有安装不用改配置、不用迁数据，升级后仍是这个目录
- compose 文件写的是 `${HOME}/.octop`（`HOME` 未设置时为 `/root/.octop`）。字面 `~` 在 `HOME` 缺失时不会被 Compose 展开，会挂到 compose 文件旁一个空的 `~` 目录
- `docker run` 示例使用命名卷 `octop-data`
- 首次启动：`OCTOP_DEFAULT_PASSWORD` 合格则执行 `octop init` 并写入 `credential.txt`；未设置或不合格则不建管理员，向导口令写入 `/data/.octop/octop-login.txt`，打开页面完成设置（容器不会因弱密码退出）。

### Kubernetes

多副本、共用 PostgreSQL（含 pgvector）和统一入口的 Helm chart 在 [../helm/octop/README_CN.md](../helm/octop/README_CN.md)。

### 健康检查

镜像内置 `HEALTHCHECK`，探测 `GET /api/health`：

```bash
curl http://localhost:8088/api/health
```

### 常用运维命令

```bash
docker logs -f octop
docker exec -it octop octop --version
docker compose -f deploy/docker/docker-compose.yml down
docker compose -f deploy/docker/docker-compose.yml up -d --build
```
