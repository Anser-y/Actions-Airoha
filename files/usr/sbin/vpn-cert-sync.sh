#!/bin/sh
# vpn-cert-sync.sh — 把 acme 签发的证书同步给 ocserv 并在内容变化时重启服务
#
# 背景：luci-app-acme 的 hook 在续期成功后只重建 /etc/ssl/acme/ 下的软链，
# 不会通知任何依赖该证书的服务；而 ocserv 只在启动时读取 server-cert/key，
# 所以不重启就会一直用旧证书，90 天后静默过期。
#
# 用法：由 cron 每天凌晨调用一次；内容无变化时直接退出，不做任何动作。

# 域名与证书路径全部从 uci 现取，不写死：
# 换设备或换域名后，只在 ACME 页面改一次域名，本脚本（cron）与页面按钮都会自动跟随，
# 不需要改脚本、也不需要重新编译固件。
#
# section 名同样不写死：LuCI 里新建条目的顺序/方式不同，section 名就会不同
# （今天是 acme.cf，明天可能是 acme.cert 或 acme.@cert[0]）。写死会退化成
# 「域名读不到 → 静默跳过 → 证书永不同步 → 90 天后过期」，且不报任何错。
# 这里按「哪个 section 定义了该选项就用哪个」定位，并优先选 enabled=1 的。
# 必须跳过 enabled=0 的段：luci-app-acme 自带的 example_wildcard / example_subdomain
# 示例段里写着 example.org，不跳过就会每天拿示例域名空跑一次。
uci_section_with() {
	_cfg="$1"; _opt="$2"
	for _s in $(uci -q show "$_cfg" 2>/dev/null | sed -n "s/^$_cfg\.\([^.]*\)\.$_opt=.*/\1/p"); do
		if [ "$(uci -q get "$_cfg.$_s.enabled" 2>/dev/null)" = "1" ]; then
			echo "$_s"; return 0
		fi
	done
	for _s in $(uci -q show "$_cfg" 2>/dev/null | sed -n "s/^$_cfg\.\([^.]*\)\.$_opt=.*/\1/p"); do
		# 显式关掉的段是模板示例，不参与兜底
		[ "$(uci -q get "$_cfg.$_s.enabled" 2>/dev/null)" = "0" ] && continue
		echo "$_s"; return 0
	done
	return 1
}

if [ -z "$DOMAIN" ]; then
	_acme_sec=$(uci_section_with acme domains)
	[ -n "$_acme_sec" ] && DOMAIN=$(uci -q get "acme.$_acme_sec.domains" 2>/dev/null | awk '{print $1}')
	unset _acme_sec
fi

SRC_CERT="${SRC_CERT:-/etc/ssl/acme/${DOMAIN}.fullchain.crt}"
SRC_KEY="${SRC_KEY:-/etc/ssl/acme/${DOMAIN}.key}"

# ocserv 侧只有真的在 uci 里配过证书路径才用它，否则回落到默认路径
if [ -z "$DST_CERT" ] || [ -z "$DST_KEY" ]; then
	_oc_sec=$(uci_section_with ocserv server_cert)
	if [ -n "$_oc_sec" ]; then
		DST_CERT="${DST_CERT:-$(uci -q get "ocserv.$_oc_sec.server_cert" 2>/dev/null)}"
		DST_KEY="${DST_KEY:-$(uci -q get "ocserv.$_oc_sec.server_key" 2>/dev/null)}"
	fi
	unset _oc_sec
fi
[ -z "$DST_CERT" ] && DST_CERT=/etc/ocserv/server-cert.pem
[ -z "$DST_KEY" ] && DST_KEY=/etc/ocserv/server-key.pem
PREV_DIR="${PREV_DIR:-/etc/ocserv/acme-prev}"
OCSERV_CONF="${OCSERV_CONF:-/var/etc/ocserv.conf}"
RESTART_CMD="${RESTART_CMD:-/etc/init.d/ocserv restart}"
TAG="vpn-cert-sync"

log() {
	logger -t "$TAG" "$*"
	echo "$*"
}

