# Tailscale built-in plugin (v1)

Join the **whole Octop instance** to one Tailscale tailnet so experts can reach
private hosts (SSH, private MCP, MagicDNS names). It is opt-in: the plugin ships
with Octop but stays off until someone with plugin-management rights enables it.

## Decisions

| Topic | v1 choice |
|-------|-----------|
| Scope | One tailnet per Octop installation |
| Who connects | Users with the `plugins` permission (admins always have it) |
| Who uses the mesh | Every expert on the host shell; network policy stays in Tailscale ACLs |
| Packaging | Built-in plugin under Admin → Plugins, seeded disabled |
| Binary | Linux static tarball, downloaded on first Connect, sha256-checked, cached under `$OCTOP_HOME/tailscale/bin` |
| Daemon | Octop-supervised `tailscaled --tun=userspace-networking` |
| Auth | CLI-style login: open the AuthURL in a browser |
| HostName | `octop`, or `OCTOP_TAILSCALE_HOSTNAME` |
| SSH | OpenSSH `ProxyCommand` through `tailscale nc` |
| Expert hint | Plugin skill `tailscale-reachability` and `$OCTOP_HOME/tailscale/AGENT.md` |
| Platforms | Docker and Linux servers (amd64, arm64) |
| K8s | Only the pod that holds the `tailscale_runtime` DB lease runs the node |
| Disconnect | Leave the tailnet and stop the daemon; keep the downloaded binaries |

## Why the plugin lives in the repository

Product plugins install from the remote market, and the in-tree catalog holds
nothing else. Tailscale is the exception because its admin UI is only a front
for `octop.infra.tailscale`, which supervises a daemon, holds a database lease
and is wired into server start and stop. The UI and that code must ship in the
same build.

The exception is narrow. `BUILTIN_INFRA_PLUGIN_IDS` in
`infra/agents/plugins/seed.py` is an allow-list; only those ids are copied on
boot. A built-in infra plugin is disabled until someone enables it, including on
installs whose saved plugin flags predate it. Uninstalling it leaves the tailnet;
the files return on the next boot, still disabled.

## Layout

```text
$OCTOP_HOME/tailscale/
├── bin/                 # tailscale, tailscaled, version.json
├── state/               # --statedir: the node identity; persist this
├── ssh_config           # OpenSSH fragment (ProxyCommand → tailscale nc)
├── AGENT.md             # paths and usage for experts
├── known_hosts          # host keys accepted through ssh_config
├── tailscaled.sock      # LocalAPI socket
└── tailscaled.log
```

Keep `state/` on a persistent volume. Tailscale identifies the node by the key in
that directory, so a container rebuilt with the same `state/` is the same node
and needs no new login. The advertised HostName is fixed to `octop` (or
`OCTOP_TAILSCALE_HOSTNAME`) on `tailscale up` and on every resume. Without that
a Docker container would advertise its container id and look like a new machine
after each recreate.

## Lifecycle

1. Seed copies the plugin, disabled.
2. An admin enables it under Admin → Plugins, opens the Tailscale app and
   presses **Connect**.
3. The manager claims the lease, downloads the binaries if needed, starts
   `tailscaled` and runs `tailscale up --json`. The API returns the AuthURL.
4. The admin signs in. `tailscale up` must stay alive until then: stopping it
   cancels the login, and starting another one invalidates the URL already
   shown. A second Connect therefore returns the same URL.
5. On boot, when the plugin is enabled and Connect was requested before, the
   lease owner resumes `tailscaled` in a background task on the same `state/`
   (so NeedsLogin cannot block control-plane start). No login is needed while
   the node key is valid.
6. **Disable** stops the daemon and releases the lease but remembers the
   request; enabling the plugin again schedules the same background resume.
7. **Disconnect**, or uninstalling the plugin, runs `tailscale logout`, stops
   the daemon and forgets the request.

Tailscale expires node keys after about 180 days unless key expiry is disabled
for the machine in the Tailscale admin console. After expiry the status shows
`NeedsLogin` and a new AuthURL.

## Reaching hosts from an expert

With the plugin enabled, experts get the skill `tailscale-reachability` when
they start. It tells them to use the instance node and not to install Tailscale
themselves.

Userspace networking has no TUN device, so the kernel has no route to `100.x`
addresses and MagicDNS names do not resolve through it. Programs must dial
through the daemon. For SSH that is:

```sh
ssh -F "$OCTOP_HOME/tailscale/ssh_config" user@hostname
```

Octop does not write to `/etc/ssh`. A system-wide drop-in would route every
outbound SSH connection on the host through `tailscale nc` and break all of
them whenever the daemon is stopped.

Requirements and limits:

- An SSH client on the Octop host. The official Docker image includes
  `openssh-client` and `sshpass`.
- The expert must run on the host shell backend. A Docker or cloud sandbox
  cannot see `$OCTOP_HOME/tailscale`.
- With several replicas, only experts on the lease owner can reach the tailnet.
- Outbound only. Other tailnet devices cannot open connections to Octop.

## API

All three routes require the `plugins` permission.

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/api/tailscale/status` | Platform support, plugin switch, daemon state, AuthURL, this node and its peers |
| `POST` | `/api/tailscale/connect` | Fetch binaries, start the daemon, begin or continue login |
| `POST` | `/api/tailscale/disconnect` | Leave the tailnet and stop the daemon |

`connect` answers `409 TAILSCALE_PLUGIN_DISABLED` while the plugin is off,
`409 TAILSCALE_NOT_OWNER` on a replica that does not hold the lease, and
`400 TAILSCALE_UNSUPPORTED` on a platform that is not Linux amd64 or arm64.

## Environment

| Variable | Effect |
|----------|--------|
| `OCTOP_TAILSCALE_HOSTNAME` | HostName to advertise. Default `octop`. |
| `OCTOP_TAILSCALE_VERSION` | Pin the Tailscale release to download. Default: the current stable release. |

## The admin app opens a real browser tab

The login page is opened with `window.open` from the sandboxed plugin iframe.
The dashboard's iframe sandbox includes `allow-popups-to-escape-sandbox` so that
tab is an ordinary one. This applies to every iframe plugin app; see
[plugin-apps.md](plugin-apps.md).

## Not in v1

- macOS, Windows and Desktop packaging
- TUN mode, which would remove the need for `ProxyCommand`
- Inbound access to Octop over the tailnet, including Tailscale SSH
- A Tailscale node per expert
