'use strict';
'require rpc';
'require view';
'require ui';
'require poll';

/* VPN 管理（合并页） - 把 OpenVPN 与 OpenConnect 两套 VPN 统一到一个界面。
 *
 * 标签：概览 / 账号 / 在线用户 / 证书 / 接入设置
 *  - 账号：一张表同时显示两套 VPN 的账号，新增时可勾选「同时开通 OpenVPN / OpenConnect」。
 *  - 在线用户：一张表合并两套 VPN 的连接，OpenConnect 可踢下线，OpenVPN 走 management 踢线。
 *  - 证书：上半块 OpenVPN 用户证书（签发/吊销/下载），下半块 OpenConnect 服务器证书（只读）。
 *  - 接入设置：OpenVPN 的域名/端口/协议，加 OpenConnect 的端口/最大客户端（只读）。
 *
 * 两个后端命名空间：luci.openvpn-admin 与 luci.ocserv-admin，前端同时 rpc.declare。 */

/* ---------- OpenVPN 后端 ---------- */
var ovpnListUsers  = rpc.declare({ object: 'luci.openvpn-admin', method: 'list_users',  expect: {} });
var ovpnAddUser    = rpc.declare({ object: 'luci.openvpn-admin', method: 'add_user',    params: { user: 'user', pass: 'pass', cert: 'cert' }, expect: {} });
var ovpnPasswd     = rpc.declare({ object: 'luci.openvpn-admin', method: 'passwd',      params: { user: 'user', pass: 'pass' }, expect: {} });
var ovpnDelUser    = rpc.declare({ object: 'luci.openvpn-admin', method: 'del_user',    params: { user: 'user' }, expect: {} });
var ovpnListCerts  = rpc.declare({ object: 'luci.openvpn-admin', method: 'list_certs',  expect: {} });
var ovpnGenCert    = rpc.declare({ object: 'luci.openvpn-admin', method: 'gen_cert',    params: { name: 'name' }, expect: {} });
var ovpnRevokeCert = rpc.declare({ object: 'luci.openvpn-admin', method: 'revoke_cert', params: { name: 'name' }, expect: {} });
var ovpnDownload   = rpc.declare({ object: 'luci.openvpn-admin', method: 'download',    params: { name: 'name' }, expect: {} });
var ovpnStatus     = rpc.declare({ object: 'luci.openvpn-admin', method: 'status',      expect: {} });
var ovpnDisconnect = rpc.declare({ object: 'luci.openvpn-admin', method: 'disconnect',  params: { cn: 'cn' }, expect: {} });
var ovpnGetAccess  = rpc.declare({ object: 'luci.openvpn-admin', method: 'get_access',  expect: {} });
var ovpnSetAccess  = rpc.declare({ object: 'luci.openvpn-admin', method: 'set_access',  params: { domain: 'domain', port: 'port', proto: 'proto' }, expect: {} });
var ovpnAccessStat = rpc.declare({ object: 'luci.openvpn-admin', method: 'access_status', expect: {} });
var ovpnPkiStatus  = rpc.declare({ object: 'luci.openvpn-admin', method: 'pki_status',  expect: {} });
var ovpnPkiInit    = rpc.declare({ object: 'luci.openvpn-admin', method: 'pki_init',    expect: {} });

/* ---------- OpenConnect 后端 ---------- */
var ocListUsers  = rpc.declare({ object: 'luci.ocserv-admin', method: 'list_users',   expect: {} });
var ocAddUser    = rpc.declare({ object: 'luci.ocserv-admin', method: 'add_user',     params: { user: 'user', pass: 'pass' }, expect: {} });
var ocPasswd     = rpc.declare({ object: 'luci.ocserv-admin', method: 'passwd',       params: { user: 'user', pass: 'pass' }, expect: {} });
var ocDelUser    = rpc.declare({ object: 'luci.ocserv-admin', method: 'del_user',     params: { user: 'user' }, expect: {} });
var ocOnline     = rpc.declare({ object: 'luci.ocserv-admin', method: 'online_users', expect: {} });
var ocDisconnect = rpc.declare({ object: 'luci.ocserv-admin', method: 'disconnect',   params: { id: 'id', user: 'user' }, expect: {} });
var ocSvcStatus  = rpc.declare({ object: 'luci.ocserv-admin', method: 'service_status', expect: {} });
var ocCertStatus = rpc.declare({ object: 'luci.ocserv-admin', method: 'cert_status',  expect: {} });
var ocCertAuto   = rpc.declare({ object: 'luci.ocserv-admin', method: 'cert_auto_status', expect: {} });
var ocCertApply  = rpc.declare({ object: 'luci.ocserv-admin', method: 'cert_apply',   expect: {} });
var ocSvcAction  = rpc.declare({ object: 'luci.ocserv-admin', method: 'service_action', params: { action: 'action' }, expect: {} });

/* ---------- WireGuard（luci-proto-wireguard 的只读接口） ---------- */
var wgInstances = rpc.declare({ object: 'luci.wireguard', method: 'getWgInstances', expect: {} });
var netIfDump   = rpc.declare({ object: 'network.interface', method: 'dump', expect: {} });

/* Argon 主题 header 下方有 2rem 蓝色延伸带，透明卡片会透出来，容器需留 2rem 顶距。 */
var CSS = [
'.vpn-admin{--vpn-line:rgba(128,128,128,.22);--vpn-line-soft:rgba(128,128,128,.14);--vpn-hover:rgba(128,128,128,.07);--vpn-tint:rgba(128,128,128,.12);padding-top:2rem}',
'.vpn-admin .vpn-tabs{display:flex;flex-wrap:wrap;gap:2px;margin:0 0 16px;padding:0;list-style:none;border-bottom:1px solid var(--vpn-line)}',
'.vpn-admin .vpn-tabs>li{margin:0;padding:0}',
'.vpn-admin .vpn-tabs>li>a{display:block;padding:9px 18px;line-height:1.5;color:inherit;text-decoration:none;opacity:.72;border:1px solid transparent;border-bottom:none;border-radius:6px 6px 0 0}',
'.vpn-admin .vpn-tabs>li>a:hover{opacity:1;background:var(--vpn-hover)}',
'.vpn-admin .vpn-tabs>li>a.active{opacity:1;font-weight:600;background:var(--vpn-tint);border-color:var(--vpn-line);margin-bottom:-1px}',
'.vpn-admin h3{margin:0 0 6px;font-size:1.15em;line-height:1.4}',
'.vpn-admin .vpn-sec-head{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin:0 0 10px}',
'.vpn-admin .vpn-sec-head h3{margin:0}',
'.vpn-admin .vpn-sec-head .btn{margin:0}',
'.vpn-admin h4{margin:0 0 8px;font-size:1.02em;opacity:.9}',
'.vpn-admin .vpn-hint{margin:0 0 14px;font-size:.92em;line-height:1.6;opacity:.7}',
'.vpn-admin .vpn-status{margin:10px 0;padding:8px 10px;border-radius:6px;font-size:.92em;line-height:1.55;border-left:3px solid transparent}',
'.vpn-admin .vpn-status.ok{background:rgba(76,175,80,.12);border-left-color:#4caf50}',
'.vpn-admin .vpn-status.warn{background:rgba(255,152,0,.12);border-left-color:#ff9800}',
'.vpn-admin .vpn-status.err{background:rgba(244,67,54,.12);border-left-color:#f44336}',
'.vpn-admin .vpn-log{max-height:180px;overflow:auto;margin:10px 0 0;padding:8px 10px;border-radius:6px;background:var(--vpn-hover);font-size:.85em;line-height:1.5;white-space:pre-wrap;word-break:break-all}',
'.vpn-admin .vpn-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:0 0 18px}',
'.vpn-admin .vpn-card{border:1px solid var(--vpn-line);border-radius:8px;padding:16px 12px;text-align:center;background-color:var(--surface-color,rgba(128,128,128,.04))}',
'.vpn-admin .vpn-card .num{font-size:1.7em;font-weight:600;line-height:1.2;font-variant-numeric:tabular-nums;overflow-wrap:break-word}',
'.vpn-admin .vpn-card .cap{margin-top:6px;font-size:.86em;opacity:.7}',
'.vpn-admin .vpn-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}',
'.vpn-admin table.vpn-table{width:100%;border-collapse:collapse;margin:0;font-size:.95em}',
'.vpn-admin table.vpn-table th,.vpn-admin table.vpn-table td{padding:9px 12px;text-align:left;vertical-align:middle;border-bottom:1px solid var(--vpn-line-soft);white-space:nowrap}',
'.vpn-admin table.vpn-table th{font-weight:600;opacity:.78}',
'.vpn-admin table.vpn-table tbody tr:hover{background:var(--vpn-hover)}',
'.vpn-admin table.vpn-table td.vpn-empty{text-align:center;opacity:.55;padding:22px 12px}',
'.vpn-admin .vpn-traffic{display:flex;flex-direction:column;line-height:1.4}',
'.vpn-admin .vpn-traffic .rate{font-size:.85em;opacity:.62}',
'.vpn-admin .vpn-traffic .rate.down{color:#1565c0}',
'.vpn-admin .vpn-traffic .rate.up{color:#2e7d32}',
'.vpn-admin .vpn-dur{font-variant-numeric:tabular-nums}',
'.vpn-admin .vpn-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
'.vpn-admin .vpn-actions .btn{margin:0}',
'.vpn-admin .vpn-toolbar{margin:0 0 14px}',
'.vpn-admin .vpn-filter{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 12px}',
'.vpn-admin .vpn-filter .btn{margin:0}',
'.vpn-admin .vpn-filter .btn.is-active{font-weight:700;box-shadow:inset 0 0 0 2px currentColor}',
'.vpn-admin .vpn-filter .cnt{margin-left:auto;font-size:.86em;opacity:.62}',
'.vpn-admin .vpn-pill{display:inline-block;padding:1px 9px;border-radius:10px;font-size:.82em;line-height:1.7;border:1px solid currentColor}',
'.vpn-admin .vpn-pill.ok{color:#2e7d32}',
'.vpn-admin .vpn-pill.warn{color:#b26a00}',
'.vpn-admin .vpn-pill.mute{color:rgba(128,128,128,.9)}',
'.vpn-admin .vpn-pill.revoked{opacity:.55}',
'.vpn-admin .vpn-pill.ovpn{color:#1565c0}',
'.vpn-admin .vpn-pill.oc{color:#6a1b9a}',
'.vpn-admin .vpn-row{margin:0 0 15px}',
'.vpn-admin .vpn-row>.t{display:block;font-size:.9em;margin-bottom:6px;opacity:.85}',
'.vpn-admin .vpn-row input[type=text],.vpn-admin .vpn-row input[type=password]{width:100%;max-width:420px;box-sizing:border-box}',
'.vpn-admin .vpn-row .d{font-size:.85em;opacity:.62;margin-top:5px;line-height:1.5}',
'.vpn-admin .vpn-readonly{display:inline-block;padding:6px 10px;border:1px solid var(--vpn-line);border-radius:6px;background:var(--vpn-hover)}',
'.vpn-admin .vpn-chk{display:flex;align-items:center;gap:8px;font-size:.92em}',
'.vpn-admin .vpn-chk input{margin:0}',
'.vpn-admin .vpn-kv{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 20px;margin:0 0 16px}',
'.vpn-admin .vpn-kv .k{font-size:.86em;opacity:.65;margin-bottom:3px}',
'.vpn-admin .vpn-kv .v{font-size:.95em}',
'.vpn-admin .vpn-sep{border:0;border-top:1px solid var(--vpn-line);margin:18px 0}',
'.vpn-admin .vpn-block{border:1px solid var(--vpn-line);border-radius:8px;padding:14px;margin:0 0 18px;background-color:var(--surface-color,rgba(128,128,128,.04))}',
'#tabmenu{display:none!important}',
'#maincontent:has(.vpn-admin)>.alert-message{margin-top:2rem}',
'@media (max-width:760px){.vpn-admin .vpn-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}'
].join('\n');