if [ -z "$DOMAIN" ]; then
	log "ACME 里没有配置域名，跳过本次同步"
	exit 0
fi

# acme 的产物是软链，签发失败时可能出现断链或空文件，这里必须先判有效性
if [ ! -s "$SRC_CERT" ] || [ ! -s "$SRC_KEY" ]; then
	log "acme 证书文件缺失或为空，跳过本次同步"
	exit 0
fi

# 内容一致就什么都不做（避免无意义重启、断掉在线连接）
if cmp -s "$SRC_CERT" "$DST_CERT" && cmp -s "$SRC_KEY" "$DST_KEY"; then
	exit 0
fi

log "检测到证书变化，开始同步"

# 备份旧证书。用时间戳命名保留最近几份：如果连续两次同步都失败，
# 覆盖式单份备份会把「上一次的旧证书」顶掉，导致回滚目标不再是当前真正在用的证书。
mkdir -p "$PREV_DIR"
TS=$(date +%Y%m%d%H%M%S)
cp -f "$DST_CERT" "$PREV_DIR/server-cert.pem.$TS" 2>/dev/null
cp -f "$DST_KEY"  "$PREV_DIR/server-key.pem.$TS"  2>/dev/null
# 同时维护一份固定名的「最近一次」副本，回滚逻辑统一从它读，行为保持简单。
cp -f "$DST_CERT" "$PREV_DIR/server-cert.pem" 2>/dev/null
cp -f "$DST_KEY"  "$PREV_DIR/server-key.pem"  2>/dev/null
# 只保留最近 5 份带时间戳的备份，避免 /etc/ocserv 下堆积。
ls -1t "$PREV_DIR"/server-cert.pem.20* 2>/dev/null | tail -n +6 | xargs -r rm -f
ls -1t "$PREV_DIR"/server-key.pem.20*  2>/dev/null | tail -n +6 | xargs -r rm -f

# 解引用复制：源是软链，直接 cp 会把链接带过来，acme 清理目录后就断链
cp -fL "$SRC_CERT" "${DST_CERT}.new" || { log "复制证书失败"; rm -f "${DST_CERT}.new"; exit 1; }
cp -fL "$SRC_KEY"  "${DST_KEY}.new"  || { log "复制私钥失败"; rm -f "${DST_CERT}.new" "${DST_KEY}.new"; exit 1; }
chmod 644 "${DST_CERT}.new"
chmod 600 "${DST_KEY}.new"
mv -f "${DST_CERT}.new" "$DST_CERT"
mv -f "${DST_KEY}.new"  "$DST_KEY"

# 配置自检：证书损坏会让 ocserv 起不来，宁可回滚也不能断掉 VPN
# 注意 $OCSERV_CONF 是 /etc/init.d/ocserv 启动时用模板生成的运行配置；
# 若 ocserv 从未启动过，该文件不存在，此时 `ocserv -t` 必然报错——
# 那是「配置还没生成」而不是「新证书有问题」，不能据此回滚并把同步判为失败。
if [ ! -f "$OCSERV_CONF" ]; then
	log "$OCSERV_CONF 不存在（ocserv 尚未启动过），跳过配置自检"
elif ! /usr/sbin/ocserv -c "$OCSERV_CONF" -t >/dev/null 2>&1; then
	log "新证书未通过 ocserv 配置自检，回滚"
	cp -f "$PREV_DIR/server-cert.pem" "$DST_CERT" 2>/dev/null
	cp -f "$PREV_DIR/server-key.pem"  "$DST_KEY"  2>/dev/null
	exit 1
fi

# 这台机器的 ocserv reload 不会让主进程重读配置，只有 restart 生效
$RESTART_CMD >/dev/null 2>&1
sleep 3

if pgrep -x ocserv-main >/dev/null; then
	log "证书已更新并重启 ocserv 成功"
else
	log "ocserv 重启失败，回滚到旧证书"
	cp -f "$PREV_DIR/server-cert.pem" "$DST_CERT" 2>/dev/null
	cp -f "$PREV_DIR/server-key.pem"  "$DST_KEY"  2>/dev/null
	$RESTART_CMD >/dev/null 2>&1
	exit 1
fi
