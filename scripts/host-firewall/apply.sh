#!/usr/bin/env bash
# Applies the Sluicify host firewall (sluicify.nft.template) on a native Linux Docker host.
#
# NOTHING HERE HAS BEEN RUN. Read docs/devel/plans/host-firewall-boundary-design.md first. Every command is explicit:
# nothing loads, persists or removes anything unless you ask for it by name. Needs root and nftables. Do not run it
# on the Windows development machine: Docker Desktop's engine is not a host you can firewall this way.
#
#   RESOLVERS=10.0.0.2          the DNS server(s) containers may ask, comma separated (REQUIRED; no default).
#                                  Find them on the host first (resolvectl status; /run/systemd/resolve/resolv.conf).
#   PROJECT=sluicify            the Compose project name (only used to look up bridge names for the sanity check)
#   FRONT_BRIDGE / SCAN_BRIDGE / OUT_BRIDGE   default sluic-front / sluic-scan / sluic-out (as in docker-compose.yml)
#
#   apply.sh render      print the ruleset with the placeholders filled in (changes nothing)
#   apply.sh check       render, then `nft -c` (syntax and semantics check; loads nothing)
#   apply.sh apply       check, arm a 5 minute dead-man switch that deletes the table, then LOAD it (not persistent)
#   apply.sh confirm     cancel the dead-man switch (run this only after verify.sh passed)
#   apply.sh persist     install it so it survives a reboot, and make Docker start after it
#   apply.sh rollback    delete the table, the persisted file and the Docker drop-in (never touches anything else)
#   apply.sh status      show the loaded table with its counters
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE="$HERE/sluicify.nft.template"
FRONT_BRIDGE="${FRONT_BRIDGE:-sluic-front}"
SCAN_BRIDGE="${SCAN_BRIDGE:-sluic-scan}"
OUT_BRIDGE="${OUT_BRIDGE:-sluic-out}"
PROJECT="${PROJECT:-sluicify}"
TABLE="inet sluicify_fw"
DEADMAN_UNIT="sluicify-fw-deadman"
INSTALLED="/etc/nftables.d/sluicify.nft"
DROPIN_DIR="/etc/systemd/system/docker.service.d"
DROPIN="$DROPIN_DIR/10-sluicify-fw.conf"
INCLUDE_LINE='include "/etc/nftables.d/*.nft"'

die() { echo "ERROR: $*" >&2; exit 1; }
need_root() { [ "$(id -u)" = 0 ] || die "run as root (sudo)"; }
need_nft() { command -v nft >/dev/null || die "nft is not installed"; }

render() {
  [ -n "${RESOLVERS:-}" ] || die "RESOLVERS is required (the DNS server addresses containers may ask). There is deliberately no default."
  local r
  r=$(echo "$RESOLVERS" | tr -d ' ')
  echo "$r" | grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}(,([0-9]{1,3}\.){3}[0-9]{1,3})*$' || die "RESOLVERS must be IPv4 addresses, comma separated (got: $RESOLVERS)"
  for b in "$FRONT_BRIDGE" "$SCAN_BRIDGE" "$OUT_BRIDGE"; do
    echo "$b" | grep -Eq '^[A-Za-z0-9_-]{1,15}$' || die "bridge name '$b' is not a valid interface name (max 15 characters)"
  done
  sed -e "s|@RESOLVERS@|${r//,/, }|g" -e "s|@FRONT_BRIDGE@|$FRONT_BRIDGE|g" -e "s|@SCAN_BRIDGE@|$SCAN_BRIDGE|g" -e "s|@OUT_BRIDGE@|$OUT_BRIDGE|g" "$TEMPLATE"
}