/* 通知策略：成功/提示自动淡出（8 秒），警告/错误常驻并带 Dismiss，
 * 避免"成功提示一直堆着不消失"，又不至于让错误一闪而过看不清楚。 */
function notify(msg, type) {
	let cls = type || 'info';
	if (cls === 'danger' || cls === 'warning')
		ui.addNotification(null, E('p', {}, msg), cls);
	else
		ui.addTimeLimitedNotification(null, E('p', {}, msg), 8000, cls);
}

function confirmDialog(title, message, onOk) {
	ui.showModal(title, [
		E('p', { 'class': 'vpn-hint' }, message),
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn', click: function(ev) {
				ev.preventDefault(); ui.hideModal();
			} }, _('取消')),
			E('button', { 'class': 'btn cbi-button cbi-button-negative important', click: function(ev) {
				ev.preventDefault(); ui.hideModal(); onOk();
			} }, _('确定'))
		])
	]);
}

/* 概览分区标题行：标题 + 右侧操作按钮（重启等）。 */
function sectionHead(title, btn) {
	var kids = [ E('h3', {}, title) ];
	if (btn) kids.push(btn);
	return E('div', { 'class': 'vpn-sec-head' }, kids);
}

/* 重启 netifd 接口：OpenVPN（proto openvpn）与 WireGuard 都走这条路，接口名运行时决定。 */
function ifaceRestart(name) {
	var call = rpc.declare({ object: 'network.interface.' + name, method: 'restart', expect: {} });
	return call();
}

/* 重启按钮：确认 → 调用 → 提示 → 2.5 秒后重拉数据（服务启动需要时间）。 */
function restartButton(label, action) {
	return E('button', { 'class': 'btn cbi-button', click: function(ev) {
		ev.preventDefault();
		confirmDialog(_('重启确认'),
			_('重启会断开该服务当前的连接，确定重启') + ' ' + label + _(' 吗？'),
			function() {
				Promise.resolve(action()).then(function(res) {
					if (res && res.error) { notify(_('重启失败: ') + res.error, 'danger'); return; }
					notify(label + _(' 已重启'), 'success');
					setTimeout(function() { refreshAll(); }, 2500);
				}).catch(function(err) {
					notify(_('重启失败: ') + (err && err.message ? err.message : err), 'danger');
				});
			});
	} }, _('重启'));
}

function fmtResult(res, okMsg) {
	if (res && res.error) { notify(_('操作失败: ') + res.error, 'danger'); return false; }
	/* 账号建成但证书失败：既不能说"操作失败"（账号真的在），也不能报成功（证书没有） */
	if (res && res.cert_error) {
		notify(okMsg + _('，但证书签发失败：') + res.cert_error, 'warning');
		return true;
	}
	notify(okMsg, 'success');
	return true;
}

/* 字节数：0 与空值统一显示 0，其余按 1024 进位保留一位小数。 */
function fmtBytes(n) {
	n = parseInt(n, 10) || 0;
	if (n <= 0) return '0';
	var unit = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0, v = n;
	while (v >= 1024 && i < unit.length - 1) { v = v / 1024; i++; }
	/* 999.5 KB 这类四舍五入后会变成 1000.0 KB，再升一位显示成 1.0 MB 更好读 */
	if (v >= 999.95 && i < unit.length - 1) { v = v / 1024; i++; }
	return (i === 0 ? String(Math.round(v)) : v.toFixed(1)) + ' ' + unit[i];
}

/* 时间戳（秒）转「多久以前」，0 表示从未握手。 */
function fmtAgo(ts) {
	ts = parseInt(ts, 10) || 0;
	if (ts <= 0) return _('从未');
	var d = Math.floor(Date.now() / 1000) - ts;
	if (d < 0) d = 0;
	if (d < 60) return d + _(' 秒前');
	if (d < 3600) return Math.floor(d / 60) + _(' 分钟前');
	if (d < 86400) return Math.floor(d / 3600) + _(' 小时前');
	return Math.floor(d / 86400) + _(' 天前');
}

/* 在线时长：秒 -> 紧凑中文（3d 4h / 4h 12m / 12m 30s / 45s）。 */
function fmtDuration(sec) {
	sec = parseInt(sec, 10);
	if (!isFinite(sec) || sec < 0) return '-';
	if (sec < 60) return sec + 's';
	var m = Math.floor(sec / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
	if (d > 0) return d + 'd ' + (h % 24) + 'h';
	if (h > 0) return h + 'h ' + (m % 60) + 'm';
	return m + 'm ' + (sec % 60) + 's';
}

/* 连接时间：有 epoch 就本地化，没有就用后端给的原始串（截断到分钟级）。 */
function fmtConnTime(ts, raw) {
	ts = parseInt(ts, 10) || 0;
	if (ts > 0) {
		var d = new Date(ts * 1000);
		if (!isNaN(d.getTime())) {
			var p = function(n) { return (n < 10 ? '0' : '') + n; };
			return {
				text: p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()),
				full: d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
					p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
			};
		}
	}
	raw = raw ? String(raw) : '';
	return raw ? { text: raw.length > 19 ? raw.slice(0, 19) : raw, full: raw } : null;
}

/* 速率采样表：key(协议+用户+地址) -> { t, rx, tx }，跨轮询/跨重渲染保留。 */
var SPEED = {};

