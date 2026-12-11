#!/bin/sh
# OpenVPN 账号校验 + 一人一证（证书 CN 必须与登录账号同名）
#
# 调用链：
#   openvpn --auth-user-pass-verify ... via-file
#     -> /usr/libexec/openvpn-hotplug
#     -> /sbin/hotplug-call openvpn
#     -> /etc/hotplug.d/openvpn/99-ovpn-admin-auth   （本包提供，补 2.7 的新 script_type）
#     -> 本脚本，$1 = 含用户名/密码的临时文件（第 1 行用户名，第 2 行密码）
#
# openvpn 注入的环境变量：
#   common_name   客户端证书的 CN
#   X509_0_CN     同上（兼容写法）
#
# 账号库：/etc/openvpn/users.db，格式 user:$6$salt$hash
# 退出码：0 通过；1 拒绝

CRED="$1"
[ -f "$CRED" ] || exit 1

USER=$(sed -n '1p' "$CRED" 2>/dev/null)
PASS=$(sed -n '2p' "$CRED" 2>/dev/null)
[ -n "$USER" ] && [ -n "$PASS" ] || exit 1

# --- 一人一证：证书 CN 必须等于登录用户名 ---
CN="${common_name:-${X509_0_CN:-}}"
if [ -z "$CN" ]; then
	logger -t ovpn-auth "拒绝 [$USER]: 未取到证书 CN"
	exit 1
fi
if [ "$CN" != "$USER" ]; then
	logger -t ovpn-auth "拒绝 [$USER]: 证书 CN=$CN 与账号不一致"
	exit 1
fi

# --- 账号密码校验 ---
DB=/etc/openvpn/users.db
[ -s "$DB" ] || { logger -t ovpn-auth "拒绝 [$USER]: 账号库为空"; exit 1; }

# 精确比对第 1 字段：用 grep -F "$USER:" 会把 "ab:" 当成匹配 "b:" 的行（子串），
# 用户名互为后缀时会取错哈希、导致正确密码被拒。awk 按字段比最稳。
LINE=$(awk -F: -v u="$USER" '$1 == u { print; exit }' "$DB" 2>/dev/null)
[ -n "$LINE" ] || { logger -t ovpn-auth "拒绝 [$USER]: 账号不存在"; exit 1; }

STORED=${LINE#*:}
case "$STORED" in
	'$6$'*) ;;
	*) logger -t ovpn-auth "拒绝 [$USER]: 账号库格式异常"; exit 1 ;;
esac

SALT=$(echo "$STORED" | cut -d'$' -f3)
[ -n "$SALT" ] || exit 1

CALC=$(openssl passwd -6 -salt "$SALT" "$PASS" 2>/dev/null)
if [ -z "$CALC" ] || [ "$CALC" != "$STORED" ]; then
	logger -t ovpn-auth "拒绝 [$USER]: 密码错误"
	# 防爆破：密码错误时故意延时 2 秒再返回拒绝，把暴力尝试从「每秒成千上万次」
	# 拖慢到「几秒一次」。只加在密码错误这一条分支上——证书 CN 校验、账号不存在、
	# 格式异常都是协议层拒绝，不延时，避免拖慢正常握手。正常登录（密码正确）走
	# 下面 exit 0，完全不受影响，多设备同时登录也无感。
	sleep 2
	exit 1
fi

exit 0
