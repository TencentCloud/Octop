---
name: tailscale-reachability
description: Reach private hosts on the Octop instance Tailscale mesh via MagicDNS / 100.x SSH. 通过实例级 Tailscale 用 MagicDNS / 100.x SSH 访问私有主机。
metadata:
  octop:
    emoji: "🔗"
    label:
      zh: "Tailscale 组网可达"
      en: "Tailscale reachability"
    summary:
      zh: "使用本机已加入的 Tailscale，不要重装或另起 daemon。"
      en: "Use the instance Tailscale join; never reinstall or start another daemon."
---

# Tailscale reachability (instance mesh)

This Octop **instance** may already be on the admin's Tailscale tailnet. Every expert inherits that mesh. Treat Tailscale as **infrastructure**, not something you install per task.

## Do not

- `apt install tailscale` or run the Tailscale install script
- Start a second `tailscaled`
- Ask the user for a new login URL or auth key to "join again"
- Assume LAN or `*.local` names resolve from where you run

## Find the instance node

```sh
TS_HOME=
for d in "${OCTOP_HOME:-}" "$HOME/.octop" /data/.octop; do
  if [ -n "$d" ] && [ -S "$d/tailscale/tailscaled.sock" ]; then TS_HOME="$d/tailscale"; break; fi
done
echo "TS_HOME=${TS_HOME:-not found}"
```

If nothing is found, stop and tell the user one of these applies:

- The admin has not enabled **Admin → Plugins → Tailscale** and pressed Connect yet.
- You run in an isolated sandbox (Docker or cloud backend) that cannot see the Octop host. The mesh is only reachable from the host shell.

`$TS_HOME/AGENT.md` repeats these paths for this install.

## Status

```sh
"$TS_HOME/bin/tailscale" --socket="$TS_HOME/tailscaled.sock" status
```

Look for the target by MagicDNS name (for example `orangepi`) or `100.x` address, and check that it is online. If the node itself is logged out, ask the admin to press Connect again.

## SSH

Octop runs `tailscaled` in userspace networking mode, so there is no kernel route to the tailnet. Plain `ssh host` fails. Always pass the managed config, which dials through `tailscale nc`:

```sh
ssh -F "$TS_HOME/ssh_config" -o ConnectTimeout=20 user@hostname 'uname -a'
```

**Prefer SSH keys.** Do not echo passwords in replies or paste them into chat. Password login is a last resort only when the user already gave you the password and key auth is unavailable:

```sh
# Prefer: ssh -i ~/.ssh/id_ed25519 -F "$TS_HOME/ssh_config" …
# Fallback only (sshpass may be flagged by enterprise baselines):
export SSHPASS='…'   # never print or repeat this value
sshpass -e ssh -F "$TS_HOME/ssh_config" -o ConnectTimeout=20 user@hostname 'hostname; uname -a'
```

If `ssh` or `sshpass` is missing, say so. Do not install packages without asking.

## After success

Report the hostname, the OS, and the commands you ran. Do not change the remote system unless the user asked.
