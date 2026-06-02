# Sub2API API Key Ranking

一个 Chrome 浏览器扩展，用于在 Sub2API 管理端 `admin/usage` 页面按 API Key 汇总排行。

![](./README.assets/%E6%88%AA%E5%9B%BE_20260602150729.png)

## 功能

- 从当前站点的 `/api/v1/keys` 获取全部 API Key。
- 对每个 Key 调用 `/api/v1/admin/usage/stats?api_key_id=...` 获取汇总数据。
- 默认按实际费用 `total_actual_cost` 降序排行。
- 自动跟随当前使用记录页面最近一次请求中的 `start_date`、`end_date`、`timezone`。
- 页面右上角注入“API Key 排行”按钮。
- 支持按实际费用、Token、请求数排序。
- 支持复制 CSV。
- 不在 UI 中展示完整 `sk-...` 密钥。

## 安装

1. 下载或克隆本仓库。
2. 打开 Chrome，进入 `chrome://extensions/`。
3. 打开右上角“开发者模式”。
4. 点击“加载已解压的扩展程序”或“加载未打包的扩展程序”。
5. 选择本项目目录。
6. 打开或刷新你的 Sub2API 管理端使用记录页面：

   ```text
   http://你的域名或IP/admin/usage
   https://你的域名/admin/usage
   ```

7. 页面右上角出现“API Key 排行”按钮即安装成功。

![image-20260602152415533](./README.assets/image-20260602152415533.png)

## 使用

1. 先在 Sub2API 的“使用记录”页面选择你要看的时间范围。
2. 点击页面右上角“API Key 排行”。
3. 插件会先读取 `/api/v1/keys` 的全部 Key，再逐个请求统计接口。
4. 等待进度显示完成。
5. 可切换排序指标：
   - 实际费用
   - Token
   - 请求数
6. 如需导出，点击“复制 CSV”。



## 自动适配说明

扩展没有写死 IP 或域名。

它会匹配任意：

```text
http://*/admin/usage*
https://*/admin/usage*
```

但真正注入前会检查页面是否像 Sub2API 管理端页面：

- URL 路径必须是 `/admin/usage`
- 页面标题包含 `Sub2API`，或页面里同时存在 `/admin/usage` 和 `/keys` 导航链接

接口请求始终使用当前页面同源地址，例如：

```text
/api/v1/keys
/api/v1/admin/usage/stats
```

所以客户部署在不同 IP、域名、端口或 HTTPS 下都能使用。

## 权限说明

`manifest.json` 中的权限为：

```json
{
  "matches": ["http://*/admin/usage*", "https://*/admin/usage*"],
  "host_permissions": ["http://*/api/v1/*", "https://*/api/v1/*"]
}
```

这些权限用于在不同客户自己的 Sub2API 部署地址上运行。扩展只在 `admin/usage` 页面注入，并只请求当前站点的 Sub2API API。

## 排查

如果没有看到按钮：

1. 确认当前页面地址是 `/admin/usage`。
2. 确认已经登录 Sub2API 管理端。
3. 在 `chrome://extensions/` 中确认扩展已启用。
4. 修改或重新加载扩展后，需要刷新 `admin/usage` 页面。

如果按钮出现但数据加载失败：

1. 确认当前账号能访问 `/api/v1/keys`。
2. 确认当前账号能访问 `/api/v1/admin/usage/stats`。
3. 打开浏览器开发者工具 Console 查看错误信息。
4. 检查是否有反向代理路径改写导致 `/api/v1/...` 不可访问。

## 开发检查

检查 JavaScript 语法：

```bash
node --check content.js
```

检查 manifest JSON：

```bash
node -e "JSON.parse(require('fs').readFileSync('manifest.json', 'utf8')); console.log('ok')"
```
