# Giving the gateway a public address

The gateway listens on your home computer only, at `http://127.0.0.1:4710`. The app, away from home, needs an
`https` address that leads there. A **tunnel** makes it: it dials out from your computer, so you open nothing on your
router.

Both tunnels below come from other companies and change their screens now and then. The steps were checked against
Tailscale's and Cloudflare's own pages on 2026-12-08 (and, for Tailscale's commands, against `tailscale funnel --help`),
but not yet tried on every system. If a step looks different on your screen, their page is the one to trust, and each
section links it. Start the gateway first (`python3 -m tiinygate serve`, see [the guide](guide.md)).

**Pick one:**

| | Tailscale Funnel | Cloudflare Tunnel |
|---|---|---|
| Domain name needed | No | Yes, one you own, managed by Cloudflare |
| Your address | `https://<computer>.<your-tailnet>.ts.net`, fixed | `https://<name you choose>.<your domain>`, fixed |
| Cost | Tailscale's page says Funnel is available on all plans; their pricing page has the details | A domain costs money; check Cloudflare's pages for the tunnel itself |
| Good for | Most people | People who already have a domain |

Do **not** use a "quick tunnel" (a random address that changes each time you start it): the app would need pairing again
every time.

## Option A: Tailscale Funnel (no domain)

Everything here is on the **home computer**, with a Tailscale account. Tailscale's own page:
[tailscale.com/kb/1223/funnel](https://tailscale.com/kb/1223/funnel).

1. Install Tailscale (version 1.38.3 or newer) on the home computer and sign in (tailscale.com/download).
2. In the Tailscale admin page (login.tailscale.com), under **DNS**, make sure **MagicDNS** and **HTTPS Certificates** are
   on. Funnel also needs a `funnel` entry in your tailnet's access controls; Tailscale's page above says the command in
   step 3 adds it for you (it opens a page to approve), or you can add it on the admin page's Access controls tab.
3. Start the gateway, then in another terminal:

   ```
   tailscale funnel --bg 4710
   ```

4. It prints your address, like `https://my-computer.tail1234.ts.net` (your computer's name, then your tailnet's name).
   That is the address to type into the app. You can see it again any time:

   ```
   tailscale funnel status
   ```

5. Check it (see step 4 of the guide): open `https://THAT-ADDRESS/health` on your iPhone, on mobile data rather
   than your Wi-Fi so you know it works from outside.

Funnel only uses ports 443, 8443 and 10000 on the public side; the command above uses 443, which is what you want.
Whether the setting survives a restart depends on your Tailscale version; after restarting, run `tailscale funnel status`
and, if it shows nothing, run step 3 again.

**To close it:** `tailscale funnel reset`.

## Option B: Cloudflare Tunnel (your own domain)

Everything here is on the **home computer**. You need a domain whose DNS is on Cloudflare (a free Cloudflare account).
Cloudflare's own page: [developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/).

1. Install `cloudflared`. On a Mac with Homebrew: `brew install cloudflared`. For Windows and Linux, Cloudflare's site (developers.cloudflare.com, search for "cloudflared downloads") has the download.
2. Sign in, once:

   ```
   cloudflared tunnel login
   ```

3. Make the tunnel and give it a name:

   ```
   cloudflared tunnel create tiiny-gateway
   ```

   It prints the tunnel's id (a long string of letters, digits and dashes) and where it saved a file named after it.

4. Point a name on your domain at it (use a name of your choice):

   ```
   cloudflared tunnel route dns tiiny-gateway tiiny.example.com
   ```

5. Make a file called `config.yml` in the `.cloudflared` folder (it is in your home folder; step 2 made it), with this
   inside. Use the id and the file path that step 3 printed:

   ```
   url: http://127.0.0.1:4710
   tunnel: THE-ID-STEP-3-PRINTED
   credentials-file: /path/step-3-printed/THE-ID-STEP-3-PRINTED.json
   ```

6. Run it:

   ```
   cloudflared tunnel run tiiny-gateway
   ```

7. Check it: open `https://tiiny.example.com/health` (your own name) on your iPhone, on mobile data.

**Staying on after a restart:** on a Mac, `cloudflared service install` installs it as a launch agent that starts when you
log in; on Linux the same command makes a system service, started with `systemctl start cloudflared`. Windows needs extra
steps (a copy of the settings the service can read); follow Cloudflare's
[Windows page](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/as-a-service/windows/).

**A note about waiting.** Cloudflare hangs up on a request that is completely silent for 125 seconds. A busy Tiiny can be
slow to start answering, so the gateway sends a small "still here" signal every 15 seconds while it waits. If chats ever
end with a 524 error, that is Cloudflare's timeout; see [troubleshooting.md](troubleshooting.md).

**To close it:** stop `cloudflared` (Ctrl+C; if you installed it as a service, Cloudflare's pages do not say how to remove it, so run
`cloudflared service --help` and use what it lists), then
`cloudflared tunnel delete tiiny-gateway`, then delete the DNS record for your name in the Cloudflare dashboard.

## Your own web server instead

If you already run a web server with https, make it pass requests for one name to `http://127.0.0.1:4710` and do
**nothing else** with them. Streaming must not be held back (turn off response buffering), and long waits must be allowed.