function speedOf(key, rx, tx, nowSec, elapsed) {
	rx = parseInt(rx, 10) || 0;
	tx = parseInt(tx, 10) || 0;
	var prev = SPEED[key];
	SPEED[key] = { t: nowSec, rx: rx, tx: tx };
	/* 两次采样都有效且计数未回退（未重连）→ 真实瞬时速率 */
	if (prev && nowSec > prev.t && rx >= prev.rx && tx >= prev.tx) {
		var dt = nowSec - prev.t;
		return { down: (rx - prev.rx) / dt, up: (tx - prev.tx) / dt, avg: false };
	}
	/* 首轮没有上一次采样 → 用累计/在线时长做平均速率兜底 */
	if (elapsed > 5) return { down: rx / elapsed, up: tx / elapsed, avg: true };
	return null;
}

/* 流量单元格：第一行累计，第二行速率（↓ 下行 / ↑ 上行）。 */
function trafficCell(bytes, rate, dir) {
	var box = E('div', { 'class': 'vpn-traffic' });
	box.appendChild(E('span', {}, fmtBytes(bytes)));
	if (rate != null)
		box.appendChild(E('span', { 'class': 'rate ' + dir }, fmtBytes(Math.round(rate)) + '/s'));
	return cell(box);
}

function peerOnline(p) {
	var ts = parseInt(p && p.latest_handshake, 10) || 0;
	if (ts <= 0) return false;
	return (Math.floor(Date.now() / 1000) - ts) < 180;
}

function cell(content, cls) {
	return E('td', cls ? { 'class': cls } : {}, content == null ? '-' : content);
}

function emptyRow(cols, text) {
	return E('tr', {}, E('td', { 'class': 'vpn-empty', 'colspan': cols }, text));
}

function newTable(heads) {
	var table = E('table', { 'class': 'vpn-table' });
	var thead = E('thead');
	var tr = E('tr');
	heads.forEach(function(h) { tr.appendChild(E('th', {}, h)); });
	thead.appendChild(tr);
	table.appendChild(thead);
	var tbody = E('tbody');
	table.appendChild(tbody);
	return { table: table, body: tbody };
}

/* 当前挂载容器与标签页，原地替换刷新（不整页 reload，避免通知被刷新掉）。 */
var CURRENT = null;
var CURRENT_TAB = 0;

/* 轮询钩子：buildPage 会重建 DOM，poll 只在全局注册一次，通过钩子指向最新的渲染函数。 */
var LIVE = { refreshOnline: null };

/* 全量数据拉取。
 * pki_status 用 resolveDefault 兜底：任一 RPC 被 ACL 拒绝都会让 Promise.all 整体失败，
 * 页面就停在"加载中"，等于一个附加功能把整页拖死。 */
function fetchAll() {
	return Promise.all([
		ovpnListUsers(), ovpnListCerts(), ovpnStatus(), ovpnGetAccess(),
		ocListUsers(), ocOnline(), ocSvcStatus(), ocCertStatus(),
		wgInstances(), netIfDump(), ocCertAuto(),
		L.resolveDefault(ovpnPkiStatus(), {})
	]);
}

/* 刷新：重拉数据后原地替换容器，保留通知 */
function refreshAll() {
	return fetchAll().then(function(d) {
		var fresh = buildPage(d);
		if (CURRENT && CURRENT.parentNode)
			CURRENT.parentNode.replaceChild(fresh, CURRENT);
		CURRENT = fresh;
		return fresh;
	}).catch(function(err) {
		notify(_('刷新失败: ') + (err && err.message ? err.message : err), 'danger');
	});
}

