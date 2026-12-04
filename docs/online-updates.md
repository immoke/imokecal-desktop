# 官网部署与在线升级

## 站点目录

把仓库的 `site/` 目录内容放到 `https://imokecal.imoke.org/` 的网站根目录。站点使用静态文件，可以由 Nginx、Apache 或现有静态站点服务提供。

```text
网站根目录/
  index.html
  docs.html
  privacy.html
  style.css
  mark.svg
  fonts/
  screenshots/
  updates/
    index.html
    latest.json
    1.2.0.10/
      delta-<旧程序包的 SHA256>.gz
      app.asar.gz
```

`latest.json` 和版本目录由打包脚本生成。开启自动检查后，应用启动时读取清单。也可以从「设置 → 在线更新」手动检查。

下载清单和更新包时，客户端使用 `Mozilla/5.0 (iMoke-Calendar/1.2.0.8)` 这样的 User-Agent，末尾是发起请求的客户端版本。服务器可用下面的正则放行所有四段版本号。将限制应用于 `/updates/latest.json` 和版本目录内的 `.gz` 文件，官网和帮助页面仍可用浏览器访问。清单和更新包直接返回文件内容。

```regex
^Mozilla/5\.0 \(iMoke-Calendar/[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\)$
```

仍使用旧域名的绿色版需要先换成指向新域名的完整绿色版，才能从新地址检查更新。

## 首次给用户发完整绿色版

在项目根目录执行 `npm run pack:win`，把 `dist/*-windows-x64-portable.zip` 提供给初装用户。绿色包内的 `resources/imokecal-update.exe` 是独立的 Windows 更新程序。

网站的「下载 Windows x64 绿色版」链接默认指向 GitHub Releases。若把完整 ZIP 放在自己的网站，修改 `site/index.html` 中的下载链接。

发布者的签名私钥位于 `.update-signing/private-key.dpapi`，由当前 Windows 用户的 DPAPI 加密。留存在打包端，勿上传或提交。应用和独立更新器都使用 `src/main/update-public-key.json` 中的公钥。新项目可用 `pwsh -File scripts/init-update-signing.ps1` 初始化，已经发布绿色包的项目须继续使用与其公钥配对的私钥。

## 打包以后每次更新

更新 `package.json` 和 `package-lock.json` 的版本，保证 `shortVersion` 比待升级版本高。用同一个 Electron 运行时构建 Windows 程序目录。

```powershell
npm run build
npx --no-install electron-builder --win --x64 --dir --publish never
pwsh -NoProfile -File scripts/package-windows-portable.ps1 -PrepareOnly
```

`--base` 指向已经发给用户的绿色版解压目录，上次更新后可保留一份对应的程序目录作为下一次打包基准。不同基准可重复传入 `--base`，用于支持跳过中间版本。

```powershell
node scripts/package-online-update.mjs --target .\dist\win-unpacked --base E:\Releases\imokecal-1.2.0.9 --out .\site\updates
```

脚本输出每个包的路径和字节数。能匹配旧 `app.asar` 哈希时，客户端选用对应的增量包。默认还提供压缩后的 `app.asar.gz`，供相同运行时、增量无法匹配的用户使用。加 `--delta-only` 可只生成增量包，同一运行时的其他旧版本需要完整绿色包。

把新版本目录上传完成后，再替换网站上的 `latest.json`。让 `latest.json` 及时重新验证缓存，版本目录中的包可长期缓存。以二进制文件原样提供 `.gz`，无需为其设置 HTTP `Content-Encoding: gzip`。保留仍需供旧客户端读取的版本目录。

## 生成离线覆盖更新包

打包 Windows 目录后，可以用上一版完整绿色 ZIP 的解压目录作为基准，一起生成完整绿色版和离线更新包。

```powershell
pwsh -NoProfile -File scripts/package-windows-portable.ps1 -UpdateBaseDirectory E:\Releases\imokecal-1.2.0.8
```

把生成的 `*-windows-x64-manual-update.zip` 放到 GitHub Release。用户先从托盘退出日历，再将 ZIP 里的内容解压到已有的程序根目录，确认覆盖。`resources/` 应与原有的 `resources/` 合并，数据库继续从原目录读取。

当 Electron、运行时资源或独立更新器协议变化时，发布新的完整绿色包。普通增量更新只替换 `resources/app.asar`，独立更新器会留下 `app.asar.update-backup`，本地日历数据库和账户配置在程序目录中继续使用。
