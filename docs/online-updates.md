# 官网部署与在线更新

## 发布更新

从 GitHub Release 下载与版本对应的 imokecal-desktop-<版本>-windows-x64-update.zip，解压到 imokecal.imoke.org 的网站根目录。归档中的 updates 目录会与站点的 updates 目录合并。

```text
网站根目录/
  updates/
    1.2.0.11/
      app.asar.gz
    latest-zip.json
    latest.json
```

ZIP 已包含打包时生成的两份签名清单。1.2.0.10 及以上客户端优先读取 /updates/latest-zip.json，1.2.0.9 读取 /updates/latest.json，两份清单指向同一个版本文件。每次发布时解压新的发行 ZIP，即可同时部署新版和签名清单。

在「设置 → 通用」启用「启动时检查更新」后，应用在启动时检查一次。运行期间可从「设置 → 在线更新」手动检查。发现新版后，选择「下载并更新」，独立更新器会在程序退出后验证、替换程序文件，并重新打开日历。

清单和版本文件直接从网站返回。让 Nginx、Apache 或静态站点服务按原始字节提供 app.asar.gz，并让两份清单及时重新验证缓存。版本目录中的文件可以长期缓存。客户端请求使用 `Mozilla/5.0 (iMoke-Calendar/1.2.0.11)` 格式的 User-Agent，末尾是发出请求的客户端版本。

```regex
^Mozilla/5\.0 \(iMoke-Calendar/[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\)$
```

## 维护者打包

首次使用 Windows x64 绿色版可从 [GitHub Releases](https://github.com/immoke/imokecal-desktop/releases/latest) 下载完整 ZIP。绿色版的 resources/imokecal-update.exe 是独立更新器。

在线更新适用于相同的 Electron 运行时、原生资源和更新器协议。构建完整绿色版后，从该发行包提取程序目录作为 --target，使用仍在使用的旧版绿色目录作为 --base。可以重复传入 --base，以兼容保留不同版本 EXE 的用户。

```powershell
node scripts/package-online-update.mjs --target .\dist\win-unpacked --base E:\Releases\imokecal-1.2.0.9 --base E:\Releases\imokecal-1.2.0.10 --out .\dist
```

脚本生成一个可上传至 GitHub Release 的 Windows 更新 ZIP。签名私钥由 Windows DPAPI 保存在 .update-signing/private-key.dpapi，打包必须使用与应用内嵌公钥配对的现有密钥。

在线更新只替换 resources/app.asar，安装完成后保留 app.asar.update-backup。遇到 Windows 运行时更新时，使用完整绿色包。