/* 页面主体：由 render 与 refreshAll 共同调用 */
function buildPage(data) {
		var ovpnUsers = (data[0] && data[0].users) || [];
		var ovpnCerts = (data[1] && data[1].certs) || [];
		var ovpnStat  = data[2] || { connections: [], summary: {} };
		var ovpnAcc   = data[3] || {};
		var ocUsers   = (data[4] && data[4].users) || [];
		var onlineData = data[5] || { users: [], count: 0 };
		var ocSvc     = data[6] || {};
		var ocCert    = data[7] || {};
		var wgData    = data[8] || {};
		var netIfaces = (data[9] && data[9].interface) || [];
		var certAuto  = data[10] || {};
		var pki       = data[11] || {};

		/* 账号归属：哪些用户名存在于哪个库 */
		var ovpnByName = {};
		ovpnUsers.forEach(function(u) { ovpnByName[u.user] = true; });
		var ocByName = {};
		ocUsers.forEach(function(u) { ocByName[u.user] = true; });

		/* 合并账号列表（去重，按名排序） */
		var allNames = {};
		ovpnUsers.forEach(function(u) { allNames[u.user] = true; });
		ocUsers.forEach(function(u) { allNames[u.user] = true; });
		var sortedNames = Object.keys(allNames).sort();

		/* 证书按 CN 索引 */
		var certByCn = {};
		ovpnCerts.forEach(function(c) { certByCn[c.cn] = c; });

		/* 在线计数（OpenVPN 按 CN 合并连接数） */
		var ovpnOnlineCnt = {};
		(ovpnStat.connections || []).forEach(function(c) { ovpnOnlineCnt[c.cn] = (ovpnOnlineCnt[c.cn] || 0) + 1; });

		var body = E('div', { 'class': 'vpn-admin' });
		body.appendChild(E('style', {}, CSS));

		/* ===== 标签栏 ===== */
		var tabs = E('ul', { 'class': 'vpn-tabs', role: 'tablist' });
		var panes = {};
		var tabDefs = [
			['overview', _('概览')],
			['accounts', _('账号')],
			['online',   _('在线用户')],
			['certs',    _('证书')],
			['access',   _('接入设置')]
		];
		function selectTab(id) {
			for (var k in panes)
				panes[k].style.display = (k === id) ? '' : 'none';
			tabs.querySelectorAll('a').forEach(function(a) {
				a.classList.toggle('active', a.dataset.tab === id);
			});
			CURRENT_TAB = tabDefs.findIndex(function(t) { return t[0] === id; });
		}
		tabDefs.forEach(function(t) {
			var li = E('li', { role: 'presentation' });
			li.appendChild(E('a', {
				'data-tab': t[0], href: '#', role: 'tab',
				click: function(ev) { ev.preventDefault(); selectTab(t[0]); }
			}, t[1]));
			tabs.appendChild(li);
			panes[t[0]] = E('div', { 'class': 'vpn-pane' });
		});
		body.appendChild(tabs);

		/* ============ 概览页 ============ */
		var ovPane = panes.overview;
		var ocRunning = !!ocSvc.running;

		/* 概览卡片：两套 VPN 各一排状态卡 */
		/* OpenVPN 走 netifd 接口（proto=openvpn），按 dump 找实际接口名，找不到退回 myvpn。 */
		var ovpnIfaceName = (netIfaces.filter(function(i) { return i.proto === 'openvpn'; })[0] || {}).interface || 'myvpn';
		ovPane.appendChild(sectionHead(_('OpenVPN 概览'), restartButton(_('OpenVPN'), function() {
			return ifaceRestart(ovpnIfaceName);
		})));
		var ovCards = E('div', { 'class': 'vpn-cards' });
		[
			[_('账号数'), ovpnUsers.length],
			[_('有效证书'), ovpnCerts.filter(function(c) { return c.status !== 'revoked'; }).length],
			[_('在线连接'), (ovpnStat.summary && ovpnStat.summary.total_connections) || 0],
			[_('在线人数'), (ovpnStat.summary && ovpnStat.summary.unique_users) || 0]
		].forEach(function(c) {
			ovCards.appendChild(E('div', { 'class': 'vpn-card' }, [
				E('div', { 'class': 'num' }, String(c[1])),
				E('div', { 'class': 'cap' }, c[0])
			]));
		});
		ovPane.appendChild(ovCards);

		ovPane.appendChild(sectionHead(_('OpenConnect 概览'), restartButton(_('OpenConnect'), function() {
			return ocSvcAction({ action: 'restart' });
		})));
		var ocCards = E('div', { 'class': 'vpn-cards' });
		[
			[_('账号数'), ocUsers.length],
			[_('在线连接'), onlineData.count || 0],
			[_('服务状态'), ocRunning ? _('运行中') : _('已停止')],
			[_('监听端口'), ocSvc.port || '-']
		].forEach(function(c) {
			ocCards.appendChild(E('div', { 'class': 'vpn-card' }, [
				E('div', { 'class': 'num' }, String(c[1])),
				E('div', { 'class': 'cap' }, c[0])
			]));
		});
		ovPane.appendChild(ocCards);

		/* ===== WireGuard 概览（原「状态 → WireGuard」页面，迁入概览） ===== */
		var wgNames = Object.keys(wgData).filter(function(k) {
			return wgData[k] && typeof wgData[k] === 'object';
		});
		if (wgNames.length) {
			wgNames.forEach(function(name) {
				var inst  = wgData[name] || {};
				var peers = inst.peers || [];
				var iface = netIfaces.filter(function(i) { return i.interface === name; })[0] || {};
				var onlineCnt = peers.filter(peerOnline).length;
				var running = !!iface.up;

				/* 每个 WG 接口独立标题 + 重启按钮。name 是本次 forEach 的实参，
				 * 闭包捕获的是当前实例名（修复之前引用未定义变量的 bug）。
				 * 单接口时标题仍是「WireGuard 概览」，多接口时用接口名区分。 */
				ovPane.appendChild(sectionHead(
					wgNames.length > 1 ? name : _('WireGuard 概览'),
					restartButton(_('重启'), function() { return ifaceRestart(name); })));

				var wgCards = E('div', { 'class': 'vpn-cards' });
				[
					[_('接口状态'), running ? _('运行中') : _('已停止')],
					[_('监听端口'), inst.listen_port || '-'],
					[_('Peer 总数'), peers.length],
					[_('在线 Peer'), onlineCnt]
				].forEach(function(c) {
					wgCards.appendChild(E('div', { 'class': 'vpn-card' }, [
						E('div', { 'class': 'num' }, String(c[1])),
						E('div', { 'class': 'cap' }, c[0])
					]));
				});
				ovPane.appendChild(wgCards);

				var wgTable = newTable([_('名称'), _('允许 IP'), _('最近握手'), _('接收'), _('发送'), _('状态')]);
				if (!peers.length) {
					wgTable.body.appendChild(emptyRow(6, _('暂无 Peer')));
				}
				else {
					peers.forEach(function(p) {
						var on = peerOnline(p);
						var ips = (p.allowed_ips && p.allowed_ips.length) ? p.allowed_ips.join(', ') : '-';
						wgTable.body.appendChild(E('tr', {}, [
							cell(p.name || '-'),
							cell(ips),
							cell(fmtAgo(p.latest_handshake)),
							cell(fmtBytes(p.transfer_rx)),
							cell(fmtBytes(p.transfer_tx)),
							cell(E('span', { 'class': 'vpn-pill ' + (on ? 'ok' : 'mute') }, on ? _('在线') : _('离线')))
						]));
					});
				}
				ovPane.appendChild(E('div', { 'class': 'vpn-scroll' }, wgTable.table));
			});
		}

		ovPane.appendChild(E('p', { 'class': 'vpn-hint' },
			_('三套 VPN 统一管理：OpenVPN 与 OpenConnect 的账号、在线用户已合并；WireGuard 以只读概览呈现，接口与 Peer 配置仍在「网络 → 接口」。')));

		/* ============ 账号页 ============ */
		var accPane = panes.accounts;
		accPane.appendChild(E('h3', {}, _('账号管理')));
		accPane.appendChild(E('p', { 'class': 'vpn-hint' },
			_('一个账号可同时开通 OpenVPN 和 OpenConnect。OpenVPN 需要同名证书（CN=用户名）才能登录；OpenConnect 纯密码认证。')));

		var accT = newTable([_('用户名'), _('OpenVPN'), _('OpenConnect'), _('操作')]);
		accPane.appendChild(E('div', { 'class': 'vpn-scroll' }, accT.table));

		function protoPill(on, kind) {
			if (on) return E('span', { 'class': 'vpn-pill ' + kind }, _('已开通'));
			return E('span', { 'class': 'vpn-pill mute' }, _('未开通'));
		}

		function renderAccounts(names) {
			accT.body.querySelectorAll('tr').forEach(function(r) { r.remove(); });
			if (!names.length) {
				accT.body.appendChild(emptyRow(4, _('还没有账号，点击下方「+ 新增账号」添加')));
				return;
			}
			names.forEach(function(name) {
				var tr = E('tr');
				tr.appendChild(cell(E('strong', {}, name)));
				tr.appendChild(cell(protoPill(!!ovpnByName[name], 'ovpn')));
				tr.appendChild(cell(protoPill(!!ocByName[name], 'oc')));
				var td = E('td');
				var box = E('div', { 'class': 'vpn-actions' });

				/* 改密：同步到该账号已开通的所有库 */
				box.appendChild(E('button', { 'class': 'btn cbi-button', click: function() {
					showPasswdForm(name, ovpnByName[name], ocByName[name]);
				} }, _('改密')));

				/* 开通/关闭单个协议（若某协议未开通，可补开） */
				if (!ovpnByName[name])
					box.appendChild(E('button', { 'class': 'btn cbi-button', click: function() {
						showEnableForm(name, 'ovpn');
					} }, _('开通 OpenVPN')));
				if (!ocByName[name])
					box.appendChild(E('button', { 'class': 'btn cbi-button', click: function() {
						showEnableForm(name, 'oc');
					} }, _('开通 OpenConnect')));

				box.appendChild(E('button', { 'class': 'btn cbi-button cbi-button-remove', click: function() {
					confirmDialog(_('删除账号'),
						_('确认删除账号 ') + name + _('？会从其已开通的所有 VPN 中移除，OpenVPN 证书会一并吊销。'),
						function() {
							doDeleteUser(name, ovpnByName[name], ocByName[name]);
						});
				} }, _('删除')));
				td.appendChild(box);
				tr.appendChild(td);
				accT.body.appendChild(tr);
			});
		}
		renderAccounts(sortedNames);

		/* 新增账号：勾选开通哪些协议 */
		accPane.appendChild(E('div', { 'class': 'vpn-toolbar' },
			E('button', { 'class': 'btn cbi-button cbi-button-add', click: function() {
				showAddUserForm();
			} }, _('+ 新增账号'))));

		/* 新增账号表单 */
		function showAddUserForm() {
			var nameInput = E('input', { type: 'text', id: 'add-name', autocomplete: 'off' });
			var passInput = E('input', { type: 'password', id: 'add-pass', autocomplete: 'new-password' });
			var ovpnChk = E('input', { type: 'checkbox', id: 'add-ovpn' });
			var ocChk = E('input', { type: 'checkbox', id: 'add-oc' });

			ui.showModal(_('新增账号'), [
				E('div', { 'class': 'vpn-row' }, [
					E('span', { 'class': 't' }, _('账号名')),
					nameInput,
					E('div', { 'class': 'd' }, _('字母、数字、下划线、连字符，最长 32 字符（证书 CN 与文件名都用它，所以不允许点）'))
				]),
				E('div', { 'class': 'vpn-row' }, [
					E('span', { 'class': 't' }, _('密码（至少 6 位）')),
					passInput,
					E('div', { 'class': 'd' }, _('客户端登录用，两个 VPN 用同一密码'))
				]),
				E('div', { 'class': 'vpn-row' }, [
					E('label', { 'class': 'vpn-chk' }, [
						ovpnChk,
						E('span', {}, _('同时开通 OpenVPN（含同名证书）'))
					])
				]),
				E('div', { 'class': 'vpn-row' }, [
					E('label', { 'class': 'vpn-chk' }, [
						ocChk,
						E('span', {}, _('同时开通 OpenConnect'))
					])
				]),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'btn', click: function(ev) { ev.preventDefault(); ui.hideModal(); } }, _('取消')),
					E('button', { 'class': 'btn cbi-button-action', click: function(ev) {
						ev.preventDefault();
						var name = (nameInput.value || '').trim();
						var pass = passInput.value || '';
						if (!name) { notify(_('请填写账号名'), 'warning'); nameInput.focus(); return; }
						/* 必须在这里拦：OpenVPN 后端的 validName 只认 [A-Za-z0-9_-]（证书 CN 即文件名），
						 * 而 OpenConnect 后端允许点。两协议一起勾时填 a.b 会出现
						 * 「ocserv 建成、openvpn 失败」的半成品账号，只能在页面上看到一句
						 * 语焉不详的「部分操作失败」。前端按更严的那一侧校验。 */
						if (!/^[A-Za-z0-9_-]{1,32}$/.test(name)) {
							notify(_('账号名只能包含字母、数字、下划线和连字符，最长 32 位'), 'warning');
							nameInput.focus(); return;
						}
						if (pass.length < 6) { notify(_('密码至少 6 位'), 'warning'); passInput.focus(); return; }
						var wantOvpn = ovpnChk.checked;
						var wantOc = ocChk.checked;
						if (!wantOvpn && !wantOc) { notify(_('请至少勾选一种 VPN'), 'warning'); return; }
						ui.hideModal();
						doAddUser(name, pass, wantOvpn, wantOc);
					} }, _('保存'))
				])
			]);
			setTimeout(function() { if (nameInput && nameInput.focus) nameInput.focus(); }, 50);
		}

		/* 补开通某协议（账号已存在，只补另一库） */
		function showEnableForm(name, kind) {
			var passInput = E('input', { type: 'password', id: 'en-pass', autocomplete: 'new-password' });
			var label = kind === 'ovpn' ? _('开通 OpenVPN') : _('开通 OpenConnect');
			ui.showModal(label + ' - ' + name, [
				E('div', { 'class': 'vpn-row' }, [
					E('span', { 'class': 't' }, _('密码（至少 6 位）')),
					passInput,
					E('div', { 'class': 'd' }, kind === 'ovpn' ? _('将创建同名账号并签发同名证书') : _('将写入 OpenConnect 账号库'))
				]),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'btn', click: function(ev) { ev.preventDefault(); ui.hideModal(); } }, _('取消')),
					E('button', { 'class': 'btn cbi-button-action', click: function(ev) {
						ev.preventDefault();
						var pass = passInput.value || '';
						if (pass.length < 6) { notify(_('密码至少 6 位'), 'warning'); return; }
						ui.hideModal();
						if (kind === 'ovpn')
							ovpnAddUser({ user: name, pass: pass, cert: '1' }).then(function(res) {
								if (fmtResult(res, _('已开通 OpenVPN'))) refreshAll();
							});
						else
							ocAddUser({ user: name, pass: pass }).then(function(res) {
								if (fmtResult(res, _('已开通 OpenConnect'))) refreshAll();
							});
					} }, _('保存'))
				])
			]);
			setTimeout(function() { if (passInput && passInput.focus) passInput.focus(); }, 50);
		}

		/* 改密：同步已开通的库 */
		function showPasswdForm(name, hasOvpn, hasOc) {
			var passInput = E('input', { type: 'password', id: 'pw-pass', autocomplete: 'new-password' });
			ui.showModal(_('修改密码 - ') + name, [
				E('div', { 'class': 'vpn-row' }, [
					E('span', { 'class': 't' }, _('新密码（至少 6 位）')),
					passInput,
					E('div', { 'class': 'd' },
						_('会同时写入该账号已开通的所有 VPN：') +
						(hasOvpn ? ' OpenVPN' : '') + (hasOc ? ' OpenConnect' : '') +
						_('，两边密码保持一致'))
				]),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'btn', click: function(ev) { ev.preventDefault(); ui.hideModal(); } }, _('取消')),
					E('button', { 'class': 'btn cbi-button-action', click: function(ev) {
						ev.preventDefault();
						var pass = passInput.value || '';
						if (pass.length < 6) { notify(_('密码至少 6 位'), 'warning'); return; }
						ui.hideModal();
						doPasswd(name, pass, hasOvpn, hasOc);
					} }, _('保存'))
				])
			]);
			setTimeout(function() { if (passInput && passInput.focus) passInput.focus(); }, 50);
		}

		/* 双写编排：新增账号 */
		function doAddUser(name, pass, wantOvpn, wantOc) {
			var jobs = [];
			if (wantOvpn) jobs.push(['ovpn', ovpnAddUser({ user: name, pass: pass, cert: '1' })]);
			if (wantOc) jobs.push(['oc', ocAddUser({ user: name, pass: pass })]);
			runMulti(jobs, _('账号已创建'));
		}

		/* 双写编排：改密 */
		function doPasswd(name, pass, hasOvpn, hasOc) {
			var jobs = [];
			if (hasOvpn) jobs.push(['ovpn', ovpnPasswd({ user: name, pass: pass })]);
			if (hasOc) jobs.push(['oc', ocPasswd({ user: name, pass: pass })]);
			runMulti(jobs, _('密码已更新'));
		}

		/* 双写编排：删除 */
		function doDeleteUser(name, hasOvpn, hasOc) {
			var jobs = [];
			if (hasOvpn) jobs.push(['ovpn', ovpnDelUser({ user: name })]);
			if (hasOc) jobs.push(['oc', ocDelUser({ user: name })]);
			runMulti(jobs, _('账号已删除'));
		}

		/* 并发执行多个库操作，部分失败也给明确提示 */
		function runMulti(jobs, okMsg) {
			var fails = [];
			var warns = [];
			var pending = jobs.map(function(j) {
				return j[1].then(function(res) {
					if (res && res.error) { fails.push(j[0] + ': ' + res.error); return; }
					/* 账号/密码写成功了，但证书签发失败：
					 * 旧实现只判 res.error，把 cert_error 丢掉，于是页面报"账号已创建"，
					 * 而证书页空空如也 —— 使用者只能靠翻 syslog 才知道发生了什么。 */
					if (res && res.cert_error) warns.push(res.cert_error);
				}, function(err) {
					fails.push(j[0] + ': ' + (err && err.message ? err.message : err));
				});
			});
			Promise.all(pending).then(function() {
				if (fails.length) {
					notify(_('部分操作失败: ') + fails.join('；'), 'warning');
				} else if (warns.length) {
					notify(okMsg + _('，但证书签发失败：') + warns.join('；') +
						_('（账号仍可用，证书需修好后重签）'), 'warning');
				} else {
					notify(okMsg, 'success');
				}
				refreshAll();
			});
		}

		/* ============ 在线用户页 ============ */
		var onPane = panes.online;
		onPane.appendChild(E('h3', {}, _('在线用户')));
		onPane.appendChild(E('p', { 'class': 'vpn-hint' },
			_('两套 VPN 的连接合并显示，协议列标注来源。OpenVPN 踢线走 management 接口，OpenConnect 走 occtl。')));

		var onT = newTable([_('用户'), _('协议'), _('地址'), _('连接时间'), _('在线时长'),
			_('下行'), _('上行'), _('操作')]);
		onPane.appendChild(E('div', { 'class': 'vpn-scroll' }, onT.table));

		function renderOnline() {
			onT.body.querySelectorAll('tr').forEach(function(r) { r.remove(); });
			var rows = [];
			var nowSec = Math.floor(Date.now() / 1000);

			/* OpenVPN 连接 */
			(ovpnStat.connections || []).forEach(function(c) {
				var ts = parseInt(c.since_ts, 10) || 0;
				rows.push({
					proto: 'ovpn',
					user: c.cn,
					addr: c.addr,
					sinceText: fmtConnTime(ts, c.since),
					elapsed: ts > 0 ? Math.max(0, nowSec - ts) : -1,
					rx: c.rx_bytes || 0,
					tx: c.tx_bytes || 0,
					key: 'ovpn|' + c.cn + '|' + c.addr,
					raw: c
				});
			});
			/* OpenConnect 连接 */
			(onlineData.users || []).forEach(function(u) {
				var ts = parseInt(u.since_ts, 10) || 0;
				rows.push({
					proto: 'oc',
					user: u.user,
					addr: (u.ip || '-') + (u.remote_ip ? ' / ' + u.remote_ip : ''),
					sinceText: fmtConnTime(ts, u.connected_at),
					elapsed: ts > 0 ? Math.max(0, nowSec - ts) : -1,
					rx: u.rx || 0,
					tx: u.tx || 0,
					key: 'oc|' + u.user + '|' + (u.ip || ''),
					raw: u
				});
			});

			/* 清掉已断开连接的速率采样，避免 SPEED 表无限增长 */
			Object.keys(SPEED).forEach(function(k) {
				if (!rows.some(function(r) { return r.key === k; })) delete SPEED[k];
			});

			if (!rows.length) {
				onT.body.appendChild(emptyRow(8, _('当前无在线连接')));
				return;
			}
			rows.forEach(function(r) {
				var tr = E('tr');
				tr.appendChild(cell(E('strong', {}, r.user || '-')));
				tr.appendChild(cell(r.proto === 'ovpn'
					? E('span', { 'class': 'vpn-pill ovpn' }, _('OpenVPN'))
					: E('span', { 'class': 'vpn-pill oc' }, _('OpenConnect'))));
				tr.appendChild(cell(r.addr || '-'));

				var stTd = cell(r.sinceText ? r.sinceText.text : '-');
				if (r.sinceText && r.sinceText.full) stTd.title = r.sinceText.full;
				tr.appendChild(stTd);

				tr.appendChild(cell(E('span', { 'class': 'vpn-dur' },
					r.elapsed >= 0 ? fmtDuration(r.elapsed) : '-')));

				var sp = speedOf(r.key, r.rx, r.tx, nowSec, r.elapsed > 0 ? r.elapsed : 0);
				tr.appendChild(trafficCell(r.rx, sp ? sp.down : null, 'down'));
				tr.appendChild(trafficCell(r.tx, sp ? sp.up : null, 'up'));

				var td = E('td');
				var btn = E('button', { 'class': 'btn cbi-button cbi-button-remove', click: function() {
					confirmDialog(_('断开连接'),
						_('确定断开用户「') + r.user + _('」吗？'),
						function() {
							if (r.proto === 'ovpn')
								ovpnDisconnect({ cn: r.user }).then(function(res) {
									if (fmtResult(res, _('已断开'))) refreshOnlineOnly();
								});
							else
								ocDisconnect({ id: r.raw.id, user: r.user }).then(function(res) {
									if (fmtResult(res, _('已断开'))) refreshOnlineOnly();
								});
						});
				} }, _('踢下线'));
				td.appendChild(btn);
				tr.appendChild(td);
				onT.body.appendChild(tr);
			});
		}

		/* 在线状态刷新：poll 全局只注册一次，这里把最新实例挂到 LIVE 上 */
		function refreshOnlineOnly() {
			return Promise.all([
				L.resolveDefault(ovpnStatus(), null),
				L.resolveDefault(ocOnline(), null)
			]).then(function(r) {
				if (!body.isConnected) return;   /* 容器已被 refreshAll 替换，丢弃旧实例 */
				if (r[0]) ovpnStat = r[0];
				if (r[1]) onlineData = r[1];
				renderOnline();
			});
		}
		renderOnline();
		LIVE.refreshOnline = refreshOnlineOnly;

		/* ============ 证书页 ============ */
		var certPane = panes.certs;

		/* 上半块：OpenVPN 用户证书 */
		certPane.appendChild(E('h3', {}, _('OpenVPN 用户证书')));
		certPane.appendChild(E('p', { 'class': 'vpn-hint' },
			_('证书 CN 与账号同名才能登录。已吊销记录保留在库里供 CRL 使用，默认收起。')));

		/* PKI 体检：没有 CA 时签发必然失败（账号能建、证书出不来、.ovpn 也导不出）。
		 * 干净刷机后首启脚本会自动补齐，万一没跑成，这里给一键初始化。 */
		var pkiBox = E('div', { 'class': 'vpn-block' });
		if (!pki.ready) {
			pkiBox.appendChild(E('div', { 'class': 'vpn-status warn' },
				!pki.has_ca
					? _('本机 CA 尚未初始化：账号可以创建，但客户端证书签不出来（.ovpn 也导不出）。点下面的按钮补齐 CA、服务端证书、DH 与吊销列表，约 15 秒。')
					: _('PKI 不完整：CA 存在，但服务端证书缺失，客户端可能连不上。点下面的按钮补齐。')));
			var pkiBtn = E('button', { 'class': 'btn cbi-button cbi-button-action important' }, _('初始化 PKI'));
			var pkiOut = E('pre', { 'class': 'vpn-log', style: 'display:none' });
			pkiBtn.addEventListener('click', function(ev) {
				ev.preventDefault();
				if (pkiBtn.disabled) return;
				if (!confirm(_('将生成一份本机 CA 与服务端证书（已存在则完全不动）。CA 一旦生成，已签出的证书都以它为准。继续？'))) return;
				pkiBtn.disabled = true;
				pkiBtn.textContent = _('初始化中…');
				ovpnPkiInit().then(function(res) {
					if (res && res.error) throw new Error(res.error);
					var ok = !!(res && res.ok);
					notify(ok ? _('PKI 已就绪，现在可以签发客户端证书')
						: _('PKI 初始化未完成，请查看下面的输出'), ok ? 'success' : 'danger');
					if (res && res.output) { pkiOut.textContent = res.output; pkiOut.style.display = ''; }
					if (ok) setTimeout(function() { refreshAll(); }, 800);
					else { pkiBtn.disabled = false; pkiBtn.textContent = _('初始化 PKI'); }
				}).catch(function(err) {
					notify(_('初始化失败：') + (err && err.message ? err.message : err), 'danger');
					pkiBtn.disabled = false;
					pkiBtn.textContent = _('初始化 PKI');
				});
			});
			pkiBox.appendChild(E('div', { 'class': 'vpn-actions' }, pkiBtn));
			pkiBox.appendChild(pkiOut);
		} else {
			pkiBox.appendChild(E('p', { 'class': 'vpn-hint', style: 'margin:0' },
				_('本机 CA：%s · 到期 %s · 已签发 %d 张有效证书 · DH 参数 %s')
					.format(pki.ca_subject || _('未知'), pki.ca_expires || '-',
						parseInt(pki.issued, 10) || 0, fmtBytes(pki.dh_size))));
		}
		certPane.appendChild(pkiBox);

		var certFilter = 'valid';
		var allCerts = ovpnCerts;
		var certT = newTable([_('CN'), _('状态'), _('有效期至'), _('在线设备'), _('操作')]);
		var filterBar = E('div', { 'class': 'vpn-filter' });
		var filterBtns = {};
		var filterCnt = E('span', { 'class': 'cnt' });
		[['valid', _('有效')], ['revoked', _('已吊销')], ['all', _('全部')]].forEach(function(f) {
			var btn = E('button', { 'class': 'btn cbi-button', click: function(ev) {
				ev.preventDefault();
				certFilter = f[0];
				renderCerts(allCerts);
			} }, f[1]);
			filterBtns[f[0]] = btn;
			filterBar.appendChild(btn);
		});
		filterBar.appendChild(filterCnt);
		certPane.appendChild(filterBar);
		certPane.appendChild(E('div', { 'class': 'vpn-scroll' }, certT.table));

		function paintFilter() {
			var revoked = 0;
			allCerts.forEach(function(c) { if (c.status === 'revoked') revoked++; });
			var valid = allCerts.length - revoked;
			filterBtns.valid.textContent = _('有效') + ' (' + valid + ')';
			filterBtns.revoked.textContent = _('已吊销') + ' (' + revoked + ')';
			filterBtns.all.textContent = _('全部') + ' (' + allCerts.length + ')';
			for (var k in filterBtns)
				filterBtns[k].classList.toggle('is-active', k === certFilter);
			filterCnt.textContent = revoked ? (_('已吊销记录保留用于 CRL，共 ') + revoked + _(' 条')) : '';
		}

		function renderCerts(list) {
			allCerts = list || [];
			certT.body.querySelectorAll('tr').forEach(function(r) { r.remove(); });
			paintFilter();
			var show = allCerts.filter(function(c) {
				if (certFilter === 'all') return true;
				return certFilter === 'revoked' ? c.status === 'revoked' : c.status !== 'revoked';
			});
			if (!show.length) {
				certT.body.appendChild(E('tr', {}, E('td', { 'class': 'vpn-empty', 'colspan': '5' },
					certFilter === 'revoked' ? _('没有已吊销的证书')
						: certFilter === 'valid' ? _('还没有有效证书')
						: _('还没有证书'))));
				return;
			}
			show.forEach(function(c) {
				var tr = E('tr');
				if (c.status === 'revoked') tr.style.opacity = '0.6';
				tr.appendChild(cell(c.cn));
				tr.appendChild(cell(c.status === 'revoked'
					? E('span', { 'class': 'vpn-pill warn' }, _('已吊销'))
					: E('span', { 'class': 'vpn-pill ok' }, _('有效'))));
				tr.appendChild(cell(c.expires || '-'));
				tr.appendChild(cell(String(ovpnOnlineCnt[c.cn] || 0)));
				var td = E('td');
				var box = E('div', { 'class': 'vpn-actions' });
				if (c.status !== 'revoked') {
					box.appendChild(E('button', { 'class': 'btn cbi-button', click: function() {
						ovpnDownload({ name: c.cn }).then(function(res) {
							if (res && res.error) { notify(_('导出失败: ') + res.error, 'danger'); return; }
							var blob = new Blob([res.content], { type: 'application/x-openvpn-profile' });
							var url = URL.createObjectURL(blob);
							var a = document.createElement('a');
							a.href = url; a.download = res.filename; a.click();
							URL.revokeObjectURL(url);
						});
					} }, _('下载 .ovpn')));
					box.appendChild(E('button', { 'class': 'btn cbi-button cbi-button-remove', click: function() {
						confirmDialog(_('吊销证书'),
							_('确认吊销 ') + c.cn + _('？其客户端下次连接将被拒绝。'),
							function() {
								ovpnRevokeCert({ name: c.cn }).then(function(res) {
									if (fmtResult(res, _('证书已吊销'))) refreshAll();
								});
							});
					} }, _('吊销')));
				} else {
					box.appendChild(E('span', { 'class': 'vpn-hint', style: 'margin:0' }, _('不可操作')));
				}
				td.appendChild(box);
				tr.appendChild(td);
				certT.body.appendChild(tr);
			});
		}
		renderCerts(ovpnCerts);

		certPane.appendChild(E('div', { 'class': 'vpn-toolbar' },
			E('button', { 'class': 'btn cbi-button cbi-button-add', click: function() {
				ui.showModal(_('签发证书'), [
					E('div', { 'class': 'vpn-row' }, [
						E('span', { 'class': 't' }, _('账号名 / CN')),
						E('input', { type: 'text', id: 'cert-name' }),
						E('div', { 'class': 'd' }, _('必须与已有 OpenVPN 账号同名'))
					]),
					E('div', { 'class': 'right' }, [
						E('button', { 'class': 'btn', click: function(ev) { ev.preventDefault(); ui.hideModal(); } }, _('取消')),
						E('button', { 'class': 'btn cbi-button-action', click: function(ev) {
							ev.preventDefault();
							var n = document.getElementById('cert-name').value.trim();
							if (!n) { notify(_('请输入名称'), 'danger'); return; }
							ovpnGenCert({ name: n }).then(function(res) {
								if (fmtResult(res, _('证书已签发，请让客户端重新下载 .ovpn'))) {
									ui.hideModal(); refreshAll();
								}
							});
						} }, _('签发'))
					])
				]);
			} }, _('+ 签发证书'))));

		certPane.appendChild(E('hr', { 'class': 'vpn-sep' }));

		/* 下半块：OpenConnect 服务器证书（只读） */
		certPane.appendChild(E('h3', {}, _('OpenConnect 服务器证书')));
		var ocCertBlock = E('div', { 'class': 'vpn-block' });
		if (!ocCert.exists) {
			ocCertBlock.appendChild(E('p', { 'class': 'vpn-hint', style: 'margin:0' }, _('未检测到服务器证书')));
		} else {
			var sourcePill = ocCert.source === 'acme'
				? E('span', { 'class': 'vpn-pill ok' }, _('ACME'))
				: E('span', { 'class': 'vpn-pill warn' }, _('自签'));
			var remainTxt = ocCert.remain_days >= 99999 ? _('长期有效') : (ocCert.remain_days >= 0 ? (ocCert.remain_days + _(' 天')) : '-');
			var remainColor = (ocCert.remain_days >= 0 && ocCert.remain_days <= 14) ? 'warn' : 'ok';
			ocCertBlock.appendChild(E('div', { 'class': 'vpn-kv' }, [
				E('div', {}, [ E('div', { 'class': 'k' }, _('证书来源')), sourcePill ]),
				E('div', {}, [ E('div', { 'class': 'k' }, _('剩余天数')), E('span', { 'class': 'vpn-pill ' + remainColor }, remainTxt) ]),
				E('div', {}, [ E('div', { 'class': 'k' }, _('生效时间')), E('div', { 'class': 'v' }, ocCert.not_before || '-') ]),
				E('div', {}, [ E('div', { 'class': 'k' }, _('到期时间')), E('div', { 'class': 'v' }, ocCert.not_after || '-') ])
			]));
		}
		certPane.appendChild(ocCertBlock);

		/* 证书自动化（ACME）：只做"把 acme 签好的证书喂给 ocserv"这一件事。
		 * 域名由后端从 uci 里那个定义了 domains 的 acme section 读出（与 vpn-cert-sync.sh 同一来源），
		 * 换设备/换域名后在 ACME 页面改一次，这里会自动跟随，不需要改代码。 */
		var autoBox = E('div', { 'class': 'vpn-block' });
		autoBox.appendChild(E('h3', {}, _('证书自动化（ACME）')));

		if (!certAuto.domain) {
			autoBox.appendChild(E('p', { 'class': 'vpn-hint', style: 'margin:0 0 10px' },
				_('ACME 里还没有配置域名，无法判断要把哪张证书交给 OpenConnect。')));
			autoBox.appendChild(E('div', { 'class': 'vpn-actions' },
				E('a', { 'class': 'btn cbi-button', href: L.url('admin/services/acme') }, _('打开 ACME 页面'))));
			certPane.appendChild(autoBox);
		}
		else if (!certAuto.src || !certAuto.src.exists) {
			autoBox.appendChild(E('p', { 'class': 'vpn-hint', style: 'margin:0 0 10px' },
				_('ACME 已配置域名 %s，但没找到签好的证书文件：%s')
					.format(certAuto.domain, (certAuto.paths && certAuto.paths.src_cert) || '')));
			autoBox.appendChild(E('div', { 'class': 'vpn-actions' },
				E('a', { 'class': 'btn cbi-button', href: L.url('admin/services/acme') }, _('打开 ACME 页面'))));
			certPane.appendChild(autoBox);
		}
		else {
			var autoSrc  = certAuto.src  || {};
			var autoDst  = certAuto.dst  || {};
			var autoNext = certAuto.next || {};
			var autoSame = !!certAuto.same;

			autoBox.appendChild(E('div', { 'class': 'vpn-kv' }, [
				E('div', {}, [ E('div', { 'class': 'k' }, _('本机证书')),
					E('div', { 'class': 'v' }, certAuto.domain) ]),
				E('div', {}, [ E('div', { 'class': 'k' }, _('acme 产物')),
					E('div', { 'class': 'v' }, autoSrc.mtime || '-') ]),
				E('div', {}, [ E('div', { 'class': 'k' }, _('ocserv 副本')),
					E('div', { 'class': 'v' }, autoDst.exists ? (autoDst.mtime || '-') : _('无')) ]),
				E('div', {}, [ E('div', { 'class': 'k' }, _('下次续期')),
					E('div', { 'class': 'v' }, autoNext.text
						? (autoNext.text + (autoNext.days >= 0 ? ' · ' + _('剩 %d 天').format(autoNext.days) : ''))
						: _('未记录')) ])
			]));

			var autoStatus = E('div', {
				'class': 'vpn-status ' + (autoSame ? 'ok' : 'warn')
			}, autoSame
				? _('已一致 · ocserv 正在使用的就是这份证书') + (autoSrc.sha8 ? '（SHA256 ' + autoSrc.sha8 + '…）' : '') + _('，无需操作')
				: _('待同步 · acme 在 %s 续签，ocserv 还在用 %s 的副本')
					.format(autoSrc.mtime || '?', autoDst.mtime || _('无')));
			autoBox.appendChild(autoStatus);

			/* 一致时不给按钮（点了也不会做任何事），但要说清楚按钮什么时候出现 */
			if (autoSame) {
				autoBox.appendChild(E('p', { 'class': 'vpn-hint', style: 'margin:10px 0 0' },
					_('acme 下次续签后，这里会自动变成「待同步」，并出现「应用到 OpenConnect」按钮；每天 3:17 的定时任务也会自动处理。')));
			}

			var onlineN    = (onlineData.users || []).length;
			var applyBtn   = E('button', { 'class': 'btn cbi-button cbi-button-action important' }, _('应用到 OpenConnect'));
			var logBtn     = E('button', { 'class': 'btn cbi-button' }, _('查看日志'));
			var resultBox  = E('div', { 'class': 'vpn-status', style: 'display:none' });
			var logPre     = E('pre', { 'class': 'vpn-log', style: 'display:none' },
				certAuto.log || _('最近没有同步记录'));

			autoBox.appendChild(E('div', { 'class': 'vpn-actions' }, [
				applyBtn, logBtn,
				E('span', { 'class': 'vpn-hint', style: 'margin:0 0 0 10px' },
					onlineN ? _('应用会重启 ocserv，当前 %d 个连接会被断开').format(onlineN)
						: _('应用会重启 ocserv'))
			]));
			autoBox.appendChild(resultBox);

			logBtn.addEventListener('click', function(ev) {
				ev.preventDefault();
				var shown = (logPre.style.display !== 'none');
				logPre.style.display = shown ? 'none' : '';
				logBtn.textContent = shown ? _('查看日志') : _('收起日志');
			});

			applyBtn.addEventListener('click', function(ev) {
				ev.preventDefault();
				if (applyBtn.disabled) return;
				var ask = onlineN
					? _('将把 acme 证书复制给 ocserv 并重启服务，当前 %d 个连接会被断开。继续？').format(onlineN)
					: _('将把 acme 证书复制给 ocserv 并重启服务。继续？');
				if (!confirm(ask)) return;

				applyBtn.disabled = true;
				logBtn.disabled = true;
				applyBtn.textContent = _('应用中…');

				ocCertApply().then(function(res) {
					if (res && res.error) throw new Error(res.error);
					var ok = !!(res && res.ok);
					var msg = ok
						? _('已应用 · ocserv 已重启且运行正常')
						: _('应用失败') + (res && res.rc ? _('（退出码 %d）').format(res.rc) : '')
							+ _('；正在使用的证书未受影响');
					resultBox.className = 'vpn-status ' + (ok ? 'ok' : 'err');
					resultBox.style.display = '';
					resultBox.textContent = msg;
					notify(msg, ok ? 'success' : 'danger');
					if (ok) {
						/* 等 ocserv 稳定后再整体刷新，页面会变成"已一致" */
						setTimeout(function() { refreshAll(); }, 2500);
					} else {
						applyBtn.disabled = false;
						logBtn.disabled = false;
						applyBtn.textContent = _('应用到 OpenConnect');
						if (res && res.output) {
							logPre.textContent = res.output;
							logPre.style.display = '';
						}
					}
				}).catch(function(err) {
					var m = _('应用失败：') + (err && err.message ? err.message : err);
					resultBox.className = 'vpn-status err';
					resultBox.style.display = '';
					resultBox.textContent = m;
					notify(m, 'danger');
					applyBtn.disabled = false;
					logBtn.disabled = false;
					applyBtn.textContent = _('应用到 OpenConnect');
				});
			});

			autoBox.appendChild(logPre);
			certPane.appendChild(autoBox);
		}

		/* ============ 接入设置页 ============ */
		var accSetPane = panes.access;

		/* OpenConnect 官方页面入口：放在接入设置顶部，第一屏可见。
		 * 官方三页是独立路由，只能跳转，不做主标签（跳转会丢掉本页标签栏）。 */
		var officialBox = E('div', { 'class': 'vpn-block' });
		officialBox.appendChild(E('h3', {}, _('OpenConnect 官方页面')));
		officialBox.appendChild(E('p', { 'class': 'vpn-hint', style: 'margin:0 0 10px' },
			_('日常管理用本页即可；需要改 ocserv 底层参数（认证方式、路由下发、证书申请等）时再进官方页面。')));
		var officialBtns = E('div', { 'class': 'vpn-actions' });
		[
			['ocserv-main',        _('服务端设置')],
			['ocserv-user-config', _('用户配置')],
			['ocserv-active-users',_('在线用户')]
		].forEach(function(it) {
			officialBtns.appendChild(E('a', {
				'class': 'btn cbi-button',
				href: L.url('admin/vpn/vpn-admin/' + it[0])
			}, it[1]));
		});
		officialBox.appendChild(officialBtns);
		accSetPane.appendChild(officialBox);

		accSetPane.appendChild(E('h3', {}, _('OpenVPN 接入设置')));
		accSetPane.appendChild(E('p', { 'class': 'vpn-hint' },
			_('域名和端口集中维护，导出 .ovpn 时自动写入。协议由 myvpn 接口决定，此处只读。')));

		var inDomain = E('input', { type: 'text', id: 'as-domain', value: ovpnAcc.domain || '' });
		var inPort = E('input', { type: 'text', id: 'as-port', value: ovpnAcc.port || '1194' });
		var protoBox = E('span', { 'class': 'vpn-readonly' }, '-');
		var curProto = ovpnAcc.proto || 'tcp';

		var form = E('div', { 'class': 'vpn-form' });
		form.appendChild(E('div', { 'class': 'vpn-row' }, [
			E('span', { 'class': 't' }, _('接入域名')),
			inDomain,
			E('div', { 'class': 'd' }, _('客户端 .ovpn 里的 remote 地址，如 vpn.example.com'))
		]));
		form.appendChild(E('div', { 'class': 'vpn-row' }, [
			E('span', { 'class': 't' }, _('接入端口')),
			inPort,
			E('div', { 'class': 'd' }, _('这里只改 .ovpn 里写的端口；服务端真正监听端口由 myvpn 接口决定'))
		]));
		form.appendChild(E('div', { 'class': 'vpn-row' }, [
			E('span', { 'class': 't' }, _('协议')),
			protoBox,
			E('div', { 'class': 'd' }, _('在 网络 → 接口 → myvpn 修改'))
		]));
		form.appendChild(E('button', { 'class': 'btn cbi-button-action', click: function() {
			var d = inDomain.value.trim(), p = inPort.value.trim();
			if (!d || !p) { notify(_('域名和端口不能为空'), 'danger'); return; }
			if (!/^[0-9]+$/.test(p) || parseInt(p, 10) < 1 || parseInt(p, 10) > 65535) {
				notify(_('端口必须是 1-65535 之间的数字'), 'danger'); return;
			}
			if (!/^[A-Za-z0-9._-]+$/.test(d)) {
				notify(_('域名只能包含字母、数字、点、下划线、横线'), 'danger'); return;
			}
			ovpnSetAccess({ domain: d, port: p, proto: curProto }).then(function(res) {
				if (fmtResult(res, _('接入设置已保存'))) refreshAccessStatus();
			});
		} }, _('保存')));
		accSetPane.appendChild(form);

		var accWarn = E('p', { 'class': 'vpn-hint', style: 'display:none;color:#b26a00' }, '');
		accSetPane.appendChild(accWarn);
		accSetPane.appendChild(E('hr', { 'class': 'vpn-sep' }));

		/* OpenVPN 一致性校验 */
		accSetPane.appendChild(E('h3', {}, _('OpenVPN 一致性校验')));
		var chkT = newTable([_('检查项'), _('接入 / 服务端'), _('结果')]);
		var chkRefs = {};
		function addChk(key, name) {
			var d = cell('-');
			var pill = E('span', { 'class': 'vpn-pill mute' }, _('检测中'));
			chkT.body.appendChild(E('tr', {}, [cell(name), d, cell(pill)]));
			chkRefs[key] = { detail: d, pill: pill };
		}
		function paintChk(key, ok, detail) {
			var r = chkRefs[key];
			if (!r) return;
			r.detail.textContent = detail;
			r.pill.textContent = ok ? _('正常') : _('不一致');
			r.pill.className = 'vpn-pill ' + (ok ? 'ok' : 'warn');
		}
		function paintUnknown(key) {
			var r = chkRefs[key];
			if (!r) return;
			r.detail.textContent = '-';
			r.pill.textContent = _('未知');
			r.pill.className = 'vpn-pill mute';
		}
		addChk('port', _('端口'));
		addChk('proto', _('协议'));
		addChk('ddns', _('DDNS 解析'));
		accSetPane.appendChild(E('div', { 'class': 'vpn-scroll' }, chkT.table));

		function refreshAccessStatus() {
			return L.resolveDefault(ovpnAccessStat(), null).then(function(s) {
				if (!s || s.error) {
					paintUnknown('port'); paintUnknown('proto'); paintUnknown('ddns');
					return;
				}
				curProto = s.server_proto || curProto;
				protoBox.textContent = String(curProto).toUpperCase();
				paintChk('port', s.port_match, (s.port || '-') + ' / ' + (s.server_port || '-'));
				paintChk('proto', s.proto_match, (s.proto || '-') + ' / ' + (s.server_proto || '-'));
				paintChk('ddns', s.ip_match, (s.dns_ip || '-') + ' / ' + (s.wan_ip || '-'));
				var w = [];
				if (!s.port_match) w.push(_('接入端口与服务端监听不一致，导出的 .ovpn 会连不上'));
				if (!s.proto_match) w.push(_('协议不一致'));
				if (!s.ip_match) w.push(_('DDNS 解析与 WAN 地址不一致，客户端可能连不上'));
				accWarn.textContent = w.length ? ('\u26a0 ' + w.join(_('；')) + _('。')) : '';
				accWarn.style.display = w.length ? '' : 'none';
			});
		}

		/* OpenConnect 只读信息 */
		accSetPane.appendChild(E('hr', { 'class': 'vpn-sep' }));
		accSetPane.appendChild(E('h3', {}, _('OpenConnect 接入信息')));
		var ocAccBlock = E('div', { 'class': 'vpn-block' });
		ocAccBlock.appendChild(E('div', { 'class': 'vpn-kv' }, [
			E('div', {}, [ E('div', { 'class': 'k' }, _('服务状态')), E('span', { 'class': 'vpn-pill ' + (ocRunning ? 'ok' : 'mute') }, ocRunning ? _('运行中') : _('已停止')) ]),
			E('div', {}, [ E('div', { 'class': 'k' }, _('监听端口')), E('div', { 'class': 'v' }, ocSvc.port || '-') ]),
			E('div', {}, [ E('div', { 'class': 'k' }, _('最大客户端')), E('div', { 'class': 'v' }, ocSvc.max_clients || '-') ]),
			E('div', {}, [ E('div', { 'class': 'k' }, _('防火墙区域')), E('div', { 'class': 'v' }, ocSvc.zone || '-') ])
		]));
		ocAccBlock.appendChild(E('p', { 'class': 'vpn-hint', style: 'margin:0' },
			_('客户端填服务器地址 + 端口，用账号密码登录即可，无需导入证书。')));
		accSetPane.appendChild(ocAccBlock);

		/* OpenConnect 官方页面入口已移到页面顶部，这里不再重复。 */

		/* ============ 组装 ============ */
		Object.keys(panes).forEach(function(k) { body.appendChild(panes[k]); });
		selectTab(tabDefs[CURRENT_TAB] ? tabDefs[CURRENT_TAB][0] : 'overview');
		refreshAccessStatus();

		return body;
}

var pollRegistered = false;

/* poll 只注册一次（refreshAll 会反复重建 DOM，重复注册会造成定时器叠加） */
function ensurePoll() {
	if (pollRegistered) return;
	pollRegistered = true;
	poll.add(function() {
		if (!LIVE.refreshOnline || !CURRENT || !CURRENT.isConnected) return;
		return LIVE.refreshOnline();
	}, 10);
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		return fetchAll();
	},

	render: function(data) {
		CURRENT = buildPage(data);
		ensurePoll();
		return CURRENT;
	}
});
