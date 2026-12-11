# Github Actions PonWrt nokia_xg-040g-mf AN7583

[PonWrt](https://github.com/pbs05/ponwrt)

- fork 自 [zanbzx/Actions-Airoha](https://github.com/zanbzx/Actions-Airoha)
- 其上游为 [Ljzkirito/Actions-Airoha](https://github.com/Ljzkirito/Actions-Airoha)（P3TERX Actions-OpenWrt 模板）
- 固件源码：`pbs05/ponwrt`，固定 tag `snapshot-20261116`

## 本仓库相对上游的改动

| 类别 | 内容 |
|---|---|
| VPN 二合一页 | `files/www/.../view/vpn-admin.js` + `rpcd/ucode/luci.openvpn-admin`：OpenVPN / WireGuard / OpenConnect 合并在一个「VPN 管理」入口 |
| OpenConnect | `files/etc/init.d/ocserv`、`ocserv.conf.template`、ocserv 子页 |
| 证书自动化 | `files/usr/sbin/vpn-cert-sync.sh` + `files/etc/crontabs/root`：acme 续期后把证书路径同步给 ocserv / uhttpd |
| 平台补丁 | `files/etc/uci-defaults/*`：软件源修复、HTTPS 打开、Tailscale 网段、LuCI 命令按钮、权限兜底 |
| PON | `files/etc/modules.d/airoha-xpon` 与 `files/etc/uci-defaults/91-pon-bwmap`：固化 `xgpon_stock_bwmap=1` |
| 包增删 | 增 ocserv/acme 系；删 `luci-app-gecoosac`、`rtp2httpd` 系、`luci-app-wireguard`（只删独立页面，`kmod`/`tools`/`proto`/`rpcd-mod` 全部保留） |

`pon.patch` 已删除：其内容（`AIROHA_XGPON_BWM_CHK_CTRL_STOCK 0x00820000`）已由驱动内的模块参数
`xgpon_stock_bwmap` 实现，补丁从未被任何脚本 apply，留着只会误导。

## 版本锁定

`feeds.conf.default` 里三个第三方 feed 用 `^<commit>` 钉死（语法见源码树 `scripts/feeds`），
上游改坏或删库都不影响编译：

| feed | 固定到 | 日期 |
|---|---|---|
| `pon_drivers` | `342bb3a` | 2026-11-19 |
| `pon_userspace` | `7fa0b19` | 2026-11-22 |
| `luci_airoha` | `9263b4a` | 2026-11-08 |

想升级某个 feed：把对应行的 commit 换成新的即可，一次只改一个，编不过就换回来。

## 编译

Actions → Build → Run workflow，`Config = xg-040g-mf-ubi-mini.config`，`Cache = false`。

## 刷机后需要手动做一次的事

固件里不含任何个人域名、证书或账号，功能齐全但数据为空：

1. acme：填自己的域名申请证书（或自签），确认 `uhttpd.main.cert/key` 指向真实文件后 443 才能起来；
2. VPN 管理：建自己的 OpenVPN 账号 / WireGuard peer / OpenConnect 用户。

## 相关参考

- [超简单云编译](https://github.com/281677160/build-openwrt)
- [借助 GitHub Actions 的 OpenWrt 在线集成自动编译](https://github.com/KFERMercer/OpenWrt-CI)
- [qughij/openwrt-xiaoyu_xy-c5](https://github.com/qughij/openwrt-xiaoyu_xy-c5)
- [SuLingGG/OpenWrt-Rpi](https://github.com/SuLingGG/OpenWrt-Rpi)
- [IvanSolis1989/OpenWrt-DIY](https://github.com/IvanSolis1989/OpenWrt-DIY)
- [garypang13/OpenWrt](https://github.com/garypang13/OpenWrt)
- [zlxj2000/Openwrt-firmware](https://github.com/zlxj2000/Openwrt-firmware)
- [SuLingGG/Action-OpenWrt-Plus](https://github.com/SuLingGG/Action-OpenWrt-Plus)
- [Lancenas/Actions-Lean-OpenWrt](https://github.com/Lancenas/Actions-Lean-OpenWrt)
- [Lancenas/actions-openwrt-helloworld](https://github.com/Lancenas/actions-openwrt-helloworld)
- [xiaorouji/openwrt-passwall](https://github.com/xiaorouji/openwrt-passwall)
- [kenzok8/openwrt-packages](https://github.com/kenzok8/openwrt-packages)
- [kenzok8/small](https://github.com/kenzok8/small)
- [基本的Git技能](https://www.liaoxuefeng.com/wiki/896043488029600)
- [面向小白的Github_Action使用workflow自动编译lean_openwrt教程](https://zhuanlan.zhihu.com/p/94402324)
- [关于Github Action自动编译Lean_Openwrt的配置修改问题](https://zhuanlan.zhihu.com/p/94527343)
- [firker/diy-ziyong](https://github.com/firker/diy-ziyong)
- [xiaoqingfengATGH/feeds-xiaoqingfeng](https://github.com/xiaoqingfengATGH/feeds-xiaoqingfeng)

## Acknowledgments

- [Microsoft](https://www.microsoft.com)
- [Microsoft Azure](https://azure.microsoft.com)
- [GitHub](https://github.com)
- [GitHub Actions](https://github.com/features/actions)
- [tmate](https://github.com/tmate-io/tmate)
- [mxschmitt/action-tmate](https://github.com/mxschmitt/action-tmate)
- [csexton/debugger-action](https://github.com/csexton/debugger-action)
- [Cisco](https://www.cisco.com/)
- [OpenWrt](https://github.com/openwrt/openwrt)
- [Lean's OpenWrt](https://github.com/coolsnowwolf/lede)
- [Lienol's OpenWrt](https://github.com/Lienol/openwrt)
- [Cowtransfer](https://cowtransfer.com)
- [WeTransfer](https://wetransfer.com/)
- [Mikubill/transfer](https://github.com/Mikubill/transfer)

## License

[MIT](https://github.com/P3TERX/Actions-OpenWrt/blob/main/LICENSE) © P3TERX
