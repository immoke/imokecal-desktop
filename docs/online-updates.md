# 官网部署与统一升级包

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
    latest-zip.json
    1.2.0.10/
      imokecal-desktop-1.2.0.10-windows-x64-update.zip
```

`latest-zip.json` 和版本目录由打包脚本生成。开启自动检查后，应用启动时读取签名清单。也可以从「设置 → 在线更新」手动检查。官网和 GitHub Release 可以共用同一个更新 ZIP。

下载清单和更新包时，客户端使用 `Mozilla/5.0 (iMoke-Calendar/1.2.0.10)` 这样的 User-Agent，末尾是发起请求的客户端版本。服务器可用下面的正则放行所有四段版本号。限制适用于 `/updates/latest-zip.json` 和版本目录内的更新 ZIP。若官网仍保留旧更新服务，其 `latest.json` 和 `.gz` 文件可继续使用原规则。清单和更新包直接返回文件内容。

```regex
^Mozilla/5\.0 \(iMoke-Calendar/[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\)$
```

已安装 1.2.0.9 绿色版的用户首次切换时，可手动下载统一更新 ZIP 并覆盖。旧更新器只能自动安装旧格式的更新。支持统一 ZIP 的版本优先读取 `latest-zip.json`，新清单返回 404 时仍可读取旧的 `latest.json`。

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

`--base` 指向已发布的绿色版解压目录。不同基准可重复传入 `--base`。已在线更新或手动覆盖的程序会继续使用原 Windows 可执行文件，制作后续更新时应把仍在使用的基准一起传入。

```powershell
node scripts/package-online-update.mjs --target .\dist\win-unpacked --base E:\Releases\imokecal-1.2.0.9 --out .\site\updates
```

脚本输出一个 `*-windows-x64-update.zip` 和一份 `latest-zip.json` 签名清单。将 ZIP 上传到官网对应版本目录，再替换网站上的清单。同一个 ZIP 可直接作为 GitHub Release 的更新附件。让清单及时重新验证缓存，版本目录中的 ZIP 可长期缓存。

## 手动覆盖

从托盘退出日历，将 ZIP 内容解压到 `imokecal-desktop.exe` 所在目录并确认覆盖。`resources/` 应与原有的 `resources/` 合并，数据库继续从原目录读取。

当 Electron、运行时资源或独立更新器协议变化时，发布新的完整绿色包。普通更新只替换 `resources/app.asar`。在线更新完成后，独立更新器会保留 `app.asar.update-backup`。
