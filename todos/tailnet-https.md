# HTTPS on the tailnet, for Roam's page

## Opening prompt

> Read `docs/principles.md` (section 4), then this spec. Look at dotfiles and at how
> headscale is set up, put the options to Will with what each would take on his hosts and
> his phone, and record his choice. The work itself is mostly dotfiles'.

Written 2026-12-29. It replaces `todos/web.md`, the plan for a web UI of pier's own:
Roam's page covers that ground, and Will agreed that day to remove it. What Will
wanted of it stands: *"It will be accessible locally and on the tailnet (by phone is
very important)."* (2026-11-16)

## The problem

Roam listens on loopback. By any other name it answers only as HTTPS: with the
tailnet name allowed, a plain-HTTP page's connection was refused (403), and the same
one from an `https://` origin was let through to sign in (evidence, "The tailnet"). It
expects a proxy in front that ends TLS.

Headscale can't issue certificates for `tailscale serve` here (dotfiles, 2026-11-11).

**Who needs it:** the phone, and a browser on another host. Not a browser on the same
machine, and not the terminal client, which goes through SSH.

## Options

1. **A certificate for a domain Will owns**, by a DNS challenge, for names that resolve to
   tailnet addresses. Nothing to install on the phone. Needs a domain and its DNS
   provider's API token on the host; the names appear in public certificate logs.
2. **A private certificate authority** (Caddy's own, or step-ca), its root installed on
   each device, the phone included. Nothing public. A root the phone trusts for every
   site has to be kept safe.
3. **An SSH tunnel** to loopback. Works now from a computer; awkward on a phone.
4. **Radius**, Earendil's relay: free during the alpha, and a hosted service in the path,
   which principle 4 rules out.

Proposal: 1 if there's a domain to use, else 2.

Either way the proxy listens on the tailnet's address alone, and passes the `Host` header
and WebSockets through. Roam's own port stays on loopback, since whoever reaches it skips
the proxy.

## Done when

Will signs in to Roam from his phone over the tailnet, and follows and steers a session.
Each host with a Roam of its own does the same under its own name.
