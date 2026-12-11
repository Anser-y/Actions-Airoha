#!/bin/sh
# OpenVPN 客户端配置导出：按用户名生成专属 .ovpn
# 用法: genovpn.sh <用户名>  输出到 /etc/openvpn/profiles/<用户名>.ovpn
# 域名/端口/协议读 /etc/openvpn/access.conf（Web 接入设置页维护），兼容回退 old app UCI

NAME="$1"
[ -n "$NAME" ] || exit 1

case "$NAME" in
  *[!A-Za-z0-9_-]*) exit 1 ;;
esac

ACCESS=/etc/openvpn/access.conf
if [ -f "$ACCESS" ]; then
    ddns=$(grep -m1 '^domain=' "$ACCESS" | cut -d= -f2)
    port=$(grep -m1 '^port=' "$ACCESS" | cut -d= -f2)
    proto=$(grep -m1 '^proto=' "$ACCESS" | cut -d= -f2)
else
    ddns=$(uci -q get network.myvpn.ddns)
    port=$(uci -q get network.myvpn.port)
    proto=$(uci -q get network.myvpn.ovpnproto)
fi
[ -z "$ddns" ] && ddns=$(uci -q get network.myvpn.ddns 2>/dev/null)
[ -z "$ddns" ] && ddns=$(uci -q get openvpn.myvpn.ddns 2>/dev/null)
[ -z "$port" ] && port=$(uci -q get network.myvpn.port 2>/dev/null)
[ -z "$port" ] && port=$(uci -q get openvpn.myvpn.port 2>/dev/null)
[ -z "$proto" ] && proto=tcp-server

case "$proto" in
  *udp*) proto=udp-client ;;
  *)     proto=tcp-client ;;
esac

OUT=/etc/openvpn/profiles/${NAME}.ovpn
mkdir -p /etc/openvpn/profiles

cat > "$OUT" <<EOF
client
dev tun
proto $proto
remote $ddns $port
resolv-retry infinite
nobind
persist-key
persist-tun
verb 3
mssfix 1350
auth-user-pass
EOF
echo '<ca>' >> "$OUT"
sed -n '/-----BEGIN /,/-----END /p' /etc/openvpn/pki/ca.crt >> "$OUT"
echo '</ca>' >> "$OUT"
echo '<cert>' >> "$OUT"
sed -n '/-----BEGIN /,/-----END /p' /etc/openvpn/pki/${NAME}.crt >> "$OUT"
echo '</cert>' >> "$OUT"
echo '<key>' >> "$OUT"
sed -n '/-----BEGIN /,/-----END /p' /etc/openvpn/pki/${NAME}.key >> "$OUT"
echo '</key>' >> "$OUT"

# tls-crypt-v2 客户端 key（若存在则嵌入）
TC_dir=/etc/openvpn/myvpn/tls-crypt-v2-client
if [ -d "$TC_dir" ]; then
    tckey=$(ls "$TC_dir" 2>/dev/null | tail -1)
    if [ -n "$tckey" ]; then
        echo '<tls-crypt-v2>' >> "$OUT"
        cat "$TC_dir/$tckey" >> "$OUT"
        echo '</tls-crypt-v2>' >> "$OUT"
    fi
fi

chmod 600 "$OUT"
echo "$OUT"