# The rules match bridges by name. If the names do not exist on this host, the rules would silently match nothing.
sanity() {
  command -v docker >/dev/null || die "docker is not installed"
  for pair in "front:$FRONT_BRIDGE" "scan:$SCAN_BRIDGE" "outbound:$OUT_BRIDGE"; do
    net="${PROJECT}_${pair%%:*}"; want="${pair#*:}"
    got=$(docker network inspect "$net" --format '{{index .Options "com.docker.network.bridge.name"}}' 2>/dev/null || true)
    [ -n "$got" ] || die "network $net not found (is the stack created? start it once, then run this)"
    [ "$got" = "$want" ] || die "network $net uses bridge '$got', not '$want'"
    ip link show "$want" >/dev/null 2>&1 || die "bridge $want does not exist on this host (is the stack running?)"
  done
  echo "bridges match: $FRONT_BRIDGE $SCAN_BRIDGE $OUT_BRIDGE"
}

case "${1:-}" in
  render)
    render
    ;;
  check)
    need_root; need_nft
    f=$(mktemp); render > "$f"
    nft -c -f "$f"
    echo "syntax and semantics OK (nothing was loaded)"; rm -f "$f"
    ;;
  apply)
    need_root; need_nft; sanity
    f=$(mktemp); render > "$f"
    nft -c -f "$f"
    nft list table $TABLE >/dev/null 2>&1 && die "table $TABLE is already loaded (run status, or rollback first)"
    command -v systemd-run >/dev/null || die "systemd-run is needed for the dead-man switch"
    systemd-run --quiet --unit="$DEADMAN_UNIT" --on-active=300 /usr/sbin/nft delete table $TABLE
    echo "dead-man switch armed: the table will be DELETED in 5 minutes unless you run: $0 confirm"
    nft -f "$f"
    rm -f "$f"
    echo "loaded. Management access is not matched by any rule. Now run verify.sh; if it passes, run: $0 confirm"
    ;;
  confirm)
    need_root
    systemctl stop "$DEADMAN_UNIT.timer" "$DEADMAN_UNIT.service" 2>/dev/null || true
    nft list table $TABLE >/dev/null 2>&1 || die "table $TABLE is not loaded (the dead-man switch may already have removed it)"
    echo "dead-man switch cancelled. The table stays loaded until reboot. For a reboot-proof install: $0 persist"
    ;;
  persist)
    need_root; need_nft; sanity
    mkdir -p /etc/nftables.d "$DROPIN_DIR"
    render > "$INSTALLED"
    nft -c -f "$INSTALLED"
    chmod 0644 "$INSTALLED"
    grep -qF "$INCLUDE_LINE" /etc/nftables.conf 2>/dev/null || echo "$INCLUDE_LINE" >> /etc/nftables.conf
    printf '[Unit]\nAfter=nftables.service\nRequires=nftables.service\n' > "$DROPIN"
    systemctl daemon-reload
    systemctl enable nftables.service
    echo "installed $INSTALLED, added the include to /etc/nftables.conf, enabled nftables.service, and made Docker start after it."
    echo "If nftables.service fails at boot, Docker will not start (site down, never unfiltered). Reboot once under supervision."
    ;;
  rollback)
    need_root; need_nft
    systemctl stop "$DEADMAN_UNIT.timer" "$DEADMAN_UNIT.service" 2>/dev/null || true
    nft delete table $TABLE 2>/dev/null && echo "table removed" || echo "table was not loaded"
    rm -f "$INSTALLED" "$DROPIN"
    if [ -f /etc/nftables.conf ]; then
      tmp=$(mktemp); grep -vxF "$INCLUDE_LINE" /etc/nftables.conf > "$tmp" || true
      cat "$tmp" > /etc/nftables.conf; rm -f "$tmp" # keep the file's own mode and owner
    fi
    systemctl daemon-reload
    echo "rolled back: the table, the installed file, the include line and the Docker drop-in are gone. Nothing else was touched."
    ;;
  status)
    need_root; need_nft
    nft list table $TABLE
    ;;
  *)
    sed -n '2,24p' "${BASH_SOURCE[0]}"; exit 2
    ;;
esac
