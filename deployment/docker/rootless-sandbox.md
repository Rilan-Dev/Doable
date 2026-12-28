# Rootless bubblewrap in Docker

Layer `docker-compose.rootless-sandbox.yml` after `docker-compose.yml` on Linux amd64 hosts that permit unprivileged user namespaces. The API retains the base `cap_drop: [ALL]` and `no-new-privileges` settings. Do not combine this overlay with `docker-compose.sandbox.yml`.

The API container receives a seccomp profile that permits namespace creation and the mount operations needed by bubblewrap. Docker's system path masks are disabled for this container because they prevent mounting a private proc filesystem in a user namespace. This increases the API container's kernel and proc filesystem exposure. The bubblewrap jail still builds its own filesystem and proc view. Review this tradeoff before enabling the overlay on a public multi-tenant host.

The profile is derived from [Moby's default profile](https://github.com/moby/profiles/blob/8c7b0d245fcc96dcb12ded02e1c2a976933cda90/seccomp/default.json), under the Apache 2.0 license included in `sandbox-seccomp-LICENSE.txt`. Capability-dependent rules are resolved for an amd64 container with all capabilities dropped. Kernel-version-specific rules are omitted. The added syscalls are `clone`, `unshare`, `mount`, `umount2`, `pivot_root`, `sethostname`, and `setdomainname`.

Verify namespace support before deployment and exercise an approved shell command and a real project preview afterward. A successful `bwrap --version` alone does not establish that namespaces can be created.
