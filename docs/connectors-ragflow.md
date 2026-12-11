# RAGFlow connector / RAGFlow 连接器

## 配置

在「连接器」中新建 ragflow，填写：

- **服务地址**：现有 RAGFlow 的地址，例如 `http://127.0.0.1:9380`，也可填写以 `/api/v1` 结尾的 API 根地址。反向代理的路径前缀会保留。地址相对于运行 Octop 的主机；两者运行在不同容器中时，可使用可互通的内网 IP、`host.docker.internal` 或已有的 HTTPS 反向代理地址；公开地址要求 HTTPS。
- **API Key**：在 RAGFlow 用户菜单的「API」页面生成。密钥通过 Octop 现有凭证存储加密保存，编辑时留空会保留原密钥。
- **默认知识库 ID**（可选）：逗号分隔的 dataset ID，不能使用知识库名称。留空时，让专家先列出知识库，选择 ID 后检索或归档。此设置是检索默认值，专家仍可检索该 API Key 有权限访问的其他知识库；一旦填写，`ingest_text` 只能写入这些 ID。

保存前可点击「测试连接」。测试会使用密钥请求知识库列表，能识别鉴权失败、网络错误，以及 HTTP 200 中的 RAGFlow 业务错误；没有知识库时也可验证连接成功。

在专家或对话中选用该连接器后，可尝试：

> 列出 RAGFlow 里的知识库，在“员工手册”里搜索请假规定，并标出文档名称。

提供四个工具：

| 工具 | 用途 |
|------|------|
| `list_datasets` | 分页列出当前凭证可见的知识库及其 ID |
| `search` | 按问题检索指定或默认知识库，返回最多 8 条片段以及来源文档、知识库、相似度和位置信息 |
| `read_document` | 根据检索返回的知识库 ID、文档 ID，分页读取已解析的文档片段 |
| `ingest_text` | 把一段 Markdown 或纯文本归档为新文档，并开始异步解析。每次都新建文档，不更新、不删除已有文档 |

检索片段最多返回 1200 字符；读取文档时每个片段最多 4000 字符，并用 `truncated` 标记截断。分页默认每页 20 条、最多 50 条。检索需要 RAGFlow 中的文档已完成解析。归档正文最多 20 万字符。

填写了默认知识库 ID 时，`ingest_text` 只能写入这些 ID；只配置了一个时可以省略 `dataset_id`。未填写时，必须传入 `dataset_id`，实际能否写入仍由 API Key 的权限决定。解析完成前，新文档检索不到。内置分块流水线走 `POST /datasets/{id}/chunks`；若数据集使用 ingestion pipeline，则改走 `POST /documents/ingest`（`run=1`，不删除已有分块）。文件已上传但两种解析都失败时，工具仍返回 `document_id`，并用 `parse_started: false` 与 `parse_error` 说明原因，避免重试再传一份。

此连接器通过 RAGFlow 的公开 HTTP API 接入，无需额外启动 MCP 服务。文档、解析和索引继续由 RAGFlow 管理；不会导入或同步到 Octop 内置知识库。

## Configuration

Create a **ragflow** connector, enter its service URL and API Key, and optionally set comma-separated default dataset IDs. The service URL is resolved from the Octop host, supports reverse-proxy prefixes, and accepts either the service origin or an `/api/v1` API root. Public remote URLs require HTTPS; loopback/private IPs and local hostnames such as `host.docker.internal` may use HTTP.

Test the connection, save it, then select the connector for your expert or conversation. Ask the expert to list datasets, search a chosen dataset, and read the returned documents. Dataset IDs are retrieval defaults: the expert can still search other datasets the API Key can access. When they are set, `ingest_text` can write only to those IDs. Editing without a new API Key preserves the stored key.

The tools are `list_datasets`, `search`, `read_document`, and `ingest_text`. Search returns up to eight source passages with dataset/document IDs, names, scores, and positions. Passages are limited to 1200 characters for search and 4000 for document reading, with explicit truncation markers. Lists use pagination (20 items by default, at most 50). Documents must already be parsed in RAGFlow before search can see them. `ingest_text` archives up to 200,000 characters as a new Markdown document and starts parsing. It never updates or deletes an existing document.

When default dataset IDs are set, ingest can write only to those IDs. A single default ID can be omitted. With no default, `dataset_id` is required, and the API Key still decides whether the write is allowed. Built-in chunking datasets are parsed with `POST /datasets/{id}/chunks`. Datasets on an ingestion pipeline fall back to `POST /documents/ingest` with `run` `1` and `delete` false. If the file uploaded but neither parse call succeeds, the tool still returns `document_id` with `parse_started: false` and `parse_error`, so a retry does not upload a second copy.

This integration uses RAGFlow's public HTTP API, requires no separate MCP server, and keeps the existing Octop knowledge base independent. It does not synchronize documents into Octop.

## References / 参考

- [RAGFlow HTTP API](https://ragflow.io/docs/http_api_reference) — datasets, retrieval, document upload, and parse endpoints.
- [Acquire RAGFlow API Key](https://ragflow.io/docs/acquire_ragflow_api_key).
- Connector icon: [official RAGFlow SVG](https://github.com/infiniflow/ragflow/blob/main/web/public/logo.svg), from the [Apache-2.0 licensed project](https://github.com/infiniflow/ragflow/blob/main/LICENSE).
