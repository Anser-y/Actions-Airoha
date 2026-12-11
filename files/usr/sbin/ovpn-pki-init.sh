#!/bin/sh
# ovpn-pki-init.sh — 补齐 OpenVPN 所需的 PKI（CA / 服务端证书 / DH / CRL）
#
# 背景：固件不带任何证书（"干净固件"的要求），而「VPN 管理」页签发的客户端
#       证书必须由本机 CA 签发。干净刷机后 /etc/easy-rsa/pki 是个空壳，
#       easyrsa build-client-full 直接报
#       "Missing expected CA file: ca.crt (perhaps you need to run build-ca?)"。
#
# 调用方（两处，逻辑只此一份）：
#   /etc/uci-defaults/90-ovpn-pki-init   刷机首启自动跑一次
#   luci.openvpn-admin 的 pki_init 方法  页面上的「初始化 PKI」按钮
#   （uci-defaults 里的脚本执行后会被 boot 删除，所以真正逻辑必须放在 sbin 下）
#
# 幂等：ca.crt 已存在就完全不动，绝不覆盖既有 PKI。
#       2.1 用 sysupgrade 保留配置升级时，原 CA 与 index.txt 原样保留
#       （/lib/upgrade/keep.d/openvpn-easy-rsa 已保留 /etc/easy-rsa/pki/）。
# 失败不阻塞启动：任何一步出错只记 syslog，退出码恒为 0。

set -u

ER_DIR=/etc/easy-rsa
PKI=$ER_DIR/pki
OVPN_PKI=/etc/openvpn/pki
CRL=/etc/openvpn/crl.pem
TAG=ovpn-pki-init

log() { logger -t "$TAG" "$*"; }

[ -x /usr/bin/easyrsa ] || { log "easyrsa 不存在，跳过"; exit 0; }
[ -f "$ER_DIR/vars-server" ] || { log "缺少 vars-server，跳过"; exit 0; }

export EASYRSA_PKI="$PKI"
export EASYRSA_VARS_FILE="$ER_DIR/vars-server"

# ---------- 1) CA ----------
if [ ! -f "$PKI/ca.crt" ]; then
	# 有私钥没证书属于异常状态，宁可不动也不覆盖
	if [ -f "$PKI/private/ca.key" ]; then
		log "存在 ca.key 却缺 ca.crt，跳过自动初始化以免覆盖"
		exit 0
	fi

	mkdir -p "$PKI"
	# 关键坑：包里预置了空的 private/、reqs/ 但没有 issued/。
	# 直接 build-ca 会"成功"，但随后的 build-server-full 报
	# "Missing expected CA dir: issued"，所以必须先 init-pki 重建目录骨架。
	# init-pki 会删掉 PKI 目录内容——此处 ca.crt 本来就不存在，不会误删已有 CA。
	if ! ( cd "$ER_DIR" && easyrsa --batch init-pki ) >/dev/null 2>&1; then
		log "init-pki 失败，放弃本次初始化"
		exit 0
	fi

	if out=$( cd "$ER_DIR" && easyrsa --batch build-ca nopass 2>&1 ); then
		log "CA 已生成"
	else
		log "build-ca 失败：$(echo "$out" | tail -2 | tr '\n' ' ')"
		exit 0
	fi
fi

# ---------- 2) 服务端证书 ----------
mkdir -p "$OVPN_PKI" "$PKI/issued"
[ -f "$OVPN_PKI/ca.crt" ] || cp -f "$PKI/ca.crt" "$OVPN_PKI/ca.crt"

if [ ! -f "$OVPN_PKI/server.crt" ] || [ ! -f "$OVPN_PKI/server.key" ]; then
	if [ ! -f "$PKI/issued/server.crt" ]; then
		out=$( cd "$ER_DIR" && easyrsa --batch build-server-full server nopass 2>&1 ) \
			|| log "build-server-full 失败：$(echo "$out" | tail -2 | tr '\n' ' ')"
	fi
	[ -f "$PKI/issued/server.crt" ] && cp -f "$PKI/issued/server.crt" "$OVPN_PKI/server.crt"
	[ -f "$PKI/private/server.key" ] && cp -f "$PKI/private/server.key" "$OVPN_PKI/server.key"
	chmod 600 "$OVPN_PKI/server.key" 2>/dev/null
fi

# ---------- 3) DH 参数 ----------
if [ ! -s "$OVPN_PKI/dh.pem" ]; then
	# -dsaparam 实测 9 秒；不带该参数在 AN7583 上要几十秒到几分钟。
	# 两者都是 2048 位，OpenVPN 均接受。
	openssl dhparam -dsaparam -out "$OVPN_PKI/dh.pem" 2048 >/dev/null 2>&1 \
		|| log "生成 DH 参数失败（不影响客户端证书签发）"
fi

# ---------- 4) CRL ----------
if ( cd "$ER_DIR" && easyrsa --batch gen-crl ) >/dev/null 2>&1; then
	[ -f "$PKI/crl.pem" ] && cp -f "$PKI/crl.pem" "$CRL" && chmod 644 "$CRL"
else
	log "gen-crl 失败，吊销列表可能不是最新"
fi

# ---------- 5) 权限 ----------
chmod 600 "$PKI/private/ca.key" 2>/dev/null
chmod 644 "$PKI/ca.crt" 2>/dev/null

if [ -f "$PKI/ca.crt" ]; then
	log "PKI 就绪：CA + 服务端证书 + DH + CRL"
else
	log "PKI 初始化未完成，客户端证书将无法签发"
fi

exit 0
